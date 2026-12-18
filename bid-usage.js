/* 협력사 타공법 이용 현황 (순수 함수, UI 와 분리)
 * 데이터: 구글 시트 "분석_낙찰상세" 탭 CSV (읽기 전용, 호출측이 가져옴).
 * - 협력사명은 표기가 달라질 수 있어(㈜ / (주) / 주식회사 / 공백) 정규화한 뒤 비교한다.
 * - 공법은 "공고상 공법구분" 열로 나눈다. "실제 적용 공법"은 대부분 미확인이라 쓰지 않는다.
 * - 원본 데이터는 바꾸지 않는다. 결과는 새 객체로 돌려준다. */
(function (root) {
  'use strict';

  var COL = {
    bidNo: '입찰번호', partner: '협력사명', list: '명단구분', site: '현장명', noticeDate: '공고일',
    amount: '낙찰금액', work: '공종', method: '공고상 공법구분', siteName: '공고명',
    owner: '공법 보유사', methodName: '공법명'
  };

  /* RFC 4180 수준의 CSV 파서: 따옴표 안의 쉼표·줄바꿈·"" 이스케이프를 처리한다. */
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

  /* 머리글 행을 찾아 객체 배열로 바꾼다. 첫 칸이 '입찰번호'인 행을 머리글로 본다. */
  function toObjects(rows) {
    var h = -1;
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim() === COL.bidNo) { h = i; break; }
    }
    if (h < 0) return { ok: false, error: 'header_not_found', items: [] };
    var headers = rows[h].map(function (x) { return String(x || '').trim(); });
    var items = [];
    for (var r = h + 1; r < rows.length; r++) {
      var line = rows[r];
      if (!line.some(function (c) { return String(c || '').trim() !== ''; })) continue;
      var o = {};
      headers.forEach(function (k, c) { if (k) o[k] = line[c] == null ? '' : String(line[c]).trim(); });
      items.push(o);
    }
    return { ok: true, items: items };
  }

  /* 회사명 정규화: 공백·괄호 표기·주식회사 표기를 없애고 소문자로 맞춘다. */
  function normalizeName(name) {
    return String(name || '')
      .replace(/\s+/g, '')
      .replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, '')
      .replace(/[()]/g, '')
      .toLowerCase();
  }

  /* 공고상 공법구분 → 분류. 판정 순서: 타공법 > 복수 > POUR > 미확인 */
  function classifyMethod(text) {
    var t = String(text || '');
    if (/타/.test(t)) return 'OTHER'; // "타공법 단독", "복수: POUR+타(...)" 모두 타공법 이용이 있는 건
    if (/복수/.test(t)) return 'MIXED';
    if (/POUR/i.test(t) && !/미확인/.test(t)) return 'POUR';
    return 'UNKNOWN';
  }

  function toNumber(v) {
    var n = Number(String(v || '').replace(/[,\s원]/g, ''));
    return Number.isFinite(n) ? n : 0;
  }

  /* 협력사 한 곳의 이용 현황. 최근 공고일 순으로 정렬한다. */
  function usageForPartner(items, companyName) {
    var key = normalizeName(companyName);
    var out = { key: key, total: 0, other: [], mixed: [], pour: [], unknown: [], otherAmount: 0 };
    if (!key) return out;
    (items || []).forEach(function (it) {
      if (normalizeName(it[COL.partner]) !== key) return;
      out.total++;
      var rec = {
        noticeDate: it[COL.noticeDate] || '', site: it[COL.site] || '', work: it[COL.work] || '',
        amount: toNumber(it[COL.amount]), method: it[COL.method] || '', list: it[COL.list] || '',
        owner: it[COL.owner] || '', methodName: it[COL.methodName] || ''
      };
      var c = classifyMethod(rec.method);
      if (c === 'OTHER') { out.other.push(rec); out.otherAmount += rec.amount; }
      else if (c === 'MIXED') out.mixed.push(rec);
      else if (c === 'POUR') out.pour.push(rec);
      else out.unknown.push(rec);
    });
    var byDateDesc = function (a, b) { return String(b.noticeDate).localeCompare(String(a.noticeDate)); };
    out.other.sort(byDateDesc); out.mixed.sort(byDateDesc); out.pour.sort(byDateDesc); out.unknown.sort(byDateDesc);
    return out;
  }

  /* 비교 기준 (담당자 확정 전 기본값, 건수 기준). 숫자를 바꾸면 여기만 고친다.
   타공법 건수 ÷ POUR 건수: 1.5 이상 → 많음, 0.67 이하 → 적음, 그 사이 → 평균. */
  var RATIO_MORE = 1.5;
  var RATIO_LESS = 0.67;

  /* 분석_협력사종합 탭 CSV → 정규화한 업체명별 건수 {pour, other, mixed} */
  function parseSummary(text) {
    var rows = parseCsv(text);
    var h = -1;
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim() === '협력사명') { h = i; break; }
    }
    var map = {};
    if (h < 0) return { ok: false, error: 'header_not_found', map: map };
    var head = rows[h].map(function (x) { return String(x || '').trim(); });
    var col = function (name) { return head.indexOf(name); };
    var cP = col('POUR단독 건'), cO = col('타공법단독 건'), cM = col('복수 건');
    var cPA = col('POUR단독 금액'), cOA = col('타공법단독 금액');
    for (var r = h + 1; r < rows.length; r++) {
      var line = rows[r];
      var key = normalizeName(line[0]);
      if (!key) continue;
      var m = map[key] || (map[key] = { pour: 0, other: 0, mixed: 0, pourAmt: 0, otherAmt: 0 });
      m.pour += toNumber(line[cP]);
      m.other += toNumber(line[cO]);
      m.mixed += toNumber(line[cM]);
      m.pourAmt += toNumber(line[cPA]);
      m.otherAmt += toNumber(line[cOA]);
    }
    return { ok: true, map: map };
  }

  /* POUR 건수와 타공법 건수로 "많음/적음/평균/실적 없음"을 정한다. */
  function compareLabel(pour, other) {
    if (!pour && !other) return { key: 'none', label: '실적 없음' };
    if (!pour) return { key: 'more', label: '많음' };
    var ratio = other / pour;
    if (ratio >= RATIO_MORE) return { key: 'more', label: '많음' };
    if (ratio <= RATIO_LESS) return { key: 'less', label: '적음' };
    return { key: 'avg', label: '평균' };
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* 협약진행 탭에 넣을 HTML. 데이터가 없으면 안내 문구만 낸다. */
  function buildSectionHtml(u, opts) {
    var o = opts || {};
    if (o.loading) return '<div class="bu-sec"><div class="bu-title">타공법 이용 현황</div><div class="bu-empty">불러오는 중…</div></div>';
    if (o.error) return '<div class="bu-sec"><div class="bu-title">타공법 이용 현황</div><div class="bu-empty">낙찰 자료를 불러오지 못했습니다 (' + esc(o.error) + ')</div></div>';
    if (!u || u.total === 0) {
      return '<div class="bu-sec"><div class="bu-title">타공법 이용 현황</div><div class="bu-empty">낙찰 기록에서 이 업체를 찾지 못했습니다. 업체명 표기를 확인하세요.</div></div>';
    }
    var money = function (n) { return n ? (n / 100000000).toFixed(2).replace(/\.?0+$/, '') + '억' : '0원'; };
    var rowsHtml = function (list) {
      return list.slice(0, 20).map(function (r) {
        return '<tr><td>' + esc(r.noticeDate) + '</td><td>' + esc(r.site) + '</td><td>' + esc(r.work) +
          '</td><td class="bu-num">' + esc(money(r.amount)) + '</td><td>' + esc(r.method) + '</td></tr>';
      }).join('');
    };
    var table = function (list) {
      return '<table class="bu-table"><thead><tr><th>공고일</th><th>현장명</th><th>공종</th><th>낙찰금액</th><th>공고상 공법</th></tr></thead><tbody>' +
        rowsHtml(list) + '</tbody></table>' + (list.length > 20 ? '<div class="bu-note">최근 20건만 표시</div>' : '');
    };
    var summary = '<div class="bu-summary">' +
      '<span class="bu-chip is-other">타공법 ' + u.other.length + '건</span>' +
      '<span class="bu-chip is-mixed">복수 ' + u.mixed.length + '건</span>' +
      '<span class="bu-chip is-pour">POUR ' + u.pour.length + '건</span>' +
      '<span class="bu-chip is-unknown">미확인 ' + u.unknown.length + '건</span>' +
      '</div>';
    var body = u.other.length ? table(u.other) : '<div class="bu-empty">확인된 타공법 낙찰 기록이 없습니다.</div>';
    var note = '<div class="bu-note">공법이 "미확인"인 ' + u.unknown.length + '건은 공고문이 연결되지 않아 판단할 수 없습니다. 없음이 아니라 확인되지 않음입니다.</div>';
    var cmp = '';
    if (o.compare) {
      var c = o.compare; // {label, key, pour, other}
      cmp = '<div class="bu-compare is-' + esc(c.key) + '"><b>타공법 이용 ' + esc(c.label) + '</b>' +
        '<span class="bu-cmp-sub">우리 POUR ' + c.pour + '건 · 타공법 ' + c.other + '건</span></div>' +
        '<div class="bu-note">집계가 아직 일부만 모인 상태입니다. 0건은 실적 없음이 확정된 것이 아닙니다.</div>';
    }
    return '<div class="bu-sec"><div class="bu-title">타공법 이용 현황 <span class="bu-sub">(시트 기준, 최근순)</span></div>' +
      cmp + summary + body + note + '</div>';
  }

  /* 목록에서 가장 많이 나온 값 하나. list: 문자열 배열. 반환 {name, n, total} 또는 null (동률이면 먼저 나온 값). */
  function topOf(list) {
    var m = new Map(), order = [], total = 0;
    (list || []).forEach(function (s) {
      if (!s) return;
      total++;
      if (!m.has(s)) { m.set(s, 0); order.push(s); }
      m.set(s, m.get(s) + 1);
    });
    var best = null;
    order.forEach(function (s) { if (!best || m.get(s) > best.n) best = { name: s, n: m.get(s) }; });
    return best ? { name: best.name, n: best.n, total: total } : null;
  }

  /* 목록에서 많이 나온 값 상위 k개. 반환 [{name, n}]. */
  function topNOf(list, k) {
    var m = new Map();
    (list || []).forEach(function (s) { if (s) m.set(s, (m.get(s) || 0) + 1); });
    return Array.from(m.entries()).map(function (e) { return { name: e[0], n: e[1] }; })
      .sort(function (a, b) { return b.n - a.n; }).slice(0, k || 2);
  }

  /* 업체 한 곳의 타공법 낙찰 프로필: 최다 공종 + 타사(공법 보유사) 상위 2곳. items: 낙찰상세 행 배열. */
  function otherProfile(items, companyName) {
    var key = normalizeName(companyName);
    var cats = [], owners = [];
    (items || []).forEach(function (it) {
      if (normalizeName(it[COL.partner]) !== key) return;
      if (classifyMethod(it[COL.method]) !== 'OTHER') return;
      cats.push(String(it[COL.work] || '').trim());
      var o = String(it[COL.owner] || '').trim();
      if (o) owners.push(o);
    });
    return { cat: topOf(cats), owners: topNOf(owners, 2) };
  }

  /* 업체 한 곳의 연도별 타공법 낙찰 요약. 공고일의 연도가 year인 행만 센다 (타공법 이용 = classifyMethod OTHER, 팝업과 같은 기준).
   * 반환 {n, amount, cat, owners}: n 건수, amount 낙찰금액 합계, cat 최다 공종(topOf), owners 타사 상위 2곳(topNOf). */
  function methodForYear(items, companyName, year, cls) {
    var key = normalizeName(companyName);
    var y = String(year);
    var n = 0, amount = 0, cats = [], owners = [], list = [];
    (items || []).forEach(function (it) {
      if (normalizeName(it[COL.partner]) !== key) return;
      if (String(it[COL.noticeDate] || '').slice(0, 4) !== y) return;
      if (classifyMethod(it[COL.method]) !== cls) return;
      n++;
      var amt = toNumber(it[COL.amount]);
      amount += amt;
      cats.push(String(it[COL.work] || '').trim());
      var o = String(it[COL.owner] || '').trim();
      if (o) owners.push(o);
      list.push({ noticeDate: String(it[COL.noticeDate] || ''), site: String(it[COL.site] || ''), work: String(it[COL.work] || ''),
        amount: amt, owner: o, methodName: String(it[COL.methodName] || '') });
    });
    list.sort(function (a, b) { return b.noticeDate.localeCompare(a.noticeDate); });
    return { n: n, amount: amount, cat: topOf(cats), owners: topNOf(owners, 2), list: list };
  }

  /* 타공법 건 요약 (연도별). 팝업과 같은 기준: 타공법 단독 + 복수(타공 포함). */
  function otherForYear(items, companyName, year) {
    return methodForYear(items, companyName, year, 'OTHER');
  }

  /* POUR 단독 건 요약 (연도별). 공종은 이 POUR 낙찰 행들의 공종. */
  function pourForYear(items, companyName, year) {
    return methodForYear(items, companyName, year, 'POUR');
  }

  /* 업체별 비교 표. rows: [{name, pour, pourAmt, other, otherAmt, key, label, pourCat, otherCat, owners}]
   * pourCat/otherCat: topOf 결과(또는 null), owners: topNOf 결과 배열(또는 빈 배열). 없으면 '—'. */
  function buildCompareTableHtml(rows) {
    var money = function (n) { return n ? (n / 100000000).toFixed(2).replace(/\.?0+$/, '') + '억' : '0원'; };
    if (!rows || !rows.length) return '<div class="bu-empty">표시할 업체가 없습니다.</div>';
    /* 좌우 색 탭(막대)은 같은 눈금: 전체 최대 건수를 100%로 본다. 탭 안에는 메인 공종과 건수를 넣으므로 최소 폭 96px을 둔다. */
    var max = 0;
    rows.forEach(function (r) { max = Math.max(max, r.pour || 0, r.other || 0); });
    var tabW = function (n) {
      if (!n || !max) return '96px';
      return 'max(96px, ' + ((n / max) * 100).toFixed(2) + '%)';
    };
    var GRID = 'display:grid;grid-template-columns:170px minmax(200px,1fr) minmax(200px,1fr) 190px;align-items:center;';
    var LEFT = 'border-right:2px solid #CBD5E1;';
    var td = function (v, extra) { return '<td style="padding:6px;border-top:1px solid #E6ECF3;vertical-align:top;' + (extra || '') + '">' + v + '</td>'; };
    var th = function (v) { return '<th style="padding:6px;text-align:left;color:#5B6B82;background:#F8FAFC;position:sticky;top:0">' + v + '</th>'; };
    /* 펼친 상세: 해당 연도(2026) 낙찰 건 목록 */
    var listTable = function (list, isOther) {
      if (!list || !list.length) return '<div class="bu-empty">해당 건이 없습니다.</div>';
      var heads = ['공고일', '현장명', '공종', '낙찰금액'].concat(isOther ? ['공법 보유사', '공법명'] : []);
      var trs = list.map(function (x) {
        return '<tr>' + td(esc(x.noticeDate)) + td(esc(x.site)) + td(esc(x.work)) +
          td(esc(money(x.amount)), 'text-align:right;font-variant-numeric:tabular-nums') +
          (isOther ? td(esc(x.owner || '—')) + td(esc(x.methodName || '—')) : '') + '</tr>';
      }).join('');
      return '<div style="max-height:320px;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr>' +
        heads.map(th).join('') + '</tr></thead><tbody>' + trs + '</tbody></table></div>';
    };
    /* 색 탭: 파랑(우리 POUR)·주황(타공). 안에 메인 공종과 건수를 넣는다. */
    var tab = function (kind, c, n) {
      var bg = kind === 'pour' ? '#2563EB' : '#E8590C';
      var text = c ? esc(c.name) + ' ' + c.n + '건' : '—';
      return '<div style="height:26px;width:' + tabW(n) + ';max-width:100%;box-sizing:border-box;background:' + bg +
        ';color:#fff;border-radius:6px;padding:0 10px;display:flex;align-items:center;font-size:12px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
        text + '</div>';
    };
    var head = '<div style="' + GRID + 'background:#F3F4F6;font-size:12px;font-weight:700;color:#374151">' +
      '<div style="padding:9px 12px">업체명 · 비교</div>' +
      '<div style="padding:9px 12px;text-align:right;color:#1D4ED8;' + LEFT + '">← 우리 POUR 시공실적 · 메인 공종</div>' +
      '<div style="padding:9px 12px;color:#B4480A">타공법 실적 · 메인 공종 →</div>' +
      '<div style="padding:9px 12px">타사 (공법 보유사)</div></div>';
    var body = rows.map(function (r) {
      var name = '<div style="padding:10px 12px"><div style="font-weight:700;font-size:13px">' + esc(r.name) + '</div>' +
        '<div style="margin-top:4px;display:flex;flex-wrap:wrap;gap:4px;align-items:center"><span class="bu-chip is-' + esc(r.key) + '">' + esc(r.label) + '</span>' + (r.badgeHtml || '') + '</div></div>';
      /* 우리 POUR: 오른쪽 정렬, 가운데 선 쪽에 탭이 붙는다. */
      var pourSide = '<div style="padding:10px 12px;display:flex;flex-direction:column;align-items:flex-end;gap:5px;' + LEFT + '">' +
        '<span style="font-size:12px;color:#1D4ED8;font-weight:700;font-variant-numeric:tabular-nums">' + r.pour + '건 · ' + esc(money(r.pourAmt)) + '</span>' +
        tab('pour', r.pourCat, r.pour) + '</div>';
      /* 타공법: 왼쪽 정렬, 가운데 선에서 탭이 시작한다. */
      var otherSide = '<div style="padding:10px 12px;display:flex;flex-direction:column;align-items:flex-start;gap:5px">' +
        '<span style="font-size:12px;color:#B4480A;font-weight:700;font-variant-numeric:tabular-nums">' + r.other + '건 · ' + esc(money(r.otherAmt)) + '</span>' +
        tab('other', r.otherCat, r.other) + '</div>';
      var owners = '<div style="padding:10px 12px;font-size:12px;line-height:1.6;color:#4B5563">' +
        ((r.owners && r.owners.length) ? r.owners.map(function (o) { return '<div>' + esc(o.name) + ' <span class="bu-cnt">' + o.n + '건</span></div>'; }).join('') : '—') + '</div>';
      var detail = '<div style="padding:12px 14px;background:#FAFBFD;border-top:1px solid #E5E7EB">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:linear-gradient(135deg,#14284B,#24497F);color:#fff;border-radius:10px;padding:10px 14px;margin-bottom:12px;box-shadow:0 2px 6px rgba(20,40,75,.18)">' +
        '<span style="font-weight:800;font-size:15px;letter-spacing:-.01em">' + esc(r.name) + '</span>' +
        '<span style="font-size:11.5px;font-weight:600;opacity:.85">2026년 낙찰 상세 · 우리 POUR vs 타공법</span></div>' +
        '<div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:12px">' +
        '<div style="min-width:0;border:2px solid #2563EB;border-radius:10px;padding:10px;background:#fff"><div style="font-weight:700;color:#1D4ED8;margin-bottom:6px">우리 POUR · 2026년 ' + ((r.pourList || []).length) + '건</div>' + listTable(r.pourList, false) + '</div>' +
        '<div style="min-width:0;border:2px solid #E8590C;border-radius:10px;padding:10px;background:#fff"><div style="font-weight:700;color:#B4480A;margin-bottom:6px">타공법 · 2026년 ' + ((r.otherList || []).length) + '건</div>' + listTable(r.otherList, true) + '</div></div></div>';
      return '<details class="bu-cmp-row" style="border-top:1px solid #E5E7EB"><summary style="list-style:none;cursor:pointer">' +
        '<div style="' + GRID + 'font-size:13px">' + name + pourSide + otherSide + owners + '</div></summary>' + detail + '</details>';
    }).join('');
    /* 펼침 표시(▶) 숨김, 행에 마우스를 올리면 배경 */
    var style = '<style>.bu-cmp-row>summary::-webkit-details-marker{display:none}.bu-cmp-row>summary:hover{background:#F8FAFC}.bu-cmp-row>summary:focus-visible{outline:2px solid #2563EB;outline-offset:-2px}</style>';
    /* 좁은 화면에서는 가로로 밀어서 본다. 표 자체는 최소 폭을 지킨다. */
    return style + '<div style="overflow-x:auto;-webkit-overflow-scrolling:touch">' +
      '<div class="bu-cmp-table" style="min-width:820px;border:1px solid #E5E7EB;border-radius:10px;overflow:hidden;background:#fff">' +
      head + body + '</div></div>';
  }

  /* 현장명 비교용 표기 정리: 공백·괄호·구두점, 끝의 "아파트"를 없애고 소문자로. */
  function normSite(name) {
    return String(name || '').replace(/\s+/g, '').replace(/[()\[\]·\-_.,]/g, '')
      .replace(/아파트$/, '').toLowerCase();
  }

  /* 시공실적 한 건(업체 + 현장명)에 맞는 낙찰 기록을 찾는다. 같은 업체 행 중 현장명이 같거나 한쪽이 다른 쪽을 포함하면 맞다고 본다.
   * 여러 건이면 공고일이 최근인 것을 best로 고르고 count로 전체 건수를 돌려준다. 없으면 null. */
  function findAwardForSite(items, companyName, siteName) {
    var key = normalizeName(companyName);
    var s = normSite(siteName);
    if (!key || s.length < 2) return null;
    var hits = [];
    (items || []).forEach(function (it) {
      if (normalizeName(it[COL.partner]) !== key) return;
      var t = normSite(it[COL.site]);
      if (!t) return;
      var same = t === s || (t.length >= 4 && s.length >= 4 && (t.indexOf(s) >= 0 || s.indexOf(t) >= 0));
      if (!same) return;
      hits.push({ amount: toNumber(it[COL.amount]), site: it[COL.site] || '', noticeDate: it[COL.noticeDate] || '', work: it[COL.work] || '' });
    });
    if (!hits.length) return null;
    hits.sort(function (a, b) { return String(b.noticeDate).localeCompare(String(a.noticeDate)); });
    return { best: hits[0], count: hits.length, all: hits };
  }

  /* 타공법 낙찰 현장 목록 (토탈창 팝업용). u: usageForPartner 결과. 최근순, 전부 표시. */
  function buildOtherSitesHtml(u) {
    var money = function (n) { return n ? (n / 100000000).toFixed(2).replace(/\.?0+$/, '') + '억' : '0원'; };
    if (!u || !u.other || !u.other.length) {
      return '<div class="bu-empty">확인된 타공법 낙찰 기록이 없습니다.</div>';
    }
    /* 아파트명(현장명)은 빼고, 타사(공법 보유사)와 공법명을 보여준다. 보유사 정보가 없는 행은 '—'. */
    var rows = u.other.map(function (r) {
      return '<tr><td>' + esc(r.noticeDate) + '</td><td>' + esc(r.work) +
        '</td><td>' + esc(r.owner || '—') + '</td><td>' + esc(r.methodName || '—') +
        '</td><td class="bu-num">' + esc(money(r.amount)) + '</td></tr>';
    }).join('');
    return '<div class="bu-summary"><span class="bu-chip is-other">타공법 ' + u.other.length + '건</span>' +
      '<span class="bu-chip is-unknown">낙찰 합계 ' + esc(money(u.otherAmount)) + '</span></div>' +
      '<table class="bu-table"><thead><tr><th>공고일</th><th>공종</th><th>공법명</th><th>공법 내용</th><th>낙찰금액</th></tr></thead><tbody>' +
      rows + '</tbody></table>';
  }

  var api = { COL: COL, RATIO_MORE: RATIO_MORE, RATIO_LESS: RATIO_LESS, parseCsv: parseCsv, toObjects: toObjects,
    normalizeName: normalizeName, classifyMethod: classifyMethod, usageForPartner: usageForPartner,
    parseSummary: parseSummary, compareLabel: compareLabel, buildSectionHtml: buildSectionHtml,
    buildCompareTableHtml: buildCompareTableHtml, buildOtherSitesHtml: buildOtherSitesHtml,
    topOf: topOf, topNOf: topNOf, otherProfile: otherProfile, otherForYear: otherForYear, pourForYear: pourForYear,
    normSite: normSite, findAwardForSite: findAwardForSite };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BidUsage = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
