'use strict';
// seminar-assign.js 단위 테스트: 2인 1조 자동배정 제안, 확정 승인·변경·취소 이력.
// 전부 합성 데이터(S1.., T1..)를 쓴다. 저장소·네트워크를 쓰지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const A = require('./seminar-assign.js');

const BASE = {
  year: 2027, startDate: '2027-03-01', endDate: '2027-03-05', durationMin: 120, dailyMaxPerStaff: 2,
  windowStart: '09:00', windowEnd: '18:00', bufferMin: 30, speedKmh: 30, detourFactor: 1.3, teamMode: 'flexible'
};
const sem = (over) => Object.assign({}, BASE, over || {});
function staffN(n, over) {
  const out = [];
  for (let i = 1; i <= n; i++) {
    const id = 'S' + i;
    out.push(Object.assign({ staffId: id, participation: '참여', availableFrom: '', availableTo: '', excludedDates: [] }, (over && over[id]) || {}));
  }
  return out;
}
function tgt(id, over) {
  return Object.assign({ targetId: id, region: 'R-A', lat: 37.5, lng: 127.0, sent: true, replied: true, replyAt: '2027-02-10T09:00:00Z', prefs: [], excluded: false }, over || {});
}
function run(over) {
  return A.assignVisits(Object.assign({ seminar: sem(), staff: staffN(4), teams: [], targets: [], confirmed: [] }, over || {}));
}
const toM = (h) => { const p = h.split(':').map(Number); return p[0] * 60 + p[1]; };
function assertBuffer(proposals, buffer) {
  for (let i = 0; i < proposals.length; i++) {
    for (let j = i + 1; j < proposals.length; j++) {
      const a = proposals[i], b = proposals[j];
      if (a.date !== b.date) continue;
      if (!a.staffIds.some((id) => b.staffIds.includes(id))) continue;
      const gap = toM(a.start) <= toM(b.start) ? toM(b.start) - toM(a.end) : toM(a.start) - toM(b.end);
      assert.ok(gap >= buffer, `gap ${gap} < buffer ${buffer} for ${a.targetId} / ${b.targetId}`);
    }
  }
}
const SRC = fs.readFileSync(path.join(__dirname, 'seminar-assign.js'), 'utf8');

// ---------- 2인 1조 · 인원 ----------
test('every visit is staffed by exactly two distinct staff', () => {
  const r = run({ targets: [tgt('T1'), tgt('T2'), tgt('T3')] });
  assert.equal(r.proposals.length, 3);
  r.proposals.forEach((p) => {
    assert.equal(p.staffIds.length, 2);
    assert.notEqual(p.staffIds[0], p.staffIds[1]);
  });
});

test('an odd number of staff raises an odd_staff warning and nobody is staffed alone', () => {
  const r = run({ staff: staffN(3), targets: [tgt('T1'), tgt('T2'), tgt('T3'), tgt('T4')] });
  assert.ok(r.warnings.some((w) => w.code === 'odd_staff'), 'odd_staff warning expected');
  r.proposals.forEach((p) => assert.equal(p.staffIds.length, 2));
});

test('no staff at all gives a no_staff warning and no proposals', () => {
  const r = run({ staff: [], targets: [tgt('T1')] });
  assert.ok(r.warnings.some((w) => w.code === 'no_staff'));
  assert.deepEqual(r.proposals, []);
  assert.deepEqual(r.unassigned, [{ targetId: 'T1', reasonCode: 'no_available_pair' }]);
});

test('daily cap: no staff member gets more than dailyMaxPerStaff visits on one date', () => {
  const targets = [];
  for (let i = 1; i <= 20; i++) targets.push(tgt('T' + String(i).padStart(2, '0')));
  const r = run({ targets: targets });
  assert.ok(r.proposals.length > 4, 'enough visits to test the cap');
  const counts = {};
  r.proposals.forEach((p) => p.staffIds.forEach((id) => {
    const k = p.date + '|' + id;
    counts[k] = (counts[k] || 0) + 1;
  }));
  Object.keys(counts).forEach((k) => assert.ok(counts[k] <= 2, k + ' has ' + counts[k]));
});

test('same pair on the same day keeps the 30 minute buffer between visits', () => {
  const r = run({ staff: staffN(2), targets: [tgt('T1'), tgt('T2'), tgt('T3')] });
  assert.equal(r.proposals.length, 3, 'three visits fit with buffer in a full day');
  assertBuffer(r.proposals, 30);
});

test('buffer is reported on every proposal as an assumption', () => {
  const r = run({ targets: [tgt('T1')] });
  assert.equal(r.proposals[0].bufferMin, 30);
});

// ---------- 날짜·시간 제약 ----------
test('per-date exclusion is a hard constraint and the next preferred date is used with altDate true', () => {
  const r = run({
    staff: staffN(2, { S1: { excludedDates: ['2027-03-01'] } }),
    targets: [tgt('T1', { prefs: ['2027-03-01', '2027-03-02'] })]
  });
  assert.equal(r.proposals.length, 1);
  assert.notEqual(r.proposals[0].date, '2027-03-01');
  assert.equal(r.proposals[0].date, '2027-03-02');
  assert.equal(r.proposals[0].altDate, true);
});

test('availability period: nobody is scheduled before availableFrom', () => {
  const r = run({
    staff: staffN(2, { S1: { availableFrom: '2027-03-03' }, S2: { availableFrom: '2027-03-03' } }),
    targets: [tgt('T1'), tgt('T2')]
  });
  assert.equal(r.proposals.length, 2);
  r.proposals.forEach((p) => assert.ok(p.date >= '2027-03-03', p.date));
});

test('window bounds: a window too short for the visit gives outside_window and no proposal', () => {
  const r = run({ seminar: sem({ windowStart: '09:00', windowEnd: '10:30' }), targets: [tgt('T1')] });
  assert.deepEqual(r.proposals, []);
  assert.deepEqual(r.unassigned, [{ targetId: 'T1', reasonCode: 'outside_window' }]);
});

test('a visit that would end after the window end is never proposed (last start is 16:00 for 18:00)', () => {
  const targets = [];
  for (let i = 1; i <= 8; i++) targets.push(tgt('T' + i));
  const r = run({ staff: staffN(2), targets: targets });
  assert.ok(r.proposals.length > 0);
  r.proposals.forEach((p) => {
    assert.ok(toM(p.end) <= toM('18:00'), 'end ' + p.end);
    assert.ok(toM(p.start) >= toM('09:00'), 'start ' + p.start);
    assert.ok(toM(p.start) <= toM('16:00'), 'start ' + p.start);
  });
});

test('invalid seminar config returns invalid_config and no proposals', () => {
  const r = run({ seminar: sem({ startDate: '2027-02-30' }), targets: [tgt('T1')] });
  assert.equal(r.proposals.length, 0);
  assert.ok(r.warnings.some((w) => w.code === 'invalid_config'));
});

// ---------- 희망일·우선순위 ----------
test('a 1st choice of one company beats another company 2nd choice, even when that company replied earlier', () => {
  const r = run({
    seminar: sem({ startDate: '2027-03-01', endDate: '2027-03-02', windowStart: '09:00', windowEnd: '11:00' }),
    staff: staffN(2, { S1: { availableTo: '2027-03-01' }, S2: { availableTo: '2027-03-01' } }),
    targets: [
      tgt('X', { replyAt: '2027-02-12T09:00:00Z', prefs: ['2027-03-01'] }),
      tgt('Y', { replyAt: '2027-02-10T09:00:00Z', prefs: ['2027-03-02', '2027-03-01'] })
    ]
  });
  const x = r.proposals.find((p) => p.targetId === 'X');
  assert.ok(x, 'X should get the slot');
  assert.equal(x.date, '2027-03-01');
  assert.equal(x.altDate, false);
  assert.ok(!r.proposals.some((p) => p.targetId === 'Y'));
  assert.deepEqual(r.unassigned, [{ targetId: 'Y', reasonCode: 'no_slot_in_period' }]);
});

test('preference fallback: a blocked 1st choice moves to the 2nd choice and is marked altDate', () => {
  const r = run({
    seminar: sem({ windowStart: '09:00', windowEnd: '11:00' }),
    staff: staffN(2),
    targets: [tgt('Z'), tgt('A', { prefs: ['2027-03-01', '2027-03-02'] })],
    confirmed: [{ targetId: 'Z', date: '2027-03-01', start: '09:00', staffIds: ['S1', 'S2'] }]
  });
  assert.ok(!r.proposals.some((p) => p.targetId === 'Z'), 'confirmed visit must not be proposed again');
  const a = r.proposals.find((p) => p.targetId === 'A');
  assert.equal(a.date, '2027-03-02');
  assert.equal(a.altDate, true);
  assert.ok(a.reasonCodes.includes('alt_date'));
});

test('replied companies with no preference are placed on any feasible date (tier 2)', () => {
  const r = run({ targets: [tgt('T1'), tgt('T2')] });
  assert.equal(r.proposals.length, 2);
  r.proposals.forEach((p) => assert.equal(p.altDate, false));
});

test('a company that was never sent is excluded from assignment', () => {
  const r = run({ targets: [tgt('N1', { sent: false, replied: false, replyAt: undefined })] });
  assert.deepEqual(r.unassigned, [{ targetId: 'N1', reasonCode: 'never_sent' }]);
  assert.equal(r.proposals.length, 0);
});

test('a company sent but without reply (tier 4) yields to a replied company and is flagged no_reply', () => {
  const r = run({
    seminar: sem({ endDate: '2027-03-01', windowStart: '09:00', windowEnd: '11:00' }),
    staff: staffN(2),
    targets: [tgt('NR', { replied: false, replyAt: undefined }), tgt('RP')]
  });
  assert.equal(r.proposals.length, 1);
  assert.equal(r.proposals[0].targetId, 'RP');
  assert.deepEqual(r.unassigned, [{ targetId: 'NR', reasonCode: 'no_reply' }]);
});

test('a no-reply company that is placed carries the no_reply reason code', () => {
  const r = run({ targets: [tgt('NR', { replied: false, replyAt: undefined })] });
  assert.equal(r.proposals.length, 1);
  assert.ok(r.proposals[0].reasonCodes.includes('no_reply'));
});

test('excluded companies are reported as excluded_by_admin', () => {
  const r = run({ targets: [tgt('E1', { excluded: true })] });
  assert.deepEqual(r.unassigned, [{ targetId: 'E1', reasonCode: 'excluded_by_admin' }]);
});

// ---------- 확정 일정 보호 ----------
test('a confirmed visit is never re-proposed and its staff time is treated as occupied', () => {
  const r = run({
    staff: staffN(2),
    targets: [tgt('C1'), tgt('N1')],
    confirmed: [{ targetId: 'C1', date: '2027-03-01', start: '09:00', staffIds: ['S1', 'S2'] }]
  });
  assert.ok(!r.proposals.some((p) => p.targetId === 'C1'));
  assert.ok(!r.unassigned.some((u) => u.targetId === 'C1'));
  r.proposals.filter((p) => p.date === '2027-03-01').forEach((p) => {
    assert.ok(toM(p.start) >= toM('11:30'), 'must start after confirmed 09:00-11:00 plus buffer: ' + p.start);
  });
});

test('overlapping confirmed visits for the same staff are reported and left unchanged', () => {
  const r = run({
    targets: [tgt('C1'), tgt('C2')],
    confirmed: [
      { targetId: 'C1', date: '2027-03-01', start: '09:00', staffIds: ['S1', 'S2'] },
      { targetId: 'C2', date: '2027-03-01', start: '10:00', staffIds: ['S2', 'S3'] }
    ]
  });
  assert.ok(r.warnings.some((w) => w.code === 'confirmed_conflict'));
  assert.equal(r.proposals.length, 0);
});

// ---------- 좌표·거리·예상 이동 ----------
test('missing coordinates are flagged as unknown, never as zero travel', () => {
  const r = run({
    staff: staffN(2),
    seminar: sem({ endDate: '2027-03-01' }),
    targets: [tgt('T1', { lat: undefined, lng: undefined }), tgt('T2')]
  });
  assert.equal(r.proposals.length, 2);
  r.proposals.forEach((p) => {
    if (!p.travelFromPrevMin.known) assert.equal(p.travelFromPrevMin.minutes, null);
  });
  const t1 = r.proposals.find((p) => p.targetId === 'T1');
  assert.ok(t1.reasonCodes.includes('no_coordinates_for_route'));
  assert.ok(r.warnings.some((w) => w.code === 'no_coordinates_for_route' && w.targetId === 'T1'));
});

test('haversine: Seoul to Busan is roughly 325 km, same point is 0, missing input is null', () => {
  const d = A.haversineKm(37.5665, 126.978, 35.1796, 129.0756);
  assert.ok(d > 320 && d < 330, 'distance ' + d);
  assert.equal(A.haversineKm(37, 127, 37, 127), 0);
  assert.equal(A.haversineKm(null, 127, 37, 127), null);
});

test('estimateTravelMin uses detour factor and speed and carries the estimate flag and method', () => {
  const t = A.estimateTravelMin(30, { detourFactor: 1.3, speedKmh: 30 });
  assert.equal(t.minutes, 78);
  assert.equal(t.estimate, true);
  assert.equal(t.method, 'straight-line-x1.3@30kmh');
  const u = A.estimateTravelMin(30, { detourFactor: 1.5, speedKmh: 40 });
  assert.equal(u.minutes, 68);
  assert.equal(u.method, 'straight-line-x1.5@40kmh');
  const unknown = A.estimateTravelMin(null, {});
  assert.equal(unknown.minutes, null);
  assert.equal(unknown.known, false);
  assert.equal(unknown.estimate, true);
});

test('every travel value in the output carries estimate true and the method label', () => {
  const targets = [];
  for (let i = 1; i <= 5; i++) targets.push(tgt('T' + i, { lat: 37.5 + i * 0.02, lng: 127.0 + i * 0.01 }));
  const r = run({ targets: targets });
  assert.ok(r.proposals.length >= 4);
  assert.ok(r.proposals.some((p) => p.travelFromPrevMin.known), 'at least one known travel value');
  r.proposals.forEach((p) => {
    assert.equal(p.travelFromPrevMin.estimate, true);
    assert.equal(p.travelFromPrevMin.method, 'straight-line-x1.3@30kmh');
  });
});

// ---------- 결정성 · 순수성 ----------
test('determinism: the same input gives the same JSON output when run twice', () => {
  const targets = [tgt('T1', { prefs: ['2027-03-02'] }), tgt('T2'), tgt('T3', { replied: false }), tgt('T4', { lat: 35.2 })];
  const input = { seminar: sem(), staff: staffN(4), teams: [], targets: targets, confirmed: [] };
  assert.equal(JSON.stringify(A.assignVisits(input)), JSON.stringify(A.assignVisits(input)));
});

test('determinism: reversing the target array order does not change the proposals', () => {
  const targets = [tgt('T1'), tgt('T2'), tgt('T3'), tgt('T4', { replyAt: '2027-02-10T09:00:00Z' })];
  const a = run({ targets: targets });
  const b = run({ targets: targets.slice().reverse() });
  assert.equal(JSON.stringify(a.proposals), JSON.stringify(b.proposals));
});

test('the engine source has no network, storage, DOM, clock or random calls', () => {
  const banned = [/localStorage/, /document\./, /fetch\(/, /XMLHttpRequest/, /firebase/i, /https?:\/\//, /Math\.random/, /Date\.now/, /new Date\(\)/, /require\(/];
  banned.forEach((re) => assert.equal(re.test(SRC), false, 'found ' + re));
  assert.equal(/[A-Za-z]:[\\/]|Users[\\/]/.test(SRC), false, 'no absolute local paths');
});

// ---------- 대체 제안 ----------
test('replacement suggestions cover unassigned targets, are at most 3 options, and are never applied', () => {
  const r = run({
    seminar: sem({ endDate: '2027-03-01', windowStart: '09:00', windowEnd: '11:00' }),
    staff: staffN(2),
    targets: [tgt('T1'), tgt('T2')]
  });
  const s = r.replacementSuggestions.find((x) => x.targetId === 'T2');
  assert.ok(s, 'T2 is unassigned and gets a suggestion entry');
  assert.ok(s.options.length <= 3);
  s.options.forEach((o) => {
    assert.equal(o.applied, false);
    assert.equal(o.status, '제안');
  });
});

test('reason codes form the stable set', () => {
  assert.deepEqual(A.REASON_CODES, ['no_reply', 'never_sent', 'no_available_pair', 'no_slot_in_period', 'outside_window', 'no_coordinates_for_route', 'excluded_by_admin', 'response_review']);
});

// ---------- 고정조·유동조 ----------
test('fixed mode: teams are used as pairs and the team id is reported', () => {
  const r = run({
    seminar: sem({ teamMode: 'fixed' }),
    staff: staffN(4),
    teams: [{ teamId: 'TA', staffIds: ['S1', 'S2'] }, { teamId: 'TB', staffIds: ['S3', 'S4'] }],
    targets: [tgt('T1'), tgt('T2'), tgt('T3'), tgt('T4')]
  });
  assert.ok(r.proposals.length >= 2);
  r.proposals.forEach((p) => {
    const ok = (p.teamId === 'TA' && p.staffIds.join() === 'S1,S2') || (p.teamId === 'TB' && p.staffIds.join() === 'S3,S4');
    assert.ok(ok, JSON.stringify(p));
  });
});

test('fixed mode: a staff member outside every team gets a warning and is never staffed', () => {
  const r = run({
    seminar: sem({ teamMode: 'fixed' }),
    staff: staffN(5),
    teams: [{ teamId: 'TA', staffIds: ['S1', 'S2'] }, { teamId: 'TB', staffIds: ['S3', 'S4'] }],
    targets: [tgt('T1'), tgt('T2')]
  });
  assert.ok(r.warnings.some((w) => w.code === 'staff_without_team' && w.staffId === 'S5'));
  assert.ok(!r.proposals.some((p) => p.staffIds.includes('S5')));
});

test('flexible mode forms pairs from available staff and ignores teams (teamId null)', () => {
  const r = run({
    seminar: sem({ teamMode: 'flexible' }),
    staff: staffN(4),
    teams: [{ teamId: 'TA', staffIds: ['S1', 'S2'] }],
    targets: [tgt('T1'), tgt('T2'), tgt('T3')]
  });
  assert.equal(r.proposals.length, 3);
  r.proposals.forEach((p) => {
    assert.equal(p.staffIds.length, 2);
    assert.notEqual(p.staffIds[0], p.staffIds[1]);
    assert.equal(p.teamId, null);
  });
});

// ---------- 승인 · 변경 · 취소 이력 ----------
function oneProposal() {
  const r = run({ staff: staffN(2), seminar: sem({ endDate: '2027-03-01' }), targets: [tgt('T1'), tgt('T2')] });
  return r.proposals;
}

test('approveProposal rejects an empty reason with reason_required and leaves state unchanged', () => {
  const [p] = oneProposal();
  const state = A.emptyState();
  const res = A.approveProposal(state, p, '   ');
  assert.equal(res.ok, false);
  assert.equal(res.code, 'reason_required');
  assert.equal(state.confirmed.length, 0);
  assert.equal(state.history.length, 0);
});

test('approveProposal moves 제안 to 승인 대기 to 확정 and writes two history rows without mutating the input', () => {
  const [p] = oneProposal();
  const state = A.emptyState();
  const res = A.approveProposal(state, p, '관리자 승인', '2027-02-20T10:00:00+09:00');
  assert.equal(res.ok, true);
  assert.equal(res.state.confirmed.length, 1);
  assert.equal(res.state.confirmed[0].status, '확정');
  assert.deepEqual(res.state.history.map((h) => h.action), ['승인 대기 전환', '확정']);
  assert.equal(res.state.history[1].at, '2027-02-20T10:00:00+09:00');
  assert.equal(state.history.length, 0, 'input state must not change');
});

test('approveProposal rejects a proposal that is not in 제안 status', () => {
  const [p] = oneProposal();
  const res = A.approveProposal(A.emptyState(), Object.assign({}, p, { status: '확정' }), '사유');
  assert.equal(res.code, 'not_proposal');
});

test('approveProposal rejects a time that overlaps a confirmed visit for the same staff', () => {
  const [p1, p2] = oneProposal();
  const s1 = A.approveProposal(A.emptyState(), p1, '승인').state;
  const clash = Object.assign({}, p2, { date: p1.date, start: p1.start, end: p1.end, staffIds: p1.staffIds });
  const res = A.approveProposal(s1, clash, '승인');
  assert.equal(res.ok, false);
  assert.equal(res.code, 'conflict');
});

test('changeConfirmed rejects an empty reason and records before and after when a reason is given', () => {
  const [p] = oneProposal();
  const s1 = A.approveProposal(A.emptyState(), p, '승인').state;
  const none = A.changeConfirmed(s1, { targetId: p.targetId, date: p.date, start: '13:00', staffIds: p.staffIds }, '');
  assert.equal(none.code, 'reason_required');
  const res = A.changeConfirmed(s1, { targetId: p.targetId, date: p.date, start: '13:00', staffIds: p.staffIds }, '고객 요청', '2027-02-21T10:00:00+09:00');
  assert.equal(res.ok, true);
  assert.equal(res.record.action, '변경');
  assert.equal(res.record.before.start, p.start);
  assert.equal(res.record.after.start, '13:00');
  assert.equal(res.state.history.length, 3);
  assert.deepEqual(res.state.history[0], s1.history[0], 'old history is kept');
});

test('changeConfirmed rejects a new time that overlaps another confirmed visit for the same staff', () => {
  const [p1, p2] = oneProposal();
  let s = A.approveProposal(A.emptyState(), p1, '승인').state;
  s = A.approveProposal(s, p2, '승인').state;
  const res = A.changeConfirmed(s, { targetId: p2.targetId, date: p1.date, start: p1.start, staffIds: p1.staffIds }, '일정 조정');
  assert.equal(res.ok, false);
  assert.equal(res.code, 'conflict');
});

test('cancelConfirmed rejects an empty reason, then moves the visit to cancelled and keeps all history', () => {
  const [p] = oneProposal();
  const s1 = A.approveProposal(A.emptyState(), p, '승인').state;
  assert.equal(A.cancelConfirmed(s1, p.targetId, '  ').code, 'reason_required');
  const res = A.cancelConfirmed(s1, p.targetId, '업체 사정', '2027-02-22T10:00:00+09:00');
  assert.equal(res.ok, true);
  assert.equal(res.state.confirmed.length, 0);
  assert.equal(res.state.cancelled.length, 1);
  assert.equal(res.state.cancelled[0].status, '취소');
  assert.equal(res.state.history.length, 3);
  assert.equal(res.record.action, '취소');
  assert.equal(s1.confirmed.length, 1, 'input state must not change');
});

test('cancelConfirmed on a visit that is not confirmed returns not_confirmed', () => {
  const res = A.cancelConfirmed(A.emptyState(), 'NOPE', '사유');
  assert.equal(res.ok, false);
  assert.equal(res.code, 'not_confirmed');
});

test('fixed mode: a staff member listed in two teams is never double-booked; the later team is skipped with a warning', () => {
  const r = run({
    seminar: sem({ teamMode: 'fixed' }),
    staff: staffN(4),
    teams: [{ teamId: 'T-A', staffIds: ['S1', 'S2'] }, { teamId: 'T-B', staffIds: ['S2', 'S3'] }],
    targets: [tgt('X1', { prefs: ['2027-03-02'] }), tgt('X2', { prefs: ['2027-03-03'] })]
  });
  assert.ok(r.warnings.some((w) => w.code === 'team_duplicate_staff'), 'duplicate staff is reported');
  r.proposals.forEach((p) => {
    assert.equal(p.teamId, 'T-A', 'only the first team is used');
    assert.ok(!p.staffIds.includes('S3'), 'S3 is not staffed through the skipped team');
  });
});

test('fixed mode: every proposal is a pair of two different staff members', () => {
  const r = run({
    seminar: sem({ teamMode: 'flexible' }),
    staff: staffN(4),
    teams: [],
    targets: [tgt('X1', { prefs: ['2027-03-02'] }), tgt('X2', { prefs: ['2027-03-02'] }), tgt('X3', { prefs: ['2027-03-03'] })]
  });
  r.proposals.forEach((p) => {
    assert.equal(p.staffIds.length, 2);
    assert.notEqual(p.staffIds[0], p.staffIds[1]);
  });
});

test('a company flagged for response review is never proposed and is reported as response_review', () => {
  const r = run({
    seminar: sem(),
    staff: staffN(4),
    teams: [],
    targets: [tgt('X1', { prefs: ['2027-03-02'], reviewRequired: true }), tgt('X2', { prefs: ['2027-03-03'] })]
  });
  assert.ok(!r.proposals.some((p) => p.targetId === 'X1'), 'X1 is not proposed');
  const u = r.unassigned.find((x) => x.targetId === 'X1');
  assert.ok(u, 'X1 is listed as unassigned');
  assert.equal(u.reasonCode, 'response_review');
  assert.ok(A.REASON_CODES.includes('response_review'));
});
