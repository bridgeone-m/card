/* 찾아가는 세미나 분석용 — 읽기 전용 내보내기 스니펫 (브라우저 콘솔에 1회 붙여넣기).
 *
 * 사용법: 로그인한 고객관리카드 페이지 → 개발자 도구(F12) → 콘솔 → 이 파일 전체를 붙여넣고 Enter.
 *
 * 하는 일 (읽기만):
 *   window.SHIN2_CRM_DATA.loadCompanies()      → 업체: id, code, masterCode, name, deletedAt, agreementStatus 만 담는다.
 *   window.SHIN2_CRM_DATA.loadSheetRequests()  → 요청: companyId, sourceSheet, requestType, requestDate, siteName 만 담는다.
 *   요약 문구(summary), 주소, 전화, 이메일, 메모, 원본 업체명(sourceCompanyName)은 읽어도 담지 않는다.
 *
 * 하지 않는 일: Firestore·브라우저 저장소 쓰기, 네트워크 요청, 화면 변경.
 * 결과: 콘솔에는 건수만 출력하고, JSON 파일 1개를 내 컴퓨터에 내려받는다.
 *
 * 검증 상태: 실제 운영 데이터로는 실행하지 않았다. 형태(허용 키·건수 집계)는 seminar-analysis.test.cjs 의 모의 입력 테스트로만 확인했다.
 */
(function (g) {
  'use strict';

  var COMPANY_KEYS = ['id', 'code', 'masterCode', 'name', 'deletedAt', 'agreementStatus'];
  var REQUEST_KEYS = ['companyId', 'sourceSheet', 'requestType', 'requestDate', 'siteName'];
  var REQUIRED_FN = ['loadCompanies', 'loadSheetRequests'];

  // 허용된 키만 복사한다. 원본에 없는 키는 null 로 채워 모양을 고정한다.
  function pickKeys(src, keys) {
    var out = {};
    keys.forEach(function (k) { out[k] = src && src[k] !== undefined ? src[k] : null; });
    return out;
  }
  function shapeCompanies(list) {
    return (Array.isArray(list) ? list : []).map(function (c) { return pickKeys(c, COMPANY_KEYS); });
  }
  function shapeRequests(list) {
    return (Array.isArray(list) ? list : []).map(function (r) { return pickKeys(r, REQUEST_KEYS); });
  }
  // 콘솔에 찍을 건수 요약. 이름·문구는 넣지 않는다.
  function summarize(companies, requests) {
    var bySheet = {};
    requests.forEach(function (r) {
      var k = r.sourceSheet || '(없음)';
      bySheet[k] = (bySheet[k] || 0) + 1;
    });
    return {
      companies: companies.length,
      companiesWithCode: companies.filter(function (c) { return !!c.code; }).length,
      companiesDeleted: companies.filter(function (c) { return !!c.deletedAt; }).length,
      requests: requests.length,
      requestsWithCompanyId: requests.filter(function (r) { return !!r.companyId; }).length,
      requestsBySheet: bySheet
    };
  }
  // 파일 내려받기: 임시 주소를 만들어 링크를 한 번 누른다. 저장소에는 아무것도 쓰지 않는다.
  function download(filename, obj) {
    var blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  function run(scope) {
    var D = scope && scope.SHIN2_CRM_DATA;
    var missing = !D ? ['SHIN2_CRM_DATA'] : REQUIRED_FN.filter(function (f) { return typeof D[f] !== 'function'; });
    if (missing.length) {
      console.error('[세미나 내보내기] 중단: 고객관리카드에 로그인한 뒤 다시 실행하세요. 찾지 못한 항목: ' + missing.join(', '));
      return null;
    }
    var companies = shapeCompanies(D.loadCompanies());
    var requests = shapeRequests(D.loadSheetRequests());
    var counts = summarize(companies, requests);
    console.log('[세미나 내보내기] 읽기 전용. 건수만 표시합니다.', counts);
    var stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    download('seminar-ledger-export-' + stamp + '.json', {
      exportedAt: new Date().toISOString(),
      scope: 'read-only: companies(' + COMPANY_KEYS.join(', ') + ') / sheetRequests(' + REQUEST_KEYS.join(', ') + ')',
      counts: counts,
      companies: companies,
      sheetRequests: requests
    });
    return counts;
  }

  var api = {
    COMPANY_KEYS: COMPANY_KEYS,
    REQUEST_KEYS: REQUEST_KEYS,
    REQUIRED_FN: REQUIRED_FN,
    shapeCompanies: shapeCompanies,
    shapeRequests: shapeRequests,
    summarize: summarize
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else run(g);
})(typeof window !== 'undefined' ? window : globalThis);
