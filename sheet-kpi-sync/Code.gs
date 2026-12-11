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
