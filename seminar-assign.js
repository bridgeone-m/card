/* 찾아가는 세미나 — 2인 1조 자동배정 엔진 (순수 함수, 제안만 생성).
 * 브라우저에서는 window.SeminarAssign, Node 테스트에서는 module.exports 로 쓴다.
 *
 * 원칙
 *  - 결과는 모두 "제안"이다. assignVisits 는 확정하지 않는다. 확정은 관리자 승인 후 approveProposal 로만 한다.
 *  - 네트워크, 지도·경로 API, 브라우저 저장소, 외부 DB, DOM 을 쓰지 않는다.
 *  - 이동시간은 직선거리 x 계수 / 가정 속도로 구한 "예상"값이다. 실제 도로 이동시간이 아니다.
 *  - 같은 입력이면 같은 결과를 낸다. 시계·난수를 쓰지 않고, 모든 정렬에 대상 ID 타이브레이커를 둔다.
 *  - 과거 이력은 지우지 않는다. 변경·취소 함수는 새 상태와 이력 행을 돌려준다.
 *
 * 알고리즘: 우선순위 순서의 그리디 배정 (설계 문서 4절 방식 a). 최적해를 보장하지 않는다.
 */
(function (root) {
  'use strict';

  var DEFAULTS = {
    durationMin: 120, dailyMaxPerStaff: 2, windowStart: '09:00', windowEnd: '18:00',
    bufferMin: 30, speedKmh: 30, detourFactor: 1.3, teamMode: 'fixed', slotStepMin: 30
  };
  var TEAM_MODES = ['fixed', 'flexible'];
  var REASON_CODES = ['no_reply', 'never_sent', 'no_available_pair', 'no_slot_in_period', 'outside_window', 'no_coordinates_for_route', 'excluded_by_admin', 'response_review'];
  var SUGGEST_FOR = ['no_reply', 'no_available_pair', 'no_slot_in_period', 'outside_window'];
  var STATUS = { proposed: '제안', pending: '승인 대기', confirmed: '확정', cancelled: '취소' };
  // 우선순위 라운드. 1순위 희망일을 모든 1순위 업체에 먼저 시도한 뒤 2순위, 3순위를 시도한다.
  // 기간 내 임의 날짜(altDate)는 1순위 업체 다음, 회신만 있는 업체 앞에 둔다.
  var ROUNDS = [
    { tier: 1, mode: 'pref', rank: 0 }, { tier: 1, mode: 'pref', rank: 1 }, { tier: 1, mode: 'pref', rank: 2 },
    { tier: 1, mode: 'any' }, { tier: 2, mode: 'any' }, { tier: 3, mode: 'any' }
  ];
  var EARTH_KM = 6371.0088;

  // ---------- 작은 유틸 ----------
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function toNum(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }
  function cmpStr(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function isDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(s));
    if (!m) return false;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  }
  function isHHMM(s) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(str(s)); }
  function toMin(hhmm) { var p = str(hhmm).split(':'); return (+p[0]) * 60 + (+p[1]); }
  function fromMin(n) { var h = Math.floor(n / 60), m = n % 60; return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m; }
  function dayDiff(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
  function addDays(iso, n) { return new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }
  function dateRange(a, b) { var out = []; for (var i = 0; i <= dayDiff(a, b); i++) out.push(addDays(a, i)); return out; }
  function warn(code, message, extra) {
    var w = { code: code, message: message };
    if (extra) Object.keys(extra).forEach(function (k) { w[k] = extra[k]; });
    return w;
  }
  function pick(cfg, k) { var v = toNum(cfg ? cfg[k] : null); return v === null ? DEFAULTS[k] : v; }

  // ---------- 설정 ----------
  function normalizeConfig(raw) {
    var s = raw || {};
    var c = {};
    Object.keys(DEFAULTS).forEach(function (k) {
      c[k] = (s[k] === undefined || s[k] === null || s[k] === '') ? DEFAULTS[k] : s[k];
    });
    c.year = s.year;
    c.startDate = str(s.startDate);
    c.endDate = str(s.endDate);
    var errors = [];
    if (!isDate(c.startDate) || !isDate(c.endDate)) errors.push('세미나 시작일과 종료일은 YYYY-MM-DD 형식이어야 합니다.');
    else if (dayDiff(c.startDate, c.endDate) < 0) errors.push('종료일이 시작일보다 빠릅니다.');
    else if (dayDiff(c.startDate, c.endDate) > 365) errors.push('세미나 기간은 366일을 넘을 수 없습니다.');
    if (!isHHMM(c.windowStart) || !isHHMM(c.windowEnd) || toMin(c.windowStart) >= toMin(c.windowEnd)) errors.push('방문 가능 시간이 잘못되었습니다.');
    ['durationMin', 'dailyMaxPerStaff', 'bufferMin', 'speedKmh', 'detourFactor', 'slotStepMin'].forEach(function (k) {
      var n = toNum(c[k]);
      if (n === null) errors.push(k + ' 값이 숫자가 아닙니다.'); else c[k] = n;
    });
    if (!errors.length && (c.durationMin <= 0 || c.dailyMaxPerStaff < 1 || c.bufferMin < 0 || c.speedKmh <= 0 || c.detourFactor <= 0 || c.slotStepMin <= 0)) {
      errors.push('소요 시간·일일 최대·여유 시간·속도·계수 값이 범위를 벗어났습니다.');
    }
    if (TEAM_MODES.indexOf(c.teamMode) < 0) errors.push('팀 방식은 fixed 또는 flexible 이어야 합니다.');
    c.dailyMaxPerStaff = Math.floor(c.dailyMaxPerStaff);
    return { cfg: c, errors: errors };
  }

  // ---------- 거리·예상 이동시간 ----------
  // 좌표가 없으면 null 을 돌려준다. 0 으로 바꾸지 않는다.
  function haversineKm(lat1, lng1, lat2, lng2) {
    var v = [toNum(lat1), toNum(lng1), toNum(lat2), toNum(lng2)];
    if (v.indexOf(null) >= 0) return null;
    var r = Math.PI / 180, dLat = (v[2] - v[0]) * r, dLng = (v[3] - v[1]) * r;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(v[0] * r) * Math.cos(v[2] * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function estimateTravelMin(km, cfg) {
    var factor = pick(cfg, 'detourFactor'), speed = pick(cfg, 'speedKmh');
    var method = 'straight-line-x' + factor + '@' + speed + 'kmh';
    var k = toNum(km);
    if (k === null) return { minutes: null, km: null, known: false, estimate: true, method: method };
    return { minutes: Math.round(k * factor / speed * 60), km: Math.round(k * 100) / 100, known: true, estimate: true, method: method };
  }
  function locOf(lat, lng) {
    var a = toNum(lat), b = toNum(lng);
    return a === null || b === null ? null : { lat: a, lng: b };
  }
  function kmBetween(a, b) { return a && b ? haversineKm(a.lat, a.lng, b.lat, b.lng) : null; }
  function travelMinOrZero(a, b, cfg) {
    // 좌표가 없으면 여유시간만 요구한다. 이 경우 이동 시간을 0 으로 확정하지 않고 reasonCodes 로 표시한다.
    var t = estimateTravelMin(kmBetween(a, b), cfg);
    return t.known ? t.minutes : 0;
  }

  // ---------- 입력 정규화 ----------
  function normalizeStaff(list, warnings) {
    var seen = {}, out = [];
    (list || []).forEach(function (x) {
      var id = str(x && x.staffId);
      if (!id) return;
      if (seen[id]) {
        warnings.push(warn('duplicate_staff', '같은 담당자 ID가 중복되어 첫 항목만 씁니다.', { staffId: id }));
        return;
      }
      seen[id] = true;
      out.push({
        staffId: id,
        participation: str(x.participation) || '참여',
        availableFrom: str(x.availableFrom),
        availableTo: str(x.availableTo),
        excludedDates: (Array.isArray(x.excludedDates) ? x.excludedDates : []).map(str).filter(isDate),
        teamId: str(x.teamId) || null
      });
    });
    out.sort(function (a, b) { return cmpStr(a.staffId, b.staffId); });
    return out;
  }
  function isAvailable(s, date) {
    if (s.participation !== '참여') return false;
    if (s.availableFrom && date < s.availableFrom) return false;
    if (s.availableTo && date > s.availableTo) return false;
    return s.excludedDates.indexOf(date) < 0;
  }
  function normalizeTarget(t) {
    var ms = t.replyAt ? Date.parse(t.replyAt) : NaN;
    var prefs = (Array.isArray(t.prefs) ? t.prefs : []).map(str).slice(0, 3);
    return {
      targetId: str(t.targetId),
      region: str(t.region),
      loc: locOf(t.lat, t.lng),
      sent: t.sent === true,
      replied: t.replied === true,
      excluded: t.excluded === true,
      reviewRequired: t.reviewRequired === true,
      replyKey: isNaN(ms) ? Infinity : ms,
      prefs: prefs.filter(isDate),
      badPref: prefs.some(function (p) { return p !== '' && !isDate(p); })
    };
  }
  // 1: 회신 + 희망일 있음, 2: 회신 + 희망일 없음, 3: 발송 후 미회신
  function tierOf(t) { return t.replied && t.prefs.length ? 1 : t.replied ? 2 : 3; }
  function cmpTarget(a, b) {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.replyKey !== b.replyKey) return a.replyKey < b.replyKey ? -1 : 1;
    return cmpStr(a.targetId, b.targetId);
  }

  // ---------- 점유 상태 ----------
  function newOcc() { return { byDate: {}, all: [] }; }
  function addOcc(occ, v) {
    occ.all.push(v);
    (occ.byDate[v.date] = occ.byDate[v.date] || []).push(v);
  }
  function dayOf(occ, date) { return occ.byDate[date] || []; }
  function countOn(day, id) {
    var n = 0;
    for (var i = 0; i < day.length; i++) if (day[i].staffIds.indexOf(id) >= 0) n++;
    return n;
  }
  // 담당자 id 의 기존 방문과 [s, e) 가 여유시간(+예상 이동)을 지키며 떨어져 있는지 본다.
  function gapOk(day, id, s, e, loc, cfg) {
    for (var i = 0; i < day.length; i++) {
      var v = day[i];
      if (v.staffIds.indexOf(id) < 0) continue;
      var gap, need;
      if (v.endMin <= s) {
        gap = s - v.endMin;
        need = cfg.bufferMin + travelMinOrZero(v.loc, loc, cfg);
      } else if (e <= v.startMin) {
        gap = v.startMin - e;
        need = cfg.bufferMin + travelMinOrZero(loc, v.loc, cfg);
      } else {
        return false;
      }
      if (gap < need) return false;
    }
    return true;
  }
  function windowStarts(cfg) {
    var out = [], first = toMin(cfg.windowStart), last = toMin(cfg.windowEnd);
    for (var s = first; s + cfg.durationMin <= last; s += cfg.slotStepMin) out.push(s);
    return out;
  }
  function nearestKm(day, loc) {
    var best = null;
    if (!loc) return null;
    day.forEach(function (v) {
      var km = kmBetween(loc, v.loc);
      if (km !== null && (best === null || km < best)) best = km;
    });
    return best;
  }
  function betterCand(a, b) {
    if ((a.km === null) !== (b.km === null)) return a.km !== null;
    if (a.km !== null && a.km !== b.km) return a.km < b.km;
    if (a.startMin !== b.startMin) return a.startMin < b.startMin;
    return cmpStr(a.staffIds.join('|') + '#' + (a.teamId || ''), b.staffIds.join('|') + '#' + (b.teamId || '')) < 0;
  }
  // 한 날짜에서 가장 좋은 (조, 시작 시각) 을 고른다. 가까운 방문지 우선(동선), 그다음 이른 시각.
  function findSlot(date, pairs, t, cfg, occ) {
    var day = dayOf(occ, date), starts = windowStarts(cfg), best = null;
    pairs.forEach(function (p) {
      for (var i = 0; i < starts.length; i++) {
        var s = starts[i], e = s + cfg.durationMin;
        var fits = p.staffIds.every(function (id) {
          return countOn(day, id) < cfg.dailyMaxPerStaff && gapOk(day, id, s, e, t.loc, cfg);
        });
        if (fits) {
          var cand = { date: date, startMin: s, endMin: e, staffIds: p.staffIds.slice(), teamId: p.teamId, km: nearestKm(day, t.loc) };
          if (!best || betterCand(cand, best)) best = cand;
          break;
        }
      }
    });
    return best;
  }
  function findFirst(dateList, t, cfg, occ, pairsFor) {
    for (var i = 0; i < dateList.length; i++) {
      var slot = findSlot(dateList[i], pairsFor(dateList[i]), t, cfg, occ);
      if (slot) return slot;
    }
    return null;
  }
  // 같은 날 방문을 최근접 순서(nearest-neighbour)로 정렬한다. 좌표를 모르는 방문은 가까운 후보가 없을 때 시작 시각 순으로 붙인다.
  function routeDay(list) {
    var rest = list.slice().sort(function (a, b) { return a.startMin - b.startMin || cmpStr(a.targetId, b.targetId); });
    var route = [rest.shift()];
    while (rest.length) {
      var last = route[route.length - 1], best = -1, bestKm = null;
      rest.forEach(function (v, i) {
        var km = kmBetween(last.loc, v.loc);
        if (km === null) return;
        if (bestKm === null || km < bestKm) { best = i; bestKm = km; }
      });
      if (best < 0) best = 0;
      route.push(rest.splice(best, 1)[0]);
    }
    return route;
  }

  // ---------- 자동배정 ----------
  function assignVisits(input) {
    var inp = input || {};
    var warnings = [];
    var norm = normalizeConfig(inp.seminar);
    var cfg = norm.cfg;
    norm.errors.forEach(function (m) { warnings.push(warn('invalid_config', m)); });
    if (norm.errors.length) return { proposals: [], unassigned: [], warnings: warnings, stats: {}, replacementSuggestions: [] };

    var dates = dateRange(cfg.startDate, cfg.endDate);
    var staff = normalizeStaff(inp.staff, warnings);
    var participating = staff.filter(function (s) { return s.participation === '참여'; });
    var byStaff = {};
    staff.forEach(function (s) { byStaff[s.staffId] = s; });

    var targets = [], targetMap = {};
    (inp.targets || []).forEach(function (raw) {
      var t = normalizeTarget(raw || {});
      if (!t.targetId) return;
      if (targetMap[t.targetId]) {
        warnings.push(warn('duplicate_target', '같은 업체 ID가 중복되어 첫 항목만 씁니다.', { targetId: t.targetId }));
        return;
      }
      targetMap[t.targetId] = t;
      targets.push(t);
      if (t.replied && !t.sent) warnings.push(warn('replied_without_sent', '회신 기록이 있으나 발송 기록이 없습니다. 자동배정에서 제외합니다.', { targetId: t.targetId }));
      if (t.badPref) warnings.push(warn('invalid_pref', '형식이 잘못된 희망일을 무시합니다.', { targetId: t.targetId }));
    });

    // 고정조: 미리 정한 2인 조만 쓴다. 유동조: 가능한 인원으로 조를 만든다.
    var teams = [];
    if (cfg.teamMode === 'fixed') {
      (Array.isArray(inp.teams) ? inp.teams : []).forEach(function (tm) {
        var ids = ((tm && tm.staffIds) || []).map(str).filter(Boolean).sort(cmpStr);
        var tid = str(tm && tm.teamId) || ids.join('+');
        if (ids.length !== 2 || ids[0] === ids[1]) {
          warnings.push(warn('team_size', '고정조는 서로 다른 담당자 2명이어야 합니다.', { teamId: tid }));
          return;
        }
        // 같은 담당자가 두 조에 들어가면 동시에 두 방문에 묶인다. 그 조는 건너뛰고 경고한다.
        var dupStaff = ids.filter(function (id) { return teams.some(function (other) { return other.staffIds.indexOf(id) >= 0; }); });
        if (dupStaff.length) {
          warnings.push(warn('team_duplicate_staff', '같은 담당자가 여러 고정조에 들어 있어 이 조는 쓰지 않습니다.', { teamId: tid, staffId: dupStaff[0] }));
          return;
        }
        ids.forEach(function (id) {
          if (!byStaff[id]) warnings.push(warn('team_unknown_staff', '고정조에 등록되지 않은 담당자가 있습니다.', { teamId: tid, staffId: id }));
        });
        teams.push({ teamId: tid, staffIds: ids });
      });
      var inTeam = {};
      teams.forEach(function (tm) { tm.staffIds.forEach(function (id) { inTeam[id] = true; }); });
      participating.forEach(function (s) {
        if (!inTeam[s.staffId]) warnings.push(warn('staff_without_team', '고정조에 속하지 않은 담당자는 자동배정에 들어가지 않습니다.', { staffId: s.staffId }));
      });
    }

    if (participating.length === 0) {
      warnings.push(warn('no_staff', '참여 인원이 없어 배정할 수 없습니다.'));
    } else if (participating.length % 2 === 1) {
      warnings.push(warn('odd_staff', '참여 인원이 홀수입니다. 1명은 2인 1조로 묶이지 않으며 단독 배정하지 않습니다.', { count: participating.length }));
    }
    if (cfg.teamMode === 'flexible') {
      var oddDays = dates.filter(function (d) {
        return participating.filter(function (s) { return isAvailable(s, d); }).length % 2 === 1;
      });
      if (oddDays.length) warnings.push(warn('odd_staff_days', '참여 가능 인원이 홀수인 날이 있습니다. 남는 1명은 단독 배정하지 않습니다.', { dates: oddDays }));
    }

    var pairCache = {};
    function pairsFor(date) {
      if (pairCache[date]) return pairCache[date];
      var ok = {}, out = [];
      participating.forEach(function (s) { if (isAvailable(s, date)) ok[s.staffId] = true; });
      if (cfg.teamMode === 'fixed') {
        teams.forEach(function (tm) {
          if (tm.staffIds.every(function (id) { return ok[id]; })) out.push({ staffIds: tm.staffIds, teamId: tm.teamId });
        });
      } else {
        var eligible = Object.keys(ok).sort(cmpStr);
        for (var i = 0; i < eligible.length; i++) {
          for (var j = i + 1; j < eligible.length; j++) out.push({ staffIds: [eligible[i], eligible[j]], teamId: null });
        }
      }
      pairCache[date] = out;
      return out;
    }

    // 확정 일정: 변경하지 않고 점유 시간으로만 취급한다.
    var occ = newOcc();
    var confirmedIds = {};
    (Array.isArray(inp.confirmed) ? inp.confirmed : []).forEach(function (c) {
      var tid = str(c && c.targetId);
      var ids = ((c && c.staffIds) || []).map(str).filter(Boolean);
      if (!tid || !isDate(c.date) || !isHHMM(c.start) || ids.length !== 2) {
        warnings.push(warn('invalid_confirmed', '확정 일정 형식이 잘못되어 점유 계산에서 뺍니다. 확인하세요.', { targetId: tid }));
        return;
      }
      if (!targetMap[tid]) warnings.push(warn('unknown_confirmed_target', '확정 일정의 업체가 대상 목록에 없습니다.', { targetId: tid }));
      var sMin = toMin(c.start);
      addOcc(occ, {
        targetId: tid, date: c.date, startMin: sMin, endMin: sMin + cfg.durationMin,
        staffIds: ids.slice().sort(cmpStr), loc: targetMap[tid] ? targetMap[tid].loc : null,
        teamId: null, confirmed: true
      });
      confirmedIds[tid] = true;
    });
    occ.all.forEach(function (a, i) {
      occ.all.forEach(function (b, j) {
        if (j <= i || a.date !== b.date) return;
        var shared = a.staffIds.some(function (id) { return b.staffIds.indexOf(id) >= 0; });
        if (shared && a.startMin < b.endMin && b.startMin < a.endMin) {
          warnings.push(warn('confirmed_conflict', '확정 일정끼리 같은 담당자의 시간이 겹칩니다. 변경하지 않고 표시만 합니다.', { targetIds: [a.targetId, b.targetId] }));
        }
      });
    });

    // 배정 대상 분류
    var unassigned = [], sched = [];
    targets.forEach(function (t) {
      if (confirmedIds[t.targetId]) return;
      if (t.excluded) { unassigned.push({ targetId: t.targetId, reasonCode: 'excluded_by_admin' }); return; }
      // 같은 업체에 중복 응답이 있으면 관리자가 확인하기 전까지 자동배정하지 않는다.
      if (t.reviewRequired) { unassigned.push({ targetId: t.targetId, reasonCode: 'response_review' }); return; }
      if (!t.sent) { unassigned.push({ targetId: t.targetId, reasonCode: 'never_sent' }); return; }
      t.tier = tierOf(t);
      sched.push(t);
      if (!t.loc) warnings.push(warn('no_coordinates_for_route', '좌표가 없어 이동거리를 알 수 없습니다. 0으로 보지 않습니다.', { targetId: t.targetId }));
    });
    sched.sort(cmpTarget);

    // 우선순위 라운드 실행
    var placed = {};
    ROUNDS.forEach(function (r) {
      sched.forEach(function (t) {
        if (placed[t.targetId] || t.tier !== r.tier) return;
        var cands = dates;
        if (r.mode === 'pref') {
          var p = t.prefs[r.rank];
          cands = p && p >= cfg.startDate && p <= cfg.endDate ? [p] : [];
          if (!cands.length) return;
        }
        var slot = findFirst(cands, t, cfg, occ, pairsFor);
        if (!slot) return;
        var visit = {
          targetId: t.targetId, date: slot.date, startMin: slot.startMin, endMin: slot.endMin,
          staffIds: slot.staffIds.slice(), teamId: slot.teamId, loc: t.loc, confirmed: false,
          altDate: t.tier === 1 && slot.date !== t.prefs[0], tier: t.tier, region: t.region
        };
        addOcc(occ, visit);
        placed[t.targetId] = visit;
      });
    });

    // 배정되지 않은 업체의 사유
    var windowTooShort = toMin(cfg.windowEnd) - toMin(cfg.windowStart) < cfg.durationMin;
    var pairDays = dates.reduce(function (n, d) { return n + pairsFor(d).length; }, 0);
    sched.forEach(function (t) {
      if (placed[t.targetId]) return;
      var code = t.tier === 3 ? 'no_reply' : windowTooShort ? 'outside_window' : pairDays === 0 ? 'no_available_pair' : 'no_slot_in_period';
      unassigned.push({ targetId: t.targetId, reasonCode: code });
    });

    // 제안 객체 만들기 (날짜별 최근접 순서, 예상 이동시간)
    var byDate = {};
    Object.keys(placed).forEach(function (tid) {
      var v = placed[tid];
      (byDate[v.date] = byDate[v.date] || []).push(v);
    });
    var proposals = [];
    Object.keys(byDate).sort(cmpStr).forEach(function (d) {
      routeDay(byDate[d]).forEach(function (v, k, route) {
        var travel = k === 0
          ? { minutes: null, km: null, known: false, estimate: true, method: estimateTravelMin(null, cfg).method, reason: 'first_of_day' }
          : estimateTravelMin(kmBetween(route[k - 1].loc, v.loc), cfg);
        var codes = [];
        if (v.altDate) codes.push('alt_date');
        if (v.tier === 3) codes.push('no_reply');
        if (!v.loc || (k > 0 && !travel.known)) codes.push('no_coordinates_for_route');
        proposals.push({
          targetId: v.targetId, date: d, start: fromMin(v.startMin), end: fromMin(v.endMin),
          staffIds: v.staffIds, teamId: v.teamId, status: STATUS.proposed,
          travelFromPrevMin: travel, bufferMin: cfg.bufferMin, altDate: v.altDate,
          reasonCodes: codes, routeOrder: k + 1, region: v.region
        });
      });
    });

    // 대체 제안: 확정·제안과 겹치지 않는 후보만 낸다. 적용은 하지 않는다.
    var suggestions = unassigned
      .filter(function (u) { return SUGGEST_FOR.indexOf(u.reasonCode) >= 0; })
      .sort(function (a, b) { return cmpStr(a.targetId, b.targetId); })
      .map(function (u) {
        var t = targetMap[u.targetId], options = [];
        for (var i = 0; i < dates.length && options.length < 3; i++) {
          var slot = findSlot(dates[i], pairsFor(dates[i]), t, cfg, occ);
          if (slot) {
            options.push({
              date: dates[i], start: fromMin(slot.startMin), end: fromMin(slot.endMin),
              staffIds: slot.staffIds, teamId: slot.teamId, status: STATUS.proposed, applied: false
            });
          }
        }
        return { targetId: u.targetId, options: options };
      });

    var load = {};
    proposals.forEach(function (p) { p.staffIds.forEach(function (id) { load[id] = (load[id] || 0) + 1; }); });
    var loadSorted = {};
    Object.keys(load).sort(cmpStr).forEach(function (id) { loadSorted[id] = load[id]; });

    unassigned.sort(function (a, b) { return cmpStr(a.targetId, b.targetId); });
    return {
      proposals: proposals,
      unassigned: unassigned,
      warnings: warnings,
      replacementSuggestions: suggestions,
      stats: {
        targets: targets.length,
        confirmedTargets: Object.keys(confirmedIds).length,
        proposed: proposals.length,
        unassigned: unassigned.length,
        altDate: proposals.filter(function (p) { return p.altDate; }).length,
        participatingStaff: participating.length,
        seminarDays: dates.length,
        staffVisitCounts: loadSorted
      }
    };
  }

  // ---------- 확정 후 승인·변경·취소 (순수 함수, 이력은 삭제하지 않음) ----------
  function emptyState() { return { confirmed: [], cancelled: [], history: [] }; }
  function cloneState(state) {
    var s = state || {};
    return JSON.parse(JSON.stringify({
      confirmed: s.confirmed || [], cancelled: s.cancelled || [], history: s.history || []
    }));
  }
  function reasonError() {
    return { ok: false, code: 'reason_required', errors: ['사유를 입력해야 합니다.'] };
  }
  function slotFrom(raw, durationMin) {
    var ids = ((raw && raw.staffIds) || []).map(str).filter(Boolean);
    var tid = str(raw && raw.targetId), date = str(raw && raw.date), start = str(raw && raw.start);
    if (!tid || !isDate(date) || !isHHMM(start) || ids.length !== 2 || ids[0] === ids[1]) return null;
    var end = isHHMM(raw.end) ? str(raw.end) : fromMin(toMin(start) + (toNum(raw.durationMin) || durationMin));
    if (toMin(end) <= toMin(start)) return null;
    return {
      targetId: tid, date: date, start: start, end: end, staffIds: ids.slice().sort(cmpStr),
      teamId: raw.teamId ? str(raw.teamId) : null,
      bufferMin: pick(raw, 'bufferMin')
    };
  }
  function findConfirmed(state, tid) {
    for (var i = 0; i < state.confirmed.length; i++) if (state.confirmed[i].targetId === tid) return i;
    return -1;
  }
  // 확정 일정과 같은 담당자가 여유시간 안에 겹치는지 본다. 예상 이동시간은 상태에 좌표가 없어 여기서 다시 보지 않는다.
  function conflictWith(state, slot, exceptId) {
    var hit = null;
    state.confirmed.forEach(function (c) {
      if (hit || c.targetId === exceptId || c.date !== slot.date) return;
      if (!c.staffIds.some(function (id) { return slot.staffIds.indexOf(id) >= 0; })) return;
      var a = toMin(c.start), b = toMin(c.end), s = toMin(slot.start), e = toMin(slot.end), buf = slot.bufferMin;
      if (s < b + buf && a < e + buf) hit = c.targetId;
    });
    return hit;
  }
  function rec(action, tid, before, after, reason, at) {
    return { action: action, targetId: tid, before: before, after: after, reason: str(reason), at: at || '' };
  }

  // 제안 → 승인 대기 → 확정. 이력 2행을 남긴다.
  function approveProposal(state, proposal, reason, at) {
    if (str(reason) === '') return reasonError();
    var slot = slotFrom(proposal, DEFAULTS.durationMin);
    if (!slot || !proposal || proposal.status !== STATUS.proposed) {
      return { ok: false, code: 'not_proposal', errors: ['제안 상태의 배정만 승인할 수 있습니다.'] };
    }
    var next = cloneState(state);
    if (findConfirmed(next, slot.targetId) >= 0) return { ok: false, code: 'already_confirmed', errors: ['이미 확정된 업체입니다.'] };
    if (conflictWith(next, slot, null)) return { ok: false, code: 'conflict', errors: ['확정 일정과 담당자 시간이 겹칩니다.'] };
    var r1 = rec('승인 대기 전환', slot.targetId, STATUS.proposed, STATUS.pending, reason, at);
    var r2 = rec('확정', slot.targetId, STATUS.pending, STATUS.confirmed, reason, at);
    next.confirmed.push({
      targetId: slot.targetId, date: slot.date, start: slot.start, end: slot.end,
      staffIds: slot.staffIds, teamId: slot.teamId, status: STATUS.confirmed
    });
    next.history.push(r1, r2);
    return { ok: true, state: next, record: r2, records: [r1, r2] };
  }

  // 확정 일정의 날짜·시간·담당자를 바꾼다. 사유 필수.
  function changeConfirmed(state, newSlot, reason, at) {
    if (str(reason) === '') return reasonError();
    var slot = slotFrom(newSlot, DEFAULTS.durationMin);
    if (!slot) return { ok: false, code: 'invalid_slot', errors: ['날짜·시작·종료·담당자 2명을 확인하세요.'] };
    var next = cloneState(state);
    var idx = findConfirmed(next, slot.targetId);
    if (idx < 0) return { ok: false, code: 'not_confirmed', errors: ['확정 상태의 업체가 아닙니다.'] };
    if (conflictWith(next, slot, slot.targetId)) return { ok: false, code: 'conflict', errors: ['변경할 시간에 담당자 일정이 겹칩니다.'] };
    var before = next.confirmed[idx];
    var after = Object.assign({}, before, {
      date: slot.date, start: slot.start, end: slot.end, staffIds: slot.staffIds,
      teamId: slot.teamId !== null ? slot.teamId : before.teamId
    });
    next.confirmed[idx] = after;
    var h = rec('변경', slot.targetId, before, after, reason, at);
    next.history.push(h);
    return { ok: true, state: next, record: h };
  }

  // 확정 일정을 취소한다. 행을 지우지 않고 cancelled 목록으로 옮긴다.
  function cancelConfirmed(state, targetId, reason, at) {
    if (str(reason) === '') return reasonError();
    var next = cloneState(state);
    var tid = str(targetId);
    var idx = findConfirmed(next, tid);
    if (idx < 0) return { ok: false, code: 'not_confirmed', errors: ['확정 상태의 업체가 아닙니다.'] };
    var before = next.confirmed[idx];
    var after = Object.assign({}, before, { status: STATUS.cancelled });
    next.confirmed.splice(idx, 1);
    next.cancelled.push(after);
    var h = rec('취소', tid, before, after, reason, at);
    next.history.push(h);
    return { ok: true, state: next, record: h };
  }

  var api = {
    DEFAULTS: DEFAULTS,
    REASON_CODES: REASON_CODES,
    STATUS: STATUS,
    normalizeConfig: normalizeConfig,
    haversineKm: haversineKm,
    estimateTravelMin: estimateTravelMin,
    assignVisits: assignVisits,
    approveProposal: approveProposal,
    changeConfirmed: changeConfirmed,
    cancelConfirmed: cancelConfirmed,
    emptyState: emptyState
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarAssign = api;
})(typeof window !== 'undefined' ? window : globalThis);
