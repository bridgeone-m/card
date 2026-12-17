/* 찾아가는 세미나 화면 — 규칙은 seminar-core.js(window.SeminarCore)를 그대로 쓴다.
 * · 여는 곳: 고객관리카드 [부가기능 ▾] → [찾아가는 세미나]. 다른 상단 탭을 누르면 닫힌다.
 * · 저장: 이 브라우저(localStorage 'shin2-seminar-v1'). 구글시트는 [시트에 저장]·[시트에서 불러오기]를 눌렀을 때만 쓴다.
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
  // 메뉴는 미리보기 화면의 10개 항목 순서를 따른다. live=false 항목은 아직 구현되지 않은 자리표시이며
  // 동작하는 것처럼 보이지 않도록 "준비 중" 표시와 설명만 보여준다.
  var TAB_LIST = [
    { key: 'overview', label: '통합 현황', live: true },
    { key: 'plan', label: '세미나 기획', live: true },
    { key: 'targets', label: '대상 업체', live: true },
    { key: 'mail', label: '메일·질문서', live: false },
    { key: 'staff', label: '담당자 관리', live: true },
    { key: 'assign', label: '일정·자동배정', live: false },
    { key: 'visit', label: '방문·후속 관리', live: false },
    { key: 'analysis', label: '성과 분석', live: false },
    { key: 'archive', label: '연도별 아카이브', live: false },
    { key: 'data', label: '운영 설정', live: true }
  ];
  var WIP = {
    mail: { title: '메일·질문서', scope: ['연도별 메일 템플릿과 실제 발송 원문 보존', '발송 이력을 세미나 전용 저장소에 분리', '미리보기, 발송 실패 관리, 미회신 업체 필터', '일정 확정·변경 안내'], note: '외부 업체 메일 발송은 별도 승인 전까지 실행하지 않습니다.' },
    assign: { title: '일정·자동배정', scope: ['2인 1조 필수, 담당자 하루 최대 2건', '희망일 1~3순위 반영, 세미나 일정 중복 방지', '관리자 최종 승인 후에만 확정', '카카오 지도 기반 동선과 예상 이동시간'], note: '배정 결과는 관리자가 승인하기 전까지 확정되지 않습니다.' },
    visit: { title: '방문·후속 관리', scope: ['실제 참석·미참석 관리, 대표·임원 참석 여부', '방문 결과와 인사이트, 후속 조치와 기한 초과 알림', '업체별 통합 타임라인'], note: '기존 잔디 알림을 재사용할 예정입니다.' },
    analysis: { title: '성과 분석 (세미나 전용)', scope: ['참석·미참석 업체의 L2·L3 활동 비율 비교', '전후 30·60·90·180·365일 관찰 기간 선택 (기본 90일)', '신규 활성·기존 유지·비활성 전환·지속 비활성 구분'], note: '기존 KPI(MK1~3)와 다른 세미나 전용 지표입니다. 원장 데이터가 연결되기 전까지 "미수집"으로 표시됩니다.' },
    archive: { title: '연도별 아카이브', scope: ['세미나 시작 전·종료 시점·종료 후 30~365일 스냅샷 보존', '수집 시각, 집계 기준, 데이터 기준일 기록', '미수집 경고와 관리자 수동 수집'], note: '자동 수집은 Cloud Functions 없이 가능한 방식만 사용합니다.' }
  };
  var FILTERS = ['all', '진행 대상', '제외', '대기'];
  var SHEET_JOBS = [
    { key: 'plan', tab: Core.TABS.plan.name },
    { key: 'targets', tab: Core.TABS.targets.name },
    { key: 'staff', tab: Core.TABS.staff.name },
    { key: 'history', tab: Core.TABS.history.name }
  ];

  var store = null;
  var view = null;
  var ui = { year: null, seminarId: null, tab: 'overview', filter: 'all', creating: false, msg: '', msgKind: '', sheetAt: '' };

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
  function codeText(c) {
    return { AUTH: '로그인 확인 필요', NETWORK: '네트워크 오류', TIMEOUT: '시간 초과', NOT_CONFIGURED: '연결 설정 없음',
      REJECTED: '수신 코드가 이 기능을 받지 못했습니다(수신 코드 배포 확인 필요)', HEADER_MISMATCH: '시트 머리글이 기대값과 달라 저장하지 않았습니다',
      LOCK_BUSY: '다른 저장이 진행 중입니다. 잠시 후 다시 시도하세요', SERVER: '서버 오류' }[c] || '알 수 없는 오류';
  }

  // ---------- 저장 ----------
  function loadStore() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { raw = null; }
    if (!raw) { store = Core.emptyStore(); return; }
    try { store = Core.normalizeStore(JSON.parse(raw)); }
    catch (e) {
      // 읽을 수 없는 자료는 지우지 않고 옆에 보관한 뒤 새로 시작한다.
      try { localStorage.setItem(BROKEN_PREFIX + Date.now(), raw); } catch (e2) { /* 보관 실패 시에도 원본 키는 건드리지 않는다 */ }
      store = Core.emptyStore();
      setMsg('저장된 세미나 자료를 읽지 못해 옆에 따로 보관했습니다. 관리자에게 알려 주세요.', 'err');
    }
  }
  function saveStore() {
    try { localStorage.setItem(KEY, JSON.stringify(store)); return true; }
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
      var badge = t.live ? '' : ' <span class="sem-badge">준비 중</span>';
      return '<button type="button" data-act="nav" data-tab="' + t.key + '"' + (ui.tab === t.key ? ' aria-current="page"' : '') + '>' + esc(t.label) + badge + '</button>';
    }).join('');
  }
  function wipHtml(key) {
    var w = WIP[key];
    return '<div class="sem-panel sem-wip"><h3>' + esc(w.title) + ' <span class="sem-badge">준비 중</span></h3>' +
      '<p>아직 구현되지 않은 기능입니다. 아래 기능은 동작하지 않으며 설계 범위만 표시합니다.</p>' +
      '<ul class="sem-warn">' + w.scope.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>' +
      '<p class="sem-hint">' + esc(w.note) + '</p></div>';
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
    // part 'plan'이면 세미나 기획(정보 수정·새로 만들기)만, 기본은 통합 현황 카드와 확인할 점만 보여준다.
    return part === 'plan' ? planForm + createPart : cards + warnBox;
  }
  function card(n, label) { return '<div class="sem-card"><b>' + esc(n) + '</b><span>' + esc(label) + '</span></div>'; }

  function targetsHtml(sem) {
    var sid = sem['세미나ID'];
    var rows = store.targets.filter(function (t) { return t['세미나ID'] === sid; });
    var shown = rows.filter(function (t) { return ui.filter === 'all' || t['대상여부'] === ui.filter; });
    var head = '<div class="sem-toolbar">' +
      '<button type="button" class="sem-primary" data-act="sync-targets">전체 협약사 불러오기</button>' +
      '<label class="sem-inline">보기 <select data-act="filter">' + FILTERS.map(function (f) {
        return '<option value="' + esc(f) + '"' + (ui.filter === f ? ' selected' : '') + '>' + (f === 'all' ? '전체' : esc(f)) + '</option>';
      }).join('') + '</select></label>' +
      '<span class="sem-hint">전체 ' + rows.length + '곳 · 표시 ' + shown.length + '곳</span></div>';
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

  function dataHtml() {
    return '' +
      '<div class="sem-panel"><h3>구글시트 저장</h3>' +
        '<p>선택한 세미나의 기획·대상 업체·참여 인원·변경 이력을 시트의 세미나 탭 4개(세미나_기획·세미나_대상업체·세미나_참여인원·세미나_변경이력)에 저장합니다. 기존 4개 탭(업체별 종합현황·단계별 변경 이력·서비스 이용 이력·월별 KPI)은 건드리지 않습니다.</p>' +
        '<div class="sem-actions"><button type="button" class="sem-primary" data-act="sheet-save">시트에 저장</button> <button type="button" data-act="sheet-load">시트에서 불러오기</button></div>' +
        '<p class="sem-hint">마지막 저장: ' + (ui.sheetAt ? esc(ui.sheetAt) : '없음') + '. 수신 코드가 배포되지 않았으면 저장되지 않으며 그 이유를 메시지로 알려 드립니다.</p>' +
      '</div>' +
      '<div class="sem-panel"><h3>연도 보관</h3><p>지난 연도 세미나는 삭제하지 않습니다. 위의 연도 선택에서 언제든 다시 열 수 있습니다.</p></div>';
  }

  function bodyHtml(sem) {
    if (!sem) return '<div class="sem-panel"><p>아직 만든 세미나가 없습니다.</p></div>' + createFormHtml();
    var t = ui.tab;
    if (t === 'plan') return overviewHtml(sem, 'plan');
    if (t === 'targets') return targetsHtml(sem);
    if (t === 'staff') return staffHtml(sem);
    if (t === 'data') return dataHtml() + historyHtml(sem);
    if (WIP[t]) return wipHtml(t);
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
    if (act === 'year') { ui.year = Number(el.value); ui.seminarId = null; ui.creating = false; setMsg(''); return render(); }
    if (act === 'pick') { ui.seminarId = el.value; ui.creating = false; setMsg(''); return render(); }
    if (act === 'actor') { try { localStorage.setItem(ACTOR_KEY, el.value.trim()); } catch (x) { /* 저장 못 해도 화면은 그대로 */ } return render(); }
    if (act === 'filter') { ui.filter = el.value; return render(); }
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
    if (act === 'sheet-save' && sem) return saveSheet(sem);
    if (act === 'sheet-load' && sem) return loadSheet();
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

  // ---------- 구글시트 (수신 코드의 seminar 액션) ----------
  function sheetCall(action, body) {
    var cfg = window.SHIN2_CRM_SHEET_CONFIG || {};
    var url = String(cfg.endpoint || '');
    if (!url) return Promise.resolve({ ok: false, code: 'NOT_CONFIGURED' });
    var auth = window.SHIN2_CONTRACT_AUTH;
    if (!auth || typeof auth.sharedToken !== 'function') return Promise.resolve({ ok: false, code: 'AUTH' });
    return auth.sharedToken().then(function (token) {
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ idToken: token, action: action }, body || {}))
      });
    }).then(function (res) { return res.json(); })
      .then(function (d) { return d && d.ok ? d : { ok: false, code: (d && d.code) || 'REJECTED' }; })
      .catch(function () { return { ok: false, code: 'NETWORK' }; });
  }
  function saveSheet(sem) {
    var rows = Core.toSheetRows(store, sem['세미나ID']);
    setMsg('구글시트에 저장하는 중…', 'info'); render();
    sheetCall('seminarEnsureTabs', {}).then(function (r) {
      if (!r.ok) throw r;
      return SHEET_JOBS.reduce(function (p, job) {
        return p.then(function (acc) {
          var list = rows[job.key];
          if (!list.length) return acc;
          return sheetCall('seminarUpsertRows', { tab: job.tab, rows: list }).then(function (x) {
            if (!x.ok) throw x;
            acc.push(job.tab + ' ' + list.length + '행');
            return acc;
          });
        });
      }, Promise.resolve([]));
    }).then(function (done) {
      ui.sheetAt = new Date().toLocaleString('ko-KR');
      setMsg('시트 저장 완료: ' + (done.length ? done.join(', ') : '저장할 행이 없습니다'), 'ok');
      render();
    }).catch(function (r) {
      setMsg('시트 저장 실패: ' + codeText(r && r.code), 'err');
      render();
    });
  }
  function unescapeCell(v) {
    var s = v === null || v === undefined ? '' : String(v);
    return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
  }
  function unescapeRow(r) {
    var o = {};
    Object.keys(r || {}).forEach(function (k) { o[k] = unescapeCell(r[k]); });
    return o;
  }
  function loadSheet() {
    setMsg('구글시트에서 불러오는 중…', 'info'); render();
    var out = { plan: [], targets: [], staff: [], history: [] };
    SHEET_JOBS.reduce(function (p, job) {
      return p.then(function () {
        return sheetCall('seminarReadRows', { tab: job.tab }).then(function (r) {
          if (!r.ok) throw r;
          out[job.key] = (r.rows || []).map(unescapeRow);
        });
      });
    }, Promise.resolve()).then(function () {
      var m = Core.mergeFromSheet(store, out);
      store = m.store;
      if (!saveStore()) return render();
      ui.sheetAt = new Date().toLocaleString('ko-KR');
      setMsg('시트에서 불러왔습니다: 새 행 ' + m.added + '개, 갱신 ' + m.updated + '개. 기존 행은 지워지지 않습니다.', 'ok');
      render();
    }).catch(function (r) {
      setMsg('시트에서 불러오지 못했습니다: ' + codeText(r && r.code), 'err');
      render();
    });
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
  function open() {
    if (!view) build();
    loadStore();
    if (window.MonthlyResultsTab && typeof window.MonthlyResultsTab.close === 'function') window.MonthlyResultsTab.close(false);
    closeAddons();
    place();
    view.classList.remove('is-off');
    document.body.classList.add('sem-on');
    render();
  }
  function close() {
    if (view) view.classList.add('is-off');
    document.body.classList.remove('sem-on');
  }

  function install() {
    var btn = document.getElementById('crmAddonSeminar');
    if (btn && !btn.dataset.wired) {
      btn.dataset.wired = '1';
      btn.addEventListener('click', function () { open(); });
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
