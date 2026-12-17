/* 찾아가는 세미나 성과 — 집단 비교·스냅샷·연도 비교. 순수 계산 (화면·저장소·네트워크 없음).
 * · 집계 공식은 seminar-analysis.js 의 summarizeRows 를 그대로 쓴다. 여기서 새 공식을 만들지 않는다.
 * · 세미나 전용 분석 지표다. 기존 공식 KPI 값·계산 로직과 다르며, MK1–3 중 하나를 전체 활성화율로 쓰지 않는다.
 * · 데이터가 없거나 집계 중이면 0으로 바꾸지 않고 null 과 사유를 준다("미수집", "집계 중").
 * · 스냅샷에는 업체 ID·이름을 넣지 않는다. 집계 수치만 남긴다.
 * 브라우저에서는 window.SeminarPerformance, Node 테스트에서는 module.exports 로 쓴다. */
(function (root) {
  'use strict';
  var A = (typeof require === 'function' && typeof module !== 'undefined' && module.exports)
    ? require('./seminar-analysis.js')
    : root.SeminarAnalysis;

  var EXEC_LABEL = { ATTENDED: '경영진 실제 참석', ABSENT: '경영진 불참', UNKNOWN: '확인 필요' };
  var APP_LABEL = { SWITCHED: '앱 전환 확인', NOT_SWITCHED: '앱 미전환', UNKNOWN: '확인 안 함' };
  var GROUP_KEYS = ['attended', 'notAttended'];

  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }

  // 경영진참석 값(seminar-core EXEC_STATUS). '참석 예정'은 실제 참석이 아니므로 확인 필요로 둔다.
  function execBucket(value) {
    var v = str(value);
    if (v === '실제 참석') return EXEC_LABEL.ATTENDED;
    if (v === '불참') return EXEC_LABEL.ABSENT;
    return EXEC_LABEL.UNKNOWN;
  }
  // 파트너스 앱 상태(seminar-visit appStatus). 기록이 없거나 확인 안 함이면 미전환으로 보지 않는다.
  function appBucket(status) {
    var v = str(status);
    if (v === '정상 접속 확인') return APP_LABEL.SWITCHED;
    if (v === '미완료') return APP_LABEL.NOT_SWITCHED;
    return APP_LABEL.UNKNOWN;
  }

  /* result: SeminarAnalysis.analyzeSeminarGroups 결과(ok=true). 참석 집단의 업체 행을 bucketOf 로 나눈다.
   * bucketOf(행) 는 라벨 문자열을 돌려준다. labels 에 없는 라벨은 묶지 않고 excluded 에 센다. */
  function splitAttended(result, bucketOf, labels) {
    if (!result || result.ok !== true || !result.groups || !result.groups.attended) {
      return { ok: false, reason: 'no_result', buckets: {}, excluded: 0 };
    }
    var g = result.groups.attended;
    var parent = g.status;
    var rows = Array.isArray(g.companies) ? g.companies : [];
    var byLabel = {};
    labels.forEach(function (l) { byLabel[l] = []; });
    var excluded = 0;
    rows.forEach(function (r) {
      var l = bucketOf(r);
      if (byLabel[l]) byLabel[l].push(r); else excluded += 1;
    });
    var buckets = {};
    labels.forEach(function (l) {
      var s = A.summarizeRows(byLabel[l]);
      // 상위 집단이 집계 중·미수집이면 수치는 비워 둔다. 행이 없는 칸은 '해당 없음'이다.
      var st = parent !== 'complete' ? parent : (s.companyCount > 0 ? 'complete' : '해당 없음');
      buckets[l] = {
        label: l,
        companyCount: s.companyCount,
        smallSample: s.smallSample,
        status: st,
        activeRate: { pre: pick(s.pre.activeRate, st), post: pick(s.post.activeRate, st) },
        l2Rate: { pre: pick(s.pre.l2Rate, st), post: pick(s.post.l2Rate, st) },
        l3Rate: { pre: pick(s.pre.l3Rate, st), post: pick(s.post.l3Rate, st) },
        categories: s.categories
      };
    });
    return { ok: true, parentStatus: parent, buckets: buckets, excluded: excluded };
  }

  // 경영진 참석 여부별 (참석 집단 안에서)
  function splitByExecutive(result, execOf) {
    return splitAttended(result, function (r) { return execBucket(execOf(r.companyId)); },
      [EXEC_LABEL.ATTENDED, EXEC_LABEL.ABSENT, EXEC_LABEL.UNKNOWN]);
  }
  // 앱 전환 여부별 (참석 집단 안에서)
  function splitByApp(result, appOf) {
    return splitAttended(result, function (r) { return appBucket(appOf(r.companyId)); },
      [APP_LABEL.SWITCHED, APP_LABEL.NOT_SWITCHED, APP_LABEL.UNKNOWN]);
  }

  function pick(v, status) { return status === 'complete' && v !== null && v !== undefined ? v : null; }
  function groupOf(g) {
    var st = g && g.status ? g.status : '미수집';
    return {
      status: st,
      companyCount: g ? g.companyCount : 0,
      smallSample: !!(g && g.smallSample),
      activeRate: { pre: pick(g && g.pre.activeRate, st), post: pick(g && g.post.activeRate, st) },
      l2Rate: { pre: pick(g && g.pre.l2Rate, st), post: pick(g && g.post.l2Rate, st) },
      l3Rate: { pre: pick(g && g.pre.l3Rate, st), post: pick(g && g.post.l3Rate, st) }
    };
  }

  /* 스냅샷: 집계 수치만 담는다. meta 는 seminarId, windowDays(30|60|90|180|365), year 를 받는다.
   * 같은 세미나·기준일·기간이면 같은 id 를 준다(다시 저장하면 덮어쓴다). */
  function snapshotOf(result, meta) {
    var m = meta || {};
    if (!result || result.ok !== true) return { ok: false, reason: 'no_result' };
    if (m.seminarId === undefined || m.seminarId === null || String(m.seminarId) === '') return { ok: false, reason: 'no_seminar_id' };
    if (A.WINDOW_OPTIONS.indexOf(m.windowDays) < 0) return { ok: false, reason: 'bad_window' };
    var snap = {
      id: String(m.seminarId) + '|' + result.asOf + '|' + m.windowDays,
      seminarId: String(m.seminarId),
      year: m.year === undefined || m.year === null ? null : Number(m.year),
      asOf: result.asOf,
      windowDays: m.windowDays,
      metric: result.metric,
      groups: { attended: groupOf(result.groups.attended), notAttended: groupOf(result.groups.notAttended) }
    };
    return { ok: true, snapshot: snap };
  }

  /* 두 스냅샷 비교. 기간이 다르면 비교하지 않는다. 한쪽이 집계 중·미수집이면 그 항목은 null 이다. */
  function compareSnapshots(a, b) {
    if (!a || !b) return { available: false, reason: 'missing_snapshot' };
    if (a.windowDays !== b.windowDays) return { available: false, reason: 'window_mismatch' };
    var out = { available: true, reason: null, windowDays: a.windowDays, attended: {}, notAttended: {} };
    GROUP_KEYS.forEach(function (k) {
      var ga = a.groups[k], gb = b.groups[k];
      var ok = ga.status === 'complete' && gb.status === 'complete';
      var diff = function (x, y) { return ok && x !== null && y !== null ? y - x : null; };
      out[k] = {
        status: ok ? 'complete' : '비교 불가',
        activeRateDiff: diff(ga.activeRate.post, gb.activeRate.post),
        l2RateDiff: diff(ga.l2Rate.post, gb.l2Rate.post),
        l3RateDiff: diff(ga.l3Rate.post, gb.l3Rate.post)
      };
    });
    return out;
  }

  /* 연도별 성과 표: 연도마다 같은 기간(windowDays)의 가장 최근 기준일 스냅샷을 고른다. */
  function latestByYear(snapshots, windowDays) {
    var best = {};
    (snapshots || []).forEach(function (s) {
      if (!s || s.windowDays !== windowDays || s.year === null || s.year === undefined) return;
      var cur = best[s.year];
      if (!cur || String(s.asOf) > String(cur.asOf)) best[s.year] = s;
    });
    return Object.keys(best).map(Number).sort(function (x, y) { return x - y; }).map(function (y) {
      var s = best[y];
      return { year: y, asOf: s.asOf, seminarId: s.seminarId,
        attended: s.groups.attended, notAttended: s.groups.notAttended };
    });
  }

  var api = {
    EXEC_LABEL: EXEC_LABEL,
    APP_LABEL: APP_LABEL,
    execBucket: execBucket,
    appBucket: appBucket,
    splitAttended: splitAttended,
    splitByExecutive: splitByExecutive,
    splitByApp: splitByApp,
    snapshotOf: snapshotOf,
    compareSnapshots: compareSnapshots,
    latestByYear: latestByYear
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarPerformance = api;
})(typeof window !== 'undefined' ? window : globalThis);
