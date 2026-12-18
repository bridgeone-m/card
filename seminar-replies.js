/* 찾아가는 세미나 — 구글폼 회신 취합 (붙여넣기). 순수 함수: 화면·저장소·네트워크 없음.
 * 브라우저에서는 window.SeminarReplies, Node 테스트에서는 module.exports 로 쓴다.
 *
 * 규칙
 *  - 입력: 구글 폼 응답 시트의 머리글 줄부터 끝까지 복사한 글(탭으로 나뉜 표).
 *  - 읽고 저장하는 것: 업체 연결, 회신 시각(글자 그대로), 희망일(왼쪽부터 1·2·3순위), 참석 의사.
 *    주소·연락처·담당자 이름·메모는 읽지 않고 저장하지 않는다.
 *  - 희망일은 확정이 아니다. 이 모듈은 일정상태를 바꾸지 않는다. 질문서상태만 '회신 완료'로 바꾼다.
 *  - 같은 업체가 여러 줄이면 시트에서 아래쪽 줄(나중 회신)을 쓴다. 앞 줄은 SUPERSEDED 로 표시한다.
 *  - 업체 연결: 사업자번호(숫자만)가 같으면 그 업체, 없으면 이름(공백·(주)·주식회사 등을 뺀 뒤 같을 때).
 *    후보가 둘 이상이면 연결하지 않는다(AMBIGUOUS). 사람이 미리보기에서 직접 고를 수 있다.
 *  - 회신율 = 회신 완료 대상 ÷ 진행 대상. 세미나 전용 지표이며 기존 KPI와 다르다.
 */
(function (root) {
  'use strict';

  var Core = root.SeminarCore || (typeof require === 'function' ? require('./seminar-core.js') : null);

  function str(v) { return v === null || v === undefined ? '' : String(v).replace(/\u00a0/g, ' ').trim(); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // 탭으로 나뉜 표를 줄·칸 배열로 바꾼다. 맨 뒤 빈 줄은 버린다.
  function parseTable(text) {
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    while (lines.length && str(lines[lines.length - 1]) === '') lines.pop();
    while (lines.length && str(lines[0]) === '') lines.shift();
    return lines.map(function (l) { return l.split('\t'); });
  }

  // 머리글 이름으로 칸을 찾는다. 질문 글이 조금 달라도 낱말로 찾는다.
  function detectColumns(headers) {
    var col = { time: -1, company: -1, biz: -1, dates: [], attend: -1, ignored: [] };
    headers.forEach(function (h, i) {
      var s = str(h).replace(/\s+/g, '');
      if (!s) return;
      if (col.time < 0 && /타임스탬프|제출|응답시간|응답일시|timestamp/i.test(s)) { col.time = i; return; }
      if (col.biz < 0 && /사업자/.test(s)) { col.biz = i; return; }
      if (col.company < 0 && /업체명|회사명|상호|업체이름|회사이름/.test(s)) { col.company = i; return; }
      if (/희망|방문|날짜|일자/.test(s) && !/연락|전화|이메일/.test(s)) { col.dates.push(i); return; }
      if (col.attend < 0 && /참석/.test(s)) { col.attend = i; return; }
      col.ignored.push(i);
    });
    return col;
  }

  // 날짜 글을 2026-02-24 모양으로. 읽을 수 없으면 글을 그대로 둔다.
  function toIsoDate(raw) {
    var s = str(raw);
    var m = s.match(/(\d{4})\s*[.\-\/년]\s*(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})/);
    if (!m) return s;
    return m[1] + '-' + pad(Number(m[2])) + '-' + pad(Number(m[3]));
  }

  function normName(s) {
    return str(s).replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, '').replace(/[\s()\[\]·.,\-_]/g, '').toLowerCase();
  }

  // 붙여넣은 글을 회신 줄로 읽는다. 머리글이 없거나 업체 칸이 없으면 ok:false.
  function parseReplies(text) {
    var rows = parseTable(text);
    if (rows.length < 2) return { ok: false, message: '머리글 줄과 회신 줄을 함께 붙여넣어 주세요.' };
    var headers = rows[0];
    var col = detectColumns(headers);
    if (col.company < 0 && col.biz < 0) {
      return { ok: false, message: '업체명 또는 사업자번호 칸을 찾지 못했습니다. 머리글 줄까지 복사했는지 확인해 주세요.' };
    }
    var out = [];
    for (var r = 1; r < rows.length; r++) {
      var cells = rows[r];
      var empty = cells.every(function (c) { return str(c) === ''; });
      if (empty) continue;
      out.push({
        line: r + 1,
        submittedAt: col.time >= 0 ? str(cells[col.time]) : '',
        company: col.company >= 0 ? str(cells[col.company]) : '',
        bizRegNo: col.biz >= 0 ? str(cells[col.biz]).replace(/\D/g, '') : '',
        prefs: col.dates.slice(0, 3).map(function (i) { return toIsoDate(cells[i]); }),
        attend: col.attend >= 0 ? str(cells[col.attend]) : ''
      });
    }
    return {
      ok: true,
      rows: out,
      columns: { time: col.time >= 0, company: col.company >= 0, biz: col.biz >= 0, dates: col.dates.length, attend: col.attend >= 0 },
      // 저장하지 않는 칸의 머리글 이름만 보여 준다(값은 보여 주지 않는다).
      ignoredHeaders: col.ignored.map(function (i) { return str(headers[i]); }).filter(function (x) { return x; })
    };
  }

  // 회신 줄을 협약사 목록(companies: [{id, name, bizRegNo}])과 맞춘다.
  function matchReplies(rows, companies) {
    var byBiz = {}, byName = {};
    (companies || []).forEach(function (c) {
      var b = str(c.bizRegNo).replace(/\D/g, '');
      if (b) (byBiz[b] = byBiz[b] || []).push(c);
      var n = normName(c.name);
      if (n) (byName[n] = byName[n] || []).push(c);
    });
    return (rows || []).map(function (r) {
      var cands = null, how = '';
      if (r.bizRegNo && byBiz[r.bizRegNo]) { cands = byBiz[r.bizRegNo]; how = '사업자번호'; }
      else if (r.company && byName[normName(r.company)]) { cands = byName[normName(r.company)]; how = '업체명'; }
      if (!cands) return Object.assign({}, r, { status: 'NOT_FOUND', how: '', companyId: '', companyName: '' });
      if (cands.length > 1) return Object.assign({}, r, { status: 'AMBIGUOUS', how: how, companyId: '', companyName: '' });
      return Object.assign({}, r, { status: 'MATCHED', how: how, companyId: String(cands[0].id), companyName: String(cands[0].name) });
    });
  }

  // 같은 업체가 여러 줄이면 아래쪽(나중) 줄만 남기고 앞 줄은 SUPERSEDED로 바꾼다.
  function pickLatest(rows) {
    var last = {};
    rows.forEach(function (r, i) { if (r.status === 'MATCHED') last[r.companyId] = i; });
    return rows.map(function (r, i) {
      if (r.status !== 'MATCHED') return r;
      return last[r.companyId] === i ? r : Object.assign({}, r, { status: 'SUPERSEDED' });
    });
  }

  function toMs(now) {
    if (now instanceof Date) return now.getTime();
    if (typeof now === 'number') return now;
    var p = Date.parse(now);
    return isNaN(p) ? Date.now() : p;
  }

  // 맞춘 회신을 저장 상태에 반영한다. 일정상태는 건드리지 않는다.
  function applyReplies(store, seminarRow, rows, actor, now, rnd) {
    var next = JSON.parse(JSON.stringify(Core.normalizeStore(store)));
    var sid = seminarRow['세미나ID'], year = seminarRow['연도'];
    var t = new Date(toMs(now)).toISOString();
    var who = str(actor && (actor.label || actor.name)) || '담당자';
    var applied = [], skipped = [];
    (rows || []).forEach(function (r) {
      if (r.status !== 'MATCHED' || !r.companyId) { skipped.push({ line: r.line, reason: r.status }); return; }
      var target = next.targets.filter(function (x) {
        return x['세미나ID'] === sid && String(x['업체고유번호']) === String(r.companyId);
      })[0];
      if (!target) { skipped.push({ line: r.line, reason: 'NOT_IN_SEMINAR' }); return; }
      if (target['대상여부'] === '제외') { skipped.push({ line: r.line, reason: 'EXCLUDED' }); return; }
      var before = target['질문서상태'];
      target['질문서상태'] = '회신 완료';
      target['수정일시'] = t;
      target['수정자'] = who;
      Core.makeChange(next, {
        seminarId: sid, year: year, entity: 'target', targetId: target['기록ID'], action: '구글폼 회신',
        before: before,
        after: { 질문서상태: '회신 완료', 회신시각: r.submittedAt, 희망일: r.prefs, 참석의사: r.attend },
        reason: '구글폼 회신 붙여넣기', actor: actor, now: now, rnd: rnd
      });
      applied.push(r.companyId);
    });
    return { ok: true, store: next, applied: applied, skipped: skipped };
  }

  // 회신율: 진행 대상 중 질문서상태가 '회신 완료'인 업체의 비율. 세미나 전용 지표.
  function replyRate(store, seminarId) {
    var rows = (store.targets || []).filter(function (t) {
      return t['세미나ID'] === seminarId && t['대상여부'] === '진행 대상';
    });
    var responded = rows.filter(function (t) { return t['질문서상태'] === '회신 완료'; }).length;
    return { total: rows.length, responded: responded, rate: rows.length ? Math.round(responded / rows.length * 100) : null };
  }

  var api = {
    parseTable: parseTable, detectColumns: detectColumns, toIsoDate: toIsoDate, normName: normName,
    parseReplies: parseReplies, matchReplies: matchReplies, pickLatest: pickLatest,
    applyReplies: applyReplies, replyRate: replyRate
  };
  root.SeminarReplies = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
