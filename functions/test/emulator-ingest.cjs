'use strict';
// Firestore 에뮬레이터 통합 테스트. 실행: firebase emulators:exec --only firestore "node test/emulator-ingest.cjs"
// 실제 Firebase 프로젝트·계정·비밀값을 쓰지 않는다. 프로젝트 id 는 로컬 가짜 값.
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const { createQuestionnaireIngest } = require('../src/questionnaireIngest');
const { createFirestoreStore } = require('../src/firebaseAdapters');

const UID = 'emu-owner';
const TOKEN = 'emu-token-0123456789abcdef';

(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('에뮬레이터 호스트가 설정되지 않았습니다');
  // 매 실행마다 에뮬레이터 데이터를 비운다(이전 실행 데이터가 남지 않도록)
  await fetch('http://' + process.env.FIRESTORE_EMULATOR_HOST + '/emulator/v1/projects/demo-pour-test/databases/(default)/documents', { method: 'DELETE' });
  admin.initializeApp({ projectId: 'demo-pour-test' });
  const db = admin.firestore();
  db.settings({ ignoreUndefinedProperties: true });
  const store = createFirestoreStore(db);
  const handler = createQuestionnaireIngest({ store, ownerUid: UID, token: TOKEN, now: () => '2026-12-07T03:00:00.000Z' });

  // 기존 고객 데이터 (모의)
  const companiesRef = db.doc('users/' + UID + '/shin2/companies');
  const companies = [{ id: 'co-a', bizNo: '123-456-7890', name: '기존 고객 A', memo: '기존 메모', phone: '010-0000-0000' }];
  await companiesRef.set({ value: companies, updatedAt: 'seed', localRev: 1 });

  const payload = (over) => Object.assign({
    submissionId: 'formrow-e2e-2', biz_no: '1234567890', biz_name: '테스트 업체', submittedAt: '2026-12-07T01:00:00.000Z',
    capital_band: 'c3', license: ['general'], apt_prime_2y: '3-5', apt_direct_2y: '3-5', mgmt_sales: 'yes',
    m_role: 'a', m_lrp: 'a', m_flow: 'a', phone: '010-9999-9999',
  }, over || {});
  const H = { 'x-ingest-token': TOKEN };

  // 1) 인증 실패
  let r = await handler({ method: 'POST', headers: {}, body: payload() });
  assert.equal(r.status, 401);

  // 2) 매칭 저장
  r = await handler({ method: 'POST', headers: H, body: payload() });
  assert.deepEqual(r.body, { result: 'matched' });
  const resp = (await db.doc('users/' + UID + '/shin2/googleFormResponses').get()).data();
  assert.equal(resp.value.byCompany['co-a'].capital_band, 'c3');
  assert.equal(resp.value.byCompany['co-a'].phone, undefined, '연락처는 저장하지 않음(허용 목록 밖)');

  // 3) 기존 고객 정보는 그대로
  const after = (await companiesRef.get()).data();
  assert.deepEqual(after, { value: companies, updatedAt: 'seed', localRev: 1 });

  // 4) 재전송 멱등
  r = await handler({ method: 'POST', headers: H, body: payload() });
  assert.equal(r.body.result, 'duplicate_submission');

  // 5) 미매칭 → 신규 등록 없음
  r = await handler({ method: 'POST', headers: H, body: payload({ submissionId: 'formrow-e2e-3', biz_no: '9999999999' }) });
  assert.equal(r.body.result, 'unmatched');
  assert.equal((await companiesRef.get()).data().value.length, 1);

  // 6) 더 오래된 응답은 무시
  r = await handler({ method: 'POST', headers: H, body: payload({ submissionId: 'formrow-e2e-4', submittedAt: '2026-11-01T00:00:00Z', m_role: 'b' }) });
  assert.equal(r.body.result, 'older_ignored');

  // 7) 허용 목록 밖 필드는 저장되지 않음
  r = await handler({ method: 'POST', headers: H, body: payload({ submissionId: 'formrow-e2e-5', submittedAt: '2026-12-08T00:00:00Z', admin: true, m_role: 'c' }) });
  assert.equal(r.body.result, 'matched');
  const latest = (await db.doc('users/' + UID + '/shin2/googleFormResponses').get()).data().value.byCompany['co-a'];
  assert.equal(latest.admin, undefined);
  assert.equal(latest.phone, undefined);
  assert.equal(latest.m_role, 'c');

  await admin.app().delete();
  console.log('EMULATOR INGEST TEST PASS');
})().catch(async (e) => { console.error('EMULATOR INGEST TEST FAIL:', e.message); try { await admin.app().delete(); } catch (_) {} process.exit(1); });
