'use strict';
// seminar-storage.js 단위 테스트: 저장·조회 인터페이스, 검증, 동시 수정, 보류 큐, 복구.
// 전부 합성 데이터(T1.., S1..)만 쓴다. 실제 저장소·네트워크는 쓰지 않는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const St = require('./seminar-storage.js');

// 브라우저 localStorage 를 흉내 내는 가짜 저장소. failWrite 가 true 면 setItem 이 실패한다.
function fakeStorage() {
  const data = new Map();
  const s = {
    failWrite: false,
    getItem(k) { return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { if (s.failWrite) throw new Error('QuotaExceeded'); data.set(k, String(v)); },
    keys() { return [...data.keys()]; },
    raw: data
  };
  return s;
}

// 간단한 검증기: name 이 비어 있으면 거부
const validators = {
  visits: (row) => (!String(row.name || '').trim() ? 'name 이 없습니다' : null)
};

test('put then get and list round-trip; rev starts at 1 and increments on each update', () => {
  const repo = St.createRepository({ adapter: St.createMemoryAdapter(), validators });
  const a = repo.put('visits', { id: 'V1', name: '가상 업체 A' });
  assert.equal(a.ok, true);
  assert.equal(a.row.rev, 1);
  const b = repo.put('visits', { id: 'V1', name: '가상 업체 A 수정' }, { expectedRev: 1 });
  assert.equal(b.ok, true);
  assert.equal(b.row.rev, 2);
  const g = repo.get('visits', 'V1');
  assert.equal(g.row.name, '가상 업체 A 수정');
  assert.equal(repo.list('visits').rows.length, 1);
});

test('returned rows are copies: changing them does not change the stored state', () => {
  const repo = St.createRepository({ adapter: St.createMemoryAdapter(), validators });
  repo.put('visits', { id: 'V1', name: 'A' });
  const g = repo.get('visits', 'V1');
  g.row.name = 'changed outside';
  assert.equal(repo.get('visits', 'V1').row.name, 'A');
});

test('validation rejects bad input with INVALID and writes nothing', () => {
  const adapter = St.createMemoryAdapter();
  const repo = St.createRepository({ adapter, validators });
  const r = repo.put('visits', { id: 'V2', name: '   ' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'INVALID');
  assert.equal(repo.list('visits').rows.length, 0);
  assert.equal(adapter.read('visits').rows.length, 0);
});

test('missing id and unknown collection are rejected', () => {
  const repo = St.createRepository({ adapter: St.createMemoryAdapter(), validators });
  assert.equal(repo.put('visits', { name: 'x' }).code, 'INVALID');
  assert.equal(repo.put('no-such', { id: 'X' }).code, 'UNKNOWN_COLLECTION');
  assert.equal(repo.list('no-such').code, 'UNKNOWN_COLLECTION');
});

test('stale expectedRev is a CONFLICT and does not overwrite the newer row', () => {
  const repo = St.createRepository({ adapter: St.createMemoryAdapter(), validators });
  repo.put('visits', { id: 'V1', name: 'first' });
  repo.put('visits', { id: 'V1', name: 'second' }, { expectedRev: 1 }); // rev 2
  const stale = repo.put('visits', { id: 'V1', name: 'stale edit' }, { expectedRev: 1 });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'CONFLICT');
  assert.equal(repo.get('visits', 'V1').row.name, 'second');
});

test('expectedRev on a row that does not exist is a CONFLICT', () => {
  const repo = St.createRepository({ adapter: St.createMemoryAdapter(), validators });
  const r = repo.put('visits', { id: 'V9', name: 'x' }, { expectedRev: 3 });
  assert.equal(r.code, 'CONFLICT');
});

test('save failure keeps the change visible, marks it pending, and reports ok false', () => {
  const storage = fakeStorage();
  const adapter = St.createLocalTestAdapter(storage);
  const repo = St.createRepository({ adapter, validators });
  storage.failWrite = true;
  const r = repo.put('visits', { id: 'V1', name: '보류 테스트' });
  assert.equal(r.ok, false);
  assert.equal(r.pending, true);
  assert.equal(r.code, 'WRITE_FAILED');
  assert.equal(repo.get('visits', 'V1').row.name, '보류 테스트');  // 화면에는 남아 있다
  const st = repo.status();
  assert.deepEqual(st.pending, ['visits']);
  assert.equal(st.lastError.phase, 'save');
});

test('flush keeps pending while storage still fails and clears it after recovery', () => {
  const storage = fakeStorage();
  const repo = St.createRepository({ adapter: St.createLocalTestAdapter(storage), validators });
  storage.failWrite = true;
  repo.put('visits', { id: 'V1', name: 'A' });
  const f1 = repo.flush();
  assert.equal(f1.ok, false);
  assert.deepEqual(f1.pending, ['visits']);
  assert.equal(f1.results[0].code, 'WRITE_FAILED');
  storage.failWrite = false;
  const f2 = repo.flush();
  assert.equal(f2.ok, true);
  assert.deepEqual(repo.status().pending, []);
  assert.equal(repo.status().lastError, null);
});

test('local-test adapter persists across a new repository on the same storage', () => {
  const storage = fakeStorage();
  const r1 = St.createRepository({ adapter: St.createLocalTestAdapter(storage), validators });
  r1.put('visits', { id: 'V1', name: '새로고침 확인' });
  const r2 = St.createRepository({ adapter: St.createLocalTestAdapter(storage), validators });
  assert.equal(r2.get('visits', 'V1').row.name, '새로고침 확인');
});

test('local-test adapter refuses a key prefix outside seminar-test-', () => {
  assert.throws(() => St.createLocalTestAdapter(fakeStorage(), 'shin2-seminar-v1-'), /LOCAL_TEST_PREFIX_REQUIRED/);
  assert.throws(() => St.createLocalTestAdapter(fakeStorage(), ''), /LOCAL_TEST_PREFIX_REQUIRED/);
});

test('local-test writes only under the seminar-test- prefix', () => {
  const storage = fakeStorage();
  const repo = St.createRepository({ adapter: St.createLocalTestAdapter(storage), validators });
  repo.put('visits', { id: 'V1', name: 'A' });
  const keys = storage.keys();
  assert.ok(keys.length > 0);
  keys.forEach((k) => assert.equal(k.indexOf('seminar-test-'), 0, 'unexpected key ' + k));
});

test('corrupt stored data is reported as CORRUPT, not silently replaced', () => {
  const storage = fakeStorage();
  storage.setItem('seminar-test-visits', '{not json');
  const repo = St.createRepository({ adapter: St.createLocalTestAdapter(storage), validators });
  const r = repo.list('visits');
  assert.equal(r.ok, false);
  assert.equal(r.code, 'CORRUPT');
  assert.equal(storage.getItem('seminar-test-visits'), '{not json'); // 원본을 지우지 않는다
});

test('remote adapter without an endpoint reports NOT_CONNECTED and never throws', () => {
  const adapter = St.chooseAdapter({ mode: 'remote', remote: null });
  assert.equal(adapter.mode, 'remote');
  const repo = St.createRepository({ adapter, validators });
  const r = repo.list('visits');
  assert.equal(r.code, 'NOT_CONNECTED');
  // 기준 데이터를 읽지 못하면 변경을 임시로 쌓지 않고 거부한다. "보류"로 두면 저장된 것처럼 보이기 때문이다.
  const w = repo.put('visits', { id: 'V1', name: 'A' });
  assert.equal(w.ok, false);
  assert.notEqual(w.pending, true);
  assert.equal(w.code, 'NOT_CONNECTED');
  assert.equal(repo.status().pending.length, 0);
});

test('remote adapter with an endpoint is still NOT_IMPLEMENTED until the transport exists', () => {
  const adapter = St.chooseAdapter({ mode: 'remote', remote: { endpoint: 'https://example.invalid/x' } });
  assert.equal(adapter.read('visits').code, 'NOT_IMPLEMENTED');
});

test('default CONFIG has no remote endpoint and is memory mode', () => {
  assert.equal(St.CONFIG.mode, 'memory');
  assert.equal(St.CONFIG.remote, null);
  assert.equal(St.chooseAdapter().mode, 'memory');
});

test('snapshot then restore recovers the earlier state after a bad change', () => {
  const repo = St.createRepository({ adapter: St.createMemoryAdapter(), validators });
  repo.put('visits', { id: 'V1', name: 'good' });
  const snap = repo.snapshot('before bulk edit');
  repo.put('visits', { id: 'V1', name: 'bad' }, { expectedRev: 1 });
  repo.put('visits', { id: 'V2', name: 'extra' });
  assert.equal(repo.list('visits').rows.length, 2);
  const rs = repo.restore(snap.id);
  assert.equal(rs.ok, true);
  assert.equal(repo.get('visits', 'V1').row.name, 'good');
  assert.equal(repo.list('visits').rows.length, 1);
  assert.ok(rs.pending.indexOf('visits') >= 0); // 복구 내용은 다시 저장 대상이다
});

test('restore with an unknown snapshot id returns NO_SNAPSHOT', () => {
  const repo = St.createRepository({ adapter: St.createMemoryAdapter(), validators });
  assert.equal(repo.restore('SNAP-404').code, 'NO_SNAPSHOT');
});

test('only the last BACKUP_KEEP snapshots are kept', () => {
  const repo = St.createRepository({ adapter: St.createMemoryAdapter(), validators });
  repo.put('visits', { id: 'V1', name: 'A' });
  const ids = [];
  for (let i = 0; i < St.BACKUP_KEEP + 3; i++) ids.push(repo.snapshot('s' + i).id);
  const kept = repo.status().snapshots.map((s) => s.id);
  assert.equal(kept.length, St.BACKUP_KEEP);
  assert.equal(kept[kept.length - 1], ids[ids.length - 1]);
  assert.equal(repo.restore(ids[0]).code, 'NO_SNAPSHOT');
});

test('the storage source has no sheet, script or web-app IDs and no network or DOM calls', () => {
  const src = fs.readFileSync(path.join(__dirname, 'seminar-storage.js'), 'utf8');
  assert.equal(/1xWprS|1cFRGV|110rJ6|AKfycb|1_JfPXwE|1_XnfvwQ|script\.google|docs\.google\.com\/spreadsheets/.test(src), false);
  assert.equal(/\bfetch\(|XMLHttpRequest|document\.|window\.location|sendBeacon/.test(src), false);
});
