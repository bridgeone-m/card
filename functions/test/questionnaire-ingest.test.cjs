'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createQuestionnaireIngest, sanitizePayload } = require('../src/questionnaireIngest');

const UID = 'owner-uid';
const TOKEN = 'test-token-0123456789';
const companiesPath = 'users/' + UID + '/shin2/companies';
const responsesPath = 'users/' + UID + '/shin2/googleFormResponses';

function fakeStore(initial) {
  const docs = JSON.parse(JSON.stringify(initial || {}));
  const writes = [];
  return {
    docs, writes,
    transaction: async (fn) => {
      const staged = {};
      const t = {
        get: async (p) => (p in staged ? staged[p] : (docs[p] === undefined ? null : JSON.parse(JSON.stringify(docs[p])))),
        set: (p, d) => { staged[p] = d; writes.push(p); },
      };
      const out = await fn(t);
      Object.keys(staged).forEach((p) => { docs[p] = staged[p]; });
      return out;
    },
  };
}

const payload = (over) => Object.assign({
  submissionId: 'S-1', biz_no: '123-456-7890', biz_name: '테스트업체',
  submittedAt: '2026-12-07T01:00:00.000Z', capital_band: 'c3', license: ['general'],
}, over || {});
const headers = { 'x-ingest-token': TOKEN };
const companies = [{ id: 'co1', bizNo: '1234567890', name: '기존업체', memo: '보존' }];

function make(store) {
  return createQuestionnaireIngest({ store, ownerUid: UID, token: TOKEN, now: () => '2026-12-07T02:00:00.000Z' });
}

test('인증: 토큰이 없거나 틀리면 401, 저장 없음', async () => {
  const store = fakeStore({ [companiesPath]: { value: companies } });
  const h = make(store);
  assert.equal((await h({ method: 'POST', headers: {}, body: payload() })).status, 401);
  assert.equal((await h({ method: 'POST', headers: { 'x-ingest-token': 'wrong' }, body: payload() })).status, 401);
  assert.equal(store.writes.length, 0);
});

test('GET 등 다른 메서드는 405', async () => {
  const h = make(fakeStore());
  assert.equal((await h({ method: 'GET', headers, body: {} })).status, 405);
});

test('형식 오류: 사업자번호·제출ID·발송 시각이 잘못되면 400, 저장 없음', async () => {
  const store = fakeStore({ [companiesPath]: { value: companies } });
  const h = make(store);
  assert.equal((await h({ method: 'POST', headers, body: payload({ biz_no: '12' }) })).status, 400);
  assert.equal((await h({ method: 'POST', headers, body: payload({ submissionId: '' }) })).status, 400);
  assert.equal((await h({ method: 'POST', headers, body: payload({ submittedAt: 'x' }) })).status, 400);
  assert.equal(store.writes.length, 0);
});

test('매칭 1건: googleFormResponse 저장, 기존 companies 는 쓰지 않음', async () => {
  const store = fakeStore({ [companiesPath]: { value: companies } });
  const res = await make(store)({ method: 'POST', headers, body: payload() });
  assert.deepEqual(res.body, { result: 'matched' });
  assert.deepEqual(store.writes, [responsesPath]);
  const saved = store.docs[responsesPath].value.byCompany.co1;
  assert.equal(saved.capital_band, 'c3');
  assert.equal(saved.biz_no, '1234567890');
  assert.equal(store.docs[companiesPath].value[0].memo, '보존');
});

test('미매칭: 신규 등록하지 않고 기록만 남김', async () => {
  const store = fakeStore({ [companiesPath]: { value: companies } });
  const res = await make(store)({ method: 'POST', headers, body: payload({ biz_no: '9999999999' }) });
  assert.equal(res.body.result, 'unmatched');
  assert.equal(store.docs[companiesPath].value.length, 1);
  assert.deepEqual(store.writes, [responsesPath]);
  assert.equal(store.docs[responsesPath].value.byCompany.co1, undefined);
});

test('중복 매칭(같은 사업자번호 업체 2곳): 저장하지 않음', async () => {
  const store = fakeStore({ [companiesPath]: { value: [{ id: 'a', bizNo: '1234567890' }, { id: 'b', bizNo: '1234567890' }] } });
  const res = await make(store)({ method: 'POST', headers, body: payload() });
  assert.equal(res.body.result, 'ambiguous');
  assert.equal(Object.keys(store.docs[responsesPath].value.byCompany).length, 0);
});

test('같은 제출 재전송은 한 번만 처리', async () => {
  const store = fakeStore({ [companiesPath]: { value: companies } });
  const h = make(store);
  await h({ method: 'POST', headers, body: payload() });
  const again = await h({ method: 'POST', headers, body: payload() });
  assert.equal(again.body.result, 'duplicate_submission');
});

test('같은 업체의 더 오래된 응답은 덮어쓰지 않음', async () => {
  const store = fakeStore({ [companiesPath]: { value: companies } });
  const h = make(store);
  await h({ method: 'POST', headers, body: payload({ submissionId: 'S-new', submittedAt: '2026-12-05T00:00:00Z', m_role: 'c' }) });
  const old = await h({ method: 'POST', headers, body: payload({ submissionId: 'S-old', submittedAt: '2026-12-01T00:00:00Z', m_role: 'b' }) });
  assert.equal(old.body.result, 'older_ignored');
  assert.equal(store.docs[responsesPath].value.byCompany.co1.m_role, 'c');
});

test('허용되지 않은 필드는 저장하지 않음', async () => {
  const r = sanitizePayload(payload({ admin_note: '주입', role: 'admin', ceo: '대표' }));
  assert.equal(r.ok, true);
  assert.equal(r.value.admin_note, undefined);
  assert.equal(r.value.role, undefined);
  assert.equal(r.value.ceo, undefined, '대표자명은 저장하지 않음');
});

test('응답 본문에는 개인정보 없이 결과 코드만 돌려줌', async () => {
  const store = fakeStore({ [companiesPath]: { value: companies } });
  const res = await make(store)({ method: 'POST', headers, body: payload({ phone: '010-1234-5678' }) });
  assert.equal(JSON.stringify(res.body).includes('010-1234-5678'), false);
  assert.deepEqual(Object.keys(res.body), ['result']);
});
