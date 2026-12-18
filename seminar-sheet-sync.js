/* 찾아가는 세미나 — 구글시트 동기화와 저장 충돌 검사.
 * 브라우저에서는 window.SeminarSheetSync, Node 테스트에서는 module.exports 로 쓴다.
 *
 * 규칙
 *  - 시트로 보내는 것은 세미나 4개 탭(기획·대상업체·참여인원·변경이력)뿐이다.
 *    방문·후속조치·메일·접수 기록은 보내지 않는다.
 *  - 이미 시트에 있는 행을 고칠 때는 마지막으로 맞춘 시각을 '_기대수정일시'로 함께 보낸다.
 *    시트의 시각이 다르면 수신 프로그램이 CONFLICT로 거절하고, 그 묶음은 아무것도 쓰지 않는다.
 *  - 기준 상태(base)는 마지막으로 시트와 맞춘 행의 내용과 시각이다. 브라우저에만 두고 시트에는 넣지 않는다.
 *  - 읽기 결과가 상한(truncated)을 넘으면 동기화를 멈춘다. 일부만 읽은 채로 덮어쓰지 않는다.
 *  - 네트워크와 토큰은 post(action, body) 와 makeHttpPost 에서만 다룬다. 시트 ID나 웹 앱 주소를 이 파일에 쓰지 않는다.
 */
(function (root) {
  'use strict';

  var Core = root.SeminarCore || (typeof require === 'function' ? require('./seminar-core.js') : null);
  var MAX_BATCH = 200;
  var STAMP_FIELD = '_기대수정일시';
  var TAB_ORDER = ['plan', 'targets', 'staff', 'history'];

  function str(v) { return v === null || v === undefined ? '' : String(v); }
  function stripQuote(v) { return str(v).replace(/^'/, ''); }

  function tabInfo(key) {
    var t = Core.TABS[key];
    return {
      key: key,
      tab: t.name,
      headers: t.headers,
      stamp: key === 'history' ? '변경시각' : '수정일시',
      storeKey: key === 'plan' ? 'plans' : key
    };
  }

  function pickRow(row, headers) {
    var o = {};
    headers.forEach(function (h) { o[h] = str(row[h]); });
    return o;
  }

  function snapshot(row, headers) {
    return JSON.stringify(headers.map(function (h) { return str(row[h]); }));
  }

  function emptyBase() { return { plan: {}, targets: {}, staff: {}, history: {} }; }

  function ensureBase(base) {
    var b = base && typeof base === 'object' ? base : {};
    TAB_ORDER.forEach(function (k) { if (!b[k] || typeof b[k] !== 'object') b[k] = {}; });
    return b;
  }

  // 시트에 보낼 바뀐 행을 탭별 묶음(최대 200행)으로 나눈다.
  // 기준이 있는 행은 마지막으로 맞춘 시각을 '_기대수정일시'로 붙인다. 기준이 없는 행은 새 행으로 본다.
  function planPush(store, base) {
    var b = ensureBase(base);
    var s = Core.normalizeStore(store);
    var out = [];
    TAB_ORDER.forEach(function (k) {
      var info = tabInfo(k);
      var changed = [];
      var seen = {};
      s[info.storeKey].forEach(function (r) {
        var id = stripQuote(r['기록ID']);
        if (!id || seen[id]) return;
        seen[id] = true;
        var obj = pickRow(r, info.headers);
        var prev = b[k][id];
        if (prev && prev.snap === snapshot(obj, info.headers)) return;
        if (prev) obj[STAMP_FIELD] = prev.stamp;
        changed.push({ id: id, row: obj });
      });
      for (var i = 0; i < changed.length; i += MAX_BATCH) {
        out.push({ key: k, tab: info.tab, batch: changed.slice(i, i + MAX_BATCH) });
      }
    });
    return out;
  }

  // 시트가 받아 준 묶음을 기준에 반영한다. 거절된 묶음은 호출하지 않는다.
  function markPushed(base, key, batch) {
    var b = ensureBase(base);
    var info = tabInfo(key);
    batch.forEach(function (item) {
      b[key][item.id] = { stamp: str(item.row[info.stamp]), snap: snapshot(item.row, info.headers) };
    });
    return b;
  }

  // 시트에서 읽은 행을 가져온다.
  //  - 시트에만 있으면 가져온다.
  //  - 내가 고치지 않았고 시트만 바뀌었으면 시트 내용으로 바꾼다.
  //  - 내가 고쳤는데 시트도 바뀌었으면 충돌로 보고하고, 내 내용을 남긴다(저장은 거절된다).
  //  - 내가 고쳤고 시트는 그대로면 내 내용을 남겨 다음 저장에서 보낸다.
  function applyPull(store, base, rowsByKey) {
    var b = ensureBase(base);
    var s = Core.normalizeStore(store);
    var conflicts = [];
    var added = 0, updated = 0;
    TAB_ORDER.forEach(function (k) {
      var info = tabInfo(k);
      var arr = s[info.storeKey];
      var index = {};
      arr.forEach(function (r, i) { index[stripQuote(r['기록ID'])] = i; });
      (rowsByKey[k] || []).forEach(function (sr) {
        var id = stripQuote(sr['기록ID']);
        if (!id) return;
        var sheetRow = pickRow(sr, info.headers);
        var sheetStamp = stripQuote(sheetRow[info.stamp]);
        var prev = b[k][id];
        var at = index[id];
        if (at === undefined) {
          arr.push(sheetRow);
          index[id] = arr.length - 1;
          b[k][id] = { stamp: sheetStamp, snap: snapshot(sheetRow, info.headers) };
          added++;
          return;
        }
        var local = arr[at];
        var localChanged = !prev || prev.snap !== snapshot(local, info.headers);
        var sheetChanged = !prev || stripQuote(prev.stamp) !== sheetStamp;
        if (!localChanged && sheetChanged) {
          Object.keys(sheetRow).forEach(function (h) { local[h] = sheetRow[h]; });
          b[k][id] = { stamp: sheetStamp, snap: snapshot(sheetRow, info.headers) };
          updated++;
        } else if (localChanged && sheetChanged) {
          // 기준이 없어도 시트에 같은 기록이 있으면 충돌로 본다(덮어쓰지 않는다).
          conflicts.push({ key: k, tab: info.tab, id: id });
        }
      });
    });
    return { store: s, base: b, added: added, updated: updated, conflicts: conflicts };
  }

  function fail(code, message, store, base, report) {
    return { ok: false, code: code, message: message, store: store, base: base, report: report };
  }

  // 한 번 동기화: 탭 준비 → 시트 읽기 → 바뀐 행 보내기. post(action, body)는 Promise를 돌려준다.
  async function syncOnce(opts) {
    var post = opts.post;
    var store = Core.normalizeStore(opts.store);
    var base = ensureBase(opts.base);
    var report = { pulled: { added: 0, updated: 0 }, pushed: 0, conflicts: [] };
    try {
      var ens = await post('seminarEnsureTabs', {});
      if (!ens || ens.ok !== true) return fail(ens && ens.code || 'ENSURE_FAILED', ens && ens.message || '탭을 준비하지 못했습니다.', store, base, report);
      if (ens.mismatch && ens.mismatch.length) return fail('HEADER_MISMATCH', '시트 머리글이 기대값과 다릅니다: ' + ens.mismatch.join(', '), store, base, report);

      var rowsByKey = {};
      for (var i = 0; i < TAB_ORDER.length; i++) {
        var k = TAB_ORDER[i];
        var res = await post('seminarReadRows', { tab: tabInfo(k).tab });
        if (!res || res.ok !== true) return fail(res && res.code || 'READ_FAILED', res && res.message || '시트를 읽지 못했습니다.', store, base, report);
        if (res.truncated) return fail('TRUNCATED', '시트 행이 너무 많아 일부만 읽혔습니다. 동기화를 멈췄습니다.', store, base, report);
        rowsByKey[k] = res.rows || [];
      }
      var pulled = applyPull(store, base, rowsByKey);
      store = pulled.store;
      base = pulled.base;
      report.pulled = { added: pulled.added, updated: pulled.updated };
      report.conflicts = pulled.conflicts.slice();

      // 읽기 단계에서 충돌한 기록은 이번에 보내지 않는다(시트 쪽 내용을 먼저 확인해야 하므로).
      var held = {};
      report.conflicts.forEach(function (c) { held[c.key + ':' + c.id] = true; });
      var batches = planPush(store, base).map(function (bt) {
        return { key: bt.key, tab: bt.tab, batch: bt.batch.filter(function (x) { return !held[bt.key + ':' + x.id]; }) };
      }).filter(function (bt) { return bt.batch.length > 0; });
      for (var j = 0; j < batches.length; j++) {
        var bt = batches[j];
        var rows = bt.batch.map(function (x) { return x.row; });
        var w = await post('seminarUpsertRows', { tab: bt.tab, rows: rows });
        if (w && w.ok === true) {
          base = markPushed(base, bt.key, bt.batch);
          report.pushed += rows.length;
        } else if (w && w.code === 'CONFLICT') {
          (w.conflicts || []).forEach(function (id) { report.conflicts.push({ key: bt.key, tab: bt.tab, id: id }); });
        } else {
          return fail(w && w.code || 'WRITE_FAILED', w && w.message || '저장하지 못했습니다.', store, base, report);
        }
      }
      var ok = report.conflicts.length === 0;
      return { ok: ok, code: ok ? 'OK' : 'CONFLICT', message: ok ? '' : '다른 사람이 먼저 저장한 기록이 있습니다. 최신 내용을 다시 불러온 뒤 고쳐 주세요.', store: store, base: base, report: report };
    } catch (e) {
      return fail('NETWORK', '연결하지 못했습니다. 잠시 뒤 다시 시도하세요.', store, base, report);
    }
  }

  // 실제 통신 함수 만들기. endpoint와 토큰 가져오는 함수는 호출하는 쪽이 넘긴다.
  function makeHttpPost(endpoint, getToken, fetchFn) {
    var f = fetchFn || function (url, opts) { return root.fetch(url, opts); };
    return async function (action, body) {
      var token = await getToken();
      var res = await f(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ idToken: token, action: action }, body || {}))
      });
      var text = await res.text();
      try { return JSON.parse(text); } catch (e) {
        return { ok: false, code: 'NOT_JSON', message: '응답이 올바르지 않습니다. 카드 로그인 상태를 확인하세요.' };
      }
    };
  }

  // 화면이 쓰는 실행기. 기준(base)은 저장소(localStorage 등)에 따로 둔다. 연결 주소가 없으면 아무것도 보내지 않는다.
  // view 는 호출하는 쪽이 저장용 가림 처리와 이름 채우기를 마친 세미나 자료여야 한다.
  function createRunner(opts) {
    var o = opts || {};
    var KEY = 'shin2-seminar-sheet-base-v1';
    function loadBase() {
      try {
        var raw = o.storage ? o.storage.getItem(KEY) : null;
        return raw ? ensureBase(JSON.parse(raw)) : emptyBase();
      } catch (e) { return emptyBase(); }
    }
    function saveBase(b) {
      try { if (o.storage) o.storage.setItem(KEY, JSON.stringify(b)); return true; } catch (e) { return false; }
    }
    async function run(view) {
      if (!o.endpoint) return { ok: false, code: 'NOT_CONNECTED', message: '시트 주소가 없어 보내지 않았습니다.', store: view, base: loadBase(), report: { pulled: { added: 0, updated: 0 }, pushed: 0, conflicts: [] } };
      var post = makeHttpPost(o.endpoint, o.getToken, o.fetchFn);
      var res = await syncOnce({ post: post, store: view, base: loadBase() });
      saveBase(res.base);
      return res;
    }
    return { run: run, loadBase: loadBase, saveBase: saveBase, KEY: KEY };
  }

  var api = {
    TAB_ORDER: TAB_ORDER,
    STAMP_FIELD: STAMP_FIELD,
    MAX_BATCH: MAX_BATCH,
    tabInfo: tabInfo,
    emptyBase: emptyBase,
    planPush: planPush,
    markPushed: markPushed,
    applyPull: applyPull,
    syncOnce: syncOnce,
    createRunner: createRunner,
    makeHttpPost: makeHttpPost
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarSheetSync = api;
})(typeof window !== 'undefined' ? window : globalThis);
