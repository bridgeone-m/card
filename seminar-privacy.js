/* 찾아가는 세미나 — 브라우저 임시 저장소의 개인정보 최소화.
 * 브라우저 저장소(localStorage)에는 실제 협약사 정보를 복제해 두지 않는다.
 *  · 업체명·지역: 저장하지 않는다. 읽을 때 협약사 명단(읽기 전용 원천)에서 다시 채운다.
 *  · 수신 주소: 저장할 때 가린다(a***@e***.kr). 가린 기록은 toMasked 로 표시하고 재발송·테스트 발송을 막는다.
 *  · 사업자번호·연락처가 자유 입력이나 원문(rawText)에 있으면 가린다.
 *  · 식별자(기록ID, 세미나ID, 업체고유번호 등)는 건드리지 않는다. 연결이 끊기면 안 되기 때문이다.
 * 이 모듈은 입력을 바꾸지 않는다(복사본을 만든다). 브라우저에서는 window.SeminarPrivacy, Node 테스트에서는 module.exports.
 * 알려진 한계: 발송 원문(bodySnapshot)과 변수값(values)의 업체명은 원문 보존 요구 때문에 남는다. 정책 결정 대상이다. */
(function (root) {
  'use strict';

  // 이 키 아래의 문자열은 연락처·사업자번호를 가린다.
  var FREE_KEYS = ['rawText', 'questionnaireAnswer', 'memo', 'bizCheck', '제외사유', '사유', '변경전', '변경후',
    'bodySnapshot', 'subjectSnapshot', 'body', 'subject', 'values', 'templates'];
  // 협약사 정보 복제본. 저장할 때 비운다.
  var NAME_KEYS = ['업체명_스냅샷', '지역_스냅샷'];
  var HISTORY_NAME_KEYS = ['업체명', '업체명_스냅샷', '지역_스냅샷'];

  function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
  function str(v) { return v === null || v === undefined ? '' : String(v); }

  // ---------- 가리기 ----------
  // 'kim@abc.co.kr' → 'k***@a***.kr'. 이메일 형식이 아니면 빈 문자열이 아니라 '***' 를 돌려준다(원문을 남기지 않기 위해).
  function maskEmail(s) {
    var m = /^([^@\s]+)@([^@\s]+)\.([A-Za-z]{2,})$/.exec(str(s).trim());
    if (!m) return '***';
    return m[1].charAt(0) + '***@' + m[2].charAt(0) + '***.' + m[3];
  }
  function lastDigits(d, n) { return d.length >= n ? d.slice(-n) : d; }
  // 사업자번호: 뒤 4자리만 남긴다.
  function maskBizNo(s) {
    var d = str(s).replace(/\D/g, '');
    if (!d) return '';
    return '***-**-' + lastDigits(d, 4);
  }
  // 자유 문장 안의 이메일·휴대전화·사업자번호를 가린다. 나머지 글자는 그대로 둔다.
  function maskFreeText(text) {
    var s = str(text);
    if (!s) return s;
    s = s.replace(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g, function (m) { return maskEmail(m); });
    s = s.replace(/(?:\+82[-\s]?)?0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}/g, function (m) {
      return '***-****-' + lastDigits(m.replace(/\D/g, ''), 4);
    });
    s = s.replace(/\b\d{3}-?\d{2}-?\d{5}\b/g, function (m) { return '***-**-' + lastDigits(m.replace(/\D/g, ''), 4); });
    return s;
  }
  // 객체 안에서 FREE_KEYS 아래에 있는 문자열을 모두 가린다. 그 밖의 값은 그대로 둔다.
  function scrubTree(node, inFree) {
    if (Array.isArray(node)) { node.forEach(function (x) { scrubTree(x, inFree); }); return node; }
    if (!node || typeof node !== 'object') return node;
    Object.keys(node).forEach(function (k) {
      var free = inFree || FREE_KEYS.indexOf(k) >= 0;
      var v = node[k];
      if (typeof v === 'string') { if (free) node[k] = maskFreeText(v); }
      else if (v && typeof v === 'object') scrubTree(v, free);
    });
    return node;
  }

  // ---------- 협약사 기본 정보 ----------
  // 저장용 복사본. 업체명·지역 복제를 비우고, 변경 이력의 업체명도 뺀다.
  function dropNameInJson(s) {
    var raw = str(s);
    try {
      var o = JSON.parse(raw);
      if (o && typeof o === 'object' && !Array.isArray(o)) {
        HISTORY_NAME_KEYS.forEach(function (k) { delete o[k]; });
        return maskFreeText(JSON.stringify(o));
      }
      return maskFreeText(raw);
    } catch (e) {
      return maskFreeText(raw);
    }
  }
  function persistCore(store) {
    var out = clone(store || {});
    (out.targets || []).forEach(function (t) {
      NAME_KEYS.forEach(function (k) { if (k in t) t[k] = ''; });
      scrubTree(t, false);
    });
    (out.history || []).forEach(function (h) {
      h['변경전'] = dropNameInJson(h['변경전']);
      h['변경후'] = dropNameInJson(h['변경후']);
      scrubTree(h, false);
    });
    return out;
  }
  // 읽기용: 명단(읽기 전용 원천)에서 이름·지역을 채운다. 명단에 없는 업체는 비워 둔다.
  // 저장된 이름이 있어도 명단 값을 우선한다(명단이 바뀌면 화면도 따라간다).
  // 같은 업체고유번호가 명단에 두 번 나오면 어느 쪽인지 정할 수 없으므로 추측하지 않고 비워 둔다.
  function hydrateCore(store, companies) {
    var out = clone(store || {});
    var byId = {}, dup = {};
    (companies || []).forEach(function (c) {
      if (!c || c.id === undefined || c.id === null || c.id === '') return;
      var k = String(c.id);
      if (byId[k]) dup[k] = true; else byId[k] = c;
    });
    (out.targets || []).forEach(function (t) {
      var k = str(t['업체고유번호']);
      if (dup[k]) { t['업체명_스냅샷'] = ''; t['지역_스냅샷'] = ''; return; }
      var c = byId[k];
      if (!c) return;
      t['업체명_스냅샷'] = str(c.name);
      t['지역_스냅샷'] = str(c.region);
    });
    return out;
  }

  // ---------- 메일 · 질문서 · 배정 ----------
  function persistMail(mailStore) {
    var out = clone(mailStore || {});
    (out.mails || []).forEach(function (m) {
      if (typeof m.to === 'string' && m.to) { m.to = maskEmail(m.to); m.toMasked = true; }
      scrubTree(m, false);
    });
    (out.templates || []).forEach(function (t) { scrubTree(t, false); });
    return out;
  }
  function persistIntake(intakeStore) {
    var out = clone(intakeStore || {});
    (out.responses || []).forEach(function (r) { scrubTree(r, false); });
    (out.batches || []).forEach(function (b) { scrubTree(b, false); });
    return out;
  }
  function persistAssign(assignStore) {
    return scrubTree(clone(assignStore || {}), false);
  }

  // ---------- 검사 ----------
  // 저장 전에 남은 개인정보 형태를 찾는다. 찾은 종류만 돌려준다(값은 돌려주지 않는다).
  function findPersonal(text) {
    var s = str(text), found = [];
    if (/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/.test(s)) found.push('email');
    if (/(?:\+82[-\s]?)?0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}/.test(s)) found.push('phone');
    if (/\b\d{3}-?\d{2}-?\d{5}\b/.test(s)) found.push('bizno');
    return found;
  }

  var api = {
    FREE_KEYS: FREE_KEYS.slice(),
    NAME_KEYS: NAME_KEYS.slice(),
    maskEmail: maskEmail,
    maskBizNo: maskBizNo,
    maskFreeText: maskFreeText,
    persistCore: persistCore,
    hydrateCore: hydrateCore,
    persistMail: persistMail,
    persistIntake: persistIntake,
    persistAssign: persistAssign,
    findPersonal: findPersonal
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarPrivacy = api;
})(typeof window !== 'undefined' ? window : globalThis);
