'use strict';
// seminar-visit.js 단위 테스트: 방문·참석 기록, 파트너스 앱 지원, 후속 조치, 기한 초과 계산.
// 전부 합성 데이터(T1.., 가상 담당자 A..)만 쓴다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const V = require('./seminar-visit.js');

const SEM = 'SEM-2027';
const VISIT_OK = {
  id: 'VIS-1', seminarId: SEM, companyId: 'T1', visitDate: '2027-03-02', attendance: '참석',
  attendees: [{ name: '가상 담당자 A', rank: '팀장' }], executiveAttended: true
};

test('참석 requires at least one attendee with a name and a rank', () => {
  assert.equal(V.validateVisit(VISIT_OK), null);
  assert.match(V.validateVisit(Object.assign({}, VISIT_OK, { attendees: [] })), /참석자 이름과 직급/);
  assert.match(V.validateVisit(Object.assign({}, VISIT_OK, { attendees: [{ name: '가상 담당자 A', rank: '' }] })), /직급/);
  assert.match(V.validateVisit(Object.assign({}, VISIT_OK, { attendees: [{ name: '', rank: '팀장' }] })), /이름/);
});

test('미참석 requires an absence reason', () => {
  const absent = Object.assign({}, VISIT_OK, { attendance: '미참석', attendees: [] });
  assert.match(V.validateVisit(absent), /미참석 사유/);
  assert.equal(V.validateVisit(Object.assign({}, absent, { absentReason: '일정 충돌' })), null);
});

test('미확정 needs no attendees and no reason', () => {
  assert.equal(V.validateVisit({ seminarId: SEM, companyId: 'T1', visitDate: '2027-03-02', attendance: '미확정' }), null);
});

test('countsAsActivity is always false, even when the input says true', () => {
  const r = V.buildVisit(Object.assign({}, VISIT_OK, { countsAsActivity: true }), { label: '담당자' });
  assert.equal(r.countsAsActivity, false);
});

test('attendees are trimmed and capped at MAX_ATTENDEES', () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ name: ' 가상 ' + i + ' ', rank: '사원' }));
  const r = V.buildVisit(Object.assign({}, VISIT_OK, { attendees: many }));
  assert.equal(r.attendees.length, V.MAX_ATTENDEES);
  assert.equal(r.attendees[0].name, '가상 0');
});

test('executiveAttended must be true, false, or null', () => {
  assert.match(V.validateVisit(Object.assign({}, VISIT_OK, { executiveAttended: 'yes' })), /대표·주요/);
  const r = V.buildVisit(Object.assign({}, VISIT_OK, { executiveAttended: 'yes' }));
  assert.equal(r.executiveAttended, null);
});

test('visit date must be a real ISO date', () => {
  assert.match(V.validateVisit(Object.assign({}, VISIT_OK, { visitDate: '2027-02-30' })), /방문일/);
  assert.match(V.validateVisit(Object.assign({}, VISIT_OK, { visitDate: '03/02/2027' })), /방문일/);
});

test('one visit per seminar and company: a second record is reported, the same id is an update', () => {
  const rows = [V.buildVisit(VISIT_OK)];
  assert.equal(V.findDuplicateVisit(rows, Object.assign({}, VISIT_OK, { id: 'VIS-2' })).id, 'VIS-1');
  assert.equal(V.findDuplicateVisit(rows, VISIT_OK), null);
  assert.equal(V.findDuplicateVisit(rows, Object.assign({}, VISIT_OK, { id: 'VIS-2', companyId: 'T2' })), null);
});

test('app support: complete only when installed, logged in, and normal access are all confirmed', () => {
  const base = { id: 'APP-1', seminarId: SEM, companyId: 'T1', supportDate: '2027-03-02', installed: 'yes', loginOk: true, normalAccess: true };
  assert.equal(V.appStatus(V.buildAppSupport(base)), '정상 접속 확인');
  assert.equal(V.validateAppSupport(base), null);
  const notLogged = Object.assign({}, base, { loginOk: false, incompleteReason: '비밀번호 재설정 필요' });
  assert.equal(V.appStatus(V.buildAppSupport(notLogged)), '미완료');
  assert.equal(V.validateAppSupport(notLogged), null);
});

test('app support: an incomplete status without a reason is rejected', () => {
  const r = { id: 'APP-2', seminarId: SEM, companyId: 'T1', supportDate: '2027-03-02', installed: 'no', loginOk: null, normalAccess: null };
  assert.match(V.validateAppSupport(r), /미완료 사유/);
});

test('app support: unknown values stay 확인 안 함 and are never shown as complete', () => {
  const r = V.buildAppSupport({ id: 'APP-3', seminarId: SEM, companyId: 'T1', supportDate: '2027-03-02', installed: 'unknown', loginOk: null, normalAccess: null });
  assert.equal(V.appStatus(r), '확인 안 함');
  const r2 = V.buildAppSupport({ id: 'APP-4', seminarId: SEM, companyId: 'T1', supportDate: '2027-03-02', installed: 'yes', loginOk: true, normalAccess: null });
  assert.equal(V.appStatus(r2), '확인 안 함');
});

test('app support: installed must be yes, no, or unknown', () => {
  assert.match(V.validateAppSupport({ seminarId: SEM, companyId: 'T1', supportDate: '2027-03-02', installed: 'maybe' }), /설치 여부/);
});

test('follow-up needs a request, an owner, a due date, and a valid status', () => {
  const ok = { id: 'FU-1', seminarId: SEM, companyId: 'T1', request: '자료 재발송', owner: '가상 담당자 A', dueDate: '2027-03-10', status: '진행 전' };
  assert.equal(V.validateFollowUp(ok), null);
  assert.match(V.validateFollowUp(Object.assign({}, ok, { request: '' })), /요청사항/);
  assert.match(V.validateFollowUp(Object.assign({}, ok, { owner: '' })), /담당자/);
  assert.match(V.validateFollowUp(Object.assign({}, ok, { dueDate: '' })), /기한/);
  assert.match(V.validateFollowUp(Object.assign({}, ok, { status: '끝' })), /진행 상태/);
});

test('follow-up: 완료 without a result is rejected', () => {
  const done = { id: 'FU-2', seminarId: SEM, companyId: 'T1', request: 'x', owner: 'y', dueDate: '2027-03-10', status: '완료', result: '' };
  assert.match(V.validateFollowUp(done), /완료 결과/);
  assert.equal(V.validateFollowUp(Object.assign({}, done, { result: '재발송 완료' })), null);
});

test('overdue is computed from the due date and the given today, not stored', () => {
  const open = V.buildFollowUp({ id: 'FU-3', seminarId: SEM, companyId: 'T1', request: 'x', owner: 'y', dueDate: '2027-03-10', status: '진행 중' });
  assert.equal(V.followUpState(open, '2027-03-10'), '진행');
  assert.equal(V.followUpState(open, '2027-03-11'), '기한 초과');
});

test('a completed follow-up is never overdue, and 보류 is not counted as overdue', () => {
  const done = V.buildFollowUp({ id: 'FU-4', seminarId: SEM, companyId: 'T1', request: 'x', owner: 'y', dueDate: '2027-03-01', status: '완료', result: 'ok' });
  assert.equal(V.followUpState(done, '2027-12-31'), '완료');
  const hold = V.buildFollowUp({ id: 'FU-5', seminarId: SEM, companyId: 'T1', request: 'x', owner: 'y', dueDate: '2027-03-01', status: '보류' });
  assert.equal(V.followUpState(hold, '2027-12-31'), '보류');
});

test('summary counts add up to the total', () => {
  const rows = [
    V.buildFollowUp({ id: 'a', seminarId: SEM, companyId: 'T1', request: 'x', owner: 'y', dueDate: '2027-03-01', status: '진행 중' }),
    V.buildFollowUp({ id: 'b', seminarId: SEM, companyId: 'T1', request: 'x', owner: 'y', dueDate: '2027-04-01', status: '진행 전' }),
    V.buildFollowUp({ id: 'c', seminarId: SEM, companyId: 'T2', request: 'x', owner: 'y', dueDate: '2027-03-01', status: '완료', result: 'ok' }),
    V.buildFollowUp({ id: 'd', seminarId: SEM, companyId: 'T2', request: 'x', owner: 'y', dueDate: '2027-03-01', status: '보류' })
  ];
  const s = V.summarizeFollowUps(rows, '2027-03-15');
  assert.deepEqual(s, { total: 4, open: 1, overdue: 1, hold: 1, done: 1 });
  assert.equal(s.open + s.overdue + s.hold + s.done, s.total);
});

test('the module has no clock, network, DOM, or random calls', () => {
  const src = fs.readFileSync(path.join(__dirname, 'seminar-visit.js'), 'utf8');
  assert.equal(/Date\.now\(|new Date\(\)|Math\.random|\bfetch\(|XMLHttpRequest|document\./.test(src), false);
});
