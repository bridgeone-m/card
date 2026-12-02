/* 부가기능 ▾ 드롭다운 — 협력사 지도(팝업) · 월말실적정리(틀)
   · 드롭다운 열고 닫기, 바깥을 누르면 닫기, Esc 로 닫기.
   · 협력사 지도는 기존 지도 팝업(window.SHIN2_OPEN_MAP_POPUP)을 그대로 연다. 지도 기능은 바꾸지 않았다.
   · 월말실적정리는 monthly-results.js 의 MonthlyResultsTab.open 을 그대로 쓴다. */
(function(){
  'use strict';
  var btn, panel;
  function setOpen(on){
    if(!panel || !btn) return;
    panel.hidden = !on;
    btn.setAttribute('aria-expanded', on ? 'true' : 'false');
    btn.classList.toggle('is-open', on);
  }
  function wire(){
    btn = document.getElementById('crmAddonsBtn');
    panel = document.getElementById('crmAddonsPanel');
    if(!btn || !panel || btn.dataset.wired) return;
    btn.dataset.wired = '1';
    btn.addEventListener('click', function(e){ e.stopPropagation(); setOpen(panel.hidden); });
    var mapBtn = document.getElementById('crmAddonMap');
    if(mapBtn) mapBtn.addEventListener('click', function(){
      setOpen(false);
      if(typeof window.SHIN2_OPEN_MAP_POPUP === 'function') window.SHIN2_OPEN_MAP_POPUP();
    });
    document.addEventListener('click', function(e){
      if(panel.hidden) return;
      var wrap = document.getElementById('crmAddonsWrap');
      if(wrap && !wrap.contains(e.target)) setOpen(false);
    });
    document.addEventListener('keydown', function(e){ if(e.key === 'Escape' && !panel.hidden) setOpen(false); });
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
})();
