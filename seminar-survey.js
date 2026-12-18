/* 작년 세미나 설문(구글 설문 응답 시트) 붙여넣기 해석 — 순수 함수 (화면·저장소·네트워크 없음).
 * 브라우저에서는 window.SeminarSurvey, Node 테스트에서는 module.exports 로 쓴다.
 * · 구글 시트에서 전체를 복사해 붙여넣거나 CSV 내용을 붙여넣는다(탭·쉼표 모두 받는다).
 * · 업체는 이름만 있으므로 자동으로 협약사와 연결하지 않는다. 화면에서 사람이 고른다.
 * · 연락처·담당자 이름·메모는 읽지도 저장하지도 않는다.
 * · 확정여부 '확정N' = N순위 희망일(방문 확정이 아님). 초청세미나 칸의 24·25 = 2026년 2월 24일·25일 초청 세미나 희망일.
 *   두 칸 모두 일정상태는 '미배정'으로 둔다. 연도가 2026이 아니면 '검증 필요'. */
(function (root) {
  'use strict';

  var YEAR = 2026;
  var SEMINAR_NAME = '2026 찾아가는 세미나 (작년 설문 취합)';
  var DEFAULT_RANGE = { start: '2026-01-01', end: '2026-03-31' };
  var H_COMPANY = '시공사명';
  var H_RANKS = ['희망일자 1순위', '희망일자 2순위', '희망일자 3순위'];
  var H_CONFIRM = '확정여부';
  var H_TIME = '시간';
  var H_INVITE = '초청세미나';

  function str(v) { return v === null || v === undefined ? '' : String(v).replace(/\u00a0/g, ' ').trim(); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // 붙여넣은 글을 행·칸으로 나눈다. 칸 안의 줄바꿈은 따옴표로 묶인 경우에만 한 칸으로 본다.
  function parseTable(text) {
    var s = String(text || '').replace(/\r\n?/g, '\n');
    var delim = s.indexOf('\t') >= 0 ? '\t' : ',';
    var rows = [], row = [], cell = '', quoted = false;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (quoted) {
        if (ch === '"') {
          if (s.charAt(i + 1) === '"') { cell += '"'; i++; } else { quoted = false; }
        } else { cell += ch; }
      } else if (ch === '"' && cell === '') {
        quoted = true;
      } else if (ch === delim) {
        row.push(cell); cell = '';
      } else if (ch === '\n') {
        row.push(cell); rows.push(row); row = []; cell = '';
      } else {
        cell += ch;
      }
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  // "2026. 1. 19", "2026.03.13", "2025.3.19", "2026-01-19" 모두 받는다. 실제 없는 날짜는 ''.
  function parseDate(raw) {
    var m = str(raw).match(/^(\d{4})\s*[.\-\/]\s*(\d{1,2})\s*[.\-\/]\s*(\d{1,2})\.?$/);
    if (!m) return '';
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    var dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
    return y + '-' + pad(mo) + '-' + pad(d);
  }

  // "9:00", "10:00", "13:00" → "09:00" 형식. 읽을 수 없으면 ''.
  function parseTime(raw) {
    var m = str(raw).match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return '';
    var h = Number(m[1]), mi = Number(m[2]);
    if (h > 23 || mi > 59) return '';
    return pad(h) + ':' + pad(mi);
  }

  // '확정1' → 1, '확정2' → 2, '확정3' → 3. 그 밖은 0(확정 아님).
  function parseRank(raw) {
    var m = str(raw).match(/확정\s*([123])/);
    return m ? Number(m[1]) : 0;
  }

  // 초청세미나 칸: '24' → 2026-02-24, '25' → 2026-02-25. 그 밖의 값은 ''(화면에서 확인 표시).
  function parseInvite(raw) {
    var v = str(raw);
    if (v === '24' || v === '25') return YEAR + '-02-' + v;
    return '';
  }

  function parseSurvey(text) {
    var table = parseTable(text);
    var hi = -1;
    for (var i = 0; i < table.length; i++) {
      if (table[i].map(str).indexOf(H_COMPANY) >= 0) { hi = i; break; }
    }
    if (hi < 0) {
      return { ok: false, reason: 'NO_HEADER', message: '"시공사명" 머리글을 찾지 못했습니다. 시트의 첫 줄(머리글)부터 복사해 주세요.', rows: [] };
    }
    var head = table[hi].map(str);
    var col = {
      company: head.indexOf(H_COMPANY),
      r1: head.indexOf(H_RANKS[0]), r2: head.indexOf(H_RANKS[1]), r3: head.indexOf(H_RANKS[2]),
      confirm: head.indexOf(H_CONFIRM),
      time: head.indexOf(H_TIME), invite: head.indexOf(H_INVITE)
    };
    var names = { r1: H_RANKS[0], r2: H_RANKS[1], r3: H_RANKS[2], confirm: H_CONFIRM };
    var missing = Object.keys(names).filter(function (k) { return col[k] < 0; }).map(function (k) { return names[k]; });
    if (missing.length) {
      return { ok: false, reason: 'MISSING_COLUMN', message: '필요한 열이 없습니다: ' + missing.join(', '), rows: [] };
    }

    var rows = [];
    for (var j = hi + 1; j < table.length; j++) {
      var cells = table[j];
      var cell = function (idx) { return idx >= 0 ? str(cells[idx]) : ''; };
      var company = cell(col.company);
      if (!company) continue; // 업체 칸이 없는 줄(메모·빈 줄)은 건너뛴다.
      var flags = [];
      var rank = parseRank(cell(col.confirm));
      var dates = [parseDate(cell(col.r1)), parseDate(cell(col.r2)), parseDate(cell(col.r3))];
      var date = rank ? dates[rank - 1] : '';
      var yearOk = !!date && Number(date.slice(0, 4)) === YEAR;
      if (rank && !date) flags.push('확정 날짜를 읽지 못함');
      if (date && !yearOk) flags.push('연도 확인 필요 (' + date + ')');
      var time = col.time >= 0 ? parseTime(cell(col.time)) : '';
      if (rank && !time) flags.push('시간 없음');
      var invRaw = cell(col.invite);
      var invite = parseInvite(invRaw);
      if (invRaw && !invite) flags.push('초청 칸 값 확인 (' + invRaw + ')');
      if (invite && date && invite !== date) flags.push('초청 날짜와 확정 날짜가 다름');
      // 확정N과 초청 24·25는 희망일이다. 방문 확정이 아니므로 '확정'으로 두지 않는다.
      var schedule;
      if (rank && date && !yearOk) schedule = '검증 필요';
      else schedule = '미배정';
      rows.push({
        line: j + 1, company: company, rank: rank, date: date, time: time,
        invite: invite, schedule: schedule, flags: flags
      });
    }
    return { ok: true, reason: '', message: '', rows: rows };
  }

  // 확정N 희망일 중 2026년 날짜의 가장 이른 날과 늦은 날. 없으면 기본 범위.
  function seminarRange(rows) {
    var dates = (rows || []).filter(function (r) { return r.rank && r.date && String(r.date).indexOf(YEAR + '-') === 0; }).map(function (r) { return r.date; }).sort();
    if (!dates.length) return { start: DEFAULT_RANGE.start, end: DEFAULT_RANGE.end };
    return { start: dates[0], end: dates[dates.length - 1] };
  }

  // 설문으로 넣은 업체 중 날짜가 확정('일정상태' = 확정)된 비율. 세미나 전용 지표이며 기존 KPI와 다른 계산이다.
  // '제외'로 표시한 업체는 분모에서 뺀다. 확정은 날짜가 잡혔다는 뜻이고, 실제 참석 여부를 뜻하지 않는다.
  function confirmRate(targets) {
    var list = (targets || []).filter(function (t) { return t && t['대상여부'] !== '제외'; });
    var confirmed = list.filter(function (t) { return t['일정상태'] === '확정'; }).length;
    return { confirmed: confirmed, total: list.length, rate: list.length ? confirmed / list.length : null };
  }

  var api = {
    YEAR: YEAR, SEMINAR_NAME: SEMINAR_NAME, confirmRate: confirmRate,
    parseTable: parseTable, parseDate: parseDate, parseTime: parseTime, parseRank: parseRank, parseInvite: parseInvite,
    parseSurvey: parseSurvey, seminarRange: seminarRange
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarSurvey = api;
})(typeof window !== 'undefined' ? window : globalThis);
