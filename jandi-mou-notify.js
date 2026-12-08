// 잔디 알림 — 브라우저 쪽 공통 발송 모듈. 웹훅 주소는 여기 없다(서버 스크립트 속성에만 있다).
// 이 파일은 "보내기 요청"과 순수 계산(업체 → 발송 항목, 변경 전·후 비교)만 맡는다.
// 언제 보낼지는 index.html의 저장 경로가 정한다(저장 확인 뒤에만 호출).
//
// 업무 유형(서버 라우팅과 맞춘다 — apps-script-jandi/Code.gs 의 EVENT_ROUTES):
//   MOU 체결          send()                  → 기존 MOU 토픽 (type 없음, 기존 본문 그대로)
//   고객정보 수정     sendCustomerUpdate()    → MOU 토픽 공용 (type: customer_update)
//   신규 업체 등록    sendNewCompany()        → 신규 업체 전용 토픽 (type: new_company)
(function (root) {
  'use strict';

  var TIMEOUT_MS = 20000;

  function str(v) { return v == null ? '' : String(v).trim(); }

  // 업체 레코드 → 서버로 보낼 값. 빈 값은 서버가 '미등록'으로 채운다.
  // 정보가 저장된 위치(최상위 필드)를 먼저 보고, 없으면 파트너 동기화 값으로 폴백한다(기존 PDF와 같은 순서).
  function buildCard(co, extra) {
    var c = co || {};
    var pd = c.partnerDashboard || {};
    var e = extra || {};
    return {
      name: str(c.name),
      repName: str(c.repName),
      address: str(c.address) || str(pd.address),
      mobile: str(c.mobile),
      phone: str(c.phone) || str(pd.phone),
      email: str(c.email) || str(pd.email),
      bizRegNo: str(c.bizRegNo) || str(pd.bizno),
      payTermsType: str(e.payTermsType),
      mouDate: str(e.mouDate),
      registeredDate: str(e.registeredDate),
      insight: str(e.insight)
    };
  }

  // 미체결 → 체결 전환인지. 이미 체결이던 업체의 수정·새로고침은 여기서 false다.
  function isTransition(wasConfirmed, isConfirmedNow) {
    return !wasConfirmed && !!isConfirmedNow;
  }

  // 같은 체결 건을 가르는 키: 체결일(YYYY.MM.DD). 날짜가 없으면 'none'(업체당 한 번).
  function mouKeyOf(displayDate) {
    var s = str(displayDate);
    return /^\d{4}\.\d{2}\.\d{2}$/.test(s) ? s : 'none';
  }

  // 고객정보 수정 화면에서 비교하는 항목(잔디 메시지에 실리는 것만). 메모·홈페이지 등은 발송하지 않는다.
  var CHANGE_FIELDS = [
    ['name', '상호'], ['repName', '대표자'], ['address', '주소'], ['mobile', '휴대폰'],
    ['phone', '회사전화'], ['email', '이메일'], ['bizRegNo', '사업자등록번호']
  ];

  // 변경 전·후 카드(buildCard 결과)를 비교해 실제로 바뀐 항목만 돌려준다. 바뀐 게 없으면 빈 배열.
  function diffCards(before, after) {
    var b = before || {};
    var a = after || {};
    var out = [];
    CHANGE_FIELDS.forEach(function (pair) {
      var k = pair[0];
      var bv = str(b[k]);
      var av = str(a[k]);
      if (bv !== av) out.push({ key: k, label: pair[1], before: bv, after: av });
    });
    return out;
  }

  // 서버 호출 공통부. body 는 업무 유형별 필드(idToken은 여기서 붙인다).
  // 결과: { ok, status, sentAt, code }
  //  - ok: true 이면 발송 완료(이미 보낸 건 'already_sent'도 완료로 본다)
  //  - status 'in_progress': 다른 발송이 진행 중 → 실패로 기록하지 않는다
  function postEvent(opts, body) {
    var o = opts || {};
    var endpoint = o.endpoint || (root.SHIN2_JANDI_CONFIG && root.SHIN2_JANDI_CONFIG.endpoint) || '';
    var doFetch = o.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!endpoint || !doFetch) return Promise.resolve({ ok: false, status: 'failed', code: 'NOT_CONFIGURED' });
    var getToken = o.getToken;
    return Promise.resolve()
      .then(function () { return getToken ? getToken() : ''; })
      .then(function (token) {
        if (!token) throw Object.assign(new Error('AUTH'), { code: 'AUTH' });
        var controller = typeof AbortController === 'function' ? new AbortController() : null;
        var timer = controller ? setTimeout(function () { controller.abort(); }, o.timeoutMs || TIMEOUT_MS) : null;
        var payload = { idToken: token };
        Object.keys(body).forEach(function (k) { payload[k] = body[k]; });
        // Apps Script 웹 앱은 CORS 사전 요청(OPTIONS)에 답할 수 없어서, 인증 헤더 없이 단순 요청(text/plain)으로 보낸다.
        // 카드 로그인 토큰은 본문의 idToken 으로 전달하고, 서버가 Firebase 계정을 확인한다.
        return doFetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(payload),
          signal: controller ? controller.signal : undefined
        }).then(function (res) {
          if (timer) clearTimeout(timer);
          return res.json().catch(function () { return {}; }).then(function (resp) {
            if (res.ok && (resp.status === 'sent' || resp.status === 'already_sent')) {
              return { ok: true, status: resp.status, sentAt: resp.sentAt || null };
            }
            if (resp.status === 'in_progress' || resp.code === 'IN_PROGRESS') return { ok: false, status: 'in_progress', code: 'IN_PROGRESS' };
            return { ok: false, status: 'failed', code: str(resp.code) || ('HTTP_' + res.status) };
          });
        }, function (err) {
          if (timer) clearTimeout(timer);
          throw err;
        });
      })
      .catch(function (err) {
        var code = err && err.code === 'AUTH' ? 'AUTH' : (err && err.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK');
        // 응답을 받지 못한 경우(시간 초과·네트워크 오류)에는 서버가 이미 보냈을 수 있다.
        // 그래서 실패가 아니라 '확인 필요'로 남기고, 자동 재발송은 하지 않는다(수동 재발송만 가능).
        var unknown = code === 'TIMEOUT' || code === 'NETWORK';
        return { ok: false, status: unknown ? 'unknown' : 'failed', code: code };
      });
  }

  // MOU 체결 발송 — 기존 본문 그대로(type 없음). 기존 MOU 토픽·양식을 바꾸지 않는다.
  function send(opts) {
    var o = opts || {};
    if (!o.companyId || !o.card) return Promise.resolve({ ok: false, status: 'failed', code: 'BAD_REQUEST' });
    return postEvent(o, {
      companyId: o.companyId,
      mouKey: mouKeyOf(o.mouKey),
      trigger: o.trigger === 'retry' ? 'retry' : 'transition',
      card: o.card
    });
  }

  // 신규 업체 최초 등록 발송 — 신규 업체 전용 토픽. 업체당 한 번(서버가 중복을 막는다).
  function sendNewCompany(opts) {
    var o = opts || {};
    if (!o.companyId || !o.card) return Promise.resolve({ ok: false, status: 'failed', code: 'BAD_REQUEST' });
    return postEvent(o, {
      type: 'new_company',
      companyId: o.companyId,
      trigger: o.trigger === 'retry' ? 'retry' : 'transition',
      card: o.card
    });
  }

  // 고객정보 수정 발송 — MOU 토픽 공용. eventId 는 저장 한 번마다 새로 만든 값(중복 발송 방지 키).
  // changes 는 diffCards 결과(라벨·변경 전·변경 후). 바뀐 항목이 없으면 보내지 않는다.
  function sendCustomerUpdate(opts) {
    var o = opts || {};
    var changes = (o.changes || []).map(function (c) { return { label: c.label, before: c.before, after: c.after }; });
    if (!o.companyId || !o.card || !o.eventId) return Promise.resolve({ ok: false, status: 'failed', code: 'BAD_REQUEST' });
    if (!changes.length) return Promise.resolve({ ok: false, status: 'failed', code: 'NO_CHANGES' });
    return postEvent(o, {
      type: 'customer_update',
      companyId: o.companyId,
      eventId: str(o.eventId),
      trigger: o.trigger === 'retry' ? 'retry' : 'transition',
      card: o.card,
      changes: changes
    });
  }

  // 카드에 찍힐 한 줄 상태(발송 기록 기준). 기록이 없으면 빈 문자열.
  function noticeLabel(notice) {
    if (!notice || !notice.status) return '';
    if (notice.status === 'sent') return '잔디 알림 발송 완료';
    if (notice.status === 'unknown') return '잔디 알림 발송 확인 필요';
    return '잔디 알림 발송 실패';
  }

  // 미리보기 문구. 서버(apps-script-jandi/Code.gs)의 양식과 같아야 한다 — 테스트가 두 결과를 비교한다.
  // 저장하지 않는다: 지금 업체 정보로 만들어 보여 줄 뿐이다.
  var PAY_LABEL = { prepay: '선납', guarantee: '보증보험' };
  var INSIGHT_MAX = 1000;
  function orDash(s) { return s ? s : '미등록'; }
  function insightLines(insight) {
    var s = str(insight);
    if (!s) return '등록된 인사이트 없음';
    if (s.length > INSIGHT_MAX) s = s.slice(0, INSIGHT_MAX) + '…';
    return s.split('\n').join('\n                ');
  }
  function messageText(type, card, changes) {
    var c = card || {};
    var name = orDash(str(c.name));
    if (type === 'customer_update') {
      var lines = ['✏️ 고객정보 변경 알림', '[' + name + ']'];
      (changes || []).forEach(function (ch) {
        lines.push('📝 ' + str(ch.label) + ' : 변경 전) ' + orDash(str(ch.before)) + ' / 변경 후) ' + orDash(str(ch.after)));
      });
      return lines.join('\n');
    }
    var common = [
      '[' + name + ']',
      '👤 대표자 : ' + orDash(str(c.repName)),
      '🏡 주소 : ' + orDash(str(c.address)),
      '📱 휴대폰 : ' + orDash(str(c.mobile)),
      '📞 회사전화 : ' + orDash(str(c.phone)),
      '📩 이메일 : ' + orDash(str(c.email)),
      '📋 사업자등록번호 : ' + orDash(str(c.bizRegNo)),
      '💰 거래유형 : ' + (PAY_LABEL[str(c.payTermsType)] || '미등록')
    ];
    if (type === 'new_company') {
      return ['🏢 신규 업체 등록'].concat(common, [
        '📅 신규 등록일 : ' + orDash(str(c.registeredDate)),
        '💡 고객 인사이트 : ' + insightLines(c.insight)
      ]).join('\n');
    }
    return ['🤝 신규 협력사 MOU 체결 완료'].concat(common, [
      '📅 협약 체결일 : ' + orDash(str(c.mouDate)),
      '💡 고객 인사이트 : ' + insightLines(c.insight)
    ]).join('\n');
  }

  root.SHIN2_JANDI_MOU = {
    buildCard: buildCard,
    isTransition: isTransition,
    mouKeyOf: mouKeyOf,
    diffCards: diffCards,
    CHANGE_FIELDS: CHANGE_FIELDS,
    send: send,
    sendNewCompany: sendNewCompany,
    sendCustomerUpdate: sendCustomerUpdate,
    noticeLabel: noticeLabel,
    messageText: messageText
  };
})(typeof window !== 'undefined' ? window : globalThis);
