/* 월말실적정리 탭 — 「POUR 공사실적 검색기」(월말실적정리 페이지)를 고객관리카드 안에서 연다.
   · 화면은 monthly-results/index.html (원본 페이지를 수정 없이 복사한 것)을 카드 안에 틀(iframe)로 붙인다.
     원본 위치: https://hansol941201.github.io/wolmal-siljeok/search/ — 원본이 바뀌면 이 복사본을 다시 받아 덮어쓴다.
   · 카드의 [실적 Excel 업로드]로 고른 파일을 feedWorkbook() 으로 이 화면에도 같이 넣는다(한 번 올리면 두 곳에 반영).
   · 엑셀은 이 컴퓨터 브라우저 안에서만 읽는다(외부 전송 없음). 고객 데이터는 이 틀에 전달하지 않는다.
   · 틀에는 sandbox 를 걸어 카드 주소로 이동하지 못하게 한다(파일 선택·내려받기·인쇄만 허용).
   · 계약서 발송 탭(contract-esign.js)과 같은 방식: 탭 버튼을 이 파일이 붙이고, 다른 탭을 누르면 닫힌다. */
(function(){
  'use strict';
  var SRC = 'monthly-results/index.html';
  var LABEL = '월말실적정리';
  var prevActive = null;
  var ready = null;   // 틀이 열리고 원본 화면 준비가 끝나면 해결되는 약속

  function tabs(){ return Array.prototype.slice.call(document.querySelectorAll('#crmTopTabs .top-tab,.gnav-drawer-menu .gnav-drawer-item')); }
  function panel(){ return document.getElementById('monthlyResultsView'); }
  function place(el){
    var header = document.querySelector('header.gnav');
    el.style.top = Math.max(0, header ? header.getBoundingClientRect().bottom : 0) + 'px';
  }
  function build(){
    var el = document.createElement('section');
    el.id = 'monthlyResultsView';
    el.className = 'mres-view is-off';
    el.setAttribute('aria-label', LABEL);
    var busy = document.createElement('div');
    busy.className = 'mres-busy';
    busy.textContent = '월말실적정리 화면을 불러오는 중…';
    var frame = document.createElement('iframe');
    frame.className = 'mres-frame';
    frame.title = LABEL;
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.addEventListener('load', function(){ busy.hidden = true; });
    el.appendChild(busy);
    el.appendChild(frame);
    document.body.appendChild(el);
    return el;
  }
  // 틀을 만들고(처음 한 번) 원본 화면이 저장해 둔 자료를 되살리는 일까지 끝나기를 기다린다.
  function ensureFrame(){
    var el = panel() || build();
    var frame = el.querySelector('iframe');
    if(!ready){
      ready = new Promise(function(resolve, reject){
        var started = Date.now();
        function check(){
          var w = frame.contentWindow, d = null;
          try{ d = w && w.document; }catch(e){ d = null; }
          var overlay = d && d.getElementById('busyOverlay');
          if(d && d.readyState === 'complete' && typeof w.handleWorkbookChosen === 'function' && overlay && !/visible/.test(overlay.className)) return resolve(frame);
          if(Date.now() - started > 30000) return reject(new Error('월말실적정리 화면을 준비하지 못했습니다.'));
          setTimeout(check, 150);
        }
        frame.addEventListener('load', function(){ setTimeout(check, 50); }, { once:true });
      });
      ready.catch(function(){ ready = null; });
      frame.setAttribute('src', SRC);
    }
    return ready;
  }
  // 카드에서 고른 실적 엑셀을 월말실적정리 화면에도 넣는다. 성공하면 true.
  function feedWorkbook(file){
    if(!file) return Promise.resolve(false);
    return ensureFrame().then(function(frame){
      var w = frame.contentWindow, original = w.confirm;
      // 원본은 "저장된 Excel 데이터를 새 파일로 교체하시겠습니까?"를 묻는다. 카드에서 올린 것이 곧 교체 의사다.
      w.confirm = function(){ return true; };
      try{ w.handleWorkbookChosen(file); } finally { w.confirm = original; }
      return true;
    });
  }
  function open(){
    ensureFrame().catch(function(){});
    var el = panel();
    var all = tabs();
    if(!document.body.classList.contains('mres-on')) prevActive = all.filter(function(b){ return b.classList.contains('is-active') && !b.dataset.mresTab; });
    all.forEach(function(b){ b.classList.toggle('is-active', !!b.dataset.mresTab); });
    document.body.classList.add('mres-on');
    el.classList.remove('is-off');
    place(el);
  }
  function close(restore){
    var el = panel();
    if(el) el.classList.add('is-off');           // 틀은 남겨 둔다 — 다시 열 때 하던 작업이 그대로 보인다
    if(!document.body.classList.contains('mres-on')) return;
    document.body.classList.remove('mres-on');
    document.querySelectorAll('[data-mres-tab]').forEach(function(b){ b.classList.remove('is-active'); });
    if(restore && prevActive) prevActive.forEach(function(b){ b.classList.add('is-active'); });
  }
  function install(){
    var nav = document.getElementById('crmTopTabs');
    if(!nav || document.getElementById('crmTabMonthlyResults')) return;
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'top-tab'; btn.id = 'crmTabMonthlyResults'; btn.dataset.mresTab = '1';
    btn.textContent = LABEL;
    btn.addEventListener('click', function(){ if(!panel()) build(); open(); });
    nav.appendChild(btn);
    var drawer = document.querySelector('.gnav-drawer-menu');
    if(drawer){
      var item = document.createElement('button');
      item.type = 'button'; item.className = 'gnav-drawer-item'; item.id = 'gnavDrawerTabMonthlyResults'; item.dataset.mresTab = '1';
      item.textContent = LABEL;
      item.addEventListener('click', function(){ var c = document.getElementById('gnavDrawerCloseBtn'); if(c) c.click(); if(!panel()) build(); open(); });
      drawer.appendChild(item);
    }
    // 다른 탭·메뉴를 누르면 닫는다(그 탭의 원래 동작은 그대로 실행된다).
    document.addEventListener('click', function(e){
      var t = e.target.closest && e.target.closest('#crmTopTabs .top-tab,.gnav-drawer-menu .gnav-drawer-item');
      if(t && !t.dataset.mresTab) close(false);
    }, true);
    window.addEventListener('resize', function(){ var el = panel(); if(el && !el.classList.contains('is-off')) place(el); });
  }
  window.MonthlyResultsTab = { open: open, close: close, feedWorkbook: feedWorkbook };
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
})();
