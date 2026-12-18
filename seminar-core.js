/* 찾아가는 세미나 — 순수 데이터 로직 (화면·네트워크·저장소 없음).
 * 브라우저에서는 window.SeminarCore, Node 테스트에서는 module.exports 로 쓴다.
 *
 * 범위(2단계 승인 기준):
 *  - 연도별 세미나 생성, 운영 기획 복제(기획 정보만), 운영 상태
 *  - 전체 협약사 명단을 대상 업체로 불러오기(고유번호 기준, 중복 없음, 해지 업체는 삭제하지 않고 "대기")
 *  - 대상 업체의 상태 5종(대상 여부·질문서·일정·참석·경영진 참석) 분리 관리
 *  - 연도별 참여 담당자 추가·제외, 참여 가능 기간, 배정 제외일 직접 설정
 *  - 모든 변경을 변경 이력으로 남김. 과거 연도 데이터는 덮어쓰지 않음
 *  - 구글시트 행 변환(세미나_기획·대상업체·참여인원·변경이력 탭)
 *
 * 하지 않는 것: 직원 기존 일정 연동, 자동배정 알고리즘, 메일 발송, 외부 경로 API.
 */
(function (root) {
  'use strict';

  var TABS = {
    plan: {
      key: 'seminar-plan', name: '세미나_기획', idField: '기록ID',
      headers: ['기록ID', '세미나ID', '연도', '세미나명', '시작일', '종료일', '운영상태', '운영정책메모', '기본방문시작', '기본방문종료', '세미나소요분', '개인별하루최대', '복제원본ID', '생성일시', '수정일시', '생성자', '수정자', '데이터버전']
    },
    targets: {
      key: 'seminar-targets', name: '세미나_대상업체', idField: '기록ID',
      headers: ['기록ID', '세미나ID', '연도', '업체고유번호', 'B2B코드', '업체명_스냅샷', '지역_스냅샷', '대상여부', '제외사유', '질문서상태', '일정상태', '참석상태', '경영진참석', '추가일시', '수정일시', '생성자', '수정자', '데이터버전']
    },
    staff: {
      key: 'seminar-staff', name: '세미나_참여인원', idField: '기록ID',
      headers: ['기록ID', '세미나ID', '연도', '담당자ID', '담당자명', '참여여부', '참여가능시작일', '참여가능종료일', '배정제외일', '생성일시', '수정일시', '생성자', '수정자', '데이터버전']
    },
    history: {
      key: 'seminar-history', name: '세미나_변경이력', idField: '기록ID',
      headers: ['기록ID', '세미나ID', '연도', '대상구분', '대상ID', '작업', '변경전', '변경후', '사유', '변경자', '변경시각']
    }
  };

  var DECISIONS = ['진행 대상', '제외', '대기'];
  var QUESTION_STATUS = ['미발송', '발송', '미회신', '회신 완료', '확인 필요'];
  var SCHEDULE_STATUS = ['미배정', '배정 제안', '검증 필요', '승인 대기', '확정', '변경 요청', '취소'];
  var ATTEND_STATUS = ['참석', '미참석', '방문 예정', '보류', '미확정'];
  var EXEC_STATUS = ['참석 예정', '실제 참석', '불참', '확인 필요'];
  var SEMINAR_STATUS = ['준비 중', '진행 중', '종료', '아카이브'];
  var STAFF_STATUS = ['참여', '제외'];
  var DATA_VERSION = 1;

  var TARGET_FIELDS = {
    '대상여부': DECISIONS,
    '질문서상태': QUESTION_STATUS,
    '일정상태': SCHEDULE_STATUS,
    '참석상태': ATTEND_STATUS,
    '경영진참석': EXEC_STATUS
  };
  var TARGET_DEFAULTS = {
    '대상여부': '진행 대상', '질문서상태': '미발송', '일정상태': '미배정',
    '참석상태': '미확정', '경영진참석': '확인 필요'
  };
  var SYNC_FLAG_PREFIX = '협약 조건 변경 감지';

  // ---------- 작은 유틸 ----------
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function isIsoDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(s));
    if (!m) return false;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  }
  function isHHMM(s) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(str(s)); }
  function toMs(now) { var t = now instanceof Date ? now.getTime() : Date.parse(str(now)); return isNaN(t) ? Date.now() : t; }
  function nowIso(now) { return new Date(toMs(now)).toISOString(); }
  function idPart(now, rnd) {
    var r = typeof rnd === 'function' ? rnd() : Math.random();
    return toMs(now).toString(36) + Math.floor(r * 1e6).toString(36);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function actorName(actor) { return str(actor && (actor.label || actor.name)) || '담당자'; }
  function sortedUniqueDates(list) {
    var seen = {}, out = [];
    (list || []).forEach(function (d) { d = str(d); if (isIsoDate(d) && !seen[d]) { seen[d] = 1; out.push(d); } });
    return out.sort();
  }
  function parseDates(csv) { return sortedUniqueDates(str(csv).split(',')); }

  // ---------- 빈 저장소 / 정규화 ----------
  function emptyStore() { return { version: DATA_VERSION, plans: [], targets: [], staff: [], history: [] }; }
  function normalizeStore(raw) {
    var s = emptyStore();
    if (!raw || typeof raw !== 'object') return s;
    ['plans', 'targets', 'staff', 'history'].forEach(function (k) {
      if (Array.isArray(raw[k])) s[k] = raw[k].filter(function (r) { return r && typeof r === 'object' && str(r['기록ID']); });
    });
    return s;
  }

  // ---------- 세미나 생성 · 복제 ----------
  function validatePlanInput(input) {
    var e = [];
    var year = Number(input && input.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) e.push('연도는 2000~2100 사이 정수여야 합니다.');
    if (!str(input && input.name)) e.push('세미나 명칭을 입력하세요.');
    if (str(input && input.name).length > 100) e.push('세미나 명칭은 100자 이하여야 합니다.');
    if (!isIsoDate(input && input.startDate)) e.push('시작일 형식이 올바르지 않습니다(YYYY-MM-DD).');
    if (!isIsoDate(input && input.endDate)) e.push('종료일 형식이 올바르지 않습니다(YYYY-MM-DD).');
    if (isIsoDate(input && input.startDate) && isIsoDate(input && input.endDate) && str(input.startDate) > str(input.endDate)) e.push('종료일은 시작일보다 빠를 수 없습니다.');
    var dayStart = str(input && input.dayStart) || '09:00', dayEnd = str(input && input.dayEnd) || '18:00';
    if (!isHHMM(dayStart) || !isHHMM(dayEnd) || dayStart >= dayEnd) e.push('기본 방문 시간은 HH:MM 형식이고 시작이 종료보다 빨라야 합니다.');
    var slot = Number(input && input.slotMinutes || 120);
    if (!Number.isInteger(slot) || slot < 30 || slot > 480) e.push('세미나 소요 시간은 30~480분 사이 정수여야 합니다.');
    var daily = Number(input && input.dailyMax || 2);
    if (!Number.isInteger(daily) || daily < 1 || daily > 5) e.push('개인별 하루 최대 건수는 1~5 사이 정수여야 합니다.');
    return { ok: e.length === 0, errors: e };
  }

  function buildPlanRow(fields, actor, now, rnd, extra) {
    var t = nowIso(now);
    var id = 'SEM-' + String(fields.year) + '-' + idPart(now, rnd);
    var who = actorName(actor);
    var row = {
      '기록ID': id, '세미나ID': id, '연도': String(fields.year),
      '세미나명': str(fields.name), '시작일': str(fields.startDate), '종료일': str(fields.endDate),
      '운영상태': fields.status && SEMINAR_STATUS.indexOf(fields.status) >= 0 ? fields.status : '준비 중',
      '운영정책메모': str(fields.policy),
      '기본방문시작': str(fields.dayStart) || '09:00', '기본방문종료': str(fields.dayEnd) || '18:00',
      '세미나소요분': String(Number(fields.slotMinutes || 120)), '개인별하루최대': String(Number(fields.dailyMax || 2)),
      '복제원본ID': extra && extra.copiedFrom ? extra.copiedFrom : '',
      '생성일시': t, '수정일시': t, '생성자': who, '수정자': who, '데이터버전': String(DATA_VERSION)
    };
    return row;
  }

  function createSeminar(store, input, actor, now, rnd) {
    var v = validatePlanInput(input);
    if (!v.ok) return { ok: false, errors: v.errors };
    var row = buildPlanRow(input, actor, now, rnd, null);
    var next = clone(normalizeStore(store));
    next.plans.push(row);
    var h = makeChange(next, { seminarId: row['세미나ID'], year: row['연도'], entity: 'plan', targetId: row['기록ID'], action: '생성', before: '', after: row, reason: '', actor: actor, now: now, rnd: rnd });
    return { ok: true, store: next, seminar: row, change: h };
  }

  // 전년도 기획 정보만 복제한다. 대상 업체·참여 담당자·배정 제외일·응답·일정·결과는 복제하지 않는다.
  function copySeminarPlan(store, sourceSeminarId, input, actor, now, rnd) {
    var s = normalizeStore(store);
    var src = s.plans.filter(function (p) { return p['세미나ID'] === sourceSeminarId; })[0];
    if (!src) return { ok: false, errors: ['복제할 원본 세미나를 찾지 못했습니다.'] };
    var merged = {
      year: input && input.year, name: str(input && input.name) || src['세미나명'],
      startDate: str(input && input.startDate), endDate: str(input && input.endDate),
      policy: str(input && input.policy) || src['운영정책메모'],
      dayStart: src['기본방문시작'], dayEnd: src['기본방문종료'],
      slotMinutes: Number(src['세미나소요분']), dailyMax: Number(src['개인별하루최대'])
    };
    var v = validatePlanInput(merged);
    if (!v.ok) return { ok: false, errors: v.errors };
    var row = buildPlanRow(merged, actor, now, rnd, { copiedFrom: src['세미나ID'] });
    var next = clone(s);
    next.plans.push(row);
    var h = makeChange(next, { seminarId: row['세미나ID'], year: row['연도'], entity: 'plan', targetId: row['기록ID'], action: '기획 복제', before: src['세미나ID'], after: row, reason: '전년도 기획 정보 복제(대상·담당자·결과 제외)', actor: actor, now: now, rnd: rnd });
    return { ok: true, store: next, seminar: row, change: h };
  }

  // 기획 정보 수정. 바뀐 항목만 변경 이력에 남긴다. 대상 업체·참여 인원·운영 상태는 건드리지 않는다.
  var PLAN_EDIT_COLUMNS = { name: '세미나명', startDate: '시작일', endDate: '종료일', policy: '운영정책메모', dayStart: '기본방문시작', dayEnd: '기본방문종료', slotMinutes: '세미나소요분', dailyMax: '개인별하루최대' };
  function updateSeminarPlan(store, seminarId, fields, actor, now, rnd) {
    var next = clone(normalizeStore(store));
    var row = next.plans.filter(function (p) { return p['세미나ID'] === seminarId; })[0];
    if (!row) return { ok: false, errors: ['세미나를 찾지 못했습니다.'] };
    var f = fields || {};
    var merged = { year: row['연도'] };
    Object.keys(PLAN_EDIT_COLUMNS).forEach(function (k) {
      var col = PLAN_EDIT_COLUMNS[k];
      merged[k] = f[k] !== undefined ? f[k] : row[col];
    });
    var v = validatePlanInput(merged);
    if (!v.ok) return { ok: false, errors: v.errors };
    var before = {}, after = {};
    Object.keys(PLAN_EDIT_COLUMNS).forEach(function (k) {
      var col = PLAN_EDIT_COLUMNS[k];
      var nv = String(merged[k] === undefined || merged[k] === null ? '' : merged[k]);
      if (k === 'slotMinutes' || k === 'dailyMax') nv = String(Number(merged[k]));
      if (k === 'name' || k === 'policy') nv = str(nv);
      if (String(row[col]) !== nv) { before[col] = row[col]; after[col] = nv; row[col] = nv; }
    });
    if (Object.keys(after).length === 0) return { ok: true, store: next, seminar: row, change: null };
    row['수정일시'] = nowIso(now); row['수정자'] = actorName(actor);
    var h = makeChange(next, { seminarId: seminarId, year: row['연도'], entity: 'plan', targetId: row['기록ID'], action: '기획 수정', before: before, after: after, reason: '', actor: actor, now: now, rnd: rnd });
    return { ok: true, store: next, seminar: row, change: h };
  }

  function setSeminarStatus(store, seminarId, status, actor, now, rnd) {
    if (SEMINAR_STATUS.indexOf(status) < 0) return { ok: false, errors: ['알 수 없는 운영 상태입니다.'] };
    var next = clone(normalizeStore(store));
    var row = next.plans.filter(function (p) { return p['세미나ID'] === seminarId; })[0];
    if (!row) return { ok: false, errors: ['세미나를 찾지 못했습니다.'] };
    if (row['운영상태'] === status) return { ok: true, store: next, seminar: row, change: null };
    var before = row['운영상태'];
    row['운영상태'] = status; row['수정일시'] = nowIso(now); row['수정자'] = actorName(actor);
    var h = makeChange(next, { seminarId: seminarId, year: row['연도'], entity: 'plan', targetId: row['기록ID'], action: '상태 변경', before: before, after: status, reason: '', actor: actor, now: now, rnd: rnd });
    return { ok: true, store: next, seminar: row, change: h };
  }

  // ---------- 변경 이력 ----------
  function makeChange(store, o) {
    var row = {
      '기록ID': 'HIS-' + idPart(o.now, o.rnd), '세미나ID': o.seminarId, '연도': String(o.year || ''),
      '대상구분': o.entity, '대상ID': str(o.targetId), '작업': o.action,
      '변경전': typeof o.before === 'string' ? o.before : JSON.stringify(o.before === undefined ? '' : o.before),
      '변경후': typeof o.after === 'string' ? o.after : JSON.stringify(o.after === undefined ? '' : o.after),
      '사유': str(o.reason), '변경자': actorName(o.actor), '변경시각': nowIso(o.now)
    };
    store.history.push(row);
    return row;
  }

  // ---------- 대상 업체 ----------
  function findTarget(store, seminarId, companyId) {
    var rid = 'TGT-' + seminarId + '-' + str(companyId);
    return store.targets.filter(function (t) { return t['기록ID'] === rid; })[0] || null;
  }

  // eligible: [{ id, code, name, region }] — 기존 고객관리카드에서 "협약사"로 판정된 업체만 넘긴다.
  // 새 협약사는 추가하고, 명단에서 빠진 업체는 "대기"로만 바꾼다(삭제 금지). 이미 제외된 업체는 건드리지 않는다.
  function syncTargets(store, seminarRow, eligible, actor, now, rnd) {
    var next = clone(normalizeStore(store));
    var sid = seminarRow['세미나ID'], year = seminarRow['연도'];
    var t = nowIso(now), who = actorName(actor);
    var added = [], restored = [], flagged = [];
    // 명단이 비어 있으면(데이터 로드 실패 가능성) 아무것도 바꾸지 않는다. 전부 "대기"로 바뀌는 사고를 막는다.
    if (!Array.isArray(eligible) || eligible.length === 0) {
      return { store: next, added: added, restored: restored, flagged: flagged, skipped: 'EMPTY_ELIGIBLE' };
    }
    var seen = {};
    (eligible || []).forEach(function (co) {
      var cid = str(co && co.id);
      if (!cid || seen[cid]) return;
      seen[cid] = 1;
      var rid = 'TGT-' + sid + '-' + cid;
      var row = next.targets.filter(function (x) { return x['기록ID'] === rid; })[0];
      if (!row) {
        row = {
          '기록ID': rid, '세미나ID': sid, '연도': year, '업체고유번호': cid, 'B2B코드': str(co.code),
          '업체명_스냅샷': str(co.name), '지역_스냅샷': str(co.region),
          '대상여부': TARGET_DEFAULTS['대상여부'], '제외사유': '',
          '질문서상태': TARGET_DEFAULTS['질문서상태'], '일정상태': TARGET_DEFAULTS['일정상태'],
          '참석상태': TARGET_DEFAULTS['참석상태'], '경영진참석': TARGET_DEFAULTS['경영진참석'],
          '추가일시': t, '수정일시': t, '생성자': who, '수정자': who, '데이터버전': String(DATA_VERSION)
        };
        next.targets.push(row);
        makeChange(next, { seminarId: sid, year: year, entity: 'target', targetId: rid, action: '대상 추가', before: '', after: { 업체고유번호: cid, 업체명: row['업체명_스냅샷'] }, reason: '전체 협약사 불러오기', actor: actor, now: now, rnd: rnd });
        added.push(cid);
      } else if (row['대상여부'] === '대기' && str(row['제외사유']).indexOf(SYNC_FLAG_PREFIX) === 0) {
        var prev = row['대상여부'];
        row['대상여부'] = '진행 대상'; row['제외사유'] = ''; row['수정일시'] = t; row['수정자'] = who;
        makeChange(next, { seminarId: sid, year: year, entity: 'target', targetId: rid, action: '대상 복귀', before: prev, after: '진행 대상', reason: '협약사 조건 다시 충족', actor: actor, now: now, rnd: rnd });
        restored.push(cid);
      }
    });
    next.targets.forEach(function (row) {
      if (row['세미나ID'] !== sid) return;
      if (seen[row['업체고유번호']]) return;
      if (row['대상여부'] !== '진행 대상') return;
      var prev = row['대상여부'];
      row['대상여부'] = '대기';
      row['제외사유'] = SYNC_FLAG_PREFIX + ' — 자동 제외 아님, 관리자 확인 필요';
      row['수정일시'] = t; row['수정자'] = who;
      makeChange(next, { seminarId: sid, year: year, entity: 'target', targetId: row['기록ID'], action: '대기 전환', before: prev, after: '대기', reason: row['제외사유'], actor: actor, now: now, rnd: rnd });
      flagged.push(row['업체고유번호']);
    });
    return { store: next, added: added, restored: restored, flagged: flagged };
  }

  function changeTargetField(store, seminarId, companyId, field, value, actor, now, rnd) {
    // 대상여부는 사유 규칙이 있으므로 setTargetDecision 으로만 바꾼다.
    if (field === '대상여부') return { ok: false, errors: ['대상 여부는 대상 여부 변경 기능으로 바꿔 주세요.'] };
    var allowed = TARGET_FIELDS[field];
    if (!allowed) return { ok: false, errors: ['바꿀 수 없는 항목입니다.'] };
    if (allowed.indexOf(value) < 0) return { ok: false, errors: ['허용되지 않은 값입니다: ' + value] };
    var next = clone(normalizeStore(store));
    var row = next.targets.filter(function (x) { return x['세미나ID'] === seminarId && x['업체고유번호'] === str(companyId); })[0];
    if (!row) return { ok: false, errors: ['대상 업체를 찾지 못했습니다.'] };
    var prev = row[field];
    if (prev === value) return { ok: true, store: next, target: row, change: null };
    row[field] = value; row['수정일시'] = nowIso(now); row['수정자'] = actorName(actor);
    var h = makeChange(next, { seminarId: seminarId, year: row['연도'], entity: 'target', targetId: row['기록ID'], action: field + ' 변경', before: prev, after: value, reason: '', actor: actor, now: now, rnd: rnd });
    return { ok: true, store: next, target: row, change: h };
  }

  function setTargetDecision(store, seminarId, companyId, decision, reason, actor, now, rnd) {
    if (decision === '제외' && !str(reason)) return { ok: false, errors: ['제외하려면 사유를 입력하세요.'] };
    var next = clone(normalizeStore(store));
    var row = next.targets.filter(function (x) { return x['세미나ID'] === seminarId && x['업체고유번호'] === str(companyId); })[0];
    if (!row) return { ok: false, errors: ['대상 업체를 찾지 못했습니다.'] };
    if (DECISIONS.indexOf(decision) < 0) return { ok: false, errors: ['알 수 없는 대상 여부입니다.'] };
    var prev = row['대상여부'];
    row['대상여부'] = decision;
    row['제외사유'] = decision === '진행 대상' ? '' : str(reason);
    row['수정일시'] = nowIso(now); row['수정자'] = actorName(actor);
    var h = makeChange(next, { seminarId: seminarId, year: row['연도'], entity: 'target', targetId: row['기록ID'], action: '대상 여부 변경', before: prev, after: decision, reason: row['제외사유'], actor: actor, now: now, rnd: rnd });
    return { ok: true, store: next, target: row, change: h };
  }

  // ---------- 참여 담당자 ----------
  function staffRecordId(seminarId, staffId) { return 'STF-' + seminarId + '-' + str(staffId); }

  // 담당자 ID는 연도와 무관하게 전체에서 하나다. 이름이 같아도 ID가 다르면 다른 사람이다.
  // 이름으로 같은 사람인지 판단하지 않는다. 같은 사람을 다음 해에 쓰려면 기존 ID를 고른다.
  function newStaffId(store, now, rnd) {
    var taken = {};
    normalizeStore(store).staff.forEach(function (x) { taken[x['담당자ID']] = 1; });
    for (var i = 0; i < 20; i++) {
      var r = typeof rnd === 'function' ? rnd() : Math.random();
      var id = 'SF-' + toMs(now).toString(36).slice(-6) + '-' + Math.floor(r * 1e6).toString(36) + (i ? String(i) : '');
      if (!taken[id]) return id;
    }
    return null;
  }

  // 담당자 목록(ID 기준, 중복 없음). 이름은 가장 최근에 수정된 기록의 이름이다.
  function staffDirectory(store) {
    var s = normalizeStore(store), byId = {}, lastYear = {};
    s.staff.forEach(function (x) {
      var id = x['담당자ID'];
      var cur = byId[id];
      if (!cur || String(x['수정일시']) > String(cur['수정일시'])) byId[id] = x;
      var y = Number(x['연도']);
      if (!lastYear[id] || y > lastYear[id]) lastYear[id] = y;
    });
    return Object.keys(byId).map(function (id) {
      return { staffId: id, name: byId[id]['담당자명'], lastYear: lastYear[id] };
    }).sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  }

  // 참여 인원 추가. ID를 비우면 새 ID를 만든다. 이미 있는 ID를 주면 그 사람으로 보고, 이름은 기존 이름을 쓴다.
  function addStaff(store, seminarId, year, input, actor, now, rnd) {
    var base = normalizeStore(store);
    var explicitId = str(input && input.staffId);
    var inputName = str(input && input.name);
    var known = explicitId ? staffDirectory(base).filter(function (d) { return d.staffId === explicitId; })[0] : null;
    if (known && inputName && inputName !== known.name) {
      return { ok: false, errors: ['이 담당자 ID는 "' + known.name + '"(으)로 등록되어 있습니다. 이름을 바꾸려면 이름 변경을 사용하세요.'] };
    }
    var name = known ? known.name : inputName;
    if (!name) return { ok: false, errors: ['담당자 이름을 입력하세요.'] };
    var staffId = explicitId || newStaffId(base, now, rnd);
    if (!staffId) return { ok: false, errors: ['담당자 ID를 만들지 못했습니다. 다시 시도하세요.'] };
    var next = clone(base);
    var rid = staffRecordId(seminarId, staffId);
    var t = nowIso(now), who = actorName(actor);
    var row = next.staff.filter(function (x) { return x['기록ID'] === rid; })[0];
    if (row) {
      if (row['참여여부'] === '참여') return { ok: false, errors: ['이미 이 세미나의 참여 인원입니다.'] };
      row['참여여부'] = '참여'; row['수정일시'] = t; row['수정자'] = who;
      makeChange(next, { seminarId: seminarId, year: year, entity: 'staff', targetId: rid, action: '참여 복귀', before: '제외', after: '참여', reason: '', actor: actor, now: now, rnd: rnd });
      return { ok: true, store: next, staff: row, notice: '' };
    }
    // 같은 이름이 참여 중이면 알려만 준다(막지 않는다). 같은 사람인지는 사용자가 정한다.
    var sameName = next.staff.some(function (x) {
      return x['세미나ID'] === seminarId && x['담당자명'] === name && x['담당자ID'] !== staffId && x['참여여부'] === '참여';
    });
    row = {
      '기록ID': rid, '세미나ID': seminarId, '연도': String(year), '담당자ID': staffId, '담당자명': name,
      '참여여부': '참여', '참여가능시작일': '', '참여가능종료일': '', '배정제외일': '',
      '생성일시': t, '수정일시': t, '생성자': who, '수정자': who, '데이터버전': String(DATA_VERSION)
    };
    next.staff.push(row);
    makeChange(next, { seminarId: seminarId, year: year, entity: 'staff', targetId: rid, action: '참여 인원 추가', before: '', after: { 담당자ID: staffId, 담당자명: name }, reason: '', actor: actor, now: now, rnd: rnd });
    return {
      ok: true, store: next, staff: row,
      notice: sameName ? '같은 이름의 다른 담당자(다른 ID)가 이미 참여 중입니다. 다른 사람이면 그대로 두세요.' : ''
    };
  }

  // 이름 변경: 담당자 ID는 그대로 두고, 그 ID의 모든 연도 기록 이름을 바꾼다. 바뀐 내용은 각 세미나 이력에 남긴다.
  function renameStaff(store, staffId, newName, reason, actor, now, rnd) {
    var name = str(newName);
    if (!name) return { ok: false, errors: ['새 이름을 입력하세요.'] };
    var next = clone(normalizeStore(store));
    var rows = next.staff.filter(function (x) { return x['담당자ID'] === str(staffId); });
    if (!rows.length) return { ok: false, errors: ['담당자를 찾지 못했습니다.'] };
    if (rows.every(function (r) { return r['담당자명'] === name; })) return { ok: true, store: next, changed: 0 };
    var t = nowIso(now), who = actorName(actor);
    rows.forEach(function (row) {
      var before = row['담당자명'];
      if (before === name) return;
      row['담당자명'] = name; row['수정일시'] = t; row['수정자'] = who;
      makeChange(next, { seminarId: row['세미나ID'], year: row['연도'], entity: 'staff', targetId: row['기록ID'], action: '이름 변경', before: before, after: name, reason: str(reason), actor: actor, now: now, rnd: rnd });
    });
    return { ok: true, store: next, changed: rows.length };
  }

  function setStaffParticipation(store, recordId, status, reason, actor, now, rnd) {
    if (STAFF_STATUS.indexOf(status) < 0) return { ok: false, errors: ['알 수 없는 참여 상태입니다.'] };
    if (status === '제외' && !str(reason)) return { ok: false, errors: ['제외하려면 사유를 입력하세요.'] };
    var next = clone(normalizeStore(store));
    var row = next.staff.filter(function (x) { return x['기록ID'] === recordId; })[0];
    if (!row) return { ok: false, errors: ['참여 인원을 찾지 못했습니다.'] };
    var prev = row['참여여부'];
    if (prev === status) return { ok: true, store: next, staff: row, change: null };
    row['참여여부'] = status; row['수정일시'] = nowIso(now); row['수정자'] = actorName(actor);
    var h = makeChange(next, { seminarId: row['세미나ID'], year: row['연도'], entity: 'staff', targetId: recordId, action: '참여 여부 변경', before: prev, after: status, reason: str(reason), actor: actor, now: now, rnd: rnd });
    return { ok: true, store: next, staff: row, change: h };
  }

  function setStaffAvailability(store, recordId, from, to, actor, now, rnd) {
    var f = str(from), tt = str(to);
    if ((f && !isIsoDate(f)) || (tt && !isIsoDate(tt))) return { ok: false, errors: ['날짜 형식은 YYYY-MM-DD 입니다.'] };
    if (f && tt && f > tt) return { ok: false, errors: ['참여 가능 종료일은 시작일보다 빠를 수 없습니다.'] };
    var next = clone(normalizeStore(store));
    var row = next.staff.filter(function (x) { return x['기록ID'] === recordId; })[0];
    if (!row) return { ok: false, errors: ['참여 인원을 찾지 못했습니다.'] };
    var prev = { from: row['참여가능시작일'], to: row['참여가능종료일'] };
    row['참여가능시작일'] = f; row['참여가능종료일'] = tt; row['수정일시'] = nowIso(now); row['수정자'] = actorName(actor);
    var h = makeChange(next, { seminarId: row['세미나ID'], year: row['연도'], entity: 'staff', targetId: recordId, action: '참여 가능 기간 변경', before: prev, after: { from: f, to: tt }, reason: '', actor: actor, now: now, rnd: rnd });
    return { ok: true, store: next, staff: row, change: h };
  }

  function setStaffExclusionDates(store, recordId, dates, actor, now, rnd) {
    var list = sortedUniqueDates(dates);
    var invalid = (dates || []).some(function (d) { return str(d) && !isIsoDate(d); });
    if (invalid) return { ok: false, errors: ['배정 제외일 형식은 YYYY-MM-DD 입니다.'] };
    var next = clone(normalizeStore(store));
    var row = next.staff.filter(function (x) { return x['기록ID'] === recordId; })[0];
    if (!row) return { ok: false, errors: ['참여 인원을 찾지 못했습니다.'] };
    var prev = row['배정제외일'];
    var after = list.join(',');
    if (prev === after) return { ok: true, store: next, staff: row, change: null };
    row['배정제외일'] = after; row['수정일시'] = nowIso(now); row['수정자'] = actorName(actor);
    var h = makeChange(next, { seminarId: row['세미나ID'], year: row['연도'], entity: 'staff', targetId: recordId, action: '배정 제외일 변경', before: prev, after: after, reason: '', actor: actor, now: now, rnd: rnd });
    return { ok: true, store: next, staff: row, change: h };
  }

  // ---------- 요약 ----------
  function summarize(store, seminarId) {
    var s = normalizeStore(store);
    var tg = s.targets.filter(function (t) { return t['세미나ID'] === seminarId; });
    var st = s.staff.filter(function (x) { return x['세미나ID'] === seminarId; });
    var count = function (list, key, val) { return list.filter(function (x) { return x[key] === val; }).length; };
    var part = count(st, '참여여부', '참여');
    var warnings = [];
    if (part % 2 === 1) warnings.push('참여 인원이 홀수입니다. 2인 1조로 묶이지 않는 1명이 생깁니다.');
    if (part < 2) warnings.push('참여 인원이 2명 미만이라 2인 1조를 구성할 수 없습니다.');
    if (tg.length === 0) warnings.push('대상 업체가 없습니다. 전체 협약사 불러오기를 실행하세요.');
    var waiting = count(tg, '대상여부', '대기');
    if (waiting) warnings.push('협약 조건 변경으로 "대기" 상태인 업체가 ' + waiting + '곳 있습니다. 확인 후 결정하세요.');
    return {
      targets: {
        total: tg.length,
        진행대상: count(tg, '대상여부', '진행 대상'),
        제외: count(tg, '대상여부', '제외'),
        대기: waiting,
        질문서회신완료: count(tg, '질문서상태', '회신 완료'),
        미배정: count(tg, '일정상태', '미배정')
      },
      staff: { total: st.length, 참여: part, 제외: count(st, '참여여부', '제외') },
      pairs: Math.floor(part / 2),
      warnings: warnings
    };
  }

  // 연도별 요약(화면 상단 카드용). 제외 업체는 뺀다. 확정률은 세미나 전용 지표이며 기존 KPI와 다른 계산이다.
  function yearSummary(store, year) {
    var s = normalizeStore(store), y = String(year);
    var seminars = s.plans.filter(function (p) { return String(p['연도']) === y; }).length;
    var targets = s.targets.filter(function (t) { return String(t['연도']) === y && t['대상여부'] !== '제외'; });
    var confirmed = targets.filter(function (t) { return t['일정상태'] === '확정'; }).length;
    return { year: Number(year), seminars: seminars, targets: targets.length, confirmed: confirmed, rate: targets.length ? confirmed / targets.length : null };
  }

  function listYears(store) {
    var s = normalizeStore(store), seen = {}, out = [];
    s.plans.forEach(function (p) { var y = Number(p['연도']); if (!seen[y]) { seen[y] = 1; out.push(y); } });
    return out.sort(function (a, b) { return b - a; });
  }

  // ---------- 구글시트 행 변환 ----------
  // 세미나 한 건에 속한 행만 탭별로 돌려준다. 값은 모두 문자열.
  function toSheetRows(store, seminarId) {
    var s = normalizeStore(store);
    var pick = function (list) { return list.filter(function (r) { return r['세미나ID'] === seminarId; }); };
    var map = function (tab, rows) {
      return rows.map(function (r) {
        var o = {};
        TABS[tab].headers.forEach(function (h) { o[h] = r[h] === undefined || r[h] === null ? '' : String(r[h]); });
        return o;
      });
    };
    return {
      plan: map('plan', s.plans.filter(function (p) { return p['세미나ID'] === seminarId; })),
      targets: map('targets', pick(s.targets)),
      staff: map('staff', pick(s.staff)),
      history: map('history', pick(s.history))
    };
  }

  // 시트에서 읽은 행을 저장소에 합친다. 같은 기록ID가 있으면 수정일시(변경시각)가 더 나중인 쪽을 남긴다.
  function mergeRows(list, incoming, stampKey) {
    var byId = {};
    list.forEach(function (r) { byId[r['기록ID']] = r; });
    var added = 0, updated = 0;
    (incoming || []).forEach(function (r) {
      var id = str(r && r['기록ID']);
      if (!id) return;
      var cur = byId[id];
      if (!cur) { byId[id] = r; added++; return; }
      if (str(r[stampKey]) > str(cur[stampKey])) { byId[id] = r; updated++; }
    });
    return { rows: Object.keys(byId).map(function (k) { return byId[k]; }), added: added, updated: updated };
  }

  // 작년 설문에서 고른 협약사를 대상 업체로 넣는다(취합용).
  // 이미 있는 업체는 건드리지 않고 건너뛴다. 다른 업체의 상태·대기 표시도 바꾸지 않는다(syncTargets 와 다름).
  // 설문의 연락처·담당자 이름·메모는 받지 않는다. 확정 날짜·시간·순위·초청 날짜는 변경 이력에 남긴다.
  function addSurveyTargets(store, seminarRow, picks, actor, now, rnd) {
    var next = clone(normalizeStore(store));
    var sid = seminarRow['세미나ID'], year = seminarRow['연도'];
    var t = nowIso(now), who = actorName(actor);
    var added = [], skipped = [];
    (picks || []).forEach(function (p) {
      var cid = str(p && p.id);
      if (!cid) { skipped.push({ reason: 'NO_ID', name: str(p && p.name) }); return; }
      var rid = 'TGT-' + sid + '-' + cid;
      if (next.targets.some(function (x) { return x['기록ID'] === rid; })) {
        skipped.push({ reason: 'ALREADY', id: cid });
        return;
      }
      var row = {
        '기록ID': rid, '세미나ID': sid, '연도': year, '업체고유번호': cid, 'B2B코드': str(p.code),
        '업체명_스냅샷': str(p.name), '지역_스냅샷': str(p.region),
        '대상여부': TARGET_DEFAULTS['대상여부'], '제외사유': '',
        '질문서상태': '회신 완료', '일정상태': str(p.schedule) || '미배정', '참석상태': TARGET_DEFAULTS['참석상태'],
        '경영진참석': TARGET_DEFAULTS['경영진참석'],
        '추가일시': t, '수정일시': t, '생성자': who, '수정자': who, '데이터버전': String(DATA_VERSION)
      };
      next.targets.push(row);
      makeChange(next, { seminarId: sid, year: year, entity: 'target', targetId: rid, action: '설문 가져오기', before: '',
        after: { 업체고유번호: cid, 확정순위: Number(p.rank) || 0, 날짜: str(p.date), 시간: str(p.time), 초청날짜: str(p.invite), 일정상태: row['일정상태'], 원본줄: Number(p.sourceLine) || 0 },
        reason: '작년 설문 취합 가져오기', actor: actor, now: now, rnd: rnd });
      added.push(cid);
    });
    return { ok: true, store: next, added: added, skipped: skipped };
  }

  function mergeFromSheet(store, tabRows) {
    var s = clone(normalizeStore(store));
    var out = { added: 0, updated: 0 };
    var apply = function (key, tab, stamp) {
      var res = mergeRows(s[key], tabRows && tabRows[tab] ? tabRows[tab] : [], stamp);
      s[key] = res.rows; out.added += res.added; out.updated += res.updated;
    };
    apply('plans', 'plan', '수정일시');
    apply('targets', 'targets', '수정일시');
    apply('staff', 'staff', '수정일시');
    apply('history', 'history', '변경시각');
    return { store: s, added: out.added, updated: out.updated };
  }

  var api = {
    TABS: TABS, DECISIONS: DECISIONS, QUESTION_STATUS: QUESTION_STATUS, SCHEDULE_STATUS: SCHEDULE_STATUS,
    ATTEND_STATUS: ATTEND_STATUS, EXEC_STATUS: EXEC_STATUS, SEMINAR_STATUS: SEMINAR_STATUS, STAFF_STATUS: STAFF_STATUS,
    TARGET_FIELDS: TARGET_FIELDS, TARGET_DEFAULTS: TARGET_DEFAULTS, SYNC_FLAG_PREFIX: SYNC_FLAG_PREFIX,
    isIsoDate: isIsoDate, isHHMM: isHHMM, parseDates: parseDates, sortedUniqueDates: sortedUniqueDates,
    emptyStore: emptyStore, normalizeStore: normalizeStore,
    validatePlanInput: validatePlanInput, createSeminar: createSeminar, copySeminarPlan: copySeminarPlan,
    updateSeminarPlan: updateSeminarPlan, setSeminarStatus: setSeminarStatus, makeChange: makeChange,
    findTarget: findTarget, syncTargets: syncTargets, addSurveyTargets: addSurveyTargets, changeTargetField: changeTargetField, setTargetDecision: setTargetDecision,
    staffRecordId: staffRecordId, addStaff: addStaff, staffDirectory: staffDirectory, renameStaff: renameStaff, setStaffParticipation: setStaffParticipation,
    setStaffAvailability: setStaffAvailability, setStaffExclusionDates: setStaffExclusionDates,
    summarize: summarize, listYears: listYears, yearSummary: yearSummary, toSheetRows: toSheetRows, mergeFromSheet: mergeFromSheet
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SeminarCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
