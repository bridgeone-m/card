/* 질문서 응답 매칭 · 항목별 분석 · 종합 판단 (순수 함수, UI 와 분리)
 * - 매칭: 사업자번호가 정확히 1개 업체와 일치할 때만 연결. 0개 또는 2개 이상이면 자동 연결하지 않음.
 * - 기준 구분: fixed=true 는 담당자 확정 기준, fixed=false 는 잠정 기준(확정 전 부적격 판단 금지).
 * - 응답 원본 데이터는 변경하지 않음. 결과는 새 객체로 반환. */
(function (root) {
  'use strict';

  var CAPITAL_RANK = { c1: 0, c2: 1, c3: 2, c4: 3 };
  var MIN_CAPITAL_BAND = 'c3';          // 최소 자본금 3억 원 (담당자 확정, 2026-12-07) — c3 = 3억~10억
  var MIN_MARKET_CORRECT = 2;           // 시장 이해도 정답 문항 최소 개수 (잠정)
  var CATEGORY = { PREFERRED: 'FACE', PHONE: 'PHONE', HOLD: 'HOLD1', REJECT: 'REJECT_CANDIDATE' };
  var CATEGORY_LABEL = {
    FACE: '1차 미팅 진행',
    PHONE: '전화 상담 우선',
    HOLD1: '1차 보류',
    REJECT_CANDIDATE: '부적격 후보 (담당자 확정 필요)'
  };

  function digits(v) { return String(v == null ? '' : v).replace(/[^0-9]/g, ''); }

  /* 매칭: 기존 고객 목록에서 사업자번호가 정확히 하나 일치할 때만 연결 */
  function matchResponseToCompany(resp, companies) {
    var no = digits(resp && resp.biz_no);
    if (no.length !== 10) return { status: 'invalid', companyId: null, candidates: [] };
    var hits = (companies || []).filter(function (c) { return digits(c.bizRegNo || c.bizNo || c.biz_no) === no; });
    if (hits.length === 1) return { status: 'matched', companyId: hits[0].id, candidates: [hits[0].id] };
    if (hits.length === 0) return { status: 'new', companyId: null, candidates: [] };
    return { status: 'ambiguous', companyId: null, candidates: hits.map(function (c) { return c.id; }) };
  }

  function has(list, v) { return (list || []).indexOf(v) >= 0; }

  /* 항목별 분석 행: { label, answer, verdict, fixed } */
  function buildReviewRows(resp) {
    var r = resp || {};
    var rows = [];
    var capOk = CAPITAL_RANK[r.capital_band] !== undefined &&
                CAPITAL_RANK[r.capital_band] >= CAPITAL_RANK[MIN_CAPITAL_BAND];
    rows.push({ key: 'capital', label: '자본금', answer: capLabel(r.capital_band),
      verdict: capOk ? '충족' : '미달', fixed: true });

    var maint = (r.mgmt_sales === 'yes' || r.council_sales === 'yes' || (r.apt_direct_2y && r.apt_direct_2y !== '0'));
    rows.push({ key: 'maintenance', label: '유지보수 경험', answer: maint ? '직접 영업 경험 있음' : '없음',
      verdict: maint ? '보유' : '확인 필요', fixed: false });

    var newBuild = !!(r.apt_prime_2y && r.apt_prime_2y !== '0');
    rows.push({ key: 'newBuild', label: '신축(원도급) 공사 경험', answer: newBuild ? '원도급 실적 있음' : '없음',
      verdict: newBuild ? '보유' : '확인 필요', fixed: false });

    rows.push({ key: 'workforce', label: '시공인력', answer: '질문서 항목 없음',
      verdict: '확인 불가', fixed: false });

    var correct = (r.m_role === 'a') + (r.m_lrp === 'a') + (r.m_flow === 'a');
    var market = correct >= MIN_MARKET_CORRECT;
    rows.push({ key: 'market', label: '시장 이해도', answer: '지식 문항 ' + correct + '/3 정답',
      verdict: market ? '충족' : '확인 필요', fixed: false });

    return rows;
  }

  function capLabel(band) {
    return ({ c1: '1억 원 미만', c2: '1억~3억 원 미만', c3: '3억~10억 원 미만', c4: '10억 원 이상' })[band] || '미응답';
  }

  /* 종합 판단. 우선순위: 면허 미보유 확정(부적격 후보) > 자본금 미달(1차 보류) > 유지보수·시장 이해 부족(전화) > 충족(1차 미팅) */
  function judge(resp) {
    var r = resp || {};
    var lic = Array.isArray(r.license) ? r.license : (r.license ? [r.license] : []);
    var licOk = has(lic, 'general') || has(lic, 'specialty');
    var rows = buildReviewRows(r);
    var byKey = {};
    rows.forEach(function (x) { byKey[x.key] = x; });
    var reasons = [];
    var category;

    if (!licOk && lic.length === 1 && lic[0] === 'none') {
      category = CATEGORY.REJECT;
      reasons.push('필수 건설업 면허 미보유 확정 → 부적격 후보 (자동 거절 아님, 담당자 확정 필요)');
    } else if (byKey.capital.verdict === '미달') {
      category = CATEGORY.HOLD;
      reasons.push('자본금 미달 (최소 3억 원) → 1차 보류. 증액 가능성 확인 필요');
    } else if (byKey.maintenance.verdict !== '보유' || byKey.market.verdict !== '충족') {
      category = CATEGORY.PHONE;
      if (byKey.maintenance.verdict !== '보유') reasons.push('유지보수 경험 확인 필요');
      if (byKey.market.verdict !== '충족') reasons.push('시장 이해도 확인 필요 (잠정 기준)');
      if (byKey.newBuild.verdict === '보유') reasons.push('신축 경험은 있으나 유지보수 경험 부족 → 전화 후 1차 미팅 여부 결정');
    } else {
      category = CATEGORY.PREFERRED;
      reasons.push('자본금 충족, 유지보수 경험 및 시장 이해도 충족 (잠정 기준 포함)');
    }

    return { category: category, label: CATEGORY_LABEL[category], reasons: reasons, rows: rows,
      provisionalNotice: '시장 이해도·유지보수 판단은 잠정 기준입니다. 부적격 확정은 담당자가 합니다.' };
  }

  /* 가져오기: 시트에서 내보낸 응답 JSON 배열 [{biz_no, biz_name, submittedAt, ...answers}] 을 업체에 매칭.
   - 정확히 1개 업체에 매칭된 응답만 반환 목록(matched)에 넣는다. 나머지는 unmatched / ambiguous 로 분리.
   - 기존 업체 데이터는 건드리지 않고, 연결 후보 정보만 반환한다. */
  function planImport(responses, companies) {
    var out = { matched: [], unmatched: [], ambiguous: [], invalid: [] };
    (responses || []).forEach(function (resp) {
      var m = matchResponseToCompany(resp, companies);
      var item = { response: resp, companyId: m.companyId, candidates: m.candidates };
      if (m.status === 'matched') out.matched.push(item);
      else if (m.status === 'new') out.unmatched.push(item);
      else if (m.status === 'ambiguous') out.ambiguous.push(item);
      else out.invalid.push(item);
    });
    return out;
  }

  /* 질문서 패널 상단 표 HTML. esc 는 호출측의 HTML 이스케이프 함수. 응답이 없으면 '질문서 미응답'. */
  function buildPanelHtml(resp, esc) {
    var e = esc || function (s) { return String(s == null ? '' : s); };
    if (!resp) {
      return '<div class="qtab-sec"><div class="qtab-sec-label">구글폼 질문서 분석</div>' +
        '<div class="qtab-sec-empty">질문서 미응답</div></div>';
    }
    var j = judge(resp);
    // 판단 글자에 따라 색을 나눈다(부적격·불가 = 빨강, 확인 필요·보류 = 주황, 충족·보유 = 초록).
    function tone(v) {
      v = String(v || '');
      if (/불가|미달|부적격|없음|미보유/.test(v)) return 'is-bad';
      if (/필요|보류|부족|확인/.test(v)) return 'is-warn';
      return 'is-ok';
    }
    var rows = j.rows.map(function (x) {
      return '<tr><th scope="row">' + e(x.label) + '</th>' +
        '<td class="qrv-answer">' + e(x.answer) + '</td>' +
        '<td><span class="qrv-badge ' + tone(x.verdict) + '">' + e(x.verdict) + '</span>' +
        (x.fixed ? '' : '<span class="qrv-prov">잠정</span>') + '</td></tr>';
    }).join('');
    var reasons = j.reasons.map(function (x) { return '<li>' + e(x) + '</li>'; }).join('');
    return '<div class="qtab-sec qrv">' +
      '<div class="qtab-sec-label">구글폼 질문서 분석</div>' +
      '<table class="qrv-table"><thead><tr><th>평가 항목</th><th>업체 답변</th><th>판단</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="qrv-total ' + tone(j.label) + '"><span class="qrv-total-key">종합 판단:</span><span class="qrv-total-val">' + e(j.label) + '</span></div>' +
      (reasons ? '<ul class="qrv-reasons">' + reasons + '</ul>' : '') +
      '<div class="qrv-note">' + e(j.provisionalNotice) + '</div></div>';
  }


  /* 가져오기 파일 파싱: JSON 배열만 허용. 형식이 틀리면 ok:false 와 사유를 돌려주고 아무것도 저장하지 않는다. */
  function parseImportText(text) {
    var data;
    try { data = JSON.parse(String(text || '')); } catch (e) { return { ok: false, error: 'JSON 형식이 아닙니다' }; }
    if (!Array.isArray(data)) return { ok: false, error: '응답 목록(배열)이 아닙니다' };
    var bad = data.filter(function (x) { return !x || typeof x !== 'object' || Array.isArray(x); });
    if (bad.length) return { ok: false, error: '객체가 아닌 항목이 ' + bad.length + '건 있습니다' };
    return { ok: true, items: data };
  }

  /* 같은 업체에 응답이 여러 건이면 발송 시각(submittedAt)이 가장 늦은 한 건만 남긴다. 나머지는 duplicates 로 보고. */
  function latestPerCompany(plan) {
    var best = {}, duplicates = [];
    (plan.matched || []).forEach(function (m) {
      var k = m.companyId, cur = best[k];
      if (!cur) { best[k] = m; return; }
      if (String(m.response.submittedAt || '') > String(cur.response.submittedAt || '')) { duplicates.push(cur); best[k] = m; }
      else { duplicates.push(m); }
    });
    return { chosen: Object.keys(best).map(function (k) { return best[k]; }), duplicates: duplicates };
  }


  /* 저장된 질문서 메일 템플릿을 읽을 때 PDF 안내 문구를 구글폼 안내로 바꾼다. Firebase 에 저장된 값은 그대로 두고 읽는 시점에만 변환. */
  var OLD_MAIL_SENTENCE = '첨부된 질문서를 확인하신 후 작성하여 회신 부탁드립니다.';
  var NEW_MAIL_SENTENCE = '아래 구글폼 링크에서 질문서를 작성하여 회신 부탁드립니다.';
  function migrateQuestionnaireMailTemplate(tpl) {
    if (!tpl || typeof tpl !== 'object') return tpl;
    var out = Object.assign({}, tpl);
    if (typeof out.bodyTemplate === 'string') out.bodyTemplate = out.bodyTemplate.split(OLD_MAIL_SENTENCE).join(NEW_MAIL_SENTENCE);
    out.attachmentDocType = null;
    return out;
  }

  var api = { MIN_CAPITAL_BAND: MIN_CAPITAL_BAND, CATEGORY: CATEGORY, CATEGORY_LABEL: CATEGORY_LABEL,
    matchResponseToCompany: matchResponseToCompany, buildReviewRows: buildReviewRows, judge: judge,
    planImport: planImport, buildPanelHtml: buildPanelHtml, parseImportText: parseImportText, latestPerCompany: latestPerCompany, migrateQuestionnaireMailTemplate: migrateQuestionnaireMailTemplate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.QuestionnaireReview = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
