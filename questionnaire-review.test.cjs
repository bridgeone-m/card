const assert = require('node:assert/strict');
const { test } = require('node:test');
const Q = require('./questionnaire-review.js');

const base = () => ({
  biz_no: '1234567890', capital_band: 'c3', license: ['general'],
  apt_prime_2y: '3-5', apt_direct_2y: '3-5', mgmt_sales: 'yes', council_sales: 'no',
  m_role: 'a', m_lrp: 'a', m_flow: 'a'
});

test('매칭: 사업자번호 정확히 1건일 때만 연결', () => {
  const cos = [{ id: 'A', bizNo: '123-456-7890' }, { id: 'B', bizNo: '9999999999' }];
  assert.deepEqual(Q.matchResponseToCompany({ biz_no: '1234567890' }, cos).companyId, 'A');
  assert.equal(Q.matchResponseToCompany({ biz_no: '0000000000' }, cos).status, 'new');
  assert.equal(Q.matchResponseToCompany({ biz_no: '12345' }, cos).status, 'invalid');
});

test('매칭: 같은 사업자번호 2건이면 자동 연결하지 않음', () => {
  const cos = [{ id: 'A', bizNo: '1234567890' }, { id: 'B', bizNo: '1234567890' }];
  const m = Q.matchResponseToCompany({ biz_no: '1234567890' }, cos);
  assert.equal(m.status, 'ambiguous');
  assert.equal(m.companyId, null);
  assert.deepEqual(m.candidates, ['A', 'B']);
});

test('자본금 최소 3억 원 확정: 1억~3억 미만은 1차 보류', () => {
  const j = Q.judge({ ...base(), capital_band: 'c2' });
  assert.equal(j.category, 'HOLD1');
  assert.match(j.reasons[0], /자본금 미달/);
  const cap = j.rows.find(r => r.key === 'capital');
  assert.equal(cap.verdict, '미달');
  assert.equal(cap.fixed, true);
});

test('자본금 3억 이상이면 충족, 1차 미팅 진행 (잠정 표기)', () => {
  const j = Q.judge(base());
  assert.equal(j.category, 'FACE');
  assert.match(j.reasons[0], /잠정/);
});

test('신축 경험·인력은 충분해도 유지보수 경험이 없으면 전화 상담 우선', () => {
  const j = Q.judge({ ...base(), mgmt_sales: 'no', council_sales: 'no', apt_direct_2y: '0' });
  assert.equal(j.category, 'PHONE');
  assert.ok(j.reasons.some(x => /신축 경험은 있으나/.test(x)));
});

test('시장 이해도 부족이면 전화 상담 우선 (잠정 기준)', () => {
  const j = Q.judge({ ...base(), m_role: 'b', m_lrp: 'b', m_flow: 'c' });
  assert.equal(j.category, 'PHONE');
  const mk = j.rows.find(r => r.key === 'market');
  assert.equal(mk.verdict, '확인 필요');
  assert.equal(mk.fixed, false);
});

test('면허 미보유 확정은 부적격 후보, 자동 거절 아님 문구 포함', () => {
  const j = Q.judge({ ...base(), license: ['none'] });
  assert.equal(j.category, 'REJECT_CANDIDATE');
  assert.match(j.reasons[0], /자동 거절 아님/);
});

test('면허 불명확(unknown)은 부적격이 아니라 전화 상담', () => {
  const j = Q.judge({ ...base(), license: ['unknown'] });
  assert.notEqual(j.category, 'REJECT_CANDIDATE');
});

test('질문서에 없는 시공인력은 확인 불가로 표시 (임의 판정 없음)', () => {
  const rows = Q.buildReviewRows(base());
  const w = rows.find(r => r.key === 'workforce');
  assert.equal(w.verdict, '확인 불가');
  assert.equal(w.answer, '질문서 항목 없음');
});

test('입력 응답 객체는 변경되지 않음', () => {
  const r = base(); const before = JSON.stringify(r);
  Q.judge(r); Q.matchResponseToCompany(r, []);
  assert.equal(JSON.stringify(r), before);
});

test('가져오기 계획: 1건 매칭만 연결, 중복·미매칭은 분리', () => {
  const cos = [{ id: 'A', bizNo: '1234567890' }, { id: 'B', bizNo: '5555555555' }, { id: 'C', bizNo: '5555555555' }];
  const plan = Q.planImport([
    { ...base() },
    { ...base(), biz_no: '5555555555' },
    { ...base(), biz_no: '0000000000' },
    { ...base(), biz_no: '12' }
  ], cos);
  assert.equal(plan.matched.length, 1);
  assert.equal(plan.matched[0].companyId, 'A');
  assert.equal(plan.ambiguous.length, 1);
  assert.equal(plan.unmatched.length, 1);
  assert.equal(plan.invalid.length, 1);
});

test('패널 HTML: 응답 없으면 질문서 미응답, 있으면 항목표와 종합 판단', () => {
  const esc = s => String(s).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]);
  assert.match(Q.buildPanelHtml(null, esc), /질문서 미응답/);
  const html = Q.buildPanelHtml(base(), esc);
  assert.match(html, /평가 항목/);
  assert.match(html, /자본금/);
  assert.match(html, /종합 판단:/);
  assert.match(html, /잠정/);
});

test('가져오기 파일: JSON 배열만 허용, 형식 오류는 저장 없이 사유 반환', () => {
  assert.equal(Q.parseImportText('not json').ok, false);
  assert.equal(Q.parseImportText('{"a":1}').ok, false);
  assert.equal(Q.parseImportText('[1,2]').ok, false);
  const ok = Q.parseImportText('[{"biz_no":"1234567890"}]');
  assert.equal(ok.ok, true);
  assert.equal(ok.items.length, 1);
});

test('같은 업체 응답이 여러 건이면 가장 늦은 응답만 선택, 나머지는 중복으로 보고', () => {
  const cos = [{ id: 'A', bizNo: '1234567890' }];
  const plan = Q.planImport([
    { ...base(), submittedAt: '2026-12-01T00:00:00Z' },
    { ...base(), submittedAt: '2026-12-05T00:00:00Z' },
    { ...base(), submittedAt: '2026-12-03T00:00:00Z' }
  ], cos);
  const r = Q.latestPerCompany(plan);
  assert.equal(r.chosen.length, 1);
  assert.equal(r.chosen[0].response.submittedAt, '2026-12-05T00:00:00Z');
  assert.equal(r.duplicates.length, 2);
});

test('저장된 질문서 메일 템플릿: PDF 문구는 구글폼 안내로 변환, PDF 첨부 종류 해제, 나머지 문구 유지', () => {
  const t = Q.migrateQuestionnaireMailTemplate({
    subjectTemplate: '[POUR] {업체명}', enabled: true, attachmentDocType: 'questionnaire',
    bodyTemplate: '안녕하세요.\n\n첨부된 질문서를 확인하신 후 작성하여 회신 부탁드립니다.\n문의 주세요.'
  });
  assert.match(t.bodyTemplate, /아래 구글폼 링크에서 질문서를 작성하여 회신 부탁드립니다\./);
  assert.doesNotMatch(t.bodyTemplate, /첨부된 질문서/);
  assert.equal(t.attachmentDocType, null);
  assert.equal(t.subjectTemplate, '[POUR] {업체명}');
  assert.match(t.bodyTemplate, /문의 주세요\./);
});

test('카드 업체 객체의 사업자번호 필드(bizRegNo)로도 매칭', () => {
  const cos = [{ id: 'A', bizRegNo: '123-456-7890' }];
  const m = Q.matchResponseToCompany({ biz_no: '1234567890' }, cos);
  assert.equal(m.status, 'matched');
  assert.equal(m.companyId, 'A');
});
