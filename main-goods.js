/* 메인자재 사용 배지 (타공법 비교 화면). 순수 계산 모듈.
 * - 메인자재 = 품목명에 써밋 페인트·우레탄·에폭시가 들어간 제품.
 * - 현장 사용은 시트 「판정」이 '메인자재 출고'이고 수량 칸에 제품명이 있을 때만 센다.
 *   회사명·현장명·브랜드 이름만 맞은 건은 세지 않는다.
 * - 2026년 자료만 쓴다. 담당자 확인 전 항목은 「안 씀」으로 표시하지 않는다.
 * - 금액(낙찰금액·단가·공급가액·합계)과 적요는 읽지도 저장하지도 않는다. 시트 호출 쪽에서 열을 고른다.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MainGoods = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var YEAR = '2026';
  var MAIN_RE = /써밋\s*(페인트|우레탄|에폭시)/;

  var META = {
    main: { label: '메인 사용', fg: '#166534', bg: '#DCFCE7' },
    bought: { label: '메인 구매만', fg: '#1E40AF', bg: '#DBEAFE' },
    other: { label: '다른 자재만', fg: '#9A3412', bg: '#FFEDD5' },
    none: { label: '출고 없음', fg: '#4B5563', bg: '#E5E7EB' }
  };
  var FILTERS = [
    { key: 'all', label: '전체' },
    { key: 'main', label: '메인 사용' },
    { key: 'bought', label: '구매만' },
    { key: 'other', label: '다른 자재만' },
    { key: 'none', label: '출고 없음' }
  ];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* CSV 한 줄씩 읽기 (따옴표 안의 쉼표·줄바꿈 처리) */
  function parseCsv(text) {
    var rows = [], row = [], field = '', i = 0, inQ = false;
    var s = String(text || '');
    if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
    while (i < s.length) {
      var ch = s[i];
      if (inQ) {
        if (ch === '"') {
          if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQ = false; i++; continue;
        }
        field += ch; i++; continue;
      }
      if (ch === '"') { inQ = true; i++; continue; }
      if (ch === ',') { row.push(field); field = ''; i++; continue; }
      if (ch === '\r') { i++; continue; }
      if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
      field += ch; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  /* 첫 줄을 머리글로 보고 객체 배열로 바꾼다. 빈 줄은 버린다. */
  function parseSheet(text) {
    var rows = parseCsv(text);
    if (!rows.length) return [];
    var headers = rows[0].map(function (x) { return String(x || '').trim(); });
    var out = [];
    rows.slice(1).forEach(function (line) {
      if (!line.some(function (c) { return String(c || '').trim() !== ''; })) return;
      var o = {};
      headers.forEach(function (k, c) { if (k) o[k] = line[c] == null ? '' : String(line[c]).trim(); });
      out.push(o);
    });
    return out;
  }

  function yearOf(s) {
    var m = String(s || '').match(/^(\d{4})/);
    return m ? m[1] : '';
  }

  function isMainProduct(text) {
    // 품목명(수량 칸)에 써밋 페인트·우레탄·에폭시가 들어가면 메인. 엠보·라이닝·바인더·코트·코팅·시트 등은 이름에 해당 제품명이 없으면 자연히 빠진다.
    return MAIN_RE.test(String(text || ''));
  }

  /* "써밋페인트 36" → "써밋페인트" */
  function mainLabelOf(text) {
    var m = String(text || '').match(MAIN_RE);
    return m ? '써밋' + m[1] : '';
  }

  /* 수량 칸 끝의 숫자 */
  function qtyOf(text) {
    var m = String(text || '').match(/([\d,]+)\s*$/);
    return m ? m[1] : '';
  }

  /* "POUR 써밋페인트 플러스 GR1070 [18LT]" → "써밋페인트 플러스 GR1070" (규격 괄호와 POUR 표기 제거) */
  function productName(text) {
    return String(text || '').replace(/\[[^\]]*\]/g, '').replace(/^\s*POUR\s*/i, '').replace(/\s+/g, ' ').trim();
  }

  function newEntry() {
    return { siteMain: [], siteOther: [], unconfirmed: 0, products: {} };
  }

  /* 회사명(정규화 키)별 2026년 자료 묶음을 만든다.
   * siteRows: 메인자재_낙찰대조 행, orderRows: 이카운트_메일수집 행, normalize: 회사명 정규화 함수 */
  function build(siteRows, orderRows, normalize) {
    var map = {};
    var get = function (name) {
      var k = normalize(name);
      if (!k) return null;
      if (!map[k]) map[k] = newEntry();
      return map[k];
    };
    (siteRows || []).forEach(function (r) {
      if (yearOf(r['공고일']) !== YEAR) return;
      var e = get(r['낙찰업체']);
      if (!e) return;
      var v = r['판정'] || '';
      if (v === '메인자재 출고') {
        if (!isMainProduct(r['메인자재_수량'])) return; // 브랜드 이름만 맞은 건은 버린다
        e.siteMain.push({ site: r['현장명'] || '', product: mainLabelOf(r['메인자재_수량']), qty: qtyOf(r['메인자재_수량']), period: r['출고기간'] || '' });
      } else if (v === '다른 자재만 출고') {
        e.siteOther.push({ site: r['현장명'] || '', noticeDate: r['공고일'] || '' });
      } else if (/확인 안 됨/.test(v)) {
        e.unconfirmed++;
      }
    });
    (orderRows || []).forEach(function (r) {
      if (yearOf(r['판매일자']) !== YEAR) return;
      var e = get(r['거래처명']);
      if (!e) return;
      var name = productName(r['품목명[규격]']);
      if (!name) return;
      var p = e.products[name] || (e.products[name] = { product: name, main: isMainProduct(r['품목명[규격]']), n: 0, last: '' });
      p.n++;
      if (r['판매일자'] > p.last) p.last = r['판매일자'];
    });
    return map;
  }

  /* 한 회사의 판정. 우선순위: 메인 사용 > 메인 구매만 > 다른 자재만 > 출고 없음 */
  function infoFor(map, companyName, normalize) {
    var e = map ? map[normalize(companyName)] : null;
    var empty = { key: 'none', siteMain: [], siteOther: [], unconfirmed: 0, products: [], mainSites: 0, mainProducts: 0, otherProducts: 0 };
    if (!e) return empty;
    var mainSiteNames = {};
    e.siteMain.forEach(function (s) { mainSiteNames[s.site] = true; });
    var mainSites = Object.keys(mainSiteNames).length;
    var prods = Object.keys(e.products).map(function (k) { return e.products[k]; })
      .sort(function (a, b) { return (b.n - a.n) || (a.product < b.product ? -1 : 1); });
    var mainProducts = prods.filter(function (p) { return p.main; });
    var otherProducts = prods.filter(function (p) { return !p.main; });
    var key = mainSites ? 'main' : mainProducts.length ? 'bought' : (otherProducts.length || e.siteOther.length) ? 'other' : 'none';
    return {
      key: key,
      siteMain: e.siteMain,
      siteOther: e.siteOther,
      unconfirmed: e.unconfirmed,
      products: prods,
      mainSites: mainSites,
      mainProducts: mainProducts.length,
      otherProducts: otherProducts.length
    };
  }

  function countRows(rows) {
    var c = { all: rows.length, main: 0, bought: 0, other: 0, none: 0 };
    rows.forEach(function (r) { if (r.goodsInfo) c[r.goodsInfo.key]++; });
    return c;
  }

  function filterRows(rows, key) {
    if (!key || key === 'all') return rows;
    return rows.filter(function (r) { return r.goodsInfo && r.goodsInfo.key === key; });
  }

  /* 메인자재 사용율: 메인 사용 현장 ÷ 그 업체가 출고받은 전체 현장(메인·다른 자재 합쳐 중복 없이) */
  function usageOf(info) {
    var main = {}, all = {};
    (info.siteMain || []).forEach(function (s) { main[s.site] = true; all[s.site] = true; });
    (info.siteOther || []).forEach(function (s) { all[s.site] = true; });
    var m = Object.keys(main).length, t = Object.keys(all).length;
    return { main: m, total: t, pct: t ? Math.round(m * 100 / t) : 0 };
  }
  function badgeText(info) {
    if (info.key === 'main') { var u = usageOf(info); return '메인 사용 ' + u.main + '/' + u.total + '현장 · ' + u.pct + '%'; }
    if (info.key === 'none' && info.unconfirmed) return '출고 없음 · 확인 전';
    return META[info.key].label;
  }

  /* 업체 행의 「많음」 칸 옆에 붙는 배지. 누르면 상세 팝업이 열린다.
     메인 사용 배지는 사용율만큼 연두색 막대가 채워져서 비율이 한눈에 보인다. */
  function badgeHtml(info, companyKey) {
    var m = META[info.key];
    var bg = m.bg;
    if (info.key === 'main') {
      var pct = usageOf(info).pct;
      bg = 'linear-gradient(90deg,#86EFAC ' + pct + '%,#DCFCE7 ' + pct + '%)';
    }
    return '<button type="button" class="mg-badge" data-mg-co="' + esc(companyKey) + '" ' +
      'style="border:0;border-radius:999px;padding:3px 9px;font-size:11.5px;font-weight:700;cursor:pointer;white-space:nowrap;color:' + m.fg + ';background:' + bg + '">' +
      esc(badgeText(info)) + '</button>';
  }

  function filterBarHtml(counts, active) {
    return '<div class="mg-filter" style="display:flex;flex-wrap:wrap;gap:6px;padding:10px 12px;border-bottom:1px solid #E5E7EB;background:#FAFBFD">' +
      FILTERS.map(function (f) {
        var on = f.key === (active || 'all');
        return '<button type="button" data-mg-filter="' + f.key + '" style="border:1px solid ' + (on ? '#14284B' : '#CBD5E1') +
          ';background:' + (on ? '#14284B' : '#fff') + ';color:' + (on ? '#fff' : '#334155') +
          ';border-radius:999px;padding:4px 11px;font-size:12px;font-weight:700;cursor:pointer">' +
          esc(f.label) + ' <span style="opacity:.85">' + (counts[f.key] || 0) + '</span></button>';
      }).join('') + '</div>';
  }

  function noteHtml() {
    return ' 메인자재 = 써밋 페인트·우레탄·에폭시가 들어간 제품, 기준은 2026년 자료입니다. ' +
      '「담당자 확인 전」 항목이 있을 수 있으며, 확인 전 건은 「안 씀」으로 보지 않습니다. 배지를 누르면 현장·품목 목록이 열립니다.';
  }

  function table(heads, rows) {
    var th = function (v) { return '<th style="padding:6px;text-align:left;color:#5B6B82;background:#F8FAFC;font-weight:700">' + esc(v) + '</th>'; };
    var td = function (v) { return '<td style="padding:6px;border-top:1px solid #E6ECF3;vertical-align:top">' + esc(v) + '</td>'; };
    return '<div style="max-height:340px;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr>' +
      heads.map(th).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr>' + r.map(td).join('') + '</tr>'; }).join('') +
      '</tbody></table></div>';
  }

  /* 배지 팝업 본문. 금액·단가·적요는 넣지 않는다. */
  function detailHtml(info) {
    var parts = [];
    parts.push('<div style="font-size:12px;line-height:1.6;color:#7C2D12;background:#FFF7ED;border:1px solid #FED7AA;border-radius:8px;padding:8px 10px;margin-bottom:10px">' +
      '「담당자 확인 전」 자료가 포함될 수 있습니다. 확인 전 건은 「안 씀」으로 보지 않습니다.' +
      (info.unconfirmed ? ' (확인 전 현장 ' + info.unconfirmed + '곳)' : '') + '</div>');
    if (info.siteMain.length) {
      parts.push('<div style="font-weight:700;margin:6px 0">메인 사용 현장 ' + info.mainSites + '곳 (' + info.siteMain.length + '건)</div>' +
        table(['현장명', '메인자재', '수량', '출고 기간'], info.siteMain.map(function (s) {
          return [s.site, s.product, s.qty, s.period];
        })));
    }
    var mainProds = info.products.filter(function (p) { return p.main; });
    if (mainProds.length) {
      parts.push('<div style="font-weight:700;margin:12px 0 6px">메인 제품 구매 (2026년)</div>' +
        table(['제품', '판매 건수', '최근 판매일'], mainProds.map(function (p) { return [p.product, p.n, p.last]; })));
    }
    if (info.siteOther.length) {
      parts.push('<div style="font-weight:700;margin:12px 0 6px">다른 자재 현장 (' + info.siteOther.length + '건)</div>' +
        table(['현장명', '공고일'], info.siteOther.slice(0, 200).map(function (s) { return [s.site, s.noticeDate]; })));
    }
    var others = info.products.filter(function (p) { return !p.main; });
    if (others.length) {
      parts.push('<div style="font-weight:700;margin:12px 0 6px">다른 제품 구매 (2026년, ' + others.length + '종)</div>' +
        table(['제품', '판매 건수', '최근 판매일'], others.slice(0, 100).map(function (p) { return [p.product, p.n, p.last]; })));
    }
    if (!parts.length || (!info.siteMain.length && !info.products.length && !info.siteOther.length)) {
      parts.push('<div class="bu-empty">2026년 메인자재 관련 자료가 없습니다.</div>');
    }
    return parts.join('');
  }

  return {
    YEAR: YEAR,
    FILTERS: FILTERS,
    MAIN_RE: MAIN_RE,
    esc: esc,
    parseCsv: parseCsv,
    parseSheet: parseSheet,
    isMainProduct: isMainProduct,
    productName: productName,
    build: build,
    infoFor: infoFor,
    countRows: countRows,
    filterRows: filterRows,
    badgeText: badgeText,
    badgeHtml: badgeHtml,
    filterBarHtml: filterBarHtml,
    noteHtml: noteHtml,
    detailHtml: detailHtml
  };
}));
