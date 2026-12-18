'use strict';
// seminar-core.js 단위 테스트: 세미나 생성·복제, 대상 업체 불러오기, 참여 인원, 변경 이력, 시트 행 변환.
// 실제 저장소·네트워크를 쓰지 않는다. 기존 고객 데이터 객체는 만들거나 바꾸지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./seminar-core.js');

const NOW = '2026-12-17T09:00:00.000Z';
const ACTOR = { label: '담당자A' };
let seq = 0;
const rnd = () => { seq += 0.001; return (seq % 1); };

function newSeminar(store, over) {
  const input = Object.assign({
    year: 2027, name: '2027 찾아가는 세미나', startDate: '2027-03-02', endDate: '2027-03-31',
    dayStart: '09:00', dayEnd: '18:00', slotMinutes: 120, dailyMax: 2
  }, over || {});
  const r = S.createSeminar(store || S.emptyStore(), input, ACTOR, NOW, rnd);
  assert.equal(r.ok, true, 'seminar should be created: ' + JSON.stringify(r.errors));
  return r;
}

const COS = [
  { id: 'C1', code: 'B2B-001', name: '가업체', region: '서울' },
  { id: 'C2', code: 'B2B-002', name: '나업체', region: '경기' },
  { id: 'C3', code: 'B2B-003', name: '다업체', region: '부산' }
];

// ---------- 생성 · 검증 ----------
test('createSeminar rejects bad input and returns every error', () => {
  const r = S.createSeminar(S.emptyStore(), { year: 1999, name: '', startDate: '2027-13-01', endDate: '2027-01-01', dayStart: '18:00', dayEnd: '09:00', slotMinutes: 10, dailyMax: 9 }, ACTOR, NOW, rnd);
  assert.equal(r.ok, false);
  assert.ok(r.errors.length >= 6, 'expected several errors, got ' + r.errors.length);
});

test('createSeminar stores a plan row and a history row without touching the input store', () => {
  const before = S.emptyStore();
  const r = newSeminar(before);
  assert.equal(before.plans.length, 0, 'input store must not be mutated');
  assert.equal(r.store.plans.length, 1);
  assert.equal(r.seminar['연도'], '2027');
  assert.equal(r.seminar['운영상태'], '준비 중');
  assert.equal(r.store.history.length, 1);
  assert.equal(r.store.history[0]['작업'], '생성');
  assert.equal(r.store.history[0]['변경자'], '담당자A');
});

test('copySeminarPlan copies plan fields only, not targets, staff or results', () => {
  let s = newSeminar().store;
  const seed = S.syncTargets(s, S.normalizeStore(s).plans[0], COS, ACTOR, NOW, rnd);
  s = seed.store;
  const src = s.plans[0]['세미나ID'];
  const staffRes = S.addStaff(s, src, 2027, { name: '직원1', staffId: 'S1' }, ACTOR, NOW, rnd);
  s = staffRes.store;
  const cp = S.copySeminarPlan(s, src, { year: 2028, name: '2028 찾아가는 세미나', startDate: '2028-03-01', endDate: '2028-03-30' }, ACTOR, NOW, rnd);
  assert.equal(cp.ok, true, JSON.stringify(cp.errors));
  assert.equal(cp.seminar['복제원본ID'], src);
  assert.equal(cp.seminar['세미나소요분'], '120');
  const forNew = S.toSheetRows(cp.store, cp.seminar['세미나ID']);
  assert.equal(forNew.targets.length, 0, 'targets must not be copied');
  assert.equal(forNew.staff.length, 0, 'staff must not be copied');
  assert.equal(S.toSheetRows(cp.store, src).targets.length, 3, 'source targets must stay as they were');
});

test('setSeminarStatus validates the status and records the change', () => {
  const s = newSeminar().store;
  const id = s.plans[0]['세미나ID'];
  assert.equal(S.setSeminarStatus(s, id, '없는상태', ACTOR, NOW, rnd).ok, false);
  const r = S.setSeminarStatus(s, id, '진행 중', ACTOR, NOW, rnd);
  assert.equal(r.ok, true);
  assert.equal(r.seminar['운영상태'], '진행 중');
  assert.equal(r.store.history.at(-1)['작업'], '상태 변경');
  assert.equal(S.setSeminarStatus(r.store, id, '진행 중', ACTOR, NOW, rnd).change, null, 'same status is a no-op');
});

// ---------- 대상 업체 ----------
test('syncTargets adds each company once and does not duplicate on a second run', () => {
  const base = newSeminar().store;
  const plan = S.normalizeStore(base).plans[0];
  const first = S.syncTargets(base, plan, COS.concat([COS[0]]), ACTOR, NOW, rnd);
  assert.equal(first.added.length, 3, 'duplicate id in the input must be ignored');
  assert.equal(first.store.targets.length, 3);
  const second = S.syncTargets(first.store, plan, COS, ACTOR, NOW, rnd);
  assert.equal(second.added.length, 0);
  assert.equal(second.store.targets.length, 3);
});

test('syncTargets never deletes a company that left the list; it marks it 대기 for review', () => {
  const base = newSeminar().store;
  const plan = S.normalizeStore(base).plans[0];
  const s1 = S.syncTargets(base, plan, COS, ACTOR, NOW, rnd).store;
  const s2 = S.syncTargets(s1, plan, COS.slice(0, 2), ACTOR, NOW, rnd);
  assert.deepEqual(s2.flagged, ['C3']);
  const row = S.findTarget(s2.store, plan['세미나ID'], 'C3');
  assert.ok(row, 'row must still exist');
  assert.equal(row['대상여부'], '대기');
  assert.match(row['제외사유'], /자동 제외 아님/);
});

test('syncTargets restores a 대기 company when it is eligible again, but leaves a manual 제외 alone', () => {
  const base = newSeminar().store;
  const plan = S.normalizeStore(base).plans[0];
  let s = S.syncTargets(base, plan, COS, ACTOR, NOW, rnd).store;
  s = S.syncTargets(s, plan, COS.slice(0, 2), ACTOR, NOW, rnd).store;
  const back = S.syncTargets(s, plan, COS, ACTOR, NOW, rnd);
  assert.deepEqual(back.restored, ['C3']);
  assert.equal(S.findTarget(back.store, plan['세미나ID'], 'C3')['대상여부'], '진행 대상');

  const manual = S.setTargetDecision(back.store, plan['세미나ID'], 'C2', '제외', '일정 불가', ACTOR, NOW, rnd);
  assert.equal(manual.ok, true);
  const after = S.syncTargets(manual.store, plan, COS.slice(0, 1), ACTOR, NOW, rnd);
  assert.equal(S.findTarget(after.store, plan['세미나ID'], 'C2')['대상여부'], '제외', 'manual exclusion must not be changed by sync');
});

test('syncTargets does nothing when the eligible list is empty (guards against a failed load)', () => {
  const base = newSeminar().store;
  const plan = S.normalizeStore(base).plans[0];
  const s1 = S.syncTargets(base, plan, COS, ACTOR, NOW, rnd).store;
  const r = S.syncTargets(s1, plan, [], ACTOR, NOW, rnd);
  assert.equal(r.skipped, 'EMPTY_ELIGIBLE');
  assert.equal(r.flagged.length, 0);
  assert.equal(r.store.targets.filter(t => t['대상여부'] === '대기').length, 0);
});

test('setTargetDecision requires a reason for 제외 and clears it when back to 진행 대상', () => {
  const base = newSeminar().store;
  const plan = S.normalizeStore(base).plans[0];
  const s = S.syncTargets(base, plan, COS, ACTOR, NOW, rnd).store;
  const sid = plan['세미나ID'];
  assert.equal(S.setTargetDecision(s, sid, 'C1', '제외', '  ', ACTOR, NOW, rnd).ok, false);
  const ex = S.setTargetDecision(s, sid, 'C1', '제외', '거리', ACTOR, NOW, rnd);
  assert.equal(ex.target['제외사유'], '거리');
  const back = S.setTargetDecision(ex.store, sid, 'C1', '진행 대상', '', ACTOR, NOW, rnd);
  assert.equal(back.target['제외사유'], '');
});

test('changeTargetField only accepts the listed values and refuses 대상여부', () => {
  const base = newSeminar().store;
  const plan = S.normalizeStore(base).plans[0];
  const s = S.syncTargets(base, plan, COS, ACTOR, NOW, rnd).store;
  const sid = plan['세미나ID'];
  assert.equal(S.changeTargetField(s, sid, 'C1', '대상여부', '제외', ACTOR, NOW, rnd).ok, false);
  assert.equal(S.changeTargetField(s, sid, 'C1', '질문서상태', '없음', ACTOR, NOW, rnd).ok, false);
  const ok = S.changeTargetField(s, sid, 'C1', '질문서상태', '회신 완료', ACTOR, NOW, rnd);
  assert.equal(ok.ok, true);
  assert.equal(ok.target['질문서상태'], '회신 완료');
});

// ---------- 참여 인원 ----------
test('addStaff needs a name, rejects a duplicate active staff, and restores an excluded one', () => {
  const s = newSeminar().store;
  const sid = s.plans[0]['세미나ID'];
  assert.equal(S.addStaff(s, sid, 2027, { name: '' }, ACTOR, NOW, rnd).ok, false);
  const a = S.addStaff(s, sid, 2027, { name: '직원1', staffId: 'S1' }, ACTOR, NOW, rnd);
  assert.equal(a.ok, true);
  assert.equal(S.addStaff(a.store, sid, 2027, { name: '직원1', staffId: 'S1' }, ACTOR, NOW, rnd).ok, false);
  const ex = S.setStaffParticipation(a.store, a.staff['기록ID'], '제외', '휴가', ACTOR, NOW, rnd);
  assert.equal(ex.ok, true);
  const back = S.addStaff(ex.store, sid, 2027, { name: '직원1', staffId: 'S1' }, ACTOR, NOW, rnd);
  assert.equal(back.ok, true);
  assert.equal(back.staff['참여여부'], '참여');
  assert.equal(back.store.staff.length, 1, 'restoring must not create a second row');
});

test('same name without an ID gets a new unique ID and a notice, never a block', () => {
  const s = newSeminar().store;
  const sid = s.plans[0]['세미나ID'];
  const a = S.addStaff(s, sid, 2027, { name: '김담당' }, ACTOR, NOW, rnd);
  assert.equal(a.ok, true);
  const b = S.addStaff(a.store, sid, 2027, { name: '김담당' }, ACTOR, NOW, rnd);
  assert.equal(b.ok, true, 'same name is a different person unless the user says otherwise');
  assert.notEqual(a.staff['담당자ID'], b.staff['담당자ID']);
  assert.match(b.notice, /같은 이름/);
  assert.equal(b.store.staff.length, 2);
});

test('an existing staff ID keeps its name; a conflicting name is refused', () => {
  const s = newSeminar().store;
  const sid = s.plans[0]['세미나ID'];
  const a = S.addStaff(s, sid, 2027, { name: '김담당', staffId: 'S1' }, ACTOR, NOW, rnd);
  const bad = S.addStaff(a.store, sid, 2027, { name: '박담당', staffId: 'S1' }, ACTOR, NOW, rnd);
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0], /김담당/);
  const ok = S.addStaff(a.store, sid, 2027, { staffId: 'S1' }, ACTOR, NOW, rnd);
  assert.equal(ok.ok, false, 'already active in this seminar');
});

test('the same person keeps one ID across years and past rows stay', () => {
  let s = newSeminar(undefined, { year: 2027 }).store;
  const sid27 = s.plans[0]['세미나ID'];
  const a = S.addStaff(s, sid27, 2027, { name: '이담당' }, ACTOR, NOW, rnd);
  const id = a.staff['담당자ID'];
  s = newSeminar(a.store, { year: 2028, name: '2028 세미나', startDate: '2028-03-01', endDate: '2028-03-02' }).store;
  const sid28 = s.plans.find(p => p['연도'] === '2028')['세미나ID'];
  const b = S.addStaff(s, sid28, 2028, { staffId: id }, ACTOR, NOW, rnd);
  assert.equal(b.ok, true);
  assert.equal(b.staff['담당자명'], '이담당');
  const dir = S.staffDirectory(b.store).filter(d => d.staffId === id);
  assert.equal(dir.length, 1, 'one directory entry per ID');
  assert.equal(dir[0].lastYear, 2028);
  assert.equal(b.store.staff.filter(x => x['세미나ID'] === sid27).length, 1, '2027 record must remain');
});

test('renameStaff keeps the ID, updates every year, and logs each change', () => {
  const s = newSeminar().store;
  const sid = s.plans[0]['세미나ID'];
  const a = S.addStaff(s, sid, 2027, { name: '최담당', staffId: 'S7' }, ACTOR, NOW, rnd);
  const r = S.renameStaff(a.store, 'S7', '최바뀜', '개명', ACTOR, NOW, rnd);
  assert.equal(r.ok, true);
  assert.equal(r.store.staff[0]['담당자ID'], 'S7');
  assert.equal(r.store.staff[0]['담당자명'], '최바뀜');
  const h = r.store.history.at(-1);
  assert.equal(h['작업'], '이름 변경');
  assert.equal(h['변경전'], '최담당');
  assert.equal(h['사유'], '개명');
  assert.equal(S.renameStaff(r.store, 'NOPE', 'x', '', ACTOR, NOW, rnd).ok, false);
});

test('staffDirectory lists each ID once and keeps two people with the same name apart', () => {
  const s = newSeminar().store;
  const sid = s.plans[0]['세미나ID'];
  let st = S.addStaff(s, sid, 2027, { name: '동명', staffId: 'A1' }, ACTOR, NOW, rnd).store;
  st = S.addStaff(st, sid, 2027, { name: '동명', staffId: 'A2' }, ACTOR, NOW, rnd).store;
  const dir = S.staffDirectory(st);
  assert.equal(dir.length, 2);
  assert.deepEqual(dir.map(d => d.staffId).sort(), ['A1', 'A2']);
});

test('setStaffParticipation requires a reason for 제외', () => {
  const s = newSeminar().store;
  const sid = s.plans[0]['세미나ID'];
  const a = S.addStaff(s, sid, 2027, { name: '직원1', staffId: 'S1' }, ACTOR, NOW, rnd);
  assert.equal(S.setStaffParticipation(a.store, a.staff['기록ID'], '제외', '', ACTOR, NOW, rnd).ok, false);
});

test('setStaffAvailability rejects bad or reversed dates', () => {
  const s = newSeminar().store;
  const sid = s.plans[0]['세미나ID'];
  const a = S.addStaff(s, sid, 2027, { name: '직원1', staffId: 'S1' }, ACTOR, NOW, rnd);
  const rid = a.staff['기록ID'];
  assert.equal(S.setStaffAvailability(a.store, rid, '2027-03-10', '2027-03-01', ACTOR, NOW, rnd).ok, false);
  assert.equal(S.setStaffAvailability(a.store, rid, '2027-02-30', '', ACTOR, NOW, rnd).ok, false);
  const ok = S.setStaffAvailability(a.store, rid, '2027-03-01', '2027-03-20', ACTOR, NOW, rnd);
  assert.equal(ok.ok, true);
  assert.equal(ok.staff['참여가능종료일'], '2027-03-20');
});

test('setStaffExclusionDates validates, de-duplicates and sorts dates', () => {
  const s = newSeminar().store;
  const sid = s.plans[0]['세미나ID'];
  const a = S.addStaff(s, sid, 2027, { name: '직원1', staffId: 'S1' }, ACTOR, NOW, rnd);
  const rid = a.staff['기록ID'];
  assert.equal(S.setStaffExclusionDates(a.store, rid, ['2027-03-09', 'x'], ACTOR, NOW, rnd).ok, false);
  const ok = S.setStaffExclusionDates(a.store, rid, ['2027-03-09', '2027-03-05', '2027-03-09'], ACTOR, NOW, rnd);
  assert.equal(ok.staff['배정제외일'], '2027-03-05,2027-03-09');
});

// ---------- 요약 · 시트 행 · 병합 ----------
test('summarize warns on odd staff count and on no targets', () => {
  const s = newSeminar().store;
  const sid = s.plans[0]['세미나ID'];
  const none = S.summarize(s, sid);
  assert.ok(none.warnings.some(w => /대상 업체가 없습니다/.test(w)));
  let st = S.addStaff(s, sid, 2027, { name: 'A', staffId: 'S1' }, ACTOR, NOW, rnd).store;
  st = S.addStaff(st, sid, 2027, { name: 'B', staffId: 'S2' }, ACTOR, NOW, rnd).store;
  st = S.addStaff(st, sid, 2027, { name: 'C', staffId: 'S3' }, ACTOR, NOW, rnd).store;
  const sum = S.summarize(st, sid);
  assert.equal(sum.pairs, 1);
  assert.ok(sum.warnings.some(w => /홀수/.test(w)));
});

test('toSheetRows returns only this seminar rows with headers in the fixed order', () => {
  const a = newSeminar(undefined, { year: 2027, name: 'A' });
  const b = newSeminar(a.store, { year: 2028, name: 'B', startDate: '2028-03-01', endDate: '2028-03-02' });
  const sidA = a.seminar['세미나ID'];
  const withTargets = S.syncTargets(b.store, b.seminar, COS, ACTOR, NOW, rnd).store;
  const rows = S.toSheetRows(withTargets, sidA);
  assert.equal(rows.plan.length, 1);
  assert.equal(rows.targets.length, 0, 'targets of another seminar must not leak in');
  const headerKeys = Object.keys(rows.plan[0]);
  assert.deepEqual(headerKeys, S.TABS.plan.headers);
  Object.values(rows.plan[0]).forEach(v => assert.equal(typeof v, 'string'));
});

test('mergeFromSheet keeps the newer copy and never removes local rows', () => {
  const s = newSeminar().store;
  const local = S.normalizeStore(s);
  const sid = local.plans[0]['세미나ID'];
  const older = Object.assign({}, local.plans[0], { '수정일시': '2026-01-01T00:00:00.000Z', '세미나명': '옛 이름' });
  const newer = Object.assign({}, local.plans[0], { '수정일시': '2027-01-01T00:00:00.000Z', '세미나명': '새 이름' });
  const r1 = S.mergeFromSheet(s, { plan: [older] });
  assert.equal(r1.store.plans[0]['세미나명'], local.plans[0]['세미나명'], 'older sheet copy must not overwrite');
  const r2 = S.mergeFromSheet(s, { plan: [newer] });
  assert.equal(r2.store.plans[0]['세미나명'], '새 이름');
  assert.equal(r2.updated, 1);
  const r3 = S.mergeFromSheet(s, { plan: [{ '기록ID': '' }] });
  assert.equal(r3.store.plans.length, 1, 'rows without a 기록ID are ignored');
  assert.equal(sid, r2.store.plans[0]['세미나ID']);
});

test('listYears sorts newest first', () => {
  let s = newSeminar(undefined, { year: 2026, startDate: '2026-03-01', endDate: '2026-03-02' }).store;
  s = newSeminar(s, { year: 2028, startDate: '2028-03-01', endDate: '2028-03-02' }).store;
  assert.deepEqual(S.listYears(s), [2028, 2026]);
});

test('updateSeminarPlan records only changed fields and leaves targets and staff alone', () => {
  let s = newSeminar().store;
  const sid = s.plans[0]['세미나ID'];
  const plan = S.normalizeStore(s).plans[0];
  s = S.syncTargets(s, plan, COS, ACTOR, NOW, rnd).store;
  s = S.addStaff(s, sid, 2027, { name: '직원1', staffId: 'S1' }, ACTOR, NOW, rnd).store;
  const before = S.toSheetRows(s, sid);
  const r = S.updateSeminarPlan(s, sid, { name: '2027 새 이름', dailyMax: 3 }, ACTOR, NOW, rnd);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.seminar['세미나명'], '2027 새 이름');
  assert.equal(r.seminar['개인별하루최대'], '3');
  const h = r.store.history.at(-1);
  assert.equal(h['작업'], '기획 수정');
  const b = JSON.parse(h['변경전']), a = JSON.parse(h['변경후']);
  assert.deepEqual(Object.keys(a).sort(), ['개인별하루최대', '세미나명']);
  assert.equal(b['세미나명'], '2027 찾아가는 세미나');
  const after = S.toSheetRows(r.store, sid);
  assert.deepEqual(after.targets, before.targets);
  assert.deepEqual(after.staff, before.staff);
});

test('updateSeminarPlan rejects an end date before the start date and changes nothing', () => {
  const s = newSeminar().store;
  const sid = s.plans[0]['세미나ID'];
  const r = S.updateSeminarPlan(s, sid, { startDate: '2027-04-10', endDate: '2027-04-01' }, ACTOR, NOW, rnd);
  assert.equal(r.ok, false);
  assert.equal(s.plans[0]['시작일'], '2027-03-02');
});

test('target field sets match the approved five status groups', () => {
  assert.deepEqual(Object.keys(S.TARGET_FIELDS).sort(), ['대상여부', '경영진참석', '일정상태', '질문서상태', '참석상태'].sort());
});

// ---------- 연도별 요약 (yearSummary) ----------
test('연도별 요약: 세미나 수, 제외 뺀 대상 수, 확정 수와 확정률', () => {
  const store = {
    plans: [{ '기록ID': 'S26', '세미나ID': 'S26', '연도': '2026' }],
    targets: [
      { '기록ID': 'T1', '세미나ID': 'S26', '연도': '2026', '대상여부': '진행 대상', '일정상태': '확정' },
      { '기록ID': 'T2', '세미나ID': 'S26', '연도': '2026', '대상여부': '진행 대상', '일정상태': '승인 대기' },
      { '기록ID': 'T3', '세미나ID': 'S26', '연도': '2026', '대상여부': '제외', '일정상태': '확정' }
    ]
  };
  const CoreY = require('./seminar-core.js');
  assert.deepEqual(CoreY.yearSummary(store, 2026), { year: 2026, seminars: 1, targets: 2, confirmed: 1, rate: 0.5 });
  assert.deepEqual(CoreY.yearSummary(store, 2027), { year: 2027, seminars: 0, targets: 0, confirmed: 0, rate: null });
});
