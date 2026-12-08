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

test('비교 기준: 타공법/POUR 비율 1.5 이상 → 많음, 0.67 이하 → 적음, 사이 → 평균', () => {
  assert.strictEqual(B.compareLabel(10, 15).label, '많음');
  assert.strictEqual(B.compareLabel(10, 30).label, '많음');
  assert.strictEqual(B.compareLabel(10, 7).label, '평균');
  assert.strictEqual(B.compareLabel(10, 6).label, '적음');
  assert.strictEqual(B.compareLabel(10, 0).label, '적음');
  assert.strictEqual(B.compareLabel(0, 3).label, '많음');
  assert.strictEqual(B.compareLabel(0, 0).label, '실적 없음');
});

test('분석_협력사종합: 정규화한 이름별로 POUR·타공법 건수를 읽는다', () => {
  const csv = '협력사명,명단구분,입찰낙찰 건,입찰낙찰 금액,POUR단독 건,POUR단독 금액,타공법단독 건,타공법단독 금액,복수 건,복수 금액\n' +
    '"㈜수안건설",MOU명부,17,"3,034,300,000",4,"1,092,200,000",3,"702,500,000",2,"506,700,000"\n' +
    '(주)수안건설,MOU명부,0,0,1,0,2,0,0,0';
  const s = B.parseSummary(csv);
  assert.strictEqual(s.ok, true);
  const m = s.map[B.normalizeName('수안건설')];
  assert.strictEqual(m.pour, 5);
  assert.strictEqual(m.other, 5);
  assert.strictEqual(m.mixed, 2);
});

test('비교 표시: 라벨과 건수가 HTML에 나온다', () => {
  const items = [{ '협력사명': 'X', '공고일': '2026-01-01', '현장명': 'S', '공종': '재도장', '낙찰금액': '100000000', '공고상 공법구분': '타공법 단독', '명단구분': 'MOU명부' }];
  const html = B.buildSectionHtml(B.usageForPartner(items, 'X'), { compare: { key: 'more', label: '많음', pour: 2, other: 5 } });
  assert.ok(html.includes('타공법 이용 많음'));
  assert.ok(html.includes('우리 POUR 2건 · 타공법 5건'));
});

test('분석_협력사종합: 금액도 함께 읽는다', () => {
  const csv = '협력사명,명단구분,입찰낙찰 건,입찰낙찰 금액,POUR단독 건,POUR단독 금액,타공법단독 건,타공법단독 금액,복수 건,복수 금액\n' +
    '수안건설,MOU명부,17,0,4,"1,092,200,000",3,"702,500,000",0,0';
  const m = B.parseSummary(csv).map[B.normalizeName('수안건설')];
  assert.strictEqual(m.pourAmt, 1092200000);
  assert.strictEqual(m.otherAmt, 702500000);
});

test('타공법 현장 목록: 최근순, 합계, 이스케이프, 빈 목록 안내', () => {
  const items = [
    { '협력사명': 'X', '공고일': '2026-01-01', '현장명': '옛아파트', '공법 보유사': '<i>타사</i>', '공법명': 'PVC', '공종': '재도장', '낙찰금액': '100000000', '공고상 공법구분': '타공법 단독', '명단구분': 'MOU명부' },
    { '협력사명': 'X', '공고일': '2026-02-01', '현장명': '새아파트', '공법 보유사': '새타사', '공법명': '우레탄', '공종': '방수', '낙찰금액': '200000000', '공고상 공법구분': '복수: POUR+타', '명단구분': 'MOU명부' }
  ];
  const html = B.buildOtherSitesHtml(B.usageForPartner(items, 'X'));
  assert.ok(!html.includes('<i>타사</i>'));
  assert.ok(html.indexOf('새타사') < html.indexOf('&lt;i&gt;타사'));
  assert.ok(!html.includes('새아파트') && !html.includes('옛아파트'), '아파트명은 표에 나오지 않는다');
  assert.ok(html.includes('새타사') && html.includes('PVC'));
  assert.ok(html.includes('타공법 2건'));
  assert.ok(html.includes('3억'));
  assert.ok(B.buildOtherSitesHtml(B.usageForPartner([], 'X')).includes('확인된 타공법'));
});

test('시공실적 현장 매칭: 업체 + 현장명 포함 관계로 낙찰금액을 찾고, 여럿이면 최근 공고일을 고른다', () => {
  const items = [
    { '협력사명': '(주)석민이앤씨', '공고일': '2025-12-23', '현장명': '동탄역시범한화꿈에그린프레스티지', '공종': '슬라브', '낙찰금액': '1043900000', '공고상 공법구분': 'POUR 단독', '명단구분': 'MOU명부' },
    { '협력사명': '석민이앤씨', '공고일': '2026-02-10', '현장명': '동탄역시범한화꿈에그린프레스티지아파트', '공종': '슬라브', '낙찰금액': '500000000', '공고상 공법구분': 'POUR 단독', '명단구분': 'MOU명부' },
    { '협력사명': '다른업체', '공고일': '2026-03-01', '현장명': '동탄역시범한화꿈에그린프레스티지', '공종': '슬라브', '낙찰금액': '999', '공고상 공법구분': 'POUR 단독', '명단구분': 'MOU명부' }
  ];
  const m = B.findAwardForSite(items, '(주)석민이앤씨', '동탄역시범한화꿈에그린프레스티지아파트');
  assert.ok(m);
  assert.strictEqual(m.count, 2);
  assert.strictEqual(m.best.amount, 500000000); // 2026-02-10 이 더 최근
  assert.strictEqual(B.findAwardForSite(items, '(주)석민이앤씨', '전혀다른아파트'), null);
  assert.strictEqual(B.findAwardForSite(items, '없는업체', '동탄역시범한화꿈에그린프레스티지'), null);
  assert.strictEqual(B.findAwardForSite(items, '(주)석민이앤씨', ''), null);
});

test('업체별 비교 표: 업체명 이스케이프, 비교 라벨 표시, 빈 목록 안내', () => {
  const html = B.buildCompareTableHtml([{ name: '<i>X</i>', pour: 2, pourAmt: 200000000, other: 5, otherAmt: 500000000, key: 'more', label: '많음' }]);
  assert.ok(!html.includes('<i>X</i>'));
  assert.ok(html.includes('많음'));
  assert.ok(html.includes('2건'));
  assert.ok(B.buildCompareTableHtml([]).includes('표시할 업체가 없습니다'));
});

test('연도별 타공 요약: 해당 연도 공고만, 타공법 이용 건(OTHER) 기준, 최다 공종·타사 상위 2곳', () => {
  const items = [
    { '협력사명': '(주)테스트건설', '공고일': '2026-03-01', '낙찰금액': '100000000', '공종': '재도장', '공고상 공법구분': '타공법 단독', '공법 보유사': '바이오크리트' },
    { '협력사명': '(주)테스트건설', '공고일': '2026-02-01', '낙찰금액': '50000000', '공종': '재도장', '공고상 공법구분': '타공법 단독', '공법 보유사': '4A시스템' },
    { '협력사명': '(주)테스트건설', '공고일': '2026-01-05', '낙찰금액': '30000000', '공종': '기타', '공고상 공법구분': '복수: POUR+타(실적 미확정)', '공법 보유사': '바이오크리트' },
    { '협력사명': '(주)테스트건설', '공고일': '2025-12-02', '낙찰금액': '999000000', '공종': '기타', '공고상 공법구분': '타공법 단독', '공법 보유사': '4A시스템' },
    { '협력사명': '(주)테스트건설', '공고일': '2026-04-01', '낙찰금액': '70000000', '공종': '슬라브', '공고상 공법구분': 'POUR 단독', '공법 보유사': '' },
  ];
  const y = B.otherForYear(items, '테스트건설', '2026');
  assert.strictEqual(y.n, 3);                       // 2025년 행과 POUR 단독은 제외
  assert.strictEqual(y.amount, 180000000);          // 1억 + 0.5억 + 0.3억
  assert.strictEqual(y.cat.name, '재도장');          // 2건으로 최다
  assert.strictEqual(y.owners[0].name, '바이오크리트'); // 2건으로 최다
  // 상세 목록: 2026년 타공 3건, 공고일 최근순
  assert.strictEqual(y.list.length, 3);
  assert.strictEqual(y.list[0].noticeDate, '2026-03-01');
  assert.strictEqual(y.list[2].noticeDate, '2026-01-05');
  assert.strictEqual(B.otherForYear(items, '테스트건설', '2025').n, 1);
  assert.strictEqual(B.otherForYear(items, '없는업체', '2026').n, 0);
  // POUR 단독 건: 2026년 1건(7,000만), 2025년 없음
  const p = B.pourForYear(items, '테스트건설', '2026');
  assert.strictEqual(p.n, 1);
  assert.strictEqual(p.amount, 70000000);
  assert.strictEqual(p.cat.name, '슬라브');
  assert.strictEqual(B.pourForYear(items, '테스트건설', '2025').n, 0);
});

test('업체별 비교 표(좌우 막대): 같은 눈금, 우리/타공 머리글, 최다 건수 막대는 100%', () => {
  const rows = [
    { name: 'A', pour: 9, pourAmt: 0, other: 37, otherAmt: 0, key: 'more', label: '많음', pourCat: { name: '재도장', n: 17 }, otherCat: { name: '기타', n: 10 }, owners: [{ name: '바이오크리트', n: 11 }] },
    { name: 'B', pour: 2, pourAmt: 0, other: 30, otherAmt: 0, key: 'more', label: '많음', pourCat: null, otherCat: null, owners: [] },
  ];
  const html = B.buildCompareTableHtml(rows);
  assert.ok(html.includes('← 우리 POUR 시공실적 · 메인 공종'));
  assert.ok(html.includes('타공법 실적 · 메인 공종 →'));
  // 최다 건수(37)가 탭 100%, 탭 최소 폭 96px
  assert.ok(html.includes('max(96px, 100.00%)'));
  // 9건은 37건의 24.32%
  assert.ok(html.includes('max(96px, 24.32%)'));
  // 탭 안에 메인 공종과 건수
  assert.ok(html.includes('재도장 17건'));
  assert.ok(html.includes('기타 10건'));
  // 줄을 누르면 펼쳐지는 상세(details)
  assert.ok(html.includes('<details class="bu-cmp-row"'));
  // 빈 값은 '—'
  assert.ok(html.includes('—'));
  assert.ok(html.includes('바이오크리트'));
});
