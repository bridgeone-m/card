/**
 * 고객관리카드 → 잔디(JANDI) 알림 (Google Apps Script 웹 앱). 업무 유형별 발송 라우터.
 *
 * 역할: 카드에서 실제 저장이 끝난 뒤 카드 로그인 토큰을 확인하고, 이벤트 유형에 맞는 잔디 웹훅으로 보낸다.
 * 웹훅 주소·Firebase 웹 API 키는 코드에 넣지 않는다. 스크립트 속성에만 둔다.
 *
 * 이벤트 유형(type)과 웹훅 속성(스크립트 속성 이름) — 새 업무 유형은 EVENT_ROUTES 한 줄과 format 함수로 추가한다.
 *   mou_confirmed    (type 없음 = 기존 MOU 요청과 동일)  → JANDI_WEBHOOK_URL
 *   customer_update  고객정보 수정 후 변경 전·후 발송    → JANDI_WEBHOOK_URL (MOU 토픽과 공용)
 *   new_company      신규 업체 최초 등록                 → JANDI_NEW_COMPANY_WEBHOOK_URL
 *
 * 설정(스크립트 속성, 값은 화면에만 입력 — 파일·채팅에 적지 않는다):
 *   JANDI_WEBHOOK_URL              잔디 MOU 체결·고객정보 수정 웹훅 주소
 *   JANDI_NEW_COMPANY_WEBHOOK_URL  잔디 신규 업체 등록 전용 웹훅 주소
 *   FIREBASE_API_KEY               Firebase 웹 API 키 (토큰 확인용, 공개 값이지만 코드에는 두지 않는다)
 *   CARD_SHARED_UID                고객관리카드 공용 계정의 Firebase uid (이 계정만 발송 가능)
 *
 * 웹 앱 배포는 기존 배포 ID를 갱신한다(URL 유지). 절차: apps-script-jandi/DEPLOY.md
 *
 * 보안 규칙
 *  - POST 본문의 idToken 이 Firebase 로그인 토큰인지 accounts:lookup 으로 확인하고, uid 가 CARD_SHARED_UID 와 같아야 한다.
 *  - 이벤트마다 중복 발송을 막는다. MOU: 체결 건(업체 ID + 체결일)당 한 번. 신규 업체: 업체당 한 번.
 *    고객정보 수정: 카드가 보낸 발송 요청 ID(eventId)당 한 번.
 *  - 실패 기록은 재발송할 수 있다. 발송 중 표시는 2분 동안 다른 요청을 막는다.
 *  - 응답·로그에 웹훅 주소와 토큰을 넣지 않는다.
 */

var STALE_SENDING_MS = 2 * 60 * 1000;
var INSIGHT_MAX = 1000;
var PAY_TERMS_LABEL = { prepay: '선납', guarantee: '보증보험' };
var LIMITS = { companyId: 200, mouKey: 40, eventId: 64, name: 200, repName: 100, address: 300, mobile: 40, phone: 40, email: 200, bizRegNo: 30, mouDate: 10, label: 20, changeValue: 300 };
var MAX_CHANGES = 10;

// 이벤트 유형별 라우팅. 웹훅 속성 이름과 발송 중복 기록 키 규칙을 정한다.
var EVENT_ROUTES = {
  mou_confirmed: { webhookProp: 'JANDI_WEBHOOK_URL' },
  customer_update: { webhookProp: 'JANDI_WEBHOOK_URL' },
  new_company: { webhookProp: 'JANDI_NEW_COMPANY_WEBHOOK_URL' }
};

function doGet(e) {
  return jsonOut({ ok: false, code: 'METHOD_NOT_ALLOWED' });
}

function doPost(e) {
  var out;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = handleRequest(body);
  } catch (err) {
    out = { ok: false, status: 'failed', code: 'BAD_REQUEST' };
  }
  return jsonOut(out);
}

function handleRequest(body) {
  var props = PropertiesService.getScriptProperties();
  var uid = verifyIdToken(body.idToken, props.getProperty('FIREBASE_API_KEY'));
  if (!uid) return { ok: false, status: 'failed', code: 'AUTH' };
  if (uid !== props.getProperty('CARD_SHARED_UID')) return { ok: false, status: 'failed', code: 'FORBIDDEN' };

  // 본문에 type 이 없으면 기존 MOU 체결 요청으로 본다(이미 배포된 카드 화면과 호환).
  var type = body.type ? String(body.type) : 'mou_confirmed';
  var route = EVENT_ROUTES[type];
  if (!route) return { ok: false, status: 'failed', code: 'UNKNOWN_EVENT' };

  var input = validateInput(body, type);
  if (input.error) return { ok: false, status: 'failed', code: input.error };

  var webhook = props.getProperty(route.webhookProp);
  if (!webhook) return { ok: false, status: 'failed', code: 'NOT_CONFIGURED' };

  var key = recordKey(type, input);
  var nowMs = Date.now();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var rec = readRecord(props, key);
    if (rec && rec.status === 'sent') return { ok: true, status: 'already_sent', sentAt: rec.sentAt || null };
    if (rec && rec.status === 'sending' && nowMs - (rec.startedAtMs || 0) < STALE_SENDING_MS) {
      return { ok: false, status: 'in_progress', code: 'IN_PROGRESS' };
    }
    writeRecord(props, key, {
      status: 'sending', startedAtMs: nowMs, attempts: ((rec && rec.attempts) || 0) + 1,
      companyId: input.companyId, eventType: type, mouKey: input.mouKey || null, lastTrigger: input.trigger
    });
  } finally {
    lock.releaseLock();
  }

  var res = UrlFetchApp.fetch(webhook, {
    method: 'post',
    contentType: 'application/json',
    headers: { Accept: 'application/vnd.tosslab.jandi-v2+json' },
    payload: JSON.stringify({ body: formatFor(type, input) }),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var finishedAt = new Date().toISOString();
  if (code >= 200 && code < 300) {
    writeRecord(props, key, { status: 'sent', sentAt: finishedAt, companyId: input.companyId, eventType: type, mouKey: input.mouKey || null, errorCode: null });
    return { ok: true, status: 'sent', sentAt: finishedAt };
  }
  var failCode = 'JANDI_HTTP_' + code;
  writeRecord(props, key, { status: 'failed', failedAt: finishedAt, companyId: input.companyId, eventType: type, mouKey: input.mouKey || null, errorCode: failCode });
  return { ok: false, status: 'failed', code: failCode, failedAt: finishedAt };
}

// 중복 발송 기록 키. 유형마다 "한 번만 보내는 단위"가 다르다.
function recordKey(type, input) {
  if (type === 'customer_update') return 'upd:' + digestHex(input.companyId + '|' + input.eventId);
  if (type === 'new_company') return 'newco:' + digestHex(input.companyId);
  return 'mou:' + digestHex(input.companyId + '|' + input.mouKey);
}

// Firebase 로그인 토큰 확인: accounts:lookup 이 사용자 정보를 돌려주면 유효하다. 웹 API 키는 공개 값이다.
function verifyIdToken(idToken, apiKey) {
  if (!idToken || !apiKey) return null;
  var res = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(apiKey), {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ idToken: String(idToken) }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) return null;
  var data = JSON.parse(res.getContentText());
  var user = data && data.users && data.users[0];
  return user && !user.disabled ? user.localId : null;
}

function text(value, max) {
  var s = value === null || value === undefined ? '' : String(value).trim();
  return max && s.length > max ? s.slice(0, max) : s;
}

function insightText(value) {
  var s = text(value, 0);
  if (!s) return '';
  return s.length > INSIGHT_MAX ? s.slice(0, INSIGHT_MAX) + '…' : s;
}

function normalizeCard(card) {
  var c = card || {};
  return {
    name: text(c.name, LIMITS.name),
    repName: text(c.repName, LIMITS.repName),
    address: text(c.address, LIMITS.address),
    mobile: text(c.mobile, LIMITS.mobile),
    phone: text(c.phone, LIMITS.phone),
    email: text(c.email, LIMITS.email),
    bizRegNo: text(c.bizRegNo, LIMITS.bizRegNo),
    payTermsType: text(c.payTermsType, 20),
    mouDate: text(c.mouDate, LIMITS.mouDate),
    registeredDate: text(c.registeredDate, LIMITS.mouDate),
    insight: insightText(c.insight)
  };
}

function payTermsLabel(type) {
  return PAY_TERMS_LABEL[type] || '미등록';
}

function valueOrDash(s) {
  return s ? s : '미등록';
}

// 양식 고정(기존 MOU 체결 메시지 — 바꾸지 않는다). 빈 값은 '미등록', 고객 인사이트가 없으면 '등록된 인사이트 없음'.
function formatMessage(card) {
  var c = normalizeCard(card);
  var v = valueOrDash;
  var insight = c.insight ? c.insight.split('\n').join('\n                ') : '등록된 인사이트 없음';
  return [
    '🤝 신규 협력사 MOU 체결 완료',
    '[' + v(c.name) + ']',
    '👤 대표자 : ' + v(c.repName),
    '🏡 주소 : ' + v(c.address),
    '📱 휴대폰 : ' + v(c.mobile),
    '📞 회사전화 : ' + v(c.phone),
    '📩 이메일 : ' + v(c.email),
    '📋 사업자등록번호 : ' + v(c.bizRegNo),
    '💰 거래유형 : ' + payTermsLabel(c.payTermsType),
    '📅 협약 체결일 : ' + v(c.mouDate),
    '💡 고객 인사이트 : ' + insight
  ].join('\n');
}

// 신규 업체 최초 등록 양식. 항목은 MOU 양식과 같은 순서이고, 체결일 대신 신규 등록일을 쓴다.
function formatNewCompany(card) {
  var c = normalizeCard(card);
  var v = valueOrDash;
  var insight = c.insight ? c.insight.split('\n').join('\n                ') : '등록된 인사이트 없음';
  return [
    '🏢 신규 업체 등록',
    '[' + v(c.name) + ']',
    '👤 대표자 : ' + v(c.repName),
    '🏡 주소 : ' + v(c.address),
    '📱 휴대폰 : ' + v(c.mobile),
    '📞 회사전화 : ' + v(c.phone),
    '📩 이메일 : ' + v(c.email),
    '📋 사업자등록번호 : ' + v(c.bizRegNo),
    '💰 거래유형 : ' + payTermsLabel(c.payTermsType),
    '📅 신규 등록일 : ' + v(c.registeredDate),
    '💡 고객 인사이트 : ' + insight
  ].join('\n');
}

// 고객정보 수정 양식. 실제로 바뀐 항목만 들어오고(카드가 계산), 항목마다 변경 전·후를 한 줄로 보여준다.
function formatCustomerUpdate(card, changes) {
  var c = normalizeCard(card);
  var lines = ['✏️ 고객정보 변경 알림', '[' + valueOrDash(c.name) + ']'];
  changes.forEach(function (ch) {
    lines.push('📝 ' + ch.label + ' : 변경 전) ' + valueOrDash(ch.before) + ' / 변경 후) ' + valueOrDash(ch.after));
  });
  return lines.join('\n');
}

function formatFor(type, input) {
  if (type === 'customer_update') return formatCustomerUpdate(input.card, input.changes);
  if (type === 'new_company') return formatNewCompany(input.card);
  return formatMessage(input.card);
}

function validateInput(body, type) {
  var b = body || {};
  var companyId = text(b.companyId, LIMITS.companyId);
  if (!companyId) return { error: 'COMPANY_REQUIRED' };
  var card = normalizeCard(b.card);
  if (!card.name) return { error: 'NAME_REQUIRED' };
  var out = { companyId: companyId, card: card, trigger: b.trigger === 'retry' ? 'retry' : 'transition' };

  if (type === 'mou_confirmed') {
    var mouKey = text(b.mouKey, LIMITS.mouKey);
    if (!mouKey) return { error: 'MOU_KEY_REQUIRED' };
    out.mouKey = mouKey;
    return out;
  }
  if (type === 'customer_update') {
    var eventId = text(b.eventId, LIMITS.eventId);
    if (!eventId) return { error: 'EVENT_REQUIRED' };
    var changes = validateChanges(b.changes);
    if (changes.error) return changes;
    out.eventId = eventId;
    out.changes = changes.list;
    return out;
  }
  // new_company: 업체 ID와 등록 정보만 필요하다.
  return out;
}

// 변경 항목 검증: 1~MAX_CHANGES 개, 항목 이름·전후 값은 길이 제한. 빈 목록이면 보내지 않는다.
function validateChanges(raw) {
  if (!raw || !raw.length || raw.length > MAX_CHANGES) return { error: 'CHANGES_INVALID' };
  var list = [];
  for (var i = 0; i < raw.length; i++) {
    var ch = raw[i] || {};
    var label = text(ch.label, LIMITS.label);
    var before = text(ch.before, LIMITS.changeValue);
    var after = text(ch.after, LIMITS.changeValue);
    if (!label) return { error: 'CHANGES_INVALID' };
    if (before === after) continue;
    list.push({ label: label, before: before, after: after });
  }
  if (!list.length) return { error: 'NO_CHANGES' };
  return { list: list };
}

function digestHex(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function readRecord(props, key) {
  var raw = props.getProperty(key);
  return raw ? JSON.parse(raw) : null;
}

function writeRecord(props, key, rec) {
  props.setProperty(key, JSON.stringify(rec));
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
