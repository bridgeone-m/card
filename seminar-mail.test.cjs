'use strict';
// seminar-mail.js 단위 테스트: 템플릿 치환·이스케이프, 발송 기록 보존, 어댑터 게이트, 재발송, 미회신 필터, 확정·변경 안내.
// 실제 네트워크·저장소·발송을 쓰지 않는다. 모든 주소와 업체는 가상 값(example.invalid)이다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('./seminar-mail.js');

const NOW = '2027-03-01T00:00:00.000Z';
const DAY = 24 * 60 * 60 * 1000;
const ACTOR = { label: '테스트 담당자 A' };
const TO = 'test-company-001@example.invalid';
const SEM = { seminarId: 'SEM-2027-TEST', seminarName: '2027 찾아가는 세미나(테스트)', startDate: '2027-03-02', endDate: '2027-03-31' };
const VALUES = {
  업체명: '테스트 업체 001', 세미나명: SEM.seminarName, 질문서링크: 'https://example.invalid/q/001',
  방문일: '2027-03-10', 시작시간: '10:00', 담당자명: '테스트 담당자 A', 안내문: '테스트 안내문'
};

let idSeq = 0;
const newId = () => 'MAIL-T' + (++idSeq);
const daysAgo = (n) => new Date(Date.parse(NOW) - n * DAY).toISOString();

function questionnaireTemplate() {
  return M.makeTemplate({
    year: 2027, kind: 'questionnaire',
    subject: '[테스트] {{세미나명}} 질문서 안내',
    body: '<p>{{업체명}} 담당자님</p><p><a href="{{질문서링크}}">질문서</a></p>'
  }).template;
}
function changeTemplate() {
  return M.makeTemplate({
    year: 2027, kind: 'change',
    subject: '[변경] {{세미나명}}',
    body: '<p>사유: {{변경사유}}</p><p>{{방문일}} {{시작시간}}</p><p>{{안내문}}</p>'
  }).template;
}
function prepareQ(store, over) {
  return M.prepareMail(store || M.emptyMailStore(), Object.assign({
    year: 2027, seminarId: SEM.seminarId, targetId: 'TGT-001', template: questionnaireTemplate(), to: TO, values: VALUES
  }, over || {}), { actor: ACTOR, now: NOW, newId });
}
const liveOptions = { enableLiveSend: true, confirmation: M.LIVE_CONFIRMATION };
function liveOk(calls) {
  return M.createLiveEmailJsAdapter({
    transport: (payload) => { calls.push(payload); return { ok: true, providerId: 'TEST-PROVIDER-001' }; }
  });
}

// 네트워크 호출이 일어나면 기록만 하고 던진다. 테스트가 끝나면 원래 값으로 되돌린다.
function trapNetwork(fn) {
  const calls = [];
  const hadFetch = 'fetch' in globalThis;
  const oldFetch = globalThis.fetch;
  const hadXhr = 'XMLHttpRequest' in globalThis;
  const oldXhr = globalThis.XMLHttpRequest;
  globalThis.fetch = function () { calls.push('fetch'); throw new Error('network blocked in test'); };
  globalThis.XMLHttpRequest = function () { calls.push('XMLHttpRequest'); throw new Error('network blocked in test'); };
  try {
    return fn(calls);
  } finally {
    if (hadFetch) globalThis.fetch = oldFetch; else delete globalThis.fetch;
    if (hadXhr) globalThis.XMLHttpRequest = oldXhr; else delete globalThis.XMLHttpRequest;
  }
}

// ---------- 템플릿 ----------
test('makeTemplate validates year, kind, subject and supported variables only', () => {
  const ok = M.makeTemplate({ year: 2027, kind: 'confirm', subject: '{{업체명}} 확정', body: '{{방문일}} {{시작시간}}' });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.template.variables, ['업체명', '방문일', '시작시간']);
  assert.equal(ok.template.templateId, 'TPL-2027-confirm');

  const badKind = M.makeTemplate({ year: 2027, kind: 'coupon', subject: 's', body: 'b' });
  assert.equal(badKind.ok, false);
  assert.match(badKind.errors[0], /메일 종류/);

  const badVar = M.makeTemplate({ year: 2027, kind: 'reminder', subject: 's', body: '{{금액}}' });
  assert.equal(badVar.ok, false);
  assert.match(badVar.errors[0], /지원하지 않는 변수/);

  const badYear = M.makeTemplate({ year: 1999, kind: 'reminder', subject: 's', body: 'b' });
  assert.equal(badYear.ok, false);
});

test('render keeps substituted values as exact plain text: no HTML escaping in the stored subject or body', () => {
  const tpl = M.makeTemplate({ year: 2027, kind: 'questionnaire', subject: '[안내] {{업체명}}', body: '<b>{{업체명}}</b> & {{안내문}}' }).template;
  const r = M.render(tpl, { 업체명: '<script>x</script> & "q"', 안내문: "it's" });
  assert.equal(r.ok, true);
  assert.equal(r.subject, '[안내] <script>x</script> & "q"');
  assert.equal(r.body, '<b><script>x</script> & "q"</b> & it\'s');
});

test('render returns the missing variable names instead of a blank value', () => {
  const tpl = M.makeTemplate({ year: 2027, kind: 'questionnaire', subject: '{{업체명}}', body: '{{업체명}} {{안내문}}' }).template;
  const r = M.render(tpl, { 업체명: '   ', 안내문: '' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['업체명', '안내문']);
  assert.equal(r.subject, null);
  assert.equal(r.body, null);
  assert.match(r.error, /업체명/);
  assert.equal(M.render({ subject: '{{금액}}', body: 'x' }, {}).ok, false);
  assert.deepEqual(M.render({ subject: '{{금액}}', body: 'x' }, {}).unknown, ['금액']);
});

test('preview uses the same function as storage, so the preview equals the stored snapshot', () => {
  const tpl = questionnaireTemplate();
  const pv = M.preview(tpl, VALUES);
  assert.deepEqual(pv, M.render(tpl, VALUES));
  const p = prepareQ();
  assert.equal(p.ok, true);
  assert.equal(p.record.subjectSnapshot, pv.subject);
  assert.equal(p.record.bodySnapshot, pv.body);
  assert.equal(p.record.status, '미발송');
});

// ---------- 발송 기록 생성 ----------
test('prepareMail stores the exact rendered original and never mutates the input store', () => {
  const before = JSON.stringify(M.emptyMailStore());
  const input = M.emptyMailStore();
  const p = prepareQ(input);
  assert.equal(JSON.stringify(input), before, 'input store must not be mutated');
  assert.equal(p.store.mails.length, 1);
  assert.equal(p.store.mails[0].bodySnapshot, p.record.bodySnapshot);
  assert.equal('m1MailLog' in p.store, false, 'seminar mail history is a separate store');
  assert.equal(p.record.to, TO);
  assert.equal(p.record.actor, '테스트 담당자 A');
  assert.equal(p.record.attempt, 1);
  assert.equal(p.record.retryOf, null);
});

test('prepareMail rejects a bad address, a year mismatch and a missing target', () => {
  assert.equal(prepareQ(null, { to: 'not-an-email' }).ok, false);
  assert.equal(prepareQ(null, { year: 2028 }).ok, false);
  const noTarget = prepareQ(null, { targetId: '' });
  assert.equal(noTarget.ok, false);
  assert.equal(noTarget.record, null);
});

test('change mail requires a non-empty reason and keeps the previous confirmed slot on the new record', () => {
  const tpl = changeTemplate();
  const prev = { date: '2027-03-10', startTime: '10:00' };
  const noReason = M.prepareMail(null, {
    year: 2027, seminarId: SEM.seminarId, targetId: 'TGT-001', template: tpl, to: TO,
    previousSlot: prev, changeReason: '   ', values: VALUES
  }, {});
  assert.equal(noReason.ok, false);

  const noPrev = M.prepareMail(null, {
    year: 2027, seminarId: SEM.seminarId, targetId: 'TGT-001', template: tpl, to: TO,
    changeReason: '장소 공사', values: VALUES
  }, {});
  assert.equal(noPrev.ok, false);

  const ok = M.prepareMail(M.emptyMailStore(), {
    year: 2027, seminarId: SEM.seminarId, targetId: 'TGT-001', template: tpl, to: TO,
    previousSlot: prev, changeReason: '장소 공사', values: VALUES
  }, { newId, now: NOW });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.record.previousSlot, prev);
  assert.equal(ok.record.changeReason, '장소 공사');
  assert.match(ok.record.bodySnapshot, /장소 공사/);
});

test('markReady moves only an unsent record to 발송 준비', () => {
  const p = prepareQ();
  const ready = M.markReady(p.store, p.record.mailId);
  assert.equal(ready.ok, true);
  assert.equal(ready.record.status, '발송 준비');
  const again = M.markReady(ready.store, p.record.mailId);
  assert.equal(again.ok, false);
});

// ---------- 발송 어댑터 ----------
test('default send is the dry run: status 테스트 발송 and no network call at all', () => {
  const p = prepareQ();
  const { calls, r } = trapNetwork((calls) => ({ calls, r: M.sendMail(p.store, p.record.mailId, { now: NOW, actor: ACTOR }) }));
  assert.deepEqual(calls, []);
  assert.equal(r.ok, true);
  assert.equal(r.status, '테스트 발송');
  assert.equal(r.record.status, '테스트 발송');
  assert.equal(r.record.sentAt, null);
  assert.equal(r.record.providerId, null);
});

test('DryRunAdapter.send itself performs no network I/O', () => {
  const { calls, res } = trapNetwork((calls) => ({ calls, res: M.DryRunAdapter.send({ mailId: 'X' }, {}) }));
  assert.deepEqual(calls, []);
  assert.equal(res.ok, true);
  assert.equal(res.status, '테스트 발송');
});

test('live adapter refuses without enableLiveSend and never calls the transport', () => {
  const p = prepareQ();
  const calls = [];
  const r = M.sendMail(p.store, p.record.mailId, {
    adapter: liveOk(calls), sendOptions: { confirmation: M.LIVE_CONFIRMATION }, now: NOW
  });
  assert.equal(calls.length, 0);
  assert.equal(r.ok, false);
  assert.equal(r.refused, true);
  assert.equal(r.record.status, '미발송', 'refused send must not change the record');
  assert.equal(r.store, p.store);
});

test('live adapter refuses with a wrong, missing or non-boolean gate and never calls the transport', () => {
  const p = prepareQ();
  const calls = [];
  const adapter = liveOk(calls);
  const attempts = [
    { enableLiveSend: true, confirmation: 'yes' },
    { enableLiveSend: true },
    { enableLiveSend: 'true', confirmation: M.LIVE_CONFIRMATION },
    { confirmation: M.LIVE_CONFIRMATION }
  ];
  attempts.forEach((sendOptions) => {
    const r = M.sendMail(p.store, p.record.mailId, { adapter, sendOptions });
    assert.equal(r.refused, true, JSON.stringify(sendOptions));
  });
  assert.equal(calls.length, 0);
});

test('live adapter without an injected transport refuses even with both gates open', () => {
  const p = prepareQ();
  const adapter = M.createLiveEmailJsAdapter({});
  const r = M.sendMail(p.store, p.record.mailId, { adapter, sendOptions: liveOptions });
  assert.equal(r.refused, true);
  assert.equal(r.record.status, '미발송');
});

test('with both gates and an injected transport the adapter sends only the snapshot fields', () => {
  const p = prepareQ();
  const calls = [];
  const r = M.sendMail(p.store, p.record.mailId, { adapter: liveOk(calls), sendOptions: liveOptions, now: NOW, actor: ACTOR });
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.keys(calls[0]).sort(), ['body', 'html', 'mailId', 'subject', 'to']);
  assert.equal(calls[0].html, M.htmlFromPlain(p.record.bodySnapshot));
  assert.equal(r.ok, true);
  assert.equal(r.status, '발송 성공');
  assert.equal(r.record.providerId, 'TEST-PROVIDER-001');
  assert.equal(r.record.sentAt, NOW);
  assert.equal(r.record.bodySnapshot, p.record.bodySnapshot);
});

test('a transport exception becomes 발송 실패 flagged as delivery unknown and cannot be retried', () => {
  const p = prepareQ();
  const adapter = M.createLiveEmailJsAdapter({ transport: () => { throw new Error('boom'); } });
  const r = M.sendMail(p.store, p.record.mailId, { adapter, sendOptions: liveOptions, now: NOW });
  assert.equal(r.status, '발송 실패');
  assert.match(r.record.failReason, /boom/);
  assert.match(r.record.failReason, /발송 여부 확인 필요/);
  assert.equal(r.record.bodySnapshot, p.record.bodySnapshot);
  const retry = M.retryMail(r.store, p.record.mailId, { now: NOW, newId });
  assert.equal(retry.ok, false, 'a send that may have gone out must not be retried');
});

test('a transport that returns a Promise is treated as delivery unknown, not as a plain failure', () => {
  const p = prepareQ();
  const adapter = M.createLiveEmailJsAdapter({ transport: async () => ({ ok: true }) });
  const r = M.sendMail(p.store, p.record.mailId, { adapter, sendOptions: liveOptions, now: NOW });
  assert.equal(r.status, '발송 실패');
  assert.match(r.record.failReason, /발송 여부 확인 필요/);
  assert.equal(M.retryMail(r.store, p.record.mailId, { now: NOW, newId }).ok, false);
});

// ---------- 불변성 · 재발송 ----------
test('a sent record is never edited: a second send and a retry are both refused', () => {
  const p = prepareQ();
  const sent = M.sendMail(p.store, p.record.mailId, { adapter: liveOk([]), sendOptions: liveOptions, now: NOW });
  const frozen = JSON.stringify(sent.store);

  const again = M.sendMail(sent.store, p.record.mailId, { now: NOW });
  assert.equal(again.ok, false);
  assert.equal(JSON.stringify(again.store), frozen);

  const retry = M.retryMail(sent.store, p.record.mailId, { now: NOW, newId });
  assert.equal(retry.ok, false);
  assert.equal(JSON.stringify(retry.store), frozen);
});

test('a failed record is kept as is and a retry creates a linked new record', () => {
  const p = prepareQ();
  const failing = M.createLiveEmailJsAdapter({ transport: () => ({ ok: false, error: '테스트 실패' }) });
  const failed = M.sendMail(p.store, p.record.mailId, { adapter: failing, sendOptions: liveOptions, now: NOW });
  assert.equal(failed.status, '발송 실패');
  const oldBefore = JSON.stringify(failed.store.mails[0]);

  const retry = M.retryMail(failed.store, p.record.mailId, { now: NOW, actor: ACTOR, newId });
  assert.equal(retry.ok, true);
  assert.equal(retry.record.retryOf, p.record.mailId);
  assert.equal(retry.record.attempt, 2);
  assert.equal(retry.record.status, '미발송');
  assert.equal(retry.record.bodySnapshot, failed.record.bodySnapshot);
  assert.equal(retry.record.subjectSnapshot, failed.record.subjectSnapshot);
  assert.equal(JSON.stringify(retry.store.mails.find((m) => m.mailId === p.record.mailId)), oldBefore);

  const second = M.retryMail(retry.store, p.record.mailId, { now: NOW, newId });
  assert.equal(second.ok, false, 'a second retry while one is pending must be refused');

  const childSent = M.sendMail(retry.store, retry.record.mailId, { adapter: liveOk([]), sendOptions: liveOptions, now: NOW });
  assert.equal(childSent.status, '발송 성공');
  const third = M.retryMail(childSent.store, p.record.mailId, { now: NOW, newId });
  assert.equal(third.ok, false, 'no retry after the retry succeeded');
});

test('listFailed returns only failed records of the year and marks the ones already retried', () => {
  const failing = M.createLiveEmailJsAdapter({ transport: () => ({ ok: false, error: '실패' }) });
  let store = M.emptyMailStore();
  const a = prepareQ(store);
  store = M.sendMail(a.store, a.record.mailId, { adapter: failing, sendOptions: liveOptions, now: NOW }).store;
  const b = prepareQ(store, { targetId: 'TGT-002' });
  store = M.sendMail(b.store, b.record.mailId, { adapter: failing, sendOptions: liveOptions, now: NOW }).store;
  const retry = M.retryMail(store, a.record.mailId, { now: NOW, newId });
  store = retry.store;
  const other = prepareQ(store, { year: 2028, template: M.makeTemplate({ year: 2028, kind: 'questionnaire', subject: 's', body: 'b' }).template, targetId: 'TGT-003' });
  store = M.sendMail(other.store, other.record.mailId, { adapter: failing, sendOptions: liveOptions, now: NOW }).store;

  const list = M.listFailed(store, 2027);
  assert.equal(list.length, 2);
  const aRow = list.find((m) => m.mailId === a.record.mailId);
  assert.equal(aRow.retriedBy, retry.record.mailId);
  const bRow = list.find((m) => m.mailId === b.record.mailId);
  assert.equal(bRow.retriedBy, null);
});

// ---------- 미회신 필터 ----------
function sentMail(targetId, kind, status, daysBefore) {
  return { mailId: 'M-' + targetId + '-' + kind + '-' + daysBefore, year: 2027, targetId, kind, status, createdAt: daysAgo(daysBefore), sentAt: status === '발송 성공' ? daysAgo(daysBefore) : null };
}

test('unresponded excludes never-sent and replied targets and uses a strict day boundary', () => {
  const targets = [
    { targetId: 'T1', companyId: 'TEST-CO-001' },
    { targetId: 'T2', companyId: 'TEST-CO-002', questionnaireStatus: '회신 완료' },
    { targetId: 'T3', companyId: 'TEST-CO-003' },
    { targetId: 'T4', companyId: 'TEST-CO-004' },
    { targetId: 'T5', companyId: 'TEST-CO-005' }
  ];
  const mails = [
    sentMail('T1', 'questionnaire', '발송 성공', 60),
    sentMail('T2', 'questionnaire', '발송 성공', 60),
    sentMail('T4', 'questionnaire', '발송 성공', 30),
    sentMail('T5', 'questionnaire', '발송 성공', 31)
  ];
  const out = M.unresponded(targets, mails, 2027, NOW, 30);
  assert.deepEqual(out.map((x) => x.targetId), ['T1', 'T5']);
  assert.equal(out[0].elapsedDays, 60);
  assert.equal(out[0].companyId, 'TEST-CO-001');
});

test('unresponded counts only successful questionnaire sends, uses the latest one, and honours responses', () => {
  const targets = [
    { targetId: 'T6', companyId: 'TEST-CO-006' },
    { targetId: 'T7', companyId: 'TEST-CO-007' },
    { targetId: 'T8', companyId: 'TEST-CO-008' }
  ];
  const mails = [
    sentMail('T6', 'questionnaire', '발송 성공', 90),
    sentMail('T6', 'questionnaire', '발송 성공', 10), // latest send is recent
    sentMail('T7', 'confirm', '발송 성공', 90), // not a questionnaire
    sentMail('T7', 'questionnaire', '테스트 발송', 90), // dry run is not a send
    sentMail('T8', 'questionnaire', '발송 성공', 90)
  ];
  assert.deepEqual(M.unresponded(targets, mails, 2027, NOW, 30).map((x) => x.targetId), ['T8']);
  const withReply = M.unresponded(targets, mails, 2027, NOW, 30, [{ year: 2027, companyId: 'TEST-CO-008', responseId: 'R-1' }]);
  assert.deepEqual(withReply, []);
});

test('unresponded rejects an invalid day count instead of returning an empty list', () => {
  assert.throws(() => M.unresponded([], [], 2027, NOW, -1), RangeError);
  assert.throws(() => M.unresponded([], [], 2027, NOW, 'abc'), RangeError);
});

// ---------- 확정·변경 안내 입력 ----------
const NOTICE_BASE = {
  year: 2027, seminarId: SEM.seminarId, seminarName: SEM.seminarName, startDate: SEM.startDate, endDate: SEM.endDate,
  targetId: 'TGT-001', companyName: '테스트 업체 001', to: TO, staffName: '테스트 담당자 A'
};

test('confirmNotice builds a render-ready input and refuses a blank 안내문', () => {
  const confirmT = M.makeTemplate({
    year: 2027, kind: 'confirm', subject: '[확정] {{세미나명}} {{방문일}}',
    body: '{{업체명}} {{담당자명}} {{방문일}} {{시작시간}} {{안내문}}'
  }).template;
  const ctx = Object.assign({}, NOTICE_BASE, { template: confirmT, slot: { date: '2027-03-10', startTime: '10:00' } });

  const ok = M.confirmNotice(Object.assign({ guide: '주차 안내 테스트' }, ctx));
  assert.equal(ok.ok, true);
  assert.equal(ok.input.kind, 'confirm');
  assert.equal(ok.input.values.방문일, '2027-03-10');
  assert.equal(ok.preview.ok, true);
  const stored = M.prepareMail(M.emptyMailStore(), ok.input, { newId, now: NOW });
  assert.equal(stored.ok, true);
  assert.equal(stored.record.bodySnapshot, ok.preview.body);

  const blankGuide = M.confirmNotice(Object.assign({ guide: '' }, ctx));
  assert.equal(blankGuide.ok, false);
  assert.match(blankGuide.errors[0], /안내문/);

  const outside = M.confirmNotice(Object.assign({ guide: 'x' }, ctx, { slot: { date: '2027-04-01', startTime: '10:00' } }));
  assert.equal(outside.ok, false);
});

test('changeNotice requires a reason and a different slot, and keeps the previous confirmed slot', () => {
  const changeT = changeTemplate();
  const base = Object.assign({}, NOTICE_BASE, {
    template: changeT, previousSlot: { date: '2027-03-10', startTime: '10:00' }, newSlot: { date: '2027-03-12', startTime: '14:00' }
  });
  assert.equal(M.changeNotice(Object.assign({}, base, { reason: '' })).ok, false);
  assert.equal(M.changeNotice(Object.assign({}, base, { reason: '건물 공사', newSlot: base.previousSlot })).ok, false);

  const ok = M.changeNotice(Object.assign({ reason: '건물 공사로 시간 변경', guide: '양해 부탁드립니다' }, base));
  assert.equal(ok.ok, true);
  assert.equal(ok.input.changeReason, '건물 공사로 시간 변경');
  assert.deepEqual(ok.input.previousSlot, { date: '2027-03-10', startTime: '10:00' });
  assert.match(ok.input.values.안내문, /기존 확정 일정: 2027-03-10 10:00/);

  const stored = M.prepareMail(M.emptyMailStore(), ok.input, { newId, now: NOW });
  assert.equal(stored.ok, true);
  assert.deepEqual(stored.record.previousSlot, { date: '2027-03-10', startTime: '10:00' });
  assert.equal(stored.record.changeReason, '건물 공사로 시간 변경');
});

// ---------- 템플릿 저장 · 집계 · 원천 점검 ----------
test('saveTemplate rejects a duplicate template id and listTemplates filters by year', () => {
  const t1 = M.saveTemplate(M.emptyMailStore(), { templateId: 'T-A', year: 2027, kind: 'questionnaire', subject: 's', body: 'b' });
  assert.equal(t1.ok, true);
  const dup = M.saveTemplate(t1.store, { templateId: 'T-A', year: 2027, kind: 'confirm', subject: 's', body: 'b' });
  assert.equal(dup.ok, false);
  const t2 = M.saveTemplate(t1.store, { templateId: 'T-B', year: 2028, kind: 'questionnaire', subject: 's', body: 'b' });
  assert.equal(t2.ok, true);
  assert.equal(M.listTemplates(t2.store, 2027).length, 1);
  assert.equal(M.listTemplates(t2.store, 2028, 'questionnaire').length, 1);
});

test('summary counts statuses for one year only', () => {
  const failing = M.createLiveEmailJsAdapter({ transport: () => ({ ok: false, error: '실패' }) });
  let store = M.emptyMailStore();
  const a = prepareQ(store);
  store = M.sendMail(a.store, a.record.mailId, { adapter: failing, sendOptions: liveOptions, now: NOW }).store;
  const b = prepareQ(store, { targetId: 'TGT-002' });
  store = b.store;
  const c = prepareQ(store, { targetId: 'TGT-003', year: 2028, template: M.makeTemplate({ year: 2028, kind: 'questionnaire', subject: 's', body: 'b' }).template });
  store = c.store;
  const s27 = M.summary(store, 2027);
  assert.equal(s27.total, 2);
  assert.equal(s27.byStatus['발송 실패'], 1);
  assert.equal(s27.byStatus['미발송'], 1);
  assert.equal(M.summary(store, 2028).total, 1);
});

test('module source never references the existing mail log and touches no storage, DOM or network globals', () => {
  const src = fs.readFileSync(path.join(__dirname, 'seminar-mail.js'), 'utf8');
  assert.equal(/m1MailLog/.test(src), false);
  assert.equal(/localStorage|sessionStorage|indexedDB|document\.|firebase|XMLHttpRequest|fetch\(/.test(src), false);
});

// ---------- 이스케이프 검증: 평문 원문은 그대로, HTML은 한 번만 이스케이프 ----------
// 테스트용 역변환: 발송 HTML 을 다시 평문으로 되돌린다. 원문과 같아야 변형이 없다는 뜻이다.
function htmlToPlainForTest(html) {
  return html.replace(/<br>\n/g, '\n')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

test('the HTML body decodes back to the exact plain snapshot, so no value is altered or double-escaped', () => {
  const tricky = 'A&B <b>굵게</b> "큰따옴표" 그리고 &amp; 이미 있는 엔티티\n둘째 줄 <script>alert(1)</script>';
  const tpl = M.makeTemplate({ year: 2027, kind: 'questionnaire', subject: '[안내] {{업체명}}', body: '{{업체명}}\n안녕하세요' }).template;
  const r = M.render(tpl, { 업체명: tricky });
  assert.equal(r.ok, true);
  assert.equal(r.body, tricky + '\n안녕하세요');
  const html = M.htmlFromPlain(r.body);
  assert.equal(htmlToPlainForTest(html), r.body, 'round trip must return the exact text');
  assert.ok(!/<script/i.test(html), 'a value must never open a real tag');
  assert.ok(!/<b>/.test(html), 'value tags are shown as text');
  assert.ok(html.includes('&lt;b&gt;굵게&lt;/b&gt;'));
  assert.ok(html.includes('A&amp;B'));
});

test('a template body typed with tags is shown as literal text, not interpreted', () => {
  const html = M.htmlFromPlain('<a href="x">링크</a>');
  assert.equal(html, '&lt;a href=&quot;x&quot;&gt;링크&lt;/a&gt;');
});

test('the prepared record keeps the raw template and the exact substituted text, and retry copies both', () => {
  const p = prepareQ();
  const rec = p.record;
  assert.ok(rec.templateBodySnapshot.includes('{{업체명}}'), 'raw template keeps placeholders');
  assert.equal(typeof rec.templateSubjectSnapshot, 'string');
  assert.equal(rec.bodySnapshot.includes('{{'), false, 'substituted text has no placeholders left');
  const failed = M.sendMail(p.store, rec.mailId, { adapter: { send: () => ({ ok: false, error: '실패 테스트' }) }, sendOptions: liveOptions, now: NOW }).store;
  const retry = M.retryMail(failed, rec.mailId, { now: NOW, newId: newId }).record;
  assert.equal(retry.bodySnapshot, rec.bodySnapshot);
  assert.equal(retry.subjectSnapshot, rec.subjectSnapshot);
  assert.equal(retry.templateBodySnapshot, rec.templateBodySnapshot);
  assert.equal(retry.templateSubjectSnapshot, rec.templateSubjectSnapshot);
});
