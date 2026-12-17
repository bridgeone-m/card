'use strict';
// seminar-performance.js 단위 테스트: 경영진·앱 전환 집단 비교, 스냅샷, 기간이 같은 연도 비교.
// 전부 합성 데이터(T01..T11, TST-…)만 쓴다. 공식 KPI 값·실제 원장은 쓰지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const A = require('./seminar-analysis.js');
const P = require('./seminar-performance.js');

function L(over) {
  return Object.assign({ '통합ID': 'TST-001', '단지키': 'SITE-T', '공종키': '도배', '사건일': '2027-02-15', '사건유형': '기술자문', '시간KPI유효': 'true' }, over || {});
}
function co(id, code, extra) {
  return Object.assign({ id: id, code: code, name: 'TEST-' + id }, extra || {});
}
// 분석 테스트의 워크드 예시와 같은 합성 데이터.
// 참석: T01(전 활성, 후 활성), T02(후 활성), T03(후 활성), T04(활동 없음). 미참석: T05, T06, T07, T08.
const COS = [
  co('T01', 'TST-001'), co('T02', 'TST-002'), co('T03', 'TST-003'), co('T04', 'TST-004'),
  co('T05', 'TST-005'), co('T06', 'TST-006'), co('T07', 'TST-007'), co('T08', 'TST-008'),
  co('T09', 'TST-009'), co('T10', ''), co('T11', 'TST-011')
];
const ROWS = [
  L({ '통합ID': 'TST-001', '사건일': '2027-02-15', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-001', '사건일': '2027-03-20', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-002', '사건일': '2027-03-10', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-003', '사건일': '2027-03-25', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-004', '사건일': '2027-03-12', '사건유형': '기술자문', origin: 'seminar' }),
  L({ '통합ID': 'TST-005', '사건일': '2027-02-10', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-006', '사건일': '2027-02-20', '사건유형': 'L3 공법설명회' })
];
const ATT = [
  { companyId: 'T01', status: '참석' }, { companyId: 'T02', status: '참석' },
  { companyId: 'T03', status: '참석' }, { companyId: 'T04', status: '참석' },
  { companyId: 'T10', status: '참석' },
  { companyId: 'T05', status: '미참석' }, { companyId: 'T06', status: '미참석' },
  { companyId: 'T07', status: '미참석' }, { companyId: 'T08', status: '미참석' },
  { companyId: 'T11', status: '방문 예정' }
];
function run(over) {
  return A.analyzeSeminarGroups(Object.assign({
    seminar: { id: 'EX1', date: '2027-03-02' }, attendance: ATT, companies: COS,
    events: ROWS, windowDays: 30, asOf: '2027-06-30'
  }, over || {}));
}
function clone(o) { return JSON.parse(JSON.stringify(o)); }

// ---------- 라벨 매핑 ----------
test('execBucket maps only 실제 참석 to attended; 참석 예정 stays unknown', () => {
  assert.equal(P.execBucket('실제 참석'), '경영진 실제 참석');
  assert.equal(P.execBucket('불참'), '경영진 불참');
  assert.equal(P.execBucket('참석 예정'), '확인 필요');
  assert.equal(P.execBucket(''), '확인 필요');
  assert.equal(P.execBucket(undefined), '확인 필요');
});

test('appBucket treats only a confirmed normal access as switched; missing data is not a non-switch', () => {
  assert.equal(P.appBucket('정상 접속 확인'), '앱 전환 확인');
  assert.equal(P.appBucket('미완료'), '앱 미전환');
  assert.equal(P.appBucket('확인 안 함'), '확인 안 함');
  assert.equal(P.appBucket(null), '확인 안 함');
});

// ---------- 경영진 참석 여부별 ----------
test('splitByExecutive groups attended companies by executive attendance and reuses the analysis formulas', () => {
  const r = run();
  const exec = { T01: '실제 참석', T02: '불참', T03: '참석 예정', T04: '실제 참석' };
  const s = P.splitByExecutive(r, (id) => exec[id]);
  assert.equal(s.ok, true);
  assert.equal(s.excluded, 0);
  const yes = s.buckets['경영진 실제 참석'];
  assert.equal(yes.companyCount, 2);
  assert.equal(yes.status, 'complete');
  assert.equal(yes.activeRate.pre, 0.5);   // T01 전 활성, T04 전 비활성
  assert.equal(yes.activeRate.post, 0.5);  // T01 후 활성, T04 후 비활성(세미나 방문 행 제외)
  assert.equal(s.buckets['경영진 불참'].companyCount, 1);
  assert.equal(s.buckets['경영진 불참'].activeRate.post, 1);
  assert.equal(s.buckets['확인 필요'].companyCount, 1);
  const total = Object.values(s.buckets).reduce((x, b) => x + b.companyCount, 0);
  assert.equal(total, r.groups.attended.companyCount);
});

// ---------- 앱 전환 여부별 ----------
test('splitByApp keeps unknown app status out of the not-switched bucket', () => {
  const r = run();
  const app = { T01: '정상 접속 확인', T02: '미완료', T03: '확인 안 함' };
  const s = P.splitByApp(r, (id) => app[id]);
  assert.equal(s.buckets['앱 전환 확인'].companyCount, 1);
  assert.equal(s.buckets['앱 미전환'].companyCount, 1);
  assert.equal(s.buckets['앱 미전환'].activeRate.post, 1);
  assert.equal(s.buckets['확인 안 함'].companyCount, 2); // T03, T04(기록 없음)
});

test('a bucket label outside the list is counted as excluded, not silently merged', () => {
  const s = P.splitAttended(run(), (row) => (row.companyId === 'T01' ? 'other' : 'all'), ['all']);
  assert.equal(s.excluded, 1);
  assert.equal(s.buckets.all.companyCount, 3);
});

test('when the parent group is not complete, buckets carry the status and no rates', () => {
  const r = clone(run());
  r.groups.attended.status = '미수집';
  const s = P.splitByApp(r, () => '정상 접속 확인');
  assert.equal(s.buckets['앱 전환 확인'].status, '미수집');
  assert.equal(s.buckets['앱 전환 확인'].activeRate.pre, null);
  assert.equal(s.buckets['앱 전환 확인'].activeRate.post, null);
});

test('splitAttended refuses a missing or failed result', () => {
  assert.equal(P.splitAttended(null, () => 'x', ['x']).ok, false);
  assert.equal(P.splitAttended({ ok: false }, () => 'x', ['x']).reason, 'no_result');
});

// ---------- 스냅샷 ----------
test('snapshotOf keeps only aggregate numbers, with a stable id per seminar, date and window', () => {
  const r = run();
  const res = P.snapshotOf(r, { seminarId: 'EX1', windowDays: 30, year: 2027 });
  assert.equal(res.ok, true);
  const s = res.snapshot;
  assert.equal(s.id, 'EX1|2027-06-30|30');
  assert.equal(s.year, 2027);
  assert.equal(s.groups.attended.status, 'complete');
  assert.equal(s.groups.attended.activeRate.pre, 0.25);   // 4곳 중 1곳
  assert.equal(s.groups.attended.activeRate.post, 0.75);  // 4곳 중 3곳
  const text = JSON.stringify(s);
  assert.equal(/T0\d|TST-|TEST-/.test(text), false, 'snapshot must not hold company ids or names');
});

test('snapshotOf rejects a window that the analysis does not offer, and a missing seminar id', () => {
  assert.equal(P.snapshotOf(run(), { seminarId: 'EX1', windowDays: 45 }).reason, 'bad_window');
  assert.equal(P.snapshotOf(run(), { windowDays: 30 }).reason, 'no_seminar_id');
  assert.equal(P.snapshotOf(null, { seminarId: 'EX1', windowDays: 30 }).reason, 'no_result');
});

test('a snapshot of a group still collecting data keeps the rates empty', () => {
  const r = clone(run());
  r.groups.notAttended.status = '집계 중';
  const s = P.snapshotOf(r, { seminarId: 'EX1', windowDays: 30, year: 2027 }).snapshot;
  assert.equal(s.groups.notAttended.status, '집계 중');
  assert.equal(s.groups.notAttended.activeRate.post, null);
});

// ---------- 연도 비교 ----------
function snap(year, asOf, windowDays, post, status) {
  return {
    id: 'x', seminarId: 'S' + year, year: year, asOf: asOf, windowDays: windowDays,
    groups: {
      attended: { status: status || 'complete', activeRate: { pre: 0.2, post: post }, l2Rate: { pre: 0.1, post: post / 2 }, l3Rate: { pre: 0, post: 0.1 } },
      notAttended: { status: 'complete', activeRate: { pre: 0.2, post: 0.3 }, l2Rate: { pre: 0.1, post: 0.1 }, l3Rate: { pre: 0, post: 0 } }
    }
  };
}

test('compareSnapshots reports differences only when both sides are complete and the windows match', () => {
  const a = snap(2026, '2026-12-01', 90, 0.4);
  const b = snap(2027, '2027-06-30', 90, 0.6);
  const c = P.compareSnapshots(a, b);
  assert.equal(c.available, true);
  assert.ok(Math.abs(c.attended.activeRateDiff - 0.2) < 1e-9);
  assert.equal(c.attended.status, 'complete');
});

test('compareSnapshots refuses different windows and incomplete groups', () => {
  assert.equal(P.compareSnapshots(snap(2026, '2026-12-01', 90, 0.4), snap(2027, '2027-06-30', 30, 0.6)).reason, 'window_mismatch');
  assert.equal(P.compareSnapshots(snap(2026, '2026-12-01', 90, 0.4), null).available, false);
  const c = P.compareSnapshots(snap(2026, '2026-12-01', 90, 0.4), snap(2027, '2027-06-30', 90, 0.6, '집계 중'));
  assert.equal(c.attended.status, '비교 불가');
  assert.equal(c.attended.activeRateDiff, null);
});

test('latestByYear picks the newest reference date per year for one window only', () => {
  const list = [
    snap(2026, '2026-06-01', 90, 0.3),
    snap(2026, '2026-12-01', 90, 0.4),
    snap(2026, '2026-12-20', 30, 0.9),
    snap(2027, '2027-06-30', 90, 0.6)
  ];
  const rows = P.latestByYear(list, 90);
  assert.deepEqual(rows.map((r) => [r.year, r.asOf]), [[2026, '2026-12-01'], [2027, '2027-06-30']]);
  assert.equal(rows[0].attended.activeRate.post, 0.4);
});

// ---------- 구조 ----------
test('the performance module has no clock, random, network or DOM calls and does not mutate its input', () => {
  const src = fs.readFileSync(path.join(__dirname, 'seminar-performance.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const bad of ['Date.now', 'new Date', 'Math.random', 'fetch(', 'document.', 'localStorage']) {
    assert.equal(src.indexOf(bad), -1, 'forbidden: ' + bad);
  }
  const r = run();
  const before = JSON.stringify(r);
  P.splitByApp(r, () => '미완료');
  P.snapshotOf(r, { seminarId: 'EX1', windowDays: 30 });
  assert.equal(JSON.stringify(r), before);
});
