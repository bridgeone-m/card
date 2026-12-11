// 고객관리카드 → 구글시트 KPI 분석용 단방향 동기화 (crm-sheet-sync).
// 원본은 Firebase다. 이 모듈은 Firebase에서 읽은 값을 시트로 보내기만 하고, 시트에서 되돌리는 경로는 없다.
// 엔드포인트(crmSheetConfig.js의 endpoint)가 비어 있으면 아무것도 보내지 않는다.
// 마지막으로 보낸 값(비교 기준)과 보내지 못한 묶음(재시도 큐)은 이 기기의 localStorage에만 둔다.
// 과거 날짜를 알 수 없으면 현재 날짜를 넣지 않고 "미확인"으로 적는다.
(function (root) {
  'use strict';

  // v3: 묶음 크기를 줄이면서 기존 큐(200행 묶음)를 버리고 전부 다시 계산한다. 단계 기준선도 새로 잡는다.
  var STATE_KEY = 'shin2.crmSheet.state.v3';
  // 수신 쪽은 한 번에 행마다 시트를 쓰므로, 묶음이 크면 20초 안에 끝나지 않는다. 짧은 묶음 + 넉넉한 제한 시간.
  var BATCH_SIZE = 25;
  var TIMEOUT_MS = 60000;
  var DATE_RE = /^(\d{4})[.\-\/](\d{1,2})[.\-\/](\d{1,2})$/;
  var STAGE_KEYS = ['q', 'm1', 'm2', 'mou'];
  var L1_TAB = '기술자문문의';
  var L2_TABS = ['컨설팅요청_통합', '공법설명회이력'];
  var PAY_LABEL = { prepay: '선납', guarantee: '보증보험' };

  // 시트 머리글 순서(수신 쪽 Code.gs HEADERS.company와 같아야 한다). 앞 16열은 예전 시트와 같다.
  var COMPANY_HEADERS = ['업체ID', 'B2B코드', '업체명', '지역', '담당자', '최초 등록일', '질문서 발송일', '질문서 회신일', '1차미팅일', '2차미팅일', 'MOU 체결일', '거래유형', '협약 단계', '지원 단계', '최종 수정일', '동기화 일시', '삭제 여부', '삭제일', '삭제 사유', '1차미팅 예정일', '2차미팅 예정일', '잔디 MOU 알림', '잔디 신규 업체 알림', '잔디 정보변경 알림'];
  var EVENT_HEADERS = ['이벤트키', '업체ID', '업체명', '단계', '변경 전', '변경 후', '변경일시', '변경 사유'];
  var USAGE_HEADERS = ['이용키', '업체ID', '업체명', '서비스 유형', '이용 월', '이용일시', '관련 현장', '최초 이용 여부'];

  function str(v) { return v == null ? '' : String(v).trim(); }
  function pad(n) { return String(n).padStart(2, '0'); }

  // 날짜는 시트에 "YYYY.MM.DD" 텍스트로 쓴다. 시트가 날짜로 바꾸면 월별 집계가 어긋난다.
  function dayText(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return '미확인';
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
  }
  function monthText(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1);
  }
  // 단계 날짜 표시값을 "YYYY.MM.DD"로 맞춘다. 날짜 형식이 아니면 빈 값(알 수 없음).
  function normDay(display) {
    var m = DATE_RE.exec(str(display));
    if (!m) return '';
    return m[1] + '.' + pad(m[2]) + '.' + pad(m[3]);
  }
  // 완료(done)이거나 발송만 된 상태(waiting)의 날짜만 사실로 본다. 예정(scheduled)은 날짜를 쓰지 않는다.
  function stageDay(st) {
    if (!st || (st.state !== 'done' && st.state !== 'waiting')) return '';
    return normDay(st.dateDisplay);
  }
  function regionOf(address) {
    return str(address).split(/\s+/).filter(Boolean).slice(0, 2).join(' ');
  }

  // buildProgressStages(co) 결과([{key,state,dateDisplay}])를 단계별 상태 묶음으로 줄인다.
  function stageSnapshot(stages) {
    var out = {};
    // 단계 배열({ key, state, dateDisplay })을 기대한다. { stages: [...] } 모양이 들어와도 배열을 꺼내 쓴다.
    var list = Array.isArray(stages) ? stages : (stages && Array.isArray(stages.stages) ? stages.stages : []);
    list.forEach(function (st) {
      if (!st || STAGE_KEYS.indexOf(st.key) < 0) return;
      out[st.key] = { state: str(st.state), day: stageDay(st) };
    });
    return out;
  }
  // 협약 확정 기준은 카드 대시보드의 "MOU 체결"과 같다: 단계가 완료됐거나 MOU를 수동으로 확정한 업체.
  // 협약 종료 업체는 MOU 체결 집계에서 빠지므로 '협약 종료'로 따로 표시한다.
  function readAgreement(o, co) {
    var a = null;
    try { a = typeof o.agreement === 'function' ? o.agreement(co) : null; } catch (e) { a = null; }
    a = a || {};
    return { mouConfirmed: a.mouConfirmed === true, terminated: a.terminated === true };
  }
  function agreementStage(snap, agr) {
    var mou = (snap.mou && snap.mou.state === 'done') || (agr && agr.mouConfirmed);
    if (mou && agr && agr.terminated) return '협약 종료';
    if (mou) return 'MOU 체결';
    if (snap.m2 && snap.m2.state === 'done') return '2차미팅 완료';
    if (snap.m1 && snap.m1.state === 'done') return '1차미팅 완료';
    if (snap.q && snap.q.state === 'done') return '질문서 회신';
    if (snap.q && snap.q.day) return '질문서 발송';
    return '질문서 전';
  }
  // 지원 단계(1·2단계)는 요청 기록으로 판정한다. 3·4단계(공고·낙찰·판매)는 이 앱에 없어 시트 밖에서 채운다.
  function supportStage(reqs) {
    var hasL1 = false, hasL2 = false;
    (reqs || []).forEach(function (r) {
      var t = str(r.requestType || r.sourceSheet);
      if (t === L1_TAB) hasL1 = true;
      else if (L2_TABS.indexOf(t) >= 0) hasL2 = true;
    });
    if (hasL2) return '2단계 요청';
    if (hasL1) return '1단계 문의';
    return '';
  }
  function regionAndPay(co) {
    return { region: regionOf(co.address), pay: PAY_LABEL[str(co.payTerms && co.payTerms.type)] || '' };
  }

  // 질문서 발송일·회신일. 앱에 날짜가 있으면 그 값을 쓰고, 없는데 완료/발송 상태면 미확인으로 쓴다(날짜를 짐작하지 않는다).
  function questionnaireDays(snap, o, co) {
    var qd = null;
    try { qd = typeof o.questionnaire === 'function' ? o.questionnaire(co) : null; } catch (e) { qd = null; }
    qd = qd || {};
    var st = snap.q ? snap.q.state : '';
    // 회신 완료(done)면 발송은 이미 된 것이므로 날짜가 없으면 미확인. 대기(waiting)는 발송 여부를 모르니 빈 칸.
    return {
      sent: str(qd.sent) || (snap.q && snap.q.day) || (st === 'done' ? '미확인' : ''),
      reply: str(qd.reply) || (st === 'done' ? '미확인' : '')
    };
  }

  // 삭제 여부: 활성 / 삭제 / 협약 무효 / 영구삭제 대기. 삭제자 이름은 보내지 않는다(개인정보 최소화).
  function deletionStatus(co) {
    if (!co.deletedAt) return '활성';
    if (co.permanentDeletePending) return '영구삭제 대기';
    if (co.deleteType === 'agreementInvalidated') return '협약 무효';
    return '삭제';
  }

  // 미팅 날짜는 앱이 실제로 기록한 값만 쓴다(업체 기록의 완료일·예정일). 없는 날짜는 만들지 않는다.
  function readMeetings(o, co) {
    if (typeof o.meetings !== 'function') return {};
    try { return o.meetings(co) || {}; } catch (e) { return {}; }
  }
  // 진행일: 기록된 날짜가 있으면 그 값, 완료로 표시됐는데 날짜가 없으면 '미확인', 아니면 빈 칸.
  function meetingActualDay(stage, actual) {
    var a = str(actual);
    if (a) return a;
    return stage && stage.state === 'done' ? '미확인' : '';
  }

  // 잔디 발송 기록(업체 기록의 jandi*Notice = {status, at, code}). 발송 완료일만 날짜로 보고, 실패·확인 필요는 글로 적는다.
  function jandiText(n) {
    if (!n || !n.status) return '';
    if (n.status === 'sent') return n.at ? '발송 완료 ' + dayText(n.at) : '발송 완료';
    if (n.status === 'unknown') return '발송 확인 필요';
    return '발송 실패';
  }

  // ① 업체별 종합현황 한 행. 담당자 이름·전화·이메일은 보내지 않는다(개인정보 최소화).
  function companyRow(co, reqs, stages, nowIso, opts) {
    var snap = stageSnapshot(stages);
    var extra = regionAndPay(co);
    var o = opts || {};
    var qd = questionnaireDays(snap, o, co);
    var agr = readAgreement(o, co);
    var mouDone = !!(snap.mou && snap.mou.state === 'done');
    return {
      '업체ID': str(co.id),
      'B2B코드': str(typeof o.b2bCodeOf === 'function' ? o.b2bCodeOf(co) : ''),
      '업체명': str(co.name),
      '지역': extra.region,
      '담당자': '',
      '최초 등록일': co.createdAt ? dayText(co.createdAt) : '미확인',
      '질문서 발송일': qd.sent,
      '질문서 회신일': qd.reply,
      '1차미팅일': meetingActualDay(snap.m1, readMeetings(o, co).m1Actual),
      '2차미팅일': meetingActualDay(snap.m2, readMeetings(o, co).m2Actual),
      // 날짜는 단계 기록에서만 쓴다. 수동 확정만 된 업체는 날짜를 짐작하지 않고 '미확인'으로 둔다.
      'MOU 체결일': mouDone ? (snap.mou.day || '미확인') : (agr.mouConfirmed ? '미확인' : ''),
      '거래유형': extra.pay,
      '협약 단계': agreementStage(snap, agr),
      '지원 단계': supportStage(reqs),
      '최종 수정일': co.updatedAt ? dayText(co.updatedAt) : '미확인',
      '삭제 여부': deletionStatus(co),
      '삭제일': co.deletedAt ? dayText(co.deletedAt) : '',
      '삭제 사유': str(co.deleteReason),
      '1차미팅 예정일': str(readMeetings(o, co).m1Scheduled),
      '2차미팅 예정일': str(readMeetings(o, co).m2Scheduled),
      '잔디 MOU 알림': jandiText(co.jandiMouNotice),
      '잔디 신규 업체 알림': jandiText(co.jandiNewCompanyNotice),
      '잔디 정보변경 알림': jandiText(co.jandiUpdateNotice),
      '동기화 일시': nowIso
    };
  }

  function usageKey(co, r) {
    var type = str(r.requestType || r.sourceSheet);
    if (r.sourceId) return type + '|' + str(r.sourceId);
    return [str(co.id), type, str(r.requestDate), str(r.siteName)].join('|');
  }
  // ③ 서비스 이용 이력: 요청 한 건당 한 행. 가장 이른 요청에만 "최초 이용 여부 = Y".
  function usageRows(co, reqs) {
    var valid = (reqs || []).filter(function (r) {
      return r && r.requestDate && !isNaN(new Date(r.requestDate).getTime());
    }).sort(function (a, b) { return String(a.requestDate).localeCompare(String(b.requestDate)); });
    return valid.map(function (r, i) {
      return {
        '이용키': usageKey(co, r),
        '업체ID': str(co.id),
        '업체명': str(co.name),
        '서비스 유형': str(r.requestType || r.sourceSheet),
        '이용 월': monthText(r.requestDate),
        '이용일시': new Date(r.requestDate).toISOString(),
        '관련 현장': str(r.siteName),
        '최초 이용 여부': i === 0 ? 'Y' : 'N'
      };
    });
  }

  function stateText(st) {
    if (!st || (st.state !== 'done' && st.state !== 'waiting' && st.state !== 'scheduled')) return '미진행';
    if (st.state === 'done') return st.day ? '완료 ' + st.day : '완료';
    if (st.state === 'waiting') return st.day ? '발송 ' + st.day : '대기';
    return '예정';
  }
  // ② 단계별 변경 이력. 처음 본 업체는 기준만 저장하고 이력은 만들지 않는다(과거 이력을 지어내지 않기 위해서).
  function stageEvents(co, prevSnap, nextSnap, nowIso) {
    var out = [];
    STAGE_KEYS.forEach(function (k) {
      // 이전 기록에 이 단계가 없으면(예: 단계 정보를 못 읽던 시기) 기준선만 잡고 변경으로 쓰지 않는다.
      if (!prevSnap || !prevSnap[k]) return;
      var before = stateText(prevSnap[k]);
      var after = stateText(nextSnap && nextSnap[k]);
      if (before === after) return;
      out.push({
        '이벤트키': [str(co.id), k, after].join('|'),
        '업체ID': str(co.id),
        '업체명': str(co.name),
        '단계': k,
        '변경 전': before,
        '변경 후': after,
        '변경일시': nowIso,
        '변경 사유': '화면 저장 감지 (실제 변경 시각이 아님)'
      });
    });
    return out;
  }

  function fingerprint(row) {
    return Object.keys(row).filter(function (k) { return k !== '동기화 일시'; }).sort()
      .map(function (k) { return k + '=' + row[k]; }).join('\u0001');
  }
  // last: 마지막 동기화 결과(화면 표시용). check: 마지막 시트 대조 결과(누락·중복 수).
  function emptyState() {
    return { companies: {}, stages: {}, usage: {}, queue: [], last: null, check: null };
  }
  function normalizeState(s) {
    if (!s || typeof s !== 'object') return emptyState();
    return {
      companies: s.companies || {},
      stages: s.stages || {},
      usage: s.usage || {},
      queue: Array.isArray(s.queue) ? s.queue : [],
      last: s.last || null,
      check: s.check || null
    };
  }

  function createCrmSheetSync(deps) {
    var storage = deps.storage;
    var doFetch = deps.fetch;
    var getToken = deps.getToken;
    var nowFn = deps.now || function () { return new Date().toISOString(); };
    var running = false;

    function endpoint() {
      var c = typeof deps.config === 'function' ? deps.config() : deps.config;
      return str(c && c.endpoint);
    }
    function load() {
      try {
        var raw = storage && storage.getItem(STATE_KEY);
        return normalizeState(raw ? JSON.parse(raw) : null);
      } catch (e) {
        return emptyState();
      }
    }
    function save(state) {
      try {
        storage.setItem(STATE_KEY, JSON.stringify(state));
        notifyStatus();
        return true;
      } catch (e) {
        return false;
      }
    }
    // 화면이 마지막 동기화 줄을 다시 그리도록 알린다(브라우저에서만 동작, 테스트 환경에서는 건너뛴다).
    function notifyStatus() {
      try {
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
          window.dispatchEvent(new window.CustomEvent('shin2-crm-sheet-status'));
        }
      } catch (e) { /* 알림 실패는 동기화 결과에 영향을 주지 않는다 */ }
    }
    function enqueue(state, action, rows) {
      for (var i = 0; i < rows.length; i += BATCH_SIZE) {
        state.queue.push({ action: action, rows: rows.slice(i, i + BATCH_SIZE) });
      }
    }
    function requestsOf(idx, id) {
      var list = idx && typeof idx.get === 'function' ? idx.get(id) : (idx && idx[id]);
      return Array.isArray(list) ? list : [];
    }
    // 바뀐 업체·새 단계 이력·새 이용 기록만 골라 큐에 넣는다. 보낸 값은 바로 기준으로 저장한다.
    function collect(bridge, state, nowIso) {
      var companies = bridge.companies() || [];
      var idx = bridge.requests ? bridge.requests() : null;
      var companyRows = [], eventRows = [], usageAll = [];
      var opts = { b2bCodeOf: bridge.b2bCodeOf, questionnaire: bridge.questionnaire, meetings: bridge.meetings, agreement: bridge.agreement };
      companies.forEach(function (co) {
        if (!co || co.id == null) return;
        var id = String(co.id);
        var stages, reqs, row, snap;
        try {
          stages = bridge.stages ? bridge.stages(co) : [];
          reqs = requestsOf(idx, id);
          row = companyRow(co, reqs, stages, nowIso, opts);
          snap = stageSnapshot(stages);
        } catch (e) {
          return; // 한 업체의 계산이 실패해도 나머지는 계속 보낸다
        }
        if (state.companies[id] !== fingerprint(row)) {
          companyRows.push(row);
          state.companies[id] = fingerprint(row);
        }
        if (state.stages[id]) {
          eventRows = eventRows.concat(stageEvents(co, state.stages[id], snap, nowIso));
        }
        state.stages[id] = snap;
        usageRows(co, reqs).forEach(function (u) {
          if (state.usage[u['이용키']]) return;
          state.usage[u['이용키']] = 1;
          usageAll.push(u);
        });
      });
      enqueue(state, 'upsertCompanies', companyRows);
      enqueue(state, 'appendStageEvents', eventRows);
      enqueue(state, 'appendUsage', usageAll);
      return { companies: companyRows.length, events: eventRows.length, usage: usageAll.length };
    }

    async function post(batch) {
      var url = endpoint();
      var token;
      try {
        token = await getToken();
      } catch (e) {
        return { ok: false, code: 'AUTH' };
      }
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, TIMEOUT_MS) : null;
      try {
        var res = await doFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ idToken: token, action: batch.action, rows: batch.rows }),
          signal: ctrl ? ctrl.signal : undefined
        });
        var data = await res.json();
        if (data && data.ok) return { ok: true, data: data };
        return { ok: false, code: (data && data.code) || 'REJECTED' };
      } catch (e) {
        return { ok: false, code: e && e.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    // 큐 맨 앞부터 보낸다. 하나라도 실패하면 멈추고, 남은 묶음은 다음 동기화 때 다시 보낸다.
    async function flush(state) {
      var sent = 0;
      while (state.queue.length) {
        var batch = state.queue[0];
        var r = await post(batch);
        if (!r.ok) return { sent: sent, failed: r };
        state.queue.shift();
        sent += batch.rows.length;
        save(state);
      }
      return { sent: sent, failed: null };
    }
    function pendingRows(state) {
      return state.queue.reduce(function (n, b) { return n + b.rows.length; }, 0);
    }

    // opts.full: 비교 기준을 비우고 업체·이용 기록을 전부 다시 보낸다(수신 쪽은 같은 키를 덮어쓰거나 건너뛴다).
    // 단계 기준선(state.stages)은 남겨서 과거 단계 변경 이력을 가짜로 만들지 않는다.
    async function syncNow(bridge, opts) {
      if (!endpoint()) return { ok: false, status: 'NOT_CONFIGURED', sent: 0, pending: 0 };
      if (running) return { ok: false, status: 'IN_PROGRESS', sent: 0, pending: 0 };
      if (!bridge || typeof bridge.companies !== 'function') return { ok: false, status: 'NO_BRIDGE', sent: 0, pending: 0 };
      running = true;
      var full = !!(opts && opts.full);
      try {
        var state = load();
        var nowIso = nowFn();
        // 업체·이용 묶음은 아래에서 전부 다시 만들므로 대기 중인 예전 묶음은 버린다(두 번 누르면 두 배가 되지 않도록).
        // 단계 이력 묶음은 다시 만들 수 없으므로 그대로 둔다.
        if (full) {
          state.companies = {};
          state.usage = {};
          state.queue = state.queue.filter(function (b) { return b.action === 'appendStageEvents'; });
        }
        var planned;
        try {
          planned = collect(bridge, state, nowIso);
        } catch (e) {
          state.last = { at: nowIso, full: full, status: 'ERROR', code: null, sent: 0, pending: pendingRows(state) };
          save(state);
          return { ok: false, status: 'ERROR', sent: 0, pending: pendingRows(state) };
        }
        save(state);
        var res = await flush(state);
        var out = {
          ok: !res.failed,
          status: res.failed ? 'PENDING' : 'DONE',
          code: res.failed ? res.failed.code : null,
          sent: res.sent,
          pending: pendingRows(state),
          planned: planned
        };
        state.last = { at: nowIso, full: full, status: out.status, code: out.code, sent: out.sent, pending: out.pending };
        save(state);
        return out;
      } finally {
        running = false;
      }
    }

    // 시트의 업체ID 목록과 앱의 업체 목록을 맞춰 본다. 누락(앱에만 있음)·중복·시트에만 있는 업체 수를 센다. 시트는 바꾸지 않는다.
    async function reconcile(bridge) {
      if (!endpoint()) return { ok: false, status: 'NOT_CONFIGURED' };
      if (!bridge || typeof bridge.companies !== 'function') return { ok: false, status: 'NO_BRIDGE' };
      var appIds = [], inApp = {};
      (bridge.companies() || []).forEach(function (co) {
        if (!co || co.id == null) return;
        var id = String(co.id);
        if (inApp[id]) return;
        inApp[id] = 1;
        appIds.push(id);
      });
      var r = await post({ action: 'listCompanyIds' });
      if (!r.ok) return { ok: false, status: 'FAILED', code: r.code };
      var sheetIds = Array.isArray(r.data.ids) ? r.data.ids.map(String) : [];
      var inSheet = {};
      sheetIds.forEach(function (id) { inSheet[id] = 1; });
      var missing = appIds.filter(function (id) { return !inSheet[id]; });
      var extra = sheetIds.filter(function (id) { return !inApp[id]; });
      var dup = Array.isArray(r.data.duplicateIds) ? r.data.duplicateIds : [];
      var result = {
        ok: true,
        status: 'DONE',
        at: nowFn(),
        appCount: appIds.length,
        sheetCount: sheetIds.length,
        missing: missing.length,
        missingSample: missing.slice(0, 20),
        extra: extra.length,
        duplicates: dup.length
      };
      var state = load();
      state.check = result;
      save(state);
      return result;
    }

    function status() {
      var s = load();
      return { last: s.last, check: s.check, pending: pendingRows(s), running: running };
    }

    return {
      syncNow: syncNow,
      fullSync: function (bridge) { return syncNow(bridge, { full: true }); },
      reconcile: reconcile,
      status: status,
      pendingRows: function () { return pendingRows(load()); }
    };
  }

  var api = {
    createCrmSheetSync: createCrmSheetSync,
    companyRow: companyRow,
    usageRows: usageRows,
    stageEvents: stageEvents,
    stageSnapshot: stageSnapshot,
    agreementStage: agreementStage,
    supportStage: supportStage,
    fingerprint: fingerprint,
    COMPANY_HEADERS: COMPANY_HEADERS,
    EVENT_HEADERS: EVENT_HEADERS,
    USAGE_HEADERS: USAGE_HEADERS,
    BATCH_SIZE: BATCH_SIZE
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SHIN2_CRM_SHEET_LIB = api;

  if (typeof window !== 'undefined') {
    root.SHIN2_CRM_SHEET = createCrmSheetSync({
      storage: root.localStorage,
      fetch: function (url, opts) { return root.fetch(url, opts); },
      config: function () { return root.SHIN2_CRM_SHEET_CONFIG || {}; },
      getToken: function () {
        return root.SHIN2_CONTRACT_AUTH ? root.SHIN2_CONTRACT_AUTH.sharedToken() : Promise.reject(new Error('AUTH'));
      }
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
