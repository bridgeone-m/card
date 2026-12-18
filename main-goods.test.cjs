const test = require('node:test');
const assert = require('node:assert');
const B = require('./bid-usage.js');
const M = require('./main-goods.js');

const norm = (s) => B.normalizeName(s);

test('메인자재: 품목명에 써밋 페인트·우레탄·에폭시가 들어가면 메인. 이름에 해당 제품명이 없는 엠보·라이닝·바인더·시트는 제외', () => {
  assert.ok(M.isMainProduct('POUR 써밋페인트플러스 GR1070 [18LT]'));
  assert.ok(M.isMainProduct('써밋우레탄 3'));
  assert.ok(M.isMainProduct('써밋에폭시 610'));
  assert.ok(M.isMainProduct('POUR 써밋 에폭시 상도 코팅 GR1089 [16KG]'), '에폭시 상도 코팅도 메인');
  assert.ok(M.isMainProduct('POUR 써밋 에폭시 상도 엠보 회색 [16kg]'), '에폭시 엠보도 메인');
  assert.ok(M.isMainProduct('POUR 써밋우레탄 상도 코팅 [15kg]'), '우레탄 코팅도 메인');
  assert.ok(!M.isMainProduct('POUR 써밋 엠보 라이닝 회색(D) [24kg]'), '이름에 제품명이 없는 엠보 라이닝은 제외');
  assert.ok(!M.isMainProduct('POUR 써밋바인더 [18kg]'), '바인더 제외');
  assert.ok(!M.isMainProduct('써밋 시트'), '시트 제외');
  assert.ok(!M.isMainProduct('힐스테이트'), '브랜드 이름만 있으면 메인이 아니다');
});

test('시트 읽기: 첫 줄을 머리글로 보고 빈 줄은 버린다', () => {
  const text = '\uFEFF"판정","낙찰업체"\n"메인자재 출고","(주)가나다"\n\n"다른 자재만 출고","라마바"\n';
  const rows = M.parseSheet(text);
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0]['판정'], '메인자재 출고');
  assert.strictEqual(rows[1]['낙찰업체'], '라마바');
});

const sites = [
  // 메인 사용: 2026년, 제품명 있음
  { 판정: '메인자재 출고', 낙찰업체: '(주)가나다', 현장명: '행복아파트', 공고일: '2026-02-10', 메인자재_수량: '써밋페인트 120', 출고기간: '2026-03-01~2026-03-20' },
  { 판정: '메인자재 출고', 낙찰업체: '(주)가나다', 현장명: '행복아파트', 공고일: '2026-02-10', 메인자재_수량: '써밋우레탄 40', 출고기간: '' },
  // 브랜드 이름만: 제품명 없음 → 버림
  { 판정: '메인자재 출고', 낙찰업체: '라마바', 현장명: '힐스테이트', 공고일: '2026-05-01', 메인자재_수량: '', 출고기간: '' },
  // 다른 자재만
  { 판정: '다른 자재만 출고', 낙찰업체: '라마바', 현장명: '그린빌', 공고일: '2026-06-01', 메인자재_수량: '', 출고기간: '' },
  // 확인 전
  { 판정: '업체 출고 있음·현장 확인 안 됨', 낙찰업체: '사아자', 현장명: '미확인현장', 공고일: '2026-07-01', 메인자재_수량: '', 출고기간: '' },
  // 2025년은 제외
  { 판정: '메인자재 출고', 낙찰업체: '차카타', 현장명: '옛현장', 공고일: '2025-03-01', 메인자재_수량: '써밋페인트 10', 출고기간: '' }
];
const orders = [
  { 판매일자: '2026-01-05', '품목명[규격]': 'POUR 써밋페인트플러스 GR1070 진회색 [18LT]', 거래처명: '(주)가나다', 수량: '' },
  { 판매일자: '2026-03-05', '품목명[규격]': 'POUR 써밋페인트플러스 GR1070 진회색 [18LT]', 거래처명: '(주)가나다' },
  { 판매일자: '2026-04-05', '품목명[규격]': 'POUR 써밋 엠보 라이닝 회색(D) [24kg]', 거래처명: '하하' },
  { 판매일자: '2026-04-06', '품목명[규격]': 'POUR 써밋 엠보 라이닝 회색(D) [24kg]', 거래처명: '라마바' },
  { 판매일자: '2026-04-07', '품목명[규격]': 'POUR 써밋 엠보 라이닝 회색(D) [24kg]', 거래처명: '하하' },
  { 판매일자: '2025-04-07', '품목명[규격]': 'POUR 써밋페인트플러스 GR1070 [18LT]', 거래처명: '차카타' },
  { 판매일자: '2026-04-08', '품목명[규격]': 'POUR 써밋페인트플러스 GR1070 [18LT]', 거래처명: '사아자' }
];

test('2026년 자료 묶음: 현장·구매를 회사명 정규화 키로 모은다', () => {
  const map = M.build(sites, orders, norm);
  assert.ok(map[norm('(주)가나다')]);
  assert.strictEqual(map[norm('(주)가나다')].siteMain.length, 2);
  assert.strictEqual(map[norm('(주)가나다')].products[M.productName(orders[0]['품목명[규격]'])].n, 2);
  assert.ok(!map[norm('차카타')] || Object.keys(map[norm('차카타')].products).length === 0, '2025년 구매는 들어가지 않는다');
  assert.strictEqual(map[norm('라마바')].siteMain.length, 0, '브랜드만 맞은 현장은 메인으로 세지 않는다');
});

test('판정 우선순위: 메인 사용 > 메인 구매만 > 다른 자재만 > 출고 없음', () => {
  const map = M.build(sites, orders, norm);
  const info = (name) => M.infoFor(map, name, norm);
  assert.strictEqual(info('(주)가나다').key, 'main');
  assert.strictEqual(info('(주)가나다').mainSites, 1, '같은 현장은 한 번만 센다');
  assert.strictEqual(info('하하').key, 'other', '엠보 라이닝만 산 곳은 메인 구매가 아니라 다른 자재만');
  assert.strictEqual(info('라마바').key, 'other', '다른 자재 현장이 있으면 다른 자재만');
  assert.strictEqual(info('사아자').key, 'bought', '2026년 메인 제품 구매는 메인 구매만');
  assert.strictEqual(info('아무도없음').key, 'none');
  assert.strictEqual(info('사아자').unconfirmed, 1);
});

test('확인 전 항목이 있는 출고 없음은 「확인 전」으로 표시하고 「안 씀」이라고 쓰지 않는다', () => {
  const map = M.build(sites, orders, norm);
  const noneWithUnconfirmed = { key: 'none', unconfirmed: 2 };
  const html = M.badgeHtml(noneWithUnconfirmed, norm('x'));
  assert.ok(html.includes('출고 없음 · 확인 전'));
  assert.ok(!html.includes('안 씀'));
  assert.strictEqual(M.infoFor(map, '아무도없음', norm).key, 'none');
});

test('배지 문구와 필터 개수', () => {
  const map = M.build(sites, orders, norm);
  const rows = ['(주)가나다', '라마바', '하하', '사아자', '아무도없음'].map((name) => ({ name, goodsInfo: M.infoFor(map, name, norm) }));
  assert.strictEqual(M.badgeText(rows[0].goodsInfo), '메인 사용 1/1현장 · 100%');
  assert.strictEqual(M.badgeText(rows[3].goodsInfo), '메인 구매만');
  const c = M.countRows(rows);
  assert.deepStrictEqual(c, { all: 5, main: 1, bought: 1, other: 2, none: 1 });
  assert.strictEqual(M.filterRows(rows, 'main').length, 1);
  assert.strictEqual(M.filterRows(rows, 'all').length, 5);
  assert.ok(M.filterBarHtml(c, 'main').includes('data-mg-filter="bought"'));
});

test('팝업 본문에는 금액·단가·합계·적요가 들어가지 않는다', () => {
  const rowsWithMoney = sites.map((r) => ({ ...r, 낙찰금액: '409,700,000' }));
  const ordersWithMoney = orders.map((r) => ({ ...r, 단가: '126000', 합계: '1386000', 적요: '평택힐스테이트1차' }));
  const map = M.build(rowsWithMoney, ordersWithMoney, norm);
  const html = M.detailHtml(M.infoFor(map, '(주)가나다', norm));
  assert.ok(!/409,700,000|126000|1386000|평택힐스테이트/.test(html));
  assert.ok(html.includes('담당자 확인 전'));
  assert.ok(html.includes('행복아파트'));
});

test("월별 추이: 공고일 월에 현장을 넣고 누적 사용율은 배지 %와 같은 분모를 쓴다", () => {
  const info = {
    siteMain: [{ site: "A현장", notice: "2026-01-10" }, { site: "B현장", notice: "2026-03-02" }],
    siteOther: [{ site: "C현장", noticeDate: "2026-02-05" }, { site: "D현장", noticeDate: "" }]
  };
  const t = M.trendOf(info);
  assert.deepStrictEqual(t.rows.slice(0, 3).map((r) => r.pct), [100, 50, 67]);
  assert.strictEqual(t.undated.other, 1, '공고일 없는 현장은 그래프 대신 개수로 따로 센다');
  assert.strictEqual(t.rows[11].pct, 67, "마지막 달 누적 = 메인 2 ÷ 전체 3");
});

test("추이 팝업에도 금액·단가가 없다", () => {
  const html = M.trendHtml({ siteMain: [{ site: "A현장", notice: "2026-01-10", product: "x", qty: 1, period: "" }], siteOther: [] });
  assert.ok(!/단가|공급가액|합계/.test(html));
});
