/* 찾아가는 세미나 화면 — 규칙은 seminar-core.js(window.SeminarCore)를 그대로 쓴다.
 * · 여는 곳: 고객관리카드 [부가기능 ▾] → [찾아가는 세미나]. 다른 상단 탭을 누르면 닫힌다.
 * · 저장: 이 브라우저(localStorage, 임시·검증용). 협약사 이름은 저장하지 않고 명단에서 다시 채우며, 수신 주소·사업자번호는 가려서 저장한다(seminar-privacy.js).
 *   통합 구글시트 저장은 연결 대기 중이다. 이 화면은 지금 어떤 시트도 읽거나 쓰지 않는다.
 * · 협약사 명단: window.SHIN2_SEMINAR_SOURCE.agreementCompanies() 를 읽기만 한다. 고객 데이터는 바꾸지 않는다.
 * · 로그인은 기존 팀 공용 계정 그대로다. 작업자 이름·담당자 선택은 기록용이며 권한 확인이 아니다.
 * · 1차 미팅 판정, MOU 체결, 협약 신규 KPI, 메일 이력(co.m1MailLog)과 연결하지 않는다. */
(function () {
  'use strict';
  var Core = window.SeminarCore;
  if (!Core) return;

  var KEY = 'shin2-seminar-v1';
  var BROKEN_PREFIX = 'shin2-seminar-v1-broken-';
  var ACTOR_KEY = 'shin2-seminar-actor';
  var MAIL_KEY = 'shin2-seminar-mail-v1';
  var INTAKE_KEY = 'shin2-seminar-intake-v1';
  var ASSIGN_KEY = 'shin2-seminar-assign-v1';
  var SNAP_KEY = 'shin2-seminar-snapshot-v1';
  var Privacy = window.SeminarPrivacy;
  // 열 수 있는 10개 메뉴. 모든 메뉴가 실제 화면을 가진다(준비 중 자리표시 없음).
  var TAB_LIST = [
    { key: 'overview', label: '통합 대시보드' },
    { key: 'plan', label: '세미나 기획' },
    { key: 'targets', label: '대상 업체' },
    { key: 'mail', label: '메일·질문서' },
    { key: 'staff', label: '담당자 관리' },
    { key: 'assign', label: '일정·자동배정' },
    { key: 'visit', label: '방문·후속 관리' },
    { key: 'analysis', label: '성과 분석' },
    { key: 'archive', label: '연도별 아카이브' },
    { key: 'data', label: '운영 설정' }
  ];
  var FILTERS = ['all', '진행 대상', '제외', '대기'];

  var store = null;
  var mailStore = null, intakeStore = null, assignStore = null, snapStore = null;
  var view = null;
  var ui = { year: null, seminarId: null, tab: 'overview', filter: 'all', creating: false, msg: '', msgKind: '', mailPreview: null, mailDays: 7, assignRun: null, assignTestSent: false, analysisCompany: '',
    analysis: { windowDays: 90, asOf: kstToday(), includeL3: false }, ledger: null };

  // ---------- 공통 ----------
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function opt(list, cur) {
    return list.map(function (v) { return '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
  }
  function now() { return new Date(); }
  function rnd() { return Math.random(); }
  function actor() {
    var n = '';
    try { n = localStorage.getItem(ACTOR_KEY) || ''; } catch (e) { n = ''; }
    return { label: String(n).trim() || '팀 공용 계정' };
  }
  function setMsg(text, kind) { ui.msg = text || ''; ui.msgKind = kind || 'info'; }
  // ---------- 저장 ----------
  // 협약사 명단(읽기 전용 원천). 실패하면 빈 목록: 이름은 비어 보이고 저장은 그대로 된다.
  function companiesForHydrate() {
    try { return agreementList().map(toCore); } catch (e) { return []; }
  }
  // 읽기에 성공한 저장소만 기록한다. 열 때 이 목록의 자료만 다시 저장해 옛 개인정보를 가린다.
  var okKeys = {};
  function loadStore() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { raw = null; }
    if (!raw) { store = Core.emptyStore(); return; }
    try { store = Privacy.hydrateCore(Core.normalizeStore(JSON.parse(raw)), companiesForHydrate()); okKeys[KEY] = true; }
    catch (e) {
      // 읽을 수 없는 자료는 지우지 않고 옆에 보관한 뒤 새로 시작한다.
      try { localStorage.setItem(BROKEN_PREFIX + Date.now(), raw); } catch (e2) { /* 보관 실패 시에도 원본 키는 건드리지 않는다 */ }
      store = Core.emptyStore();
      setMsg('저장된 세미나 자료를 읽지 못해 옆에 따로 보관했습니다. 관리자에게 알려 주세요.', 'err');
    }
  }
  function saveStore() {
    try { localStorage.setItem(KEY, JSON.stringify(Privacy.persistCore(store))); return true; }
    catch (e) { setMsg('브라우저 저장 공간이 부족해 저장하지 못했습니다.', 'err'); return false; }
  }
  // 코어 함수의 결과를 반영한다. 실패하면 사유를 보여 주고 아무것도 저장하지 않는다.
  function apply(r, okText) {
    if (!r || !r.ok) {
      setMsg(((r && r.errors) || ['처리하지 못했습니다.']).join(' '), 'err');
      render(); return false;
    }
    if (r.store) store = r.store;
    if (!saveStore()) { render(); return false; }
    if (r.seminar && r.seminar['세미나ID']) { ui.seminarId = r.seminar['세미나ID']; ui.year = Number(r.seminar['연도']); }
    setMsg(okText || '저장했습니다.', 'ok');
    render();
    return true;
  }

  // ---------- 선택 상태 ----------
  function seminarsOf(year) { return store.plans.filter(function (p) { return String(p['연도']) === String(year); }); }
  function cur() { return store.plans.filter(function (p) { return p['세미나ID'] === ui.seminarId; })[0] || null; }
  function ensureSelection() {
    var years = Core.listYears(store);
    if (!years.length) { ui.year = null; ui.seminarId = null; return; }
    if (ui.year === null || years.indexOf(Number(ui.year)) < 0) ui.year = years[0];
    var list = seminarsOf(ui.year);
    if (!list.some(function (p) { return p['세미나ID'] === ui.seminarId; })) ui.seminarId = list[0] ? list[0]['세미나ID'] : null;
  }

  // ---------- 화면 조각 ----------
  function headHtml() {
    var years = Core.listYears(store);
    var list = ui.year !== null ? seminarsOf(ui.year) : [];
    return '' +
      '<div class="sem-title">찾아가는 세미나 통합관리</div>' +
      '<label class="sem-inline">연도 <select data-act="year">' + (years.length ? opt(years, ui.year) : '<option value="">없음</option>') + '</select></label>' +
      '<label class="sem-inline">세미나 <select data-act="pick">' + (list.length ? list.map(function (p) {
        return '<option value="' + esc(p['세미나ID']) + '"' + (p['세미나ID'] === ui.seminarId ? ' selected' : '') + '>' + esc(p['세미나명']) + '</option>';
      }).join('') : '<option value="">없음</option>') + '</select></label>' +
      '<label class="sem-inline">작업자 <input data-act="actor" value="' + esc(actor().label === '팀 공용 계정' ? '' : actor().label) + '" placeholder="팀 공용 계정" maxlength="30"></label>' +
      '<button type="button" class="sem-close" data-act="close">닫기</button>';
  }
  function navHtml() {
    return TAB_LIST.map(function (t) {
      return '<button type="button" data-act="nav" data-tab="' + t.key + '"' + (ui.tab === t.key ? ' aria-current="page"' : '') + '>' + esc(t.label) + '</button>';
    }).join('');
  }
  function msgHtml() {
    if (!ui.msg) return '';
    return '<div class="sem-msg sem-msg-' + esc(ui.msgKind) + '" role="status">' + esc(ui.msg) + '</div>';
  }

  function createFormHtml() {
    var years = Core.listYears(store);
    var nextYear = years.length ? years[0] + 1 : now().getFullYear() + 1;
    var src = '<option value="">새로 입력 (기획을 비워서 시작)</option>' + store.plans.map(function (p) {
      return '<option value="' + esc(p['세미나ID']) + '">' + esc(p['연도'] + ' · ' + p['세미나명']) + '</option>';
    }).join('');
    return '' +
      '<form class="sem-panel" data-act="create-submit">' +
        '<h3>새 세미나 만들기</h3>' +
        '<div class="sem-grid">' +
          '<label>연도<input name="year" type="number" min="2000" max="2100" value="' + nextYear + '" required></label>' +
          '<label>세미나 명칭<input name="name" maxlength="100" required></label>' +
          '<label>시작일<input name="startDate" type="date" required></label>' +
          '<label>종료일<input name="endDate" type="date" required></label>' +
          '<label>기획 출처<select name="source">' + src + '</select></label>' +
          '<label>기본 방문 시작<input name="dayStart" type="time" value="09:00"></label>' +
          '<label>기본 방문 종료<input name="dayEnd" type="time" value="18:00"></label>' +
          '<label>세미나 소요 분<input name="slotMinutes" type="number" min="30" max="480" value="120"></label>' +
          '<label>개인별 하루 최대<input name="dailyMax" type="number" min="1" max="5" value="2"></label>' +
          '<label class="sem-wide">운영 정책 메모<textarea name="policy" rows="2"></textarea></label>' +
        '</div>' +
        '<p class="sem-hint">기획 출처를 고르면 그 세미나의 운영 기획(방문 시간·소요 분·하루 최대·정책 메모)만 복제합니다. 대상 업체·참여 인원·배정·이력·결과는 복제하지 않습니다.</p>' +
        '<div class="sem-actions"><button type="submit" class="sem-primary">만들기</button> <button type="button" data-act="cancel-create">취소</button></div>' +
      '</form>';
  }

  // ---------- 메일·질문서 (3단계) ----------
  // 외부 메일은 보내지 않는다. 발송 버튼은 테스트 발송(DryRunAdapter)만 기록한다. 실제 발송 연결은 별도 승인 후 한다.
  function mailTargets(sem) {
    return store.targets.filter(function (x) { return x['세미나ID'] === sem['세미나ID']; });
  }
  function mailValues(fd, sem, target) {
    return {
      '업체명': target ? target['업체명_스냅샷'] : '',
      '세미나명': sem['세미나명'],
      '방문일': fd.get('visitDate') || '',
      '시작시간': fd.get('startTime') || '',
      '담당자명': fd.get('staffName') || '',
      '질문서링크': fd.get('questionLink') || '',
      '변경사유': fd.get('changeReason') || '',
      '안내문': fd.get('notice') || ''
    };
  }
  function intakeCtx(sem) {
    return {
      year: Number(sem['연도']),
      seminar: { seminarId: sem['세미나ID'], startDate: sem['시작일'], endDate: sem['종료일'] },
      knownCompanyIds: mailTargets(sem).map(function (x) { return x['업체고유번호']; }),
      companyBizNo: bizMapForIntake(),
      store: intakeStore, now: now()
    };
  }
  // 사업자번호 보조 검증용 대조표(업체고유번호 → 사업자번호). 고객관리카드 원본 목록에서 읽어 메모리에만 두고 저장하지 않는다.
  // 원본을 읽지 못하면 null: 그 경우 사업자번호는 '대조 불가'로 표시하고 연결은 업체고유번호로만 한다.
  function bizMapForIntake() {
    try {
      var m = {};
      agreementList().forEach(function (c) { if (c && c.id) m[String(c.id)] = String(c.bizRegNo || ''); });
      return m;
    } catch (err) { return null; }
  }
  function previewBlock() {
    var p = ui.mailPreview;
    if (!p) return '';
    if (!p.ok) return '<div class="sem-msg sem-msg-err">' + esc(p.error) + '</div>';
    return '<div class="sem-preview"><b>' + esc(p.subject) + '</b><pre>' + esc(p.body) + '</pre></div>';
  }
  function mailHtml(sem) {
    var M = window.SeminarMail;
    var year = Number(sem['연도']), sid = sem['세미나ID'];
    var targets = mailTargets(sem);
    var eligible = targets.filter(function (x) { return x['대상여부'] === '진행 대상'; });
    var tpls = M.listTemplates(mailStore, year);
    var mails = mailStore.mails.filter(function (m) { return Number(m.year) === year && m.seminarId === sid; });
    var responses = intakeStore.responses.filter(function (r) { return Number(r.year) === year && r.seminarId === sid; });
    var nameOf = {};
    targets.forEach(function (x) { nameOf[x['기록ID']] = x['업체명_스냅샷']; });
    var notice = '<div class="sem-panel"><p><b>외부 메일은 보내지 않습니다.</b> 이 화면의 발송은 "테스트 발송"으로만 기록되며, 실제 발송은 별도 승인 후 연결합니다.</p></div>';

    var kindOpts = M.KINDS.map(function (k) { return '<option value="' + esc(k) + '">' + esc(k) + '</option>'; }).join('');
    var varList = M.VARIABLES.map(function (v) { return '{{' + v + '}}'; }).join(' ');
    var tplRows = tpls.map(function (t) { return '<tr><td>' + esc(t.kind) + '</td><td>' + esc(t.subject) + '</td><td>' + esc(t.templateId) + '</td></tr>'; }).join('');
    var tplPanel = '<form class="sem-panel" data-act="mail-tpl"><h3>연도별 메일 템플릿</h3>' +
      '<div class="sem-grid"><label>종류<select name="kind">' + kindOpts + '</select></label>' +
      '<label>제목<input name="subject" maxlength="200" required></label>' +
      '<label class="sem-wide">본문<textarea name="body" rows="6" required></textarea></label></div>' +
      '<p class="sem-hint">사용할 수 있는 변수: ' + esc(varList) + '</p>' +
      '<div class="sem-actions"><button type="submit" class="sem-primary">템플릿 저장</button></div>' +
      (tpls.length ? '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>종류</th><th>제목</th><th>템플릿 ID</th></tr></thead><tbody>' + tplRows + '</tbody></table></div>' : '<p class="sem-hint">이 연도에 저장한 템플릿이 없습니다.</p>') +
      '</form>';

    var tplOpts = tpls.map(function (t) { return '<option value="' + esc(t.templateId) + '">' + esc(t.kind + ' · ' + t.subject) + '</option>'; }).join('');
    var tgtOpts = eligible.map(function (x) { return '<option value="' + esc(x['기록ID']) + '">' + esc(x['업체명_스냅샷'] + ' · ' + x['업체고유번호']) + '</option>'; }).join('');
    var prepPanel = '<form class="sem-panel" data-act="mail-prep"><h3>발송 기록 만들기</h3>' +
      (tpls.length && eligible.length ? '' : '<p class="sem-hint">템플릿과 진행 대상 업체가 모두 있어야 발송 기록을 만들 수 있습니다.</p>') +
      '<div class="sem-grid">' +
      '<label>템플릿<select name="templateId">' + tplOpts + '</select></label>' +
      '<label>대상 업체<select name="targetId">' + tgtOpts + '</select></label>' +
      '<label>수신 주소<input name="to" type="email" maxlength="120" required></label>' +
      '<label>방문일<input name="visitDate" type="date"></label>' +
      '<label>시작 시간<input name="startTime" type="time"></label>' +
      '<label>담당자명<input name="staffName" maxlength="30"></label>' +
      '<label>질문서 링크<input name="questionLink" maxlength="300"></label>' +
      '<label>변경 사유<input name="changeReason" maxlength="200"></label>' +
      '<label class="sem-wide">안내문<textarea name="notice" rows="2"></textarea></label>' +
      '</div>' +
      '<div class="sem-actions"><button type="button" data-act="mail-preview">미리보기</button> <button type="submit" class="sem-primary">발송 기록 만들기</button></div>' +
      previewBlock() + '</form>';

    var mailRows = mails.slice().reverse().map(function (m) {
      var act = '';
      if (m.status === '미발송' || m.status === '발송 준비') act = '<button type="button" data-act="mail-send" data-id="' + esc(m.mailId) + '">테스트 발송</button>';
      if (m.status === '발송 실패') act = '<button type="button" data-act="mail-retry" data-id="' + esc(m.mailId) + '">재발송 기록</button>';
      return '<tr><td>' + esc(m.kind) + '</td><td>' + esc(nameOf[m.targetId] || m.targetId) + '</td><td>' + esc(m.status) +
        '</td><td>' + esc(m.sentAt || '-') + '</td><td>' + esc(m.failReason || '') + '</td><td>' + act +
        '<details><summary>원문</summary><b>' + esc(m.subjectSnapshot) + '</b><pre>' + esc(m.bodySnapshot) + '</pre></details></td></tr>';
    }).join('');
    var histPanel = '<div class="sem-panel"><h3>발송 이력 (세미나 전용)</h3>' +
      '<p class="sem-hint">고객관리카드의 기존 메일 이력과 분리되어 있습니다. 테스트 발송은 외부로 나가지 않습니다.</p>' +
      (mails.length ? '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>종류</th><th>대상 업체</th><th>상태</th><th>발송 시각</th><th>실패 사유</th><th>작업</th></tr></thead><tbody>' + mailRows + '</tbody></table></div>' : '<p class="sem-hint">발송 기록이 없습니다.</p>') + '</div>';

    var un = [], unErr = '';
    try { un = M.unresponded(eligible, mails, year, now().toISOString(), ui.mailDays, responses); }
    catch (err) { unErr = String((err && err.message) || err); }
    var unRows = un.map(function (u) { return '<tr><td>' + esc(nameOf[u.targetId] || u.targetId) + '</td><td>' + esc(u.sentAt) + '</td><td>' + esc(u.elapsedDays) + '일</td></tr>'; }).join('');
    var unBody = unErr ? '<p class="sem-hint">' + esc(unErr) + '</p>' :
      (un.length ? '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>대상 업체</th><th>마지막 질문서 발송</th><th>경과</th></tr></thead><tbody>' + unRows + '</tbody></table></div>'
        : '<p class="sem-hint">조건에 맞는 미회신 업체가 없습니다. 실제 발송 성공 기록만 집계하며, 테스트 발송은 집계하지 않습니다.</p>');
    var unPanel = '<div class="sem-panel"><h3>미회신 업체</h3><div class="sem-row"><label class="sem-inline">경과 일수 기준<input data-act="mail-days" type="number" min="0" max="365" value="' + esc(ui.mailDays) + '"></label></div>' + unBody + '</div>';

    var manualForm = '<form class="sem-sub" data-act="intake-manual"><h4>직접 입력</h4><div class="sem-grid">' +
      '<label>업체고유번호<input name="업체고유번호" maxlength="40" required></label>' +
      '<label>사업자번호 (검증용, 선택)<input name="사업자번호" maxlength="20" placeholder="예: 123-45-67890"></label>' +
      '<label>회신 일시<input name="회신일시" placeholder="2027-03-01 14:30" maxlength="30"></label>' +
      '<label>희망일 1순위<input name="희망일1" type="date"></label>' +
      '<label>희망일 2순위<input name="희망일2" type="date"></label>' +
      '<label>희망일 3순위<input name="희망일3" type="date"></label>' +
      '<label class="sem-wide">질문서 응답<textarea name="질문서응답" rows="3"></textarea></label>' +
      '<label class="sem-wide">메모<input name="메모" maxlength="200"></label></div>' +
      '<div class="sem-actions"><button type="submit" class="sem-primary">저장</button></div></form>';
    var csvForm = '<form class="sem-sub" data-act="intake-csv"><h4>CSV 불러오기</h4>' +
      '<p class="sem-hint">UTF-8 CSV 파일을 고르거나 내용을 붙여 넣으세요. 업체고유번호로만 연결합니다.</p>' +
      '<input type="file" accept=".csv,text/csv" data-act="intake-file">' +
      '<textarea name="csv" rows="5" placeholder="업체고유번호,회신일시,희망일1,희망일2,희망일3,질문서응답,메모"></textarea>' +
      '<div class="sem-actions"><button type="submit" class="sem-primary">불러오기</button></div></form>';
    var resSorted = responses.slice().sort(function (a, b) { return (a.replySeq || 0) - (b.replySeq || 0); });
    var resRows = resSorted.map(function (r) {
      return '<tr><td>' + esc(r.replySeq) + '</td><td>' + esc(r.companyId) + '</td><td>' + esc((r.preferredDates || []).join(', ')) +
        '</td><td>' + esc(r.status) + '</td><td>' + esc(r.source) + '</td><td>' + esc(r.replyAt || '') +
        '</td><td><details><summary>원문</summary><pre>' + esc(r.rawText) + '</pre></details></td></tr>';
    }).join('');
    var intakePanel = '<div class="sem-panel"><h3>질문서·일정 접수</h3>' +
      '<p class="sem-hint">업체고유번호로만 연결합니다. 이름이 같아도 자동으로 연결하지 않습니다. 구글 폼 실연결은 아직 없어서 직접 입력이나 CSV 불러오기로 운영합니다.</p>' +
      manualForm + csvForm +
      (responses.length ? '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>회신 순번</th><th>업체고유번호</th><th>희망일</th><th>상태</th><th>출처</th><th>회신 일시</th><th>원문</th></tr></thead><tbody>' + resRows + '</tbody></table></div>' : '<p class="sem-hint">접수된 응답이 없습니다.</p>') + '</div>';

    return notice + tplPanel + prepPanel + histPanel + unPanel + intakePanel;
  }
  // 메일·질문서 자료(저장소 별도 키)를 읽고 쓴다. 읽을 수 없는 자료는 지우지 않고 옆에 보관한다.
  function readAux(key, normalize, empty, label) {
    var raw = null;
    try { raw = localStorage.getItem(key); } catch (e) { raw = null; }
    if (!raw) return empty();
    try { var parsed = normalize(JSON.parse(raw)); okKeys[key] = true; return parsed; }
    catch (e) {
      try { localStorage.setItem(key + '-broken-' + Date.now(), raw); } catch (e2) { /* 보관 실패 시에도 원본은 건드리지 않는다 */ }
      setMsg(label + ' 자료를 읽지 못해 옆에 따로 보관했습니다. 관리자에게 알려 주세요.', 'err');
      return empty();
    }
  }
  function maskedMail(mailId) {
    var m = mailStore && Array.isArray(mailStore.mails) ? mailStore.mails.filter(function (x) { return x.mailId === mailId; })[0] : null;
    return !!(m && m.toMasked);
  }
  function emptySnapStore() { return { version: 1, snapshots: [] }; }
  function normalizeSnapStore(raw) {
    var s = emptySnapStore();
    if (raw && Array.isArray(raw.snapshots)) s.snapshots = raw.snapshots.filter(function (x) { return x && typeof x === 'object' && x.id; });
    return s;
  }
  function loadAux() {
    mailStore = readAux(MAIL_KEY, window.SeminarMail.normalizeMailStore, window.SeminarMail.emptyMailStore, '메일');
    intakeStore = readAux(INTAKE_KEY, window.SeminarIntake.normalizeIntakeStore, window.SeminarIntake.emptyIntakeStore, '질문서 접수');
    assignStore = readAux(ASSIGN_KEY, normalizeAssignStore, emptyAssignStore, '배정');
    snapStore = readAux(SNAP_KEY, normalizeSnapStore, emptySnapStore, '성과 스냅샷');
  }
  // 저장 직전에 개인정보를 가린다. 메모리의 자료는 그대로 둔다(같은 화면 안에서는 원래 값으로 동작).
  function persistFor(key, obj) {
    if (key === MAIL_KEY) return Privacy.persistMail(obj);
    if (key === INTAKE_KEY) return Privacy.persistIntake(obj);
    if (key === ASSIGN_KEY) return Privacy.persistAssign(obj);
    return obj;
  }
  function saveAux(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(persistFor(key, obj))); return true; }
    catch (e) { setMsg('브라우저 저장 공간이 부족해 저장하지 못했습니다.', 'err'); return false; }
  }

  // ---------- 성과 분석 (세미나 전용 지표, 기존 KPI와 별개) ----------
  // 원장은 이 화면의 메모리에만 둔다. 저장하지 않고, 별도 고객관리 DB도 만들지 않는다. 원장이 없으면 모든 수치는 '미수집'이다.
  var LEDGER_HEADERS = ['통합ID', '단지키', '공종키', '사건일', '사건유형', '시간KPI유효'];
  function kstToday() { return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); }
  function pctText(v) { return v === null || v === undefined ? '—' : (Math.round(v * 1000) / 10).toFixed(1) + '%'; }
  function pctDiff(v) { return v === null || v === undefined ? '—' : (v > 0 ? '+' : '') + (Math.round(v * 1000) / 10).toFixed(1) + '%p'; }
  function analysisTargets(sem) {
    return mailTargets(sem).filter(function (x) { return x['대상여부'] === '진행 대상'; });
  }
  function parseLedger(text) {
    var P = window.SeminarIntake.parseCsv(text);
    if (P.error) return { error: 'CSV 형식 오류: ' + P.error };
    var heads = (P.headers || []).map(function (h) { return String(h).trim(); });
    var missing = LEDGER_HEADERS.filter(function (h) { return heads.indexOf(h) < 0; });
    if (missing.length) return { error: '원장에 필요한 열이 없습니다: ' + missing.join(', ') + ' (UTF-8 CSV인지도 확인하세요).' };
    var rows = P.rows.map(function (r) {
      var o = {};
      heads.forEach(function (h, i) { o[h] = r.cells[i] === undefined ? '' : r.cells[i]; });
      return o;
    });
    return { rows: rows, count: rows.length };
  }
  var STATUS_LABEL = { '미수집': '미수집', '집계 중': '집계 중', 'complete': '집계됨' };
  // 원장이 없으면 계산하지 않는다. 호출하는 쪽이 원장 유무를 먼저 확인한다.
  function analysisResultFor(sem) {
    var A = window.SeminarAnalysis, st = ui.analysis;
    if (!ui.ledger || !ui.ledger.rows) return { ok: false, errors: ['원장이 없어 계산하지 않았습니다.'] };
    var targets = analysisTargets(sem);
    var companies = targets.map(function (x) { return { id: x['업체고유번호'], code: x['B2B코드'], name: x['업체명_스냅샷'] }; });
    var attendance = targets.map(function (x) { return { companyId: x['업체고유번호'], status: x['참석상태'] }; });
    return A.analyzeSeminarGroups({
      seminar: { id: sem['세미나ID'], date: sem['시작일'] }, asOf: st.asOf, windowDays: st.windowDays,
      companies: companies, events: ui.ledger.rows, attendance: attendance, includeConsultingAsL3: st.includeL3
    });
  }
  function analysisHtml(sem) {
    var A = window.SeminarAnalysis;
    var st = ui.analysis;
    var targets = analysisTargets(sem);
    var companies = targets.map(function (x) { return { id: x['업체고유번호'], code: x['B2B코드'], name: x['업체명_스냅샷'] }; });
    var attendance = targets.map(function (x) { return { companyId: x['업체고유번호'], status: x['참석상태'] }; });
    var nameOf = {};
    companies.forEach(function (c) { nameOf[c.id] = c.name; });
    var ledger = ui.ledger;

    var head = '<div class="sem-panel"><h3>성과 분석 <span class="sem-badge">세미나 전용 지표</span></h3>' +
      '<p class="sem-hint">찾아가는 세미나 전용 분석 지표입니다. 기존 KPI(공식 값)와 다르며, 공식 KPI 값과 계산 로직은 바꾸지 않습니다. 세미나 방문 기록은 L2·L3 활동으로 세지 않습니다. 참석·미참석은 비교하는 집단이며, 어느 쪽도 세미나 전체 활성화율로 쓰지 않습니다.</p>' +
      '<p class="sem-hint">아직 없는 기능: 시작 전·종료 시점 스냅샷 보존, 연간 보고서, MK1–3 참조 지표.</p></div>';

    var controls = '<form class="sem-sub" data-act="analysis-form"><h4>분석 조건</h4><div class="sem-grid">' +
      '<label>관찰 기간<select name="win">' + A.WINDOW_OPTIONS.map(function (w) {
        return '<option value="' + w + '"' + (w === st.windowDays ? ' selected' : '') + '>' + w + '일</option>';
      }).join('') + '</select></label>' +
      '<label>기준일 (KST)<input type="date" name="asof" value="' + esc(st.asOf) + '" required></label>' +
      '<label class="sem-wide"><input type="checkbox" name="l3"' + (st.includeL3 ? ' checked' : '') + '> 컨설팅요청을 L3로 포함 (기존 KPI 정의와 다름, 기본은 제외)</label></div>' +
      '<p class="sem-hint">기준일이 관찰 기간 끝보다 이르면 해당 집단은 "집계 중"으로 표시합니다.</p>' +
      '<div class="sem-actions"><button type="submit" class="sem-primary">다시 계산</button></div></form>';

    var ledgerBox = '<form class="sem-sub" data-act="ledger-form"><h4>원장 가져오기 (메모리에만 보관)</h4>' +
      '<p class="sem-hint">필요한 열: ' + esc(LEDGER_HEADERS.join(', ')) + '. UTF-8 CSV입니다. 원장은 저장하지 않으며 화면을 떠나면 사라집니다.</p>' +
      '<label>원장 파일<input type="file" accept=".csv,text/csv" data-act="ledger-file"></label>' +
      '<label class="sem-wide">또는 CSV 붙여넣기<textarea name="csv" rows="4"></textarea></label>' +
      '<div class="sem-actions"><button type="submit" class="sem-primary">원장 읽기</button>' +
      (ledger ? ' <button type="button" data-act="ledger-clear">원장 지우기</button>' : '') + '</div></form>';

    // 원장이 없거나 읽지 못했을 때: 모든 수치를 미수집으로 표시한다.
    if (!ledger || !ledger.rows) {
      var msgNo = ledger && ledger.error ? '<p class="sem-warn">' + esc(ledger.error) + '</p>' : '';
      return head + controls + ledgerBox + '<div class="sem-panel"><h3>결과 <span class="sem-badge">미수집</span></h3>' + msgNo +
        '<p class="sem-hint">원장이 없어 계산하지 않았습니다. 아래 수치는 모두 미수집입니다.</p>' +
        '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>집단</th><th>업체 수</th><th>상태</th><th>방문 전 L2</th><th>방문 후 L2</th><th>방문 전 L3</th><th>방문 후 L3</th><th>방문 전 활성</th><th>방문 후 활성</th></tr></thead><tbody>' +
        ['참석', '미참석'].map(function (l) {
          return '<tr><th>' + l + '</th>' + '<td>미수집</td>'.repeat(8) + '</tr>';
        }).join('') + '</tbody></table></div></div>' + yearCompareBox();
    }

    var res = analysisResultFor(sem);
    if (!res.ok) {
      return head + controls + ledgerBox + '<div class="sem-panel"><h3>결과 <span class="sem-badge">계산 불가</span></h3><ul class="sem-warn">' +
        res.errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></div>';
    }
    var q = A.qualityReport(companies, ledger.rows, attendance, { asOf: st.asOf, windowDays: st.windowDays });
    var qItems = q && q.ok !== false && Array.isArray(q.items) ? q.items : [];
    var warnCount = qItems.filter(function (i) { return i.status === 'warn'; }).length;
    var verifyBadge = warnCount > 0 ? '<span class="sem-badge">검증 대기</span>' : '<span class="sem-badge">검증 완료</span>';

    var g1 = res.groups.attended, g2 = res.groups.notAttended;
    function cell(g, v, fmt) {
      if (g.status === '미수집') return '미수집';
      if (g.status !== 'complete') return '집계 중';
      return fmt(v);
    }
    function groupRow(label, g) {
      return '<tr><th>' + esc(label) + '</th><td>' + g.companyCount + '곳' + (g.smallSample ? ' <span class="sem-badge">표본 적음</span>' : '') + '</td>' +
        '<td>' + esc(STATUS_LABEL[g.status] || g.status) + '</td>' +
        '<td>' + esc(cell(g, g.pre.l2Rate, pctText)) + '</td><td>' + esc(cell(g, g.post.l2Rate, pctText)) + '</td>' +
        '<td>' + esc(cell(g, g.pre.l3Rate, pctText)) + '</td><td>' + esc(cell(g, g.post.l3Rate, pctText)) + '</td>' +
        '<td>' + esc(cell(g, g.pre.activeRate, pctText)) + '</td><td>' + esc(cell(g, g.post.activeRate, pctText)) + '</td></tr>';
    }
    var d = res.difference;
    var diffText = d.available
      ? '참석 − 미참석 차이: 방문 후 활성률 ' + pctDiff(d.post.activeRate) + ', 증가폭 ' + pctDiff(d.increase.activeRate) + '. 두 집단의 구성이 달라 참고용입니다.'
      : '비교 불가: ' + (d.reason || '집계 상태를 확인하세요.');
    var table = '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>집단</th><th>업체 수</th><th>상태</th><th>방문 전 L2</th><th>방문 후 L2</th><th>방문 전 L3</th><th>방문 후 L3</th><th>방문 전 활성</th><th>방문 후 활성</th></tr></thead><tbody>' +
      groupRow('참석', g1) + groupRow('미참석', g2) + '</tbody></table></div>';

    function catText(g) {
      return Object.keys(g.categories).map(function (k) { return k + ' ' + g.categories[k] + '곳'; }).join(' · ');
    }
    var namesOf = function (ids) { return ids.map(function (id) { return esc(nameOf[id] || id); }).join(', ') || '없음'; };
    var unverified = '<p class="sem-hint">참석 — 데이터 미확인(비활성으로 판정하지 않음, 분모 제외): ' + namesOf(g1.unverifiedCompanies) + '</p>' +
      '<p class="sem-hint">미참석 — 데이터 미확인(비활성으로 판정하지 않음, 분모 제외): ' + namesOf(g2.unverifiedCompanies) + '</p>';
    var unmatched = res.unmatched.length
      ? '<p class="sem-hint">원장과 연결되지 않아 미확인 처리한 업체: ' + res.unmatched.map(function (u) { return esc(nameOf[u.companyId] || u.companyId) + '(' + esc(u.reason) + ')'; }).join(', ') + '</p>' : '';
    var excl = res.excluded.length
      ? '<p class="sem-hint">제외된 업체: ' + res.excluded.map(function (x) { return esc(nameOf[x.companyId] || x.companyId) + '(' + esc(x.reason) + ')'; }).join(', ') + '</p>' : '';
    var reasonCounts = {};
    res.mapping.excluded.forEach(function (x) { reasonCounts[x.reason] = (reasonCounts[x.reason] || 0) + 1; });
    var reasonText = Object.keys(reasonCounts).map(function (k) { return k + ' ' + reasonCounts[k] + '행'; }).join(' · ') || '없음';

    var qRows = qItems.map(function (i) {
      return '<tr><td>' + esc(i.id) + '</td><td>' + esc(i.title) + '</td><td>' + esc(i.count) + '</td><td>' + esc(i.status) + '</td><td>' + esc(i.note || '') + '</td></tr>';
    }).join('');
    var qualityBox = '<h4>데이터 품질 점검 ' + verifyBadge + '</h4>' +
      (qRows ? '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>번호</th><th>항목</th><th>건수</th><th>상태</th><th>비고</th></tr></thead><tbody>' + qRows + '</tbody></table></div>' : '<p class="sem-hint">품질 점검 결과가 없습니다.</p>');

    // 개별 업체: 실제 방문일(확정 일정이 있으면 그 날짜, 없으면 세미나 시작일) 기준
    var linkedIds = g1.companies.concat(g2.companies).map(function (c) { return c.companyId; });
    var yst = yearAssignState(sem);
    var pick = linkedIds.indexOf(ui.analysisCompany) >= 0 ? ui.analysisCompany : (linkedIds[0] || '');
    var indiv = '<h4>개별 업체 (방문일 기준)</h4>';
    if (!linkedIds.length) {
      indiv += '<p class="sem-hint">원장과 연결된 업체가 없습니다.</p>';
    } else {
      indiv += '<div class="sem-sub"><label>업체<select data-act="analysis-company">' +
        linkedIds.map(function (id) { return '<option value="' + esc(id) + '"' + (id === pick ? ' selected' : '') + '>' + esc(nameOf[id] || id) + '</option>'; }).join('') +
        '</select></label></div>';
      var tgtRow = targets.filter(function (x) { return x['업체고유번호'] === pick; })[0];
      var conf = tgtRow ? yst.confirmed.filter(function (c) { return c.targetId === tgtRow['기록ID']; })[0] : null;
      var visitDate = conf ? conf.date : sem['시작일'];
      var one = A.analyzeCompanyAroundVisit(pick, visitDate, ledger.rows, st.windowDays, { asOf: st.asOf, linked: true });
      if (!one.ok) {
        indiv += '<ul class="sem-warn">' + one.errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>';
      } else {
        indiv += '<p class="sem-hint">방문일 ' + esc(visitDate) + (conf ? ' (확정 일정)' : ' (세미나 시작일, 확정 일정 없음)') + ' · 상태: ' + esc(one.status) + '</p>' +
          '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>구간</th><th>활동 건수</th><th>L2</th><th>L3</th><th>활성</th></tr></thead><tbody>' +
          '<tr><th>방문 전</th><td>' + one.pre.events + '</td><td>' + (one.pre.l2 ? '있음' : '없음') + '</td><td>' + (one.pre.l3 ? '있음' : '없음') + '</td><td>' + (one.pre.active ? '활성' : '비활성') + '</td></tr>' +
          '<tr><th>방문 후</th><td>' + one.post.events + '</td><td>' + (one.post.l2 ? '있음' : '없음') + '</td><td>' + (one.post.l3 ? '있음' : '없음') + '</td><td>' + (one.post.active ? '활성' : '비활성') + '</td></tr>' +
          '</tbody></table></div>';
      }
    }

    var catBox = '<p class="sem-hint">참석 분류: ' + esc(catText(g1)) + '</p><p class="sem-hint">미참석 분류: ' + esc(catText(g2)) + '</p>';
    return head + controls + ledgerBox +
      '<div class="sem-panel"><h3>집단 비교 ' + verifyBadge + '</h3>' + table +
      '<p class="sem-hint">' + esc(diffText) + '</p>' + catBox + unverified + unmatched + excl +
      '<p class="sem-hint">원장 행 제외 사유: ' + esc(reasonText) + '</p>' + qualityBox + '</div>' +
      '<div class="sem-panel">' + indiv + '</div>' + performanceBox(sem, res, targets);
  }

  // ---------- 성과 비교: 경영진·앱 전환, 스냅샷, 연도 비교 (세미나 전용 지표) ----------
  // 참석 업체 안에서 나눠 본다. 확인 안 함은 미전환으로 세지 않는다. 스냅샷에는 집계 수치만 남는다.
  function yearCompareBox() {
    var P = window.SeminarPerformance;
    var st = ui.analysis;
    var snaps = snapStore ? snapStore.snapshots : [];
    var rows = P.latestByYear(snaps, st.windowDays);
    var body = rows.length
      ? '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>연도</th><th>기준일</th><th>참석 · 방문 후 활성</th><th>미참석 · 방문 후 활성</th></tr></thead><tbody>' +
        rows.map(function (y) {
          return '<tr><th>' + esc(y.year) + '년</th><td>' + esc(y.asOf) + '</td><td>' + esc(pctText(y.attended.activeRate.post)) +
            '</td><td>' + esc(pctText(y.notAttended.activeRate.post)) + '</td></tr>';
        }).join('') + '</tbody></table></div>'
      : '<p class="sem-hint">저장된 스냅샷이 없습니다. 집계가 끝난 결과를 스냅샷으로 저장하면 연도별로 비교할 수 있습니다.</p>';
    return '<div class="sem-panel"><h3>연도별 성과 비교 <span class="sem-badge">세미나 전용 지표</span></h3>' + body +
      '<p class="sem-hint">같은 기간(' + st.windowDays + '일)의 가장 최근 기준일 스냅샷끼리만 비교합니다. 기간이 다르면 비교하지 않습니다. 세미나 방문 전후 비교이며 기존 공식 KPI가 아닙니다.</p></div>';
  }
  function performanceBox(sem, res, targets) {
    var P = window.SeminarPerformance, V = window.SeminarVisit;
    var st = ui.analysis;
    var execMap = {};
    targets.forEach(function (x) { execMap[x['업체고유번호']] = x['경영진참석']; });
    var appMap = {};
    visitRows(sem['세미나ID'], 'appSupport').forEach(function (r) { appMap[r.companyId] = V.appStatus(r); });
    var ex = P.splitByExecutive(res, function (id) { return execMap[id]; });
    var ap = P.splitByApp(res, function (id) { return appMap[id]; });
    function table(split, order, title) {
      var rowsHtml = order.map(function (label) {
        var b = split.buckets[label];
        return '<tr><th>' + esc(label) + '</th><td>' + b.companyCount + '곳' + (b.smallSample && b.companyCount ? ' <span class="sem-badge">표본 적음</span>' : '') + '</td>' +
          '<td>' + esc(b.status) + '</td><td>' + esc(pctText(b.activeRate.pre)) + '</td><td>' + esc(pctText(b.activeRate.post)) + '</td></tr>';
      }).join('');
      return '<h4>' + esc(title) + '</h4><div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>집단</th><th>업체 수</th><th>상태</th><th>방문 전 활성</th><th>방문 후 활성</th></tr></thead><tbody>' +
        rowsHtml + '</tbody></table></div>';
    }
    var execPart = ex.ok ? table(ex, [P.EXEC_LABEL.ATTENDED, P.EXEC_LABEL.ABSENT, P.EXEC_LABEL.UNKNOWN], '경영진 참석 여부별 (참석 업체 안에서)') : '<p class="sem-warn">경영진 비교를 계산하지 못했습니다.</p>';
    var appPart = ap.ok ? table(ap, [P.APP_LABEL.SWITCHED, P.APP_LABEL.NOT_SWITCHED, P.APP_LABEL.UNKNOWN], '파트너스 앱 전환 여부별 (참석 업체 안에서)') : '<p class="sem-warn">앱 전환 비교를 계산하지 못했습니다.</p>';
    var snapForm = '<form class="sem-sub" data-act="snapshot-form"><h4>활성화 스냅샷 저장 (집계 수치만)</h4>' +
      '<p class="sem-hint">현재 기준일(' + esc(st.asOf) + ')과 기간(' + st.windowDays + '일)의 집계 수치만 저장합니다. 업체 이름과 ID는 저장하지 않습니다. 같은 세미나·기준일·기간이면 덮어씁니다.</p>' +
      '<div class="sem-actions"><button type="submit" class="sem-primary">스냅샷으로 저장</button></div></form>';
    return '<div class="sem-panel"><h3>경영진·앱 전환별 비교 <span class="sem-badge">세미나 전용 지표</span></h3>' +
      execPart + appPart + '</div>' +
      '<div class="sem-panel"><h3>스냅샷 저장</h3>' + snapForm + '</div>' +
      yearCompareBox();
  }

  // ---------- 연도별 아카이브 (임시 보기) ----------
  // 저장하지 않고 매번 만든다. 보고서 텍스트에는 업체명·연락처를 넣지 않는다(seminar-archive.js).
  function archiveHtml(sem) {
    var A = window.SeminarArchive;
    if (ui.year === null || ui.year === undefined) {
      return '<div class="sem-panel"><p>아직 연도가 없습니다. 세미나를 만들면 여기에 그 해 아카이브가 나타납니다.</p></div>';
    }
    var year = Number(ui.year);
    var sids = seminarsOf(year).map(function (p) { return p['세미나ID']; });
    var yTargets = store.targets.filter(function (x) { return sids.indexOf(x['세미나ID']) >= 0; });
    var inYear = function (row) { return sids.indexOf(row.seminarId) >= 0; };
    var yst = assignStore && assignStore.years && assignStore.years[String(year)] ? assignStore.years[String(year)] : { confirmed: [], history: [] };
    var archive = A.buildYearArchive({
      year: year, today: kstToday(), seminars: store.plans, targets: yTargets,
      templates: mailStore ? mailStore.templates.filter(function (t) { return Number(t.year) === year; }) : [],
      mails: mailStore ? mailStore.mails.filter(function (m) { return Number(m.year) === year; }) : [],
      intake: intakeStore ? intakeStore.responses.filter(function (r) { return Number(r.year) === year; }) : [],
      assignments: (yst.confirmed || []).filter(inYear),
      assignmentChanges: yst.history || [],
      visits: getVisitRepo().list('visits', inYear).rows || [],
      appSupport: getVisitRepo().list('appSupport', inYear).rows || [],
      followUps: getVisitRepo().list('followUps', inYear).rows || [],
      snapshots: snapStore ? snapStore.snapshots : []
    });
    if (!archive.ok) return '<div class="sem-panel"><p class="sem-warn">아카이브를 만들지 못했습니다.</p></div>';
    var rowsHtml = archive.sections.map(function (s) {
      return '<tr><th>' + esc(s.title) + '</th><td>' + esc(s.state) + '</td><td>' + esc(s.count) + '</td><td class="sem-note">' + esc(s.detail) + '</td></tr>';
    }).join('');
    var warn = archive.warnings.length ? '<ul class="sem-warn">' + archive.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>' : '';
    var report = A.annualReportText(archive);
    return '<div class="sem-panel"><h3>' + esc(year) + '년 아카이브 <span class="sem-badge">임시 보기 · 저장되지 않음</span></h3>' +
      '<p class="sem-hint">' + esc(archive.notes[0]) + '</p>' +
      '<p class="sem-hint">세미나 ' + sids.length + '건: ' + esc(archive.seminarNames.join(', ') || '없음') + '</p>' + warn +
      '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>항목</th><th>상태</th><th>건수</th><th>내용</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' +
      '</div>' +
      '<div class="sem-panel"><h3>연간 성과보고서 (텍스트)</h3>' +
        '<p class="sem-hint">건수와 집계 수치만 담습니다. 업체명·연락처·참석자 이름은 넣지 않습니다.</p>' +
        '<textarea class="sem-report" readonly rows="14">' + esc(report) + '</textarea></div>';
  }

  // ---------- 일정·자동배정 (3단계) ----------
  // 결과는 제안이다. 확정은 관리자가 사유를 적고 승인할 때만 한다. 확정 일정은 연도 단위로 보관해
  // 같은 연도의 다른 세미나와 담당자 시간 겹침을 막는다. 고정조 설정과 실제 도로 이동시간은 아직 없다.
  var REASON_LABEL = {
    no_reply: '회신 없음', never_sent: '발송 안 됨', no_available_pair: '가능한 2인 조 없음', response_review: '중복 응답 확인 필요',
    no_slot_in_period: '기간 안에 빈 시간 없음', outside_window: '방문 시간 밖',
    no_coordinates_for_route: '좌표 없음(이동 미계산)', excluded_by_admin: '관리자 제외'
  };
  var TEAM_MODE_LABEL = {
    flexible: '유동조 (참여 인원 중 가능한 2명을 조로 묶습니다)',
    fixed: '고정조 (미리 정한 2인 조만 사용합니다)'
  };
  function emptyAssignStore() { return { version: 1, years: {}, settings: {} }; }
  function normalizeAssignStore(raw) {
    var out = emptyAssignStore();
    var setSrc = raw && raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    Object.keys(setSrc).forEach(function (sid) {
      var st = setSrc[sid] || {};
      out.settings[sid] = {
        teamMode: st.teamMode === 'fixed' ? 'fixed' : 'flexible',
        teams: Array.isArray(st.teams) ? st.teams.filter(function (tm) {
          return tm && Array.isArray(tm.staffIds) && tm.staffIds.length === 2;
        }) : []
      };
    });
    var src = raw && raw.years && typeof raw.years === 'object' ? raw.years : {};
    Object.keys(src).forEach(function (y) {
      var s = src[y] || {};
      out.years[y] = {
        confirmed: Array.isArray(s.confirmed) ? s.confirmed : [],
        cancelled: Array.isArray(s.cancelled) ? s.cancelled : [],
        history: Array.isArray(s.history) ? s.history : []
      };
    });
    return out;
  }
  // 조 편성 방식과 고정조 목록은 세미나마다 따로 둔다. 기본은 유동조다.
  function settingsOf(sem) {
    var s = assignStore.settings[sem['세미나ID']] || {};
    return { teamMode: s.teamMode === 'fixed' ? 'fixed' : 'flexible', teams: Array.isArray(s.teams) ? s.teams : [] };
  }
  function teamFormHtml(sem) {
    var st = settingsOf(sem);
    var staff = staffOfSeminar(sem).filter(function (x) { return x['참여여부'] === '참여'; });
    var opts = function (sel) {
      return '<option value="">선택 안 함</option>' + staff.map(function (x) {
        return '<option value="' + esc(x['담당자ID']) + '"' + (x['담당자ID'] === sel ? ' selected' : '') + '>' + esc(x['담당자명']) + '</option>';
      }).join('');
    };
    var rows = Math.min(12, Math.max(st.teams.length + 1, 2));
    var rowsHtml = '';
    for (var i = 0; i < rows; i++) {
      var tm = st.teams[i] || { staffIds: ['', ''] };
      rowsHtml += '<div class="sem-grid"><label>조 ' + (i + 1) + ' 담당자 A<select name="a' + i + '">' + opts(tm.staffIds[0]) + '</select></label>' +
        '<label>조 ' + (i + 1) + ' 담당자 B<select name="b' + i + '">' + opts(tm.staffIds[1]) + '</select></label></div>';
    }
    return '<form class="sem-sub" data-act="team-form"><h4>조 편성</h4>' +
      '<p class="sem-hint">2인 1조 원칙은 항상 지킵니다. 한 담당자는 한 조에만 들어갈 수 있습니다. 고정조는 여기 적은 조만 쓰고, 빠진 담당자는 자동배정에서 제외됩니다.</p>' +
      '<label class="sem-inline"><input type="radio" name="mode" value="flexible"' + (st.teamMode === 'flexible' ? ' checked' : '') + '> ' + esc(TEAM_MODE_LABEL.flexible) + '</label>' +
      '<label class="sem-inline"><input type="radio" name="mode" value="fixed"' + (st.teamMode === 'fixed' ? ' checked' : '') + '> ' + esc(TEAM_MODE_LABEL.fixed) + '</label>' +
      (staff.length < 2 ? '<p class="sem-hint">참여 인원이 2명 이상이어야 조를 만들 수 있습니다.</p>' : rowsHtml) +
      '<div class="sem-actions"><button type="submit" class="sem-primary">조 편성 저장</button></div></form>';
  }
  function yearAssignState(sem) {
    return assignStore.years[String(sem['연도'])] || window.SeminarAssign.emptyState();
  }
  function staffOfSeminar(sem) {
    return store.staff.filter(function (x) { return x['세미나ID'] === sem['세미나ID']; });
  }
  function exclusionList(v) {
    if (Array.isArray(v)) return v.map(String).filter(Boolean);
    return String(v || '').split(/[,\s]+/).filter(Boolean);
  }
  // 세미나 설정, 참여 인원, 진행 대상(발송·회신·희망일 포함)을 배정 엔진 입력으로 만든다.
  function assignInput(sem) {
    var sid = sem['세미나ID'];
    var staff = staffOfSeminar(sem).map(function (x) {
      return {
        staffId: x['담당자ID'], name: x['담당자명'], participation: x['참여여부'],
        availableFrom: x['참여가능시작일'] || null, availableTo: x['참여가능종료일'] || null,
        excludedDates: exclusionList(x['배정제외일'])
      };
    });
    var mails = mailStore.mails.filter(function (m) { return m.seminarId === sid; });
    var allResp = intakeStore.responses.filter(function (r) { return r.seminarId === sid; });
    // 배정에 쓰는 응답은 assignable 인 것만이다(희망일 1개 이상, 업체 연결, 중복·확인 필요 아님).
    var responses = allResp.filter(function (r) { return r.assignable === true; });
    var dupCo = {};
    allResp.forEach(function (r) { if (r.status === '중복 의심' && r.companyId) dupCo[r.companyId] = true; });
    var targets = mailTargets(sem).map(function (t) {
      var tid = t['기록ID'];
      var sentOk = mails.some(function (m) {
        return m.targetId === tid && m.kind === 'questionnaire' &&
          (m.status === '발송 성공' || (ui.assignTestSent && m.status === '테스트 발송'));
      });
      var resp = responses.filter(function (r) { return r.companyId === t['업체고유번호']; })
        .sort(function (a, b) { return (a.replySeq || 0) - (b.replySeq || 0); })[0];
      return {
        targetId: tid, name: t['업체명_스냅샷'], region: t['지역_스냅샷'] || '',
        // 회신이 있으면 연락이 닿은 것으로 본다(구글 폼 직접 응답 포함). 발송 기록이 없어도 배정 대상이다.
        sent: sentOk || !!resp || t['질문서상태'] === '회신 완료', replied: !!resp || t['질문서상태'] === '회신 완료',
        replyAt: resp ? resp.replyAt : null, prefs: resp ? (resp.preferredDates || []) : [],
        excluded: t['대상여부'] !== '진행 대상',
        reviewRequired: !!dupCo[t['업체고유번호']]
      };
    });
    return {
      seminar: {
        year: Number(sem['연도']), startDate: sem['시작일'], endDate: sem['종료일'],
        durationMin: Number(sem['세미나소요분']) || 120, dailyMaxPerStaff: Number(sem['개인별하루최대']) || 2,
        windowStart: sem['기본방문시작'] || '09:00', windowEnd: sem['기본방문종료'] || '18:00',
        bufferMin: 30, teamMode: settingsOf(sem).teamMode
      },
      staff: staff, targets: targets, confirmed: yearAssignState(sem).confirmed,
      teams: settingsOf(sem).teams
    };
  }
  function travelText(tv) {
    if (!tv || tv.minutes === null || tv.minutes === undefined) return '좌표 없음 (이동 미계산)';
    return '예상 ' + tv.minutes + '분 (직선거리 기반, 실제 도로 시간 아님)';
  }
  function assignHtml(sem) {
    var inp = assignInput(sem);
    var names = {}, tnames = {};
    staffOfSeminar(sem).forEach(function (x) { names[x['담당자ID']] = x['담당자명']; });
    mailTargets(sem).forEach(function (x) { tnames[x['기록ID']] = x['업체명_스냅샷']; });
    var sv = inp.seminar;
    var head = '<div class="sem-panel"><h3>일정·자동배정 <span class="sem-badge">제안</span></h3>' +
      '<p class="sem-hint">조 방식: ' + esc(TEAM_MODE_LABEL[sv.teamMode] || sv.teamMode) + '. 담당자 하루 최대 ' + esc(sv.dailyMaxPerStaff) + '건, 방문 ' + esc(sv.windowStart) + '~' + esc(sv.windowEnd) +
      ', 소요 ' + esc(sv.durationMin) + '분. 결과는 제안이며, 관리자가 사유를 적고 승인해야 확정됩니다. 이동시간은 직선거리 기반 예상값입니다.</p>' +
      '<label class="sem-inline"><input type="checkbox" data-act="assign-test-sent"' + (ui.assignTestSent ? ' checked' : '') + '> 테스트 발송도 발송된 것으로 봄 (테스트 전용)</label>' +
      '<div class="sem-actions"><button type="button" class="sem-primary" data-act="assign-run">제안 만들기</button></div></div>';

    var run = ui.assignRun;
    var runHtml = '';
    if (run) {
      var pr = run.proposals.map(function (p, i) {
        return '<tr><td>' + esc(p.date) + '</td><td>' + esc(p.start) + '–' + esc(p.end) + '</td><td>' + esc(tnames[p.targetId] || p.targetId) +
          '</td><td>' + esc(p.staffIds.map(function (id) { return names[id] || id; }).join(' · ')) +
          '</td><td>' + esc(travelText(p.travelFromPrevMin)) + (p.altDate ? ' <span class="sem-badge">대체 날짜</span>' : '') +
          '</td><td>' + esc(p.status) + '</td><td><button type="button" data-act="assign-approve" data-idx="' + i + '">승인·확정</button></td></tr>';
      }).join('');
      var ur = run.unassigned.map(function (u) {
        var codes = u.reasonCodes || (u.reasonCode ? [u.reasonCode] : []);
        return '<tr><td>' + esc(tnames[u.targetId] || u.targetId) + '</td><td>' + esc(codes.map(function (c) { return REASON_LABEL[c] || c; }).join(', ')) + '</td></tr>';
      }).join('');
      var wr = run.warnings.map(function (w) { return '<li>' + esc(w.message || w.code || w) + '</li>'; }).join('');
      runHtml = '<div class="sem-panel"><h3>제안 결과 (' + run.proposals.length + '건 제안, ' + run.unassigned.length + '건 미배정)</h3>' +
        (run.proposals.length ? '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>날짜</th><th>시간</th><th>업체</th><th>담당 2인</th><th>이동(예상)</th><th>상태</th><th>작업</th></tr></thead><tbody>' + pr + '</tbody></table></div>' : '<p class="sem-hint">배정 가능한 제안이 없습니다.</p>') +
        (run.unassigned.length ? '<h4>미배정</h4><div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>업체</th><th>사유</th></tr></thead><tbody>' + ur + '</tbody></table></div>' : '') +
        (wr ? '<h4>확인할 점</h4><ul class="sem-warn">' + wr + '</ul>' : '') + '</div>';
    }

    var yst = yearAssignState(sem);
    var confirmed = yst.confirmed.filter(function (c) { return c.seminarId === sem['세미나ID']; });
    var cr = confirmed.map(function (c) {
      return '<tr><td>' + esc(c.date) + '</td><td>' + esc(c.start) + '–' + esc(c.end) + '</td><td>' + esc(tnames[c.targetId] || c.targetId) +
        '</td><td>' + esc((c.staffIds || []).map(function (id) { return names[id] || id; }).join(' · ')) +
        '</td><td><button type="button" data-act="assign-cancel" data-id="' + esc(c.targetId) + '">취소(사유)</button></td></tr>';
    }).join('');
    var hist = yst.history.filter(function (h) { return tnames[h.targetId] !== undefined; }).slice(-30).reverse().map(function (h) {
      return '<tr><td>' + esc(h.action) + '</td><td>' + esc(tnames[h.targetId] || h.targetId) + '</td><td>' + esc(h.before || '') + ' → ' + esc(h.after || '') +
        '</td><td>' + esc(h.reason || '') + '</td><td>' + esc(h.at || '') + '</td></tr>';
    }).join('');
    var confPanel = '<div class="sem-panel"><h3>확정 일정</h3>' +
      (confirmed.length ? '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>날짜</th><th>시간</th><th>업체</th><th>담당 2인</th><th>작업</th></tr></thead><tbody>' + cr + '</tbody></table></div>' : '<p class="sem-hint">확정된 일정이 없습니다.</p>') +
      (hist ? '<h4>변경·취소 이력 (최근 30건)</h4><div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>작업</th><th>업체</th><th>변경</th><th>사유</th><th>시각</th></tr></thead><tbody>' + hist + '</tbody></table></div>' : '') + '</div>';
    return teamFormHtml(sem) + head + runHtml + confPanel;
  }

  function overviewHtml(sem, part) {
    var sum = Core.summarize(store, sem['세미나ID']);
    var cards = '<div class="sem-cards">' +
      card(sum.targets.total, '대상 업체') + card(sum.targets.진행대상, '진행 대상') +
      card(sum.targets.대기, '대기(확인 필요)') + card(sum.targets.제외, '제외') +
      card(sum.staff.참여, '참여 인원') + card(sum.pairs, '2인 1조 수(참고)') + '</div>';
    var warn = sum.warnings.length
      ? sum.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('')
      : '<li>확인할 경고가 없습니다.</li>';
    var planForm = '' +
      '<form class="sem-panel" data-act="plan-edit">' +
        '<h3>세미나 정보</h3>' +
        '<div class="sem-grid">' +
          '<label>세미나 명칭<input name="name" maxlength="100" value="' + esc(sem['세미나명']) + '" required></label>' +
          '<label>운영 상태<select data-act="status">' + opt(Core.SEMINAR_STATUS, sem['운영상태']) + '</select></label>' +
          '<label>시작일<input name="startDate" type="date" value="' + esc(sem['시작일']) + '" required></label>' +
          '<label>종료일<input name="endDate" type="date" value="' + esc(sem['종료일']) + '" required></label>' +
          '<label>기본 방문 시작<input name="dayStart" type="time" value="' + esc(sem['기본방문시작']) + '"></label>' +
          '<label>기본 방문 종료<input name="dayEnd" type="time" value="' + esc(sem['기본방문종료']) + '"></label>' +
          '<label>세미나 소요 분<input name="slotMinutes" type="number" min="30" max="480" value="' + esc(sem['세미나소요분']) + '"></label>' +
          '<label>개인별 하루 최대<input name="dailyMax" type="number" min="1" max="5" value="' + esc(sem['개인별하루최대']) + '"></label>' +
          '<label class="sem-wide">운영 정책 메모<textarea name="policy" rows="2">' + esc(sem['운영정책메모']) + '</textarea></label>' +
        '</div>' +
        '<div class="sem-actions"><button type="submit" class="sem-primary">정보 저장</button></div>' +
      '</form>';
    var warnBox = '<div class="sem-panel"><h3>확인할 점</h3><ul class="sem-warn">' + warn + '</ul></div>';
    var createPart = ui.creating
      ? createFormHtml()
      : '<div class="sem-actions"><button type="button" data-act="toggle-create">새 세미나 만들기 · 기획 복제</button></div>';
    // part 'plan'이면 세미나 기획(정보 수정·새로 만들기)만, 기본은 통합 대시보드(카드·업무 흐름·확인할 점)를 보여준다.
    return part === 'plan' ? planForm + createPart : cards + flowHtml(sem) + warnBox;
  }
  function card(n, label) { return '<div class="sem-card"><b>' + esc(n) + '</b><span>' + esc(label) + '</span></div>'; }
  // 업무 흐름: 메뉴 순서대로 각 단계의 현재 상태와 이동 버튼. 연결되지 않은 단계는 그렇게 적는다.
  function flowHtml(sem) {
    var sid = sem['세미나ID'];
    var sum = Core.summarize(store, sid);
    var mailN = mailStore ? mailStore.mails.filter(function (m) { return m.seminarId === sid; }).length : 0;
    var intakeN = intakeStore ? intakeStore.responses.filter(function (r) { return r.seminarId === sid; }).length : 0;
    var visitN = visitRows(sid, 'visits').length, fuN = visitRows(sid, 'followUps').length;
    var steps = [
      ['세미나 기획', sem['세미나명'] + ' · 운영 상태 ' + sem['운영상태'], 'plan'],
      ['대상 업체', '진행 대상 ' + sum.targets.진행대상 + '곳 · 대기 ' + sum.targets.대기 + '곳 · 제외 ' + sum.targets.제외 + '곳', 'targets'],
      ['메일·질문서', '발송 기록 ' + mailN + '건 · 질문서 응답 ' + intakeN + '건', 'mail'],
      ['담당자 관리', '참여 ' + sum.staff.참여 + '명 · 2인 1조 ' + sum.pairs + '조', 'staff'],
      ['일정·자동배정', '제안 → 승인·확정 → 변경·취소 (이력 보존)', 'assign'],
      ['방문·후속 관리', '방문 기록 ' + visitN + '건 · 후속 조치 ' + fuN + '건', 'visit'],
      ['성과 분석', ui.ledger && ui.ledger.rows ? '원장 읽음(메모리) · 원장 행 ' + ui.ledger.rows.length + '건' : '원장 미수집 — 원장을 읽기 전에는 수치를 쓰지 않습니다', 'analysis'],
      ['연도별 아카이브', '임시 보기 (저장되지 않음, 통합 시트 연결 후 영구 보관)', 'archive']
    ];
    return '<div class="sem-panel"><h3>업무 흐름</h3><div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>단계</th><th>현재 상태</th><th></th></tr></thead><tbody>' +
      steps.map(function (s) {
        return '<tr><th>' + esc(s[0]) + '</th><td>' + esc(s[1]) + '</td><td><button type="button" data-act="nav" data-tab="' + s[2] + '">이동</button></td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  // ---------- 작년 설문 가져오기 (취합용, 대상 업체 탭) ----------
  // 미리보기 결과는 이 화면 메모리에만 둔다(연락처·이름을 저장하지 않으려고). 저장하면 지운다.
  var surveyDraft = null;
  function surveyPartners() {
    try { return agreementList().map(toCore); } catch (e) { return []; }
  }
  function surveySeminar() {
    var Y = window.SeminarSurvey;
    return store.plans.filter(function (p) { return Number(p['연도']) === Y.YEAR && p['세미나명'] === Y.SEMINAR_NAME; })[0] || null;
  }
  function surveyPanelHtml() {
    var h = '<div class="sem-panel"><h3>작년 설문 가져오기 (취합용)</h3>' +
      '<p class="sem-hint">구글 시트에서 머리글부터 끝까지 선택해 복사(Ctrl+A, Ctrl+C)한 뒤 아래 칸에 붙여넣으세요. ' +
      '연락처·담당자 이름·메모는 저장하지 않습니다. 세미나는 협약사만 대상이므로, 업체는 협약사 목록에서 직접 골라 주세요.</p>' +
      '<form class="sem-sub" data-act="survey-preview"><textarea name="text" rows="4" placeholder="여기에 붙여넣기"></textarea>' +
      '<div class="sem-actions"><button type="submit" class="sem-primary">미리보기</button></div></form>';
    if (surveyDraft) h += surveyDraftHtml(surveyDraft);
    return h + '</div>';
  }
  function surveyDraftHtml(d) {
    if (!d.ok) return '<p class="sem-warn">' + esc(d.message) + '</p>';
    var partners = surveyPartners();
    var opts = '<option value="">선택 안 함</option>' + partners.map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.name) + (p.region ? ' (' + esc(p.region) + ')' : '') + '</option>';
    }).join('');
    var range = window.SeminarSurvey.seminarRange(d.rows);
    var body = d.rows.map(function (r, i) {
      var notes = r.flags.slice();
      if (r.schedule === '미배정') notes.push('확정 아님');
      return '<tr><td>' + esc(r.line) + '</td><td>' + esc(r.company) + '</td><td>' + esc(r.schedule) + '</td>' +
        '<td>' + esc(r.date) + '</td><td>' + esc(r.time) + '</td><td>' + esc(r.invite) + '</td>' +
        '<td class="sem-note">' + esc(notes.join(' · ')) + '</td>' +
        '<td><select name="pick-' + i + '">' + opts + '</select></td></tr>';
    }).join('');
    return '<div class="sem-sub"><h4>미리보기: ' + d.rows.length + '줄 (확정 기간 ' + esc(range.start) + ' ~ ' + esc(range.end) + ')</h4>' +
      '<p class="sem-hint">각 줄의 협약사를 골라 주세요. 고르지 않은 줄은 저장되지 않습니다. 같은 협약사를 두 줄에 고르면 저장되지 않습니다.</p>' +
      '<form data-act="survey-save"><div class="sem-table-wrap"><table class="sem-table"><thead><tr>' +
      '<th>줄</th><th>설문 업체명</th><th>상태</th><th>날짜</th><th>시간</th><th>초청</th><th>확인</th><th>협약사 선택</th>' +
      '</tr></thead><tbody>' + body + '</tbody></table></div>' +
      '<div class="sem-actions"><button type="submit" class="sem-primary">고른 업체 저장</button></div></form></div>';
  }
  // ---------- 구글폼 회신 가져오기 (붙여넣기, 대상 업체 탭) ----------
  // 회신은 이 화면 메모리에만 둔다. 저장하는 것은 업체 연결·희망일·참석 의사뿐이다(seminar-replies.js).
  var repliesDraft = null;
  function repliesPanelHtml() {
    var h = '<div class="sem-panel"><h3>구글폼 회신 가져오기</h3>' +
      '<p class="sem-hint">구글 폼 응답 시트에서 머리글부터 끝까지 선택해 복사(Ctrl+A, Ctrl+C)한 뒤 아래 칸에 붙여넣으세요. ' +
      '주소·연락처·담당자 이름은 읽지 않습니다. 희망일은 확정이 아니며 일정은 바뀌지 않습니다. 같은 업체가 여러 줄이면 아래쪽 줄만 저장합니다.</p>' +
      '<form class="sem-sub" data-act="replies-preview"><textarea name="text" rows="4" placeholder="여기에 붙여넣기"></textarea>' +
      '<div class="sem-actions"><button type="submit" class="sem-primary">미리보기</button></div></form>';
    if (repliesDraft) h += repliesDraftHtml(repliesDraft);
    return h + '</div>';
  }
  var REPLY_LABEL = { MATCHED: '연결됨', AMBIGUOUS: '후보 여럿 · 직접 고르기', NOT_FOUND: '찾지 못함 · 직접 고르기' };
  function repliesDraftHtml(d) {
    if (!d.ok) return '<p class="sem-warn">' + esc(d.message) + '</p>';
    var partners = surveyPartners();
    var body = d.rows.map(function (r, i) {
      var opts = '<option value="">선택 안 함</option>' + partners.map(function (p) {
        return '<option value="' + esc(p.id) + '"' + (p.id === r.companyId ? ' selected' : '') + '>' + esc(p.name) + '</option>';
      }).join('');
      var how = r.status === 'MATCHED' ? REPLY_LABEL.MATCHED + ' (' + esc(r.how) + ')' : esc(REPLY_LABEL[r.status] || r.status);
      return '<tr><td>' + esc(r.line) + '</td><td>' + esc(r.company || '(이름 없음)') + '</td><td>' + how + '</td>' +
        '<td>' + esc(r.prefs.join(' · ')) + '</td><td>' + esc(r.attend) + '</td>' +
        '<td><select name="pick-' + i + '">' + opts + '</select></td></tr>';
    }).join('');
    return '<div class="sem-sub"><h4>미리보기: ' + d.rows.length + '줄</h4>' +
      '<p class="sem-hint">연결이 맞는지 확인하고, 연결되지 않은 줄은 협약사를 골라 주세요. 고르지 않은 줄은 저장되지 않습니다.</p>' +
      '<form data-act="replies-save"><div class="sem-table-wrap"><table class="sem-table"><thead><tr>' +
      '<th>줄</th><th>회신 업체명</th><th>연결</th><th>희망일 1·2·3순위</th><th>참석 의사</th><th>협약사 선택</th>' +
      '</tr></thead><tbody>' + body + '</tbody></table></div>' +
      '<div class="sem-actions"><button type="submit" class="sem-primary">고른 회신 저장</button></div></form></div>';
  }
  // 회신율은 세미나 전용 지표다(기존 KPI와 다르다). 대상 탭 머리에 보여 준다.
  function repliesRateHtml(sem) {
    var r = window.SeminarReplies.replyRate(store, sem['세미나ID']);
    if (!r.total) return '';
    return '<span class="sem-hint">회신율 ' + (r.rate === null ? '-' : r.rate + '%') + ' (회신 ' + r.responded + '곳 / 진행 대상 ' + r.total + '곳 · 세미나 전용 지표)</span>';
  }
  function targetsHtml(sem) {
    var sid = sem['세미나ID'];
    var rows = store.targets.filter(function (t) { return t['세미나ID'] === sid; });
    var shown = rows.filter(function (t) { return ui.filter === 'all' || t['대상여부'] === ui.filter; });
    var head = (window.SeminarSurvey ? surveyPanelHtml() : '') + (window.SeminarReplies ? repliesPanelHtml() : '') + '<div class="sem-toolbar">' +
      '<button type="button" class="sem-primary" data-act="sync-targets">전체 협약사 불러오기</button>' +
      '<label class="sem-inline">보기 <select data-act="filter">' + FILTERS.map(function (f) {
        return '<option value="' + esc(f) + '"' + (ui.filter === f ? ' selected' : '') + '>' + (f === 'all' ? '전체' : esc(f)) + '</option>';
      }).join('') + '</select></label>' +
      '<span class="sem-hint">전체 ' + rows.length + '곳 · 표시 ' + shown.length + '곳</span>' + (window.SeminarReplies ? repliesRateHtml(sem) : '') + '</div>';
    if (!rows.length) {
      return head + '<p class="sem-hint">아직 대상 업체가 없습니다. [전체 협약사 불러오기]를 누르면 MOU 체결(협약 확정)된 업체가 들어옵니다. 삭제·협약 종료·협약 무효 업체는 들어오지 않습니다.</p>';
    }
    var body = shown.map(function (t) {
      var id = esc(t['업체고유번호']);
      return '<tr>' +
        '<td>' + esc(t['업체명_스냅샷']) + '</td>' +
        '<td>' + esc(t['B2B코드']) + '</td>' +
        '<td>' + esc(t['지역_스냅샷']) + '</td>' +
        '<td><select data-act="target-decision" data-id="' + id + '">' + opt(Core.DECISIONS, t['대상여부']) + '</select></td>' +
        '<td><select data-act="target-field" data-field="질문서상태" data-id="' + id + '">' + opt(Core.QUESTION_STATUS, t['질문서상태']) + '</select></td>' +
        '<td><select data-act="target-field" data-field="일정상태" data-id="' + id + '">' + opt(Core.SCHEDULE_STATUS, t['일정상태']) + '</select></td>' +
        '<td><select data-act="target-field" data-field="참석상태" data-id="' + id + '">' + opt(Core.ATTEND_STATUS, t['참석상태']) + '</select></td>' +
        '<td><select data-act="target-field" data-field="경영진참석" data-id="' + id + '">' + opt(Core.EXEC_STATUS, t['경영진참석']) + '</select></td>' +
        '<td class="sem-note">' + esc(t['제외사유']) + '</td>' +
      '</tr>';
    }).join('');
    return head + '<div class="sem-table-wrap"><table class="sem-table"><thead><tr>' +
      '<th>업체명</th><th>B2B 코드</th><th>지역</th><th>대상 여부</th><th>질문서</th><th>일정</th><th>참석</th><th>경영진 참석</th><th>사유</th>' +
      '</tr></thead><tbody>' + (body || '<tr><td colspan="9" class="sem-hint">이 보기에 해당하는 업체가 없습니다.</td></tr>') + '</tbody></table></div>';
  }

  function staffHtml(sem) {
    var sid = sem['세미나ID'];
    var rows = store.staff.filter(function (s) { return s['세미나ID'] === sid; });
    var dir = Core.staffDirectory(store);
    var pick = '<option value="">새 담당자 (ID 자동 부여)</option>' + dir.map(function (d) {
      return '<option value="' + esc(d.staffId) + '" data-name="' + esc(d.name) + '">' + esc(d.name + ' · ID ' + d.staffId + (d.lastYear ? ' · 최근 ' + d.lastYear + '년' : '')) + '</option>';
    }).join('');
    var add = '<form class="sem-panel" data-act="staff-add"><h3>참여 인원 추가</h3>' +
      '<div class="sem-row"><label class="sem-inline">기존 담당자에서 고르기 <select data-act="pick-staff">' + pick + '</select></label></div>' +
      '<div class="sem-row"><input name="name" placeholder="담당자 이름" maxlength="30" required>' +
      '<input name="staffId" placeholder="담당자 ID (비우면 새로 부여)" maxlength="30">' +
      '<button type="submit" class="sem-primary">추가</button></div>' +
      '<p class="sem-hint">담당자는 ID로 구분합니다. 이름이 같아도 ID가 다르면 다른 사람으로 기록합니다. 같은 사람을 다음 해에 쓰려면 기존 담당자에서 고르세요. 이 선택은 기록용이며 로그인이나 권한 확인이 아닙니다.</p></form>';
    var body = rows.map(function (s) {
      var rid = esc(s['기록ID']);
      return '<tr>' +
        '<td>' + esc(s['담당자명']) + '</td>' +
        '<td>' + esc(s['담당자ID']) + ' <button type="button" data-act="staff-rename" data-sid="' + esc(s['담당자ID']) + '">이름 변경</button></td>' +
        '<td><select data-act="staff-part" data-id="' + rid + '">' + opt(Core.STAFF_STATUS, s['참여여부']) + '</select></td>' +
        '<td><input type="date" name="from" value="' + esc(s['참여가능시작일']) + '"></td>' +
        '<td><input type="date" name="to" value="' + esc(s['참여가능종료일']) + '"></td>' +
        '<td><button type="button" data-act="avail-save" data-id="' + rid + '">기간 저장</button></td>' +
        '<td><input name="excl" value="' + esc(s['배정제외일']) + '" placeholder="2027-03-05, 2027-03-09"></td>' +
        '<td><button type="button" data-act="excl-save" data-id="' + rid + '">제외일 저장</button></td>' +
      '</tr>';
    }).join('');
    var table = rows.length
      ? '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>이름</th><th>ID</th><th>참여 여부</th><th>참여 가능 시작</th><th>참여 가능 종료</th><th></th><th>배정 제외일(쉼표 구분)</th><th></th></tr></thead><tbody>' + body + '</tbody></table></div>'
      : '<p class="sem-hint">아직 참여 인원이 없습니다. 위에서 추가하세요. 2인 1조 구성 전에 참여 인원을 먼저 등록하세요.</p>';
    return add + table;
  }

  function historyHtml(sem) {
    var sid = sem['세미나ID'];
    var rows = store.history.filter(function (h) { return h['세미나ID'] === sid; })
      .sort(function (a, b) { return String(b['변경시각']).localeCompare(String(a['변경시각'])); });
    if (!rows.length) return '<p class="sem-hint">아직 변경 이력이 없습니다.</p>';
    var clip = function (v) { var s = String(v || ''); return s.length > 120 ? s.slice(0, 120) + '…' : s; };
    return '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>시각</th><th>대상</th><th>작업</th><th>변경 전</th><th>변경 후</th><th>사유</th><th>변경자</th></tr></thead><tbody>' +
      rows.slice(0, 300).map(function (h) {
        return '<tr><td>' + esc(String(h['변경시각']).replace('T', ' ').slice(0, 16)) + '</td><td>' + esc(h['대상구분']) + '</td><td>' + esc(h['작업']) +
          '</td><td class="sem-note">' + esc(clip(h['변경전'])) + '</td><td class="sem-note">' + esc(clip(h['변경후'])) + '</td><td>' + esc(h['사유']) + '</td><td>' + esc(h['변경자']) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      (rows.length > 300 ? '<p class="sem-hint">최근 300건만 보입니다.</p>' : '');
  }

  // ---------- 시트 맞추기 (수동) ----------
  // SHEET_SYNC_ON 이 false 인 동안에는 시트로 아무것도 보내지 않는다. 켜는 것은 운영 연결 승인 뒤에 한다.
  var SHEET_SYNC_ON = true;
  var sheetBusy = false;
  function sheetEndpoint() { var c = window.SHIN2_CRM_SHEET_CONFIG; return c && c.endpoint ? String(c.endpoint) : ''; }
  function sheetSyncState() {
    if (!SHEET_SYNC_ON || !sheetEndpoint() || !window.SeminarSheetSync) {
      return { label: '연결 대기', note: '고객관리카드 통합 시트 주소를 받은 뒤 세미나 전용 탭으로 연결합니다. 지금은 어떤 시트도 읽거나 쓰지 않습니다.' };
    }
    return { label: '수동 맞추기', note: '버튼을 누를 때만 세미나 4개 탭(기획·대상업체·참여인원·변경이력)과 맞춥니다. 방문·후속조치·메일 기록은 보내지 않습니다. 다른 사람이 먼저 고친 기록은 저장되지 않고 충돌로 알려 드립니다.' };
  }
  function sheetPanelHtml() {
    if (!SHEET_SYNC_ON) return '<p class="sem-hint">시트 맞추기는 아직 꺼져 있습니다. 운영 연결을 승인받은 뒤에 켭니다.</p>';
    return '<div class="sem-actions"><button type="button" class="sem-primary" data-act="sheet-sync"' + (sheetBusy ? ' disabled' : '') + '>시트와 맞추기</button></div>' +
      '<p class="sem-hint">' + esc(sheetSyncState().note) + '</p>';
  }
  function sheetResultText(res) {
    var r = res.report || {};
    if (res.ok) return '시트와 맞췄습니다. 보낸 행 ' + (r.pushed || 0) + '건, 가져온 행 ' + ((r.pulled && (r.pulled.added + r.pulled.updated)) || 0) + '건.';
    if (res.code === 'CONFLICT') return '다른 사람이 먼저 저장한 기록 ' + (r.conflicts || []).length + '건은 저장하지 않았습니다. 화면을 새로 열어 최신 내용을 확인한 뒤 다시 고쳐 주세요.';
    if (res.code === 'NOT_CONNECTED') return '시트 주소가 없어 보내지 않았습니다.';
    return '시트와 맞추지 못했습니다(' + (res.code || 'ERROR') + '). ' + (res.message || '잠시 뒤 다시 시도하세요.');
  }
  function runSheetSync() {
    if (!SHEET_SYNC_ON || sheetBusy) return;
    var auth = window.SHIN2_CONTRACT_AUTH;
    if (!window.SeminarSheetSync || !sheetEndpoint()) { setMsg('시트 주소가 없어 맞추지 못했습니다.', 'err'); return render(); }
    if (!auth || typeof auth.sharedToken !== 'function') { setMsg('카드 로그인 후에 다시 눌러 주세요.', 'err'); return render(); }
    var runner = window.SeminarSheetSync.createRunner({
      storage: localStorage,
      endpoint: sheetEndpoint(),
      getToken: function () { return auth.sharedToken(); }
    });
    // 저장용과 같은 가림 처리를 거친 자료를 보낸다. 업체명은 명단에서 다시 채운다.
    var view = Privacy.hydrateCore(Privacy.persistCore(store), companiesForHydrate());
    sheetBusy = true;
    setMsg('시트와 맞추는 중입니다.', 'ok');
    render();
    runner.run(view).then(function (res) {
      sheetBusy = false;
      if (res.store) { store = res.store; saveStore(); }
      setMsg(sheetResultText(res), res.ok ? 'ok' : 'err');
      render();
    }, function () {
      sheetBusy = false;
      setMsg('시트와 맞추지 못했습니다. 잠시 뒤 다시 시도하세요.', 'err');
      render();
    });
  }

  // 운영 설정: 저장 방식과 연결 상태를 그대로 보여 준다. 연결되지 않은 것은 연결 대기로 표시한다.
  function dataHtml(sem) {
    var rows = [
      ['이 브라우저 임시 저장', '사용 중 (테스트·검증용)', '협약사 이름은 저장하지 않고 명단에서 다시 채웁니다. 수신 주소·사업자번호·연락처는 가려서 저장합니다. 메모·질문서 원문에 적은 연락처도 가립니다.'],
      ['통합 구글시트 저장', sheetSyncState().label, sheetSyncState().note],
      ['외부 메일 발송 (EmailJS)', '실행 안 함', '별도 승인 전까지 외부로 보내지 않습니다. 테스트 발송은 기록만 남깁니다.'],
      ['잔디 알림', '연결 대기', '후속 조치 알림에 기존 기능을 재사용할 예정입니다. 외부 연동이라 아직 보내지 않습니다.'],
      ['카카오 지도 (동선)', '연결 대기', '기존 지도 설정을 재사용할 수 있으나, 업체 좌표 원천이 정해지지 않아 동선 화면은 아직 없습니다.'],
      ['구글 Apps Script 수신 코드', '변경 없음', '운영 수신 코드와 테스트 수신 코드는 이 화면에서 배포하지 않습니다.']
    ];
    var table = '<div class="sem-table-wrap"><table class="sem-table"><thead><tr><th>항목</th><th>상태</th><th>설명</th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr><th>' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td><td class="sem-note">' + esc(r[2]) + '</td></tr>'; }).join('') +
      '</tbody></table></div>';
    var count = {
      mails: mailStore ? mailStore.mails.length : 0,
      intake: intakeStore ? intakeStore.responses.length : 0,
      snaps: snapStore ? snapStore.snapshots.length : 0
    };
    return '' +
      '<div class="sem-panel"><h3>저장 방식과 연결 상태</h3>' + table + sheetPanelHtml() +
        '<p class="sem-hint">이 브라우저에 있는 기록: 발송 ' + count.mails + '건 · 질문서 응답 ' + count.intake + '건 · 성과 스냅샷 ' + count.snaps + '건. 원장(CSV)은 저장하지 않고 화면을 떠나면 사라집니다.</p>' +
      '</div>' +
      '<div class="sem-panel"><h3>연도 보관</h3><p>지난 연도 세미나는 삭제하지 않습니다. 위의 연도 선택에서 언제든 다시 열 수 있습니다. 연도별 기록 요약은 "연도별 아카이브" 메뉴에서 봅니다.</p></div>' +
      (sem ? historyHtml(sem) : '');
  }

  // ---------- 방문·후속 관리 ----------
  // 임시 저장: 이 화면 메모리에만 둔다. 참석자 이름은 개인정보이므로 브라우저 저장소에 넣지 않는다.
  var visitRepo = null;
  function getVisitRepo() {
    if (visitRepo) return visitRepo;
    var V = window.SeminarVisit, S = window.SeminarStorage;
    visitRepo = S.createRepository({
      adapter: S.createMemoryAdapter(),
      validators: { visits: V.validateVisit, appSupport: V.validateAppSupport, followUps: V.validateFollowUp }
    });
    return visitRepo;
  }
  function visitRows(sid, c) {
    var r = getVisitRepo().list(c, function (row) { return row.seminarId === sid; });
    return r.ok ? r.rows : [];
  }
  function targetNameOf(sid, companyId) {
    var t = store.targets.filter(function (x) { return x['세미나ID'] === sid && String(x['업체고유번호']) === String(companyId); })[0];
    return t ? t['업체명_스냅샷'] : String(companyId);
  }
  function triSel(v) { return v === 'yes' ? true : v === 'no' ? false : null; }
  function triLabel(v) { return v === true ? '예' : v === false ? '아니오' : '확인 안 함'; }
  function triOpt(cur) {
    var c = cur === true ? 'yes' : cur === false ? 'no' : '';
    return '<option value=""' + (c === '' ? ' selected' : '') + '>확인 안 함</option>' +
      '<option value="yes"' + (c === 'yes' ? ' selected' : '') + '>예</option>' +
      '<option value="no"' + (c === 'no' ? ' selected' : '') + '>아니오</option>';
  }
  function visitTargetOpt(sem) {
    var list = store.targets.filter(function (x) { return x['세미나ID'] === sem['세미나ID'] && x['대상여부'] === '진행 대상'; });
    if (!list.length) return '<option value="">진행 대상 업체 없음</option>';
    return list.map(function (x) {
      return '<option value="' + esc(x['업체고유번호']) + '">' + esc(x['업체명_스냅샷']) + '</option>';
    }).join('');
  }
  function visitSaveMsg(r, okText) {
    if (r.ok) return okText;
    if (r.pending) return '임시 저장소에 저장하지 못해 보류 중입니다 (' + r.code + ').';
    return '저장하지 못했습니다: ' + (r.detail || r.code);
  }
  function plainTable(headers, rowsHtml, colspan) {
    return '<div class="sem-table-wrap"><table class="sem-table"><thead><tr>' +
      headers.map(function (h) { return '<th>' + h + '</th>'; }).join('') +
      '</tr></thead><tbody>' + (rowsHtml || '<tr><td colspan="' + colspan + '" class="sem-hint">기록이 없습니다.</td></tr>') +
      '</tbody></table></div>';
  }
  function visitHtml(sem) {
    var V = window.SeminarVisit;
    var sid = sem['세미나ID'], today = kstToday();
    var st = getVisitRepo().status();
    var visits = visitRows(sid, 'visits'), apps = visitRows(sid, 'appSupport'), fus = visitRows(sid, 'followUps');
    var sum = V.summarizeFollowUps(fus, today);
    var hasTargets = store.targets.some(function (x) { return x['세미나ID'] === sid && x['대상여부'] === '진행 대상'; });
    var banner = '<div class="sem-panel"><p class="sem-hint">저장 방식: <strong>' + esc(st.label) + '</strong> · 보류 ' + st.pending.length +
      '건 · 공용 서버는 연결 대기 중입니다.</p>' +
      '<p class="sem-hint">참석 기록은 L2·L3 활동으로 집계되지 않습니다. 기존 KPI와 분리된 세미나 기록입니다. 참석자 이름은 이 화면 메모리에만 있으며, 새로고침하면 사라집니다.</p>' +
      (hasTargets ? '' : '<p class="sem-hint">진행 대상 업체가 없습니다. 먼저 [대상 업체] 메뉴에서 대상을 정해 주세요.</p>') + '</div>';

    var attInputs = [1, 2, 3].map(function (k) {
      return '<label class="sem-inline">참석자 ' + k + ' <input name="n' + k + '" maxlength="30" placeholder="이름"> ' +
        '<input name="r' + k + '" maxlength="30" placeholder="직급"></label>';
    }).join(' ');
    var attOpts = V.ATTENDANCE.map(function (o) { return '<option>' + o + '</option>'; }).join('');
    var visitForm = '<div class="sem-panel"><h3>방문 결과 기록</h3><form data-act="visit-form" class="sem-toolbar">' +
      '<label class="sem-inline">업체 <select name="companyId">' + visitTargetOpt(sem) + '</select></label> ' +
      '<label class="sem-inline">방문일 <input type="date" name="visitDate" value="' + esc(today) + '"></label> ' +
      '<label class="sem-inline">참석 <select name="attendance">' + attOpts + '</select></label><br>' +
      attInputs + '<br>' +
      '<label class="sem-inline">대표·주요 의사결정권자 참석 <select name="exec">' + triOpt(null) + '</select></label> ' +
      '<label class="sem-inline">미참석 사유 <input name="absentReason" maxlength="200"></label> ' +
      '<label class="sem-inline">핵심 세미나 내용 전달 <select name="keyMessage">' + triOpt(null) + '</select></label> ' +
      '<label class="sem-inline">재방문 필요 <select name="revisit">' + triOpt(null) + '</select></label> ' +
      '<label class="sem-inline">메모 <input name="note" maxlength="500"></label> ' +
      '<button type="submit" class="sem-primary">저장</button></form></div>';
    var visitBody = visits.map(function (v) {
      var names = (v.attendees || []).map(function (x) { return esc(x.name) + '(' + esc(x.rank) + ')'; }).join(', ') || '-';
      return '<tr><td>' + esc(targetNameOf(sid, v.companyId)) + '</td><td>' + esc(v.visitDate) + '</td><td>' + esc(v.attendance) +
        '</td><td>' + names + '</td><td>' + triLabel(v.executiveAttended) + '</td><td>' + esc(v.absentReason) +
        '</td><td>' + triLabel(v.keyMessageDelivered) + '</td><td>' + triLabel(v.revisitNeeded) + '</td><td>아님</td></tr>';
    }).join('');
    var visitTable = plainTable(['업체', '방문일', '참석', '참석자', '대표 참석', '미참석 사유', '핵심 내용 전달', '재방문', 'L2·L3 활동 집계'], visitBody, 9);

    var appForm = '<div class="sem-panel"><h3>파트너스 앱 지원</h3><form data-act="app-form" class="sem-toolbar">' +
      '<label class="sem-inline">업체 <select name="companyId">' + visitTargetOpt(sem) + '</select></label> ' +
      '<label class="sem-inline">지원일 <input type="date" name="supportDate" value="' + esc(today) + '"></label> ' +
      '<label class="sem-inline">앱 설치 <select name="installed"><option value="unknown">확인 안 함</option><option value="yes">설치됨</option><option value="no">미설치</option></select></label> ' +
      '<label class="sem-inline">로그인 <select name="loginOk">' + triOpt(null) + '</select></label> ' +
      '<label class="sem-inline">정상 접속 확인 <select name="normalAccess">' + triOpt(null) + '</select></label><br>' +
      '<label class="sem-inline">현장 설치 지원 <select name="onsiteInstall">' + triOpt(null) + '</select></label> ' +
      '<label class="sem-inline">현장 로그인 지원 <select name="onsiteLogin">' + triOpt(null) + '</select></label> ' +
      '<label class="sem-inline">추가 지원 필요 <select name="needsMore">' + triOpt(null) + '</select></label> ' +
      '<label class="sem-inline">미완료 사유 <input name="incompleteReason" maxlength="200"></label> ' +
      '<button type="submit" class="sem-primary">저장</button></form></div>';
    var installLabel = { yes: '설치됨', no: '미설치', unknown: '확인 안 함' };
    var appBody = apps.map(function (r) {
      return '<tr><td>' + esc(targetNameOf(sid, r.companyId)) + '</td><td>' + esc(r.supportDate) + '</td><td>' +
        esc(installLabel[r.installed] || r.installed) + '</td><td>' + triLabel(r.loginOk) + '</td><td>' + triLabel(r.normalAccess) +
        '</td><td>' + esc(V.appStatus(r)) + '</td><td>' + esc(r.incompleteReason) + '</td><td>' + triLabel(r.needsMoreSupport) + '</td></tr>';
    }).join('');
    var appTable = plainTable(['업체', '지원일', '설치', '로그인', '정상 접속', '상태', '미완료 사유', '추가 지원'], appBody, 8);

    var fuForm = '<div class="sem-panel"><h3>후속 조치</h3><form data-act="followup-form" class="sem-toolbar">' +
      '<label class="sem-inline">업체 <select name="companyId">' + visitTargetOpt(sem) + '</select></label> ' +
      '<label class="sem-inline">업체별 요청사항 <input name="request" maxlength="300" required></label> ' +
      '<label class="sem-inline">처리 담당자 <input name="owner" maxlength="60" required></label> ' +
      '<label class="sem-inline">처리 기한 <input type="date" name="dueDate" value="' + esc(today) + '" required></label> ' +
      '<label class="sem-inline">진행 상태 <select name="status"><option>진행 전</option><option>진행 중</option><option>보류</option></select></label> ' +
      '<button type="submit" class="sem-primary">등록</button></form>' +
      '<p class="sem-hint">전체 ' + sum.total + ' · 진행 ' + sum.open + ' · 기한 초과 ' + sum.overdue + ' · 보류 ' + sum.hold +
      ' · 완료 ' + sum.done + ' (기준일 ' + esc(today) + ')</p></div>';
    var fuBody = fus.map(function (r) {
      var state = V.followUpState(r, today);
      var sel = ['진행 전', '진행 중', '완료', '보류'].map(function (s) {
        return '<option' + (s === r.status ? ' selected' : '') + '>' + s + '</option>';
      }).join('');
      return '<tr><td>' + esc(targetNameOf(sid, r.companyId)) + '</td><td>' + esc(r.request) + '</td><td>' + esc(r.owner) +
        '</td><td>' + esc(r.dueDate) + '</td><td><select data-act="followup-status" data-id="' + esc(r.id) + '">' + sel +
        '</select></td><td>' + (state === '기한 초과' ? '<span class="sem-badge">기한 초과</span>' : esc(state)) +
        '</td><td class="sem-note">' + esc(r.result) + '</td></tr>';
    }).join('');
    var fuTable = plainTable(['업체', '요청사항', '담당자', '기한', '진행 상태', '표시 상태', '완료 결과'], fuBody, 7);

    return banner + visitForm + visitTable + appForm + appTable + fuForm + fuTable;
  }

  function bodyHtml(sem) {
    var t = ui.tab;
    if (t === 'archive') return archiveHtml(sem);
    if (t === 'data') return dataHtml(sem);
    if (!sem) return '<div class="sem-panel"><p>아직 만든 세미나가 없습니다.</p></div>' +
      (window.SeminarSurvey ? surveyPanelHtml() : '') + createFormHtml();
    if (t === 'plan') return overviewHtml(sem, 'plan');
    if (t === 'mail') return mailHtml(sem);
    if (t === 'assign') return assignHtml(sem);
    if (t === 'analysis') return analysisHtml(sem);
    if (t === 'targets') return targetsHtml(sem);
    if (t === 'staff') return staffHtml(sem);
    if (t === 'visit') return visitHtml(sem);
    return overviewHtml(sem);
  }

  function render() {
    if (!view) return;
    ensureSelection();
    var sem = cur();
    view.querySelector('#sem-head').innerHTML = headHtml();
    view.querySelector('#sem-nav').innerHTML = navHtml();
    view.querySelector('#sem-body').innerHTML = msgHtml() + bodyHtml(sem);
  }

  // ---------- 동작 ----------
  function reasonPrompt(label) {
    var r = window.prompt(label, '');
    return r === null ? null : String(r).trim();
  }

  function onChange(e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    var act = el.dataset.act, sem = cur(), a = actor(), t = now();
    if (act === 'year') { ui.year = Number(el.value); ui.seminarId = null; ui.creating = false; setMsg(''); ui.assignRun = null; ui.mailPreview = null; return render(); }
    if (act === 'pick') { ui.seminarId = el.value; ui.creating = false; setMsg(''); ui.assignRun = null; ui.mailPreview = null; return render(); }
    if (act === 'actor') { try { localStorage.setItem(ACTOR_KEY, el.value.trim()); } catch (x) { /* 저장 못 해도 화면은 그대로 */ } return render(); }
    if (act === 'followup-status' && sem) {
      var cur0 = getVisitRepo().get('followUps', el.dataset.id);
      if (!cur0.ok) { setMsg('후속 조치를 찾지 못했습니다.', 'err'); return render(); }
      var nextRow = Object.assign({}, cur0.row, { status: el.value });
      if (el.value === '완료') {
        var res = reasonPrompt('완료 결과를 적어 주세요');
        if (!res) { setMsg('완료 결과를 적지 않아 상태를 바꾸지 않았습니다.', 'err'); return render(); }
        nextRow.result = res;
      }
      var up = getVisitRepo().put('followUps', nextRow, { expectedRev: cur0.row.rev });
      setMsg(visitSaveMsg(up, '후속 조치 상태를 바꿨습니다.'), up.ok ? 'ok' : 'err');
      return render();
    }
    if (act === 'filter') { ui.filter = el.value; return render(); }
    if (act === 'ledger-file') {
      var lf = el.files && el.files[0];
      if (!lf) return;
      var lr = new FileReader();
      lr.onload = function () {
        var pf = parseLedger(String(lr.result || ''));
        ui.ledger = pf.error ? { error: pf.error } : pf;
        setMsg(pf.error || ('원장 ' + pf.count + '행을 읽었습니다. 화면을 떠나면 사라집니다.'), pf.error ? 'err' : 'ok');
        render();
      };
      lr.readAsText(lf, 'utf-8');
      return;
    }
    if (act === 'analysis-company') { ui.analysisCompany = el.value; return render(); }
    if (act === 'assign-test-sent') { ui.assignTestSent = el.checked; ui.assignRun = null; return render(); }
    if (act === 'mail-days') {
      var dn = Number(el.value);
      ui.mailDays = (isFinite(dn) && dn >= 0 && dn <= 365) ? dn : 7;
      return render();
    }
    if (act === 'intake-file') {
      var file = el.files && el.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var ta = el.form && el.form.querySelector('textarea[name="csv"]');
        if (ta) ta.value = String(reader.result || '');
      };
      reader.readAsText(file, 'UTF-8');
      return;
    }
    if (act === 'pick-staff') {
      var fs2 = el.form || el.closest('form');
      var chosen = el.options[el.selectedIndex];
      fs2.querySelector('[name=name]').value = el.value ? (chosen.dataset.name || '') : '';
      fs2.querySelector('[name=staffId]').value = el.value || '';
      return;
    }
    if (act === 'status' && sem) return apply(Core.setSeminarStatus(store, sem['세미나ID'], el.value, a, t, rnd), '운영 상태를 바꿨습니다.');
    if (act === 'target-field' && sem) {
      return apply(Core.changeTargetField(store, sem['세미나ID'], el.dataset.id, el.dataset.field, el.value, a, t, rnd), '변경했습니다.');
    }
    if (act === 'target-decision' && sem) {
      var reason = '';
      if (el.value === '제외') {
        reason = reasonPrompt('제외 사유를 입력하세요 (필수)');
        if (reason === null || reason === '') { setMsg(reason === '' ? '제외하려면 사유를 입력해야 합니다.' : ''); return render(); }
      }
      return apply(Core.setTargetDecision(store, sem['세미나ID'], el.dataset.id, el.value, reason, a, t, rnd), '대상 여부를 바꿨습니다.');
    }
    if (act === 'staff-part' && sem) {
      var r2 = '';
      if (el.value === '제외') {
        r2 = reasonPrompt('제외 사유를 입력하세요 (필수)');
        if (r2 === null || r2 === '') { setMsg(r2 === '' ? '제외하려면 사유를 입력해야 합니다.' : ''); return render(); }
      }
      return apply(Core.setStaffParticipation(store, el.dataset.id, el.value, r2, a, t, rnd), '참여 여부를 바꿨습니다.');
    }
  }

  function onSubmit(e) {
    var form = e.target;
    var act = form.dataset ? form.dataset.act : '';
    if (!act) return;
    e.preventDefault();
    var f = new FormData(form), a = actor(), t = now();
    var sem = cur();
    if (act === 'survey-preview') {
      var parsedSurvey = window.SeminarSurvey.parseSurvey(String(f.get('text') || ''));
      surveyDraft = parsedSurvey;
      setMsg(parsedSurvey.ok ? parsedSurvey.rows.length + '줄을 읽었습니다. 각 줄의 협약사를 골라 주세요.' : parsedSurvey.message, parsedSurvey.ok ? 'ok' : 'err');
      return render();
    }
    if (act === 'survey-save') {
      if (!surveyDraft || !surveyDraft.ok) { setMsg('먼저 미리보기를 해 주세요.', 'err'); return render(); }
      var pById = {};
      surveyPartners().forEach(function (p) { pById[p.id] = p; });
      var picks = [], usedIds = {}, dupName = '';
      surveyDraft.rows.forEach(function (r, i) {
        var pid = String(f.get('pick-' + i) || '');
        if (!pid || !pById[pid]) return;
        if (usedIds[pid]) { dupName = dupName || pById[pid].name; return; }
        usedIds[pid] = 1;
        var pp = pById[pid];
        picks.push({ id: pp.id, code: pp.code, name: pp.name, region: pp.region, rank: r.rank, date: r.date, time: r.time, schedule: r.schedule, invite: r.invite, sourceLine: r.line });
      });
      if (dupName) { setMsg('같은 협약사를 두 줄에 골랐습니다: ' + dupName + '. 한 줄만 고쳐 주세요.', 'err'); return render(); }
      if (!picks.length) { setMsg('저장할 업체를 골라 주세요.', 'err'); return render(); }
      var rangeS = window.SeminarSurvey.seminarRange(surveyDraft.rows);
      var surveySem = surveySeminar();
      var baseStore = store, seminarRowS = surveySem;
      if (!surveySem) {
        var cs = Core.createSeminar(store, { year: window.SeminarSurvey.YEAR, name: window.SeminarSurvey.SEMINAR_NAME, startDate: rangeS.start, endDate: rangeS.end, dayStart: '09:00', dayEnd: '18:00', slotMinutes: 120, dailyMax: 2 }, a, t, rnd);
        if (!cs.ok) return apply(cs, '');
        baseStore = cs.store; seminarRowS = cs.seminar;
      }
      var addRes = Core.addSurveyTargets(baseStore, seminarRowS, picks, a, t, rnd);
      surveyDraft = null;
      ui.tab = 'targets';
      var doneMsg = '설문 업체 ' + addRes.added.length + '곳을 저장했습니다.' + (addRes.skipped.length ? ' 이미 있던 ' + addRes.skipped.length + '곳은 건너뛰었습니다.' : '');
      return apply({ ok: true, store: addRes.store, seminar: seminarRowS }, doneMsg);
    }
    if (act === 'replies-preview') {
      repliesDraft = window.SeminarReplies.parseReplies(String(f.get('text') || ''));
      if (repliesDraft.ok) {
        var mm = window.SeminarReplies.matchReplies(repliesDraft.rows, (function () { try { return agreementList(); } catch (e) { return []; } })());
        repliesDraft.rows = mm;
      }
      setMsg(repliesDraft.ok ? repliesDraft.rows.length + '줄을 읽었습니다. 연결을 확인해 주세요.' : repliesDraft.message, repliesDraft.ok ? 'ok' : 'err');
      return render();
    }
    if (act === 'replies-save') {
      if (!repliesDraft || !repliesDraft.ok) { setMsg('먼저 미리보기를 해 주세요.', 'err'); return render(); }
      var pById3 = {};
      surveyPartners().forEach(function (p) { pById3[p.id] = p; });
      var chosen = repliesDraft.rows.map(function (r, i) {
        var pid = String(f.get('pick-' + i) || '');
        if (!pid || !pById3[pid]) return Object.assign({}, r, { status: 'NOT_PICKED' });
        return Object.assign({}, r, { status: 'MATCHED', companyId: pid, companyName: pById3[pid].name });
      });
      var latest = window.SeminarReplies.pickLatest(chosen);
      if (!latest.some(function (r) { return r.status === 'MATCHED'; })) { setMsg('저장할 업체를 골라 주세요.', 'err'); return render(); }
      var semR = cur();
      var resR = window.SeminarReplies.applyReplies(store, semR, latest, a, t, rnd);
      repliesDraft = null;
      var notHere = resR.skipped.filter(function (s) { return s.reason !== 'NOT_PICKED' && s.reason !== 'SUPERSEDED'; }).length;
      var doneR = '구글폼 회신 ' + resR.applied.length + '곳을 반영했습니다. 일정은 바뀌지 않았습니다.' + (notHere ? ' 세미나 대상이 아니거나 제외된 ' + notHere + '줄은 건너뛰었습니다.' : '');
      ui.tab = 'targets';
      return apply({ ok: true, store: resR.store, seminar: semR }, doneR);
    }
    if (act === 'create-submit') {
      var input = {
        year: f.get('year'), name: f.get('name'), startDate: f.get('startDate'), endDate: f.get('endDate'),
        policy: f.get('policy'), dayStart: f.get('dayStart'), dayEnd: f.get('dayEnd'),
        slotMinutes: f.get('slotMinutes'), dailyMax: f.get('dailyMax')
      };
      var src = f.get('source') || '';
      var r = src ? Core.copySeminarPlan(store, src, input, a, t, rnd) : Core.createSeminar(store, input, a, t, rnd);
      if (r.ok) ui.creating = false;
      return apply(r, '세미나를 만들었습니다.');
    }
    if (act === 'plan-edit' && sem) {
      return apply(Core.updateSeminarPlan(store, sem['세미나ID'], {
        name: f.get('name'), startDate: f.get('startDate'), endDate: f.get('endDate'), policy: f.get('policy'),
        dayStart: f.get('dayStart'), dayEnd: f.get('dayEnd'), slotMinutes: f.get('slotMinutes'), dailyMax: f.get('dailyMax')
      }, a, t, rnd), '세미나 정보를 저장했습니다.');
    }
    if (act === 'mail-tpl' && sem) {
      var tplYear = Number(sem['연도']);
      var rt = window.SeminarMail.saveTemplate(mailStore, {
        templateId: 'TPL-' + tplYear + '-' + f.get('kind') + '-' + Date.now().toString(36),
        year: tplYear, kind: f.get('kind'), subject: f.get('subject'), body: f.get('body')
      });
      if (!rt.ok) { setMsg((rt.errors || []).join(' '), 'err'); return render(); }
      mailStore = rt.store; saveAux(MAIL_KEY, mailStore);
      setMsg('템플릿을 저장했습니다.', 'ok'); return render();
    }
    if (act === 'mail-prep' && sem) {
      var prepYear = Number(sem['연도']);
      var tplP = window.SeminarMail.listTemplates(mailStore, prepYear).filter(function (x) { return x.templateId === f.get('templateId'); })[0];
      var tgtP = mailTargets(sem).filter(function (x) { return x['기록ID'] === f.get('targetId'); })[0];
      var rp = window.SeminarMail.prepareMail(mailStore, {
        templateId: f.get('templateId'), year: prepYear, kind: tplP ? tplP.kind : '', seminarId: sem['세미나ID'],
        targetId: f.get('targetId'), to: f.get('to'), values: mailValues(f, sem, tgtP)
      }, { now: t, actor: a });
      if (!rp.ok) { setMsg((rp.errors || ['처리하지 못했습니다.']).join(' '), 'err'); return render(); }
      mailStore = rp.store; saveAux(MAIL_KEY, mailStore); ui.mailPreview = null;
      setMsg('발송 기록을 만들었습니다. 이력에서 테스트 발송을 누를 수 있습니다.', 'ok'); return render();
    }
    if (act === 'analysis-form' && sem) {
      var asOfV = String(f.get('asof') || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfV)) { setMsg('기준일을 YYYY-MM-DD 형식으로 고르세요.', 'err'); return render(); }
      ui.analysis = { windowDays: Number(f.get('win')) || 90, asOf: asOfV, includeL3: f.get('l3') === 'on' };
      setMsg(''); return render();
    }
    if (act === 'snapshot-form' && sem) {
      if (!ui.ledger || !ui.ledger.rows) { setMsg('원장을 먼저 읽어야 스냅샷을 저장할 수 있습니다.', 'err'); return render(); }
      var rs2 = analysisResultFor(sem);
      if (!rs2.ok) { setMsg('계산하지 못해 저장하지 않았습니다: ' + (rs2.errors || []).join(' '), 'err'); return render(); }
      var sn = window.SeminarPerformance.snapshotOf(rs2, { seminarId: sem['세미나ID'], windowDays: ui.analysis.windowDays, year: sem['연도'] });
      if (!sn.ok) { setMsg('스냅샷을 만들지 못했습니다(' + sn.reason + ').', 'err'); return render(); }
      var g2 = sn.snapshot.groups;
      if (g2.attended.status !== 'complete' || g2.notAttended.status !== 'complete') {
        setMsg('아직 집계가 끝나지 않은 기준일입니다(참석: ' + g2.attended.status + ' / 미참석: ' + g2.notAttended.status + '). 기준일을 뒤로 미룬 뒤 저장하세요.', 'err');
        return render();
      }
      if (window.SeminarPrivacy.findPersonal(JSON.stringify(sn.snapshot)).length) {
        setMsg('개인정보 형태가 섞여 있어 저장하지 않았습니다.', 'err'); return render();
      }
      snapStore = snapStore || emptySnapStore();
      snapStore.snapshots = snapStore.snapshots.filter(function (x) { return x.id !== sn.snapshot.id; }).concat([sn.snapshot]);
      if (!saveAux(SNAP_KEY, snapStore)) return render();
      setMsg('스냅샷을 저장했습니다. 업체 이름과 ID는 남기지 않았습니다.', 'ok'); return render();
    }
    if (act === 'ledger-form') {
      var pl = parseLedger(String(f.get('csv') || ''));
      ui.ledger = pl.error ? { error: pl.error } : pl;
      setMsg(pl.error || ('원장 ' + pl.count + '행을 읽었습니다. 화면을 떠나면 사라집니다.'), pl.error ? 'err' : 'ok');
      return render();
    }
    if (act === 'team-form' && sem) {
      var mode = f.get('mode') === 'fixed' ? 'fixed' : 'flexible';
      var teams = [], used = {}, bad = '';
      for (var ti = 0; ti < 12 && !bad; ti++) {
        var A = String(f.get('a' + ti) || ''), B = String(f.get('b' + ti) || '');
        if (!A && !B) continue;
        if (!A || !B) bad = '조 ' + (ti + 1) + ': 담당자 2명을 모두 고르세요.';
        else if (A === B) bad = '조 ' + (ti + 1) + ': 같은 담당자를 두 번 고를 수 없습니다.';
        else if (used[A] || used[B]) bad = '담당자가 여러 조에 들어 있습니다. 한 담당자는 한 조에만 넣을 수 있습니다.';
        if (bad) break;
        used[A] = used[B] = true;
        teams.push({ teamId: [A, B].sort().join('+'), staffIds: [A, B] });
      }
      if (bad) { setMsg(bad, 'err'); return render(); }
      if (mode === 'fixed' && teams.length === 0) { setMsg('고정조는 최소 1개 이상 만들어야 합니다.', 'err'); return render(); }
      assignStore.settings[sem['세미나ID']] = { teamMode: mode, teams: teams };
      saveAux(ASSIGN_KEY, assignStore);
      ui.assignRun = null;
      setMsg('조 편성을 저장했습니다. 제안은 다시 만들어야 합니다.', 'ok'); return render();
    }
    if (act === 'intake-manual' && sem) {
      var ri = window.SeminarIntake.addManualResponse(intakeStore, {
        '업체고유번호': f.get('업체고유번호'), '사업자번호': f.get('사업자번호'), '회신일시': f.get('회신일시'), '희망일1': f.get('희망일1'),
        '희망일2': f.get('희망일2'), '희망일3': f.get('희망일3'), '질문서응답': f.get('질문서응답'), '메모': f.get('메모')
      }, intakeCtx(sem));
      if (!ri.ok) { setMsg((ri.errors || []).map(function (e) { return e.message; }).join(' '), 'err'); return render(); }
      intakeStore = ri.store; saveAux(INTAKE_KEY, intakeStore);
      setMsg('질문서 응답을 저장했습니다.', 'ok'); return render();
    }
    if (act === 'intake-csv' && sem) {
      var ic = window.SeminarIntake.importCsv(String(f.get('csv') || ''), intakeCtx(sem));
      intakeStore = ic.store; saveAux(INTAKE_KEY, intakeStore);
      if (ic.refused) { setMsg('불러오지 못했습니다: ' + (ic.detail || ic.reason), 'err'); return render(); }
      var sm = ic.summary;
      setMsg('불러왔습니다. 정상 ' + sm['정상'] + ' · 중복 의심 ' + sm['중복 의심'] + ' · 확인 필요 ' + sm['확인 필요'] + '건.', 'ok');
      return render();
    }
    if (act === 'visit-form' && sem) {
      var atts = [];
      [1, 2, 3].forEach(function (k) {
        var nm = String(f.get('n' + k) || '').trim(), rk = String(f.get('r' + k) || '').trim();
        if (nm || rk) atts.push({ name: nm, rank: rk });
      });
      var cid = String(f.get('companyId') || '');
      var vRow = window.SeminarVisit.buildVisit({
        id: 'VIS-' + sem['세미나ID'] + '-' + cid, seminarId: sem['세미나ID'], companyId: cid,
        visitDate: f.get('visitDate'), attendance: f.get('attendance'), attendees: atts,
        executiveAttended: triSel(f.get('exec')), absentReason: f.get('absentReason'),
        keyMessageDelivered: triSel(f.get('keyMessage')), revisitNeeded: triSel(f.get('revisit')), note: f.get('note')
      }, a);
      var vEx = getVisitRepo().get('visits', vRow.id);
      var vr = getVisitRepo().put('visits', vRow, vEx.ok ? { expectedRev: vEx.row.rev } : undefined);
      setMsg(visitSaveMsg(vr, '방문 결과를 저장했습니다.'), vr.ok ? 'ok' : 'err');
      return render();
    }
    if (act === 'app-form' && sem) {
      var aRow = window.SeminarVisit.buildAppSupport({
        id: 'APP-' + sem['세미나ID'] + '-' + Date.now().toString(36), seminarId: sem['세미나ID'],
        companyId: String(f.get('companyId') || ''), supportDate: f.get('supportDate'), installed: f.get('installed'),
        loginOk: triSel(f.get('loginOk')), normalAccess: triSel(f.get('normalAccess')),
        onsiteInstall: triSel(f.get('onsiteInstall')), onsiteLogin: triSel(f.get('onsiteLogin')),
        incompleteReason: f.get('incompleteReason'), needsMoreSupport: triSel(f.get('needsMore'))
      }, a);
      var ar = getVisitRepo().put('appSupport', aRow);
      setMsg(visitSaveMsg(ar, '파트너스 앱 지원 기록을 저장했습니다.'), ar.ok ? 'ok' : 'err');
      return render();
    }
    if (act === 'followup-form' && sem) {
      var fRow = window.SeminarVisit.buildFollowUp({
        id: 'FU-' + sem['세미나ID'] + '-' + Date.now().toString(36), seminarId: sem['세미나ID'],
        companyId: String(f.get('companyId') || ''), request: f.get('request'), owner: f.get('owner'),
        dueDate: f.get('dueDate'), status: f.get('status') || '진행 전'
      }, a);
      var fr = getVisitRepo().put('followUps', fRow);
      setMsg(visitSaveMsg(fr, '후속 조치를 등록했습니다.'), fr.ok ? 'ok' : 'err');
      return render();
    }
    if (act === 'staff-add' && sem) {
      var rs = Core.addStaff(store, sem['세미나ID'], sem['연도'], { name: f.get('name'), staffId: f.get('staffId') }, a, t, rnd);
      return apply(rs, '참여 인원을 추가했습니다.' + (rs.notice ? ' ' + rs.notice : ''));
    }
  }

  function onClick(e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
    var act = el.dataset.act, sem = cur(), a = actor(), t = now();
    if (act === 'close') return close();
    if (act === 'year-card') { ui.year = Number(el.dataset.year); ui.seminarId = null; ui.creating = false; setMsg(''); ui.assignRun = null; ui.mailPreview = null; return render(); }
    if (act === 'sheet-sync') return runSheetSync();
    if (act === 'mail-preview' && sem) {
      var fv = new FormData(el.form);
      var tplV = window.SeminarMail.listTemplates(mailStore, Number(sem['연도'])).filter(function (x) { return x.templateId === fv.get('templateId'); })[0];
      var tgtV = mailTargets(sem).filter(function (x) { return x['기록ID'] === fv.get('targetId'); })[0];
      var pv = window.SeminarMail.preview(tplV, mailValues(fv, sem, tgtV));
      ui.mailPreview = pv.ok ? { ok: true, subject: pv.subject, body: pv.body }
        : { ok: false, error: pv.error || ('값이 없는 변수: ' + (pv.missing || []).join(', ')) };
      return render();
    }
    if (act === 'ledger-clear') { ui.ledger = null; setMsg('원장을 지웠습니다.', 'info'); return render(); }
    if (act === 'assign-run' && sem) {
      ui.assignRun = window.SeminarAssign.assignVisits(assignInput(sem));
      setMsg('제안을 만들었습니다. 확정 전 상태입니다.', 'info'); return render();
    }
    if (act === 'assign-approve' && sem) {
      var pA = ui.assignRun && ui.assignRun.proposals[Number(el.dataset.idx)];
      if (!pA) { setMsg('제안을 다시 만들어 주세요.', 'err'); return render(); }
      var reasonA = window.prompt('확정 사유를 입력하세요. (승인 근거)', '');
      if (reasonA === null) return;
      var apA = window.SeminarAssign.approveProposal(yearAssignState(sem), pA, reasonA.trim(), t.toISOString());
      if (!apA.ok) { setMsg((apA.errors || ['확정하지 못했습니다.']).join(' '), 'err'); return render(); }
      var nst = apA.state;
      nst.confirmed[nst.confirmed.length - 1].seminarId = sem['세미나ID'];
      assignStore.years[String(sem['연도'])] = nst; saveAux(ASSIGN_KEY, assignStore);
      ui.assignRun = window.SeminarAssign.assignVisits(assignInput(sem));
      setMsg('확정했습니다. 남은 제안을 다시 계산했습니다.', 'ok'); return render();
    }
    if (act === 'assign-cancel' && sem) {
      var reasonC = window.prompt('취소 사유를 입력하세요. (이력은 남습니다)', '');
      if (reasonC === null) return;
      var cc = window.SeminarAssign.cancelConfirmed(yearAssignState(sem), el.dataset.id, reasonC.trim(), t.toISOString());
      if (!cc.ok) { setMsg((cc.errors || ['취소하지 못했습니다.']).join(' '), 'err'); return render(); }
      assignStore.years[String(sem['연도'])] = cc.state; saveAux(ASSIGN_KEY, assignStore);
      ui.assignRun = null;
      setMsg('취소했습니다. 이력은 그대로 남깁니다.', 'ok'); return render();
    }
    if ((act === 'mail-send' || act === 'mail-retry') && sem && maskedMail(el.dataset.id)) {
      setMsg('이 기록의 수신 주소는 임시 저장소에서 가려져 있어 다시 보낼 수 없습니다. 수신 주소를 다시 입력해 발송 기록을 새로 만드세요.', 'err');
      return render();
    }
    if (act === 'mail-send' && sem) {
      var rs = window.SeminarMail.sendMail(mailStore, el.dataset.id, { now: t, actor: a });
      if (!rs.ok) { setMsg((rs.errors || ['처리하지 못했습니다.']).join(' '), 'err'); return render(); }
      mailStore = rs.store; saveAux(MAIL_KEY, mailStore);
      setMsg('테스트 발송으로 기록했습니다. 외부 메일은 보내지 않았습니다.', 'ok'); return render();
    }
    if (act === 'mail-retry' && sem) {
      var rr = window.SeminarMail.retryMail(mailStore, el.dataset.id, { now: t, actor: a });
      if (!rr.ok) { setMsg((rr.errors || ['처리하지 못했습니다.']).join(' '), 'err'); return render(); }
      mailStore = rr.store; saveAux(MAIL_KEY, mailStore);
      setMsg('재발송 기록을 새로 만들었습니다. 실패한 기록은 그대로 남깁니다.', 'ok'); return render();
    }
    if (act === 'nav') { ui.tab = el.dataset.tab; setMsg(''); return render(); }
    if (act === 'toggle-create') { ui.creating = true; setMsg(''); return render(); }
    if (act === 'cancel-create') { ui.creating = false; setMsg(''); return render(); }
    if (act === 'sync-targets' && sem) return syncTargets(sem, a, t);
    if (act === 'avail-save' && sem) {
      var row = el.closest('tr');
      return apply(Core.setStaffAvailability(store, el.dataset.id, row.querySelector('[name=from]').value, row.querySelector('[name=to]').value, a, t, rnd), '참여 가능 기간을 저장했습니다.');
    }
    if (act === 'staff-rename' && sem) {
      var newName = window.prompt('새 이름을 입력하세요. 담당자 ID는 그대로 유지됩니다.', '');
      if (newName === null) return;
      return apply(Core.renameStaff(store, el.dataset.sid, newName, '', a, t, rnd), '이름을 바꿨습니다. 담당자 ID는 그대로입니다.');
    }
    if (act === 'excl-save' && sem) {
      var rowE = el.closest('tr');
      var dates = rowE.querySelector('[name=excl]').value.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      return apply(Core.setStaffExclusionDates(store, el.dataset.id, dates, a, t, rnd), '배정 제외일을 저장했습니다.');
    }
  }

  function syncTargets(sem, a, t) {
    var list;
    try { list = agreementList(); }
    catch (err) { setMsg('협약사 명단을 읽지 못했습니다. 고객관리카드에 로그인되어 있는지 확인하세요.', 'err'); return render(); }
    if (!list.length) { setMsg('협약사 명단이 비어 있어 아무것도 바꾸지 않았습니다.', 'err'); return render(); }
    var r = Core.syncTargets(store, sem, list.map(toCore), a, t, rnd);
    if (r.skipped) { setMsg('협약사 명단이 비어 있어 아무것도 바꾸지 않았습니다.', 'err'); return render(); }
    store = r.store;
    saveStore();
    setMsg('불러오기 완료: 추가 ' + r.added.length + '곳, 다시 진행 ' + r.restored.length + '곳, 대기로 바뀐 곳 ' + r.flagged.length + '곳. 대기 업체는 삭제되지 않았으니 확인 후 결정하세요.', 'ok');
    render();
  }

  function agreementList() {
    var src = window.SHIN2_SEMINAR_SOURCE;
    if (!src || typeof src.agreementCompanies !== 'function') throw new Error('NO_SOURCE');
    return src.agreementCompanies() || [];
  }
  function toCore(c) {
    var addr = String((c && c.address) || '').trim();
    return { id: String(c.id || ''), code: String(c.code || ''), name: String(c.name || ''), region: addr.split(/\s+/)[0] || '' };
  }

  // ---------- 열기 · 닫기 ----------
  function place() {
    var h = document.querySelector('header.gnav');
    view.style.top = Math.max(0, h ? h.getBoundingClientRect().bottom : 0) + 'px';
  }
  function build() {
    view = document.createElement('section');
    view.id = 'seminarView';
    view.className = 'sem-view is-off';
    view.setAttribute('aria-label', '찾아가는 세미나');
    view.innerHTML = '<div id="sem-head" class="sem-head"></div>' +
      '<div class="sem-main"><nav id="sem-nav" class="sem-nav" aria-label="세미나 메뉴"></nav><div id="sem-body" class="sem-body"></div></div>';
    document.body.appendChild(view);
    view.addEventListener('click', onClick);
    view.addEventListener('change', onChange);
    view.addEventListener('submit', onSubmit);
  }
  function closeAddons() {
    var p = document.getElementById('crmAddonsPanel'), b = document.getElementById('crmAddonsBtn');
    if (p) p.hidden = true;
    if (b) b.setAttribute('aria-expanded', 'false');
  }
  // 예전 버전이 남긴 개인정보(이름·수신 주소 등)를 가린다. 읽지 못한 자료는 건드리지 않는다.
  function scrubStored() {
    if (okKeys[KEY]) saveStore();
    if (okKeys[MAIL_KEY]) saveAux(MAIL_KEY, mailStore);
    if (okKeys[INTAKE_KEY]) saveAux(INTAKE_KEY, intakeStore);
    if (okKeys[ASSIGN_KEY]) saveAux(ASSIGN_KEY, assignStore);
  }
  function open() {
    if (!view) build();
    okKeys = {};
    loadStore();
    loadAux();
    scrubStored();
    if (window.MonthlyResultsTab && typeof window.MonthlyResultsTab.close === 'function') window.MonthlyResultsTab.close(false);
    closeAddons();
    place();
    view.classList.remove('is-off');
    document.body.classList.add('sem-on');
    // 상단 바에서 이 화면이 켜져 있음을 표시한다(다른 탭의 강조는 끈다).
    var tabs = document.querySelectorAll('#crmTopTabs .top-tab');
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('is-active', tabs[i].id === 'crmTabSeminar');
    render();
  }
  function close() {
    if (view) view.classList.add('is-off');
    document.body.classList.remove('sem-on');
    var sb = document.getElementById('crmTabSeminar');
    if (sb) sb.classList.remove('is-active');
  }

  function install() {
    var btn = document.getElementById('crmAddonSeminar');
    if (btn && !btn.dataset.wired) {
      btn.dataset.wired = '1';
      btn.addEventListener('click', function () { open(); });
    }
    // 상단 바의 [찾아가는 세미나] 탭: 부가기능 메뉴를 거치지 않고 바로 연다.
    var topBtn = document.getElementById('crmTabSeminar');
    if (topBtn && !topBtn.dataset.wired) {
      topBtn.dataset.wired = '1';
      topBtn.addEventListener('click', function () { open(); });
    }
    // 다른 상단 메뉴를 누르면 이 화면을 닫는다(그 메뉴의 원래 동작은 그대로 실행된다).
    document.addEventListener('click', function (e) {
      if (!view || view.classList.contains('is-off')) return;
      var t = e.target.closest && e.target.closest('#crmTopTabs .top-tab, .gnav-drawer-menu .gnav-drawer-item');
      if (t) close();
    }, true);
    window.addEventListener('resize', function () { if (view && !view.classList.contains('is-off')) place(); });
  }
  window.SeminarMenu = { open: open, close: close };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
})();
