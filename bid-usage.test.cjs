const test = require('node:test');
const assert = require('node:assert');
const B = require('./bid-usage.js');

test('CSV: 따옴표 안의 쉼표와 줄바꿈을 한 칸으로 읽는다', () => {
  const rows = B.parseCsv('a,"1,000","x\ny"\n"b ""q""",2,3');
  assert.deepStrictEqual(rows[0], ['a', '1,000', 'x\ny']);
  assert.deepStrictEqual(rows[1], ['b "q"', '2', '3']);
});

test('CSV: 머리글을 찾아 객체 배열로 바꾸고 빈 줄은 건너뛴다', () => {
  const rows = B.parseCsv('메모 줄\n입찰번호,협력사명\n1,코지건설(주)\n\n2,(주)덕일산업');
  const r = B.toObjects(rows);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.items.length, 2);
  assert.strictEqual(r.items[1]['협력사명'], '(주)덕일산업');
});

test('CSV: 머리글이 없으면 ok:false', () => {
  assert.strictEqual(B.toObjects(B.parseCsv('x,y\n1,2')).ok, false);
});

test('회사명 정규화: ㈜, (주), 주식회사, 공백 차이를 같은 업체로 본다', () => {
  const a = B.normalizeName('㈜대한진단건설');
  assert.strictEqual(a, B.normalizeName('(주)대한진단건설'));
  assert.strictEqual(a, B.normalizeName('대한진단건설 (주)'));
  assert.strictEqual(B.normalizeName('주식회사 코지건설'), B.normalizeName('코지건설'));
});

test('공법 분류: 타공법 > 복수 > POUR > 미확인 순', () => {
  assert.strictEqual(B.classifyMethod('타공법 단독'), 'OTHER');
  assert.strictEqual(B.classifyMethod('복수: POUR+타(실적 미확정)'), 'OTHER');
  assert.strictEqual(B.classifyMethod('복수: 구성 미확인'), 'MIXED');
  assert.strictEqual(B.classifyMethod('POUR 단독'), 'POUR');
  assert.strictEqual(B.classifyMethod('공법 미확인(공고문 미연결)'), 'UNKNOWN');
  assert.strictEqual(B.classifyMethod(''), 'UNKNOWN');
});

test('협력사별 집계: 해당 업체만, 타공법 건은 최근순, 금액 합계', () => {
  const items = [
    { '협력사명': '코지건설(주)', '공고일': '2025-12-02', '현장명': 'A', '공종': '재도장', '낙찰금액': '100,000,000', '공고상 공법구분': '타공법 단독', '명단구분': 'MOU명부' },
    { '협력사명': '코지건설㈜', '공고일': '2026-01-10', '현장명': 'B', '공종': '방수', '낙찰금액': '200,000,000', '공고상 공법구분': '타공법 단독', '명단구분': 'MOU명부' },
    { '협력사명': '코지건설', '공고일': '2026-02-01', '현장명': 'C', '공종': '재도장', '낙찰금액': '50,000,000', '공고상 공법구분': 'POUR 단독', '명단구분': 'MOU명부' },
    { '협력사명': '다른업체', '공고일': '2026-03-01', '현장명': 'D', '공종': '재도장', '낙찰금액': '999', '공고상 공법구분': '타공법 단독', '명단구분': 'MOU명부' },
    { '협력사명': '코지건설(주)', '공고일': '2026-03-05', '현장명': 'E', '공종': '재도장', '낙찰금액': '', '공고상 공법구분': '공법 미확인(공고문 미연결)', '명단구분': 'MOU명부' }
  ];
  const u = B.usageForPartner(items, '코지건설');
  assert.strictEqual(u.total, 4);
  assert.strictEqual(u.other.length, 2);
  assert.strictEqual(u.other[0].site, 'B'); // 2026-01-10 이 더 최근
  assert.strictEqual(u.pour.length, 1);
  assert.strictEqual(u.unknown.length, 1);
  assert.strictEqual(u.otherAmount, 300000000);
});

test('업체가 없으면 total 0, 안내 문구', () => {
  const u = B.usageForPartner([], '없는업체');
  assert.strictEqual(u.total, 0);
  assert.ok(B.buildSectionHtml(u).includes('찾지 못했습니다'));
});

test('HTML: 값은 이스케이프되고 미확인은 없음이 아니라는 안내를 포함', () => {
  const items = [
    { '협력사명': 'X', '공고일': '2026-01-01', '현장명': '<b>위험</b>', '공종': '재도장', '낙찰금액': '100000000', '공고상 공법구분': '공법 미확인(공고문 미연결)', '명단구분': 'MOU명부' }
  ];
  const html = B.buildSectionHtml(B.usageForPartner(items, 'X'));
  assert.ok(!html.includes('<b>위험</b>'));
  assert.ok(html.includes('확인되지 않음'));
});
