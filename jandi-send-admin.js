/* 잔디 발송관리 — 부가기능 ▾ › 잔디 발송관리 (관리자 모드에서만 열린다).
   · 발송 이력은 따로 저장하지 않는다. 업체마다 남아 있는 마지막 발송 상태만 모아 보여 준다(jandi-send-admin-core.js).
   · 발송 내용 보기·미리보기는 지금 업체 정보로 만든 문구다. 과거에 실제로 나간 문구가 아니다.
   · 재발송: 실패는 바로, 확인 필요는 확인 후에만. 성공한 건은 재발송 대상이 아니다.
   · 수동 발송: 같은 유형이 이미 성공했으면 막는다(의도하지 않은 중복 방지).
   · 웹훅 주소·토큰은 화면에 나오지 않는다. 토픽은 이름만 보여 준다. */
(function () {
  'use strict';

  var CORE = function () { return window.SHIN2_JANDI_ADMIN_CORE; };
  var BR = function () { return window.SHIN2_JANDI_ADMIN_BRIDGE; };
  var state = { from: '', to: '', q: '', type: 'all', status: 'all', manualCompany: '', manualType: 'newCompany', preview: null };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function typeOpt(v, label) { return '<option value="' + v + '">' + label + '</option>'; }

  function toast(msg) {
    if (typeof window.showPhoneReqToast === 'function') window.showPhoneReqToast(msg);
  }

  function allRows() {
    var b = BR();
    if (!b) return [];
    return CORE().buildRows(b.companies());
  }

  function statusPill(r) {
    return '<span class="jsa-pill jsa-st-' + esc(r.status) + '">' + esc(r.statusLabel) + '</span>';
  }

  function summaryHtml(rows) {
    var s = CORE().summarize(rows);
    var card = function (label, val, cls) {
      return '<div class="jsa-stat ' + cls + '"><div class="jsa-stat-label">' + label + '</div><div class="jsa-stat-val">' + val + '</div></div>';
    };
    return '<div class="jsa-stats">' +
      card('전체 발송 건수', s.total, '') +
      card('발송 성공', s.sent, 'is-ok') +
      card('발송 실패', s.failed, 'is-fail') +
      card('발송 대기(확인 필요)', s.pending, 'is-wait') +
      '</div>';
  }

  function settingsHtml() {
    var auto = window.SHIN2_JANDI_AUTO;
    var on = function (k) { return auto ? auto.isOn(k) : true; };
    return '<div class="jsa-section">' +
      '<div class="jsa-section-title">발송 설정</div>' +
      '<label class="jsa-toggle"><input type="checkbox" data-jsa-auto="newCompany"' + (on('newCompany') ? ' checked' : '') + ' /> 신규 업체 최초 등록 자동 발송 <span class="jsa-muted">· 토픽: 신규 업체 전용</span></label>' +
      '<label class="jsa-toggle"><input type="checkbox" data-jsa-auto="mou"' + (on('mou') ? ' checked' : '') + ' /> MOU 체결 완료 자동 발송 <span class="jsa-muted">· 토픽: 기존 MOU 체결</span></label>' +
      '<div class="jsa-muted">고객정보 수정 알림은 수정 화면의 체크박스를 켠 경우에만 보냅니다. 이 설정은 이 기기(브라우저)에만 저장됩니다.</div>' +
      '</div>';
  }

  function filterHtml() {
    return '<div class="jsa-section">' +
      '<div class="jsa-section-title">조회</div>' +
      '<div class="jsa-filters">' +
      '<label>기간 <input type="date" data-jsa-f="from" value="' + esc(state.from) + '" /> ~ <input type="date" data-jsa-f="to" value="' + esc(state.to) + '" /></label>' +
      '<label>업체명 <input type="search" data-jsa-f="q" value="' + esc(state.q) + '" placeholder="업체명 검색" /></label>' +
      '<label>발송 유형 <select data-jsa-f="type">' +
        typeOpt('all', '전체') + typeOpt('mou', 'MOU 체결') + typeOpt('newCompany', '신규 업체 등록') + typeOpt('customerUpdate', '고객정보 수정') +
      '</select></label>' +
      '<label>발송 상태 <select data-jsa-f="status">' +
        typeOpt('all', '전체') + typeOpt('sent', '발송 완료') + typeOpt('failed', '발송 실패') + typeOpt('unknown', '확인 필요') +
      '</select></label>' +
      '</div></div>';
  }

  function tableHtml(rows) {
    var shown = rows.slice(0, 200);
    var body = shown.map(function (r, i) {
      var pol = CORE().resendPolicy(r);
      var resend = pol.can
        ? '<button type="button" class="co-text-action" data-jsa-resend="' + i + '">재발송</button>'
        : '<span class="jsa-muted">-</span>';
      return '<tr>' +
        '<td>' + esc(fmtTime(r.at)) + '</td>' +
        '<td><a href="#" class="jsa-link" data-jsa-open="' + esc(r.companyId) + '">' + esc(r.companyName) + '</a></td>' +
        '<td>' + esc(r.b2bCode || '-') + '</td>' +
        '<td>' + esc(r.typeLabel) + '</td>' +
        '<td>' + esc(r.topic) + '</td>' +
        '<td>' + statusPill(r) + (r.errorCode ? ' <span class="jsa-muted">' + esc(r.errorCode) + '</span>' : '') + '</td>' +
        '<td><button type="button" class="co-text-action" data-jsa-view="' + i + '">내용 보기</button></td>' +
        '<td>' + resend + '</td>' +
        '</tr>';
    }).join('');
    var note = rows.length > shown.length ? '<div class="jsa-muted">최근 ' + shown.length + '건만 표시합니다(전체 ' + rows.length + '건). 조건으로 좁혀 보세요.</div>' : '';
    if (!rows.length) return '<div class="jsa-muted">조건에 맞는 발송 기록이 없습니다.</div>';
    return note + '<div class="jsa-table-wrap"><table class="jsa-table"><thead><tr>' +
      '<th>발송일시</th><th>업체명</th><th>B2B 코드</th><th>발송 유형</th><th>발송 대상 토픽</th><th>발송 상태</th><th>발송 내용</th><th>재발송</th>' +
      '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  function manualHtml(companies) {
    var opts = companies.map(function (co) {
      return '<option value="' + esc(co.id) + '"' + (co.id === state.manualCompany ? ' selected' : '') + '>' + esc(co.name) + (co.code ? ' (' + esc(co.code) + ')' : '') + '</option>';
    }).join('');
    return '<div class="jsa-section">' +
      '<div class="jsa-section-title">수동 발송</div>' +
      '<div class="jsa-filters">' +
      '<label>업체 <select data-jsa-m="company"><option value="">업체 선택</option>' + opts + '</select></label>' +
      '<label>발송 유형 <select data-jsa-m="type">' +
        '<option value="newCompany"' + (state.manualType === 'newCompany' ? ' selected' : '') + '>신규 업체 등록 (신규 업체 전용 토픽)</option>' +
        '<option value="mou"' + (state.manualType === 'mou' ? ' selected' : '') + '>MOU 체결 완료 (기존 MOU 토픽)</option>' +
      '</select></label>' +
      '<button type="button" class="btn-secondary-action" data-jsa-manual-preview="1">미리보기</button>' +
      '</div>' +
      (state.preview && state.preview.kind === 'manual' ? previewBox(state.preview) : '') +
      '</div>';
  }

  function previewBox(p) {
    var actions = p.manual
      ? '<div class="jsa-actions"><button type="button" class="btn-primary-action" data-jsa-manual-send="1">이 내용으로 수동 발송</button></div>'
      : '';
    return '<div class="jsa-preview">' +
      '<div class="jsa-muted">' + esc(p.note) + '</div>' +
      '<div class="jsa-muted">발송 대상: ' + esc(p.topic) + '</div>' +
      '<pre class="jsa-pre">' + esc(p.text) + '</pre>' + actions + '</div>';
  }

  function render() {
    var ov = document.getElementById('jsaOverlay');
    if (!ov) return;
    var rows = allRows();
    var filtered = CORE().filterRows(rows, state);
    var companies = (BR() ? BR().companies() : []).filter(function (c) { return c && !c.deletedAt; })
      .sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ko'); });
    var body = ov.querySelector('.jsa-body');
    body.innerHTML = settingsHtml() + summaryHtml(rows) + filterHtml() +
      '<div class="jsa-section"><div class="jsa-section-title">발송 목록</div>' + tableHtml(filtered) +
      (state.preview && state.preview.kind === 'view' ? previewBox(state.preview) : '') + '</div>' +
      manualHtml(companies);
    // 필터 select 현재 값 반영
    body.querySelectorAll('select[data-jsa-f]').forEach(function (s) { s.value = state[s.getAttribute('data-jsa-f')]; });
  }

  function reloadRowsAfter(promise, label) {
    return promise.then(function (r) {
      var text = r && r.ok ? label + ' 발송 완료' : (r && r.status === 'in_progress' ? '이미 보내는 중입니다' : (r && r.status === 'skipped' ? '자동 발송이 꺼져 있습니다' : label + ' 발송 실패 · 확인 후 다시 시도할 수 있습니다'));
      toast(text);
      // 실패 이유를 팝업으로 바로 보여 준다(토스트는 금방 사라져서 원인을 알 수 없었다).
      if (r && !r.ok && r.status !== 'in_progress' && r.status !== 'skipped') {
        window.alert(label + ' 발송 실패\n\n실패 이유 코드: ' + (r.code || '없음') + '\n상태: ' + (r.status || '없음'));
      } else if (r && r.ok) {
        window.alert(label + ' 발송 완료\n\n상태: ' + (r.status || '') + (r.sentAt ? '\n시각: ' + r.sentAt : ''));
      }
      state.preview = null;
      render();
      return r;
    }).catch(function (e) {
      // 발송 과정에서 예외가 나면 여기로 온다. 아무 말 없이 멈추지 않도록 팝업으로 알린다.
      window.alert(label + ' 발송 중 오류가 났습니다\n\n' + (e && e.message ? e.message : String(e)));
      return { ok: false, status: 'failed', code: 'EXCEPTION' };
    });
  }

  function doResend(row) {
    var pol = CORE().resendPolicy(row);
    if (!pol.can) return;
    if (pol.confirm && !window.confirm('발송 여부가 확인되지 않은 건입니다.\n이미 잔디에 도착했다면 같은 내용이 두 번 보일 수 있습니다.\n그래도 다시 보낼까요?')) return;
    var b = BR();
    if (!b) return;
    if (row.type === 'mou') reloadRowsAfter(b.notifyMouConfirmed(row.companyId, 'retry'), 'MOU 체결 알림');
    else if (row.type === 'newCompany') reloadRowsAfter(b.notifyNewCompany(row.companyId, 'retry'), '신규 업체 등록 알림');
    else if (row.type === 'customerUpdate') {
      var n = row.notice || {};
      reloadRowsAfter(b.notifyCustomerUpdate(row.companyId, n.changes || [], n.eventId, 'retry'), '고객정보 변경 알림');
    }
  }

  function doManualPreview() {
    var b = BR();
    if (!b) return;
    if (!state.manualCompany) { toast('업체를 먼저 고르세요'); return; }
    var co = b.companies().filter(function (c) { return c.id === state.manualCompany; })[0];
    if (!co) { toast('업체를 찾지 못했습니다'); return; }
    var latest = {
      mou: co.jandiMouNotice, newCompany: co.jandiNewCompanyNotice
    };
    var check = CORE().canManualSend(latest, state.manualType);
    if (state.manualType === 'mou' && !b.mouConfirmed(co)) { check = { ok: false, reason: 'MOU 체결이 확정된 업체만 보낼 수 있습니다.' }; }
    if (!check.ok) { toast(check.reason); return; }
    state.preview = {
      kind: 'manual', manual: true, companyId: co.id, type: state.manualType,
      topic: state.manualType === 'newCompany' ? '신규 업체 전용 토픽' : '기존 MOU 체결 토픽',
      note: co.name + ' · 지금 업체 정보로 만든 문구입니다. 보내기 전에 확인하세요.',
      text: b.previewText(co.id, state.manualType, [])
    };
    render();
  }

  function doManualSend() {
    var p = state.preview;
    var b = BR();
    if (!p || !p.manual || !b) return;
    if (!window.confirm('이 내용을 잔디 "' + p.topic + '"로 보낼까요?\n한 번 보내면 되돌릴 수 없습니다.')) return;
    if (p.type === 'mou') reloadRowsAfter(b.notifyMouConfirmed(p.companyId, 'manual'), 'MOU 체결 알림');
    else reloadRowsAfter(b.notifyNewCompany(p.companyId, 'manual'), '신규 업체 등록 알림');
  }

  function doView(row) {
    var b = BR();
    if (!b) return;
    state.preview = {
      kind: 'view', manual: false, topic: row.topic,
      note: row.companyName + ' · ' + row.typeLabel + ' · 저장된 발송 내용이 아니라 지금 업체 정보로 만든 미리보기입니다.',
      text: b.previewText(row.companyId, row.type, row.notice && row.notice.changes)
    };
    render();
  }

  // opts.companyId / opts.name 이 있으면 이 업체로 좁혀서 연다(고객카드의 [잔디 발송] 칩).
  function open(opts) {
    if (!window.crmAdminOk || !window.crmAdminOk('잔디 발송관리')) return;
    if (!CORE() || !BR()) { toast('잔디 발송관리를 불러오지 못했습니다'); return; }
    var ov = document.getElementById('jsaOverlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'jsaOverlay';
      ov.className = 'pi-overlay jsa-overlay';
      ov.innerHTML = '<div class="pi-panel jsa-panel" role="dialog" aria-modal="true" aria-label="잔디 발송관리">' +
        '<div class="pi-head"><div class="pi-title">잔디 발송관리</div>' +
        '<button type="button" class="chart-close-btn" id="jsaClose" aria-label="닫기">&times;</button></div>' +
        '<div class="pi-body jsa-body"></div></div>';
      document.body.appendChild(ov);
      ov.addEventListener('click', onClick);
      ov.addEventListener('change', onChange);
      ov.addEventListener('input', onInput);
      ov.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    }
    if (opts && opts.companyId) {
      state.manualCompany = opts.companyId;
      state.manualType = 'mou';
      state.q = opts.name || '';
    }
    state.preview = null;
    render();
  }

  function close() {
    var ov = document.getElementById('jsaOverlay');
    if (ov) ov.remove();
  }

  function onClick(e) {
    if (e.target === e.currentTarget || e.target.id === 'jsaClose') { close(); return; }
    var t = e.target.closest('[data-jsa-open],[data-jsa-view],[data-jsa-resend],[data-jsa-manual-preview],[data-jsa-manual-send]');
    if (!t) return;
    e.preventDefault();
    var rows = allRows();
    var filtered = CORE().filterRows(rows, state);
    if (t.hasAttribute('data-jsa-open')) {
      var id = t.getAttribute('data-jsa-open');
      close();
      if (BR()) BR().openCard(id);
    } else if (t.hasAttribute('data-jsa-view')) {
      doView(filtered[Number(t.getAttribute('data-jsa-view'))]);
    } else if (t.hasAttribute('data-jsa-resend')) {
      doResend(filtered[Number(t.getAttribute('data-jsa-resend'))]);
    } else if (t.hasAttribute('data-jsa-manual-preview')) {
      doManualPreview();
    } else if (t.hasAttribute('data-jsa-manual-send')) {
      doManualSend();
    }
  }

  function onChange(e) {
    var el = e.target;
    if (el.hasAttribute('data-jsa-auto')) {
      if (window.SHIN2_JANDI_AUTO) window.SHIN2_JANDI_AUTO.set(el.getAttribute('data-jsa-auto'), el.checked);
      toast('자동 발송 설정을 저장했습니다');
      return;
    }
    if (el.hasAttribute('data-jsa-f')) {
      state[el.getAttribute('data-jsa-f')] = el.value;
      state.preview = state.preview && state.preview.kind === 'view' ? null : state.preview;
      render();
      return;
    }
    if (el.getAttribute('data-jsa-m') === 'company') { state.manualCompany = el.value; state.preview = null; render(); }
    if (el.getAttribute('data-jsa-m') === 'type') { state.manualType = el.value; state.preview = null; render(); }
  }

  function onInput(e) {
    var el = e.target;
    if (el.getAttribute('data-jsa-f') === 'q') { state.q = el.value; render(); keepFocus('q'); }
  }

  function keepFocus(name) {
    var el = document.querySelector('#jsaOverlay [data-jsa-f="' + name + '"]');
    if (el) { el.focus(); var v = el.value; el.value = ''; el.value = v; }
  }

  // 부가기능 패널의 메뉴 항목 연결
  function wire() {
    var btn = document.getElementById('crmAddonJandi');
    if (!btn || btn.dataset.wired) return;
    btn.dataset.wired = '1';
    btn.addEventListener('click', function () {
      var p = document.getElementById('crmAddonsPanel');
      var b = document.getElementById('crmAddonsBtn');
      if (p) p.hidden = true;
      if (b) b.setAttribute('aria-expanded', 'false');
      open();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();

  window.SHIN2_JANDI_ADMIN = {
    open: function () { open(); },
    openForCompany: function (id, name) { open({ companyId: id, name: name }); },
    close: close
  };
})();
