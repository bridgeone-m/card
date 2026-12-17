/* 찾아가는 세미나 — 방문·참석, 파트너스 앱 지원, 후속 조치 (순수 함수).
 * 브라우저에서는 window.SeminarVisit, Node 테스트에서는 module.exports 로 쓴다.
 *
 * 원칙
 *  - 참석 기록은 활동(L2·L3)으로 집계하지 않는다. countsAsActivity 는 항상 false 이고 어떤 입력으로도 바뀌지 않는다.
 *  - 참석자 이름과 직급은 개인정보다. 이 모듈은 형식만 검증하고 저장하지 않는다. 저장은 호출측 저장소가 한다.
 *  - 기한 초과는 저장된 값이 아니라 기준일(today)과 기한을 비교해 매번 계산한다.
 *  - 시계, 네트워크, DOM, 난수를 쓰지 않는다. 기준일은 인자로 받는다.
 *  - 미확인 값은 "확인 안 함"으로 남긴다. 확인되지 않은 업체를 참석 또는 완료로 바꾸지 않는다.
 */
(function (root) {
  'use strict';

  var ATTENDANCE = ['참석', '미참석', '미확정'];
  var INSTALLED = ['yes', 'no', 'unknown'];
  var FOLLOW_STATUS = ['진행 전', '진행 중', '완료', '보류'];
  var FOLLOW_STATE = { OVERDUE: '기한 초과', DONE: '완료', HOLD: '보류', OPEN: '진행' };
  var MAX_ATTENDEES = 10;
  var MAX_NOTE = 500;
  var ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function isDate(s) {
    if (!ISO_DATE.test(str(s))) return false;
    var d = new Date(str(s) + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === str(s);
  }
  function tri(v) { return v === true ? true : v === false ? false : null; }
  function actorOf(actor) { return str(actor && (actor.label || actor.name)) || '담당자'; }

  /* ---- 방문·참석 */

  function validateVisit(input) {
    var v = input || {};
    if (!str(v.seminarId)) return 'seminarId 가 없습니다';
    if (!str(v.companyId)) return 'companyId 가 없습니다';
    if (!isDate(v.visitDate)) return '방문일은 YYYY-MM-DD 형식이어야 합니다';
    if (ATTENDANCE.indexOf(v.attendance) < 0) return '참석 상태는 참석, 미참석, 미확정 중 하나여야 합니다';
    var att = Array.isArray(v.attendees) ? v.attendees : [];
    if (att.length > MAX_ATTENDEES) return '참석자는 최대 ' + MAX_ATTENDEES + '명입니다';
    for (var i = 0; i < att.length; i++) {
      if (!str(att[i] && att[i].name)) return '참석자 ' + (i + 1) + '의 이름이 없습니다';
    }
    if (v.attendance === '참석' && att.length === 0) return '참석으로 기록하려면 실제 참석자 이름과 직급이 필요합니다';
    if (v.attendance === '참석') {
      for (var j = 0; j < att.length; j++) {
        if (!str(att[j].rank)) return '참석자 ' + (j + 1) + '의 직급이 없습니다';
      }
    }
    if (v.attendance === '미참석' && !str(v.absentReason)) return '미참석 사유가 필요합니다';
    if (v.executiveAttended !== undefined && v.executiveAttended !== null && typeof v.executiveAttended !== 'boolean') {
      return '대표·주요 의사결정권자 참석 여부는 예, 아니오, 확인 안 함 중 하나여야 합니다';
    }
    if (str(v.note).length > MAX_NOTE) return '메모는 ' + MAX_NOTE + '자 이하여야 합니다';
    return null;
  }

  function buildVisit(input, actor) {
    var v = input || {};
    var att = (Array.isArray(v.attendees) ? v.attendees : []).slice(0, MAX_ATTENDEES).map(function (a) {
      return { name: str(a && a.name), rank: str(a && a.rank) };
    });
    return {
      id: str(v.id),
      seminarId: str(v.seminarId),
      companyId: str(v.companyId),
      visitDate: str(v.visitDate),
      attendance: str(v.attendance),
      executiveAttended: tri(v.executiveAttended),
      attendees: att,
      absentReason: str(v.absentReason),
      keyMessageDelivered: tri(v.keyMessageDelivered),
      revisitNeeded: tri(v.revisitNeeded),
      note: str(v.note).slice(0, MAX_NOTE),
      countsAsActivity: false,   // 참석 기록은 L2·L3 활동이 아니다. 항상 false.
      recordedBy: actorOf(actor)
    };
  }

  // 같은 세미나에서 같은 업체의 방문 기록은 하나만 둔다. 같은 id 는 수정이므로 중복이 아니다.
  function findDuplicateVisit(rows, input) {
    var v = input || {};
    var hit = (rows || []).filter(function (r) {
      return String(r.seminarId) === str(v.seminarId) && String(r.companyId) === str(v.companyId) && String(r.id) !== str(v.id);
    });
    return hit.length ? hit[0] : null;
  }

  /* ---- 파트너스 앱 지원 */

  function appComplete(rec) {
    return rec.installed === 'yes' && rec.loginOk === true && rec.normalAccess === true;
  }

  function validateAppSupport(input) {
    var v = input || {};
    if (!str(v.seminarId)) return 'seminarId 가 없습니다';
    if (!str(v.companyId)) return 'companyId 가 없습니다';
    if (!isDate(v.supportDate)) return '지원일은 YYYY-MM-DD 형식이어야 합니다';
    if (INSTALLED.indexOf(v.installed) < 0) return '설치 여부는 yes, no, unknown 중 하나여야 합니다';
    if (v.loginOk !== undefined && v.loginOk !== null && typeof v.loginOk !== 'boolean') return '로그인 여부 형식이 올바르지 않습니다';
    if (v.normalAccess !== undefined && v.normalAccess !== null && typeof v.normalAccess !== 'boolean') return '정상 접속 확인 형식이 올바르지 않습니다';
    var rec = buildAppSupport(v, null);
    if (!appComplete(rec) && !str(v.incompleteReason)) return '미완료 상태에는 미완료 사유가 필요합니다';
    return null;
  }

  function buildAppSupport(input, actor) {
    var v = input || {};
    return {
      id: str(v.id),
      seminarId: str(v.seminarId),
      companyId: str(v.companyId),
      supportDate: str(v.supportDate),
      installed: str(v.installed),
      loginOk: tri(v.loginOk),
      onsiteInstall: tri(v.onsiteInstall),
      onsiteLogin: tri(v.onsiteLogin),
      normalAccess: tri(v.normalAccess),
      incompleteReason: str(v.incompleteReason),
      needsMoreSupport: tri(v.needsMoreSupport),
      recordedBy: actorOf(actor)
    };
  }

  // 완료는 설치 됨, 로그인 됨, 정상 접속 확인이 모두 참일 때만이다. 하나라도 모르면 "확인 안 함"이다.
  function appStatus(rec) {
    if (appComplete(rec)) return '정상 접속 확인';
    if (rec.installed === 'unknown' || rec.loginOk === null || rec.normalAccess === null) return '확인 안 함';
    return '미완료';
  }

  /* ---- 후속 조치 */

  function validateFollowUp(input) {
    var v = input || {};
    if (!str(v.seminarId)) return 'seminarId 가 없습니다';
    if (!str(v.companyId)) return 'companyId 가 없습니다';
    if (!str(v.request)) return '업체별 요청사항이 없습니다';
    if (!str(v.owner)) return '처리 담당자가 없습니다';
    if (!isDate(v.dueDate)) return '처리 기한은 YYYY-MM-DD 형식이어야 합니다';
    if (FOLLOW_STATUS.indexOf(v.status) < 0) return '진행 상태가 올바르지 않습니다';
    if (v.status === '완료' && !str(v.result)) return '완료하려면 완료 결과를 적어야 합니다';
    return null;
  }

  function buildFollowUp(input, actor) {
    var v = input || {};
    return {
      id: str(v.id),
      seminarId: str(v.seminarId),
      companyId: str(v.companyId),
      request: str(v.request),
      owner: str(v.owner),
      dueDate: str(v.dueDate),
      status: str(v.status) || '진행 전',
      result: str(v.result),
      recordedBy: actorOf(actor)
    };
  }

  // 상태는 저장된 status 와 기준일(today)로 계산한다. 완료와 보류는 기한 초과로 바뀌지 않는다.
  function followUpState(rec, today) {
    if (rec.status === '완료') return FOLLOW_STATE.DONE;
    if (rec.status === '보류') return FOLLOW_STATE.HOLD;
    if (isDate(rec.dueDate) && isDate(today) && rec.dueDate < today) return FOLLOW_STATE.OVERDUE;
    return FOLLOW_STATE.OPEN;
  }

  function summarizeFollowUps(rows, today) {
    var out = { total: 0, open: 0, overdue: 0, hold: 0, done: 0 };
    (rows || []).forEach(function (r) {
      out.total += 1;
      var s = followUpState(r, today);
      if (s === FOLLOW_STATE.DONE) out.done += 1;
      else if (s === FOLLOW_STATE.HOLD) out.hold += 1;
      else if (s === FOLLOW_STATE.OVERDUE) out.overdue += 1;
      else out.open += 1;
    });
    return out;
  }

  var api = {
    ATTENDANCE: ATTENDANCE,
    INSTALLED: INSTALLED,
    FOLLOW_STATUS: FOLLOW_STATUS,
    FOLLOW_STATE: FOLLOW_STATE,
    MAX_ATTENDEES: MAX_ATTENDEES,
    validateVisit: validateVisit,
    buildVisit: buildVisit,
    findDuplicateVisit: findDuplicateVisit,
    validateAppSupport: validateAppSupport,
    buildAppSupport: buildAppSupport,
    appStatus: appStatus,
    validateFollowUp: validateFollowUp,
    buildFollowUp: buildFollowUp,
    followUpState: followUpState,
    summarizeFollowUps: summarizeFollowUps
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarVisit = api;
})(typeof window !== 'undefined' ? window : globalThis);
