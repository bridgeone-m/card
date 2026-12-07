const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict'), { test } = require('node:test');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const QR = require('./questionnaire-review.js');

function fn(name) {
  const a = html.indexOf('  function ' + name + '(');
  const b = html.indexOf('\n  }', a);
  if (a < 0 || b < 0) throw new Error('not found: ' + name);
  return html.slice(a, b + 4);
}

function makeCtx(companies) {
  const store = { list: companies.map(c => ({ ...c })), updates: [] };
  const ctx = {
    window: { QuestionnaireReview: QR },
    loadCompanies: () => store.list,
    updateCompany: (id, patch) => {
      store.updates.push({ id, patch });
      const rec = store.list.find(c => c.id === id);
      if (!rec) return null;
      Object.keys(patch).forEach(k => { rec[k] = patch[k]; });
      return rec;
    },
    Date, JSON, Array, Object, Number, String
  };
  vm.createContext(ctx);
  vm.runInContext(fn('importQuestionnaireResponses'), ctx);
  return { ctx, store };
}

const base = () => ({ biz_no: '1234567890', capital_band: 'c3', license: ['general'], apt_prime_2y: '3-5',
  apt_direct_2y: '3-5', mgmt_sales: 'yes', council_sales: 'no', m_role: 'a', m_lrp: 'a', m_flow: 'a' });

test('가져오기: 1건 매칭만 googleFormResponse 저장, 다른 고객정보는 그대로', () => {
  const { ctx, store } = makeCtx([{ id: 'A', bizNo: '123-456-7890', name: '기존업체', memo: '메모 유지' }]);
  const res = ctx.importQuestionnaireResponses(JSON.stringify([{ ...base(), submittedAt: '2026-12-05T00:00:00Z' }]));
  assert.equal(res.ok, true);
  assert.equal(res.saved, 1);
  const rec = store.list[0];
  assert.equal(rec.name, '기존업체');
  assert.equal(rec.memo, '메모 유지');
  assert.equal(rec.googleFormResponse.biz_no, '1234567890');
  assert.ok(rec.googleFormResponse.importedAt);
  assert.equal(store.updates.length, 1);
  assert.deepEqual(Object.keys(store.updates[0].patch), ['googleFormResponse']);
});

test('가져오기: 미매칭은 신규 등록하지 않고 저장도 하지 않음', () => {
  const { ctx, store } = makeCtx([{ id: 'A', bizNo: '1111111111', name: '다른업체' }]);
  const res = ctx.importQuestionnaireResponses(JSON.stringify([{ ...base(), biz_no: '9999999999' }]));
  assert.equal(res.saved, 0);
  assert.equal(res.unmatched, 1);
  assert.equal(store.list.length, 1);
  assert.equal(store.updates.length, 0);
});

test('가져오기: 같은 사업자번호 업체가 2곳이면 저장하지 않음', () => {
  const { ctx, store } = makeCtx([{ id: 'A', bizNo: '1234567890' }, { id: 'B', bizNo: '1234567890' }]);
  const res = ctx.importQuestionnaireResponses(JSON.stringify([base()]));
  assert.equal(res.saved, 0);
  assert.equal(res.ambiguous, 1);
  assert.equal(store.updates.length, 0);
});

test('가져오기: 형식이 잘못되면 아무것도 저장하지 않고 사유 반환', () => {
  const { ctx, store } = makeCtx([{ id: 'A', bizNo: '1234567890' }]);
  const res = ctx.importQuestionnaireResponses('{"x":1}');
  assert.equal(res.ok, false);
  assert.equal(store.updates.length, 0);
});

test('가져오기: 같은 업체 응답 여러 건이면 가장 늦은 응답만 저장', () => {
  const { ctx, store } = makeCtx([{ id: 'A', bizNo: '1234567890' }]);
  const res = ctx.importQuestionnaireResponses(JSON.stringify([
    { ...base(), submittedAt: '2026-12-01T00:00:00Z', ceo: 'old' },
    { ...base(), submittedAt: '2026-12-05T00:00:00Z', ceo: 'new' }
  ]));
  assert.equal(res.saved, 1);
  assert.equal(res.duplicates, 1);
  assert.equal(store.list[0].googleFormResponse.ceo, 'new');
});
