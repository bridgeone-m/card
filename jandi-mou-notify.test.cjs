'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIR = __dirname;
const lib = fs.readFileSync(path.join(DIR, 'jandi-mou-notify.js'), 'utf8');
// index.html 은 CRLF 줄바꿈이라 정규화해서 읽는다.
const html = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8').split('\r\n').join('\n');

function loadLib(fetchStub) {
  const win = { SHIN2_JANDI_CONFIG: { endpoint: 'https://mock.invalid/jandiNotifyMou' } };
  vm.runInNewContext(lib, { window: win, fetch: fetchStub || (async () => { throw new Error('no fetch'); }), console, setTimeout, clearTimeout, AbortController, Promise, JSON, Object, String, Number, Array, Math, Date, Error });
  return win.SHIN2_JANDI_MOU;
}

// index.html 안의 함수 본문을 그대로 잘라 쓴다(다른 테스트와 같은 방식). 함수 정의 한 덩어리.
function slice(name) {
  let start = html.indexOf(`function ${name}(`);
  if (start < 0) throw new Error('missing ' + name);
  if (html.slice(start - 6, start) === 'async ') start -= 6;
  const end = html.indexOf('\n  }\n', start);
  return html.slice(start, end + 5);
}

test('업체 레코드 → 서버 값: 최상위 필드 우선, 없으면 파트너 값으로 폴백', () => {
  const J = loadLib();
  const card = J.buildCard({ name: '가상', repName: '홍', mobile: '010', phone: '', email: '', bizRegNo: '', address: '', partnerDashboard: { phone: '02-1', address: '주소', bizno: '1-2', email: 'a@b' } }, { mouDate: '2026.12.01', payTermsType: 'guarantee', insight: '인사이트' });
  assert.equal(card.name, '가상');
  assert.equal(card.repName, '홍');
  assert.equal(card.mobile, '010');
  assert.equal(card.phone, '02-1');
  assert.equal(card.address, '주소');
  assert.equal(card.bizRegNo, '1-2');
  assert.equal(card.email, 'a@b');
  assert.equal(card.payTermsType, 'guarantee');
  assert.equal(card.mouDate, '2026.12.01');
  assert.equal(card.insight, '인사이트');
});

test('미체결 → 체결 전환만 보낸다(이미 체결이면 false)', () => {
  const J = loadLib();
  assert.equal(J.isTransition(false, true), true);
  assert.equal(J.isTransition(true, true), false, '기존 체결 업체 수정·체결일 수정은 전환이 아니다');
  assert.equal(J.isTransition(true, false), false);
  assert.equal(J.isTransition(false, false), false);
});

test('체결 건 키: 체결일이 같으면 같은 키, 날짜 없으면 none', () => {
  const J = loadLib();
  assert.equal(J.mouKeyOf('2026.12.01'), '2026.12.01');
  assert.equal(J.mouKeyOf(''), 'none');
  assert.equal(J.mouKeyOf('2026-12-01'), 'none');
  assert.equal(J.mouKeyOf(undefined), 'none');
});

test('send: 주소 없이 엔드포인트·토큰만 쓰고, 성공 응답이면 ok', async () => {
  const J = loadLib();
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, json: async () => ({ ok: true, status: 'sent', sentAt: '2026-12-08T01:00:00.000Z' }) };
  };
  const r = await J.send({ companyId: 'c1', card: { name: '가상' }, mouKey: '2026.12.01', trigger: 'transition', getToken: async () => 'TOKEN', fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'sent');
  assert.equal(calls[0].url, 'https://mock.invalid/jandiNotifyMou');
  assert.equal(calls[0].opts.headers.Authorization, undefined, '인증 헤더를 쓰면 CORS 사전 요청이 생겨 Apps Script가 막는다');
  assert.equal(calls[0].opts.headers['Content-Type'], 'text/plain;charset=utf-8');
  const body = JSON.parse(calls[0].opts.body);
  assert.deepEqual(Object.keys(body).sort(), ['card', 'companyId', 'idToken', 'mouKey', 'trigger']);
  assert.equal(body.idToken, 'TOKEN');
  assert.equal(body.mouKey, '2026.12.01');
  assert.ok(!calls[0].opts.body.includes("hooks.") && !calls[0].opts.body.includes("wh.jandi"), "웹훅 주소가 요청에 없어야 한다");
});

test('send: 이미 보낸 건(already_sent)도 완료로 본다', async () => {
  const J = loadLib();
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, status: 'already_sent', sentAt: 'X' }) });
  const r = await J.send({ companyId: 'c1', card: { name: 'a' }, mouKey: 'none', getToken: async () => 't', fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'already_sent');
});

test('send: 서버 실패는 failed + 코드, 다른 발송 중이면 in_progress', async () => {
  const J = loadLib();
  const failImpl = async () => ({ ok: false, status: 502, json: async () => ({ ok: false, code: 'JANDI_HTTP_500' }) });
  const f = await J.send({ companyId: 'c1', card: { name: 'a' }, mouKey: 'none', getToken: async () => 't', fetchImpl: failImpl });
  assert.equal(f.ok, false);
  assert.equal(f.status, 'failed');
  assert.equal(f.code, 'JANDI_HTTP_500');
  const busyImpl = async () => ({ ok: false, status: 409, json: async () => ({ ok: false, code: 'IN_PROGRESS' }) });
  const b = await J.send({ companyId: 'c1', card: { name: 'a' }, mouKey: 'none', getToken: async () => 't', fetchImpl: busyImpl });
  assert.equal(b.status, 'in_progress');
});

test('send: 네트워크 오류·로그인 없음·설정 없음은 실패로 돌려준다', async () => {
  const J = loadLib();
  const netErr = await J.send({ companyId: 'c1', card: { name: 'a' }, getToken: async () => 't', fetchImpl: async () => { throw new TypeError('x'); } });
  assert.equal(netErr.code, 'NETWORK');
  const noAuth = await J.send({ companyId: 'c1', card: { name: 'a' }, getToken: async () => '', fetchImpl: async () => ({ ok: true }) });
  assert.equal(noAuth.code, 'AUTH');
  const bare = loadLibWithoutEndpoint();
  const noCfg = await bare.send({ companyId: 'c1', card: { name: 'a' }, getToken: async () => 't', fetchImpl: async () => ({ ok: true }) });
  assert.equal(noCfg.code, 'NOT_CONFIGURED');
});

function loadLibWithoutEndpoint() {
  const win = {};
  vm.runInNewContext(lib, { window: win, console, setTimeout, clearTimeout, AbortController, Promise, JSON, Object, String, Number, Array, Math, Date, Error });
  return win.SHIN2_JANDI_MOU;
}

test('발송 상태 문구', () => {
  const J = loadLib();
  assert.equal(J.noticeLabel({ status: 'sent' }), '잔디 알림 발송 완료');
  assert.equal(J.noticeLabel({ status: 'failed' }), '잔디 알림 발송 실패');
  assert.equal(J.noticeLabel(null), '');
});

test('설정 파일에는 웹훅 주소가 없고 서버 주소만 있다', () => {
  const cfg = fs.readFileSync(path.join(DIR, 'jandiNotifyConfig.js'), 'utf8');
  for (const src of [cfg, lib, html]) {
    assert.ok(!/wh\.jandi\.com|connect-api\/webhook/.test(src), '웹훅 주소가 공개 파일에 있으면 안 된다');
  }
  assert.match(cfg, /endpoint: 'https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec'/, '웹 앱 주소(Apps Script)');
});

test('index.html 연결: 전환 때만 발송, 체결일 수정·새로고침·렌더는 발송 안 함', () => {
  const commit = slice('commitStageDateSave');
  assert.match(commit, /const mouWasConfirmed = stageKey === 'mouDone'/);
  assert.match(commit, /stageKey === 'mouDone' && patch && patch\.status === 'done' && window\.SHIN2_JANDI_MOU && window\.SHIN2_JANDI_MOU\.isTransition\(mouWasConfirmed, mouConfirmedNow\(companyId\)\)\) notifyMouConfirmed\(companyId, 'transition'\)/);
  // 발송은 저장 확인(r.ok) 뒤에만: commit 함수 안에서 notify 호출은 r.ok 분기 이후에 있다.
  assert.ok(commit.indexOf('if(!r.ok){') < commit.indexOf('notifyMouConfirmed('));
  // 렌더 함수(발송 상태 줄)는 notify를 호출하지 않는다.
  assert.ok(!/notifyMouConfirmed\(/.test(slice('agrMouNoticeHtml')));
  assert.ok(!/notifyMouConfirmed\(/.test(slice('mouConfirmedNow')));
});

test('index.html 연결: 수동 확정 칩은 미체결→체결 저장 확인 뒤에만 발송', () => {
  const chipIdx = html.indexOf("const wasMouConfirmed = mouConfirmedNow(co.id);");
  assert.ok(chipIdx > 0);
  const seg = html.slice(chipIdx, chipIdx + 1200);
  assert.ok(seg.indexOf("if(r.ok){") > 0 && seg.indexOf("window.SHIN2_JANDI_MOU.isTransition(wasMouConfirmed") > seg.indexOf("if(r.ok){"));
  assert.match(seg, /notifyMouConfirmed\(co\.id, 'transition'\)/);
});

test('index.html 연결: 재발송 버튼은 실패 기록이 있는 체결 업체에서만 보인다', () => {
  const notice = slice('agrMouNoticeHtml');
  assert.match(notice, /if\(!n \|\| !n\.status \|\| !mouConfirmedNow\(co\.id\)\) return ''/);
  assert.match(notice, /data-agr-mou-notify-retry/);
  assert.match(html, /body\.querySelectorAll\('\[data-agr-mou-notify-retry\]'\)[\s\S]{0,200}notifyMouConfirmed\(co\.id, 'retry'\)/);
});

test('send: 정정 재발송(correction)은 서버에 retry 로 보낸다(자동 전환 발송과 구분)', async () => {
  const J = loadLib();
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ ok: true, status: 'sent', sentAt: 'T' }) }; };
  await J.send({ companyId: 'c1', card: { name: '가상' }, mouKey: '2026.12.15', trigger: 'correction', getToken: async () => 'TOKEN', fetchImpl });
  assert.equal(JSON.parse(calls[0].opts.body).trigger, 'retry');
});

test('index.html 연결: 정정 재발송 버튼·핸들러·NOT_DUE 가드·체결일 다리', () => {
  const notice = slice('agrMouNoticeHtml');
  assert.match(notice, /mouCorrectionDue\(n, cur\)/, '정정 대상일 때만 버튼');
  assert.match(notice, /data-agr-mou-notify-correct/);
  assert.match(notice, /협약 체결일을 입력하면 정정 재발송할 수 있습니다/, '날짜 없이 보낸 건 안내');
  assert.match(html, /body\.querySelectorAll\('\[data-agr-mou-notify-correct\]'\)[\s\S]{0,200}notifyMouConfirmed\(co\.id, 'correction'\)/);
  const notify = slice('notifyMouConfirmed');
  assert.match(notify, /trigger === 'correction'[\s\S]{0,200}code:'NOT_DUE'/, '체결일이 안 바뀌었으면 보내지 않는다');
  assert.match(html, /mouDisplayDate: \(id\)=> mouCurrentDisplayDate\(id\)/);
  assert.match(slice('mouCurrentDisplayDate'), /parsePartnerDateLabel\(resolveMouDateText\(co\)\)/);
  const admin = fs.readFileSync(path.join(DIR, 'jandi-send-admin.js'), 'utf8');
  assert.match(admin, /canManualSend\(latest, state\.manualType, b\.mouDisplayDate\(co\.id\)\)/);
  assert.match(admin, /p\.correction \? 'correction' : 'manual'/);
});

test('notifyMouConfirmed: 실패해도 체결 상태 필드는 건드리지 않고, 발송 기록만 남긴다', async () => {
  const J = loadLib(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, status: 'sent', sentAt: '2026-12-08T01:00:00.000Z' }) }));
  const co = { id: 'c1', name: '가상', repName: '홍', mobile: '010', partnerDashboard: {}, payTerms: { type: 'prepay' }, jandiMouNotice: null };
  const updates = [];
  const savedLists = [];
  const statusLog = [];
  const sandbox = {
    window: { SHIN2_JANDI_MOU: J, SHIN2_CONTRACT_AUTH: { sharedToken: async () => 'TOKEN' } },
    D: {
      findCompany: () => co,
      updateCompanyReturningAll: (id, patch) => { updates.push(patch); Object.assign(co, patch); return { rec: co, list: [co] }; },
    },
    parsePartnerDateLabel: () => ({ ts: 1, display: '2026.12.01' }),
    resolveMouDateText: () => '2026.12.01',
    buildInsightPopoverSummary: () => ({ oneLiner: '빠른 결정', interestText: '', methodText: '', relationText: '', nextAction: '' }),
    parseConsultInsightSummary: () => ({ verdict: '' }),
    documentsForCompany: () => [],
    confirmCloudSave: async (name, list) => { savedLists.push(name); return { ok: true }; },
    cloudSaveErrorMessage: () => '',
    setAgrSaveStatus: (text, kind) => statusLog.push([text, kind]),
    refreshCompanyViews: () => {},
    renderAgreementPopupBody: () => {},
    nowIso: () => '2026-12-08T01:00:00.000Z',
    fmtDate: (x) => x,
    isConfirmedPartner: () => true,
    buildProgressStages: () => ({}),
    document: { getElementById: () => null },
    __result: null,
  };
  // 함수 본문만 가져와 같은 샌드박스에서 실행한다.
  const code = ['mouNotifyInFlight', 'mouNotifyInsightText', 'notifyMouConfirmed'].map((n) => {
    if (n === 'mouNotifyInFlight') return 'const mouNotifyInFlight = new Set();';
    return slice(n);
  }).join('\n') + '\n__result = notifyMouConfirmed("c1", "transition");';
  // 함수 선언을 샌드박스 전역으로 노출
  const ctx = Object.assign({}, sandbox, { setTimeout, clearTimeout, Set, Promise, JSON, String, Object, Array, Date, console });
  ctx.__result = null;
  vm.runInNewContext(code.replace('__result = notifyMouConfirmed', '__result = notifyMouConfirmed'), ctx);
  const r = await ctx.__result;
  assert.equal(r.ok, true);
  assert.equal(co.jandiMouNotice.status, 'sent');
  assert.equal(co.jandiMouNotice.key, '2026.12.01');
  // 체결 상태 필드(최상위 mouManualConfirm, partnerDashboard 등)는 건드리지 않는다.
  assert.ok(updates.every((p) => Object.keys(p).length === 1 && 'jandiMouNotice' in p));
  assert.deepEqual(savedLists, ['companies']);
  assert.equal(statusLog[statusLog.length - 1][0], '잔디 알림 발송 완료');
});

// ---- 업무 유형별 발송 (신규 업체 등록 · 고객정보 수정) ----
test('diffCards: 실제로 바뀐 항목만 변경 전·후로 돌려준다', () => {
  const J = loadLib();
  const before = J.buildCard({ name: '가상', repName: '홍길동', mobile: '010-1', phone: '', email: 'a@x', address: '서울', bizRegNo: '1-2' });
  const after = J.buildCard({ name: '가상', repName: '김철수', mobile: '010-1', phone: '02-1', email: 'a@x', address: '서울', bizRegNo: '1-2' });
  const d = J.diffCards(before, after);
  assert.equal(JSON.stringify(d.map((c) => c.key)), JSON.stringify(['repName', 'phone']));
  assert.equal(JSON.stringify(d[0]), JSON.stringify({ key: 'repName', label: '대표자', before: '홍길동', after: '김철수' }));
  assert.equal(J.diffCards(before, before).length, 0, '바뀐 게 없으면 빈 배열');
});

test('diffCards: 메모·홈페이지 같은 발송 대상이 아닌 항목은 비교하지 않는다', () => {
  const J = loadLib();
  const before = J.buildCard({ name: '가상', memo: '예전', website: 'a.com' });
  const after = J.buildCard({ name: '가상', memo: '새 메모', website: 'b.com' });
  assert.equal(J.diffCards(before, after).length, 0);
});

test('sendNewCompany: type new_company, 기존 MOU 필드 없이 보낸다', async () => {
  const J = loadLib();
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ ok: true, status: 'sent', sentAt: 'T' }) }; };
  const r = await J.sendNewCompany({ companyId: 'c9', card: { name: '가상' }, trigger: 'transition', getToken: async () => 'TOKEN', fetchImpl });
  assert.equal(r.status, 'sent');
  const body = JSON.parse(calls[0].opts.body);
  assert.deepEqual(Object.keys(body).sort(), ['card', 'companyId', 'idToken', 'trigger', 'type']);
  assert.equal(body.type, 'new_company');
  assert.equal(calls[0].opts.headers.Authorization, undefined);
});

test('sendCustomerUpdate: 변경 목록과 발송 요청 ID를 보낸다, 변경이 없으면 보내지 않는다', async () => {
  const J = loadLib();
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ ok: true, status: 'sent', sentAt: 'T' }) }; };
  const changes = [{ label: '대표자', before: '홍', after: '김' }];
  const r = await J.sendCustomerUpdate({ companyId: 'c1', eventId: 'upd-1', card: { name: '가상' }, changes, trigger: 'transition', getToken: async () => 'TOKEN', fetchImpl });
  assert.equal(r.status, 'sent');
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.type, 'customer_update');
  assert.equal(body.eventId, 'upd-1');
  assert.deepEqual(body.changes, changes);
  const none = await J.sendCustomerUpdate({ companyId: 'c1', eventId: 'upd-2', card: { name: '가상' }, changes: [], getToken: async () => 'T', fetchImpl });
  assert.equal(none.code, 'NO_CHANGES');
  assert.equal(calls.length, 1, '변경이 없으면 서버에 요청하지 않는다');
});

test('index.html 연결: 신규 업체 알림은 수동 등록 저장이 끝난 뒤에만 호출된다', () => {
  const i = html.indexOf("notifyNewCompany(newCoId, 'transition')");
  assert.ok(i > 0, '수동 등록 저장 경로에 신규 업체 알림이 있어야 한다');
  const before = html.slice(0, i);
  // 클라우드 저장 확인(pushAsync) 뒤, 임시 상태를 지우는 줄 뒤에 있어야 한다.
  assert.ok(before.lastIndexOf('await window.SHIN2_CRM_SHARED_SYNC.pushAsync') < i);
  assert.ok(before.lastIndexOf('addFormUnsaved = null;') < i);
  // 엑셀·파트너 가져오기 등 다른 경로에서는 부르지 않는다.
  // 자동 호출은 수동 등록 저장 한 곳뿐이다(재시도·관리 화면 호출은 별도 경로).
  assert.equal(html.split("notifyNewCompany(newCoId").length - 1, 1);
});

test('index.html 연결: 수정 화면 체크박스는 기본 미체크, 체크 시 저장 버튼 문구 변경, 저장 확인 뒤 변경 항목만 발송', () => {
  const box = html.indexOf('id="crmFJandiSend"');
  assert.ok(box > 0);
  assert.ok(!/id="crmFJandiSend"[^>]*checked/.test(html.slice(box - 20, box + 60)), '기본값은 미체크');
  assert.ok(html.includes('잔디로 고객정보 변경사항 발송'));
  assert.ok(html.includes("'저장 및 잔디 발송'"));
  const save = html.indexOf("if(!r.ok) return; // §요청 3");
  const notifyUpd = html.indexOf("notifyCustomerUpdate(co.id, jandiChanges, jandiEventId, 'transition')");
  assert.ok(save > 0 && notifyUpd > save, '저장 실패면 return 되고, 발송은 그 뒤에만');
  assert.ok(html.includes('diffCards(jandiBeforeCard, jandiAfterCard)'));
  assert.ok(html.includes("showPhoneReqToast('변경된 항목이 없어 잔디로 보내지 않았습니다')"));
});

test('index.html 연결: 기존 MOU 체결 알림 경로는 바뀌지 않았다', () => {
  assert.match(html, /notifyMouConfirmed\(co\.id, 'transition'\)/);
  assert.match(html, /notifyMouConfirmed\(companyId, 'transition'\)/);
  assert.match(slice('notifyMouConfirmed'), /window\.SHIN2_JANDI_MOU\.send\(\{/);
});

// ---- 미리보기 문구 = 서버 양식 (Code.gs 를 그대로 실행해 비교) ----
function loadServerFormat() {
  const src = fs.readFileSync(path.join(DIR, 'apps-script-jandi', 'Code.gs'), 'utf8');
  const ctx = {};
  vm.runInNewContext(src, ctx);
  return ctx;
}
const SERVER = loadServerFormat();
const CASES = [
  { name: '전체 입력', card: { name: '가상', repName: '홍길동', address: '서울 1', mobile: '010-1', phone: '02-1', email: 'a@x.kr', bizRegNo: '1-2-3', payTermsType: 'prepay', mouDate: '2026.12.01', registeredDate: '2026.12.08', insight: '첫 줄\n둘째 줄' } },
  { name: '빈 값·인사이트 없음', card: { name: '빈칸', repName: '', address: '', mobile: '', phone: '', email: '', bizRegNo: '', payTermsType: 'unknown', mouDate: '', registeredDate: '', insight: '' } },
  { name: '보증보험', card: { name: '보증', repName: '김', payTermsType: 'guarantee', mouDate: '2026.11.30', registeredDate: '2026.11.30', insight: '' } },
];
CASES.forEach((c) => {
  test('미리보기 = 서버 MOU 양식: ' + c.name, () => {
    const J = loadLib();
    assert.equal(J.messageText('mou_confirmed', c.card), SERVER.formatMessage(c.card));
  });
  test('미리보기 = 서버 신규 업체 양식: ' + c.name, () => {
    const J = loadLib();
    assert.equal(J.messageText('new_company', c.card), SERVER.formatNewCompany(c.card));
  });
});
test('미리보기 = 서버 고객정보 수정 양식', () => {
  const J = loadLib();
  const changes = [{ label: '대표자', before: '홍', after: '김' }, { label: '휴대폰', before: '', after: '010-9' }];
  assert.equal(J.messageText('customer_update', CASES[0].card, changes), SERVER.formatCustomerUpdate(CASES[0].card, changes));
});

test('no-response 는 실패가 아니라 확인 필요(unknown), 인증 실패는 failed', async () => {
  const J = loadLib();
  const net = await J.sendCustomerUpdate({ companyId: 'c1', eventId: 'e', card: { name: 'a' }, changes: [{ label: 'x', before: '1', after: '2' }], getToken: async () => 't', fetchImpl: async () => { throw new TypeError('network'); } });
  assert.equal(net.status, 'unknown');
  const auth = await J.send({ companyId: 'c1', card: { name: 'a' }, getToken: async () => '', fetchImpl: async () => ({ ok: true }) });
  assert.equal(auth.status, 'failed');
});

test('발송 상태 문구: 확인 필요가 따로 보인다', () => {
  const J = loadLib();
  assert.equal(J.noticeLabel({ status: 'unknown' }), '잔디 알림 발송 확인 필요');
  assert.equal(J.noticeLabel({ status: 'failed' }), '잔디 알림 발송 실패');
});

test('index.html 연결: 자동 발송 OFF 확인, 확인 필요 기록, 관리 다리, 부가기능 메뉴', () => {
  assert.match(html, /window\.SHIN2_JANDI_AUTO && !window\.SHIN2_JANDI_AUTO\.isOn\('mou'\)/);
  assert.match(html, /window\.SHIN2_JANDI_AUTO && !window\.SHIN2_JANDI_AUTO\.isOn\('newCompany'\)/);
  assert.ok(html.includes("status: r.status === 'unknown' ? 'unknown' : 'failed'"));
  assert.ok(html.includes('window.SHIN2_JANDI_ADMIN_BRIDGE = {'));
  assert.ok(html.includes('previewText: (id, type, changes)=>{'));
  assert.ok(html.includes('id="crmAddonJandi"'));
  assert.match(html, /<script src="jandi-send-admin-core\.js"><\/script>/);
  assert.match(html, /<script src="jandi-send-admin\.js"><\/script>/);
});

test('발송 이력 저장 없음: 새 기록 필드·컬렉션을 만들지 않는다', () => {
  for (const src of [html, fs.readFileSync(path.join(DIR, 'jandi-send-admin.js'), 'utf8'), fs.readFileSync(path.join(DIR, 'jandi-send-admin-core.js'), 'utf8')]) {
    assert.ok(!/jandiSendLog|jandiLog|retryCount|notice.attempts/.test(src), '이력·재시도 횟수 기록이 있으면 안 된다');
  }
});

test('관리 화면: 웹훅 주소가 화면·파일에 없다', () => {
  const ui = fs.readFileSync(path.join(DIR, 'jandi-send-admin.js'), 'utf8');
  assert.ok(!/wh\.jandi\.com|connect-api\/webhook|script\.google\.com/.test(ui));
  assert.match(ui, /crmAdminOk\('잔디 발송관리'\)/, '관리자 모드에서만 연다');
});

test('체결 행 [잔디 발송] 칩: 체결 완료 행에만, 누르면 이 업체로 관리 화면을 연다', () => {
  assert.ok(html.includes("agrMouManualChipHtml(co) + agrJandiChipHtml() + agrMouNoticeHtml(co)"));
  assert.ok(html.includes("body.querySelectorAll('[data-agr-jandi]')"));
  assert.match(html, /SHIN2_JANDI_ADMIN\.openForCompany\(co\.id, co\.name\)/);
  const js = fs.readFileSync(path.join(DIR, 'jandi-send-admin.js'), 'utf8');
  assert.match(js, /openForCompany: function \(id, name\)/);
});
