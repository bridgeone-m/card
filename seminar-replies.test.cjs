// 구글폼 회신 취합 테스트. 모든 업체명·사업자번호·연락처는 가상의 값이다.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('./seminar-replies.js');
const Core = require('./seminar-core.js');

const COMPANIES = [
  { id: 'C1', name: '가상건설(주)', bizRegNo: '123-45-67890' },
  { id: 'C2', name: '테스트산업', bizRegNo: '111-22-33333' },
  { id: 'C3', name: '샘플이엔지', bizRegNo: '' },
  { id: 'C4', name: '샘플 이엔지', bizRegNo: '' }
];

const HEAD = ['타임스탬프', '업체명', '사업자번호', '희망일 1순위', '희망일 2순위', '희망일 3순위', '참석 여부', '담당자 이름', '연락처', '주소'].join('\t');
const PASTE = [
  HEAD,
  ['2026. 12. 18 오전 9:00:00', '가상건설', '123-45-67890', '2027-02-03', '2027-02-04', '', '참석', '가짜담당', '010-0000-0000', '서울시 가상구'].join('\t'),
  ['2026. 12. 18 오전 9:10:00', '테스트산업', '', '2027.02.10', '', '', '불참', '', '', ''].join('\t'),
  ['2026. 12. 18 오전 9:20:00', '샘플 이엔지', '', '', '', '', '보류', '', '', ''].join('\t'),
  ['2026. 12. 18 오전 9:30:00', '모르는회사', '999-99-99999', '', '', '', '', '', '', ''].join('\t')
].join('\n');

test('회신 줄을 읽고, 저장하지 않는 칸(담당자·연락처·주소)은 값을 담지 않는다', () => {
  const res = R.parseReplies(PASTE);
  assert.equal(res.ok, true);
  assert.equal(res.rows.length, 4);
  assert.deepEqual(res.columns, { time: true, company: true, biz: true, dates: 3, attend: true });
  assert.ok(res.ignoredHeaders.includes('연락처'));
  assert.ok(res.ignoredHeaders.includes('주소'));
  // 읽은 줄에는 저장 대상 칸만 있다
  assert.deepEqual(Object.keys(res.rows[0]).sort(), ['attend', 'bizRegNo', 'company', 'line', 'prefs', 'submittedAt'].sort());
  assert.deepEqual(res.rows[0].prefs, ['2027-02-03', '2027-02-04', '']);
  assert.equal(res.rows[1].prefs[0], '2027-02-10');
});

test('날짜 글을 2027-02-03 모양으로 바꾸고, 못 읽는 글은 그대로 둔다', () => {
  assert.equal(R.toIsoDate('2027.02.10'), '2027-02-10');
  assert.equal(R.toIsoDate('2027년 2월 3일'), '2027-02-03');
  assert.equal(R.toIsoDate('다음 주쯤'), '다음 주쯤');
});

test('업체 칸이 없으면 읽지 않는다', () => {
  const res = R.parseReplies('a\tb\n1\t2');
  assert.equal(res.ok, false);
  assert.ok(res.message.includes('업체명'));
});

test('사업자번호가 같으면 그 업체, 이름만 같으면 업체명으로, 후보가 둘이면 연결하지 않는다', () => {
  const m = R.matchReplies(R.parseReplies(PASTE).rows, COMPANIES);
  assert.equal(m[0].status, 'MATCHED');
  assert.equal(m[0].companyId, 'C1');
  assert.equal(m[0].how, '사업자번호');
  assert.equal(m[1].status, 'MATCHED');
  assert.equal(m[1].companyId, 'C2');
  assert.equal(m[1].how, '업체명');
  assert.equal(m[2].status, 'AMBIGUOUS');
  assert.equal(m[2].companyId, '');
  assert.equal(m[3].status, 'NOT_FOUND');
});

test('같은 업체가 여러 번 회신하면 아래쪽(나중) 줄만 쓴다', () => {
  const text = PASTE + '\n' + ['2026. 12. 18 오후 3:00:00', '가상건설', '123-45-67890', '2027-03-01', '', '', '참석', '', '', ''].join('\t');
  const m = R.pickLatest(R.matchReplies(R.parseReplies(text).rows, COMPANIES));
  const c1 = m.filter((r) => r.companyId === 'C1');
  assert.equal(c1.length, 2);
  assert.equal(c1[0].status, 'SUPERSEDED');
  assert.equal(c1[1].status, 'MATCHED');
  assert.equal(c1[1].prefs[0], '2027-03-01');
});

function seminarStore() {
  const base = Core.normalizeStore({});
  base.plans.push({ '세미나ID': 'SEM-T', '연도': '2027', '세미나명': '가상 세미나', '운영상태': '준비 중' });
  const mk = (cid, status, decision) => ({
    '기록ID': 'TGT-SEM-T-' + cid, '세미나ID': 'SEM-T', '연도': '2027', '업체고유번호': cid, 'B2B코드': '',
    '업체명_스냅샷': '', '지역_스냅샷': '', '대상여부': decision, '제외사유': '',
    '질문서상태': status, '일정상태': '미배정', '참석상태': '미확정', '경영진참석': '미정',
    '추가일시': '2026-12-01T00:00:00.000Z', '수정일시': '2026-12-01T00:00:00.000Z', '생성자': 'x', '수정자': 'x', '데이터버전': '1'
  });
  base.targets.push(mk('C1', '발송', '진행 대상'), mk('C2', '발송', '진행 대상'), mk('C3', '발송', '진행 대상'), mk('C9', '발송', '제외'));
  return base;
}

test('회신 반영: 질문서상태만 회신 완료로 바꾸고 일정상태는 그대로 둔다', () => {
  const store = seminarStore();
  const before = JSON.stringify(store);
  const rows = R.pickLatest(R.matchReplies(R.parseReplies(PASTE).rows, COMPANIES));
  const res = R.applyReplies(store, { '세미나ID': 'SEM-T', '연도': '2027' }, rows, { label: '팀 공용 계정' }, '2026-12-18T01:00:00.000Z', () => 0.5);
  assert.equal(res.ok, true);
  assert.deepEqual(res.applied.sort(), ['C1', 'C2']);
  const t1 = res.store.targets.find((t) => t['업체고유번호'] === 'C1');
  assert.equal(t1['질문서상태'], '회신 완료');
  assert.equal(t1['일정상태'], '미배정');
  assert.equal(res.store.targets.find((t) => t['업체고유번호'] === 'C3')['질문서상태'], '발송');
  assert.equal(JSON.stringify(store), before, '원본 저장 상태는 바뀌지 않는다');
  const h = res.store.history.find((x) => x['작업'] === '구글폼 회신' && x['대상ID'] === 'TGT-SEM-T-C1');
  assert.ok(h, '회신 이력이 남는다');
  const after = JSON.parse(h['변경후']);
  assert.deepEqual(after.희망일, ['2027-02-03', '2027-02-04', '']);
  assert.equal(after.참석의사, '참석');
  assert.ok(!h['변경후'].includes('010-'), '연락처는 이력에도 남지 않는다');
  assert.ok(!h['변경후'].includes('서울시'), '주소는 이력에도 남지 않는다');
});

test('제외된 업체와 세미나에 없는 업체는 반영하지 않고 이유를 남긴다', () => {
  const store = seminarStore();
  const rowsOfExcluded = [{ line: 9, status: 'MATCHED', companyId: 'C9', companyName: '제외 업체', prefs: [], attend: '', submittedAt: '' }];
  const rowsOfOutside = [{ line: 10, status: 'MATCHED', companyId: 'C7', companyName: '밖의 업체', prefs: [], attend: '', submittedAt: '' }];
  const res = R.applyReplies(store, { '세미나ID': 'SEM-T', '연도': '2027' }, rowsOfExcluded.concat(rowsOfOutside), { label: 'x' }, '2026-12-18T01:00:00.000Z', () => 0.5);
  assert.deepEqual(res.applied, []);
  assert.deepEqual(res.skipped.map((s) => s.reason), ['EXCLUDED', 'NOT_IN_SEMINAR']);
});

test('회신율은 진행 대상 중 회신 완료 비율이다(제외 업체는 뺀다)', () => {
  const store = seminarStore();
  assert.deepEqual(R.replyRate(store, 'SEM-T'), { total: 3, responded: 0, rate: 0 });
  store.targets[0]['질문서상태'] = '회신 완료';
  assert.deepEqual(R.replyRate(store, 'SEM-T'), { total: 3, responded: 1, rate: 33 });
  assert.deepEqual(R.replyRate(store, 'NO-SUCH'), { total: 0, responded: 0, rate: null });
});
