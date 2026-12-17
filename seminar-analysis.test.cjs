'use strict';
// seminar-analysis.js 단위 테스트. 모든 데이터는 합성(TEST-xx, TST-xxx)이다. 실제 원장·업체·요청 데이터는 쓰지 않는다.
// 공식 KPI 모듈(b2b-kpi-*.js)은 읽지도 호출하지도 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./seminar-analysis.js');
const SNIP = require('./seminar-ledger-export.snippet.js');

const ENGINE_PATH = path.join(__dirname, 'seminar-analysis.js');
const SNIP_PATH = path.join(__dirname, 'seminar-ledger-export.snippet.js');
const INDEX_PATH = path.join(__dirname, 'index.html');

// ---------- 합성 데이터 헬퍼 ----------
function L(over) {
  return Object.assign({ '통합ID': 'TST-001', '단지키': 'SITE-T', '공종키': '도배', '사건일': '2027-02-15', '사건유형': '기술자문', '시간KPI유효': 'true' }, over || {});
}
function co(id, code, extra) {
  return Object.assign({ id: id, code: code, name: 'TEST-' + id }, extra || {});
}
function item(report, id) {
  const it = report.items.find((x) => x.id === id);
  assert.ok(it, 'missing quality item ' + id);
  return it;
}
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

// 워크드 예시 (seminar-analysis-spec.md 의 계산 예시와 같은 데이터)
// 기준일 D=2027-03-02, N=30, asOf=2027-06-30
// 참석: T01(전 L2 + 후 L3), T02(후 L2), T03(후 L2), T04(활동 없음, 세미나 방문 행만 있음)
// 미참석: T05(전 L2), T06(전 L3), T07/T08(활동 없음)
// 미확인: T10(code 없음, 참석). 방문 예정: T11.
const EX_COS = [
  co('T01', 'TST-001'), co('T02', 'TST-002'), co('T03', 'TST-003'), co('T04', 'TST-004'),
  co('T05', 'TST-005'), co('T06', 'TST-006'), co('T07', 'TST-007'), co('T08', 'TST-008'),
  co('T09', 'TST-009'), co('T10', ''), co('T11', 'TST-011')
];
const EX_ROWS = [
  L({ '통합ID': 'TST-001', '사건일': '2027-02-15', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-001', '사건일': '2027-03-20', '사건유형': 'L3 공법설명회' }),
  L({ '통합ID': 'TST-002', '사건일': '2027-03-10', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-003', '사건일': '2027-03-25', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-004', '사건일': '2027-03-12', '사건유형': '기술자문', origin: 'seminar' }),
  L({ '통합ID': 'TST-005', '사건일': '2027-02-10', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-006', '사건일': '2027-02-20', '사건유형': 'L3 공법설명회' }),
  L({ '통합ID': 'TST-009', '사건일': '2027-01-30', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-009', '사건일': '2027-01-31', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-009', '사건일': '2027-03-01', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-009', '사건일': '2027-03-02', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-009', '사건일': '2027-03-03', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-009', '사건일': '2027-04-01', '사건유형': '기술자문' }),
  L({ '통합ID': 'TST-009', '사건일': '2027-04-02', '사건유형': '기술자문' })
];
const EX_ATT = [
  { companyId: 'T01', status: '참석' }, { companyId: 'T02', status: '참석' },
  { companyId: 'T03', status: '참석' }, { companyId: 'T04', status: '참석' },
  { companyId: 'T10', status: '참석' },
  { companyId: 'T05', status: '미참석' }, { companyId: 'T06', status: '미참석' },
  { companyId: 'T07', status: '미참석' }, { companyId: 'T08', status: '미참석' },
  { companyId: 'T11', status: '방문 예정' }
];
function exampleRun(over) {
  return A.analyzeSeminarGroups(Object.assign({
    seminar: { id: 'EX1', date: '2027-03-02' }, attendance: EX_ATT, companies: EX_COS,
    events: EX_ROWS, windowDays: 30, asOf: '2027-06-30'
  }, over || {}));
}

// ---------- 1. KST 날짜 정규화 ----------
test('plain dates pass through and dotted or slashed dates are zero-padded', () => {
  assert.deepEqual(A.normalizeKstDate('2027-03-02'), { date: '2027-03-02', reason: null });
  assert.equal(A.normalizeKstDate('2027.3.2').date, '2027-03-02');
  assert.equal(A.normalizeKstDate('2027/03/02').date, '2027-03-02');
});

test('late UTC timestamp moves to the next KST day instead of being sliced', () => {
  assert.equal(A.normalizeKstDate('2027-03-01T23:30:00Z').date, '2027-03-02');
  assert.equal(A.normalizeKstDate('2027-03-01T23:30:00.123Z').date, '2027-03-02');
});

test('timestamps with an offset are converted to KST before the date is taken', () => {
  assert.equal(A.normalizeKstDate('2027-03-02T00:30:00+09:00').date, '2027-03-02');
  assert.equal(A.normalizeKstDate('2027-03-01T20:00:00+05:30').date, '2027-03-01'); // 14:30Z = 23:30 KST
  assert.equal(A.normalizeKstDate('2027-03-01T23:30:00-05:00').date, '2027-03-02'); // 04:30Z = 13:30 KST
});

test('invalid calendar dates and timestamps without a zone are rejected, not guessed', () => {
  assert.deepEqual(A.normalizeKstDate('2027-02-30'), { date: null, reason: 'invalid_calendar_date' });
  assert.deepEqual(A.normalizeKstDate('2027-03-01T10:00:00'), { date: null, reason: 'no_timezone' });
  assert.deepEqual(A.normalizeKstDate('3/2/2027'), { date: null, reason: 'unsupported_format' });
  assert.deepEqual(A.normalizeKstDate(''), { date: null, reason: 'empty' });
  assert.equal(A.normalizeKstDate('2027-03-01T10:00:00+25:00').reason, 'bad_offset');
});

// ---------- 2. 업체 색인 ----------
test('a missing code is reported as no_code and masterCode is never used in its place', () => {
  const idx = A.buildCompanyIndex([{ id: 'T20', code: '', masterCode: 'TST-020' }]);
  assert.equal(idx.byId.T20.code, null);
  assert.equal(idx.byCode['TST-020'], undefined);
  assert.ok(idx.issues.some((i) => i.type === 'no_code' && i.companyId === 'T20'));
});

test('a code shared by two companies is duplicate_code and both companies are unusable', () => {
  const idx = A.buildCompanyIndex([co('T30', 'TST-030'), co('T31', 'TST-030')]);
  assert.equal(idx.byCode['TST-030'].status, 'duplicate_code');
  const m = A.mapLedgerEvents([L({ '통합ID': 'TST-030' })], idx, {});
  assert.equal(m.mapped.length, 0);
  assert.equal(m.excluded[0].reason, 'duplicate_code');
});

test('the same id twice is duplicate_id and one id with two codes is id_multi_code', () => {
  const idx = A.buildCompanyIndex([co('T40', 'TST-040'), co('T40', 'TST-040'), co('T41', 'TST-041'), co('T41', 'TST-042')]);
  const types = idx.issues.map((i) => i.type);
  assert.ok(types.includes('duplicate_id'));
  assert.ok(types.includes('id_multi_code'));
  assert.equal(idx.byCode['TST-040'].status, 'duplicate_id');
  assert.equal(idx.byCode['TST-041'].status, 'id_multi_code');
});

test('masterCode that differs from code is informational and the code is still used', () => {
  const idx = A.buildCompanyIndex([co('T50', 'TST-050', { masterCode: 'TST-051' })]);
  const i = idx.issues.find((x) => x.type === 'code_master_mismatch');
  assert.equal(i.severity, 'info');
  assert.equal(idx.byCode['TST-050'].companyId, 'T50');
});

test('deleted and terminated flags are captured per company id', () => {
  const idx = A.buildCompanyIndex([
    co('T60', 'TST-060', { deletedAt: '2027-01-05T00:00:00Z' }),
    co('T61', 'TST-061', { agreementStatus: 'terminated' })
  ]);
  assert.equal(idx.byId.T60.deleted, true);
  assert.equal(idx.byId.T61.terminated, true);
  assert.equal(idx.byId.T61.deleted, false);
});

// ---------- 3. 원장 행 매핑 ----------
const COS = [co('T01', 'TST-001'), co('T02', 'TST-002'), co('T03', 'TST-003')];

test('valid ledger rows map to company ids by code and take the kind from the type', () => {
  const idx = A.buildCompanyIndex(COS);
  const m = A.mapLedgerEvents([L({ '사건유형': '기술자문' }), L({ '사건유형': 'L3 공법설명회', '사건일': '2027-03-20' })], idx, {});
  assert.deepEqual(m.mapped.map((x) => [x.companyId, x.kind, x.date]), [['T01', 'L2', '2027-02-15'], ['T01', 'L3', '2027-03-20']]);
});

test('exclusion reasons are recorded once per row in the documented order', () => {
  const idx = A.buildCompanyIndex(COS);
  const rows = [
    L({ '시간KPI유효': 'FALSE' }),
    L({ '시간KPI유효': 'TRUE' }),
    L({ '통합ID': '' }),
    L({ '통합ID': 'TST-999' }),
    L({ '사건일': '2027-02-30' }),
    L({ '사건일': '2027-03-01T10:00:00' }),
    L({ '단지키': '' }),
    L({ '공종키': '' })
  ];
  const m = A.mapLedgerEvents(rows, idx, {});
  // 'TRUE' 행은 기존 KPI와 같이 유효(대소문자 무시)이므로 제외되지 않고 매핑된다.
  assert.deepEqual(m.excluded.map((x) => x.reason),
    ['invalid_flag', 'missing_code', 'unmapped_code', 'bad_date', 'bad_date', 'no_site', 'no_trade']);
  assert.equal(m.mapped.length, 1);
});

test('a seminar visit row is never counted as L2 or L3, but an existing PT 설명회 row still is', () => {
  const idx = A.buildCompanyIndex(COS);
  const rows = [
    L({ origin: 'seminar' }),
    L({ '사건유형': '찾아가는 세미나 방문' }),
    L({ '사건유형': 'L3 공법설명회', '사건일': '2027-03-20' })
  ];
  const m = A.mapLedgerEvents(rows, idx, {});
  assert.deepEqual(m.excluded.map((x) => x.reason), ['origin_seminar', 'origin_seminar']);
  assert.equal(m.mapped.length, 1);
  assert.equal(m.mapped[0].kind, 'L3');
  assert.equal(m.summary.seminarTypeOnly, 1);
});

test('canceled and deleted rows are excluded when the ledger records those fields', () => {
  const idx = A.buildCompanyIndex(COS);
  const m = A.mapLedgerEvents([L({ canceled: 'true' }), L({ deleted: true }), L({ canceled: 'false', deleted: 'false' })], idx, {});
  assert.deepEqual(m.excluded.map((x) => x.reason), ['canceled', 'deleted']);
  assert.equal(m.mapped.length, 1);
  assert.equal(m.issues.filter((i) => i.type === 'cancel_delete_not_recorded').length, 0);
});

test('a ledger without cancel or delete columns keeps every row and warns exactly once', () => {
  const idx = A.buildCompanyIndex(COS);
  const m = A.mapLedgerEvents([L(), L({ '사건일': '2027-02-16' }), L({ '사건일': '2027-02-17' })], idx, {});
  assert.equal(m.mapped.length, 3);
  assert.equal(m.issues.filter((i) => i.type === 'cancel_delete_not_recorded').length, 1);
});

test('rows of a deleted company are excluded with company_deleted', () => {
  const idx = A.buildCompanyIndex([co('T60', 'TST-060', { deletedAt: '2027-01-05T00:00:00Z' })]);
  const m = A.mapLedgerEvents([L({ '통합ID': 'TST-060' })], idx, {});
  assert.equal(m.excluded[0].reason, 'company_deleted');
});

test('site keys that collide after trim, case or full-width normalization are flagged and not merged', () => {
  const idx = A.buildCompanyIndex(COS);
  const m = A.mapLedgerEvents([L({ '단지키': 'SITE-A' }), L({ '단지키': 'site-a' }), L({ '단지키': 'ＳＩＴＥ-Ａ' })], idx, {});
  const col = m.issues.find((i) => i.type === 'possible_site_key_collision');
  assert.ok(col, 'collision issue expected');
  assert.deepEqual(col.keys.slice().sort(), ['ＳＩＴＥ-Ａ', 'SITE-A', 'site-a'].sort());
  assert.deepEqual(m.mapped.map((x) => x.site), ['SITE-A', 'site-a', 'ＳＩＴＥ-Ａ']);
});

test('trade keys that differ only in order or spacing are flagged', () => {
  const idx = A.buildCompanyIndex(COS);
  const m = A.mapLedgerEvents([L({ '공종키': '도배+장판' }), L({ '공종키': '장판 + 도배' })], idx, {});
  assert.ok(m.issues.some((i) => i.type === 'possible_trade_key_collision' && i.keys.length === 2));
});

test('the same site key used by two companies is reported as info and never merged', () => {
  const idx = A.buildCompanyIndex(COS);
  const m = A.mapLedgerEvents([L({ '통합ID': 'TST-001' }), L({ '통합ID': 'TST-002' })], idx, {});
  const i = m.issues.find((x) => x.type === 'site_key_shared_by_companies');
  assert.deepEqual(i.keys, ['SITE-T']);
  assert.deepEqual(m.mapped.map((x) => x.companyId), ['T01', 'T02']);
});

test('컨설팅요청 is L2 under the ledger rule and L3 when includeConsultingAsL3 is on; the valid count is the same', () => {
  const idx = A.buildCompanyIndex(COS);
  const rows = [L({ '사건유형': '컨설팅요청' })];
  assert.equal(A.mapLedgerEvents(rows, idx, {}).mapped[0].kind, 'L2');
  assert.equal(A.mapLedgerEvents(rows, idx, { includeConsultingAsL3: true }).mapped[0].kind, 'L3');
  assert.equal(A.mapLedgerEvents(rows, idx, {}).mapped.length, 1);
  assert.equal(A.mapLedgerEvents(rows, idx, { includeConsultingAsL3: true }).mapped.length, 1);
});

test('mapping and analysis do not mutate their inputs', () => {
  const rows = [L(), L({ '사건유형': 'L3 공법설명회' })];
  const cos = COS.map((c) => Object.assign({}, c));
  const att = [{ companyId: 'T01', status: '참석' }];
  const before = JSON.stringify({ rows, cos, att });
  const idx = A.buildCompanyIndex(cos);
  A.mapLedgerEvents(rows, idx, {});
  A.analyzeSeminarGroups({ seminar: { date: '2027-03-02' }, attendance: att, companies: cos, events: rows, asOf: '2027-06-30' });
  assert.equal(JSON.stringify({ rows, cos, att }), before);
});

// ---------- 4. 그룹 비교: 워크드 예시 ----------
test('worked example: categories, rates and differences match the hand calculation', () => {
  const r = exampleRun();
  assert.equal(r.ok, true);
  assert.deepEqual(r.windows.pre, { from: '2027-01-31', to: '2027-03-01' });
  assert.deepEqual(r.windows.post, { from: '2027-03-03', to: '2027-04-01' });
  assert.equal(r.groups.attended.status, 'complete');
  assert.equal(r.groups.attended.companyCount, 4);
  assert.deepEqual(r.groups.attended.categories, { '신규 활성': 2, '기존 활성 유지': 1, '비활성 전환': 0, '지속 비활성': 1 });
  assert.deepEqual(r.groups.notAttended.categories, { '신규 활성': 0, '기존 활성 유지': 0, '비활성 전환': 2, '지속 비활성': 2 });
  assert.equal(r.groups.attended.pre.activeRate, 0.25);
  assert.equal(r.groups.attended.post.activeRate, 0.75);
  assert.equal(r.groups.notAttended.pre.activeRate, 0.5);
  assert.equal(r.groups.notAttended.post.activeRate, 0);
  assert.equal(r.difference.pre.activeRate, -0.25);
  assert.equal(r.difference.post.activeRate, 0.75);
  assert.equal(r.difference.increase.activeRate, 1);
  assert.equal(r.difference.pre.l3Rate, -0.25);
  assert.equal(r.difference.increase.l2Rate, 0.5);
  assert.equal(r.difference.increase.l3Rate, 0.5);
});

test('a seminar visit row on the day after the seminar does not make the company active', () => {
  const t4 = exampleRun().groups.attended.companies.find((c) => c.companyId === 'T04');
  assert.equal(t4.category, '지속 비활성');
  assert.equal(t4.post.events, 0);
  assert.equal(t4.sameDay.events, 0);
});

test('a company with no valid row but a data-excluded row is 데이터 미확인, not inactive; a seminar visit row is not a data problem', () => {
  const rows = EX_ROWS.concat([L({ '통합ID': 'TST-007', '시간KPI유효': 'yes' })]); // T07(미참석): 유효 활동 0, 데이터 제외 1 ('yes' 는 유효하지 않음)
  const r = exampleRun({ events: rows });
  const t7 = r.groups.notAttended.companies.find((c) => c.companyId === 'T07');
  assert.equal(t7, undefined, 'T07 은 분모(companies)에서 빠진다');
  assert.deepEqual(r.groups.notAttended.unverifiedCompanies, ['T07']);
  assert.equal(r.groups.notAttended.unverifiedCount, 1);
  assert.deepEqual(r.groups.attended.unverifiedCompanies, []); // T04 는 세미나 방문 행만 있어 목록에 없다
});

test('same-day events are reported separately and do not make a company active', () => {
  const rows = EX_ROWS.concat([L({ '통합ID': 'TST-012', '사건일': '2027-03-02' })]);
  const cos = EX_COS.concat([co('T12', 'TST-012')]);
  const att = [{ companyId: 'T12', status: '참석' }];
  const r = exampleRun({ companies: cos, events: rows, attendance: att });
  const c = r.groups.attended.companies[0];
  assert.equal(c.category, '지속 비활성');
  assert.equal(c.sameDay.events, 1);
  assert.equal(c.pre.events + c.post.events, 0);
});

test('window edges are inclusive: D-30 and D+30 count, D-31 and D+31 do not, D itself is same-day only', () => {
  const m = A.mapLedgerEvents(EX_ROWS, A.buildCompanyIndex(EX_COS), {}).mapped;
  const v = A.analyzeCompanyAroundVisit('T09', '2027-03-02', m, 30, { asOf: '2027-06-30' });
  assert.equal(v.status, 'complete');
  assert.equal(v.pre.events, 2);      // 2027-01-31 (D-30), 2027-03-01 (D-1)
  assert.equal(v.post.events, 2);     // 2027-03-03 (D+1), 2027-04-01 (D+30)
  assert.equal(v.sameDay.events, 1);  // 2027-03-02 (D)
  assert.equal(v.afterAsOf, 0);
  assert.equal(v.category, '기존 활성 유지');
});

test('observation end after asOf gives 집계 중 and no comparison; end equal to asOf is complete', () => {
  const open = exampleRun({ asOf: '2027-03-31' });
  assert.equal(open.groups.attended.status, '집계 중');
  assert.equal(open.groups.notAttended.status, '집계 중');
  assert.equal(open.difference.available, false);
  const closed = exampleRun({ asOf: '2027-04-01' });
  assert.equal(closed.groups.attended.status, 'complete');
  assert.equal(closed.groups.notAttended.status, 'complete');
  assert.equal(closed.difference.available, true);
});

test('no ledger rows gives 미수집 for both groups and no comparison', () => {
  const r = exampleRun({ events: [] });
  assert.equal(r.groups.attended.status, '미수집');
  assert.equal(r.groups.notAttended.status, '미수집');
  assert.equal(r.difference.available, false);
});

test('an attendee without a code is 미확인: listed, outside the denominator, never inactive', () => {
  const r = exampleRun();
  assert.deepEqual(r.unmatched, [{ companyId: 'T10', status: '참석', reason: 'missing_code' }]);
  assert.equal(r.groups.attended.companyCount, 4);
  const total = Object.values(r.groups.attended.categories).reduce((a, b) => a + b, 0);
  assert.equal(total, r.groups.attended.companyCount);
  assert.ok(!r.groups.attended.companies.some((c) => c.companyId === 'T10'));
});

test('방문 예정, 보류, 미확정 are listed separately and never counted as 미참석; unknown statuses are invalid', () => {
  const att = EX_ATT.concat([{ companyId: 'T12', status: '보류' }, { companyId: 'T13', status: '미확정' }, { companyId: 'T14', status: '취소됨' }]);
  const r = exampleRun({ attendance: att });
  assert.deepEqual(r.other['방문 예정'], ['T11']);
  assert.deepEqual(r.other['보류'], ['T12']);
  assert.deepEqual(r.other['미확정'], ['T13']);
  assert.equal(r.invalid[0].reason, 'invalid_status');
  assert.equal(r.groups.notAttended.companyCount, 4);
});

test('an attendee of a deleted company is excluded and listed; a terminated company stays in with a flag', () => {
  const cos = EX_COS.concat([co('T70', 'TST-070', { deletedAt: '2027-01-02T00:00:00Z' }), co('T71', 'TST-071', { agreementStatus: 'terminated' })]);
  const att = EX_ATT.concat([{ companyId: 'T70', status: '참석' }, { companyId: 'T71', status: '미참석' }]);
  const r = exampleRun({ companies: cos, attendance: att });
  assert.deepEqual(r.excluded.filter((x) => x.companyId === 'T70'), [{ companyId: 'T70', status: '참석', reason: 'company_deleted' }]);
  assert.equal(r.groups.notAttended.companyCount, 5);
  assert.equal(r.groups.notAttended.terminatedCount, 1);
});

test('the same company with two different statuses is excluded as attendance_conflict', () => {
  const r = exampleRun({ attendance: EX_ATT.concat([{ companyId: 'T05', status: '참석' }]) });
  assert.deepEqual(r.excluded.filter((x) => x.reason === 'attendance_conflict').map((x) => x.companyId), ['T05']);
  assert.equal(r.groups.notAttended.companyCount, 3);
});

test('a group with fewer than 10 companies carries the small-sample warning; 10 or more does not', () => {
  const small = exampleRun();
  assert.equal(small.groups.attended.smallSample, true);
  assert.equal(small.difference.smallSample, true);
  const cos = [], rows = [], att = [];
  for (let i = 0; i < 10; i++) {
    const code = 'TST-' + String(200 + i);
    cos.push(co('S' + i, code));
    att.push({ companyId: 'S' + i, status: '참석' });
    rows.push(L({ '통합ID': code, '사건일': '2027-02-15' }));
  }
  const big = A.analyzeSeminarGroups({ seminar: { date: '2027-03-02' }, attendance: att, companies: cos, events: rows, windowDays: 30, asOf: '2027-06-30' });
  assert.equal(big.groups.attended.companyCount, 10);
  assert.equal(big.groups.attended.smallSample, false);
});

test('all five window sizes are accepted, the default is 90 days, and refDate overrides the reference day', () => {
  for (const n of [30, 60, 90, 180, 365]) assert.equal(exampleRun({ windowDays: n }).ok, true, 'windowDays ' + n);
  assert.equal(exampleRun({ windowDays: undefined }).windows.windowDays, 90);
  const shifted = exampleRun({ refDate: '2027-03-05' });
  assert.equal(shifted.windows.refDate, '2027-03-05');
  assert.equal(shifted.windows.pre.to, '2027-03-04');
});

test('invalid windowDays, a missing asOf, a bad seminar date or a non-array companies list are rejected', () => {
  assert.equal(exampleRun({ windowDays: 45 }).ok, false);
  assert.equal(exampleRun({ asOf: undefined }).ok, false);
  assert.equal(exampleRun({ seminar: { date: '2027-02-30' } }).ok, false);
  assert.equal(exampleRun({ companies: 'x' }).ok, false);
});

test('consulting setting changes only the L2/L3 split of the group counts, not the valid activity count', () => {
  const rows = [L({ '통합ID': 'TST-001', '사건유형': '컨설팅요청' }), L({ '통합ID': 'TST-002', '사건유형': '컨설팅요청', '사건일': '2027-03-10' })];
  const att = [{ companyId: 'T01', status: '참석' }, { companyId: 'T02', status: '참석' }];
  const off = A.analyzeSeminarGroups({ seminar: { date: '2027-03-02' }, attendance: att, companies: COS, events: rows, windowDays: 30, asOf: '2027-06-30' });
  const on = A.analyzeSeminarGroups({ seminar: { date: '2027-03-02' }, attendance: att, companies: COS, events: rows, windowDays: 30, asOf: '2027-06-30', includeConsultingAsL3: true });
  // T01: 2027-02-15 컨설팅 (전 기간). T02: 2027-03-10 컨설팅 (후 기간).
  assert.equal(off.groups.attended.pre.l2Companies, 1);
  assert.equal(on.groups.attended.pre.l3Companies, 1);
  assert.equal(off.groups.attended.post.l2Companies, 1);
  assert.equal(off.groups.attended.post.l3Companies, 0);
  assert.equal(on.groups.attended.post.l2Companies, 0);
  assert.equal(on.groups.attended.post.l3Companies, 1);
  assert.equal(off.groups.attended.post.activeCompanies, 1);
  assert.equal(off.groups.attended.post.activeCompanies, on.groups.attended.post.activeCompanies);
});

// ---------- 5. 개별 업체 (실제 방문일 기준) ----------
test('analyzeCompanyAroundVisit needs asOf and mapped events, and rejects raw ledger rows', () => {
  const idx = A.buildCompanyIndex(EX_COS);
  assert.equal(A.analyzeCompanyAroundVisit('T01', '2027-03-02', EX_ROWS, 30, { asOf: '2027-06-30' }).ok, false);
  const m = A.mapLedgerEvents(EX_ROWS, idx, {}).mapped;
  assert.equal(A.analyzeCompanyAroundVisit('T01', '2027-03-02', m, 30, {}).ok, false);
});

test('individual status: 집계 중 while the window is open, 미수집 with no ledger, 미확인 without confirmed linkage', () => {
  const m = A.mapLedgerEvents(EX_ROWS, A.buildCompanyIndex(EX_COS), {}).mapped;
  // 2027-03-02 + 90일 = 2027-05-31
  assert.equal(A.analyzeCompanyAroundVisit('T01', '2027-03-02', m, 90, { asOf: '2027-05-30' }).status, '집계 중');
  assert.equal(A.analyzeCompanyAroundVisit('T01', '2027-03-02', m, 90, { asOf: '2027-05-31' }).status, 'complete');
  assert.equal(A.analyzeCompanyAroundVisit('T01', '2027-03-02', [], 90, { asOf: '2027-06-30' }).status, '미수집');
  assert.equal(A.analyzeCompanyAroundVisit('T12', '2027-03-02', m, 90, { asOf: '2027-06-30' }).status, '미확인');
  const linked = A.analyzeCompanyAroundVisit('T12', '2027-03-02', m, 90, { asOf: '2027-06-30', linked: true });
  assert.equal(linked.status, 'complete');
  assert.equal(linked.category, '지속 비활성');
});

// ---------- 6. 데이터 품질 점검 ----------
test('qualityReport returns one item per check, Q01 to Q22, in order', () => {
  const r = A.qualityReport(EX_COS, EX_ROWS, EX_ATT);
  assert.deepEqual(r.items.map((i) => i.id), Array.from({ length: 22 }, (_, i) => 'Q' + String(i + 1).padStart(2, '0')));
});

test('qualityReport counts a missing code, duplicate codes and id/code mismatches', () => {
  const r = A.qualityReport(EX_COS, EX_ROWS, EX_ATT, { windowDays: 30 });
  assert.equal(item(r, 'Q01').count, 1);
  assert.equal(item(r, 'Q01').status, 'warn');
  const r2 = A.qualityReport([co('T80', 'TST-080'), co('T81', 'TST-080'), co('T82', 'TST-082'), co('T82', 'TST-083')], [], []);
  assert.equal(item(r2, 'Q03').count, 1);
  assert.equal(item(r2, 'Q02').count, 1);
  assert.equal(item(r2, 'Q04').count, 1);
});

test('qualityReport counts KST day changes, no-zone timestamps, non-canonical flags, case variants and cancel marks', () => {
  const rows = [
    L({ '사건일': '2027-03-02T23:30:00Z' }),
    L({ '시간KPI유효': 'TRUE' }),
    L({ '시간KPI유효': '' }),
    L({ '시간KPI유효': 'yes' }),
    L({ canceled: 'true' }),
    L({ '사건일': '2027-03-01T10:00:00' })
  ];
  const r = A.qualityReport(COS, rows, []);
  assert.equal(item(r, 'Q06').count, 1);
  assert.equal(item(r, 'Q08').count, 1);
  assert.equal(item(r, 'Q10').count, 2); // '' 와 'yes' 만. 'TRUE' 는 유효로 본다
  assert.equal(item(r, 'Q11').count, 1);
  assert.equal(item(r, 'Q12').count, 1);
  assert.equal(item(r, 'Q12').status, 'warn');
});

test('without cancel or delete columns Q12 reads not_recorded', () => {
  assert.equal(item(A.qualityReport(EX_COS, [L()], []), 'Q12').status, 'not_recorded');
});

test('qualityReport reports terminated and deleted companies and the activity and attendance linked to them', () => {
  const cos = EX_COS.concat([co('T71', 'TST-071', { agreementStatus: 'terminated' }), co('T70', 'TST-070', { deletedAt: '2027-01-02T00:00:00Z' })]);
  const rows = EX_ROWS.concat([L({ '통합ID': 'TST-070' }), L({ '통합ID': 'TST-071' })]);
  const r = A.qualityReport(cos, rows, EX_ATT.concat([{ companyId: 'T70', status: '참석' }]));
  assert.equal(item(r, 'Q13').count, 1);
  assert.equal(item(r, 'Q14').count, 1);
  assert.equal(item(r, 'Q14').detail.attendanceRows, 1);
});

test('qualityReport flags the shared site key and the seminar visit row without counting them as activity', () => {
  const r = A.qualityReport(EX_COS, EX_ROWS, EX_ATT);
  assert.equal(item(r, 'Q15').count, 1);
  assert.equal(item(r, 'Q19').count, 1);
  assert.equal(item(r, 'Q19').status, 'info');
});

test('qualityReport reports both 컨설팅요청 settings for the L3 decision', () => {
  const rows = [L({ '통합ID': 'TST-001', '사건유형': '컨설팅요청' }), L({ '통합ID': 'TST-002', '사건유형': '컨설팅요청', '사건일': '2027-03-10' })];
  const q = item(A.qualityReport(COS, rows, []), 'Q18');
  assert.equal(q.count, 2);
  assert.equal(q.status, 'decision_needed');
  assert.equal(q.detail.includeFalse.l3Companies, 0);
  assert.equal(q.detail.includeFalse.l2Companies, 2);
  assert.equal(q.detail.includeTrue.l3Companies, 2);
  assert.equal(q.detail.includeTrue.l2Companies, 0);
  assert.equal(q.detail.validActivityCompanies, 2);
});

test('qualityReport boundary samples count activity exactly on the window edges for attendees', () => {
  const rows = [
    L({ '통합ID': 'TST-001', '사건일': '2027-01-31' }),
    L({ '통합ID': 'TST-001', '사건일': '2027-03-02' }),
    L({ '통합ID': 'TST-001', '사건일': '2027-04-01' })
  ];
  const r = A.qualityReport(EX_COS, rows, [{ companyId: 'T01', status: '참석' }], { windowDays: 30, seminarDate: '2027-03-02' });
  const d = item(r, 'Q22').detail;
  assert.equal(d.referenceMode, 'seminar');
  assert.equal(d.exactDayCounts['D-30'], 1);
  assert.equal(d.exactDayCounts['D'], 1);
  assert.equal(d.exactDayCounts['D+30'], 1);
  assert.equal(d.exactDayCounts['D-31'], 0);
});

test('qualityReport covers the remaining checks: masterCode mismatch, zoned rows, bad dates, collisions, exclusions, attendance', () => {
  const cos = [co('T90', 'TST-090', { masterCode: 'TST-091' }), co('T91', 'TST-091'), co('T92', '')];
  const rows = [
    L({ '통합ID': 'TST-090', '사건일': '2027-02-30' }),                      // 달력 오류 → Q09
    L({ '통합ID': 'TST-091', '사건일': '2027-03-01T23:30:00Z' }),            // 시간대 있는 시각 → Q07
    L({ '통합ID': 'TST-091', '단지키': 'SITE-A', '공종키': '도배+장판' }),
    L({ '통합ID': 'TST-091', '단지키': 'site-a', '공종키': '장판+도배' })    // Q16, Q17 충돌
  ];
  const att = [
    { companyId: 'T90', status: '참석' },
    { companyId: 'T90', status: '참석' },                                    // 중복 → Q21
    { companyId: 'T92', status: '미참석' },                                  // 코드 없음 → Q21
    { companyId: 'T99', status: '참석' },                                    // 모르는 업체 → Q21
    { companyId: 'T91', status: '취소' }                                     // 잘못된 상태 → Q21
  ];
  const r = A.qualityReport(cos, rows, att, { windowDays: 30 });
  assert.equal(item(r, 'Q05').count, 1);
  assert.equal(item(r, 'Q05').status, 'info');
  assert.equal(item(r, 'Q07').count, 1);
  assert.equal(item(r, 'Q09').count, 1);
  assert.equal(item(r, 'Q16').count, 1);
  assert.equal(item(r, 'Q17').count, 1);
  assert.equal(item(r, 'Q20').count, 1);                                      // bad_date 1건 제외
  assert.equal(item(r, 'Q21').detail.invalidStatus, 1);
  assert.equal(item(r, 'Q21').detail.duplicateRows, 1);
  assert.equal(item(r, 'Q21').detail.missingCode, 1);
  assert.equal(item(r, 'Q21').detail.unknownCompany, 1);
  assert.equal(item(r, 'Q21').status, 'warn');
});

test('module exposes the documented functions and the approved window constants', () => {
  for (const k of ['normalizeKstDate', 'buildCompanyIndex', 'mapLedgerEvents', 'analyzeSeminarGroups', 'analyzeCompanyAroundVisit', 'qualityReport']) {
    assert.equal(typeof A[k], 'function', k);
  }
  assert.deepEqual(A.WINDOW_OPTIONS, [30, 60, 90, 180, 365]);
  assert.equal(A.DEFAULT_WINDOW, 90);
  assert.equal(A.SMALL_SAMPLE, 10);
});

test('engine source has no network, storage, DOM or cross-module KPI access', () => {
  const src = stripComments(fs.readFileSync(ENGINE_PATH, 'utf8'));
  for (const bad of [/fetch\(/, /XMLHttpRequest/, /localStorage|sessionStorage|indexedDB/, /\bdocument\./, /require\(/]) {
    assert.equal(bad.test(src), false, 'forbidden pattern ' + bad);
  }
});

// ---------- 7. 내보내기 스니펫 (모의 입력) ----------
test('snippet company shaping keeps only the allowed keys and drops contact and memo fields', () => {
  const comp = SNIP.shapeCompanies([{ id: 'C1', code: 'B2B-001', masterCode: null, name: 'TEST-01', deletedAt: null,
    agreementStatus: 'terminated', phone: '000-0000-0000', email: 'test@example.invalid', memo: 'TEST-MEMO', address: 'TEST-ADDR' }]);
  assert.deepEqual(Object.keys(comp[0]).sort(), ['agreementStatus', 'code', 'deletedAt', 'id', 'masterCode', 'name']);
  assert.equal(JSON.stringify(comp).includes('TEST-MEMO'), false);
  assert.equal(JSON.stringify(comp).includes('example.invalid'), false);
});

test('snippet request shaping keeps the five allowed fields and drops summary, address and company name', () => {
  const req = SNIP.shapeRequests([{ companyId: 'C1', sourceSheet: '기술자문문의', requestType: '기술자문문의',
    requestDate: '2027-03-01T23:30:00.000Z', siteName: 'TEST-SITE', summary: 'TEST-SUMMARY', address: 'TEST-ADDR',
    sourceCompanyName: 'TEST-01', status: 'matched', entityType: 'company' }]);
  assert.deepEqual(Object.keys(req[0]).sort(), ['companyId', 'requestDate', 'requestType', 'siteName', 'sourceSheet']);
  assert.equal(JSON.stringify(req).includes('TEST-SUMMARY'), false);
});

test('snippet summarize reports counts only, with no names', () => {
  const s = SNIP.summarize(
    SNIP.shapeCompanies([{ id: 'C1', code: 'B2B-001', name: 'TEST-01' }, { id: 'C2', code: '', name: 'TEST-02', deletedAt: '2027-01-01' }]),
    SNIP.shapeRequests([
      { companyId: 'C1', sourceSheet: '기술자문문의', requestDate: '2027-03-01T00:00:00Z', siteName: 'TEST-SITE' },
      { companyId: 'C1', sourceSheet: '기술자문문의', requestDate: '2027-03-02T00:00:00Z', siteName: 'TEST-SITE' },
      { companyId: null, sourceSheet: '공법설명회이력', requestDate: '2027-03-03T00:00:00Z', siteName: 'TEST-SITE' }
    ])
  );
  assert.equal(s.companies, 2);
  assert.equal(s.companiesWithCode, 1);
  assert.equal(s.companiesDeleted, 1);
  assert.equal(s.requests, 3);
  assert.equal(s.requestsWithCompanyId, 2);
  assert.equal(s.requestsBySheet['기술자문문의'], 2);
  assert.equal(JSON.stringify(s).includes('TEST'), false);
});

test('snippet source reads only loadCompanies and loadSheetRequests and has no write or network calls', () => {
  const src = stripComments(fs.readFileSync(SNIP_PATH, 'utf8'));
  const used = Array.from(new Set(Array.from(src.matchAll(/\bD\.(\w+)/g), (m) => m[1]))).sort();
  assert.deepEqual(used, ['loadCompanies', 'loadSheetRequests']);
  for (const bad of [/localStorage/, /sessionStorage/, /setItem|removeItem|clear\(/, /setDoc|updateDoc|addDoc|deleteDoc|writeBatch/,
    /fetch\(/, /XMLHttpRequest|sendBeacon|WebSocket/, /window\.open/, /indexedDB/]) {
    assert.equal(bad.test(src), false, 'forbidden pattern ' + bad);
  }
});

test('snippet function names exist in the window.SHIN2_CRM_DATA object of index.html', (t) => {
  if (!fs.existsSync(INDEX_PATH)) { t.skip('index.html not present'); return; }
  const html = fs.readFileSync(INDEX_PATH, 'utf8');
  const start = html.indexOf('window.SHIN2_CRM_DATA = {');
  assert.ok(start > 0, 'SHIN2_CRM_DATA object literal not found');
  const end = html.indexOf('\n  };', start);
  const block = html.slice(start, end > start ? end : start + 20000);
  assert.match(block, /\bloadCompanies\b/);
  assert.match(block, /\bloadSheetRequests\b/);
});

test('snippet run path, with mocked browser globals: reads through the CRM API, prints counts only, writes nothing, downloads one JSON', () => {
  const src = fs.readFileSync(SNIP_PATH, 'utf8');
  const logs = [], errors = [], writes = [], blobs = [];
  const anchor = { click() { anchor.clicked = true; }, remove() {} };
  const storage = {
    setItem: (...a) => writes.push(['setItem', ...a]),
    removeItem: (...a) => writes.push(['removeItem', ...a]),
    clear: () => writes.push(['clear'])
  };
  const sandbox = {
    console: { log: (...a) => logs.push(a), error: (...a) => errors.push(a) },
    SHIN2_CRM_DATA: {
      loadCompanies: () => [{ id: 'C1', code: 'B2B-001', name: 'TEST-01', deletedAt: null, agreementStatus: null, phone: '010-0000-0000', memo: 'TEST-SECRET-MEMO' }],
      loadSheetRequests: () => [{ companyId: 'C1', sourceSheet: '기술자문문의', requestType: '기술자문문의', requestDate: '2027-03-01T23:30:00.000Z',
        siteName: 'TEST-SITE', summary: 'TEST-SECRET-SUMMARY', address: 'TEST-SECRET-ADDR', sourceCompanyName: 'TEST-01' }]
    },
    Blob: class { constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; blobs.push(this); } },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    document: { createElement: () => anchor, body: { appendChild() {} } },
    localStorage: storage,
    sessionStorage: storage,
    fetch: () => { throw new Error('fetch must not be called'); },
    setTimeout: () => 0
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);

  assert.equal(errors.length, 0, 'no errors expected');
  assert.equal(writes.length, 0, 'no storage writes expected');
  assert.equal(anchor.clicked, true, 'download link should be clicked once');
  assert.ok(String(anchor.download).startsWith('seminar-ledger-export-') && String(anchor.download).endsWith('.json'));
  assert.equal(blobs.length, 1, 'exactly one blob');
  const payload = JSON.parse(blobs[0].parts.join(''));
  assert.deepEqual(Object.keys(payload.companies[0]).sort(), ['agreementStatus', 'code', 'deletedAt', 'id', 'masterCode', 'name']);
  assert.deepEqual(Object.keys(payload.sheetRequests[0]).sort(), ['companyId', 'requestDate', 'requestType', 'siteName', 'sourceSheet']);
  const consoleText = JSON.stringify(logs);
  assert.equal(consoleText.includes('TEST-'), false, 'console must not print names or text');
  assert.equal(consoleText.includes('010-'), false, 'console must not print contacts');
  assert.equal(JSON.stringify(blobs[0].parts).includes('TEST-SECRET'), false, 'file must not contain summary, address or memo');
  assert.equal(JSON.stringify(blobs[0].parts).includes('010-0000'), false, 'file must not contain phone');
});

test('snippet run path stops with a message when the CRM API is not on the page', () => {
  const src = fs.readFileSync(SNIP_PATH, 'utf8');
  const errors = [];
  let blobCreated = false;
  const sandbox = {
    console: { log() {}, error: (...a) => errors.push(a.join(' ')) },
    Blob: function () { blobCreated = true; },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    document: { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /SHIN2_CRM_DATA/);
  assert.equal(blobCreated, false);
});

test('시간KPI유효 판정은 기존 b2b-kpi-chain.js 와 같다: 대소문자만 무시하고 공백은 다르게 본다', () => {
  const idx = A.buildCompanyIndex(COS);
  const valid = [true, 'true', 'TRUE', 'True'];
  const invalid = [false, 'false', ' true', 'true ', 'yes', '1', '', undefined, null];
  valid.forEach((v) => {
    const m = A.mapLedgerEvents([L({ '시간KPI유효': v })], idx, {});
    assert.equal(m.excluded.filter((x) => x.reason === 'invalid_flag').length, 0, 'valid: ' + String(v));
  });
  invalid.forEach((v) => {
    const m = A.mapLedgerEvents([L({ '시간KPI유효': v })], idx, {});
    assert.equal(m.excluded.filter((x) => x.reason === 'invalid_flag').length, 1, 'invalid: ' + String(v));
  });
});
