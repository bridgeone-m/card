'use strict';
// 작년 설문 가져오기 테스트. 모든 업체명·연락처·이름은 가짜 값이다(실제 자료를 넣지 않는다).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./seminar-survey.js');
const Core = require('./seminar-core.js');

const HEAD = ['타임스탬프', '시공사명', '연락처', '희망일자 1순위', '희망일자 2순위', '희망일자 3순위', '참여 예정 인원', '고객사 사옥 주소', '담당자 명', '확정여부', '배정', '시간', '초청세미나', '메모'];
function line(o) {
  return HEAD.map((h) => (o[h] === undefined ? '' : o[h])).join('\t');
}
const SAMPLE = [
  HEAD.join('\t'),
  line({ '타임스탬프': '2025. 12. 29 오후 5:19:12', '시공사명': '가나건설', '연락처': '010-0000-0000', '희망일자 1순위': '2026. 1. 19', '희망일자 2순위': '2026. 1. 20', '희망일자 3순위': '2026. 1. 21', '확정여부': '확정1', '배정': '조재연', '시간': '10:00', '메모': '메모는 저장하지 않음' }),
  line({ '시공사명': '다온건설', '희망일자 1순위': '2026. 2. 3', '희망일자 2순위': '2026. 2. 4', '희망일자 3순위': '2026. 2. 5', '참여 예정 인원': '5', '초청세미나': '24' }),
  line({ '시공사명': '라온건설', '희망일자 1순위': '2026. 3. 2', '희망일자 2순위': '2026.03.13', '희망일자 3순위': '2026. 3. 20', '확정여부': '확정2', '시간': '9:00', '초청세미나': '25' }),
  line({ '시공사명': '', '메모': '이 줄은 업체 칸이 비어 있어 건너뜀' }),
  line({ '시공사명': '마루건설', '희망일자 1순위': '2025.3.19', '확정여부': '확정1', '시간': '13:00' }),
  line({ '시공사명': '바다건설', '희망일자 1순위': '2026. 1. 22', '확정여부': '' }),
  '1/23 2자리 가능\t\t\t\t\t\t\t\t\t\t\t\t\t',
].join('\n');

test('붙여넣기 해석: 탭과 쉼표 모두 받고, 따옴표 안의 줄바꿈은 한 칸으로 본다', () => {
  const tab = S.parseTable('a\tb\n1\t2');
  assert.deepEqual(tab, [['a', 'b'], ['1', '2']]);
  const csv = S.parseTable('a,b\n"x\ny",z\n');
  assert.deepEqual(csv, [['a', 'b'], ['x\ny', 'z']]);
  const quoteInCell = S.parseTable('5" 자\t2');
  assert.deepEqual(quoteInCell, [['5" 자', '2']], '칸 중간의 따옴표는 묶음 표시가 아니다');
});

test('날짜: 여러 표기를 YYYY-MM-DD로 바꾸고, 없는 날짜는 버린다', () => {
  assert.equal(S.parseDate('2026. 1. 19'), '2026-01-19');
  assert.equal(S.parseDate('2026.03.13'), '2026-03-13');
  assert.equal(S.parseDate('2025.3.19'), '2025-03-19');
  assert.equal(S.parseDate('2026-02-24'), '2026-02-24');
  assert.equal(S.parseDate('2026. 2. 30'), '', '2월 30일은 없다');
  assert.equal(S.parseDate(''), '');
  assert.equal(S.parseDate('미정'), '');
});

test('시간·순위·초청 칸 해석', () => {
  assert.equal(S.parseTime('9:00'), '09:00');
  assert.equal(S.parseTime('13:00'), '13:00');
  assert.equal(S.parseTime('25:00'), '');
  assert.equal(S.parseTime(''), '');
  assert.equal(S.parseRank('확정1'), 1);
  assert.equal(S.parseRank('확정 3'), 3);
  assert.equal(S.parseRank(''), 0);
  assert.equal(S.parseRank('확정4'), 0);
  assert.equal(S.parseInvite('24'), '2026-02-24');
  assert.equal(S.parseInvite('25'), '2026-02-25');
  assert.equal(S.parseInvite('26'), '');
});

test('시트 내용: 확정 순위에 맞는 날짜를 고르고, 업체 없는 줄과 메모 줄은 건너뛴다', () => {
  const res = S.parseSurvey(SAMPLE);
  assert.equal(res.ok, true);
  assert.equal(res.rows.length, 5, '업체 칸이 있는 줄만 5개');
  const ga = res.rows[0];
  assert.equal(ga.company, '가나건설');
  assert.equal(ga.rank, 1);
  assert.equal(ga.date, '2026-01-19');
  assert.equal(ga.time, '10:00');
  assert.equal(ga.schedule, '미배정', '확정N은 희망일 순위이므로 확정이 아니다');
  assert.deepEqual(ga.flags, []);
  assert.equal(Object.prototype.hasOwnProperty.call(ga, 'phone'), false, '연락처는 결과에 없다');
  assert.equal(Object.prototype.hasOwnProperty.call(ga, 'memo'), false, '메모는 결과에 없다');
});

test('초청 칸만 있으면 미배정(희망일), 희망 날짜와 초청 날짜가 다르면 표시', () => {
  const res = S.parseSurvey(SAMPLE);
  const da = res.rows[1];
  assert.equal(da.company, '다온건설');
  assert.equal(da.rank, 0);
  assert.equal(da.invite, '2026-02-24');
  assert.equal(da.schedule, '미배정', '초청 24·25는 희망일이며 승인 대기나 확정이 아니다');
  const ra = res.rows[2];
  assert.equal(ra.rank, 2);
  assert.equal(ra.date, '2026-03-13', '확정2는 두 번째 희망일');
  assert.ok(ra.flags.some((f) => f.indexOf('초청 날짜와 확정 날짜가 다름') >= 0));
});

test('연도가 다른 날짜와 시간 없는 확정은 검증 필요, 확정 값이 비면 미배정', () => {
  const res = S.parseSurvey(SAMPLE);
  const ma = res.rows[3];
  assert.equal(ma.company, '마루건설');
  assert.equal(ma.schedule, '검증 필요');
  assert.ok(ma.flags.some((f) => f.indexOf('연도 확인 필요') >= 0));
  const ba = res.rows[4];
  assert.equal(ba.schedule, '미배정');
  assert.ok(res.rows.every((r) => r.schedule !== '확정'), '희망일 행은 어떤 것도 확정으로 만들지 않는다');
  assert.equal(ba.rank, 0);
});

test('머리글이 없으면 이유를 돌려준다', () => {
  const res = S.parseSurvey('아무거나\t적은\t글');
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'NO_HEADER');
});

test('필요한 열이 빠지면 어느 열인지 알려 준다', () => {
  const res = S.parseSurvey('시공사명\t희망일자 1순위\n가나건설\t2026. 1. 19');
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'MISSING_COLUMN');
  assert.ok(res.message.indexOf('희망일자 2순위') >= 0);
  assert.ok(res.message.indexOf('확정여부') >= 0);
});

test('세미나 기간: 확정된 날짜의 가장 이른 날과 늦은 날, 없으면 기본 범위', () => {
  const res = S.parseSurvey(SAMPLE);
  assert.deepEqual(S.seminarRange(res.rows), { start: '2026-01-19', end: '2026-03-13' });
  assert.deepEqual(S.seminarRange([]), { start: '2026-01-01', end: '2026-03-31' });
});

// ---------- 저장 (Core.addSurveyTargets) ----------
const NOW = new Date('2026-12-18T00:00:00Z');
const RND = () => 0.5;
const ACTOR = { label: '테스트 담당자' };

function freshSeminar() {
  const r = Core.createSeminar(Core.emptyStore(), { year: 2026, name: S.SEMINAR_NAME, startDate: '2026-01-19', endDate: '2026-03-13', dayStart: '09:00', dayEnd: '18:00', slotMinutes: 120, dailyMax: 2 }, ACTOR, NOW, RND);
  assert.equal(r.ok, true);
  return r;
}

test('선택한 협약사만 대상 업체로 넣고, 기존 업체는 건드리지 않는다', () => {
  const r = freshSeminar();
  const sem = r.seminar;
  // 기존 대상 업체 한 곳(다른 방식으로 추가된 것)
  const before = Core.syncTargets(r.store, sem, [{ id: 'CO-OLD', code: 'B-1', name: '기존업체', region: '서울' }], ACTOR, NOW, RND);
  const oldRow = JSON.stringify(before.store.targets.filter((t) => t['업체고유번호'] === 'CO-OLD'));
  const res = Core.addSurveyTargets(before.store, sem, [
    { id: 'CO-A', code: 'B-A', name: '가나건설', region: '경기', rank: 1, date: '2026-01-19', time: '10:00', schedule: '미배정', invite: '', sourceLine: 2 },
    { id: 'CO-B', code: 'B-B', name: '다온건설', region: '서울', rank: 0, date: '', time: '', schedule: '미배정', invite: '2026-02-24', sourceLine: 3 }
  ], ACTOR, NOW, RND);
  assert.deepEqual(res.added, ['CO-A', 'CO-B']);
  const rowA = res.store.targets.find((t) => t['업체고유번호'] === 'CO-A');
  assert.equal(rowA['질문서상태'], '회신 완료');
  assert.equal(rowA['일정상태'], '미배정');
  assert.equal(rowA['세미나ID'], sem['세미나ID']);
  const rowB = res.store.targets.find((t) => t['업체고유번호'] === 'CO-B');
  assert.equal(rowB['일정상태'], '미배정');
  assert.equal(JSON.stringify(res.store.targets.filter((t) => t['업체고유번호'] === 'CO-OLD')), oldRow, '기존 업체 행은 그대로');
  const hist = res.store.history.filter((h) => h['작업'] === '설문 가져오기');
  assert.equal(hist.length, 2);
  const after = JSON.parse(hist[0]['변경후']);
  assert.equal(after['날짜'], '2026-01-19');
  assert.equal(after['시간'], '10:00');
  assert.equal(after['확정순위'], 1);
  assert.equal(after['업체명'], undefined, '변경 이력에 업체명을 넣지 않는다');
});

test('이미 있는 업체는 건너뛰고 이력을 더 만들지 않는다', () => {
  const r = freshSeminar();
  const pick = { id: 'CO-A', code: 'B-A', name: '가나건설', region: '경기', rank: 1, date: '2026-01-19', time: '10:00', schedule: '미배정', invite: '', sourceLine: 2 };
  const first = Core.addSurveyTargets(r.store, r.seminar, [pick], ACTOR, NOW, RND);
  const second = Core.addSurveyTargets(first.store, r.seminar, [pick], ACTOR, NOW, RND);
  assert.deepEqual(second.added, []);
  assert.equal(second.skipped[0].reason, 'ALREADY');
  assert.equal(second.store.targets.length, 1);
  assert.equal(second.store.history.filter((h) => h['작업'] === '설문 가져오기').length, 1);
});

// ---------- 확정률 (세미나 전용 지표) ----------
test('확정률: 제외는 분모에서 빼고, 일정상태가 확정인 것만 분자', () => {
  const t = [
    { '대상여부': '진행 대상', '일정상태': '확정' },
    { '대상여부': '진행 대상', '일정상태': '확정' },
    { '대상여부': '진행 대상', '일정상태': '승인 대기' },
    { '대상여부': '제외', '일정상태': '확정' },
    { '대상여부': '대기', '일정상태': '미배정' }
  ];
  assert.deepEqual(S.confirmRate(t), { confirmed: 2, total: 4, rate: 0.5 });
});

test('확정률: 대상이 없으면 비율은 null (0%로 보이지 않게)', () => {
  assert.deepEqual(S.confirmRate([]), { confirmed: 0, total: 0, rate: null });
  assert.deepEqual(S.confirmRate(undefined), { confirmed: 0, total: 0, rate: null });
});
