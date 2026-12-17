'use strict';
// seminar-archive.js 단위 테스트: 연도별 아카이브 요약, 기록 없음과 미수집의 구분, 보고서 텍스트의 개인정보 제외.
// 전부 합성 데이터(가상 업체 일/이, V-001..)만 쓴다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Ar = require('./seminar-archive.js');

const SECTION_KEYS = ['plan', 'mail', 'intake', 'roster', 'assignment', 'visit', 'appSupport', 'followUp', 'snapshot', 'performance', 'report'];

function snap(year, asOf, windowDays, pre, post) {
  return {
    id: 'EX' + year + '|' + asOf + '|' + windowDays, seminarId: 'S-' + year, year: year, asOf: asOf, windowDays: windowDays,
    groups: {
      attended: { status: 'complete', activeRate: { pre: pre, post: post }, l2Rate: { pre: 0.1, post: 0.2 }, l3Rate: { pre: 0, post: 0.1 } },
      notAttended: { status: 'complete', activeRate: { pre: 0.2, post: 0.25 }, l2Rate: { pre: 0.1, post: 0.1 }, l3Rate: { pre: 0, post: 0 } }
    }
  };
}

function fullInput() {
  return {
    year: 2027, today: '2027-06-01',
    seminars: [
      { '세미나ID': 'S-27-1', '연도': 2027, '세미나명': '가상 세미나 A' },
      { '세미나ID': 'S-27-2', '연도': 2027, '세미나명': '가상 세미나 B' },
      { '세미나ID': 'S-26-1', '연도': 2026, '세미나명': '가상 지난해 세미나' }
    ],
    targets: [
      { '기록ID': 'TGT-1', '업체고유번호': 'V-001', '업체명_스냅샷': '가상 업체 일', '대상여부': '진행 대상', '참석상태': '참석', '경영진참석': '실제 참석' },
      { '기록ID': 'TGT-2', '업체고유번호': 'V-002', '업체명_스냅샷': '가상 업체 이', '대상여부': '진행 대상', '참석상태': '미참석', '경영진참석': '확인 필요' },
      { '기록ID': 'TGT-3', '업체고유번호': 'V-003', '업체명_스냅샷': '가상 업체 삼', '대상여부': '대기', '참석상태': '미확정', '경영진참석': '확인 필요' }
    ],
    templates: [{ id: 'TPL-1', subject: '안내', body: '본문' }],
    mails: [{ mailId: 'MAIL-1', to: 'k***@a***.kr', toMasked: true, subjectSnapshot: '안내', bodySnapshot: '본문' }],
    intake: [
      { companyId: 'V-001', status: '정상', rawText: '[]' },
      { companyId: 'V-002', status: '중복 의심', rawText: '[]' }
    ],
    assignments: [{ 기록ID: 'AS-1' }],
    assignmentChanges: [{ 기록ID: 'HIS-1' }, { 기록ID: 'HIS-2' }],
    visits: [{ id: 'VIS-1', seminarId: 'S-27-1', companyId: 'V-001' }],
    appSupport: [
      { id: 'APP-1', companyId: 'V-001', installed: 'yes', loginOk: true, normalAccess: true },
      { id: 'APP-2', companyId: 'V-002', installed: 'no', loginOk: false, normalAccess: false }
    ],
    followUps: [
      { id: 'FU-1', status: '진행 전', dueDate: '2027-01-15' },
      { id: 'FU-2', status: '완료', dueDate: '2027-01-15' },
      { id: 'FU-3', status: '진행 중', dueDate: '2027-12-31' }
    ],
    snapshots: [
      snap(2027, '2027-06-30', 90, 0.3, 0.5),
      snap(2027, '2027-06-30', 30, 0.2, 0.4),
      snap(2026, '2026-12-01', 90, 0.2, 0.3)
    ]
  };
}

test('year is required', () => {
  assert.equal(Ar.buildYearArchive({}).ok, false);
  assert.equal(Ar.buildYearArchive({}).reason, 'year_required');
});

test('the archive lists eleven sections in order and says it is temporary', () => {
  const a = Ar.buildYearArchive(fullInput());
  assert.equal(a.ok, true);
  assert.deepEqual(a.sections.map((s) => s.key), SECTION_KEYS);
  assert.equal(a.mode, 'temporary');
  assert.equal(a.savedToSheet, false);
  assert.ok(a.notes.some((n) => n.indexOf('저장되지 않으며') >= 0));
});

test('only seminars of the requested year are counted', () => {
  const a = Ar.buildYearArchive(fullInput());
  const plan = a.sections.find((s) => s.key === 'plan');
  assert.equal(plan.count, 2);
  assert.equal(plan.state, '기록 있음');
  assert.deepEqual(a.seminarNames, ['가상 세미나 A', '가상 세미나 B']);
});

test('counts come from the records and roster status is not turned into activity', () => {
  const a = Ar.buildYearArchive(fullInput());
  const by = (k) => a.sections.find((s) => s.key === k);
  assert.equal(by('intake').count, 2);
  assert.match(by('intake').detail, /정상 1건/);
  assert.match(by('roster').detail, /참석 1 · 미참석 1 · 방문 예정 0 · 보류 0 · 미확정 1 · 경영진 실제 참석 1곳/);
  assert.equal(by('assignment').count, 3);
  assert.equal(by('visit').count, 1);
  assert.match(by('appSupport').detail, /정상 접속 확인 1곳 · 미완료 1곳/);
});

test('overdue follow-ups are computed from the reference day, not stored status', () => {
  const a = Ar.buildYearArchive(fullInput());
  const fu = a.sections.find((s) => s.key === 'followUp');
  assert.match(fu.detail, /전체 3건 · 진행 1 · 기한 초과 1 · 보류 0 · 완료 1/);
  assert.ok(a.warnings.some((w) => w.indexOf('기한이 지난 후속 조치가 1건') >= 0));
});

test('performance uses the default 90-day snapshot of this year and reports 미수집 when none exists', () => {
  const a = Ar.buildYearArchive(fullInput());
  const perf = a.sections.find((s) => s.key === 'performance');
  assert.equal(perf.state, '기록 있음');
  assert.equal(perf.count, 1);
  assert.equal(a.performance[0].year, 2027);
  assert.equal(a.performance[0].attended.activeRate.post, 0.5);

  const empty = Ar.buildYearArchive({ year: 2027, today: '2027-06-01', snapshots: [snap(2026, '2026-12-01', 90, 0.2, 0.3)] });
  const perf2 = empty.sections.find((s) => s.key === 'performance');
  assert.equal(perf2.state, '미수집');
  assert.equal(perf2.count, 0);
  assert.ok(empty.warnings.some((w) => w.indexOf('미수집') >= 0));
});

test('an empty year shows 기록 없음 everywhere except the not-collected performance line', () => {
  const a = Ar.buildYearArchive({ year: 2030, today: '2030-01-01' });
  const states = Object.fromEntries(a.sections.map((s) => [s.key, s.state]));
  assert.equal(states.plan, '기록 없음');
  assert.equal(states.intake, '기록 없음');
  assert.equal(states.performance, '미수집');
  assert.equal(states.report, '기록 없음');
});

test('the annual report text carries counts and aggregates only: no company names, ids or contacts', () => {
  const text = Ar.annualReportText(Ar.buildYearArchive(fullInput()));
  for (const bad of ['가상 업체', 'V-00', '@', '010-', 'k***@']) {
    assert.equal(text.indexOf(bad), -1, 'report must not contain: ' + bad);
  }
  assert.match(text, /2027년 찾아가는 세미나 연간 기록 \(임시 보기\)/);
  assert.match(text, /활성화 스냅샷/);
  assert.match(text, /공식 KPI 값이 아니며/);
});

test('report text is empty for a failed archive', () => {
  assert.equal(Ar.annualReportText({ ok: false }), '');
});

test('warnings flag unverified targets without marking them inactive', () => {
  const a = Ar.buildYearArchive(fullInput());
  assert.ok(a.warnings.some((w) => w.indexOf('확인 대기') >= 0 && w.indexOf('비활성으로 판정하지 않았습니다') >= 0));
});

test('the archive module has no clock, random, network, DOM or storage calls', () => {
  const src = fs.readFileSync(path.join(__dirname, 'seminar-archive.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const bad of ['Date.now', 'new Date', 'Math.random', 'fetch(', 'document.', 'localStorage']) {
    assert.equal(src.indexOf(bad), -1, 'forbidden: ' + bad);
  }
});

test('building the archive does not change its input', () => {
  const input = fullInput();
  const before = JSON.stringify(input);
  Ar.buildYearArchive(input);
  assert.equal(JSON.stringify(input), before);
});
