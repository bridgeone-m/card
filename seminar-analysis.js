/* 찾아가는 세미나 효과 분석 — 순수 계산 엔진 (화면·네트워크·저장소 없음).
 * 브라우저에서는 window.SeminarAnalysis, Node 테스트에서는 module.exports 로 쓴다.
 *
 * 원칙
 *  - 세미나 참석 기록은 L2/L3 활동이 아니다. 활동은 원장 행(mapLedgerEvents)에서만 만든다.
 *  - 원장 통합ID(= 업체 code)로 연결되지 않거나 중복인 업체는 임의로 묶지 않고 "미확인"으로 목록화한다.
 *    미확인 업체는 분모에서 빼며, 비활성 업체로 판정하지 않는다.
 *  - 데이터 문제는 고치지 않고 issues 로 남긴다.
 *  - 공식 KPI(b2b-kpi-*.js)는 호출하지도, 바꾸지도 않는다. 모든 기준일은 KST 달력일(YYYY-MM-DD)이다.
 */
(function (root) {
  'use strict';

  var DAY_MS = 86400000;
  var KST_MS = 9 * 3600000;
  var WINDOW_OPTIONS = [30, 60, 90, 180, 365];
  var DEFAULT_WINDOW = 90;
  var SMALL_SAMPLE = 10;
  var ATTEND = '참석';
  var ABSENT = '미참석';
  var ATTEND_STATUSES = ['참석', '미참석', '방문 예정', '보류', '미확정'];
  var CATEGORY = { NEW: '신규 활성', KEPT: '기존 활성 유지', TURNED: '비활성 전환', PERSIST: '지속 비활성' };
  var METRIC = '찾아가는 세미나 전용 분석 지표 (기존 KPI와 별개, 공식 KPI 값 아님)';
  var RE_YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
  var RE_DOT = /^(\d{4})([.\/])(\d{1,2})\2(\d{1,2})$/;
  var RE_DT = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}(?::?\d{2})?)$/i;
  var RE_DT_NOZONE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
  var CONSULT_RE = /컨설팅/;
  var L3_RE = /L3/;
  var SEMINAR_RE = /세미나|seminar/i;
  // 데이터 문제로 제외된 행(취소·삭제·세미나 방문은 데이터 문제가 아니므로 뺀다).
  var DATA_REASONS = ['invalid_flag', 'bad_date', 'no_site', 'no_trade'];

  // ---------- 작은 유틸 ----------
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function ymd(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }
  function ymdFromMs(ms) { var d = new Date(ms); return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); }
  function ymdOfDay(n) { return ymdFromMs(n * DAY_MS); }
  function dayNum(s) { var m = RE_YMD.exec(s || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS : NaN; }
  function validCal(y, m, d) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    var t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }
  function uniq(list) {
    var seen = Object.create(null), out = [];
    list.forEach(function (x) { if (!seen[x]) { seen[x] = true; out.push(x); } });
    return out;
  }
  function plain(map) {
    var o = {};
    Object.keys(map).forEach(function (k) { o[k] = map[k]; });
    return o;
  }
  function rate(n, d) { return d > 0 ? n / d : null; }
  function diffOrNull(a, b) {
    return a === null || b === null || a === undefined || b === undefined ? null : a - b;
  }
  function sumOf(list, fn) { return list.reduce(function (s, x) { return s + fn(x); }, 0); }
  function countType(list, type) { return list.filter(function (i) { return i.type === type; }).length; }
  function hasField(row, name) { return Object.prototype.hasOwnProperty.call(row, name); }

  // ---------- 1. 날짜: KST 달력일로 정규화 ----------
  /* 입력: 'YYYY-MM-DD', 'YYYY.MM.DD', 'YYYY/M/D', 시간대가 있는 ISO 시각(Z 또는 ±HH:MM).
   * 시간대가 있는 시각은 먼저 KST(+09:00)로 바꾼 뒤 날짜만 취한다(글자 자르기 금지).
   * 반환: { date: 'YYYY-MM-DD' | null, reason: null | 사유 }. 시간대 없는 시각은 추정하지 않고 실패로 둔다. */
  function normalizeKstDate(value) {
    var s = str(value);
    if (!s) return { date: null, reason: 'empty' };
    var m = RE_YMD.exec(s);
    if (m) return validCal(+m[1], +m[2], +m[3]) ? { date: s, reason: null } : { date: null, reason: 'invalid_calendar_date' };
    m = RE_DOT.exec(s);
    if (m) {
      var y0 = +m[1], mo0 = +m[3], d0 = +m[4];
      if (!validCal(y0, mo0, d0)) return { date: null, reason: 'invalid_calendar_date' };
      return { date: ymd(y0, mo0, d0), reason: null };
    }
    m = RE_DT.exec(s);
    if (m) {
      var Y = +m[1], Mo = +m[2], D = +m[3], h = +m[4], mi = +m[5], se = m[6] ? +m[6] : 0;
      if (!validCal(Y, Mo, D) || h > 23 || mi > 59 || se > 59) return { date: null, reason: 'invalid_calendar_date' };
      var z = m[7], offMin = 0;
      if (z.toUpperCase() !== 'Z') {
        var sign = z.charAt(0) === '-' ? -1 : 1;
        var digits = z.slice(1).replace(':', '');
        var oh = +digits.slice(0, 2), om = digits.length >= 4 ? +digits.slice(2, 4) : 0;
        if (oh > 14 || om > 59) return { date: null, reason: 'bad_offset' };
        offMin = sign * (oh * 60 + om);
      }
      var utcMs = Date.UTC(Y, Mo - 1, D, h, mi, se) - offMin * 60000;
      return { date: ymdFromMs(utcMs + KST_MS), reason: null };
    }
    if (RE_DT_NOZONE.test(s)) return { date: null, reason: 'no_timezone' };
    return { date: null, reason: 'unsupported_format' };
  }

  // ---------- 키 정규화 (검사 전용: 실제 연결에는 쓰지 않는다) ----------
  // 단지키: 전각·대소문자·앞뒤/중간 공백만 정리. 법인표기 제거나 이름 기준 병합은 하지 않는다.
  function siteKeyNorm(s) { return str(s).normalize('NFKC').toLowerCase().replace(/\s+/g, ''); }
  // 공종키: 전각·대소문자·공백 정리 후 구분자(+ / , ·)로 나눠 정렬. "도배+장판" = "장판+도배".
  function tradeKeyNorm(s) {
    return str(s).normalize('NFKC').toLowerCase().split(/[+\/,·]/)
      .map(function (x) { return x.replace(/\s+/g, ''); }).filter(Boolean).sort().join('+');
  }
  // 정규화 후 같아지는 서로 다른 원문 키 묶음(2개 이상만). 키 문자열만 돌려준다.
  function collisionGroups(keys, normFn) {
    var seen = Object.create(null), groups = Object.create(null);
    keys.forEach(function (raw) {
      var k = str(raw);
      if (!k || seen[k]) return;
      seen[k] = true;
      var n = normFn(k);
      (groups[n] = groups[n] || []).push(k);
    });
    return Object.keys(groups).filter(function (n) { return groups[n].length > 1; }).map(function (n) { return groups[n].slice(); });
  }

  // ---------- 2. 업체 색인 (co.id ↔ co.code) ----------
  /* 입력: [{id, code, masterCode?, name?, deletedAt?, terminated?, agreementStatus?}]
   * 출력: { byCode, byId, issues, companyCount }
   *  - byCode[code] = { companyId, companyIds, status: 'ok'|'duplicate_code'|'duplicate_id'|'id_multi_code' }
   *  - byId[id]     = { code, duplicate, multiCode, deleted, terminated }
   * 누락·중복·불일치는 고치지 않고 issues 에 남긴다. masterCode 로 대신 묶지 않는다. */
  function buildCompanyIndex(companies) {
    var list = Array.isArray(companies) ? companies : [];
    var issues = [], rowsById = Object.create(null), idsByCode = Object.create(null);
    list.forEach(function (c, i) {
      var id = str(c && c.id), code = str(c && c.code), master = str(c && c.masterCode);
      if (!id) { issues.push({ type: 'no_id', index: i }); return; }
      (rowsById[id] = rowsById[id] || []).push({
        code: code,
        deleted: !!(c && c.deletedAt),
        terminated: !!(c && (c.terminated === true || c.agreementStatus === 'terminated'))
      });
      if (!code) {
        issues.push({ type: 'no_code', companyId: id });
      } else {
        (idsByCode[code] = idsByCode[code] || []).push(id);
        if (master && master !== code) issues.push({ type: 'code_master_mismatch', severity: 'info', companyId: id });
      }
    });

    var byId = Object.create(null), byCode = Object.create(null);
    Object.keys(rowsById).forEach(function (id) {
      var rows = rowsById[id];
      var codes = uniq(rows.map(function (r) { return r.code; }).filter(Boolean));
      if (rows.length > 1) issues.push({ type: 'duplicate_id', companyId: id, rowCount: rows.length });
      if (codes.length > 1) issues.push({ type: 'id_multi_code', companyId: id, codes: codes });
      byId[id] = {
        code: codes.length === 1 ? codes[0] : null,
        duplicate: rows.length > 1,
        multiCode: codes.length > 1,
        deleted: rows.some(function (r) { return r.deleted; }),
        terminated: rows.some(function (r) { return r.terminated; })
      };
    });
    Object.keys(idsByCode).forEach(function (code) {
      var ids = uniq(idsByCode[code]);
      var entry = { companyId: null, companyIds: ids, status: 'ok' };
      if (ids.length > 1) {
        entry.status = 'duplicate_code';
        issues.push({ type: 'duplicate_code', code: code, companyIds: ids });
      } else {
        entry.companyId = ids[0];
        if (byId[ids[0]].multiCode) entry.status = 'id_multi_code';
        else if (byId[ids[0]].duplicate) entry.status = 'duplicate_id';
      }
      byCode[code] = entry;
    });
    return { byCode: byCode, byId: byId, issues: issues, companyCount: list.length };
  }

  // ---------- 3. 원장 행 → L2/L3 활동 ----------
  // 시간KPI유효: 기존 b2b-kpi-chain.js 와 같은 판정 — String(값).toLowerCase() === 'true' (대소문자 무시, 공백은 다르게 본다)
  function isTrueFlag(v) { return String(v).toLowerCase() === 'true'; }
  function isMarkedTrue(v) { return v === true || /^(true|y|yes|1)$/i.test(str(v)); } // 취소·삭제 표시
  function kindOf(type, consultingAsL3) {
    if (consultingAsL3 && CONSULT_RE.test(type)) return 'L3';
    return L3_RE.test(type) ? 'L3' : 'L2';
  }
  /* 원장 행 → 매핑된 활동. 제외 사유는 아래 순서로 첫 번째 해당 사유 하나만 기록한다.
   *   origin_seminar > canceled > deleted > invalid_flag > missing_code > unmapped_code
   *   > duplicate_code > duplicate_id > id_code_mismatch > company_deleted > bad_date > no_site > no_trade
   * opts.includeConsultingAsL3 (기본 false): 사건유형에 '컨설팅'이 있으면 L3 로 본다(true)·원장 규칙 /L3/ 을 따른다(false).
   * 입력 원장 행은 바꾸지 않는다. */
  function mapLedgerEvents(events, index, opts) {
    if (!index || !index.byCode || !index.byId) throw new TypeError('mapLedgerEvents: buildCompanyIndex() 결과가 필요합니다');
    var o = opts || {};
    var consulting = !!o.includeConsultingAsL3;
    var rows = Array.isArray(events) ? events : [];
    var mapped = [], excluded = [], issues = [], counts = Object.create(null);
    var cancelFieldSeen = false, seminarTypeOnly = 0;
    var siteKeys = [], tradeKeys = [], siteOwners = Object.create(null);

    rows.forEach(function (raw, i) {
      var r = raw && typeof raw === 'object' ? raw : {};
      if (hasField(r, 'canceled') || hasField(r, 'deleted')) cancelFieldSeen = true;
      var code = str(r['통합ID']), site = str(r['단지키']), trade = str(r['공종키']), type = str(r['사건유형']);
      if (site) siteKeys.push(site);
      if (trade) tradeKeys.push(trade);
      var entry = code ? index.byCode[code] : undefined, dt = null, reason = null;

      if (SEMINAR_RE.test(str(r.origin))) reason = 'origin_seminar';
      else if (SEMINAR_RE.test(type)) { reason = 'origin_seminar'; seminarTypeOnly++; }
      else if (isMarkedTrue(r.canceled)) reason = 'canceled';
      else if (isMarkedTrue(r.deleted)) reason = 'deleted';
      else if (!isTrueFlag(r['시간KPI유효'])) reason = 'invalid_flag';
      else if (!code) reason = 'missing_code';
      else if (!entry) reason = 'unmapped_code';
      else if (entry.status === 'duplicate_code') reason = 'duplicate_code';
      else if (entry.status === 'duplicate_id') reason = 'duplicate_id';
      else if (entry.status === 'id_multi_code') reason = 'id_code_mismatch';
      else if (index.byId[entry.companyId].deleted) reason = 'company_deleted';
      else {
        dt = normalizeKstDate(r['사건일']);
        if (!dt.date) reason = 'bad_date';
      }
      if (!reason && !site) reason = 'no_site';
      if (!reason && !trade) reason = 'no_trade';

      if (reason) {
        excluded.push({ row: i, reason: reason, code: code || null });
        counts[reason] = (counts[reason] || 0) + 1;
        return;
      }
      (siteOwners[site] = siteOwners[site] || Object.create(null))[entry.companyId] = true;
      mapped.push({
        companyId: entry.companyId,
        date: dt.date,
        kind: kindOf(type, consulting),
        site: site,
        trade: trade,
        rowIndex: i,
        consultingRow: CONSULT_RE.test(type)
      });
    });

    if (rows.length && !cancelFieldSeen) {
      issues.push({ type: 'cancel_delete_not_recorded', severity: 'warn',
        note: '원장에 canceled/deleted 열이 없어 취소·삭제 여부를 알 수 없음. 해당 행은 포함했다.' });
    }
    collisionGroups(siteKeys, siteKeyNorm).forEach(function (keys) {
      issues.push({ type: 'possible_site_key_collision', severity: 'warn', keys: keys, note: '정규화하면 같아지는 단지키. 합치지 않고 원문 키로 구분.' });
    });
    collisionGroups(tradeKeys, tradeKeyNorm).forEach(function (keys) {
      issues.push({ type: 'possible_trade_key_collision', severity: 'warn', keys: keys, note: '정규화하면 같아지는 공종키.' });
    });
    var sharedSites = Object.keys(siteOwners).filter(function (k) { return Object.keys(siteOwners[k]).length > 1; });
    if (sharedSites.length) {
      issues.push({ type: 'site_key_shared_by_companies', severity: 'info', keys: sharedSites,
        note: '같은 단지키를 여러 업체가 씀. 이름이 같다고 사건을 합치지 않는다.' });
    }
    return {
      mapped: mapped,
      excluded: excluded,
      issues: issues,
      summary: {
        rows: rows.length,
        mapped: mapped.length,
        excluded: excluded.length,
        excludedByReason: plain(counts),
        seminarTypeOnly: seminarTypeOnly,
        includeConsultingAsL3: consulting
      }
    };
  }

  // ---------- 공통: 연결 확인 ----------
  function linkOf(index, id) {
    var b = index.byId[id];
    if (!b) return { ok: false, reason: 'unknown_company' };
    if (b.deleted) return { ok: false, reason: 'company_deleted' };
    if (b.multiCode) return { ok: false, reason: 'id_code_mismatch' };
    if (b.duplicate) return { ok: false, reason: 'duplicate_id' };
    if (!b.code) return { ok: false, reason: 'missing_code' };
    var e = index.byCode[b.code];
    if (!e || e.status === 'duplicate_code') return { ok: false, reason: 'duplicate_code' };
    return { ok: true, code: b.code, terminated: b.terminated };
  }

  // ---------- 4. 관찰 기간 ----------
  /* 비교 기준일 R(기본 세미나 날짜). pre = [R-N, R-1], 당일 = R, post = [R+1, R+N]. 모두 양 끝 포함.
   * 관찰 종료일 = R+N. 이 날이 asOf 보다 뒤면 '집계 중'. */
  function windowRanges(refYmd, n) {
    var r = dayNum(refYmd);
    return {
      refDate: refYmd,
      windowDays: n,
      pre: { from: ymdOfDay(r - n), to: ymdOfDay(r - 1) },
      sameDay: refYmd,
      post: { from: ymdOfDay(r + 1), to: ymdOfDay(r + n) },
      observationEnd: ymdOfDay(r + n)
    };
  }
  function tallyWindows(evs, refYmd, n, asOfYmd) {
    var r = dayNum(refYmd), a = dayNum(asOfYmd);
    var t = {
      pre: { events: 0, l2Events: 0, l3Events: 0 },
      post: { events: 0, l2Events: 0, l3Events: 0 },
      sameDay: { events: 0, l2Events: 0, l3Events: 0 },
      afterAsOf: 0, outside: 0
    };
    evs.forEach(function (e) {
      var d = dayNum(e.date);
      if (d > a) { t.afterAsOf++; return; }
      var b = null;
      if (d >= r - n && d <= r - 1) b = t.pre;
      else if (d >= r + 1 && d <= r + n) b = t.post;
      else if (d === r) b = t.sameDay;
      if (!b) { t.outside++; return; }
      b.events++;
      if (e.kind === 'L2') b.l2Events++; else b.l3Events++;
    });
    return t;
  }
  function viewOf(c) {
    return { events: c.events, l2Events: c.l2Events, l3Events: c.l3Events,
      l2: c.l2Events > 0, l3: c.l3Events > 0, active: c.events > 0 };
  }
  function categoryOf(preActive, postActive) {
    if (!preActive && postActive) return CATEGORY.NEW;
    if (preActive && postActive) return CATEGORY.KEPT;
    if (preActive && !postActive) return CATEGORY.TURNED;
    return CATEGORY.PERSIST;
  }
  function companyRow(m, evs, ctx, dataExcludedByCode) {
    var t = tallyWindows(evs, ctx.ref, ctx.n, ctx.asOf);
    var pre = viewOf(t.pre), post = viewOf(t.post);
    return {
      companyId: m.companyId,
      code: m.code,
      terminated: !!m.terminated,
      pre: pre,
      post: post,
      sameDay: { events: t.sameDay.events, l2Events: t.sameDay.l2Events, l3Events: t.sameDay.l3Events },
      afterAsOf: t.afterAsOf,
      dataExcludedRows: dataExcludedByCode[m.code] || 0,
      category: categoryOf(pre.active, post.active)
    };
  }
  function aggregatePhase(rows, phase) {
    var n = rows.length;
    var l2 = rows.filter(function (r) { return r[phase].l2; }).length;
    var l3 = rows.filter(function (r) { return r[phase].l3; }).length;
    var act = rows.filter(function (r) { return r[phase].active; }).length;
    return {
      l2Companies: l2, l2Rate: rate(l2, n),
      l3Companies: l3, l3Rate: rate(l3, n),
      activeCompanies: act, activeRate: rate(act, n),
      events: sumOf(rows, function (r) { return r[phase].events; }),
      l2Events: sumOf(rows, function (r) { return r[phase].l2Events; }),
      l3Events: sumOf(rows, function (r) { return r[phase].l3Events; })
    };
  }
  /* 이미 계산된 업체 행(companies 의 행)을 받아 같은 공식으로 묶어 본다. 새 공식을 만들지 않는다. */
  function summarizeRows(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var pre = aggregatePhase(list, 'pre'), post = aggregatePhase(list, 'post');
    var cats = {};
    Object.keys(CATEGORY).forEach(function (k) {
      cats[CATEGORY[k]] = list.filter(function (r) { return r.category === CATEGORY[k]; }).length;
    });
    return {
      companyCount: list.length,
      smallSample: list.length < SMALL_SAMPLE,
      pre: pre,
      post: post,
      increase: {
        l2Rate: diffOrNull(post.l2Rate, pre.l2Rate),
        l3Rate: diffOrNull(post.l3Rate, pre.l3Rate),
        activeRate: diffOrNull(post.activeRate, pre.activeRate)
      },
      categories: cats
    };
  }
  function buildGroup(label, members, eventsByCo, ctx, ledgerUsable, dataExcludedByCode) {
    var rowsAll = members.map(function (m) { return companyRow(m, eventsByCo[m.companyId] || [], ctx, dataExcludedByCode); });
    // 데이터 문제로 제외된 행이 있는 업체는 비활성으로 판정하지 않는다(데이터 미확인). 분모에서 빼고 목록으로 보여준다.
    var unverified = rowsAll.filter(function (r) {
      return (r.category === CATEGORY.TURNED || r.category === CATEGORY.PERSIST) && r.dataExcludedRows > 0;
    });
    var rows = rowsAll.filter(function (r) { return unverified.indexOf(r) < 0; });
    var n = rows.length;
    var status = !ledgerUsable || n === 0 ? '미수집'
      : (dayNum(ctx.end) > dayNum(ctx.asOf) ? '집계 중' : 'complete');
    var pre = aggregatePhase(rows, 'pre'), post = aggregatePhase(rows, 'post');
    var cats = {};
    Object.keys(CATEGORY).forEach(function (k) {
      cats[CATEGORY[k]] = rows.filter(function (r) { return r.category === CATEGORY[k]; }).length;
    });
    return {
      label: label,
      status: status,
      companyCount: n,
      smallSample: n < SMALL_SAMPLE,
      terminatedCount: rows.filter(function (r) { return r.terminated; }).length,
      pre: pre,
      post: post,
      increase: {
        l2Rate: diffOrNull(post.l2Rate, pre.l2Rate),
        l3Rate: diffOrNull(post.l3Rate, pre.l3Rate),
        activeRate: diffOrNull(post.activeRate, pre.activeRate)
      },
      sameDayEvents: sumOf(rows, function (r) { return r.sameDay.events; }),
      categories: cats,
      // 데이터 미확인 업체(분모 제외). 비활성으로 자동 판정하지 않는다.
      unverifiedCount: unverified.length,
      unverifiedCompanies: unverified.map(function (r) { return r.companyId; }),
      companies: rows
    };
  }
  /* 참석 − 미참석 차이(비율 차이, 0.1 = 10%p). 두 그룹 모두 'complete' 일 때만 값을 준다. */
  function differenceOf(a, b) {
    var ok = a.status === 'complete' && b.status === 'complete';
    var pick = function (x, y) { return ok ? diffOrNull(x, y) : null; };
    return {
      available: ok,
      reason: ok ? null : '비교 불가 (참석: ' + a.status + ' / 미참석: ' + b.status + ')',
      smallSample: a.smallSample || b.smallSample,
      pre: {
        l2Rate: pick(a.pre.l2Rate, b.pre.l2Rate),
        l3Rate: pick(a.pre.l3Rate, b.pre.l3Rate),
        activeRate: pick(a.pre.activeRate, b.pre.activeRate)
      },
      post: {
        l2Rate: pick(a.post.l2Rate, b.post.l2Rate),
        l3Rate: pick(a.post.l3Rate, b.post.l3Rate),
        activeRate: pick(a.post.activeRate, b.post.activeRate)
      },
      increase: {
        l2Rate: pick(a.increase.l2Rate, b.increase.l2Rate),
        l3Rate: pick(a.increase.l3Rate, b.increase.l3Rate),
        activeRate: pick(a.increase.activeRate, b.increase.activeRate)
      }
    };
  }

  // ---------- 5. 참석·미참석 그룹 비교 ----------
  /* input: { seminar:{id, date}, attendance:[{companyId, status, visitDate?}], companies, events(원장 행),
   *          windowDays?(30|60|90|180|365, 기본 90), asOf(필수, KST), refDate?(기본 seminar.date), includeConsultingAsL3?(기본 false) }
   * 참석·미참석만 그룹에 넣는다. 방문 예정·보류·미확정은 other 에 따로 적고 미참석으로 세지 않는다. */
  function analyzeSeminarGroups(input) {
    var inp = input || {}, errors = [];
    var seminar = inp.seminar || {};
    var sd = normalizeKstDate(seminar.date);
    if (!sd.date) errors.push('seminar.date: ' + sd.reason);
    var asOfR = normalizeKstDate(inp.asOf);
    if (!asOfR.date) errors.push('asOf (KST 날짜) 필수: ' + asOfR.reason);
    var n = inp.windowDays === undefined || inp.windowDays === null ? DEFAULT_WINDOW : inp.windowDays;
    if (WINDOW_OPTIONS.indexOf(n) < 0) errors.push('windowDays 는 30, 60, 90, 180, 365 중 하나');
    var refR = inp.refDate === undefined || inp.refDate === null ? { date: sd.date, reason: null } : normalizeKstDate(inp.refDate);
    if (!refR.date) errors.push('refDate: ' + refR.reason);
    if (!Array.isArray(inp.companies)) errors.push('companies 는 배열이어야 한다');
    if (errors.length) return { ok: false, errors: errors };

    var index = buildCompanyIndex(inp.companies);
    var mapping = mapLedgerEvents(inp.events || [], index, { includeConsultingAsL3: !!inp.includeConsultingAsL3 });
    var eventsByCo = Object.create(null);
    mapping.mapped.forEach(function (e) { (eventsByCo[e.companyId] = eventsByCo[e.companyId] || []).push(e); });
    var ledgerUsable = mapping.mapped.length > 0;
    var ctx = { ref: refR.date, asOf: asOfR.date, n: n, end: ymdOfDay(dayNum(refR.date) + n) };

    var perCompany = Object.create(null), invalid = [];
    (Array.isArray(inp.attendance) ? inp.attendance : []).forEach(function (a, i) {
      var id = str(a && a.companyId), st = str(a && a.status);
      if (!id) { invalid.push({ row: i, reason: 'no_company_id' }); return; }
      if (ATTEND_STATUSES.indexOf(st) < 0) { invalid.push({ companyId: id, status: st, reason: 'invalid_status' }); return; }
      (perCompany[id] = perCompany[id] || []).push(st);
    });

    var issues = [], excluded = [], unmatched = [], other = Object.create(null);
    var members = Object.create(null);
    members[ATTEND] = []; members[ABSENT] = [];
    Object.keys(perCompany).forEach(function (id) {
      var sts = uniq(perCompany[id]);
      if (perCompany[id].length > 1) issues.push({ type: 'duplicate_attendance', companyId: id, rowCount: perCompany[id].length });
      if (sts.length > 1) { excluded.push({ companyId: id, reason: 'attendance_conflict', statuses: sts }); return; }
      var st = sts[0];
      if (st !== ATTEND && st !== ABSENT) { (other[st] = other[st] || []).push(id); return; }
      var link = linkOf(index, id);
      if (!link.ok) {
        var bucket = link.reason === 'company_deleted' ? excluded : unmatched;
        bucket.push({ companyId: id, status: st, reason: link.reason });
        return;
      }
      members[st].push({ companyId: id, code: link.code, terminated: link.terminated });
    });

    var dataExcludedByCode = Object.create(null);
    mapping.excluded.forEach(function (x) {
      if (x.code && DATA_REASONS.indexOf(x.reason) >= 0) dataExcludedByCode[x.code] = (dataExcludedByCode[x.code] || 0) + 1;
    });
    var g1 = buildGroup(ATTEND, members[ATTEND], eventsByCo, ctx, ledgerUsable, dataExcludedByCode);
    var g2 = buildGroup(ABSENT, members[ABSENT], eventsByCo, ctx, ledgerUsable, dataExcludedByCode);
    return {
      ok: true,
      metric: METRIC,
      seminar: { id: seminar.id === undefined ? null : seminar.id, date: sd.date },
      asOf: asOfR.date,
      windows: windowRanges(refR.date, n),
      includeConsultingAsL3: !!inp.includeConsultingAsL3,
      groups: { attended: g1, notAttended: g2 },
      difference: differenceOf(g1, g2),
      unmatched: unmatched,
      excluded: excluded,
      other: plain(other),
      invalid: invalid,
      mapping: { summary: mapping.summary, excluded: mapping.excluded },
      issues: index.issues.concat(issues, mapping.issues)
    };
  }

  // ---------- 6. 개별 업체: 실제 방문일 기준 ----------
  /* events 는 mapLedgerEvents 의 mapped 배열({companyId, date, kind})이어야 한다.
   * opts.asOf(필수), opts.linked(true 이면 활동 0건도 비활성으로 판정. 연결이 확인된 업체만 true 로 넘긴다). */
  function analyzeCompanyAroundVisit(companyId, visitDate, events, windowDays, opts) {
    var o = opts || {}, errors = [];
    var id = str(companyId);
    if (!id) errors.push('companyId 필수');
    var v = normalizeKstDate(visitDate);
    if (!v.date) errors.push('visitDate: ' + v.reason);
    var n = windowDays === undefined || windowDays === null ? DEFAULT_WINDOW : windowDays;
    if (WINDOW_OPTIONS.indexOf(n) < 0) errors.push('windowDays 는 30, 60, 90, 180, 365 중 하나');
    var a = normalizeKstDate(o.asOf);
    if (!a.date) errors.push('opts.asOf (KST 날짜) 필수: ' + a.reason);
    if (!Array.isArray(events)) {
      errors.push('events 는 배열이어야 한다');
    } else if (events.some(function (e) {
      return !e || !str(e.companyId) || isNaN(dayNum(e.date)) || (e.kind !== 'L2' && e.kind !== 'L3');
    })) {
      errors.push('events 는 mapLedgerEvents 결과(mapped: companyId, date, kind)여야 한다. 원장 원본 행은 analyzeSeminarGroups 에 넣는다.');
    }
    if (errors.length) return { ok: false, errors: errors };

    var mine = events.filter(function (e) { return str(e.companyId) === id; });
    var t = tallyWindows(mine, v.date, n, a.date);
    var pre = viewOf(t.pre), post = viewOf(t.post);
    var status;
    if (events.length === 0) status = '미수집';
    else if (mine.length === 0 && o.linked !== true) status = '미확인';
    else if (dayNum(v.date) + n > dayNum(a.date)) status = '집계 중';
    else status = 'complete';
    return {
      ok: true,
      metric: METRIC,
      companyId: id,
      visitDate: v.date,
      windowDays: n,
      windows: windowRanges(v.date, n),
      asOf: a.date,
      status: status,
      pre: pre,
      post: post,
      sameDay: { events: t.sameDay.events, l2Events: t.sameDay.l2Events, l3Events: t.sameDay.l3Events },
      afterAsOf: t.afterAsOf,
      category: status === 'complete' ? categoryOf(pre.active, post.active) : null
    };
  }

  // ---------- 7. 데이터 품질 점검 ----------
  /* 입력: 업체 목록, 원장 원본 행, 참석 기록. 항목마다 건수와 상태를 준다.
   * status: ok | warn | info | not_recorded | decision_needed. 집계를 막지 않고 목록만 만든다. */
  function qualityReport(companies, events, attendance, opts) {
    var o = opts || {};
    var n = o.windowDays === undefined || o.windowDays === null ? DEFAULT_WINDOW : o.windowDays;
    if (WINDOW_OPTIONS.indexOf(n) < 0) return { ok: false, errors: ['windowDays 는 30, 60, 90, 180, 365 중 하나'] };
    var list = Array.isArray(companies) ? companies : [];
    var rows = Array.isArray(events) ? events : [];
    var att = Array.isArray(attendance) ? attendance : [];
    var index = buildCompanyIndex(list);
    var mA = mapLedgerEvents(rows, index, { includeConsultingAsL3: false });
    var mB = mapLedgerEvents(rows, index, { includeConsultingAsL3: true });
    var items = [];
    function add(id, title, count, status, note, detail) {
      var it = { id: id, title: title, count: count, status: status, note: note };
      if (detail !== undefined) it.detail = detail;
      items.push(it);
    }
    var warnIf = function (c) { return c > 0 ? 'warn' : 'ok'; };

    // 업체 연결
    var noCode = countType(index.issues, 'no_code');
    add('Q01', '업체 고유번호(code) 누락', noCode, warnIf(noCode),
      '연결 불가 업체는 미확인으로 두고 분모에서 뺀다. masterCode 로 대신 묶지 않는다.');
    var idMulti = countType(index.issues, 'id_multi_code');
    add('Q02', 'co.id ↔ co.code 불일치 (한 id에 code가 여러 개)', idMulti, warnIf(idMulti), '매핑 제외 사유 id_code_mismatch.');
    var dupCode = countType(index.issues, 'duplicate_code');
    add('Q03', '업체 고유번호(code) 중복 (한 code에 업체가 여럿)', dupCode, warnIf(dupCode), '해당 업체의 활동은 전부 제외(duplicate_code).');
    var dupId = countType(index.issues, 'duplicate_id') + countType(index.issues, 'no_id');
    add('Q04', 'co.id 중복 또는 누락 행', dupId, warnIf(dupId), '중복 id 는 사용하지 않는다(duplicate_id).');
    var master = countType(index.issues, 'code_master_mismatch');
    add('Q05', 'masterCode 와 code 불일치 (정보)', master, master ? 'info' : 'ok', '참고용. 연결에는 code 만 쓴다.');

    // 날짜
    var changedDay = 0, zoned = 0, noZone = 0, badDate = 0;
    rows.forEach(function (r) {
      var raw = str(r && r['사건일']), dt = normalizeKstDate(raw);
      if (!dt.date) { if (dt.reason === 'no_timezone') noZone++; else badDate++; return; }
      if (RE_DT.test(raw)) {
        zoned++;
        if (raw.slice(0, 10) !== dt.date) changedDay++;
      }
    });
    add('Q06', 'UTC→KST 변환으로 날짜가 바뀌는 행', changedDay, warnIf(changedDay),
      '시각 문자열 앞 10자만 자르면 틀리는 행. 이 엔진은 KST 변환 후 날짜를 쓴다. 기존 b2b-kpi-chain.js 136행은 자르기 방식이라 수정하지 않았다.');
    add('Q07', '시간대가 있는 시각 행(Z 또는 ±HH:MM)', zoned, 'info', 'KST 변환 대상 행 수.');
    add('Q08', '시간대 없는 시각 행 (추정하지 않고 제외)', noZone, warnIf(noZone), 'bad_date 로 제외된다.');
    add('Q09', '날짜 해석 불가 행', badDate, warnIf(badDate), '형식 또는 달력 오류. bad_date 로 제외된다.');

    // 유효 요청 판정
    var flagValues = Object.create(null), nonCanonical = 0, caseVariant = 0;
    rows.forEach(function (r) {
      var raw = r ? r['시간KPI유효'] : undefined;
      var key = typeof raw === 'boolean' ? String(raw) : (str(raw) || '(빈값)');
      flagValues[key] = (flagValues[key] || 0) + 1;
      var lk = key.toLowerCase();
      if (lk !== 'true' && lk !== 'false') nonCanonical++;
      if (key !== 'true' && key !== 'false' && lk === 'true') caseVariant++;
    });
    add('Q10', '시간KPI유효 값이 true/false 가 아닌 행', nonCanonical, warnIf(nonCanonical),
      '대소문자를 무시하고 true/false 만 인정한다(기존 KPI와 같음). 그 밖의 값은 제외 사유 invalid_flag.', plain(flagValues));
    add('Q11', '대소문자만 다른 \'TRUE\' 등 행 (유효로 판정)', caseVariant, caseVariant > 0 ? 'info' : 'ok',
      '기존 KPI와 같이 유효로 본다. 표기만 확인하면 된다.');

    // 취소·삭제
    var anyCancelField = rows.some(function (r) { return r && (hasField(r, 'canceled') || hasField(r, 'deleted')); });
    var cancelTrue = rows.filter(function (r) { return r && isMarkedTrue(r.canceled); }).length;
    var deleteTrue = rows.filter(function (r) { return r && isMarkedTrue(r.deleted); }).length;
    add('Q12', '취소·삭제 요청', cancelTrue + deleteTrue,
      anyCancelField ? warnIf(cancelTrue + deleteTrue) : 'not_recorded',
      anyCancelField ? '취소·삭제 표시 행은 canceled/deleted 사유로 제외.'
        : '원장에 취소·삭제 열이 없다. 행은 포함하고 cancel_delete_not_recorded 경고를 낸다.',
      { canceledTrue: cancelTrue, deletedTrue: deleteTrue });

    // 업체 상태
    var terminatedIds = Object.keys(index.byId).filter(function (id) { return index.byId[id].terminated; });
    var terminatedRows = mA.mapped.filter(function (m) { return index.byId[m.companyId].terminated; }).length;
    var terminatedAtt = att.filter(function (a) { return terminatedIds.indexOf(str(a && a.companyId)) >= 0; }).length;
    add('Q13', '협약 해지 업체 (agreementStatus=terminated)', terminatedIds.length, terminatedIds.length ? 'info' : 'ok',
      '해지 업체는 제외하지 않고 포함해 표시만 한다(확인 필요). 연결 활동 ' + terminatedRows + '건, 참석 기록 ' + terminatedAtt + '건.');
    var deletedIds = Object.keys(index.byId).filter(function (id) { return index.byId[id].deleted; });
    var deletedRows = mA.summary.excludedByReason.company_deleted || 0;
    var deletedAtt = att.filter(function (a) { var b = index.byId[str(a && a.companyId)]; return b && b.deleted; }).length;
    add('Q14', '삭제된 업체의 활동 이력', deletedRows, warnIf(deletedRows),
      '삭제 업체는 분모에서 빼고 목록에 남긴다(company_deleted). 삭제 업체 참석 기록 ' + deletedAtt + '건(목록 표시).',
      { deletedCompanies: deletedIds.length, deletedCompanyRows: deletedRows, attendanceRows: deletedAtt });

    // 단지·공종
    var siteOwnersA = Object.create(null);
    mA.mapped.forEach(function (m) { (siteOwnersA[m.site] = siteOwnersA[m.site] || Object.create(null))[m.companyId] = true; });
    var sharedSiteKeys = Object.keys(siteOwnersA).filter(function (k) { return Object.keys(siteOwnersA[k]).length > 1; }).length;
    add('Q15', '같은 단지키를 여러 업체가 씀 (이름 기준 병합 안 함)', sharedSiteKeys, sharedSiteKeys ? 'info' : 'ok',
      '단지는 원문 단지키로만 구분한다. 같은 이름이라도 합치지 않는다.');
    var siteKeys = rows.map(function (r) { return r && r['단지키']; });
    var tradeKeys = rows.map(function (r) { return r && r['공종키']; });
    var siteCol = collisionGroups(siteKeys, siteKeyNorm).length;
    var tradeCol = collisionGroups(tradeKeys, tradeKeyNorm).length;
    add('Q16', '단지 정규화 충돌 (전각·대소문자·공백만 다른 키)', siteCol, warnIf(siteCol), '정규화하면 같아지는 키 묶음 수. 키 원문은 수집 결과의 issues 에 있다.');
    add('Q17', '공종 정규화 충돌 (순서·표기만 다른 키)', tradeCol, warnIf(tradeCol), '예: "도배+장판" 과 "장판+도배".');

    // 컨설팅요청 L3 포함 여부 (두 설정 모두 보고)
    var consultRows = rows.filter(function (r) { return CONSULT_RE.test(str(r && r['사건유형'])); }).length;
    var l3A = uniq(mA.mapped.filter(function (m) { return m.kind === 'L3'; }).map(function (m) { return m.companyId; })).length;
    var l3B = uniq(mB.mapped.filter(function (m) { return m.kind === 'L3'; }).map(function (m) { return m.companyId; })).length;
    var l2A = uniq(mA.mapped.filter(function (m) { return m.kind === 'L2'; }).map(function (m) { return m.companyId; })).length;
    var l2B = uniq(mB.mapped.filter(function (m) { return m.kind === 'L2'; }).map(function (m) { return m.companyId; })).length;
    var activeCos = uniq(mA.mapped.map(function (m) { return m.companyId; })).length;
    var consultMapped = mA.mapped.filter(function (m) { return m.consultingRow; }).length;
    var consulting = {
      consultingRows: consultRows,
      consultingValidRows: consultMapped,
      includeFalse: { l2Companies: l2A, l3Companies: l3A, l3Events: mA.mapped.filter(function (m) { return m.kind === 'L3'; }).length },
      includeTrue: { l2Companies: l2B, l3Companies: l3B, l3Events: mB.mapped.filter(function (m) { return m.kind === 'L3'; }).length },
      validActivityCompanies: activeCos
    };
    add('Q18', '컨설팅요청의 L3 포함 여부 (두 설정 모두 보고)', consultRows, consultRows ? 'decision_needed' : 'ok',
      '설정 false: 원장 규칙(/L3/) 적용. 설정 true: 사건유형에 "컨설팅"이 있으면 L3. 유효 활동 업체 수는 같고 L2/L3 분류만 바뀐다. 결정 전까지 기본값 false.',
      consulting);

    // 매핑 제외 집계와 세미나 방문 행
    var seminarRows = mA.summary.excludedByReason.origin_seminar || 0;
    add('Q19', '찾아가는 세미나 방문 행 (활동으로 세지 않음)', seminarRows, 'info',
      '원장 origin=seminar 또는 사건유형에 "세미나"가 있는 행. 유형 기준으로만 걸린 행 ' + mA.summary.seminarTypeOnly + '건.');
    add('Q20', '원장 행 매핑 제외 합계', mA.summary.excluded, 'info',
      '사유별 건수는 detail 에 있다.', plain(mA.summary.excludedByReason));

    // 참석 기록
    var attInvalid = 0, attDup = 0, attUnknown = 0, attDeleted = 0, attNoCode = 0, attConflictAll = 0;
    var seenAtt = Object.create(null), statusesById = Object.create(null);
    att.forEach(function (a) {
      var id = str(a && a.companyId), st = str(a && a.status);
      if (!id || ATTEND_STATUSES.indexOf(st) < 0) { attInvalid++; return; }
      if (seenAtt[id]) attDup++;
      seenAtt[id] = true;
      (statusesById[id] = statusesById[id] || []).push(st);
      var l = linkOf(index, id);
      if (!l.ok) {
        if (l.reason === 'unknown_company') attUnknown++;
        else if (l.reason === 'company_deleted') attDeleted++;
        else if (l.reason === 'missing_code') attNoCode++;
      }
    });
    Object.keys(statusesById).forEach(function (id) { if (uniq(statusesById[id]).length > 1) attConflictAll++; });
    var attProblems = attInvalid + attDup + attUnknown + attDeleted + attNoCode + attConflictAll;
    add('Q21', '참석 기록 점검 (상태값·중복·미확인 업체)', attProblems, warnIf(attProblems),
      '방문 예정·보류·미확정은 그룹에 넣지 않는다. 미확인 업체는 비활성으로 판정하지 않는다.',
      { invalidStatus: attInvalid, duplicateRows: attDup, unknownCompany: attUnknown, deletedCompany: attDeleted,
        missingCode: attNoCode, conflictingStatus: attConflictAll });

    // 관찰 기간 경계값 (기준일 = opts.seminarDate 가 있으면 공통 기준, 없으면 각 방문일)
    var refMode = o.seminarDate ? 'seminar' : 'visit';
    var refSeminar = o.seminarDate ? normalizeKstDate(o.seminarDate).date : null;
    var offsets = [-(n + 1), -n, -1, 0, 1, n, n + 1];
    var offLabel = function (off) { return off === 0 ? 'D' : (off > 0 ? 'D+' + off : 'D-' + (-off)); };
    var bCounts = Object.create(null);
    offsets.forEach(function (off) { bCounts[offLabel(off)] = 0; });
    var boundaryPre = 0, boundaryPost = 0, boundaryOutside = 0, boundarySame = 0, boundarySkipped = 0;
    var byCoEvents = Object.create(null);
    mA.mapped.forEach(function (m) { (byCoEvents[m.companyId] = byCoEvents[m.companyId] || []).push(m); });
    att.forEach(function (a) {
      var id = str(a && a.companyId), st = str(a && a.status);
      if (st !== ATTEND && st !== ABSENT) return;
      var l = linkOf(index, id);
      if (!l.ok) { boundarySkipped++; return; }
      var ref = refSeminar || normalizeKstDate(a && a.visitDate).date;
      if (!ref) { boundarySkipped++; return; }
      var r = dayNum(ref);
      (byCoEvents[id] || []).forEach(function (e) {
        var d = dayNum(e.date) - r;
        offsets.forEach(function (off) { if (d === off) bCounts[offLabel(off)]++; });
        if (d === 0) boundarySame++;
        else if (d >= -n && d <= -1) boundaryPre++;
        else if (d >= 1 && d <= n) boundaryPost++;
        else boundaryOutside++;
      });
    });
    add('Q22', '관찰 기간 경계값 (시작·종료일 및 바로 바깥 날짜의 활동 수)',
      boundarySame + boundaryPre + boundaryPost + boundaryOutside, 'info',
      '기준일 ' + refMode + ' 기준. count 는 검사한 활동 행 수. 양 끝 날짜는 기간 안에 포함된다. 연결 안 된 참석 ' + boundarySkipped + '건은 제외.',
      { referenceMode: refMode, windowDays: n, exactDayCounts: plain(bCounts), inPre: boundaryPre, sameDay: boundarySame,
        inPost: boundaryPost, outside: boundaryOutside, skippedAttendance: boundarySkipped });

    return {
      ok: true,
      metric: METRIC,
      summary: { companies: list.length, ledgerRows: rows.length, attendanceRows: att.length, mappedRows: mA.mapped.length },
      items: items,
      issues: index.issues.concat(mA.issues)
    };
  }

  var api = {
    METRIC_NOTE: METRIC,
    WINDOW_OPTIONS: WINDOW_OPTIONS.slice(),
    DEFAULT_WINDOW: DEFAULT_WINDOW,
    SMALL_SAMPLE: SMALL_SAMPLE,
    CATEGORY: CATEGORY,
    ATTEND_STATUSES: ATTEND_STATUSES.slice(),
    normalizeKstDate: normalizeKstDate,
    buildCompanyIndex: buildCompanyIndex,
    mapLedgerEvents: mapLedgerEvents,
    analyzeSeminarGroups: analyzeSeminarGroups,
    analyzeCompanyAroundVisit: analyzeCompanyAroundVisit,
    summarizeRows: summarizeRows,
    qualityReport: qualityReport,
    windowRanges: windowRanges,
    siteKeyNorm: siteKeyNorm,
    tradeKeyNorm: tradeKeyNorm
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarAnalysis = api;
})(typeof window !== 'undefined' ? window : globalThis);
