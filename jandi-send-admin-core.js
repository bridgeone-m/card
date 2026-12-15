// 잔디 발송관리 — 순수 계산 부분. 화면은 jandi-send-admin.js 가 그린다.
// 발송 이력을 따로 저장하지 않는다. 각 업체에 이미 남아 있는 "마지막 발송 상태"(jandiMouNotice 등)만 모아서 보여 준다.
// 그래서 같은 업체·같은 유형의 이전 시도는 마지막 한 건으로 덮인다(의도된 범위).
(function (root) {
  'use strict';

  var AUTO_KEY = 'shin2JandiAutoSend';

  // 발송 유형 → 업체 기록 필드, 화면 이름, 토픽 이름(설명용). 웹훅 주소는 여기 없다.
  var NOTICE_TYPES = [
    { type: 'mou', field: 'jandiMouNotice', label: 'MOU 체결', topic: '기존 MOU 체결 토픽' },
    { type: 'newCompany', field: 'jandiNewCompanyNotice', label: '신규 업체 등록', topic: '신규 업체 전용 토픽' },
    { type: 'customerUpdate', field: 'jandiUpdateNotice', label: '고객정보 수정', topic: '기존 MOU 체결 토픽' }
  ];

  var STATUS_LABEL = { sent: '발송 완료', failed: '발송 실패', unknown: '확인 필요' };

  // 자동 발송 ON/OFF. 기본은 켜짐. 기기(브라우저)마다 따로 저장한다 — 업체 기록에는 남지 않는다.
  // storage 는 localStorage 같은 { getItem, setItem } 객체.
  function autoSettings(storage) {
    function read() {
      try {
        var raw = storage && storage.getItem(AUTO_KEY);
        var o = raw ? JSON.parse(raw) : {};
        return { newCompany: o.newCompany !== false, mou: o.mou !== false };
      } catch (e) {
        return { newCompany: true, mou: true };
      }
    }
    return {
      isOn: function (kind) { return read()[kind] !== false; },
      set: function (kind, on) {
        var cur = read();
        cur[kind] = !!on;
        try { storage && storage.setItem(AUTO_KEY, JSON.stringify(cur)); } catch (e) { /* 저장 못 하면 그냥 기본값 */ }
        return cur;
      },
      all: read
    };
  }

  function str(v) { return v == null ? '' : String(v).trim(); }

  // 업체 목록 → 행 목록. 업체 하나에 유형별 마지막 상태가 있으면 행 하나를 만든다.
  // 삭제된 업체는 뺀다.
  function buildRows(companies) {
    var rows = [];
    (companies || []).forEach(function (co) {
      if (!co || co.deletedAt) return;
      NOTICE_TYPES.forEach(function (t) {
        var n = co[t.field];
        if (!n || !n.status) return;
        rows.push({
          companyId: co.id,
          companyName: str(co.name) || '(이름 없음)',
          b2bCode: str(co.code),
          type: t.type,
          typeLabel: t.label,
          topic: t.topic,
          status: n.status,
          statusLabel: STATUS_LABEL[n.status] || n.status,
          at: n.at || '',
          errorCode: n.code || '',
          // 재발송에 필요한 값(고객정보 수정은 변경 항목과 요청 ID가 있어야 다시 보낼 수 있다)
          notice: n
        });
      });
    });
    rows.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
    return rows;
  }

  // 상단 4칸. 대기 = 응답을 확인하지 못한 건(발송됐을 수도, 아닐 수도 있는 건). 성공으로 세지 않는다.
  function summarize(rows) {
    var out = { total: 0, sent: 0, failed: 0, pending: 0 };
    (rows || []).forEach(function (r) {
      out.total += 1;
      if (r.status === 'sent') out.sent += 1;
      else if (r.status === 'failed') out.failed += 1;
      else if (r.status === 'unknown') out.pending += 1;
    });
    return out;
  }

  // 날짜 문자열(YYYY-MM-DD)과 행의 발송일시(ISO)를 날짜만 비교한다. 날짜가 없는 행은 기간 조건이 있으면 뺀다.
  function dayOf(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // 필터: from/to(YYYY-MM-DD, 포함), q(업체명 부분 일치), type, status. 빈 값은 조건 없음.
  function filterRows(rows, f) {
    var o = f || {};
    var q = str(o.q).toLowerCase();
    return (rows || []).filter(function (r) {
      if (o.type && o.type !== 'all' && r.type !== o.type) return false;
      if (o.status && o.status !== 'all' && r.status !== o.status) return false;
      if (q && r.companyName.toLowerCase().indexOf(q) < 0) return false;
      if (o.from || o.to) {
        var day = dayOf(r.at);
        if (!day) return false;
        if (o.from && day < o.from) return false;
        if (o.to && day > o.to) return false;
      }
      return true;
    });
  }

  var DATE_DISPLAY_RE = /^\d{4}\.\d{2}\.\d{2}$/;

  // MOU 정정 재발송 대상인가: 이전에 성공한 발송(sent)의 체결일 키와 지금 카드의 체결일이 다를 때만.
  // 지금 체결일이 없으면(미등록) 보내지 않는다 — 같은 "미등록" 메시지를 또 보내지 않기 위해서다.
  // 서버는 업체+체결일 키로 중복을 막으므로, 날짜가 바뀌면 새 키로 한 번 더 보낼 수 있다.
  function mouCorrectionDue(notice, currentDisplay) {
    var cur = str(currentDisplay);
    if (!DATE_DISPLAY_RE.test(cur)) return false;
    if (!notice || notice.status !== 'sent') return false;
    return str(notice.key) !== cur;
  }

  // 수동 발송 가능 여부. 같은 유형이 이미 성공(sent)했으면 막는다 — 의도하지 않은 중복 발송 방지.
  // 예외: MOU 는 체결일이 바뀐 정정 재발송만 허용한다(mouCorrectionDue). currentDisplay = 지금 카드의 체결일(YYYY.MM.DD 또는 '').
  // 고객정보 수정은 수동 발송 대상이 아니다(변경 항목이 있어야 하므로).
  function canManualSend(companyRow, type, currentDisplay) {
    if (type === 'customerUpdate') return { ok: false, reason: '고객정보 수정 알림은 수정 화면에서만 보낼 수 있습니다.' };
    var latest = companyRow && companyRow[type];
    if (latest && latest.status === 'sent') {
      if (type === 'mou' && mouCorrectionDue(latest, currentDisplay)) return { ok: true, reason: '', correction: true };
      if (type === 'mou' && !DATE_DISPLAY_RE.test(str(currentDisplay))) {
        return { ok: false, reason: '이미 보낸 건입니다. 협약 체결일을 입력하면 정정 재발송할 수 있습니다.' };
      }
      return { ok: false, reason: '이미 성공적으로 보낸 건입니다. 중복 발송을 막기 위해 보내지 않습니다.' };
    }
    return { ok: true, reason: '', correction: false };
  }

  // 재발송 가능 여부: 실패(failed)는 바로, 확인 필요(unknown)는 확인 후에만. 성공(sent)은 재발송 대상이 아니다.
  function resendPolicy(row) {
    if (!row) return { can: false, confirm: false };
    if (row.status === 'failed') return { can: true, confirm: false };
    if (row.status === 'unknown') return { can: true, confirm: true };
    return { can: false, confirm: false };
  }

  var api = {
    NOTICE_TYPES: NOTICE_TYPES,
    STATUS_LABEL: STATUS_LABEL,
    AUTO_KEY: AUTO_KEY,
    autoSettings: autoSettings,
    buildRows: buildRows,
    summarize: summarize,
    filterRows: filterRows,
    canManualSend: canManualSend,
    mouCorrectionDue: mouCorrectionDue,
    resendPolicy: resendPolicy
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SHIN2_JANDI_ADMIN_CORE = api;
  // 저장 화면(index.html)이 자동 발송 여부를 읽는 곳. 브라우저 저장소가 없으면 기본값(켜짐).
  if (typeof localStorage !== 'undefined') root.SHIN2_JANDI_AUTO = autoSettings(localStorage);
})(typeof window !== 'undefined' ? window : globalThis);
