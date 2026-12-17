/* 찾아가는 세미나 연도별 아카이브 — 순수 계산 (저장·네트워크·DOM 없음).
 * · 입력한 연도의 기록을 11개 항목으로 나누어 요약한다. 아카이브는 저장하지 않고 매번 만든다.
 *   영구 보관은 통합 구글시트 연결 후의 일이다. 지금은 "임시 보기"로만 표시한다.
 * · 연간 보고서 텍스트에는 업체명·연락처·참석자 이름을 넣지 않는다. 건수와 집계 수치만 쓴다.
 * · 기록이 없는 항목은 "기록 없음"이고, 원장·스냅샷이 없어 계산하지 못한 항목은 "미수집"이다. 0으로 바꾸지 않는다.
 * · 세미나 전용 분석 지표다. 공식 KPI 값과 다르고 MK1–3 를 전체 활성화율로 쓰지 않는다.
 * 브라우저에서는 window.SeminarArchive, Node 테스트에서는 module.exports 로 쓴다. */
(function (root) {
  'use strict';
  var isNode = typeof require === 'function' && typeof module !== 'undefined' && module.exports;
  var Visit = isNode ? require('./seminar-visit.js') : root.SeminarVisit;
  var Perf = isNode ? require('./seminar-performance.js') : root.SeminarPerformance;

  var NOTES = [
    '임시 보기입니다. 이 아카이브는 저장되지 않으며, 통합 구글시트 연결 후 영구 보관합니다.',
    '세미나 전용 분석 지표입니다. 공식 KPI 값이 아니며, MK1–3 중 하나를 전체 활성화율로 쓰지 않습니다.',
    '방문·참석 기록은 L2·L3 활동으로 집계하지 않습니다.',
    '보고서에는 업체명·연락처·참석자 이름을 넣지 않고, 건수와 집계 수치만 씁니다.'
  ];
  var DEFAULT_REPORT_WINDOW = 90;

  function arr(v) { return Array.isArray(v) ? v : []; }
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function count(list, pred) { return arr(list).filter(pred || function () { return true; }).length; }
  function section(key, title, n, state, detail) {
    return { key: key, title: title, count: n, state: state, detail: detail };
  }
  function stateOf(n) { return n > 0 ? '기록 있음' : '기록 없음'; }

  /* input: { year, today(YYYY-MM-DD, 기한 초과 계산용), seminars, targets, templates, mails, intake, assignments,
   *          assignmentChanges, visits, appSupport, followUps, snapshots }
   * 모든 배열은 없어도 된다. 없는 자료는 "기록 없음"으로 본다. */
  function buildYearArchive(input) {
    var inp = input || {};
    var year = Number(inp.year);
    if (!year) return { ok: false, reason: 'year_required' };
    var today = str(inp.today);
    var sems = arr(inp.seminars).filter(function (s) { return Number(s['연도']) === year; });
    var targets = arr(inp.targets);
    var mails = arr(inp.mails), intake = arr(inp.intake), visits = arr(inp.visits);
    var apps = arr(inp.appSupport), fus = arr(inp.followUps), snaps = arr(inp.snapshots);
    var assigns = arr(inp.assignments), changes = arr(inp.assignmentChanges);

    var att = { '참석': 0, '미참석': 0, '방문 예정': 0, '보류': 0, '미확정': 0 };
    targets.forEach(function (t) { var s = str(t['참석상태']); if (att[s] !== undefined) att[s] += 1; });
    var execReal = count(targets, function (t) { return str(t['경영진참석']) === '실제 참석'; });
    var tgtUnverified = count(targets, function (t) { return str(t['대상여부']) === '대기'; });

    var appCounts = { '정상 접속 확인': 0, '미완료': 0, '확인 안 함': 0 };
    apps.forEach(function (a) { var s = Visit.appStatus(a); if (appCounts[s] !== undefined) appCounts[s] += 1; });
    var fuSum = Visit.summarizeFollowUps(fus, today);
    var intakeOk = count(intake, function (r) { return str(r.status) === '정상'; });

    var perfRows = Perf.latestByYear(snaps.filter(function (s) { return s.year === year; }), DEFAULT_REPORT_WINDOW);
    var perfState = perfRows.length ? '기록 있음' : '미수집';
    var perfDetail = perfRows.length
      ? '기준 기간 ' + DEFAULT_REPORT_WINDOW + '일 스냅샷 ' + perfRows.length + '건'
      : '활성화 스냅샷이 없습니다. 원장을 불러와 성과 분석에서 스냅샷을 저장하세요.';

    var sections = [
      section('plan', '세미나 기획', sems.length, stateOf(sems.length),
        sems.length ? '세미나 ' + sems.length + '건' : '이 연도에 만든 세미나가 없습니다.'),
      section('mail', '실제 메일 원문', mails.length + arr(inp.templates).length, stateOf(mails.length + arr(inp.templates).length),
        '템플릿 ' + arr(inp.templates).length + '건, 발송 기록 ' + mails.length + '건'),
      section('intake', '질문서 원본 및 응답', intake.length, stateOf(intake.length),
        '응답 ' + intake.length + '건 (정상 ' + intakeOk + '건, 나머지는 확인 필요 또는 중복 의심)'),
      section('roster', '참석 및 미참석 명단', targets.length, stateOf(targets.length),
        '참석 ' + att['참석'] + ' · 미참석 ' + att['미참석'] + ' · 방문 예정 ' + att['방문 예정'] + ' · 보류 ' + att['보류'] + ' · 미확정 ' + att['미확정'] +
        ' · 경영진 실제 참석 ' + execReal + '곳'),
      section('assignment', '담당자 배정 이력', assigns.length + changes.length, stateOf(assigns.length + changes.length),
        '배정 ' + assigns.length + '건, 변경 이력 ' + changes.length + '건'),
      section('visit', '방문 결과', visits.length, stateOf(visits.length),
        '방문 기록 ' + visits.length + '건 (참석자 이름은 아카이브에 넣지 않습니다)'),
      section('appSupport', '앱 지원 결과', apps.length, stateOf(apps.length),
        '정상 접속 확인 ' + appCounts['정상 접속 확인'] + '곳 · 미완료 ' + appCounts['미완료'] + '곳 · 확인 안 함 ' + appCounts['확인 안 함'] + '곳'),
      section('followUp', '후속 조치', fus.length, stateOf(fus.length),
        '전체 ' + fuSum.total + '건 · 진행 ' + fuSum.open + ' · 기한 초과 ' + fuSum.overdue + ' · 보류 ' + fuSum.hold + ' · 완료 ' + fuSum.done),
      section('snapshot', '활성화 스냅샷', snaps.length, stateOf(snaps.length),
        '스냅샷 ' + snaps.length + '건 (기간: ' + Array.from(new Set(snaps.map(function (s) { return s.windowDays; }))).sort(function (a, b) { return a - b; }).join(', ') + '일)'),
      section('performance', '연도별 성과 수치', perfRows.length, perfState, perfDetail),
      section('report', '연간 성과보고서', sems.length ? 1 : 0, sems.length ? '기록 있음' : '기록 없음',
        sems.length ? '아래 보고서 텍스트 참고' : '세미나 기록이 없어 보고서를 만들지 않았습니다.')
    ];

    var warnings = [];
    if (tgtUnverified > 0) warnings.push('대상 업체 ' + tgtUnverified + '곳이 확인 대기입니다. 비활성으로 판정하지 않았습니다.');
    if (fuSum.overdue > 0) warnings.push('기한이 지난 후속 조치가 ' + fuSum.overdue + '건 있습니다.');
    if (!snaps.some(function (s) { return s.year === year; })) warnings.push('활성화 스냅샷이 없어 성과 수치는 미수집입니다.');

    return {
      ok: true, year: year, today: today || null, mode: 'temporary', savedToSheet: false,
      sections: sections, warnings: warnings, notes: NOTES.slice(),
      performance: perfRows,
      seminarNames: sems.map(function (s) { return str(s['세미나명']); })
    };
  }

  /* 보고서 텍스트: 건수와 집계 수치만 쓴다. 업체명·연락처·참석자 이름은 넣지 않는다. */
  function annualReportText(archive) {
    if (!archive || archive.ok !== true) return '';
    var lines = [];
    lines.push(archive.year + '년 찾아가는 세미나 연간 기록 (임시 보기)');
    lines.push('');
    archive.sections.filter(function (s) { return s.key !== 'report'; }).forEach(function (s) {
      lines.push('· ' + s.title + ': ' + s.detail);
    });
    if (archive.performance && archive.performance.length) {
      lines.push('');
      lines.push('연도별 활성화 스냅샷 (기간 ' + DEFAULT_REPORT_WINDOW + '일, 세미나 전용 지표)');
      archive.performance.forEach(function (p) {
        var a = p.attended.activeRate, n = p.notAttended.activeRate;
        lines.push('· ' + p.year + '년 기준일 ' + p.asOf + ': 참석 업체 활성 ' + pct(a.pre) + '→' + pct(a.post) + ' / 미참석 ' + pct(n.pre) + '→' + pct(n.post));
      });
    }
    if (archive.warnings.length) {
      lines.push('');
      archive.warnings.forEach(function (w) { lines.push('※ ' + w); });
    }
    lines.push('');
    archive.notes.forEach(function (n) { lines.push('※ ' + n); });
    return lines.join('\n');
  }
  function pct(v) { return v === null || v === undefined ? '미수집' : (Math.round(v * 1000) / 10).toFixed(1) + '%'; }

  var api = {
    DEFAULT_REPORT_WINDOW: DEFAULT_REPORT_WINDOW,
    NOTES: NOTES.slice(),
    buildYearArchive: buildYearArchive,
    annualReportText: annualReportText
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarArchive = api;
})(typeof window !== 'undefined' ? window : globalThis);
