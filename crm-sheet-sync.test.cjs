'use strict';
// crm-sheet-sync.js 단위 테스트: 행 만들기, 변경 감지, 재시도 큐, 설정 꺼짐. 실제 네트워크 호출은 없다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('./crm-sheet-sync.js');

const NOW = '2026-12-10T09:00:00.000Z';

function st(key, state, dateDisplay) {
  return { key: key, state: state, dateDisplay: dateDisplay || '' };
}
function stagesOf(q, m1, m2, mou) {
  return [st('q', q[0], q[1]), st('m1', m1[0], m1[1]), st('m2', m2[0], m2[1]), st('mou', mou[0], mou[1])];
}
const NONE = ['waiting', ''];

test('companyRow: 등록일이 없으면 미확인, 있으면 날짜', () => {
  const noDate = L.companyRow({ id: 'c1', name: '가업체', address: '부산광역시 동래구 온천동' }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, {});
  assert.equal(noDate['최초 등록일'], '미확인');
  const withDate = L.companyRow({ id: 'c2', name: '나업체', createdAt: '2026-03-05T12:00:00' }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, {});
  assert.equal(withDate['최초 등록일'], '2026.03.05');
});

test('companyRow: MOU 체결일은 완료된 날짜만, 완료인데 날짜 모르면 미확인, 미체결은 빈 칸', () => {
  const done = L.companyRow({ id: 'c1', name: 'a' }, [], stagesOf(NONE, NONE, NONE, ['done', '2026-3-7']), NOW, {});
  assert.equal(done['MOU 체결일'], '2026.03.07');
  const doneNoDay = L.companyRow({ id: 'c2', name: 'b' }, [], stagesOf(NONE, NONE, NONE, ['done', '완료']), NOW, {});
  assert.equal(doneNoDay['MOU 체결일'], '미확인');
  const notYet = L.companyRow({ id: 'c3', name: 'c' }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, {});
  assert.equal(notYet['MOU 체결일'], '');
});

test('companyRow: 예정(scheduled) 날짜는 사실로 쓰지 않는다', () => {
  const row = L.companyRow({ id: 'c1', name: 'a' }, [], stagesOf(NONE, ['scheduled', '2026.12.20'], NONE, NONE), NOW, {});
  assert.equal(row['1차미팅일'], '');
});

test('companyRow: 개인정보(담당자·전화·이메일)는 행에 넣지 않는다', () => {
  const row = L.companyRow({ id: 'c1', name: 'a', repName: '홍길동', mobile: '010-1111-2222', email: 'x@y.z', contactName: '김담당' }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, {});
  const text = JSON.stringify(row);
  assert.ok(!text.includes('홍길동') && !text.includes('010-1111') && !text.includes('x@y.z') && !text.includes('김담당'));
  assert.equal(row['담당자'], '');
});

test('companyRow: 거래유형 라벨, 지역은 앞 두 단어, B2B코드 옵션 연결', () => {
  const row = L.companyRow({ id: 'c1', name: 'a', address: '서울특별시 강남구 테헤란로 1', payTerms: { type: 'guarantee' } }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, { b2bCodeOf: () => 'B2B007' });
  assert.equal(row['지역'], '서울특별시 강남구');
  assert.equal(row['거래유형'], '보증보험');
  assert.equal(row['B2B코드'], 'B2B007');
});

test('agreementStage: 단계 순서대로 판정', () => {
  assert.equal(L.agreementStage(L.stageSnapshot(stagesOf(NONE, NONE, NONE, NONE))), '질문서 전');
  assert.equal(L.agreementStage(L.stageSnapshot(stagesOf(['waiting', '2026.01.02'], NONE, NONE, NONE))), '질문서 발송');
  assert.equal(L.agreementStage(L.stageSnapshot(stagesOf(['done', '2026.01.05'], ['done', '2026.02.01'], NONE, NONE))), '1차미팅 완료');
  assert.equal(L.agreementStage(L.stageSnapshot(stagesOf(['done', '2026.01.05'], ['done', '2026.02.01'], ['done', '2026.03.01'], ['done', '2026.03.10']))), 'MOU 체결');
});

test('supportStage: 1단계 문의 → 2단계 요청, 샘플 요청은 지원 단계에 안 든다', () => {
  assert.equal(L.supportStage([{ requestType: '기술자문문의' }]), '1단계 문의');
  assert.equal(L.supportStage([{ requestType: '기술자문문의' }, { requestType: '컨설팅요청_통합' }]), '2단계 요청');
  assert.equal(L.supportStage([{ requestType: '샘플카달로그요청' }]), '');
  assert.equal(L.supportStage([]), '');
});

test('usageRows: 날짜순, 첫 요청만 최초 이용 Y, 날짜 없는 기록은 건너뜀', () => {
  const co = { id: 'c1', name: 'a' };
  const rows = L.usageRows(co, [
    { requestType: '컨설팅요청_통합', requestDate: '2026-07-10T01:00:00.000Z', siteName: '단지B', sourceId: 'X2' },
    { requestType: '기술자문문의', requestDate: '2026-06-01T01:00:00.000Z', siteName: '단지A', sourceId: 'X1' },
    { requestType: '기술자문문의', requestDate: '', siteName: '단지C', sourceId: 'X3' }
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]['서비스 유형'], '기술자문문의');
  assert.equal(rows[0]['최초 이용 여부'], 'Y');
  assert.equal(rows[1]['최초 이용 여부'], 'N');
  assert.equal(rows[0]['이용키'], '기술자문문의|X1');
  assert.equal(rows[0]['이용 월'], '2026-06');
});

test('stageEvents: 바뀐 단계만 이력이 되고, 같으면 없다', () => {
  const co = { id: 'c1', name: 'a' };
  const before = L.stageSnapshot(stagesOf(NONE, NONE, NONE, NONE));
  const after = L.stageSnapshot(stagesOf(NONE, NONE, NONE, ['done', '2026.03.10']));
  const ev = L.stageEvents(co, before, after, NOW);
  assert.equal(ev.length, 1);
  assert.equal(ev[0]['단계'], 'mou');
  assert.equal(ev[0]['변경 후'], '완료 2026.03.10');
  assert.equal(ev[0]['변경 전'], '대기');
  assert.equal(L.stageEvents(co, after, after, NOW).length, 0);
});

// ---- 동기화 실행 (가짜 저장소·가짜 fetch) ----

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    raw: m
  };
}
function fakeBridge(companies, requests) {
  return {
    companies: () => companies,
    requests: () => requests || new Map(),
    stages: (co) => co._stages,
    b2bCodeOf: () => ''
  };
}
function co(id, extra) {
  return Object.assign({ id: id, name: '업체' + id, _stages: stagesOf(NONE, NONE, NONE, NONE) }, extra || {});
}
function makeSync(opts) {
  const o = Object.assign({ endpoint: 'https://mock.invalid/exec', ok: true, tokenFails: false }, opts || {});
  const calls = [];
  const sync = L.createCrmSheetSync({
    storage: o.storage || fakeStorage(),
    config: () => ({ endpoint: o.endpoint }),
    getToken: () => (o.tokenFails ? Promise.reject(new Error('AUTH')) : Promise.resolve('tok')),
    fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push({ url, action: body.action, rows: body.rows, token: body.idToken });
      if (body.action === 'listCompanyIds') {
        return { json: async () => (o.listFails ? { ok: false, code: 'SERVER' } : { ok: true, ids: o.sheetIds || [], duplicateIds: o.dupIds || [] }) };
      }
      const okNow = typeof o.ok === 'function' ? o.ok(calls.length) : o.ok;
      return { json: async () => (okNow ? { ok: true } : { ok: false, code: 'SERVER' }) };
    },
    now: () => NOW
  });
  return { sync, calls, storage: o.storage };
}

test('설정이 비어 있으면 아무것도 보내지 않는다', async () => {
  const { sync, calls } = makeSync({ endpoint: '' });
  const r = await sync.syncNow(fakeBridge([co('c1')]));
  assert.equal(r.status, 'NOT_CONFIGURED');
  assert.equal(calls.length, 0);
});

test('첫 동기화는 업체 행을 보내고 이력은 만들지 않는다(기준만 저장)', async () => {
  const storage = fakeStorage();
  const { sync, calls } = makeSync({ storage });
  const r = await sync.syncNow(fakeBridge([co('c1'), co('c2')]));
  assert.equal(r.status, 'DONE');
  assert.equal(r.sent, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, 'upsertCompanies');
  assert.equal(calls[0].token, 'tok');
});

test('두 번째 동기화는 바뀐 것이 없으면 아무것도 보내지 않는다', async () => {
  const storage = fakeStorage();
  const { sync, calls } = makeSync({ storage });
  await sync.syncNow(fakeBridge([co('c1')]));
  const before = calls.length;
  const r = await sync.syncNow(fakeBridge([co('c1')]));
  assert.equal(r.status, 'DONE');
  assert.equal(calls.length, before);
});

test('MOU가 체결되면 다음 동기화에서 단계 이력 한 건을 보낸다', async () => {
  const storage = fakeStorage();
  const { sync, calls } = makeSync({ storage });
  await sync.syncNow(fakeBridge([co('c1')]));
  const changed = co('c1', { _stages: stagesOf(NONE, NONE, NONE, ['done', '2026.03.10']) });
  await sync.syncNow(fakeBridge([changed]));
  const ev = calls.filter((c) => c.action === 'appendStageEvents');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].rows.length, 1);
  assert.equal(ev[0].rows[0]['단계'], 'mou');
});

test('실패하면 묶음을 큐에 남기고, 다음 동기화에서 이어서 보낸다', async () => {
  const storage = fakeStorage();
  let serverOk = false;
  const { sync, calls } = makeSync({ storage, ok: () => serverOk });
  const first = await sync.syncNow(fakeBridge([co('c1'), co('c2')]));
  assert.equal(first.status, 'PENDING');
  assert.equal(first.code, 'SERVER');
  assert.equal(first.pending, 2);
  assert.ok(JSON.parse(storage.getItem('shin2.crmSheet.state.v3')).queue.length >= 1, '큐가 저장소에 남아야 한다');
  serverOk = true;
  const second = await sync.syncNow(fakeBridge([co('c1'), co('c2')]));
  assert.equal(second.status, 'DONE');
  assert.equal(second.pending, 0);
  assert.equal(second.sent, 2);
  // 첫 시도 1회 실패 + 재시도 1회 성공 = 호출 2회 (같은 묶음을 다시 보낸다)
  assert.equal(calls.length, 2);
  assert.equal(calls[0].rows.length, 2);
  assert.equal(calls[1].rows.length, 2);
});

test('로그인 토큰을 못 얻으면 AUTH로 멈추고 큐에 남긴다', async () => {
  const { sync, calls } = makeSync({ tokenFails: true });
  const r = await sync.syncNow(fakeBridge([co('c1')]));
  assert.equal(r.status, 'PENDING');
  assert.equal(r.code, 'AUTH');
  assert.equal(calls.length, 0);
  assert.equal(r.pending, 1);
});

test('업체 450곳은 묶음 크기(BATCH_SIZE)씩 나눠 보내고, 묶음은 짧게 유지한다', async () => {
  const list = [];
  for (let i = 1; i <= 450; i++) list.push(co('c' + i));
  const { sync, calls } = makeSync();
  const n = L.BATCH_SIZE;
  assert.ok(n <= 50, '수신 쪽이 한 번에 쓰는 행이 많으면 20초 제한을 넘는다');
  const r = await sync.syncNow(fakeBridge(list));
  assert.equal(r.status, 'DONE');
  const up = calls.filter((c) => c.action === 'upsertCompanies');
  const expected = [];
  for (let left = 450; left > 0; left -= n) expected.push(Math.min(n, left));
  assert.deepEqual(up.map((c) => c.rows.length), expected);
});

test('companyRow: 질문서 발송일·회신일 분리, 회신 완료인데 날짜 모르면 미확인, 발송 전은 빈 칸', () => {
  const sentReplied = L.companyRow({ id: 'c1', name: 'a' }, [], stagesOf(['done', '2026.01.05'], NONE, NONE, NONE), NOW,
    { questionnaire: () => ({ sent: '2026.01.05', reply: '2026.01.09' }) });
  assert.equal(sentReplied['질문서 발송일'], '2026.01.05');
  assert.equal(sentReplied['질문서 회신일'], '2026.01.09');
  const replyNoDay = L.companyRow({ id: 'c2', name: 'b' }, [], stagesOf(['done', '완료'], NONE, NONE, NONE), NOW, {});
  assert.equal(replyNoDay['질문서 회신일'], '미확인');
  assert.equal(replyNoDay['질문서 발송일'], '미확인');
  const sentOnly = L.companyRow({ id: 'c3', name: 'c' }, [], stagesOf(['waiting', '2026.02.01'], NONE, NONE, NONE), NOW,
    { questionnaire: () => ({ sent: '2026.02.01', reply: '' }) });
  assert.equal(sentOnly['질문서 발송일'], '2026.02.01');
  assert.equal(sentOnly['질문서 회신일'], '');
  const notSent = L.companyRow({ id: 'c4', name: 'd' }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, {});
  assert.equal(notSent['질문서 발송일'], '');
  assert.equal(notSent['질문서 회신일'], '');
  assert.ok(L.COMPANY_HEADERS.indexOf('질문서 발송일') > -1 && L.COMPANY_HEADERS.indexOf('질문서 회신일') > -1);
  assert.equal(L.COMPANY_HEADERS.indexOf('질문서일'), -1);
});

test('companyRow: 삭제된 업체도 행에 들어가며 삭제 여부·삭제일·사유를 적는다', () => {
  const del = L.companyRow({ id: 'c1', name: 'a', deletedAt: '2026-05-01T09:00:00', deleteReason: '중복 등록' }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, {});
  assert.equal(del['삭제 여부'], '삭제');
  assert.equal(del['삭제 사유'], '중복 등록');
  assert.match(del['삭제일'], /2026/);
  const agr = L.companyRow({ id: 'c2', name: 'b', deletedAt: '2026-05-02T09:00:00', deleteType: 'agreementInvalidated' }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, {});
  assert.equal(agr['삭제 여부'], '협약 무효');
  const pending = L.companyRow({ id: 'c3', name: 'c', deletedAt: '2026-05-03T09:00:00', permanentDeletePending: { requestedAt: NOW } }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, {});
  assert.equal(pending['삭제 여부'], '영구삭제 대기');
  const live = L.companyRow({ id: 'c4', name: 'd' }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, {});
  assert.equal(live['삭제 여부'], '활성');
  assert.equal(live['삭제일'], '');
  assert.equal(live['삭제 사유'], '');
  assert.ok(L.COMPANY_HEADERS.indexOf('삭제 사유') > -1 && L.COMPANY_HEADERS.indexOf('동기화 일시') === 15);
});

test('미팅: 진행일은 기록된 날짜, 예정일은 따로 쓰고, 완료인데 날짜가 없으면 미확인', () => {
  const meetings = () => ({ m1Actual: '2026.03.05', m1Scheduled: '', m2Scheduled: '2026.12.20', m2Actual: '' });
  const row = L.companyRow({ id: 'c1', name: 'a' }, [], stagesOf(NONE, ['done', '2026-03-05'], ['scheduled', '2026.12.20'], NONE), NOW, { meetings });
  assert.equal(row['1차미팅일'], '2026.03.05');
  assert.equal(row['2차미팅일'], '');
  assert.equal(row['2차미팅 예정일'], '2026.12.20');
  assert.equal(row['1차미팅 예정일'], '');
  const noDate = L.companyRow({ id: 'c2', name: 'b' }, [], stagesOf(NONE, ['done', '완료'], NONE, NONE), NOW, { meetings: () => ({}) });
  assert.equal(noDate['1차미팅일'], '미확인');
  const none = L.companyRow({ id: 'c3', name: 'c' }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, {});
  assert.equal(none['1차미팅일'], '');
  assert.equal(none['2차미팅 예정일'], '');
  assert.ok(L.COMPANY_HEADERS.indexOf('1차미팅 예정일') > -1 && L.COMPANY_HEADERS.indexOf('2차미팅 예정일') > -1);
  assert.equal(L.COMPANY_HEADERS[L.COMPANY_HEADERS.length - 1], '잔디 정보변경 알림');
  assert.ok(L.COMPANY_HEADERS.indexOf('잔디 MOU 알림') > -1);
});

test('협약 단계: 질문서 회신이 있으면 질문서 회신, 단계 객체({stages})로 와도 같은 결과', () => {
  const list = stagesOf(['done', '2026-03-05'], NONE, NONE, NONE);
  const asArray = L.companyRow({ id: 'c1', name: '가업체' }, [], list, NOW, {});
  const asObject = L.companyRow({ id: 'c1', name: '가업체' }, [], { stages: list, currentIdx: 0, hasAny: true }, NOW, {});
  assert.equal(asArray['협약 단계'], '질문서 회신');
  assert.equal(asObject['협약 단계'], '질문서 회신');
});

test('협약 확정: 수동 MOU 확정만 된 업체는 MOU 체결(날짜는 미확인), 협약 종료는 따로 표시', () => {
  const manual = L.companyRow({ id: 'c1', name: 'a' }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, { agreement: () => ({ mouConfirmed: true, terminated: false }) });
  assert.equal(manual['협약 단계'], 'MOU 체결');
  assert.equal(manual['MOU 체결일'], '미확인');
  const ended = L.companyRow({ id: 'c2', name: 'b' }, [], stagesOf(NONE, NONE, NONE, ['done', '2026-03-07']), NOW, { agreement: () => ({ mouConfirmed: false, terminated: true }) });
  assert.equal(ended['협약 단계'], '협약 종료');
  const plain = L.companyRow({ id: 'c3', name: 'c' }, [], stagesOf(NONE, NONE, NONE, NONE), NOW, { agreement: () => ({ mouConfirmed: false, terminated: false }) });
  assert.equal(plain['협약 단계'], '질문서 전');
  assert.equal(plain['MOU 체결일'], '');
});

test('단계 변경 이력: 이전 기록에 단계가 없으면(기준선) 변경으로 쓰지 않는다', () => {
  const now = { q: { state: 'done', day: '2026.03.05' } };
  assert.deepEqual(L.stageEvents({ id: 'c1', name: 'a' }, {}, now, NOW), []);
  const before = { q: { state: 'waiting', day: '2026.02.01' } };
  const ev = L.stageEvents({ id: 'c1', name: 'a' }, before, now, NOW);
  assert.equal(ev.length, 1);
  assert.equal(ev[0]['변경 전'] !== undefined, true);
});

test('전체 동기화: 변경이 없어도 업체를 전부 다시 보내고, 단계 기준선은 유지해 가짜 이력을 만들지 않는다', async () => {
  const { sync, calls } = makeSync();
  const stagesDone = stagesOf(['done', '2026.03.05'], NONE, NONE, NONE);
  await sync.syncNow(fakeBridge([co('c1', { _stages: stagesDone })]));
  const again = await sync.syncNow(fakeBridge([co('c1', { _stages: stagesDone })]));
  assert.equal(again.planned.companies, 0);
  const full = await sync.fullSync(fakeBridge([co('c1', { _stages: stagesDone })]));
  assert.equal(full.planned.companies, 1);
  assert.equal(full.planned.events, 0);
  assert.equal(calls.filter((c) => c.action === 'upsertCompanies').length, 2);
});

test('마지막 동기화 결과를 저장하고 화면에 보여 줄 수 있다', async () => {
  const { sync } = makeSync();
  await sync.syncNow(fakeBridge([co('c1'), co('c2')]));
  const s = sync.status();
  assert.equal(s.last.status, 'DONE');
  assert.equal(s.last.sent, 2);
  assert.equal(s.last.pending, 0);
  assert.equal(s.last.at, NOW);
  assert.equal(s.running, false);
});

test('서버가 실패하면 마지막 결과는 PENDING과 오류 코드로 남고, 대기 행 수가 보인다', async () => {
  const { sync } = makeSync({ ok: false });
  await sync.syncNow(fakeBridge([co('c1'), co('c2')]));
  const s = sync.status();
  assert.equal(s.last.status, 'PENDING');
  assert.equal(s.last.code, 'SERVER');
  assert.equal(s.pending, 2);
});

test('시트 대조: 앱에만 있는 업체는 누락, 중복 ID와 시트에만 있는 업체를 센다', async () => {
  const { sync } = makeSync({ sheetIds: ['c1', 'c9'], dupIds: ['c1'] });
  const r = await sync.reconcile(fakeBridge([co('c1'), co('c2')]));
  assert.equal(r.status, 'DONE');
  assert.equal(r.appCount, 2);
  assert.equal(r.sheetCount, 2);
  assert.equal(r.missing, 1);
  assert.deepEqual(r.missingSample, ['c2']);
  assert.equal(r.extra, 1);
  assert.equal(r.duplicates, 1);
  assert.equal(sync.status().check.missing, 1);
});

test('시트 대조: 시트가 실패하면 FAILED와 코드, 엔드포인트가 없으면 NOT_CONFIGURED', async () => {
  const failing = makeSync({ listFails: true });
  const f = await failing.sync.reconcile(fakeBridge([co('c1')]));
  assert.equal(f.status, 'FAILED');
  assert.equal(f.code, 'SERVER');
  const none = makeSync({ endpoint: '' });
  assert.equal((await none.sync.reconcile(fakeBridge([co('c1')]))).status, 'NOT_CONFIGURED');
});

test('전체 동기화를 두 번 눌러도 대기 행이 두 배가 되지 않는다', async () => {
  const { sync } = makeSync({ ok: false });
  const bridge = fakeBridge([co('c1'), co('c2')]);
  const first = await sync.fullSync(bridge);
  const pendingFirst = first.pending;
  const second = await sync.fullSync(bridge);
  assert.equal(second.pending, pendingFirst);
  assert.equal(sync.pendingRows(), pendingFirst);
});
test("잔디 발송 기록: 발송 완료일·실패·확인 필요를 글로 쓰고, 기록이 없으면 빈 칸", () => {
  const base = { id: "c1", name: "가" };
  const row = (extra) => L.companyRow(Object.assign({}, base, extra), [], stagesOf(NONE, NONE, NONE, NONE), NOW, {});
  assert.equal(row({ jandiMouNotice: { status: "sent", at: "2026-12-10T12:00:00" } })["잔디 MOU 알림"], "발송 완료 2026.12.10");
  assert.equal(row({ jandiNewCompanyNotice: { status: "failed", at: "2026-12-10T12:00:00" } })["잔디 신규 업체 알림"], "발송 실패");
  assert.equal(row({ jandiUpdateNotice: { status: "unknown", at: "2026-12-10T12:00:00" } })["잔디 정보변경 알림"], "발송 확인 필요");
  assert.equal(row({})["잔디 MOU 알림"], "");
});
