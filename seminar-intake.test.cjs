'use strict';
// seminar-intake.js 단위 테스트: CSV 파싱, 헤더 별칭, 날짜·회신일시, 업체고유번호 연결, 희망일 검사,
// 회신 순서, 중복 보존, 배치 거부, 행 단위 격리, 원문 보존, 직접 입력.
// 실제 저장소·네트워크를 쓰지 않는다. 업체와 응답은 모두 가상 값(TEST-CO-…)이다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const I = require('./seminar-intake.js');

const NOW = '2027-03-01T00:00:00.000Z';
const SEM = { seminarId: 'SEM-2027-TEST', startDate: '2027-03-02', endDate: '2027-03-31' };
const KNOWN = ['TEST-CO-001', 'TEST-CO-002', 'TEST-CO-003', 'TEST-CO-004'];
const HEAD = '업체고유번호,타임스탬프,희망일1,희망일2,희망일3,질문서응답,메모';

function ctx(over) {
  let n = 0;
  return Object.assign({
    year: 2027, seminar: SEM, knownCompanyIds: KNOWN, importBatchId: 'BATCH-T1', now: NOW,
    newId: () => 'RS-' + (++n)
  }, over || {});
}
function csv(head, ...lines) { return [head || HEAD].concat(lines).join('\r\n'); }
function codes(record) { return record.issues.map((i) => i.code); }

// ---------- CSV 파싱 ----------
test('parseCsv strips the UTF-8 BOM and reads CRLF rows with raw headers', () => {
  const text = '﻿' + csv(HEAD,
    'TEST-CO-001,2027-03-02 09:00,2027-03-10,,,응답 A,메모1',
    'TEST-CO-002,2027-03-02 10:00,2027-03-11,2027-03-12,,,');
  const p = I.parseCsv(text);
  assert.equal(p.error, null);
  assert.deepEqual(p.headers, HEAD.split(','));
  assert.equal(p.rows.length, 2);
  assert.equal(p.rows[0].cells[0], 'TEST-CO-001');
  assert.equal(p.rows[0].cells[5], '응답 A');
  assert.equal(p.rows[1].line, 3);
});

test('parseCsv handles quoted commas, quoted newlines (CRLF kept inside quotes) and doubled quotes', () => {
  const text = HEAD + '\r\n' + 'TEST-CO-001,2027-03-02 09:00,2027-03-10,,,"줄1, 쉼표\r\n줄2 ""인용""",메모';
  const p = I.parseCsv(text);
  assert.equal(p.rows.length, 1);
  assert.equal(p.rows[0].cells.length, 7);
  assert.equal(p.rows[0].cells[5], '줄1, 쉼표\r\n줄2 "인용"');
  assert.equal(p.rows[0].cells[6], '메모');
});

test('parseCsv skips blank and trailing empty lines and counts them', () => {
  const p = I.parseCsv(HEAD + '\r\nTEST-CO-001,,,,,,\r\n\r\nTEST-CO-002,,,,,,\r\n\r\n\r\n');
  assert.equal(p.rows.length, 2);
  assert.equal(p.skippedBlank, 3);
});

test('an unterminated quote is a parse error and the whole batch is refused', () => {
  const p = I.parseCsv(HEAD + '\r\nTEST-CO-001,,,,,"abc');
  assert.equal(p.error, 'unterminated_quote');
  const base = I.emptyIntakeStore();
  const r = I.importCsv(HEAD + '\r\nTEST-CO-001,,,,,"abc', ctx({ store: base }));
  assert.equal(r.refused, true);
  assert.equal(r.reason, 'csv_parse_error');
  assert.equal(r.store.responses.length, 0);
});

// ---------- 헤더 · 날짜 · 회신일시 ----------
test('mapHeaders maps Korean aliases to canonical fields and reports unknown headers without dropping them', () => {
  const m = I.mapHeaders(['업체 고유번호', '타임스탬프', '희망일 1순위', '희망일(2순위)', '희망일 3', '질문서 응답', '비고', '업체명', '희망일4']);
  assert.equal(m.usable, true);
  assert.equal(m.fields['업체고유번호'].index, 0);
  assert.equal(m.fields['회신일시'].index, 1);
  assert.equal(m.fields['희망일1'].index, 2);
  assert.equal(m.fields['희망일2'].index, 3);
  assert.equal(m.fields['희망일3'].index, 4);
  assert.equal(m.fields['질문서응답'].index, 5);
  assert.equal(m.fields['메모'].index, 6);
  assert.deepEqual(m.unknownHeaders, ['업체명', '희망일4']);
  assert.equal(m.unknown.find((u) => u.header === '희망일4').preference, true);
  assert.equal(m.unknown.find((u) => u.header === '업체명').preference, false);
});

test('mapHeaders marks a missing or duplicated company column as unusable', () => {
  const none = I.mapHeaders(['회신일시', '희망일1']);
  assert.equal(none.usable, false);
  assert.equal(none.reason, 'no_company_column');
  const dup = I.mapHeaders(['업체고유번호', '고유번호']);
  assert.equal(dup.usable, false);
  assert.equal(dup.reason, 'duplicate_company_column');
});

test('normalizeDate accepts YYYY-MM-DD, YYYY.MM.DD and YYYY/M/D and rejects the rest with a reason', () => {
  assert.deepEqual(I.normalizeDate('2027-03-02'), { value: '2027-03-02', reason: null });
  assert.equal(I.normalizeDate('2027.3.2').value, '2027-03-02');
  assert.equal(I.normalizeDate(' 2027/03/02 ').value, '2027-03-02');
  assert.deepEqual(I.normalizeDate('2027-02-30'), { value: null, reason: 'invalid_calendar_date' });
  assert.deepEqual(I.normalizeDate('03/02/2027'), { value: null, reason: 'unsupported_format' });
  assert.deepEqual(I.normalizeDate(''), { value: null, reason: 'empty' });
});

test('normalizeReplyAt reads no-offset times as KST and honours an explicit offset', () => {
  assert.equal(I.normalizeReplyAt('2027-03-02 09:00').iso, '2027-03-02T00:00:00.000Z');
  assert.equal(I.normalizeReplyAt('2027.03.02 09:00:30').iso, '2027-03-02T00:00:30.000Z');
  assert.equal(I.normalizeReplyAt('2027-03-02T09:00:00+09:00').iso, '2027-03-02T00:00:00.000Z');
  assert.equal(I.normalizeReplyAt('2027-03-01T19:00:00Z').iso, '2027-03-01T19:00:00.000Z');
  assert.equal(I.normalizeReplyAt('2027-03-02').reason, 'unsupported_format', 'a date without a time is not accepted');
  assert.equal(I.normalizeReplyAt('2027-03-02 25:00').reason, 'invalid_datetime');
  assert.equal(I.normalizeReplyAt('').reason, 'empty');
});

// ---------- 업체 연결 ----------
test('companies are matched by 업체고유번호 only: no id, an unknown id and a name never link', () => {
  const text = csv(HEAD + ',업체명',
    ',2027-03-02 09:00,2027-03-10,,,,,테스트 업체 001',
    'TEST-CO-999,2027-03-02 09:01,2027-03-10,,,,,테스트 업체 001',
    'TEST-CO-001,2027-03-02 09:02,2027-03-10,,,,,아무 이름');
  const r = I.importCsv(text, ctx({ store: I.emptyIntakeStore() }));
  assert.equal(r.ok, true);
  assert.equal(r.records[0].companyId, null);
  assert.ok(codes(r.records[0]).includes('no_company_id'));
  assert.equal(r.records[0].status, '확인 필요');
  assert.equal(r.records[1].companyId, null);
  assert.ok(codes(r.records[1]).includes('unknown_company_id'));
  assert.equal(r.records[2].companyId, 'TEST-CO-001');
  assert.equal(r.records[2].status, '정상');
  assert.deepEqual(r.queue.map((q) => q.reasons[0]), ['no_company_id', 'unknown_company_id']);
});

test('a company id that appears twice in the target list is ambiguous and is not linked', () => {
  const text = csv(HEAD, 'TEST-CO-001,2027-03-02 09:00,2027-03-10,,,,');
  const r = I.importCsv(text, ctx({ knownCompanyIds: ['TEST-CO-001', 'TEST-CO-001'], store: I.emptyIntakeStore() }));
  assert.equal(r.records[0].companyId, null);
  assert.ok(codes(r.records[0]).includes('ambiguous_company_id'));
  assert.equal(r.records[0].status, '확인 필요');
});

// ---------- 희망일 ----------
test('out-of-period preferences are flagged and kept apart; boundary dates count as inside', () => {
  const text = csv(HEAD,
    'TEST-CO-001,2027-03-02 09:00,2027-02-28,2027-03-05,2027-04-01,,',
    'TEST-CO-002,2027-03-02 09:00,2027-03-02,2027-03-31,,,');
  const r = I.importCsv(text, ctx({ store: I.emptyIntakeStore() }));
  assert.deepEqual(r.records[0].preferredDates, ['2027-03-05']);
  assert.deepEqual(r.records[0].outOfPeriodDates, ['2027-02-28', '2027-04-01']);
  assert.equal(r.records[0].status, '확인 필요');
  assert.deepEqual(r.records[1].preferredDates, ['2027-03-02', '2027-03-31']);
  assert.equal(r.records[1].status, '정상');
});

test('more than three preferences are rejected and the raw text still holds every value', () => {
  const text = csv(HEAD + ',희망일4', 'TEST-CO-001,2027-03-02 09:00,2027-03-10,2027-03-11,2027-03-12,,,2027-03-13');
  const r = I.importCsv(text, ctx({ store: I.emptyIntakeStore() }));
  const rec = r.records[0];
  assert.ok(codes(rec).includes('too_many_preferences'));
  assert.deepEqual(rec.preferredDates, []);
  assert.equal(rec.status, '확인 필요');
  assert.equal(JSON.parse(rec.rawText)[7][1], '2027-03-13');
});

test('a duplicate preference date is rejected', () => {
  const text = csv(HEAD, 'TEST-CO-001,2027-03-02 09:00,2027-03-10,2027-03-10,,,');
  const r = I.importCsv(text, ctx({ store: I.emptyIntakeStore() }));
  assert.ok(codes(r.records[0]).includes('duplicate_preference'));
  assert.deepEqual(r.records[0].preferredDates, []);
  assert.equal(r.records[0].status, '확인 필요');
});

test('a response with no preferred dates is 확인 필요 and is never assignable', () => {
  const text = csv(HEAD, 'TEST-CO-001,2027-03-02 09:00,,,,응답,');
  const r = I.importCsv(text, ctx({ store: I.emptyIntakeStore() }));
  const rec = r.records[0];
  assert.equal(rec.status, '확인 필요');
  assert.deepEqual(rec.preferredDates, []);
  assert.deepEqual(codes(rec), ['no_preferred_dates']);
  assert.equal(rec.issues[0].blocking, true);
  assert.equal(rec.assignable, false);
});

test('manual entry without any preferred date is refused', () => {
  const r = I.addManualResponse(I.emptyIntakeStore(),
    { '업체고유번호': 'TEST-CO-001', '회신일시': '2027-03-02 09:00', '희망일1': '', '희망일2': '', '희망일3': '' }, ctx());
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'no_preferred_dates'));
});

// ---------- 사업자번호 보조 검증 (연결 기준은 업체고유번호) ----------
const BIZ = { 'TEST-CO-001': '1234567890', 'TEST-CO-002': '2222222222', 'TEST-CO-003': '' };

test('a matching 사업자번호 (with hyphens) confirms the link and the response is assignable', () => {
  const head = '업체고유번호,사업자번호,타임스탬프,희망일1';
  const r = I.importCsv(csv(head, 'TEST-CO-001,123-45-67890,2027-03-02 09:00,2027-03-10'),
    ctx({ store: I.emptyIntakeStore(), companyBizNo: BIZ }));
  const rec = r.records[0];
  assert.equal(rec.companyId, 'TEST-CO-001');
  assert.equal(rec.bizCheck, '일치');
  assert.equal(rec.status, '정상');
  assert.equal(rec.assignable, true);
});

test('a mismatched 사업자번호 is never auto-linked: the response is 확인 필요 for the admin', () => {
  const head = '업체고유번호,사업자번호,타임스탬프,희망일1';
  const r = I.importCsv(csv(head, 'TEST-CO-001,9999999999,2027-03-02 09:00,2027-03-10'),
    ctx({ store: I.emptyIntakeStore(), companyBizNo: BIZ }));
  const rec = r.records[0];
  assert.equal(rec.companyId, null);
  assert.equal(rec.companyIdRaw, 'TEST-CO-001');
  assert.equal(rec.bizCheck, '불일치');
  assert.equal(rec.status, '확인 필요');
  assert.equal(rec.assignable, false);
  assert.ok(codes(rec).includes('biz_mismatch'));
});

test('no 사업자번호 in the response: link stays on 업체고유번호 and nothing is checked', () => {
  const r = I.importCsv(csv(HEAD, 'TEST-CO-001,2027-03-02 09:00,2027-03-10,,,,'),
    ctx({ store: I.emptyIntakeStore(), companyBizNo: BIZ }));
  assert.equal(r.records[0].companyId, 'TEST-CO-001');
  assert.equal(r.records[0].bizCheck, '미입력');
  assert.equal(r.records[0].status, '정상');
});

test('a 사업자번호 that cannot be checked is kept with a warning, not blocked', () => {
  const head = '업체고유번호,사업자번호,타임스탬프,희망일1';
  // 카드에 사업자번호가 없는 업체 (TEST-CO-003), 원본 목록을 못 읽은 경우 (companyBizNo 없음)
  const noCardBiz = I.importCsv(csv(head, 'TEST-CO-003,1234567890,2027-03-02 09:00,2027-03-10'),
    ctx({ store: I.emptyIntakeStore(), companyBizNo: BIZ }));
  assert.equal(noCardBiz.records[0].companyId, 'TEST-CO-003');
  assert.equal(noCardBiz.records[0].bizCheck, '대조 불가');
  assert.equal(noCardBiz.records[0].status, '정상');
  const noSource = I.importCsv(csv(head, 'TEST-CO-001,1234567890,2027-03-02 09:00,2027-03-10'),
    ctx({ store: I.emptyIntakeStore() }));
  assert.equal(noSource.records[0].bizCheck, '대조 불가');
  assert.equal(noSource.records[0].companyId, 'TEST-CO-001');
});

test('a malformed 사업자번호 is reported as a warning and does not block', () => {
  const head = '업체고유번호,사업자번호,타임스탬프,희망일1';
  const r = I.importCsv(csv(head, 'TEST-CO-001,12345,2027-03-02 09:00,2027-03-10'),
    ctx({ store: I.emptyIntakeStore(), companyBizNo: BIZ }));
  assert.equal(r.records[0].bizCheck, '대조 불가');
  assert.ok(codes(r.records[0]).includes('biz_format'));
  assert.equal(r.records[0].status, '정상');
});

test('manual entry with a mismatched 사업자번호 is refused and nothing is saved', () => {
  const r = I.addManualResponse(I.emptyIntakeStore(),
    { '업체고유번호': 'TEST-CO-001', '사업자번호': '9999999999', '회신일시': '2027-03-02 09:00', '희망일1': '2027-03-10' },
    ctx({ companyBizNo: BIZ }));
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'biz_mismatch'));
  assert.equal(r.store.responses.length, 0);
});

// ---------- 회신 순서 · 중복 ----------
test('replySeq follows reply time across batches, ties go to the earlier stored row, and changes are reported', () => {
  const first = I.importCsv(csv(HEAD,
    'TEST-CO-001,2027-03-03 10:00,2027-03-10,,,,',
    'TEST-CO-002,2027-03-03 11:00,2027-03-10,,,,'), ctx({ store: I.emptyIntakeStore(), importBatchId: 'BATCH-A' }));
  assert.equal(first.ok, true);

  const second = I.importCsv(csv(HEAD,
    'TEST-CO-003,2027-03-03 09:00,2027-03-10,,,,',
    'TEST-CO-004,2027-03-03 10:00,2027-03-10,,,,'), ctx({ store: first.store, importBatchId: 'BATCH-B' }));
  assert.equal(second.ok, true);
  const seqOf = {};
  second.store.responses.forEach((r) => { seqOf[r.companyId] = r.replySeq; });
  assert.deepEqual(seqOf, { 'TEST-CO-001': 2, 'TEST-CO-002': 4, 'TEST-CO-003': 1, 'TEST-CO-004': 3 });
  const changed = second.seqChanges.find((c) => c.responseId === first.records[0].responseId);
  assert.ok(changed, 'the renumbered existing record is reported');
  assert.equal(changed.from, 1);
  assert.equal(changed.to, 2);
});

test('a duplicate of an existing response is kept, not deleted, and the new one is 중복 의심', () => {
  const first = I.importCsv(csv(HEAD, 'TEST-CO-001,2027-03-03 10:00,2027-03-10,,,,'), ctx({ store: I.emptyIntakeStore(), importBatchId: 'BATCH-A' }));
  const second = I.importCsv(csv(HEAD, 'TEST-CO-001,2027-03-04 10:00,2027-03-12,,,,'), ctx({ store: first.store, importBatchId: 'BATCH-B' }));
  assert.equal(second.store.responses.length, 2, 'both records are kept');
  assert.equal(first.store.responses[0].status, '정상');
  const dup = second.records[0];
  assert.equal(dup.status, '중복 의심');
  assert.equal(dup.duplicateOf, first.records[0].responseId);
  assert.equal(second.duplicates.length, 1);
  assert.equal(second.duplicates[0].scope, 'existing');
});

test('two rows of the same company in one batch: the later row is 중복 의심 and both stay', () => {
  const r = I.importCsv(csv(HEAD,
    'TEST-CO-002,2027-03-03 10:00,2027-03-10,,,,',
    'TEST-CO-002,2027-03-03 12:00,2027-03-11,,,,'), ctx({ store: I.emptyIntakeStore() }));
  assert.equal(r.records.length, 2);
  assert.equal(r.records[0].status, '정상');
  assert.equal(r.records[1].status, '중복 의심');
  assert.equal(r.duplicates[0].scope, 'same_batch');
  assert.equal(r.duplicates[0].duplicateOf, r.records[0].responseId);
});

// ---------- 배치 거부 · 행 단위 격리 ----------
test('a batch without a usable 업체고유번호 column is refused as a whole and the stored responses do not change', () => {
  const existing = I.importCsv(csv(HEAD, 'TEST-CO-001,2027-03-03 10:00,2027-03-10,,,,'), ctx({ store: I.emptyIntakeStore() }));
  const before = JSON.stringify(existing.store.responses);
  const r = I.importCsv('회신일시,메모\r\n2027-03-03 10:00,x', ctx({ store: existing.store }));
  assert.equal(r.ok, false);
  assert.equal(r.refused, true);
  assert.equal(r.reason, 'header_unusable');
  assert.deepEqual(r.records, []);
  assert.equal(JSON.stringify(r.store.responses), before);
  assert.equal(r.store.batches[r.store.batches.length - 1].refused, true, 'the refused batch is logged');
});

test('row-level problems mark only that row 확인 필요 and do not block the other rows', () => {
  const text = csv(HEAD,
    'TEST-CO-001,2027-03-02 09:00,2027-13-01,,,,',
    'TEST-CO-999,2027-03-02 09:00,2027-03-10,,,,',
    'TEST-CO-002,2027-03-02 09:00,2027-03-10,,,,',
    'TEST-CO-003,2027-03-02 09:05,2027-03-11,,,,');
  const r = I.importCsv(text, ctx({ store: I.emptyIntakeStore() }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.summary, { total: 4, '정상': 2, '중복 의심': 0, '확인 필요': 2 });
  assert.equal(r.records[2].status, '정상');
  assert.equal(r.records[2].companyId, 'TEST-CO-002');
  assert.equal(r.records[3].companyId, 'TEST-CO-003');
  assert.equal(r.store.responses.length, 4);
});

// ---------- 원문 · 미인식 열 ----------
test('raw text is kept exactly (spaces, quotes, newlines, unknown columns) and unknown columns are reported', () => {
  const text = HEAD + ',비고2\r\n' +
    'TEST-CO-001, 2027-03-02 09:00 ,2027-03-10,,,"  응답 ""따옴표""  \r\n둘째 줄  ",메모 공백 ,추가 값';
  const r = I.importCsv(text, ctx({ store: I.emptyIntakeStore() }));
  const rec = r.records[0];
  const pairs = JSON.parse(rec.rawText);
  assert.equal(pairs.length, 8);
  assert.equal(pairs[1][1], ' 2027-03-02 09:00 ');
  assert.equal(pairs[5][1], '  응답 "따옴표"  \r\n둘째 줄  ');
  assert.equal(pairs[6][1], '메모 공백 ');
  assert.deepEqual(pairs[7], ['비고2', '추가 값']);
  assert.equal(JSON.stringify(pairs), rec.rawText, 'the stored raw text is not reformatted');
  assert.equal(rec.questionnaireAnswer, '  응답 "따옴표"  \r\n둘째 줄  ');
  assert.equal(rec.unknownFields['비고2'], '추가 값');
  assert.deepEqual(r.unknownHeaders, ['비고2']);
  assert.equal(rec.status, '정상');
});

test('a row with extra non-empty cells beyond the header is 확인 필요 (possible unquoted comma)', () => {
  const r = I.importCsv(csv(HEAD, 'TEST-CO-001,2027-03-02 09:00,2027-03-10,,,,,extra1,extra2'), ctx({ store: I.emptyIntakeStore() }));
  assert.equal(r.records.length, 1);
  assert.equal(r.records[0].status, '확인 필요');
  assert.ok(codes(r.records[0]).includes('column_count_mismatch'));
});

test('importRows and addManualResponse never mutate the store they are given', () => {
  const seed = I.importCsv(csv(HEAD, 'TEST-CO-001,2027-03-03 10:00,2027-03-10,,,,'), ctx({ store: I.emptyIntakeStore() })).store;
  const before = JSON.stringify(seed);
  I.importCsv(csv(HEAD, 'TEST-CO-002,2027-03-03 10:00,2027-03-10,,,,'), ctx({ store: seed }));
  assert.equal(JSON.stringify(seed), before);
  I.addManualResponse(seed, { 업체고유번호: 'TEST-CO-003', 회신일시: '2027-03-03 10:00', 희망일1: '2027-03-10' }, ctx());
  assert.equal(JSON.stringify(seed), before);
});

test('a batch with an invalid seminar period is refused before any row is read', () => {
  const r = I.importCsv(csv(HEAD, 'TEST-CO-001,2027-03-03 10:00,2027-03-10,,,,'),
    ctx({ seminar: { seminarId: 'SEM-X', startDate: '2027-03-31', endDate: '2027-03-02' }, store: I.emptyIntakeStore() }));
  assert.equal(r.refused, true);
  assert.equal(r.reason, 'seminar_invalid');
  assert.equal(r.records.length, 0);
});

// ---------- 직접 입력 ----------
test('manual entry with a blocking error saves nothing; a valid entry is saved with source manual', () => {
  const store = I.emptyIntakeStore();
  const bad = { 업체고유번호: 'TEST-CO-999', 회신일시: '2027-03-02 09:00', 희망일1: '2027-02-01' };
  const v = I.validateManual(bad, ctx({ store }));
  assert.equal(v.ok, false);
  const codeList = v.errors.map((e) => e.code);
  assert.ok(codeList.includes('unknown_company_id'));
  assert.ok(codeList.includes('out_of_period'));

  const rejected = I.addManualResponse(store, bad, ctx());
  assert.equal(rejected.ok, false);
  assert.equal(rejected.store, store);
  assert.equal(store.responses.length, 0);

  const good = I.addManualResponse(store, { 업체고유번호: 'TEST-CO-002', 회신일시: '2027-03-02 12:00', 희망일1: '2027-03-10', 질문서응답: 'Y', 메모: '메모' }, ctx());
  assert.equal(good.ok, true);
  assert.equal(good.record.source, 'manual');
  assert.equal(good.record.status, '정상');
  assert.equal(good.record.companyId, 'TEST-CO-002');
  assert.equal(good.store.responses.length, 1);
  assert.equal(JSON.parse(good.record.rawText)['질문서응답'], 'Y');
});

test('manual entry for a company that already has a response is saved as 중복 의심 with a warning', () => {
  const first = I.addManualResponse(I.emptyIntakeStore(), { 업체고유번호: 'TEST-CO-002', 회신일시: '2027-03-02 12:00', 희망일1: '2027-03-10' }, ctx());
  const second = I.addManualResponse(first.store, { 업체고유번호: 'TEST-CO-002', 회신일시: '2027-03-03 12:00', 희망일1: '2027-03-11' }, ctx());
  assert.equal(second.ok, true);
  assert.equal(second.record.status, '중복 의심');
  assert.equal(second.record.duplicateOf, first.record.responseId);
  assert.equal(second.warnings[0].code, 'duplicate_company_year');
  assert.equal(second.store.responses.length, 2);
});

test('a duplicate response is 중복 의심 and is never assignable; the earlier one is kept and stays as it was', () => {
  const first = I.importCsv(csv(HEAD, 'TEST-CO-001,2027-03-02 09:00,2027-03-10,,,,'), ctx({ store: I.emptyIntakeStore(), importBatchId: 'B1' }));
  const second = I.importCsv(csv(HEAD, 'TEST-CO-001,2027-03-03 09:00,2027-03-11,,,,'), ctx({ store: first.store, importBatchId: 'B2' }));
  const recs = second.store.responses;
  const dupe = recs.find((r) => r.status === '중복 의심');
  assert.ok(dupe, 'the later response is 중복 의심');
  assert.equal(dupe.assignable, false);
  assert.equal(recs.length, 2, 'both responses are kept');
});

test('a manual duplicate is saved as 중복 의심 and is not assignable', () => {
  const first = I.addManualResponse(I.emptyIntakeStore(),
    { '업체고유번호': 'TEST-CO-002', '회신일시': '2027-02-20 10:00', '희망일1': '2027-03-10' }, ctx());
  const second = I.addManualResponse(first.store,
    { '업체고유번호': 'TEST-CO-002', '회신일시': '2027-02-21 10:00', '희망일1': '2027-03-11' }, ctx());
  assert.equal(second.ok, true);
  assert.equal(second.record.status, '중복 의심');
  assert.equal(second.record.assignable, false);
});
