/* 찾아가는 세미나 — 질문서·희망 일정 접수 순수 로직 (화면·네트워크·저장소 없음).
 * 브라우저에서는 window.SeminarIntake, Node 테스트에서는 module.exports 로 쓴다.
 *
 * 저장소는 plain store 객체 {version, responses, batches} 다. 모든 함수는 입력을 바꾸지 않는다.
 *
 * 범위:
 *  - 사전 질문서 응답과 희망일 1~3순위를 하나의 응답 기록으로 묶는다.
 *    구글 폼 실시간 연결은 만들지 않는다. 수신 코드가 저장소에 없으므로 직접 입력과 CSV 불러오기만 쓴다.
 *  - 업체는 업체고유번호로만 연결한다. 업체명으로는 절대 자동 연결하지 않는다. 추측 연결 없음.
 *  - 같은 연도·같은 업체의 응답이 여러 개면 모두 보존하고, 나중에 들어온 쪽을 '중복 의심'으로 표시한다. 삭제하지 않는다.
 *  - 행 단위 문제는 그 행만 '확인 필요'로 두고 다른 행은 막지 않는다. 헤더를 쓸 수 없으면 배치 전체를 거부한다.
 *  - 원문(rawText)은 행의 셀 값을 그대로 담은 JSON 문자열로 저장한다. 저장 시 다시 포맷하지 않는다.
 *  - 회신 순서(replySeq)는 연도별로 회신일시 오름차순, 같으면 행 순서로 매긴다.
 *    배치를 넣으면 같은 연도의 기존 기록 순서도 함께 다시 매겨지며, 바뀐 목록을 seqChanges 로 돌려준다.
 *    (원문·상태·업체 연결은 바뀌지 않는다.)
 */
(function (root) {
  'use strict';

  var CANON = ['업체고유번호', '사업자번호', '회신일시', '희망일1', '희망일2', '희망일3', '질문서응답', '메모'];
  var ALIASES = {
    '업체고유번호': ['업체고유번호', '업체 고유번호', '고유번호', '업체코드', '업체 코드', 'companyId', 'company_id'],
    '사업자번호': ['사업자번호', '사업자 번호', '사업자등록번호', '사업자 등록번호', 'biz_no', 'bizRegNo'],
    '회신일시': ['회신일시', '회신 일시', '타임스탬프', '제출일시', '응답일시', 'timestamp'],
    '희망일1': ['희망일1', '희망일 1', '희망일1순위', '희망일 1순위', '1순위 희망일', '1순위희망일'],
    '희망일2': ['희망일2', '희망일 2', '희망일2순위', '희망일 2순위', '2순위 희망일', '2순위희망일'],
    '희망일3': ['희망일3', '희망일 3', '희망일3순위', '희망일 3순위', '3순위 희망일', '3순위희망일'],
    '질문서응답': ['질문서응답', '질문서 응답', '사전질문서', '사전 질문서', '질문서답변', '질문서 답변'],
    '메모': ['메모', '비고', '참고사항']
  };
  var STATUS = ['정상', '중복 의심', '확인 필요'];
  var MAX_PREFERENCES = 3;
  var HARD_PREFERENCE_CODES = ['invalid_preferred_date', 'preference_gap', 'too_many_preferences',
    'duplicate_preference', 'unmapped_preference_column'];
  var ALIAS_INDEX = Object.create(null);
  var ISO_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})$/;
  var LOCAL_RE = /^(\d{4})([-./])(\d{1,2})\2(\d{1,2})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

  // ---------- 작은 유틸 ----------
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function rawStr(v) { return v === null || v === undefined ? '' : String(v); }
  // 사업자번호는 숫자 10자리로 맞춰 비교한다. 10자리가 아니면 digits 가 null 이다.
  function normBiz(v) {
    var raw = rawStr(v).trim();
    if (raw === '') return { raw: '', digits: null };
    var d = raw.replace(/\D/g, '');
    return { raw: raw, digits: d.length === 10 ? d : null };
  }
  function isObj(v) { return !!v && typeof v === 'object'; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function pad(n, w) {
    var s = String(n);
    while (s.length < w) s = '0' + s;
    return s;
  }
  function calendarOk(y, mo, d) {
    var dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
  }
  function isIsoDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(s));
    return !!m && calendarOk(+m[1], +m[2], +m[3]);
  }
  function nowIso(now) {
    var t = now instanceof Date ? now.getTime() : Date.parse(str(now));
    return new Date(isNaN(t) ? Date.now() : t).toISOString();
  }
  function normHeader(h) { return rawStr(h).replace(/[\s()（）]/g, '').toLowerCase(); }
  function isPreferenceHeader(n) {
    return n === '희망일' || /^희망일\d/.test(n) || /\d순위희망일/.test(n) || /^희망일\d*순위/.test(n);
  }
  function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  Object.keys(ALIASES).forEach(function (canon) {
    ALIASES[canon].forEach(function (alias) { ALIAS_INDEX[normHeader(alias)] = canon; });
  });

  // ---------- 저장소 ----------
  function emptyIntakeStore() { return { version: 1, responses: [], batches: [] }; }
  function normalizeIntakeStore(raw) {
    var s = emptyIntakeStore();
    if (!isObj(raw)) return s;
    if (Array.isArray(raw.responses)) s.responses = raw.responses.filter(function (r) { return isObj(r) && str(r.responseId); });
    if (Array.isArray(raw.batches)) s.batches = raw.batches.filter(function (b) { return isObj(b) && str(b.importBatchId); });
    return s;
  }

  // 대상 업체 목록에서 업체고유번호별 개수를 센다. 문자열 또는 {companyId} / {'업체고유번호'} 객체를 받는다.
  function countIds(list) {
    var m = new Map();
    (Array.isArray(list) ? list : []).forEach(function (v) {
      var k = str(isObj(v) ? (v.companyId || v['업체고유번호']) : v);
      if (k) m.set(k, (m.get(k) || 0) + 1);
    });
    return m;
  }

  // ---------- CSV ----------
  // BOM 제거, CRLF/LF/CR 줄바꿈, 따옴표 안의 쉼표·줄바꿈·"" 이스케이프를 처리한다.
  // 셀 값은 앞뒤 공백을 지우지 않은 원문 그대로 돌려준다. 빈 줄은 건너뛰고 개수만 센다.
  function parseCsv(text) {
    var src = rawStr(text);
    if (src.charCodeAt(0) === 0xFEFF) src = src.slice(1);
    var records = [];
    var cells = [];
    var field = '';
    var inQuotes = false;
    var line = 1;
    var recLine = 1;
    var i = 0;
    var n = src.length;

    function endRecord() {
      cells.push(field);
      records.push({ line: recLine, cells: cells });
      cells = [];
      field = '';
      recLine = line;
    }

    while (i < n) {
      var ch = src.charAt(i);
      if (inQuotes) {
        if (ch === '"') {
          if (src.charAt(i + 1) === '"') { field += '"'; i += 2; continue; }
          inQuotes = false;
          i += 1;
          continue;
        }
        if (ch === '\n') line += 1;
        field += ch;
        i += 1;
        continue;
      }
      if (ch === '"' && field === '') { inQuotes = true; i += 1; continue; }
      if (ch === ',') { cells.push(field); field = ''; i += 1; continue; }
      if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && src.charAt(i + 1) === '\n') i += 1;
        i += 1;
        line += 1;
        endRecord();
        continue;
      }
      field += ch;
      i += 1;
    }
    if (inQuotes) return { headers: [], rows: [], skippedBlank: 0, error: 'unterminated_quote' };
    if (field !== '' || cells.length > 0) endRecord();

    function isBlank(r) { return r.cells.every(function (c) { return str(c) === ''; }); }
    var start = 0;
    while (start < records.length && isBlank(records[start])) start += 1;
    if (start >= records.length) return { headers: [], rows: [], skippedBlank: records.length, error: null };

    var rows = [];
    var skipped = start;
    records.slice(start + 1).forEach(function (r) {
      if (isBlank(r)) { skipped += 1; return; }
      rows.push({ line: r.line, cells: r.cells });
    });
    return { headers: records[start].cells, rows: rows, skippedBlank: skipped, error: null };
  }

  // 헤더 별칭을 정규 필드로 바꾼다. 알 수 없는 헤더는 버리지 않고 unknown 에 담는다.
  // 업체고유번호 열이 없거나 여러 개면 usable 이 false 가 된다.
  function mapHeaders(headers) {
    var list = Array.isArray(headers) ? headers : [];
    var fields = {};
    var unknown = [];
    var duplicates = [];
    var mapping = [];
    list.forEach(function (h, idx) {
      var name = normHeader(h);
      var canon = name && hasOwn(ALIAS_INDEX, name) ? ALIAS_INDEX[name] : null;
      if (canon && fields[canon]) {
        duplicates.push({ field: canon, headers: [fields[canon].header, rawStr(h)] });
        canon = null;
      } else if (canon) {
        fields[canon] = { index: idx, header: rawStr(h) };
        mapping.push({ header: rawStr(h), field: canon });
        return;
      }
      mapping.push({ header: rawStr(h), field: null });
      unknown.push({ index: idx, header: rawStr(h), preference: isPreferenceHeader(name) });
    });
    var reason = null;
    if (!fields['업체고유번호']) reason = 'no_company_column';
    else if (duplicates.some(function (d) { return d.field === '업체고유번호'; })) reason = 'duplicate_company_column';
    return {
      usable: reason === null,
      reason: reason,
      fields: fields,
      mapping: mapping,
      unknown: unknown,
      unknownHeaders: unknown.map(function (u) { return u.header; }),
      duplicates: duplicates,
      missing: CANON.filter(function (f) { return !fields[f]; })
    };
  }

  // ---------- 날짜 · 회신일시 ----------
  // 'YYYY-MM-DD', 'YYYY.MM.DD', 'YYYY/M/D' 를 받아 'YYYY-MM-DD' 로 바꾼다. 실패하면 value 는 null 이다.
  function normalizeDate(value) {
    var s = str(value);
    if (!s) return { value: null, reason: 'empty' };
    var m = /^(\d{4})([-./])(\d{1,2})\2(\d{1,2})$/.exec(s);
    if (!m) return { value: null, reason: 'unsupported_format' };
    var y = Number(m[1]);
    var mo = Number(m[3]);
    var d = Number(m[4]);
    if (!calendarOk(y, mo, d)) return { value: null, reason: 'invalid_calendar_date' };
    return { value: pad(y, 4) + '-' + pad(mo, 2) + '-' + pad(d, 2), reason: null };
  }

  // 회신일시를 UTC ISO 문자열로 바꾼다.
  // offset 이 있는 ISO 형식은 그 offset 을 쓰고, offset 이 없는 형식은 한국 표준시(UTC+9)로 본다. 날짜만 있는 값은 거부한다.
  function normalizeReplyAt(value) {
    var s = str(value);
    if (!s) return { iso: null, reason: 'empty' };
    var m = ISO_RE.exec(s);
    var offsetMin = 0;
    var parts;
    if (m) {
      var z = m[7];
      if (z !== 'Z') {
        var sign = z.charAt(0) === '-' ? -1 : 1;
        var digits = z.slice(1).replace(':', '');
        offsetMin = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)));
      }
      parts = [m[1], m[2], m[3], m[4], m[5], m[6] || '0'];
    } else {
      m = LOCAL_RE.exec(s);
      if (!m) return { iso: null, reason: 'unsupported_format' };
      offsetMin = 9 * 60;
      parts = [m[1], m[3], m[4], m[5], m[6], m[7] || '0'];
    }
    var y = Number(parts[0]);
    var mo = Number(parts[1]);
    var d = Number(parts[2]);
    var hh = Number(parts[3]);
    var mi = Number(parts[4]);
    var ss = Number(parts[5]);
    if (!calendarOk(y, mo, d) || hh > 23 || mi > 59 || ss > 59) return { iso: null, reason: 'invalid_datetime' };
    var ms = Date.UTC(y, mo - 1, d, hh, mi, ss) - offsetMin * 60000;
    return { iso: new Date(ms).toISOString(), reason: null };
  }

  // ---------- 행 검증 (CSV 행과 직접 입력이 같은 규칙을 쓴다) ----------
  // get(field) 는 정규 필드의 원문 문자열을 돌려준다. env: {knownCounts, startDate, endDate, extraPrefCount, overflow}
  function evaluateRow(get, env) {
    var issues = [];
    function add(code, message, blocking) {
      issues.push({ code: code, message: message, blocking: blocking !== false });
    }

    var companyRaw = str(get('업체고유번호'));
    var companyId = null;
    if (!companyRaw) {
      add('no_company_id', '업체고유번호가 없어 대상 업체와 연결할 수 없습니다.');
    } else {
      var hits = env.knownCounts.get(companyRaw) || 0;
      if (hits === 0) add('unknown_company_id', '세미나 대상 업체 목록에 없는 업체고유번호입니다.');
      else if (hits > 1) add('ambiguous_company_id', '대상 업체 목록에서 이 업체고유번호가 여러 번 나옵니다.');
      else companyId = companyRaw;
    }

    // 사업자번호는 보조 검증이다. 연결 기준은 업체고유번호뿐이며, 두 값이 다르면 자동 연결하지 않고 관리자 확인으로 돌린다.
    var bizCheck = '미입력';
    var respBiz = normBiz(get('사업자번호'));
    if (respBiz.raw !== '') {
      if (respBiz.digits === null) {
        bizCheck = '대조 불가';
        add('biz_format', '사업자번호 형식을 읽을 수 없어 대조하지 못했습니다.', false);
      } else if (!companyId) {
        bizCheck = '대조 불가';
      } else {
        var companyBiz = env.bizMap ? normBiz(env.bizMap[companyId]).digits : null;
        if (!companyBiz) {
          bizCheck = '대조 불가';
          add('biz_unverifiable', '고객관리카드에 이 업체의 사업자번호가 없거나 확인할 수 없어 대조하지 못했습니다.', false);
        } else if (companyBiz === respBiz.digits) {
          bizCheck = '일치';
        } else {
          bizCheck = '불일치';
          add('biz_mismatch', '업체고유번호와 사업자번호가 다릅니다. 자동 연결하지 않고 관리자가 확인합니다.');
          companyId = null;
        }
      }
    }

    var rep = normalizeReplyAt(get('회신일시'));
    var replyRaw = rawStr(get('회신일시'));
    if (rep.reason === 'empty') add('missing_reply_at', '회신일시가 없습니다.');
    else if (rep.reason) add('invalid_reply_at', '회신일시 형식을 읽을 수 없습니다.');

    var slots = [1, 2, 3].map(function (k) {
      return { rank: k, raw: rawStr(get('희망일' + k)), date: null, status: 'empty' };
    });
    slots.forEach(function (s) {
      if (str(s.raw) === '') return;
      var nd = normalizeDate(s.raw);
      if (nd.value) { s.date = nd.value; s.status = 'ok'; }
      else {
        s.status = 'invalid';
        add('invalid_preferred_date', '희망일' + s.rank + ' 형식을 읽을 수 없습니다 (' + nd.reason + ').');
      }
    });
    var filled = slots.filter(function (s) { return s.status !== 'empty'; }).length;
    var gap = slots.some(function (s, idx) {
      return s.status === 'empty' && slots.slice(idx + 1).some(function (t) { return t.status !== 'empty'; });
    });
    if (gap) add('preference_gap', '희망일 순위 칸이 비어 있고 뒤 순위에 값이 있습니다. 순위를 확인하세요.');
    var extra = env.extraPrefCount || 0;
    var total = filled + extra;
    if (total > MAX_PREFERENCES) add('too_many_preferences', '희망일은 최대 ' + MAX_PREFERENCES + '개까지 받습니다 (' + total + '개).');
    else if (extra > 0) add('unmapped_preference_column', '인식하지 못한 희망일 열에 값이 있습니다.');

    var seen = Object.create(null);
    var dup = false;
    slots.forEach(function (s) {
      if (!s.date) return;
      if (seen[s.date]) { s.status = 'duplicate'; dup = true; }
      else seen[s.date] = true;
    });
    if (dup) add('duplicate_preference', '같은 날짜가 희망일 여러 순위에 있습니다.');

    slots.forEach(function (s) {
      if (s.status === 'ok' && (s.date < env.startDate || s.date > env.endDate)) s.status = 'out_of_period';
    });
    if (slots.some(function (s) { return s.status === 'out_of_period'; })) add('out_of_period', '희망일이 세미나 기간 밖입니다.');

    if (env.overflow) add('column_count_mismatch', '헤더보다 많은 칸에 값이 있습니다 (쉼표나 따옴표를 확인하세요).');
    // 희망 방문일은 최소 1개 필수다. 0개인 응답은 배정 가능으로 보지 않으므로 확인 필요로 둔다.
    if (total === 0) add('no_preferred_dates', '희망 방문일이 1개도 없습니다. 최소 1개가 필요합니다.');

    var hard = issues.some(function (i) { return HARD_PREFERENCE_CODES.indexOf(i.code) >= 0; });
    return {
      companyId: companyId,
      companyRaw: companyRaw,
      bizCheck: bizCheck,
      replyAt: rep.iso,
      replyRaw: replyRaw,
      preferences: slots.map(function (s) { return { rank: s.rank, raw: s.raw, date: s.date, status: s.status }; }),
      preferredDates: hard ? [] : slots.filter(function (s) { return s.status === 'ok'; }).map(function (s) { return s.date; }),
      outOfPeriodDates: slots.filter(function (s) { return s.status === 'out_of_period'; }).map(function (s) { return s.date; }),
      issues: issues,
      blocking: issues.some(function (i) { return i.blocking; })
    };
  }

  function buildRecord(ev, parts) {
    return {
      responseId: parts.responseId,
      year: parts.year,
      seminarId: parts.seminarId,
      companyId: ev.companyId,
      companyIdRaw: ev.companyRaw,
      bizCheck: ev.bizCheck,
      // 배정 엔진에 넘길 수 있는 응답인지. 업체가 연결되고, 희망일이 1개 이상 있고, 막는 문제가 없어야 한다.
      assignable: !ev.blocking && !!ev.companyId && ev.preferredDates.length >= 1,
      preferences: ev.preferences,
      preferredDates: ev.preferredDates,
      outOfPeriodDates: ev.outOfPeriodDates,
      questionnaireAnswer: parts.questionnaireAnswer,
      memo: parts.memo,
      replyAt: ev.replyAt,
      replyAtRaw: ev.replyRaw,
      replySeq: null,
      source: parts.source,
      importBatchId: parts.importBatchId,
      importedAt: parts.importedAt,
      status: ev.blocking ? '확인 필요' : '정상',
      issues: ev.issues,
      duplicateOf: null,
      line: parts.line,
      rawText: parts.rawText,
      unknownFields: parts.unknownFields
    };
  }

  // 연도별로 회신일시 오름차순 순서를 매긴다. 회신일시가 없는 기록은 null 이다. 같은 시각이면 배열 순서(행 순서)를 따른다.
  // list 의 기록 객체를 직접 고친다. 호출 전에 복사본을 넘겨야 한다. 바뀐 항목을 changes 로 돌려준다.
  function assignReplySeq(list) {
    var changes = [];
    var byYear = new Map();
    list.forEach(function (r, idx) {
      var y = String(r.year);
      if (!byYear.has(y)) byYear.set(y, []);
      byYear.get(y).push(idx);
    });
    function setSeq(r, seq) {
      if (r.replySeq === seq) return;
      changes.push({ responseId: r.responseId, from: r.replySeq === undefined ? null : r.replySeq, to: seq });
      r.replySeq = seq;
    }
    byYear.forEach(function (idxs) {
      var dated = idxs.filter(function (i) { return !!list[i].replyAt; }).sort(function (a, b) {
        var x = list[a].replyAt;
        var y = list[b].replyAt;
        if (x < y) return -1;
        if (x > y) return 1;
        return a - b;
      });
      dated.forEach(function (i, k) { setSeq(list[i], k + 1); });
      idxs.filter(function (i) { return !list[i].replyAt; }).forEach(function (i) { setSeq(list[i], null); });
    });
    return changes;
  }

  function checkContext(c) {
    var year = Number(c.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return { reason: 'year_invalid', detail: '연도는 2000~2100 사이 정수여야 합니다.' };
    }
    var sem = isObj(c.seminar) ? c.seminar : {};
    if (!str(sem.seminarId)) return { reason: 'seminar_invalid', detail: '세미나 ID가 없습니다.' };
    if (!isIsoDate(sem.startDate) || !isIsoDate(sem.endDate) || str(sem.startDate) > str(sem.endDate)) {
      return { reason: 'seminar_invalid', detail: '세미나 기간(YYYY-MM-DD)이 올바르지 않습니다.' };
    }
    return null;
  }

  function defaultBatchId() { return 'IMP-' + Date.now().toString(36); }

  function makeResponseId(c, batchId, n) {
    if (typeof c.newId === 'function') return String(c.newId());
    return batchId + '-R' + pad(n, 4);
  }

  // 응답 ID 가 이미 저장된 ID 와 겹치면 뒤에 ~2, ~3 을 붙여 유일하게 만든다. 기존 기록과 링크가 섞이지 않도록 한다.
  function takeUniqueId(usedIds, id) {
    var out = id;
    var k = 2;
    while (usedIds.has(out)) { out = id + '~' + k; k += 1; }
    usedIds.add(out);
    return out;
  }

  function refusedResult(base, c, batchId, importedAt, refusal, rowCount, unknownHeaders) {
    var entry = {
      importBatchId: batchId, source: 'csv', year: Number(c.year), seminarId: str(c.seminar && c.seminar.seminarId),
      importedAt: importedAt, refused: true, reason: refusal.reason, total: rowCount, unknownHeaders: unknownHeaders
    };
    return {
      ok: false, refused: true, reason: refusal.reason, detail: refusal.detail, importBatchId: batchId,
      records: [], queue: [], duplicates: [], unknownHeaders: unknownHeaders, seqChanges: [],
      summary: { total: 0, '정상': 0, '중복 의심': 0, '확인 필요': 0 },
      store: { version: 1, responses: base.responses, batches: base.batches.concat([entry]) }
    };
  }

  // 행 배열을 불러온다. rows 는 parseCsv().rows 형식 [{line, cells}] 이다.
  // ctx: {year, seminar:{seminarId,startDate,endDate}, headers, knownCompanyIds, store, importBatchId, now, newId}
  // 배치 전체를 거부하는 경우는 헤더 사용 불가, 연도·세미나 정보 오류, 행 없음, CSV 파싱 오류뿐이다.
  function importRows(rows, ctx) {
    var c = isObj(ctx) ? ctx : {};
    var base = clone(normalizeIntakeStore(c.store));
    var batchId = str(c.importBatchId) || defaultBatchId();
    var importedAt = nowIso(c.now);
    var mapped = mapHeaders(c.headers);
    var rowCount = Array.isArray(rows) ? rows.length : 0;

    var refusal = null;
    if (c.parseError) refusal = { reason: 'csv_parse_error', detail: 'CSV 형식 오류: 따옴표가 닫히지 않았습니다.' };
    else refusal = checkContext(c);
    if (!refusal && !mapped.usable) {
      refusal = mapped.reason === 'duplicate_company_column'
        ? { reason: 'header_unusable', detail: '업체고유번호 열이 여러 개입니다.' }
        : { reason: 'header_unusable', detail: '업체고유번호 열이 없습니다.' };
    }
    if (!refusal && rowCount === 0) refusal = { reason: 'no_rows', detail: '불러올 응답 행이 없습니다.' };
    if (refusal) return refusedResult(base, c, batchId, importedAt, refusal, rowCount, mapped.unknownHeaders);

    var Y = Number(c.year);
    var seminarId = str(c.seminar.seminarId);
    var headers = Array.isArray(c.headers) ? c.headers : [];
    var knownCounts = countIds(c.knownCompanyIds);
    var seen = new Map();
    base.responses.forEach(function (r) {
      var k = str(r.companyId);
      if (Number(r.year) === Y && k && !seen.has(k)) seen.set(k, { responseId: r.responseId, fromBatch: false });
    });

    var created = [];
    var dupes = [];
    var usedIds = new Set(base.responses.map(function (r) { return r.responseId; }));
    rows.forEach(function (row, idx) {
      var n = idx + 1;
      var cells = Array.isArray(row && row.cells) ? row.cells : [];
      var get = function (field) {
        var f = mapped.fields[field];
        return f && f.index < cells.length ? rawStr(cells[f.index]) : '';
      };
      var extraPrefCount = mapped.unknown.filter(function (u) {
        return u.preference && u.index < cells.length && str(cells[u.index]) !== '';
      }).length;
      var overflow = cells.slice(headers.length).some(function (v) { return str(v) !== ''; });
      var ev = evaluateRow(get, {
        knownCounts: knownCounts, startDate: str(c.seminar.startDate), endDate: str(c.seminar.endDate),
        extraPrefCount: extraPrefCount, overflow: overflow, bizMap: c.companyBizNo || null
      });
      var unknownFields = {};
      mapped.unknown.forEach(function (u) {
        if (u.index < cells.length && !hasOwn(unknownFields, u.header)) unknownFields[u.header] = rawStr(cells[u.index]);
      });
      var pairs = cells.map(function (v, i) { return [i < headers.length ? rawStr(headers[i]) : null, rawStr(v)]; });
      var record = buildRecord(ev, {
        responseId: takeUniqueId(usedIds, makeResponseId(c, batchId, n)),
        year: Y,
        seminarId: seminarId,
        questionnaireAnswer: get('질문서응답'),
        memo: get('메모'),
        source: 'csv',
        importBatchId: batchId,
        importedAt: importedAt,
        line: row && row.line !== undefined ? row.line : n,
        rawText: JSON.stringify(pairs),
        unknownFields: unknownFields
      });
      if (record.companyId) {
        var prior = seen.get(record.companyId);
        if (prior) {
          record.duplicateOf = prior.responseId;
          if (record.status !== '확인 필요') { record.status = '중복 의심'; record.assignable = false; }
          dupes.push({
            responseId: record.responseId, duplicateOf: prior.responseId, companyId: record.companyId,
            year: Y, scope: prior.fromBatch ? 'same_batch' : 'existing'
          });
        } else {
          seen.set(record.companyId, { responseId: record.responseId, fromBatch: true });
        }
      }
      created.push(record);
    });

    var all = base.responses.concat(created);
    var changes = assignReplySeq(all);
    var createdSet = new Set(created);
    var finalCreated = all.filter(function (r) { return createdSet.has(r); });
    var queue = finalCreated.filter(function (r) { return r.status === '확인 필요'; }).map(function (r) {
      return {
        responseId: r.responseId, line: r.line, companyIdRaw: r.companyIdRaw,
        reasons: r.issues.filter(function (i) { return i.blocking; }).map(function (i) { return i.code; })
      };
    });
    var count = function (s) { return finalCreated.filter(function (r) { return r.status === s; }).length; };
    var entry = {
      importBatchId: batchId, source: 'csv', year: Y, seminarId: seminarId, importedAt: importedAt,
      refused: false, reason: null, total: finalCreated.length, unknownHeaders: mapped.unknownHeaders,
      skippedBlank: Number(c.skippedBlank) || 0
    };
    return {
      ok: true, refused: false, reason: null, detail: null, importBatchId: batchId,
      records: finalCreated, queue: queue, duplicates: dupes, unknownHeaders: mapped.unknownHeaders,
      seqChanges: changes,
      summary: { total: finalCreated.length, '정상': count('정상'), '중복 의심': count('중복 의심'), '확인 필요': count('확인 필요') },
      store: { version: 1, responses: all, batches: base.batches.concat([entry]) }
    };
  }

  // CSV 텍스트를 읽어 불러온다. 따옴표 오류는 배치 전체 거부다.
  function importCsv(text, ctx) {
    var parsed = parseCsv(text);
    var c = Object.assign({}, isObj(ctx) ? ctx : {});
    if (parsed.error) {
      c.parseError = parsed.error;
      return importRows([], Object.assign(c, { headers: [] }));
    }
    c.headers = parsed.headers;
    c.skippedBlank = parsed.skippedBlank;
    return importRows(parsed.rows, c);
  }

  // ---------- 직접 입력 ----------
  // 직접 입력은 CSV 와 같은 규칙으로 검사하되, 차단 문제가 하나라도 있으면 저장하지 않는다.
  // 중복은 차단하지 않고 경고(warnings)로만 알리며, 저장할 때 '중복 의심'으로 보존한다.
  function manualEvaluate(input, c, store) {
    var inp = isObj(input) ? input : {};
    var get = function (field) { return inp[field] === null || inp[field] === undefined ? '' : String(inp[field]); };
    var ev = evaluateRow(get, {
      knownCounts: countIds(c.knownCompanyIds), startDate: str(c.seminar.startDate),
      endDate: str(c.seminar.endDate), extraPrefCount: 0, overflow: false, bizMap: c.companyBizNo || null
    });
    var warnings = [];
    var dupOf = null;
    if (ev.companyId) {
      var hit = store.responses.filter(function (r) {
        return Number(r.year) === Number(c.year) && str(r.companyId) === ev.companyId;
      })[0];
      if (hit) {
        dupOf = hit.responseId;
        warnings.push({ code: 'duplicate_company_year', message: '같은 업체·같은 연도의 응답이 이미 있습니다. 중복 의심으로 함께 보존합니다.', duplicateOf: hit.responseId });
      }
    }
    var unknownKeys = Object.keys(inp).filter(function (k) { return CANON.indexOf(k) < 0; });
    return { ev: ev, warnings: warnings, dupOf: dupOf, unknownKeys: unknownKeys, inp: inp };
  }

  function validateManual(input, ctx) {
    var c = isObj(ctx) ? ctx : {};
    var refusal = checkContext(c);
    if (refusal) return { ok: false, errors: [{ code: refusal.reason, message: refusal.detail, blocking: true }], warnings: [], duplicateOf: null };
    var store = normalizeIntakeStore(c.store);
    var m = manualEvaluate(input, c, store);
    var errors = m.ev.issues.filter(function (i) { return i.blocking; }).map(function (i) {
      return { code: i.code, message: i.message, blocking: true };
    });
    return { ok: errors.length === 0, errors: errors, warnings: m.warnings, duplicateOf: m.dupOf };
  }

  function addManualResponse(store, input, ctx) {
    var c = isObj(ctx) ? ctx : {};
    var v = validateManual(input, c);
    if (!v.ok) return { ok: false, errors: v.errors, warnings: v.warnings, store: store, record: null };
    var base = clone(normalizeIntakeStore(store));
    var m = manualEvaluate(input, c, base);
    var unknownFields = {};
    m.unknownKeys.forEach(function (k) { unknownFields[k] = rawStr(m.inp[k]); });
    var record = buildRecord(m.ev, {
      responseId: takeUniqueId(new Set(base.responses.map(function (r) { return r.responseId; })),
        makeResponseId(c, str(c.importBatchId) || 'MANUAL', 1)),
      year: Number(c.year),
      seminarId: str(c.seminar.seminarId),
      questionnaireAnswer: rawStr(m.inp['질문서응답']),
      memo: rawStr(m.inp['메모']),
      source: 'manual',
      importBatchId: str(c.importBatchId) || null,
      importedAt: nowIso(c.now),
      line: null,
      rawText: JSON.stringify(m.inp),
      unknownFields: unknownFields
    });
    if (m.dupOf) {
      record.duplicateOf = m.dupOf;
      record.status = '중복 의심';
      record.assignable = false;
    }
    base.responses.push(record);
    assignReplySeq(base.responses);
    return { ok: true, errors: [], warnings: m.warnings, store: base, record: clone(record) };
  }

  // ---------- 헤더 · 날짜 개별 확인용 공개 함수 ----------
  var api = {
    CANON_FIELDS: CANON.slice(),
    ALIASES: clone(ALIASES),
    STATUS: STATUS.slice(),
    MAX_PREFERENCES: MAX_PREFERENCES,
    emptyIntakeStore: emptyIntakeStore,
    normalizeIntakeStore: normalizeIntakeStore,
    parseCsv: parseCsv,
    mapHeaders: mapHeaders,
    normalizeDate: normalizeDate,
    normalizeReplyAt: normalizeReplyAt,
    assignReplySeq: assignReplySeq,
    importRows: importRows,
    importCsv: importCsv,
    validateManual: validateManual,
    addManualResponse: addManualResponse
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarIntake = api;
})(typeof window !== 'undefined' ? window : globalThis);
