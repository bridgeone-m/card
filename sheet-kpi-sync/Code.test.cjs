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
