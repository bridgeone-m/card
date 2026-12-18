'use strict';
// 찾아가는 세미나 시트 동기화 모의 테스트. 실제 네트워크를 쓰지 않는다.
// 시트 쪽 저장 규칙(충돌 검사)의 실제 구현 검증은 sheet-kpi-sync/Code.test.cjs 의 '충돌 검사' 테스트가 맡는다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Sync = require('./seminar-sheet-sync.js');
const Core = require('./seminar-core.js');

const H = (key) => Core.TABS[key].headers;
function row(key, id, over) {
  const o = {};
  H(key).forEach((h) => { o[h] = ''; });
  o['기록ID'] = id;
  return Object.assign(o, over || {});
}
function store(over) {
  return Object.assign({ version: 1, plans: [], targets: [], staff: [], history: [] }, over || {});
}

test('바뀐 행만 보내고, 이미 맞춘 행은 빼며, 기존 행에는 마지막으로 맞춘 시각을 붙인다', () => {
  const s = store({ plans: [row('plan', 'P-1', { '수정일시': '2026-03-01T00:00:00.000Z' }), row('plan', 'P-2', { '수정일시': '2026-03-02T00:00:00.000Z' })] });
  let base = Sync.emptyBase();
  const first = Sync.planPush(s, base);
  assert.equal(first.length, 1);
  assert.equal(first[0].tab, '세미나_기획');
  assert.equal(first[0].batch.length, 2);
  assert.equal(first[0].batch[0].row[Sync.STAMP_FIELD], undefined, '새 행에는 기대 시각이 없다');
  base = Sync.markPushed(base, 'plan', first[0].batch);
  assert.deepEqual(Sync.planPush(s, base), [], '맞춘 뒤에는 보낼 것이 없다');

  s.plans[0]['세미나명'] = '바뀜';
  s.plans[0]['수정일시'] = '2026-03-05T00:00:00.000Z';
  const again = Sync.planPush(s, base);
  assert.equal(again[0].batch.length, 1);
  assert.equal(again[0].batch[0].id, 'P-1');
  assert.equal(again[0].batch[0].row[Sync.STAMP_FIELD], '2026-03-01T00:00:00.000Z', '기대 시각은 시트에서 마지막으로 읽은 값이다');
});

test('묶음은 탭마다 200행을 넘지 않는다', () => {
  const rows = [];
  for (let i = 0; i < 450; i++) rows.push(row('plan', 'B' + i));
  const out = Sync.planPush(store({ plans: rows }), Sync.emptyBase());
  assert.deepEqual(out.map((b) => b.batch.length), [200, 200, 50]);
});

test('시트에만 있는 행은 가져오고, 내가 안 고친 행은 시트 내용으로 바꾼다', () => {
  let base = Sync.emptyBase();
  const mine = row('plan', 'P-1', { '세미나명': '내 것', '수정일시': 'T1' });
  base = Sync.markPushed(base, 'plan', [{ id: 'P-1', row: mine }]);
  const pulled = Sync.applyPull(store({ plans: [row('plan', 'P-1', { '세미나명': '내 것', '수정일시': 'T1' })] }), base, {
    plan: [row('plan', 'P-1', { '세미나명': '다른 사람이 고침', '수정일시': 'T2' }), row('plan', 'P-9', { '세미나명': '시트에만', '수정일시': 'T3' })],
    targets: [], staff: [], history: []
  });
  assert.equal(pulled.conflicts.length, 0);
  assert.equal(pulled.added, 1);
  assert.equal(pulled.updated, 1);
  const names = Object.fromEntries(pulled.store.plans.map((r) => [r['기록ID'], r['세미나명']]));
  assert.equal(names['P-1'], '다른 사람이 고침');
  assert.equal(names['P-9'], '시트에만');
});

test('내가 고쳤는데 시트도 바뀌었으면 충돌로 보고하고, 내 내용을 남긴다', () => {
  let base = Sync.emptyBase();
  base = Sync.markPushed(base, 'plan', [{ id: 'P-1', row: row('plan', 'P-1', { '세미나명': '원래', '수정일시': 'T1' }) }]);
  const pulled = Sync.applyPull(store({ plans: [row('plan', 'P-1', { '세미나명': '내가 고침', '수정일시': 'T1b' })] }), base, {
    plan: [row('plan', 'P-1', { '세미나명': '다른 사람', '수정일시': 'T2' })], targets: [], staff: [], history: []
  });
  assert.deepEqual(pulled.conflicts, [{ key: 'plan', tab: '세미나_기획', id: 'P-1' }]);
  assert.equal(pulled.store.plans[0]['세미나명'], '내가 고침');
});

test('syncOnce: 탭을 준비하고 읽고 보낸다. 시트가 CONFLICT로 거절하면 그 기록을 충돌로 알린다', async () => {
  const calls = [];
  const sheetRowsPlan = [];
  const post = async (action, body) => {
    calls.push(action);
    if (action === 'seminarEnsureTabs') return { ok: true, created: [], existing: [], mismatch: [] };
    if (action === 'seminarReadRows') return { ok: true, rows: body.tab === '세미나_기획' ? sheetRowsPlan : [], truncated: false };
    if (action === 'seminarUpsertRows') return { ok: false, code: 'CONFLICT', conflicts: ['P-1'], message: 'x' };
    throw new Error('unexpected ' + action);
  };
  const s = store({ plans: [row('plan', 'P-1', { '수정일시': 'T1' })] });
  const out = await Sync.syncOnce({ post, store: s, base: Sync.emptyBase() });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'CONFLICT');
  assert.deepEqual(out.report.conflicts, [{ key: 'plan', tab: '세미나_기획', id: 'P-1' }]);
  assert.equal(calls[0], 'seminarEnsureTabs');
  assert.ok(calls.includes('seminarUpsertRows'));
});

test('syncOnce: 읽기 결과가 잘렸으면 멈추고 아무것도 보내지 않는다', async () => {
  const calls = [];
  const post = async (action) => {
    calls.push(action);
    if (action === 'seminarEnsureTabs') return { ok: true, mismatch: [] };
    return { ok: true, rows: [], truncated: true };
  };
  const out = await Sync.syncOnce({ post, store: store({ plans: [row('plan', 'P-1')] }), base: Sync.emptyBase() });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'TRUNCATED');
  assert.ok(!calls.includes('seminarUpsertRows'));
});

test('syncOnce: 머리글이 다르면 HEADER_MISMATCH로 멈춘다', async () => {
  const post = async () => ({ ok: true, created: [], existing: [], mismatch: ['세미나_기획'] });
  const out = await Sync.syncOnce({ post, store: store(), base: Sync.emptyBase() });
  assert.equal(out.code, 'HEADER_MISMATCH');
});

test('syncOnce: 통신이 실패하면 NETWORK으로 끝내고 기준을 바꾸지 않는다', async () => {
  const post = async () => { throw new Error('offline'); };
  const base = Sync.emptyBase();
  const out = await Sync.syncOnce({ post, store: store({ plans: [row('plan', 'P-1')] }), base });
  assert.equal(out.code, 'NETWORK');
  assert.deepEqual(out.base.plan, {});
});

test('makeHttpPost: 토큰을 넣어 보내고, 응답이 JSON이 아니면 NOT_JSON으로 바꾼다', async () => {
  let sent = null;
  const ok = Sync.makeHttpPost('https://example.invalid/exec', async () => 'TOKEN', async (url, opts) => {
    sent = { url, opts };
    return { text: async () => JSON.stringify({ ok: true, inserted: 1 }) };
  });
  const r = await ok('seminarUpsertRows', { tab: '세미나_기획', rows: [] });
  assert.deepEqual(r, { ok: true, inserted: 1 });
  const body = JSON.parse(sent.opts.body);
  assert.equal(body.idToken, 'TOKEN');
  assert.equal(body.action, 'seminarUpsertRows');
  assert.equal(sent.opts.headers['Content-Type'], 'text/plain;charset=utf-8');

  const html = Sync.makeHttpPost('https://example.invalid/exec', async () => 'T', async () => ({ text: async () => '<html>login</html>' }));
  assert.equal((await html('seminarReadRows', { tab: '세미나_기획' })).code, 'NOT_JSON');
});

test('실행기: 주소가 없으면 아무것도 보내지 않고 NOT_CONNECTED로 끝낸다', async () => {
  let calls = 0;
  const runner = Sync.createRunner({ storage: memStorage(), endpoint: '', getToken: async () => 'T', fetchFn: async () => { calls++; return { text: async () => '{}' }; } });
  const res = await runner.run(store({ plans: [row('plan', 'P-1')] }));
  assert.equal(res.code, 'NOT_CONNECTED');
  assert.equal(calls, 0);
});

test('실행기: 주소가 있으면 맞추고 기준을 저장소에 남긴다. 다음 실행에서는 바뀐 행만 보낸다', async () => {
  const storage = memStorage();
  const seen = [];
  const sheetRows = { plans: [] };
  const fetchFn = async (url, opts) => {
    const body = JSON.parse(opts.body);
    seen.push(body.action + ':' + (body.rows ? body.rows.length : 0));
    let json;
    if (body.action === 'seminarEnsureTabs') json = { ok: true, created: [], existing: [], mismatch: [] };
    else if (body.action === 'seminarReadRows') json = { ok: true, rows: body.tab === '세미나_기획' ? sheetRows.plans : [], truncated: false };
    else if (body.action === 'seminarUpsertRows') {
      body.rows.forEach((r) => { const clean = {}; H('plan').forEach((h) => { clean[h] = r[h] === undefined ? '' : String(r[h]); }); sheetRows.plans = sheetRows.plans.filter((x) => x['기록ID'] !== r['기록ID']).concat([clean]); });
      json = { ok: true, inserted: body.rows.length, updated: 0, total: sheetRows.plans.length };
    } else throw new Error('unexpected ' + body.action);
    return { text: async () => JSON.stringify(json) };
  };
  const runner = Sync.createRunner({ storage, endpoint: 'https://example.invalid/exec', getToken: async () => 'T', fetchFn });
  const s = store({ plans: [row('plan', 'P-1', { '세미나명': '처음', '수정일시': 'T1' })] });
  let res = await runner.run(s);
  assert.equal(res.ok, true);
  assert.equal(res.report.pushed, 1);
  assert.ok(storage.getItem(runner.KEY), 'base is saved');

  seen.length = 0;
  res = await runner.run(res.store);
  assert.equal(res.ok, true);
  assert.equal(res.report.pushed, 0, '바뀐 행이 없으니 보낸 행도 0건');
  assert.equal(seen.some((x) => x.startsWith('seminarUpsertRows')), false, '쓰기 요청을 보내지 않는다');
});

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } };
}
