/* 찾아가는 세미나 — 저장·조회 인터페이스 (데이터 연결 영역).
 * 브라우저에서는 window.SeminarStorage, Node 테스트에서는 module.exports 로 쓴다.
 *
 * 구조
 *  - 화면과 업무 로직은 Repository 만 호출한다. 어디에 저장하는지는 어댑터가 정한다.
 *  - 어댑터는 세 가지뿐이다.
 *      memory      : 메모리에만 둔다. 새로고침하면 사라진다.
 *      local-test  : 이 브라우저의 저장소에 둔다. 키는 'seminar-test-' 로 시작해야 하고,
 *                    합성(가상) 데이터 전용이다. 실제 협약사 정보를 넣지 않는다.
 *      remote      : 공용 서버. 아직 연결되지 않았다. endpoint 가 없으면 NOT_CONNECTED 로 실패하고,
 *                    endpoint 가 있어도 통신 구현은 아직 없어서 NOT_IMPLEMENTED 로 실패한다.
 *  - 연결 설정은 CONFIG 한 곳에만 둔다. 이 파일에는 시트 ID, 스크립트 ID, 웹 앱 주소를 쓰지 않는다.
 *  - 쓰기는 rev 로 동시 수정을 막는다. rev 가 다르면 덮어쓰지 않고 CONFLICT 를 돌려준다.
 *  - 저장에 실패하면 변경은 화면 상태에 남고 "보류"로 표시된다. flush() 로 다시 보낸다.
 *    보류 상태는 이 객체가 살아 있는 동안만 기억한다. 새로고침하면 보류 목록은 사라진다.
 *  - 삭제 함수는 없다. 과거 기록은 상태 필드로만 바꾼다.
 *  - 네트워크, 시계(기본값 제외), 난수, DOM 은 이 파일에서 직접 쓰지 않는다.
 */
(function (root) {
  'use strict';

  var COLLECTIONS = ['seminars', 'targets', 'staff', 'mailTemplates', 'mailHistory', 'intake',
    'assignments', 'changes', 'visits', 'appSupport', 'followUps', 'archives'];
  var TEST_PREFIX = 'seminar-test-';
  var BACKUP_KEEP = 5;

  // 연결 설정은 이 한 곳에만 둔다. 통합 스프레드시트 주소를 받으면 remote.endpoint 만 채운다.
  var CONFIG = { mode: 'memory', prefix: TEST_PREFIX, remote: null };

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function fail(code, detail) { return { ok: false, code: code, detail: detail || '' }; }
  function isKnown(c) { return COLLECTIONS.indexOf(c) >= 0; }
  function findIndex(rows, id) {
    for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(id)) return i;
    return -1;
  }

  /* ---- 어댑터: read(collection) -> {ok, rows} | 실패, write(collection, rows) -> {ok} | 실패 */

  function createMemoryAdapter() {
    var data = {};
    return {
      mode: 'memory',
      label: '임시 저장 (이 화면 메모리, 새로고침하면 사라짐)',
      read: function (c) { return { ok: true, rows: data[c] ? clone(data[c]) : [] }; },
      write: function (c, rows) { data[c] = clone(rows); return { ok: true }; }
    };
  }

  function createLocalTestAdapter(storage, prefix) {
    var p = prefix === undefined ? TEST_PREFIX : String(prefix);
    if (p.indexOf(TEST_PREFIX) !== 0) throw new Error('LOCAL_TEST_PREFIX_REQUIRED');
    return {
      mode: 'local-test',
      label: '테스트 저장 (이 브라우저, 합성 데이터 전용)',
      read: function (c) {
        if (!storage) return fail('NO_STORAGE');
        var raw;
        try { raw = storage.getItem(p + c); } catch (e) { return fail('READ_FAILED', String(e && e.message || e)); }
        if (raw === null || raw === undefined) return { ok: true, rows: [] };
        try {
          var rows = JSON.parse(raw);
          return Array.isArray(rows) ? { ok: true, rows: rows } : fail('CORRUPT');
        } catch (e) { return fail('CORRUPT'); }
      },
      write: function (c, rows) {
        if (!storage) return fail('NO_STORAGE');
        try { storage.setItem(p + c, JSON.stringify(rows)); return { ok: true }; }
        catch (e) { return fail('WRITE_FAILED', String(e && e.message || e)); }
      }
    };
  }

  function createRemoteAdapter(cfg) {
    var endpoint = cfg && cfg.endpoint ? String(cfg.endpoint) : '';
    var code = endpoint ? 'NOT_IMPLEMENTED' : 'NOT_CONNECTED';
    return {
      mode: 'remote',
      label: endpoint ? '공용 서버 (통신 구현 대기)' : '공용 서버 (연결 대기)',
      read: function () { return fail(code); },
      write: function () { return fail(code); }
    };
  }

  function chooseAdapter(config, storage) {
    var c = config || CONFIG;
    if (c.mode === 'memory') return createMemoryAdapter();
    if (c.mode === 'local-test') return createLocalTestAdapter(storage, c.prefix);
    if (c.mode === 'remote') return createRemoteAdapter(c.remote);
    throw new Error('UNKNOWN_MODE');
  }

  /* ---- Repository */

  function createRepository(opts) {
    var o = opts || {};
    var adapter = o.adapter || createMemoryAdapter();
    var validators = o.validators || {};
    var now = o.now || function () { return new Date().toISOString(); };
    var cache = {};     // 화면이 읽는 현재 상태 (로컬 우선)
    var dirty = {};     // 저장하지 못해 보류 중인 컬렉션
    var lastError = null;
    var backups = [];
    var snapSeq = 0;

    function load(c) {
      if (cache[c]) return { ok: true };
      var r = adapter.read(c);
      if (!r.ok) { lastError = { collection: c, code: r.code, phase: 'load' }; return r; }
      cache[c] = r.rows;
      return { ok: true };
    }

    function list(c, pred) {
      if (!isKnown(c)) return fail('UNKNOWN_COLLECTION', c);
      var r = load(c);
      if (!r.ok) return r;
      var keep = pred || function () { return true; };
      return { ok: true, rows: clone(cache[c].filter(keep)) };
    }

    function get(c, id) {
      var r = list(c, function (row) { return String(row.id) === String(id); });
      if (!r.ok) return r;
      return r.rows.length ? { ok: true, row: r.rows[0] } : fail('NOT_FOUND', String(id));
    }

    function persist(c, row) {
      var w = adapter.write(c, cache[c]);
      if (w.ok) {
        delete dirty[c];
        lastError = null;
        return { ok: true, synced: true, row: clone(row) };
      }
      dirty[c] = true;
      lastError = { collection: c, code: w.code, phase: 'save' };
      // 화면에는 반영되어 있지만 저장되지 않았다. ok 를 false 로 두어 호출자가 "보류"를 알게 한다.
      return { ok: false, pending: true, code: w.code, row: clone(row) };
    }

    function put(c, input, opt) {
      if (!isKnown(c)) return fail('UNKNOWN_COLLECTION', c);
      if (!input || !str(input.id)) return fail('INVALID', 'id 가 없습니다');
      var r = load(c);
      if (!r.ok) return r;
      var rows = cache[c];
      var idx = findIndex(rows, input.id);
      var existing = idx >= 0 ? rows[idx] : null;
      var expected = opt ? opt.expectedRev : undefined;
      if (expected !== undefined && expected !== null) {
        if (!existing) return fail('CONFLICT', '없는 행에 rev ' + expected + ' 로 수정하려 함');
        if (Number(expected) !== Number(existing.rev)) return fail('CONFLICT', '현재 rev ' + existing.rev);
      }
      var check = validators[c];
      if (check) {
        var msg = check(input, existing);
        if (msg) return fail('INVALID', msg);
      }
      var row = clone(input);
      row.rev = existing ? Number(existing.rev) + 1 : 1;
      row.updatedAt = now();
      if (idx >= 0) rows[idx] = row; else rows.push(row);
      return persist(c, row);
    }

    function flush() {
      var names = Object.keys(dirty);
      var results = [];
      names.forEach(function (c) {
        var w = adapter.write(c, cache[c]);
        if (w.ok) { delete dirty[c]; results.push({ collection: c, ok: true }); }
        else { results.push({ collection: c, ok: false, code: w.code }); lastError = { collection: c, code: w.code, phase: 'flush' }; }
      });
      var still = Object.keys(dirty);
      if (!still.length) lastError = null;
      return { ok: still.length === 0, results: results, pending: still };
    }

    function snapshot(label) {
      snapSeq += 1;
      var s = { id: 'SNAP-' + snapSeq, label: str(label), at: now(), data: {} };
      Object.keys(cache).forEach(function (c) { s.data[c] = clone(cache[c]); });
      backups.push(s);
      if (backups.length > BACKUP_KEEP) backups.shift();
      return { ok: true, id: s.id };
    }

    function restore(id) {
      var hit = backups.filter(function (b) { return b.id === id; })[0];
      if (!hit) return fail('NO_SNAPSHOT', String(id));
      Object.keys(hit.data).forEach(function (c) { cache[c] = clone(hit.data[c]); dirty[c] = true; });
      return { ok: true, restored: Object.keys(hit.data), pending: Object.keys(dirty) };
    }

    function status() {
      return {
        mode: adapter.mode,
        label: adapter.label,
        pending: Object.keys(dirty),
        lastError: lastError,
        snapshots: backups.map(function (b) { return { id: b.id, label: b.label, at: b.at }; })
      };
    }

    return { list: list, get: get, put: put, flush: flush, snapshot: snapshot, restore: restore, status: status };
  }

  var api = {
    CONFIG: CONFIG,
    COLLECTIONS: COLLECTIONS,
    TEST_PREFIX: TEST_PREFIX,
    BACKUP_KEEP: BACKUP_KEEP,
    createMemoryAdapter: createMemoryAdapter,
    createLocalTestAdapter: createLocalTestAdapter,
    createRemoteAdapter: createRemoteAdapter,
    chooseAdapter: chooseAdapter,
    createRepository: createRepository
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarStorage = api;
})(typeof window !== 'undefined' ? window : globalThis);
