'use strict';
// sheet-kpi-sync/Code.gs 모의 테스트: 가짜 Apps Script 환경(시트·속성·잠금·UrlFetch)에서 실행한다. 실제 Google 호출은 없다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, 'Code.gs'), 'utf8');
const CARD_UID = 'card-shared-uid';

function makeSheet(name) {
  const data = [];
  const sheet = {
    name: name,
    data: data,
    getLastRow() {
      let last = 0;
      data.forEach((r, i) => { if (r && r.some((v) => v !== '' && v !== null && v !== undefined)) last = i + 1; });
      return last;
    },
    getMaxRows() { return 1000; },
    setFrozenRows() {},
    getRange(row, col, nRows, nCols) {
      const r0 = row, c0 = col, nr = nRows || 1, nc = nCols || 1;
      const fill = (r, c) => {
        while (data.length < r) data.push([]);
        while (data[r - 1].length < c) data[r - 1].push('');
      };
      return {
        getValues() {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const row2 = [];
            for (let j = 0; j < nc; j++) {
              const rr = data[r0 - 1 + i];
              row2.push(rr && rr[c0 - 1 + j] !== undefined ? rr[c0 - 1 + j] : '');
            }
            out.push(row2);
          }
          return out;
        },
        setValues(vals) {
          vals.forEach((vr, i) => vr.forEach((v, j) => {
            fill(r0 + i, c0 + j);
            data[r0 - 1 + i][c0 - 1 + j] = v;
          }));
          return this;
        },
        setValue(v) { fill(r0, c0); data[r0 - 1][c0 - 1] = v; return this; },
        setNumberFormat() { return this; },
        clear() {}
      };
    }
  };
  return sheet;
}

function makeEnv(opts) {
  const o = Object.assign({ uid: CARD_UID, lookupOk: true, props: {} }, opts || {});
  const props = Object.assign({ FIREBASE_API_KEY: 'mock-key', CARD_SHARED_UID: CARD_UID }, o.props);
  const tabs = new Map();
  const spreadsheet = {
    getSheetByName(n) { return tabs.get(n) || null; },
    insertSheet(n) { const s = makeSheet(n); tabs.set(n, s); return s; }
  };
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    UrlFetchApp: {
      fetch(url) {
        const users = o.lookupOk ? [{ localId: o.uid }] : [];
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ users: users }) };
      }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(s) { return { content: s, setMimeType() { return this; } }; }
    },
    console: console
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { ctx, tabs };
}

function post(ctx, body) {
  const out = ctx.doPost({ postData: { contents: JSON.stringify(body) } });
  return JSON.parse(out.content);
}

const COMPANY_ROW = (over) => Object.assign({
  '업체ID': 'c1', 'B2B코드': 'B2B001', '업체명': '가업체', '지역': '부산광역시 동래구', '담당자': '',
  '최초 등록일': '2026.03.05', '질문서 발송일': '', '질문서 회신일': '', '1차미팅일': '', '2차미팅일': '', 'MOU 체결일': '',
  '거래유형': '선납', '협약 단계': '질문서 전', '지원 단계': '', '최종 수정일': '2026.12.01', '동기화 일시': '2026-12-10T09:00:00.000Z'
}, over || {});

test('인증 토큰이 없거나 사용자가 없으면 AUTH', () => {
  const { ctx } = makeEnv({ lookupOk: false });
  const r = post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW()] });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'AUTH');
});

test('공용 계정이 아니면 FORBIDDEN', () => {
  const { ctx } = makeEnv({ uid: 'someone-else' });
  const r = post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW()] });
  assert.equal(r.code, 'FORBIDDEN');
});

test('업체 행: 같은 업체ID면 고치고, 없으면 새로 붙인다', () => {
  const { ctx, tabs } = makeEnv();
  post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW()] });
  const r2 = post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW({ '업체명': '가업체(개명)' }), COMPANY_ROW({ '업체ID': 'c2', '업체명': '나업체' })] });
  assert.deepEqual(r2.counts, { inserted: 1, updated: 1 });
  const sheet = tabs.get('업체별 종합현황');
  assert.equal(sheet.getLastRow(), 3);
  assert.equal(sheet.data[1][2], '가업체(개명)');
});

test('최초 등록일은 이후 빈 값·미확인으로 덮어써지지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW({ '최초 등록일': '2026.03.05' })] });
  post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW({ '최초 등록일': '미확인' })] });
  post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW({ '최초 등록일': '2027.01.01' })] });
  const sheet = tabs.get('업체별 종합현황');
  assert.equal(sheet.data[1][5], '2026.03.05');
});

test('MOU 체결일은 새 날짜가 오면 갱신되고, 비어 있는 값으로는 지워지지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW({ 'MOU 체결일': '2026.03.10' })] });
  post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW({ 'MOU 체결일': '' })] });
  assert.equal(tabs.get('업체별 종합현황').data[1][10], '2026.03.10');
  post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW({ 'MOU 체결일': '2026.04.01' })] });
  assert.equal(tabs.get('업체별 종합현황').data[1][10], '2026.04.01');
});

test('단계 이력과 이용 기록은 같은 키를 두 번 쓰지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  const ev = { '이벤트키': 'c1|mou|완료 2026.03.10', '업체ID': 'c1', '업체명': '가업체', '단계': 'mou', '변경 전': '미진행', '변경 후': '완료 2026.03.10', '변경일시': 'x', '변경 사유': 'y' };
  const r1 = post(ctx, { idToken: 'x', action: 'appendStageEvents', rows: [ev] });
  const r2 = post(ctx, { idToken: 'x', action: 'appendStageEvents', rows: [ev] });
  assert.deepEqual(r1.counts, { inserted: 1, skipped: 0 });
  assert.deepEqual(r2.counts, { inserted: 0, skipped: 1 });
  assert.equal(tabs.get('단계별 변경 이력').getLastRow(), 2);

  const u = { '이용키': 'k1', '업체ID': 'c1', '업체명': '가업체', '서비스 유형': '기술자문문의', '이용 월': '2026-06', '이용일시': '2026-06-01T00:00:00.000Z', '관련 현장': '단지A', '최초 이용 여부': 'Y' };
  post(ctx, { idToken: 'x', action: 'appendUsage', rows: [u, u] });
  assert.equal(tabs.get('서비스 이용 이력').getLastRow(), 2);
});

test('예전 16열 시트에 데이터가 있어도 새 열만 뒤에 덧붙이고 기존 값은 그대로 둔다', () => {
  const { ctx, tabs } = makeEnv();
  const OLD = ['업체ID', 'B2B코드', '업체명', '지역', '담당자', '최초 등록일', '질문서 발송일', '질문서 회신일', '1차미팅일', '2차미팅일', 'MOU 체결일', '거래유형', '협약 단계', '지원 단계', '최종 수정일', '동기화 일시'];
  const sheet = makeSheet('업체별 종합현황');
  sheet.data.push(OLD.slice());
  sheet.data.push(['c9', '', '옛업체', '', '', '2026.01.01', '2026.02.01', '', '2026.03.05', '', '', '', '질문서 전', '', '미확인', '2026-12-01T00:00:00.000Z']);
  tabs.set('업체별 종합현황', sheet);

  const r = post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [
    COMPANY_ROW({ '업체ID': 'c9', '업체명': '옛업체(갱신)', '삭제 여부': '활성', '1차미팅 예정일': '2026.12.20' }),
    COMPANY_ROW({ '업체ID': 'c1', '삭제 여부': '삭제', '삭제일': '2026.12.11', '삭제 사유': '중복 등록' })
  ] });
  assert.equal(r.ok, true);
  assert.deepEqual(sheet.data[0], [...OLD, '삭제 여부', '삭제일', '삭제 사유', '1차미팅 예정일', '2차미팅 예정일', '잔디 MOU 알림', '잔디 신규 업체 알림', '잔디 정보변경 알림']);
  // 기존 행: 같은 업체ID면 제자리에서 고친다. 기존 날짜 칸은 새 값이 비어 있으면 그대로 둔다.
  assert.equal(sheet.data[1][2], '옛업체(갱신)');
  assert.equal(sheet.data[1][8], '2026.03.05');
  assert.equal(sheet.data[1][16], '활성');
  assert.equal(sheet.data[1][19], '2026.12.20');
  // 새 업체는 아래 행에 붙고 삭제 정보가 들어간다.
  assert.equal(sheet.data[2][0], 'c1');
  assert.equal(sheet.data[2][17], '2026.12.11');
  assert.equal(sheet.data[2][18], '중복 등록');
  assert.equal(sheet.getLastRow(), 3);
});

test('머리글이 다르고 데이터가 있으면 덮어쓰지 않고 멈춘다', () => {
  const { ctx, tabs } = makeEnv();
  const sheet = makeSheet('업체별 종합현황');
  sheet.data.push(['업체ID', '다른열', '업체명']);
  sheet.data.push(['c9', 'x', '옛업체']);
  tabs.set('업체별 종합현황', sheet);
  const r = post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW()] });
  assert.equal(r.ok, false);
  assert.equal(sheet.data[0][1], '다른열');
  assert.equal(sheet.data[1][2], '옛업체');
});

test('배치가 비었거나 200행을 넘으면 거절', () => {
  const { ctx } = makeEnv();
  assert.equal(post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [] }).code, 'BAD_BATCH');
  const many = [];
  for (let i = 0; i < 201; i++) many.push(COMPANY_ROW({ '업체ID': 'c' + i }));
  assert.equal(post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: many }).code, 'BAD_BATCH');
});

test('setupSheets: 탭 네 개를 만들고 월별 KPI에 집계 수식을 둔다. KPI 입력란은 다시 실행해도 남는다', () => {
  const { ctx, tabs } = makeEnv();
  const r = ctx.setupSheets();
  assert.equal(r.ok, true);
  assert.deepEqual([...tabs.keys()].sort(), ['단계별 변경 이력', '서비스 이용 이력', '업체별 종합현황', '월별 KPI'].sort());
  const kpi = tabs.get('월별 KPI');
  assert.match(kpi.data[1][1], /COUNTIFS\('업체별 종합현황'!\$K:\$K/);
  assert.match(kpi.data[1][2], /기술자문문의/);
  kpi.data[1][5] = '0.305';
  ctx.setupSheets();
  assert.equal(kpi.data[1][5], '0.305');
});

test('업체 목록 확인: 업체ID 목록과 중복 ID를 돌려주고 시트는 바꾸지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW(), COMPANY_ROW({ '업체ID': 'c2', '업체명': '나업체' })] });
  // 중복 행을 일부러 하나 더 넣는다(예전 중복 기록 상황을 흉내 낸다).
  tabs.get('업체별 종합현황').data.push(['c1'].concat(new Array(20).fill('')));
  const before = JSON.stringify(tabs.get('업체별 종합현황').data);
  const r = post(ctx, { idToken: 'x', action: 'listCompanyIds' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.ids, ['c1', 'c2']);
  assert.deepEqual(r.duplicateIds, ['c1']);
  assert.equal(JSON.stringify(tabs.get('업체별 종합현황').data), before);
});

test('업체 목록 확인: 시트가 없으면 빈 목록, 권한이 없으면 AUTH', () => {
  const { ctx } = makeEnv();
  const empty = post(ctx, { idToken: 'x', action: 'listCompanyIds' });
  assert.deepEqual(empty, { ok: true, ids: [], duplicateIds: [] });
  const { ctx: noAuth } = makeEnv({ lookupOk: false });
  assert.equal(post(noAuth, { idToken: 'x', action: 'listCompanyIds' }).code, 'AUTH');
});

test('업체 묶음 25곳을 고쳐도 시트 쓰기는 한 번이다(행마다 쓰면 제한 시간을 넘는다)', () => {
  const { ctx, tabs } = makeEnv();
  const rows = [];
  for (let i = 1; i <= 25; i++) rows.push(COMPANY_ROW({ '업체ID': 'c' + i, '업체명': '업체' + i }));
  post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: rows });
  const sheet = tabs.get('업체별 종합현황');
  let writes = 0;
  const realGetRange = sheet.getRange;
  sheet.getRange = function (...args) {
    const rg = realGetRange.apply(sheet, args);
    const realSet = rg.setValues;
    rg.setValues = function (v) { writes++; return realSet.call(this, v); };
    return rg;
  };
  const again = rows.map((r) => Object.assign({}, r, { '업체명': r['업체명'] + '(수정)' }));
  const r = post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: again });
  assert.deepEqual(r.counts, { inserted: 0, updated: 25 });
  assert.equal(writes, 1);
  assert.equal(sheet.data[25][2], '업체25(수정)');
  assert.equal(sheet.data[1][2], '업체1(수정)');
});

test('이용 기록 묶음도 새 행은 한 번에 붙이고, 이미 있는 키는 건너뛴다', () => {
  const { ctx, tabs } = makeEnv();
  const u = (k) => ({ '이용키': k, '업체ID': 'c1', '업체명': '가업체', '서비스 유형': '기술자문문의', '이용 월': '2026-06', '이용일시': '2026-06-01T00:00:00.000Z', '관련 현장': '단지A', '최초 이용 여부': 'Y' });
  post(ctx, { idToken: 'x', action: 'appendUsage', rows: [u('k1'), u('k2')] });
  const sheet = tabs.get('서비스 이용 이력');
  let writes = 0;
  const realGetRange = sheet.getRange;
  sheet.getRange = function (...args) {
    const rg = realGetRange.apply(sheet, args);
    const realSet = rg.setValues;
    rg.setValues = function (v) { writes++; return realSet.call(this, v); };
    return rg;
  };
  const r = post(ctx, { idToken: 'x', action: 'appendUsage', rows: [u('k2'), u('k3'), u('k4')] });
  assert.deepEqual(r.counts, { inserted: 2, skipped: 1 });
  assert.equal(writes, 1);
  assert.equal(sheet.getLastRow(), 5);
  assert.equal(sheet.data[4][0], 'k4');
});

test('검증 요약: 업체별 삭제 여부·날짜 칸과 이력 탭 행 수만 돌려주고 시트는 바꾸지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [
    COMPANY_ROW({ '업체ID': 'c1', '업체명': '가업체', '질문서 발송일': '2026-03-01', 'MOU 체결일': '2026-04-02', '1차미팅일': '2026-03-10', '삭제 여부': '활성' }),
    COMPANY_ROW({ '업체ID': 'c2', '업체명': '나업체', '삭제 여부': '삭제', '삭제일': '2026-05-01' })
  ] });
  post(ctx, { idToken: 'x', action: 'appendUsage', rows: [{ '이용키': 'k1', '업체ID': 'c1', '서비스 유형': '기술자문문의', '이용 월': '2026-06' }, { '이용키': 'k2', '업체ID': 'c2', '서비스 유형': '컨설팅요청_통합', '이용 월': '2026-06' }] });
  const before = JSON.stringify([...tabs.values()].map((s) => s.data));
  const r = post(ctx, { idToken: 'x', action: 'verifySummary' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.companies.map((c) => c.id), ['c1', 'c2']);
  assert.equal(r.companies[0].q, '2026-03-01');
  assert.equal(r.companies[0].mou, '2026-04-02');
  assert.equal(r.companies[0].m1, '2026-03-10');
  assert.deepEqual(r.statusCounts, { '활성': 1, '삭제': 1 });
  assert.equal(r.usageRows, 2);
  assert.deepEqual(r.usageByType, { '기술자문문의': 1, '컨설팅요청_통합': 1 });
  assert.equal(r.eventRows, 0);
  assert.equal(r.companies[0].name, undefined);
  assert.equal(JSON.stringify([...tabs.values()].map((s) => s.data)), before);
});
