'use strict';
// seminar-privacy.js 단위 테스트: 브라우저 임시 저장소에 협약사 정보·연락처를 남기지 않는지 확인한다.
// 전부 합성 데이터(가상 업체 V-001..)만 쓴다. 실제 협약사 정보는 쓰지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('./seminar-privacy.js');

const SRC = [
  { id: 'V-001', code: 'T-001', name: '가상 업체 일', region: '가상시' },
  { id: 'V-002', code: 'T-002', name: '가상 업체 이', region: '테스트구' }
];

function sampleCore() {
  return {
    version: 1,
    plans: [{ '세미나ID': 'S-1', '연도': 2027, '세미나명': '가상 세미나' }],
    targets: [
      { '기록ID': 'TGT-1', '세미나ID': 'S-1', '업체고유번호': 'V-001', 'B2B코드': 'T-001', '업체명_스냅샷': '가상 업체 일', '지역_스냅샷': '가상시', '제외사유': '문의 kim@abc.co.kr 010-1234-5678' }
    ],
    staff: [],
    history: [
      { '기록ID': 'HIS-1', '세미나ID': 'S-1', '대상구분': 'target', '대상ID': 'TGT-1', '작업': '대상 추가',
        '변경전': '', '변경후': JSON.stringify({ 업체고유번호: 'V-001', 업체명: '가상 업체 일' }), '사유': '전체 협약사 불러오기' }
    ]
  };
}

test('maskEmail keeps only the first character and the TLD', () => {
  assert.equal(P.maskEmail('kim@abc.co.kr'), 'k***@a***.kr');
  assert.equal(P.maskEmail('not-an-email'), '***');
});

test('maskBizNo keeps the last four digits', () => {
  assert.equal(P.maskBizNo('123-45-67890'), '***-**-7890');
  assert.equal(P.maskBizNo(''), '');
});

test('maskFreeText masks emails, phones and business numbers but keeps other words', () => {
  const out = P.maskFreeText('담당 kim@abc.co.kr, 연락 010-1234-5678, 사업자 123-45-67890, 방문 2027-03-01');
  assert.equal(P.findPersonal(out).length, 0, out);
  assert.match(out, /2027-03-01/);
  assert.match(out, /담당/);
});

test('persistCore drops copied company names and regions but keeps identifiers', () => {
  const src = sampleCore();
  const before = JSON.stringify(src);
  const out = P.persistCore(src);
  assert.equal(JSON.stringify(src), before, 'input must not be mutated');
  const t = out.targets[0];
  assert.equal(t['업체명_스냅샷'], '');
  assert.equal(t['지역_스냅샷'], '');
  assert.equal(t['업체고유번호'], 'V-001');
  assert.equal(t['기록ID'], 'TGT-1');
  assert.equal(out.history[0]['변경후'].indexOf('가상 업체 일'), -1);
  assert.match(out.history[0]['변경후'], /V-001/);
});

test('persistCore masks contacts in free text and leaves the serialized store free of them', () => {
  const text = JSON.stringify(P.persistCore(sampleCore()));
  assert.equal(P.findPersonal(text).length, 0, text);
  assert.equal(text.indexOf('가상 업체 일'), -1);
});

test('hydrateCore fills names and regions from the read-only source by company id', () => {
  const restored = P.hydrateCore(P.persistCore(sampleCore()), SRC);
  assert.equal(restored.targets[0]['업체명_스냅샷'], '가상 업체 일');
  assert.equal(restored.targets[0]['지역_스냅샷'], '가상시');
});

test('hydrateCore overwrites a stale stored name with the current source name', () => {
  const stale = sampleCore();
  stale.targets[0]['업체명_스냅샷'] = '옛 이름';
  const restored = P.hydrateCore(stale, SRC);
  assert.equal(restored.targets[0]['업체명_스냅샷'], '가상 업체 일');
});

test('hydrateCore leaves names empty when the source lists the same company id twice', () => {
  const dupSrc = [...SRC, { id: 'V-001', code: 'T-001', name: '가상 업체 일(중복)', region: '다른시' }];
  const restored = P.hydrateCore(P.persistCore(sampleCore()), dupSrc);
  assert.equal(restored.targets[0]['업체명_스냅샷'], '');
  assert.equal(restored.targets[0]['지역_스냅샷'], '');
  assert.equal(restored.targets[0]['업체고유번호'], 'V-001');
});

test('hydrateCore leaves a target without a source match empty instead of guessing', () => {
  const core = sampleCore();
  core.targets[0]['업체고유번호'] = 'V-999';
  const restored = P.hydrateCore(P.persistCore(core), SRC);
  assert.equal(restored.targets[0]['업체명_스냅샷'], '');
});

test('persistMail masks the recipient, marks it, and keeps the record id', () => {
  const mail = {
    version: 1, templates: [{ id: 'TPL-1', subject: '안내 {{업체명}}', body: '문의 kim@abc.co.kr' }],
    mails: [{ mailId: 'MAIL-1', to: 'kim@abc.co.kr', subjectSnapshot: '안내 가상 업체 일', bodySnapshot: '연락 010-1234-5678' }]
  };
  const out = P.persistMail(mail);
  const m = out.mails[0];
  assert.equal(m.to, 'k***@a***.kr');
  assert.equal(m.toMasked, true);
  assert.equal(m.mailId, 'MAIL-1');
  assert.equal(P.findPersonal(JSON.stringify(out)).indexOf('email'), -1);
  assert.equal(P.findPersonal(JSON.stringify(out)).indexOf('phone'), -1);
  assert.equal(mail.mails[0].to, 'kim@abc.co.kr', 'input must not be mutated');
});

test('persistIntake masks business numbers and contacts inside raw rows only', () => {
  const intake = {
    version: 1, batches: [],
    responses: [{
      companyId: 'V-001', replySeq: 1, status: '정상',
      rawText: JSON.stringify([['업체고유번호', 'V-001'], ['사업자번호', '123-45-67890'], ['메모', '010-1234-5678 kim@abc.co.kr']]),
      memo: '010-9999-8888'
    }]
  };
  const out = P.persistIntake(intake);
  const r = out.responses[0];
  assert.equal(r.companyId, 'V-001');
  assert.equal(P.findPersonal(JSON.stringify(out)).length, 0, JSON.stringify(out));
  assert.match(r.rawText, /\*\*\*-\*\*-7890/);
});

test('persistAssign keeps structure and does not change ids', () => {
  const a = { settings: { x: 1 }, years: { '2027': { records: [{ 기록ID: 'AS-1', 대상ID: 'V-001' }] } } };
  const out = P.persistAssign(a);
  assert.equal(out.years['2027'].records[0]['기록ID'], 'AS-1');
  assert.equal(out.years['2027'].records[0]['대상ID'], 'V-001');
});

test('findPersonal reports kinds without echoing values', () => {
  const r = P.findPersonal('kim@abc.co.kr 010-1234-5678 123-45-67890');
  assert.deepEqual(r.sort(), ['bizno', 'email', 'phone']);
});

test('round trip: persisted JSON parses back and rebuilds names from the source', () => {
  const json = JSON.stringify(P.persistCore(sampleCore()));
  const back = P.hydrateCore(JSON.parse(json), SRC);
  assert.equal(back.targets[0]['업체명_스냅샷'], '가상 업체 일');
  assert.equal(P.findPersonal(json).length, 0);
});
