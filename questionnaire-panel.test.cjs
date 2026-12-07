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
function run(co, shared) {
  const el = { innerHTML: '', querySelector: () => null };
  const win = { QuestionnaireReview: QR, SHIN2_GOOGLE_FORM_RESPONSES: shared };
  const ctx = { window: win, document: { getElementById: (id) => (id === 'cdashGoogleFormReview' ? el : null) },
    esc: s => String(s == null ? '' : s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c]),
    Date, JSON, String, Object, Array };
  vm.createContext(ctx);
  vm.runInContext(fn('renderGoogleFormReview'), ctx);
  ctx.renderGoogleFormReview(co);
  return { html: el.innerHTML, win };
}
const base = { biz_no: '1234567890', capital_band: 'c3', license: ['general'], apt_prime_2y: '3-5', apt_direct_2y: '3-5', mgmt_sales: 'yes', m_role: 'a', m_lrp: 'a', m_flow: 'a' };

test('자동 연동 응답이 있으면 업체 id 기준으로 패널에 표시', () => {
  const r = run({ id: 'co1', name: '업체' }, { co1: { ...base } });
  assert.match(r.html, /종합 판단:/);
  assert.doesNotMatch(r.html, /질문서 미응답/);
});
test('응답이 없으면 질문서 미응답', () => {
  const r = run({ id: 'co2' }, {});
  assert.match(r.html, /질문서 미응답/);
});
test('자동 응답이 우선, 예전 수동 값은 자동 응답이 없을 때만 사용', () => {
  const legacy = { ...base, capital_band: 'c1' };
  const auto = { ...base, capital_band: 'c4' };
  const onlyLegacy = run({ id: 'co3', googleFormResponse: legacy }, {});
  assert.match(onlyLegacy.html, /자본금 미달/);
  const both = run({ id: 'co3', googleFormResponse: legacy }, { co3: auto });
  assert.doesNotMatch(both.html, /자본금 미달/);
});
test('패널이 기억하는 업체를 저장해 새 응답이 오면 다시 그릴 수 있게 함', () => {
  const co = { id: 'co4' };
  const r = run(co, {});
  assert.equal(r.win.SHIN2_GF_LAST_CO, co);
});
