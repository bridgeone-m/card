/**
 * 고객관리카드 → 구글시트 KPI 분석용 수신 웹 앱 (단방향, 읽기·집계용).
 * 이 스크립트는 Firebase에 아무것도 쓰지 않는다. 시트에서 Firebase로 되돌리는 경로도 없다.
 *
 * 스크립트 속성(값은 코드에 두지 않는다. 속성 화면에서만 입력):
 *   FIREBASE_API_KEY   Firebase 웹 API 키 (토큰 확인용)
 *   CARD_SHARED_UID    고객관리카드 공용 계정의 Firebase uid (이 계정만 쓸 수 있다)
 *
 * 한 번만: setupSheets()를 Apps Script 편집기에서 실행해 탭과 머리글을 만든다.
 * 요청 형식: POST { idToken, action, rows: [...] }
 *   쓰기: upsertCompanies | appendStageEvents | appendUsage
 *   읽기 전용(시트를 바꾸지 않음): listCompanyIds | verifySummary
 *   세미나(세미나_* 탭만. 기존 4개 탭은 거절): seminarEnsureTabs | seminarUpsertRows({tab, rows}) | seminarReadRows({tab})
 */

var TAB_COMPANY = '업체별 종합현황';
var TAB_EVENT = '단계별 변경 이력';
var TAB_USAGE = '서비스 이용 이력';
var TAB_KPI = '월별 KPI';
var MAX_ROWS_PER_CALL = 200;
var LOCK_WAIT_MS = 20000;

var HEADERS = {
  // 앞 16열은 예전 시트와 같은 순서다. 새 열은 뒤에만 덧붙인다(기존 열 위치와 데이터를 옮기지 않기 위해).
  company: ['업체ID', 'B2B코드', '업체명', '지역', '담당자', '최초 등록일', '질문서 발송일', '질문서 회신일', '1차미팅일', '2차미팅일', 'MOU 체결일', '거래유형', '협약 단계', '지원 단계', '최종 수정일', '동기화 일시', '삭제 여부', '삭제일', '삭제 사유', '1차미팅 예정일', '2차미팅 예정일', '잔디 MOU 알림', '잔디 신규 업체 알림', '잔디 정보변경 알림'],
  event: ['이벤트키', '업체ID', '업체명', '단계', '변경 전', '변경 후', '변경일시', '변경 사유'],
  usage: ['이용키', '업체ID', '업체명', '서비스 유형', '이용 월', '이용일시', '관련 현장', '최초 이용 여부']
};

// MOU 체결일 열 문자(예: K). 열 순서가 바뀌어도 KPI 수식이 어긋나지 않도록 머리글에서 계산한다.
var MOU_COL = String.fromCharCode(64 + HEADERS.company.indexOf('MOU 체결일') + 1);

// 날짜가 들어가는 칸. 이미 값이 있으면 새 값이 비었거나 "미확인"이어도 덮어쓰지 않는다(최초 진입일 보존).
var KEEP_IF_KNOWN = ['최초 등록일', '질문서 발송일', '질문서 회신일', '1차미팅일', '2차미팅일', 'MOU 체결일'];

function doGet(e) {
  return jsonOut({ ok: false, code: 'METHOD_NOT_ALLOWED' });
}

function doPost(e) {
  var out;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = handleRequest(body);
  } catch (err) {
    out = { ok: false, code: 'BAD_REQUEST' };
  }
  return jsonOut(out);
}

function handleRequest(body) {
  var props = PropertiesService.getScriptProperties();
  var uid = verifyIdToken(body.idToken, props.getProperty('FIREBASE_API_KEY'));
  if (!uid) return { ok: false, code: 'AUTH' };
  if (uid !== props.getProperty('CARD_SHARED_UID')) return { ok: false, code: 'FORBIDDEN' };

  // 읽기 전용: 업체 시트의 업체ID 목록과 중복 ID를 돌려준다. 시트는 바꾸지 않는다.
  if (body.action === 'listCompanyIds' || body.action === 'verifySummary') {
    var readLock = LockService.getScriptLock();
    readLock.waitLock(LOCK_WAIT_MS);
    try {
      return body.action === 'listCompanyIds' ? listCompanyIds() : verifySummary();
    } finally {
      readLock.releaseLock();
    }
  }

  // 세미나 액션은 자체 잠금과 검사를 쓰므로 아래 rows 검사보다 먼저 보낸다(인증은 위에서 끝났다).
  if (SEMINAR_ACTIONS.indexOf(body.action) >= 0) return handleSeminar(body);

  var rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length === 0 || rows.length > MAX_ROWS_PER_CALL) return { ok: false, code: 'BAD_BATCH' };

  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_MS);
  try {
    if (body.action === 'upsertCompanies') {
      return { ok: true, counts: upsertByKey(TAB_COMPANY, HEADERS.company, '업체ID', rows) };
    }
    if (body.action === 'appendStageEvents') {
      return { ok: true, counts: appendByKey(TAB_EVENT, HEADERS.event, '이벤트키', rows) };
    }
    if (body.action === 'appendUsage') {
      return { ok: true, counts: appendByKey(TAB_USAGE, HEADERS.usage, '이용키', rows) };
    }
    return { ok: false, code: 'BAD_ACTION' };
  } finally {
    lock.releaseLock();
  }
}

// 업체 시트의 업체ID 목록(중복 제외)과 중복된 업체ID 목록. 빈 시트면 빈 목록.
function listCompanyIds() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB_COMPANY);
  var ids = [], seen = {}, dupSeen = {}, duplicateIds = [];
  if (sheet && sheet.getLastRow() > 1) {
    var col = HEADERS.company.indexOf('업체ID') + 1;
    sheet.getRange(2, col, sheet.getLastRow() - 1, 1).getValues().forEach(function (r) {
      var key = r[0] === '' || r[0] === null || r[0] === undefined ? '' : String(r[0]);
      if (!key) return;
      if (seen[key]) {
        if (!dupSeen[key]) { dupSeen[key] = 1; duplicateIds.push(key); }
        return;
      }
      seen[key] = 1;
      ids.push(key);
    });
  }
  return { ok: true, ids: ids, duplicateIds: duplicateIds };
}

// 검증용 읽기 전용 요약. 업체ID·삭제 여부·날짜 칸과 이력 탭의 행 수만 돌려준다(업체명·담당자 등은 싣지 않는다).
function verifySummary() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var hc = HEADERS.company;
  var col = function (name) { return hc.indexOf(name); };
  var companies = [], statusCounts = {};
  var sheet = ss.getSheetByName(TAB_COMPANY);
  if (sheet && sheet.getLastRow() > 1) {
    readBlock(sheet, hc.length).forEach(function (r) {
      var id = cell(r[col('업체ID')]);
      if (!id) return;
      var del = cell(r[col('삭제 여부')]);
      statusCounts[del] = (statusCounts[del] || 0) + 1;
      companies.push({
        id: id, del: del,
        q: cell(r[col('질문서 발송일')]), qr: cell(r[col('질문서 회신일')]),
        m1: cell(r[col('1차미팅일')]), m2: cell(r[col('2차미팅일')]),
        m1s: cell(r[col('1차미팅 예정일')]), m2s: cell(r[col('2차미팅 예정일')]),
        mou: cell(r[col('MOU 체결일')]),
        agr: cell(r[col('협약 단계')]), sup: cell(r[col('지원 단계')]), type: cell(r[col('거래유형')]),
        j1: cell(r[col('잔디 MOU 알림')]), j2: cell(r[col('잔디 신규 업체 알림')]), j3: cell(r[col('잔디 정보변경 알림')])
      });
    });
  }
  var eventsByStage = {}, usageByType = {}, eventRows = 0, usageRows = 0;
  var ev = ss.getSheetByName(TAB_EVENT);
  if (ev && ev.getLastRow() > 1) {
    readBlock(ev, HEADERS.event.length).forEach(function (r) {
      if (!cell(r[0])) return;
      eventRows++;
      var st = cell(r[HEADERS.event.indexOf('단계')]);
      eventsByStage[st] = (eventsByStage[st] || 0) + 1;
    });
  }
  var us = ss.getSheetByName(TAB_USAGE);
  if (us && us.getLastRow() > 1) {
    readBlock(us, HEADERS.usage.length).forEach(function (r) {
      if (!cell(r[0])) return;
      usageRows++;
      var t = cell(r[HEADERS.usage.indexOf('서비스 유형')]);
      usageByType[t] = (usageByType[t] || 0) + 1;
    });
  }
  return {
    ok: true, companies: companies, statusCounts: statusCounts,
    eventRows: eventRows, eventsByStage: eventsByStage,
    usageRows: usageRows, usageByType: usageByType
  };
}

// 업체 행: 업체ID가 있으면 그 행을 고치고, 없으면 새 행을 붙인다.
function upsertByKey(tabName, headers, keyName, rows) {
  var sheet = ensureSheet(tabName, headers);
  var data = readBlock(sheet, headers.length);
  var index = keyIndex(data, headers.indexOf(keyName));
  var inserted = 0, updated = 0, from = -1;
  rows.forEach(function (row) {
    var key = String(row[keyName] == null ? '' : row[keyName]);
    if (!key) return;
    var at;
    if (index[key] !== undefined) {
      at = index[key];
      var current = data[at];
      data[at] = headers.map(function (h, i) {
        var next = cell(row[h]);
        if (KEEP_IF_KNOWN.indexOf(h) >= 0 && isKnown(current[i]) && !isKnown(next)) return current[i];
        if (KEEP_IF_KNOWN.indexOf(h) >= 0 && isKnown(current[i]) && h === '최초 등록일') return current[i];
        return next;
      });
      updated++;
    } else {
      data.push(headers.map(function (h) { return cell(row[h]); }));
      at = data.length - 1;
      index[key] = at;
      inserted++;
    }
    if (from < 0 || at < from) from = at;
  });
  if (from >= 0) writeBlock(sheet, headers.length, from, data);
  return { inserted: inserted, updated: updated };
}

// 이벤트·이용 기록: 이미 있는 키는 건너뛴다(기록은 한 번 쓰면 바꾸지 않는다).
function appendByKey(tabName, headers, keyName, rows) {
  var sheet = ensureSheet(tabName, headers);
  var data = readBlock(sheet, headers.length);
  var index = keyIndex(data, headers.indexOf(keyName));
  var fresh = [], inserted = 0, skipped = 0;
  rows.forEach(function (row) {
    var key = String(row[keyName] == null ? '' : row[keyName]);
    if (!key || index[key] !== undefined) { skipped++; return; }
    index[key] = data.length + fresh.length;
    fresh.push(headers.map(function (h) { return cell(row[h]); }));
    inserted++;
  });
  if (fresh.length) sheet.getRange(data.length + 2, 1, fresh.length, headers.length).setValues(fresh);
  return { inserted: inserted, skipped: skipped };
}

// 머리글 아래 데이터 전부를 한 번에 읽는다(행마다 읽지 않는다).
function readBlock(sheet, width) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, width).getValues();
}

// 업체ID(또는 키) → 데이터 안의 위치(0부터).
function keyIndex(data, keyCol) {
  var index = {};
  data.forEach(function (r, i) {
    var v = r[keyCol];
    if (v !== '' && v !== null && v !== undefined) index[String(v)] = i;
  });
  return index;
}

// 세미나 탭 전용 쓰기. 쓰기 전에 (1) 필요한 만큼 행을 늘리고 (2) 쓸 칸을 기본 형식으로 맞춘다.
// 글자 형식은 sheetText가 작은따옴표로 정한다(텍스트 형식 '@'은 수식 계산을 막지 못했다).
function writeSeminarBlock(sheet, width, from, data) {
  var part = data.slice(from);
  if (part.length === 0) return;
  var top = from + 2, bottom = top + part.length - 1;
  var maxRows = sheet.getMaxRows();
  if (bottom > maxRows) sheet.insertRowsAfter(maxRows, bottom - maxRows);
  var range = sheet.getRange(top, 1, part.length, width);
  range.setNumberFormat('General');
  // 블록 안의 모든 칸을 다시 쓰므로, 기존 칸도 같은 규칙으로 맞춘다(읽어 온 "2028"이 숫자로 바뀌지 않도록).
  range.setValues(part.map(function (r) { return r.map(sheetText); }));
}

// data[from]부터 끝까지를 시트의 같은 자리에 한 번의 쓰기로 적는다.
function writeBlock(sheet, width, from, data) {
  var part = data.slice(from);
  sheet.getRange(from + 2, 1, part.length, width).setValues(part);
}


function cell(v) {
  if (v === null || v === undefined) return '';
  return String(v);
}

function isKnown(v) {
  var s = cell(v).trim();
  return s !== '' && s !== '미확인';
}

// 탭이 없으면 만든다. 모든 칸을 텍스트 형식으로 둬서 날짜가 자동 변환되지 않게 한다.
function ensureSheet(tabName, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    sheet = ss.insertSheet(tabName);
    sheet.getRange(1, 1, sheet.getMaxRows(), headers.length).setNumberFormat('@');
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  // 이미 있는 탭의 머리글을 새 열 구성과 맞춘다.
  // 1) 칸이 비어 있는 곳(새로 늘어난 열)에만 머리글을 채운다. 기존 열과 데이터는 그대로 둔다.
  // 2) 이미 적힌 머리글이 다르면: 데이터가 없을 때만 바꾸고, 데이터가 있으면 멈춘다(열이 어긋나 값을 잘못 덮어쓰지 않도록).
  var have = sheet.getRange(1, 1, 1, headers.length).getValues()[0].map(String);
  var clash = headers.some(function (h, i) { return have[i] !== '' && have[i] !== h; });
  if (clash) {
    if (sheet.getLastRow() > 1) {
      throw new Error('머리글 불일치: "' + tabName + '" 탭에 데이터가 있습니다. 기존 열 순서를 확인하세요.');
    }
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    return sheet;
  }
  var merged = headers.map(function (h, i) { return have[i] !== '' ? have[i] : h; });
  var changed = merged.some(function (v, i) { return v !== have[i]; });
  if (changed) sheet.getRange(1, 1, 1, headers.length).setValues([merged]);
  return sheet;
}

// 한 번만 실행. 탭 세 개와 월별 KPI 탭을 만든다.
// KPI1·KPI2·KPI3은 팀장님 CSV 파이프라인 값을 F열에 직접 입력한다(이 시트가 계산하지 않는다).
function setupSheets() {
  ensureSheet(TAB_COMPANY, HEADERS.company);
  ensureSheet(TAB_EVENT, HEADERS.event);
  ensureSheet(TAB_USAGE, HEADERS.usage);

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var kpi = ss.getSheetByName(TAB_KPI) || ss.insertSheet(TAB_KPI);
  // F열(KPI1·2·3 수동 입력값)은 지우지 않는다. 다시 실행해도 입력해 둔 값이 남도록 A~E만 쓴다.
  kpi.getRange(1, 1, 1, 6).setValues([['월', '신규 협약 체결 수', '기술자문 문의 건수', '내역서·설명회 요청 건수', '전체 요청 건수', 'KPI1·2·3 (팀장님 CSV 값 입력)']]);
  var rows = [];
  for (var m = 1; m <= 12; m++) {
    var month = '2026-' + (m < 10 ? '0' + m : String(m));
    var r = rows.length + 2;
    rows.push([
      month,
      "=COUNTIFS('" + TAB_COMPANY + "'!$" + MOU_COL + ":$" + MOU_COL + ", SUBSTITUTE($A" + r + ",\"-\",\".\")&\"*\")",
      "=COUNTIFS('" + TAB_USAGE + "'!$D:$D,\"기술자문문의\",'" + TAB_USAGE + "'!$E:$E,$A" + r + ")",
      "=COUNTIFS('" + TAB_USAGE + "'!$D:$D,\"컨설팅요청_통합\",'" + TAB_USAGE + "'!$E:$E,$A" + r + ")+COUNTIFS('" + TAB_USAGE + "'!$D:$D,\"공법설명회이력\",'" + TAB_USAGE + "'!$E:$E,$A" + r + ")",
      "=COUNTIFS('" + TAB_USAGE + "'!$E:$E,$A" + r + ")",
      ''
    ]);
  }
  kpi.getRange(2, 1, rows.length, 5).setValues(rows.map(function (r) { return r.slice(0, 5); }));
  kpi.getRange(rows.length + 3, 1).setValue('주의: 건수는 요청 기록 기준이며 업체·단지·공종 단위 KPI2(기회)와 다릅니다. KPI2 60일 값은 팀장님 CSV에서 F열에 입력하세요.');
  return { ok: true, tabs: [TAB_COMPANY, TAB_EVENT, TAB_USAGE, TAB_KPI] };
}

// ── 찾아가는 세미나: 세미나_* 탭만 다룬다. 기존 4개 탭과 위의 동기화 로직은 건드리지 않는다. ──
var SEMINAR_ACTIONS = ['seminarEnsureTabs', 'seminarUpsertRows', 'seminarReadRows'];
var SEMINAR_READ_CAP = 20000;
var SEMINAR_PROTECTED = [TAB_COMPANY, TAB_EVENT, TAB_USAGE, TAB_KPI];
// 허용 탭과 머리글(열 순서 고정, 1열은 기록ID). 이 목록에 없는 탭은 세미나 액션으로 쓰지 않는다.
var SEMINAR_HEADERS = {
  '세미나_기획': ['기록ID', '세미나ID', '연도', '세미나명', '시작일', '종료일', '운영상태', '운영정책메모', '기본방문시작', '기본방문종료', '세미나소요분', '개인별하루최대', '복제원본ID', '생성일시', '수정일시', '생성자', '수정자', '데이터버전'],
  '세미나_대상업체': ['기록ID', '세미나ID', '연도', '업체고유번호', 'B2B코드', '업체명_스냅샷', '지역_스냅샷', '대상여부', '제외사유', '질문서상태', '일정상태', '참석상태', '경영진참석', '추가일시', '수정일시', '생성자', '수정자', '데이터버전'],
  '세미나_참여인원': ['기록ID', '세미나ID', '연도', '담당자ID', '담당자명', '참여여부', '참여가능시작일', '참여가능종료일', '배정제외일', '생성일시', '수정일시', '생성자', '수정자', '데이터버전'],
  '세미나_변경이력': ['기록ID', '세미나ID', '연도', '대상구분', '대상ID', '작업', '변경전', '변경후', '사유', '변경자', '변경시각']
};
// 저장 충돌 검사에 쓰는 시각 칸. 고친 쪽은 불러온 시각을 '_기대수정일시'로 함께 보내고, 시트의 시각과 다르면 저장을 막는다.
var SEMINAR_STAMP = { '세미나_기획': '수정일시', '세미나_대상업체': '수정일시', '세미나_참여인원': '수정일시', '세미나_변경이력': '변경시각' };

function handleSeminar(body) {
  if (body.action === 'seminarEnsureTabs') return withScriptLock(seminarEnsureTabs);
  if (body.action === 'seminarUpsertRows') return seminarUpsertRows(body);
  return seminarReadRows(body);
}

// 스크립트 잠금을 잡고 fn을 실행한다. 잠금을 못 잡으면 시트를 건드리지 않고 LOCK_BUSY를 돌려준다.
function withScriptLock(fn) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOCK_WAIT_MS);
  } catch (err) {
    return { ok: false, code: 'LOCK_BUSY', message: '다른 작업이 진행 중입니다. 잠시 후 다시 시도하세요.' };
  }
  try {
    return fn();
  } finally {
    // 쓰기를 시트에 먼저 반영하고 잠금을 푼다. 그렇지 않으면 다음 요청이 옛 값을 읽어 같은 기록ID가 두 행이 될 수 있다(검사 j).
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

// 탭 이름 검사. 기존 4개 탭은 PROTECTED_TAB, 허용 목록 밖은 TAB_NOT_ALLOWED. 통과하면 null.
function seminarTabError(tab) {
  if (SEMINAR_PROTECTED.indexOf(tab) >= 0) {
    return { ok: false, code: 'PROTECTED_TAB', message: '기존 고객관리카드 탭은 세미나 액션으로 쓸 수 없습니다.' };
  }
  if (typeof tab !== 'string' || !hasOwn(SEMINAR_HEADERS, tab)) {
    return { ok: false, code: 'TAB_NOT_ALLOWED', message: '허용되지 않은 탭입니다. 세미나_기획, 세미나_대상업체, 세미나_참여인원, 세미나_변경이력만 쓸 수 있습니다.' };
  }
  return null;
}

// 머리글이 기대값과 정확히 같고, 머리글 바깥 열에 내용이 없을 때만 true.
function seminarHeaderOk(sheet, headers) {
  if (sheet.getMaxColumns() < headers.length || sheet.getLastColumn() > headers.length) return false;
  var have = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  return headers.every(function (h, i) { return cell(have[i]) === h; });
}

// 세미나 탭 4개를 만든다. 이미 있으면 내용을 바꾸지 않고, 머리글이 다르면 mismatch로만 알린다.
function seminarEnsureTabs() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var created = [], existing = [], mismatch = [];
  Object.keys(SEMINAR_HEADERS).forEach(function (name) {
    var headers = SEMINAR_HEADERS[name];
    var sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
      sheet.getRange(1, 1, sheet.getMaxRows(), headers.length).setNumberFormat('@');
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
      created.push(name);
    } else if (seminarHeaderOk(sheet, headers)) {
      existing.push(name);
    } else {
      mismatch.push(name);
    }
  });
  return { ok: true, created: created, existing: existing, mismatch: mismatch };
}

// 행 묶음 저장. 기록ID가 같으면 그 행을 고치고(행에 없는 열은 그대로 둔다), 없으면 아래에 붙인다. 행은 지우지 않는다.
// 검사를 모두 통과해야 쓰고, 쓰기는 한 번에 한다. total은 쓴 뒤 탭의 기록 수다.
function seminarUpsertRows(body) {
  var tabErr = seminarTabError(body.tab);
  if (tabErr) return tabErr;
  var name = body.tab;
  var headers = SEMINAR_HEADERS[name];
  var rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length === 0 || rows.length > MAX_ROWS_PER_CALL) {
    return { ok: false, code: 'BAD_BATCH', message: '한 번에 1~' + MAX_ROWS_PER_CALL + '행까지 보낼 수 있습니다.' };
  }
  var rowErr = seminarBadRow(rows, headers);
  if (rowErr) return rowErr;

  return withScriptLock(function () {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
    if (!sheet) return { ok: false, code: 'TAB_MISSING', message: '세미나 탭이 없습니다. seminarEnsureTabs를 먼저 실행하세요.' };
    if (!seminarHeaderOk(sheet, headers)) return { ok: false, code: 'HEADER_MISMATCH', message: '"' + name + '" 탭의 머리글이 기대값과 다릅니다.' };

    var data = readBlock(sheet, headers.length);
    var index = Object.create(null);
    data.forEach(function (r, i) {
      var k = seminarKey(r[0]);
      if (k !== '') index[k] = i;
    });
    // 저장 충돌 검사: 이미 있는 행을 고치려면 불러올 때의 시각('_기대수정일시')이 시트와 같아야 한다.
    // 하나라도 다르면 이 묶음 전체를 쓰지 않는다(일부만 저장되지 않도록).
    var stampAt = headers.indexOf(SEMINAR_STAMP[name]);
    var conflicts = [];
    rows.forEach(function (row) {
      var at = index[seminarKey(row['기록ID'])];
      if (at === undefined) return;
      var expected = row['_기대수정일시'];
      if (expected === undefined || expected === null || seminarKey(expected) !== seminarKey(data[at][stampAt])) {
        conflicts.push(seminarKey(row['기록ID']));
      }
    });
    if (conflicts.length > 0) {
      return { ok: false, code: 'CONFLICT', message: '다른 사람이 먼저 저장했습니다. 최신 내용을 다시 불러온 뒤 고쳐 주세요.', conflicts: conflicts };
    }
    var inserted = 0, updated = 0, from = -1;
    rows.forEach(function (row) {
      var key = seminarKey(row['기록ID']);
      var at = index[key];
      if (at !== undefined) {
        headers.forEach(function (h, i) {
          if (hasOwn(row, h)) data[at][i] = cell(row[h]);
        });
        updated++;
      } else {
        data.push(headers.map(function (h) { return hasOwn(row, h) ? cell(row[h]) : ''; }));
        at = data.length - 1;
        index[key] = at;
        inserted++;
      }
      if (from < 0 || at < from) from = at;
    });
    if (from >= 0) writeSeminarBlock(sheet, headers.length, from, data);
    var total = data.filter(function (r) { return seminarKey(r[0]) !== ''; }).length;
    return { ok: true, inserted: inserted, updated: updated, total: total };
  });
}

// 탭 전체를 객체 배열로 돌려준다(빈 행 제외, 최대 SEMINAR_READ_CAP행). 탭이 없으면 빈 목록.
function seminarReadRows(body) {
  var tabErr = seminarTabError(body.tab);
  if (tabErr) return tabErr;
  var name = body.tab;
  var headers = SEMINAR_HEADERS[name];
  return withScriptLock(function () {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
    if (!sheet) return { ok: true, rows: [], truncated: false };
    if (!seminarHeaderOk(sheet, headers)) return { ok: false, code: 'HEADER_MISMATCH', message: '"' + name + '" 탭의 머리글이 기대값과 다릅니다.' };
    var data = readBlock(sheet, headers.length);
    var out = [], truncated = false;
    for (var i = 0; i < data.length; i++) {
      var r = data[i];
      if (isBlankRow(r)) continue;
      if (out.length === SEMINAR_READ_CAP) { truncated = true; break; }
      var obj = {};
      headers.forEach(function (h, j) { obj[h] = r[j]; });
      out.push(obj);
    }
    return { ok: true, rows: out, truncated: truncated };
  });
}

// 행 묶음 형식 검사. 문제가 있으면 오류 객체, 없으면 null.
function seminarBadRow(rows, headers) {
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i], n = i + 1, msg = null;
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      msg = '객체여야 합니다.';
    } else if (typeof row['기록ID'] !== 'string' || row['기록ID'].trim() === '') {
      msg = '기록ID가 비어 있습니다.';
    } else if (headers.some(function (h) { return row[h] !== null && typeof row[h] === 'object'; })) {
      msg = '값은 글자·숫자·불리언이어야 합니다.';
    }
    if (msg) return { ok: false, code: 'BAD_ROW', message: n + '번째 행: ' + msg };
  }
  return null;
}

// 기록ID 비교용 키. 시트가 앞의 작은따옴표를 남기는 경우에도 같은 키로 맞춘다.
function seminarKey(v) {
  return cell(v).replace(/^'/, '');
}

// 시트에 쓰는 글자. 수식(=, +, -, @로 시작)이나 날짜·숫자로 바뀔 수 있는 글자는 앞에 작은따옴표를 붙인다.
// 세미나 탭 칸은 '텍스트 형식(@)'이 아니라 기본 형식으로 쓴다. 텍스트 형식으로는 수식 계산을 막지 못했다(검사 q).
// 기본 형식 칸에서는 작은따옴표가 글자로 남지 않고 숨겨진다. 이 방식이 실제 시트에서 맞는지는 테스트 시트 검사로 확인한다.
function sheetText(v) {
  var s = cell(v);
  if (s === '') return s;
  return (/^\s*[=+\-@]/.test(s) || /\d/.test(s)) ? "'" + s : s;
}

function isBlankRow(r) {
  return r.every(function (v) { return cell(v) === ''; });
}

function hasOwn(o, k) {
  return Object.prototype.hasOwnProperty.call(o, k);
}

// Firebase 로그인 토큰 확인: accounts:lookup 이 사용자 정보를 돌려주면 유효하다. 웹 API 키는 공개 값이다.
function verifyIdToken(idToken, apiKey) {
  if (!idToken || !apiKey) return null;
  var res = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(apiKey), {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ idToken: String(idToken) }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) return null;
  var data = JSON.parse(res.getContentText());
  var user = data && data.users && data.users[0];
  return user && !user.disabled ? user.localId : null;
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
