'use strict';
// Apps Script 코드를 가짜 Apps Script 환경(속성·잠금·UrlFetch)에서 실행하는 모의 테스트. 실제 잔디·Google 호출은 없다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const SRC = fs.readFileSync(path.join(__dirname, 'Code.gs'), 'utf8');
const WEBHOOK = 'https://mock.invalid/jandi-webhook/SECRET-PATH';
const CARD_UID = 'card-shared-uid';

function makeEnv(opts) {
  const o = Object.assign({ uid: CARD_UID, webhookStatus: 200, lookupOk: true, props: {} }, opts || {});
  const store = Object.assign({
    JANDI_WEBHOOK_URL: WEBHOOK, FIREBASE_API_KEY: 'mock-api-key', CARD_SHARED_UID: CARD_UID,
  }, o.props);
  const calls = { webhook: [], lookup: [] };
  const props = {
    getProperty: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setProperty: (k, v) => { store[k] = String(v); },
  };
  const UrlFetchApp = {
    fetch(url, params) {
      if (url.startsWith('https://identitytoolkit.googleapis.com/')) {
        calls.lookup.push({ url, params });
        if (!o.lookupOk) return { getResponseCode: () => 400, getContentText: () => '{}' };
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ users: [{ localId: o.uid }] }) };
      }
      calls.webhook.push({ url, params });
      return { getResponseCode: () => o.webhookStatus, getContentText: () => '' };
    },
  };
  const ctx = {
    PropertiesService: { getScriptProperties: () => props },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    UrlFetchApp,
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(s) { return { text: s, setMimeType() { return this; } }; },
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest(alg, s) {
        return Array.from(crypto.createHash('sha256').update(s).digest()).map((b) => (b > 127 ? b - 256 : b));
      },
    },
    Date, JSON, String, Number, Array, Object, Math, Error, Set,
  };
  vm.runInNewContext(SRC, ctx);
  return { ctx, store, calls };
}

function post(ctx, body) {
  const out = ctx.doPost({ postData: { contents: JSON.stringify(body) } });
  return JSON.parse(out.text);
}

const CARD = {
  name: '테스트 가상업체', repName: '홍길동', address: '서울 테스트구 1', mobile: '010-0000-0000',
  phone: '', email: 'v@example.com', bizRegNo: '000-00-00000', payTermsType: 'prepay',
  mouDate: '2026.12.01', insight: '테스트 인사이트',
};
const REQ = (extra) => Object.assign({ idToken: 'ID-TOKEN', companyId: 'co-1', mouKey: '2026.12.01', trigger: 'transition', card: CARD }, extra || {});

test('토큰이 없거나 확인되지 않으면 발송하지 않는다', () => {
  const { ctx, calls } = makeEnv();
  assert.equal(post(ctx, REQ({ idToken: '' })).code, 'AUTH');
  const env2 = makeEnv({ lookupOk: false });
  assert.equal(post(env2.ctx, REQ()).code, 'AUTH');
  assert.equal(env2.calls.webhook.length, 0);
  assert.equal(calls.webhook.length, 0);
});

test('카드 공용 계정이 아니면 발송하지 않는다(외부인 차단)', () => {
  const env = makeEnv({ uid: 'someone-else' });
  const r = post(env.ctx, REQ());
  assert.equal(r.code, 'FORBIDDEN');
  assert.equal(env.calls.webhook.length, 0);
});

test('성공: 한 번 보내고 헤더·본문을 맞춘다, 응답에 웹훅 주소가 없다', () => {
  const env = makeEnv();
  const r = post(env.ctx, REQ());
  assert.equal(r.status, 'sent');
  assert.equal(env.calls.webhook.length, 1);
  const call = env.calls.webhook[0];
  assert.equal(call.url, WEBHOOK);
  assert.equal(call.params.headers.Accept, 'application/vnd.tosslab.jandi-v2+json');
  const body = JSON.parse(call.params.payload).body.split('\n');
  assert.equal(body[0], '🤝 신규 협력사 MOU 체결 완료');
  assert.equal(body[1], '[테스트 가상업체]');
  assert.equal(body[4], '📱 휴대폰 : 010-0000-0000');
  assert.equal(body[5], '📞 회사전화 : 미등록');
  assert.equal(body[8], '💰 거래유형 : 선납');
  assert.equal(body[9], '📅 협약 체결일 : 2026.12.01');
  assert.equal(body.length, 10, 'MOU 양식은 인사이트 줄 없이 10줄이다');
  assert.ok(!body.some(l => l.includes('고객 인사이트')), '인사이트 줄이 없어야 한다');
  assert.ok(!JSON.stringify(r).includes('SECRET-PATH'));
});

test('같은 체결 건은 두 번째부터 보내지 않는다(중복 방지)', () => {
  const env = makeEnv();
  post(env.ctx, REQ());
  const again = post(env.ctx, REQ());
  assert.equal(again.status, 'already_sent');
  assert.equal(env.calls.webhook.length, 1);
});

test('다른 체결일은 별도 건', () => {
  const env = makeEnv();
  post(env.ctx, REQ());
  post(env.ctx, REQ({ mouKey: '2027.01.05' }));
  assert.equal(env.calls.webhook.length, 2);
});

test('실패 기록 후 재발송 요청은 다시 보내고 성공으로 바뀐다', () => {
  const env = makeEnv({ webhookStatus: 500 });
  const f = post(env.ctx, REQ());
  assert.equal(f.status, 'failed');
  assert.equal(f.code, 'JANDI_HTTP_500');
  const env2 = makeEnv({ webhookStatus: 200, props: {} });
  // 같은 속성 저장소를 이어 쓰기 위해 실패 기록을 옮긴다
  Object.keys(env.store).filter((k) => k.startsWith('mou:')).forEach((k) => { env2.store[k] = env.store[k]; });
  const retry = post(env2.ctx, REQ({ trigger: 'retry' }));
  assert.equal(retry.status, 'sent');
  assert.equal(env2.calls.webhook.length, 1);
});

test('발송 중 표시가 살아 있으면 다른 요청을 막는다(2분)', () => {
  const env = makeEnv();
  // 같은 체결 건의 발송 중 기록을 직접 넣는다
  const digest = env.ctx.digestHex('co-1|2026.12.01');
  env.store['mou:' + digest] = JSON.stringify({ status: 'sending', startedAtMs: Date.now() });
  const r = post(env.ctx, REQ());
  assert.equal(r.status, 'in_progress');
  assert.equal(env.calls.webhook.length, 0);
});

test('웹훅 속성이 없으면 기록 없이 설정 오류', () => {
  const env = makeEnv({ props: { JANDI_WEBHOOK_URL: '' } });
  const r = post(env.ctx, REQ());
  assert.equal(r.code, 'NOT_CONFIGURED');
  assert.equal(env.calls.webhook.length, 0);
});

test('업체명·체결 건 키가 없으면 보내지 않는다', () => {
  const env = makeEnv();
  assert.equal(post(env.ctx, REQ({ card: { name: ' ' } })).code, 'NAME_REQUIRED');
  assert.equal(post(env.ctx, REQ({ companyId: '' })).code, 'COMPANY_REQUIRED');
  assert.equal(post(env.ctx, REQ({ mouKey: '' })).code, 'MOU_KEY_REQUIRED');
  assert.equal(env.calls.webhook.length, 0);
});

test('잘못된 본문은 BAD_REQUEST로 끝난다', () => {
  const env = makeEnv();
  const out = JSON.parse(env.ctx.doPost({ postData: { contents: 'not-json' } }).text);
  assert.equal(out.code, 'BAD_REQUEST');
  assert.equal(env.calls.webhook.length, 0);
});

test('GET 은 허용하지 않는다', () => {
  const env = makeEnv();
  assert.equal(JSON.parse(env.ctx.doGet({}).text).code, 'METHOD_NOT_ALLOWED');
});

// ---- 업무 유형별 라우팅 (신규 업체 등록 · 고객정보 수정) ----
const NEW_WEBHOOK = 'https://mock.invalid/jandi-new-company/SECRET-NEW';
const NEW_PROPS = { JANDI_NEW_COMPANY_WEBHOOK_URL: NEW_WEBHOOK };
const NEW_REQ = (extra) => Object.assign({ idToken: 'ID-TOKEN', type: 'new_company', companyId: 'co-9', trigger: 'transition', card: Object.assign({}, CARD, { registeredDate: '2026.12.08' }) }, extra || {});
const UPD_CHANGES = [
  { label: '대표자', before: '홍길동', after: '김철수' },
  { label: '휴대폰', before: '', after: '010-1111-2222' },
];
const UPD_REQ = (extra) => Object.assign({ idToken: 'ID-TOKEN', type: 'customer_update', companyId: 'co-1', eventId: 'evt-001', card: CARD, changes: UPD_CHANGES }, extra || {});

test('신규 업체: 전용 웹훅으로만 보내고 양식을 맞춘다', () => {
  const env = makeEnv({ props: NEW_PROPS });
  const r = post(env.ctx, NEW_REQ());
  assert.equal(r.status, 'sent');
  assert.equal(env.calls.webhook.length, 1);
  assert.equal(env.calls.webhook[0].url, NEW_WEBHOOK);
  const body = JSON.parse(env.calls.webhook[0].params.payload).body.split('\n');
  assert.equal(body[0], '🏢 신규 업체 등록');
  assert.equal(body[1], '[테스트 가상업체]');
  assert.equal(body[9], '📅 신규 등록일 : 2026.12.08');
  assert.ok(!JSON.stringify(r).includes('SECRET-NEW'));
});

test('신규 업체: 같은 업체는 한 번만 보낸다(중복 방지)', () => {
  const env = makeEnv({ props: NEW_PROPS });
  post(env.ctx, NEW_REQ());
  assert.equal(post(env.ctx, NEW_REQ()).status, 'already_sent');
  assert.equal(env.calls.webhook.length, 1);
});

test('신규 업체: 웹훅 속성이 없으면 MOU 웹훅으로 대신 보내지 않는다', () => {
  const env = makeEnv();   // JANDI_NEW_COMPANY_WEBHOOK_URL 없음
  const r = post(env.ctx, NEW_REQ());
  assert.equal(r.code, 'NOT_CONFIGURED');
  assert.equal(env.calls.webhook.length, 0);
});

test('신규 업체 발송 실패 후 재발송 요청은 다시 보낸다', () => {
  const env = makeEnv({ props: NEW_PROPS, webhookStatus: 500 });
  assert.equal(post(env.ctx, NEW_REQ()).code, 'JANDI_HTTP_500');
  const env2 = makeEnv({ props: NEW_PROPS, webhookStatus: 200 });
  Object.keys(env.store).filter((k) => k.startsWith('newco:')).forEach((k) => { env2.store[k] = env.store[k]; });
  assert.equal(post(env2.ctx, NEW_REQ({ trigger: 'retry' })).status, 'sent');
  assert.equal(env2.calls.webhook.length, 1);
});

test('고객정보 수정: 변경 전·후 항목만 한 메시지로 보낸다(공용 MOU 웹훅)', () => {
  const env = makeEnv({ props: NEW_PROPS });
  const r = post(env.ctx, UPD_REQ());
  assert.equal(r.status, 'sent');
  assert.equal(env.calls.webhook.length, 1);
  assert.equal(env.calls.webhook[0].url, WEBHOOK);
  const body = JSON.parse(env.calls.webhook[0].params.payload).body.split('\n');
  assert.equal(body[0], '✏️ 고객정보 변경 알림');
  assert.equal(body[1], '[테스트 가상업체]');
  assert.equal(body[2], '📝 대표자 : 변경 전) 홍길동 / 변경 후) 김철수');
  assert.equal(body[3], '📝 휴대폰 : 변경 전) 미등록 / 변경 후) 010-1111-2222');
  assert.equal(body.length, 4);
});

test('고객정보 수정: 같은 발송 요청 ID는 두 번 보내지 않는다', () => {
  const env = makeEnv();
  post(env.ctx, UPD_REQ());
  assert.equal(post(env.ctx, UPD_REQ()).status, 'already_sent');
  assert.equal(env.calls.webhook.length, 1);
});

test('고객정보 수정: 다른 저장(새 요청 ID)은 별도로 보낸다', () => {
  const env = makeEnv();
  post(env.ctx, UPD_REQ());
  post(env.ctx, UPD_REQ({ eventId: 'evt-002' }));
  assert.equal(env.calls.webhook.length, 2);
});

test('고객정보 수정: 변경이 없으면 보내지 않는다', () => {
  const env = makeEnv();
  const same = [{ label: '대표자', before: '같음', after: '같음' }];
  assert.equal(post(env.ctx, UPD_REQ({ changes: same })).code, 'NO_CHANGES');
  assert.equal(post(env.ctx, UPD_REQ({ changes: [] })).code, 'CHANGES_INVALID');
  assert.equal(env.calls.webhook.length, 0);
});

test('고객정보 수정 실패 후 재발송 요청은 다시 보낸다', () => {
  const env = makeEnv({ webhookStatus: 500 });
  assert.equal(post(env.ctx, UPD_REQ()).code, 'JANDI_HTTP_500');
  const env2 = makeEnv({ webhookStatus: 200 });
  Object.keys(env.store).filter((k) => k.startsWith('upd:')).forEach((k) => { env2.store[k] = env.store[k]; });
  assert.equal(post(env2.ctx, UPD_REQ({ trigger: 'retry' })).status, 'sent');
});

test('알 수 없는 업무 유형은 보내지 않는다', () => {
  const env = makeEnv({ props: NEW_PROPS });
  assert.equal(post(env.ctx, NEW_REQ({ type: 'something_else' })).code, 'UNKNOWN_EVENT');
  assert.equal(env.calls.webhook.length, 0);
});

test('type 없는 기존 MOU 요청은 그대로 MOU 웹훅으로 간다(호환)', () => {
  const env = makeEnv({ props: NEW_PROPS });
  assert.equal(post(env.ctx, REQ()).status, 'sent');
  assert.equal(env.calls.webhook[0].url, WEBHOOK);
});
