'use strict';
// 구글폼 질문서 응답 수신 (Apps Script → 이 함수). 배포 전까지 실행되지 않는다.
// 원칙
// - 인증: 공유 비밀 토큰(X-Ingest-Token). 토큰은 소스코드·GitHub에 두지 않고 Secret Manager 에서 주입.
// - 허용 필드만 저장(화이트리스트). 그 밖의 값은 버린다.
// - 사업자등록번호가 정확히 1개 업체와 일치할 때만 응답을 연결한다. 미매칭은 신규 등록하지 않는다.
// - 기존 고객정보(companies)는 읽기만 하고 절대 쓰지 않는다. 응답은 별도 문서(googleFormResponses)에 저장.
// - 같은 submissionId 재전송은 한 번만 처리(멱등). 같은 업체의 더 최신 응답만 남긴다.
// - 응답 본문에는 개인정보를 넣지 않는다(상태 코드와 짧은 사유만).
const crypto = require('crypto');

// 구글폼 질문서 항목 키(05_Apps_Script_Code.gs 의 FORM_SPEC 과 동일해야 한다). 변경 시 두 곳을 함께 고친다.
const ALLOWED_KEYS = [
  'biz_name', 'biz_no', 'ceo', 'address', 'contact_person', 'phone', 'email', 'fax',
  'biz_type', 'jongmok', 'license', 'corp_type', 'founded', 'capital_band', 'capital_exact', 'source_channel',
  'rev_prev', 'rev_plan', 'main_region', 'apt_exp_yn', 'apt_prime_2y', 'apt_sub_2y', 'apt_direct_2y',
  'contract_mode', 'mgmt_sales', 'council_sales', 'kapt_part', 'kapt_win', 'main_target', 'trade_main', 'prime_sub_exp',
  'm_role', 'm_lrp', 'm_flow', 'm_briefing', 'm_pt', 'm_kapt', 'patent_bid', 'm_hard',
  'purpose', 'current_method', 'plan_specific', 'focus_trade', 'expect_effect', 'use_intent',
  'pour_now', 'planned_site', 'convert_possible', 'first_timing', 'ongoing_sales', 'dedicated_sales',
  'ceo_visit', 'phone_pref', 'phone_time', 'face_dates', 'sales_attend', 'concerns', 'agree',
];
const MAX_STRING = 500;
const MAX_ARRAY = 50;

function digits(v) { return String(v == null ? '' : v).replace(/[^0-9]/g, ''); }

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  if (!x.length || x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

/* 요청 본문 검증·정리. 실패하면 { ok:false, error }, 성공하면 { ok:true, value } (허용 필드만 남김) */
function sanitizePayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'bad_body' };
  const submissionId = String(body.submissionId || '').trim();
  if (!submissionId || submissionId.length > 100) return { ok: false, error: 'bad_submission_id' };
  const bizNo = digits(body.biz_no);
  if (bizNo.length !== 10) return { ok: false, error: 'bad_biz_no' };
  const submittedAt = String(body.submittedAt || '');
  if (!submittedAt || Number.isNaN(Date.parse(submittedAt))) return { ok: false, error: 'bad_submitted_at' };

  const value = { submissionId, biz_no: bizNo, submittedAt: new Date(Date.parse(submittedAt)).toISOString() };
  ALLOWED_KEYS.forEach((k) => {
    if (k === 'biz_no' || !(k in body)) return;
    const v = body[k];
    if (Array.isArray(v)) value[k] = v.slice(0, MAX_ARRAY).map((x) => String(x).slice(0, MAX_STRING));
    else if (typeof v === 'string') value[k] = v.slice(0, MAX_STRING);
    else if (typeof v === 'number' || typeof v === 'boolean') value[k] = v;
  });
  return { ok: true, value };
}

/* 핸들러 생성. store: { transaction(fn) } 이고 fn 안에서 t.get(path), t.set(path, data) 를 쓴다. */
function createQuestionnaireIngest({ store, ownerUid, token, now }) {
  const base = 'users/' + ownerUid + '/shin2/';
  const companiesPath = base + 'companies';
  const responsesPath = base + 'googleFormResponses';
  const clock = now || (() => new Date().toISOString());

  return async function handle({ method, headers, body }) {
    if (method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } };
    if (!token || !safeEqual(headers && headers['x-ingest-token'], token)) {
      return { status: 401, body: { error: 'unauthorized' } };
    }
    const parsed = sanitizePayload(body);
    if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
    const resp = parsed.value;

    return store.transaction(async (t) => {
      const list = (await t.get(companiesPath)) || {};
      const companies = Array.isArray(list.value) ? list.value : [];
      const prev = (await t.get(responsesPath)) || { value: { byCompany: {}, submissions: {} } };
      const data = prev.value && typeof prev.value === 'object' ? prev.value : { byCompany: {}, submissions: {} };
      data.byCompany = data.byCompany || {};
      data.submissions = data.submissions || {};

      // 같은 제출 재전송 → 한 번만 처리
      if (data.submissions[resp.submissionId]) {
        return { status: 200, body: { result: 'duplicate_submission' } };
      }

      const hits = companies.filter((c) => c && digits(c.bizNo || c.biz_no) === resp.biz_no);
      let result;
      if (hits.length === 0) {
        result = 'unmatched';
      } else if (hits.length > 1) {
        result = 'ambiguous';
      } else {
        const companyId = hits[0].id;
        const existing = data.byCompany[companyId];
        if (existing && String(existing.submittedAt) > resp.submittedAt) {
          result = 'older_ignored';
        } else {
          data.byCompany[companyId] = Object.assign({}, resp, { importedAt: clock() });
          result = 'matched';
        }
      }

      data.submissions[resp.submissionId] = { result, at: clock() };
      t.set(responsesPath, { value: data, updatedAt: clock() });
      return { status: 200, body: { result } };
    });
  };
}

module.exports = { createQuestionnaireIngest, sanitizePayload, safeEqual, ALLOWED_KEYS };
