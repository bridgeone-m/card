'use strict';
// sheet-kpi-sync/Code.gs 모의 테스트: 가짜 Apps Script 환경(시트·속성·잠금·UrlFetch)에서 실행한다. 실제 Google 호출은 없다.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, 'Code.gs'), 'utf8');
const CARD_UID = 'card-shared-uid';

// 칸의 형식(가장 마지막에 지정된 것)을 찾아, 그 칸에 쓰일 값을 돌려준다. 기본 형식이면 앞의 작은따옴표는 숨겨진다.
function sheetStores(sheet, r, c, v) {
  let fmt = 'General';
  for (let k = sheet.formats.length - 1; k >= 0; k--) {
    const f = sheet.formats[k];
    if (r >= f.r0 && r <= f.r0 + f.nr - 1 && c >= f.c0 && c <= f.c0 + f.nc - 1) { fmt = f.fmt; break; }
  }
  if (typeof v === 'string' && v.charAt(0) === "'" && fmt !== '@') return v.slice(1);
  return v;
}

function makeSheet(name) {
  const data = [];
  let maxRows = 1000;
  const sheet = {
    name: name,
    data: data,
    getLastRow() {
      let last = 0;
      data.forEach((r, i) => { if (r && r.some((v) => v !== '' && v !== null && v !== undefined)) last = i + 1; });
      return last;
    },
    formats: [],
    getMaxRows() { return maxRows; },
    insertRowsAfter(after, n) { maxRows += n; return this; },
    getMaxColumns() { return 26; },
    getLastColumn() {
      let last = 0;
      data.forEach((r) => { if (r) r.forEach((v, j) => { if (v !== '' && v !== null && v !== undefined) last = Math.max(last, j + 1); }); });
      return last;
    },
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
          // 실제 시트를 흉내 낸다: 기본 형식 칸에서는 앞의 작은따옴표가 글자로 남지 않고 숨겨진다. '@' 칸에서는 남는다.
          vals.forEach((vr, i) => vr.forEach((v, j) => {
            fill(r0 + i, c0 + j);
            data[r0 - 1 + i][c0 - 1 + j] = sheetStores(sheet, r0 + i, c0 + j, v);
          }));
          return this;
        },
        setValue(v) { fill(r0, c0); data[r0 - 1][c0 - 1] = v; return this; },
        setNumberFormat(fmt) { sheet.formats.push({ r0: r0, c0: c0, nr: nr, nc: nc, fmt: fmt }); return this; },
        clear() {}
      };
    }
  };
  return sheet;
}

function makeEnv(opts) {
  const o = Object.assign({ uid: CARD_UID, lookupOk: true, props: {}, lockBusy: false }, opts || {});
  const props = Object.assign({ FIREBASE_API_KEY: 'mock-key', CARD_SHARED_UID: CARD_UID }, o.props);
  const tabs = new Map();
  const locks = { acquired: 0, released: 0 };
  const spreadsheet = {
    getSheetByName(n) { return tabs.get(n) || null; },
    insertSheet(n) { const s = makeSheet(n); tabs.set(n, s); return s; }
  };
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, flush: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null) }) },
    LockService: {
      getScriptLock: () => ({
        waitLock() { if (o.lockBusy) throw new Error('lock timeout (mock)'); locks.acquired++; },
        releaseLock() { locks.released++; }
      })
    },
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
  return { ctx, tabs, locks };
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

// ── 찾아가는 세미나 액션 ──
const EXPECTED_HEADERS = {
  '세미나_기획': ['기록ID', '세미나ID', '연도', '세미나명', '시작일', '종료일', '운영상태', '운영정책메모', '기본방문시작', '기본방문종료', '세미나소요분', '개인별하루최대', '복제원본ID', '생성일시', '수정일시', '생성자', '수정자', '데이터버전'],
  '세미나_대상업체': ['기록ID', '세미나ID', '연도', '업체고유번호', 'B2B코드', '업체명_스냅샷', '지역_스냅샷', '대상여부', '제외사유', '질문서상태', '일정상태', '참석상태', '경영진참석', '추가일시', '수정일시', '생성자', '수정자', '데이터버전'],
  '세미나_참여인원': ['기록ID', '세미나ID', '연도', '담당자ID', '담당자명', '참여여부', '참여가능시작일', '참여가능종료일', '배정제외일', '생성일시', '수정일시', '생성자', '수정자', '데이터버전'],
  '세미나_변경이력': ['기록ID', '세미나ID', '연도', '대상구분', '대상ID', '작업', '변경전', '변경후', '사유', '변경자', '변경시각']
};
const SEMINAR_TABS = Object.keys(EXPECTED_HEADERS);
const EXISTING_TABS = ['업체별 종합현황', '단계별 변경 이력', '서비스 이용 이력', '월별 KPI'];
const PLAN = (over) => Object.assign({ '기록ID': 'P-1', '세미나ID': 'S-2026', '연도': '2026', '세미나명': '2026 상반기', '시작일': '2026-03-01', '종료일': '2026-03-31', '운영상태': '준비', '개인별하루최대': '2' }, over || {});
const sem = (ctx, body) => post(ctx, Object.assign({ idToken: 'x' }, body));
const PLAN_TAB = '세미나_기획';

test('세미나 탭 생성: 없는 탭만 만들고, 머리글은 명세 순서이며, 데이터 열은 텍스트 형식이다', () => {
  const { ctx, tabs } = makeEnv();
  assert.deepEqual(sem(ctx, { action: 'seminarEnsureTabs' }), { ok: true, created: SEMINAR_TABS, existing: [], mismatch: [] });
  for (const name of SEMINAR_TABS) {
    const sheet = tabs.get(name);
    assert.deepEqual(sheet.data[0], EXPECTED_HEADERS[name], name);
    const fmt = sheet.formats.find((f) => f.c0 === 1 && f.nc >= EXPECTED_HEADERS[name].length);
    assert.equal(fmt && fmt.fmt, '@', name);
  }
  assert.equal(tabs.size, 4);
});

test('세미나 탭 생성을 다시 실행해도 기존 탭은 existing으로 보고하고 내용은 그대로다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const before = JSON.stringify([...tabs.values()].map((s) => s.data));
  assert.deepEqual(sem(ctx, { action: 'seminarEnsureTabs' }), { ok: true, created: [], existing: SEMINAR_TABS, mismatch: [] });
  assert.equal(JSON.stringify([...tabs.values()].map((s) => s.data)), before);
});

test('세미나 탭 생성은 이미 있는 세미나 탭을 바꾸지 않는다(머리글이 다르면 mismatch로만 보고)', () => {
  const { ctx, tabs } = makeEnv();
  const plan = makeSheet('세미나_기획');
  plan.data.push(['기록ID', '다른열'], ['P-1', '옛값']);
  tabs.set('세미나_기획', plan);
  const target = makeSheet('세미나_대상업체');
  target.data.push(EXPECTED_HEADERS['세미나_대상업체'].slice(), ['T-1', 'S-1']);
  tabs.set('세미나_대상업체', target);
  const people = makeSheet('세미나_참여인원');
  tabs.set('세미나_참여인원', people);
  const before = JSON.stringify([plan.data, target.data, people.data]);
  const r = sem(ctx, { action: 'seminarEnsureTabs' });
  assert.deepEqual(r.mismatch, ['세미나_기획', '세미나_참여인원']);
  assert.deepEqual(r.existing, ['세미나_대상업체']);
  assert.deepEqual(r.created, ['세미나_변경이력']);
  assert.equal(JSON.stringify([plan.data, target.data, people.data]), before);
});

test('머리글이 같아도 머리글 바깥 열에 내용이 있으면 mismatch이고 건드리지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  const log = makeSheet('세미나_변경이력');
  log.data.push(EXPECTED_HEADERS['세미나_변경이력'].concat(['메모']));
  tabs.set('세미나_변경이력', log);
  const before = JSON.stringify(log.data);
  assert.deepEqual(sem(ctx, { action: 'seminarEnsureTabs' }).mismatch, ['세미나_변경이력']);
  assert.equal(JSON.stringify(log.data), before);
});

test('세미나 탭 생성은 기존 4개 탭을 건드리지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  ctx.setupSheets();
  post(ctx, { idToken: 'x', action: 'upsertCompanies', rows: [COMPANY_ROW()] });
  const snap = () => JSON.stringify(EXISTING_TABS.map((n) => tabs.get(n).data));
  const before = snap();
  sem(ctx, { action: 'seminarEnsureTabs' });
  assert.equal(snap(), before);
});

test('탭 이름 화이트리스트: 기존 4개 탭은 PROTECTED_TAB, 목록 밖 이름은 TAB_NOT_ALLOWED로 세 액션 모두 거절하고 시트를 만들지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  ctx.setupSheets();
  const before = JSON.stringify(EXISTING_TABS.map((n) => tabs.get(n).data));
  const names = EXISTING_TABS.concat(['세미나_기획_사본', '세미나기획', ' 세미나_기획', '', undefined]);
  for (const tab of names) {
    const want = EXISTING_TABS.includes(tab) ? 'PROTECTED_TAB' : 'TAB_NOT_ALLOWED';
    assert.equal(sem(ctx, { action: 'seminarUpsertRows', tab, rows: [PLAN()] }).code, want, String(tab));
    assert.equal(sem(ctx, { action: 'seminarReadRows', tab }).code, want, String(tab));
  }
  assert.equal(JSON.stringify(EXISTING_TABS.map((n) => tabs.get(n).data)), before);
  assert.equal(tabs.size, 4);
});

// 클라이언트가 하는 일을 흉내 낸다: 시트에서 읽은 시각(수정일시 또는 변경시각)을 '_기대수정일시'로 붙인다.
const STAMP_COL = { '세미나_기획': '수정일시', '세미나_대상업체': '수정일시', '세미나_참여인원': '수정일시', '세미나_변경이력': '변경시각' };
function based(tabs, tab, id, patch) {
  const sheet = tabs.get(tab);
  const row = sheet.data.slice(1).find((r) => String(r[0]).replace(/^'/, '') === id);
  const at = EXPECTED_HEADERS[tab].indexOf(STAMP_COL[tab]);
  return Object.assign({ '기록ID': id }, patch, { '_기대수정일시': row[at] });
}

test('업서트: 기록ID가 같으면 그 행을 고치고(중복 없음), 없으면 붙이며, 행은 지우지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  assert.deepEqual(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': 'P-1' }), PLAN({ '기록ID': 'P-2', '세미나명': '두번째' })] }),
    { ok: true, inserted: 2, updated: 0, total: 2 });
  assert.deepEqual(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [based(tabs, PLAN_TAB, 'P-1', { '세미나명': '수정됨' }), PLAN({ '기록ID': 'P-3' })] }),
    { ok: true, inserted: 1, updated: 1, total: 3 });
  assert.equal(sheet.getLastRow(), 4);
  assert.deepEqual(sheet.data.slice(1).map((r) => r[0]), ['P-1', 'P-2', 'P-3']);
  assert.equal(sheet.data[1][3], '수정됨');
  assert.equal(sheet.data[2][3], '두번째');
});

test('업서트: 행에 없는 열은 기존 값을 두고, 머리글에 없는 키는 무시한다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': 'P-1', '생성일시': '2026-01-01 09:00' })] });
  sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [based(tabs, PLAN_TAB, 'P-1', { '세미나명': '변경', '없는키': '쓰면안됨' })] });
  const row = sheet.data[1];
  assert.equal(row[EXPECTED_HEADERS[PLAN_TAB].indexOf('생성일시')], '2026-01-01 09:00');
  assert.equal(row[3], '변경');
  assert.equal(row[4], '2026-03-01');
  assert.ok(!sheet.data.some((r) => r.includes('쓰면안됨')));
});

test('업서트: 수식처럼 보이는 글자도 작은따옴표 없이 그대로 쓰고, 쓰는 칸은 텍스트 형식으로 맞춘다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({
    '기록ID': 'P-E1', '세미나명': '=HYPERLINK(1)', '운영정책메모': '+1 행사', '시작일': '-3',
    '종료일': '@SUM(A1)', '세미나ID': ' =1+1', '운영상태': '일반 글자'
  })] });
  const row = sheet.data[1];
  const at = (h) => row[EXPECTED_HEADERS[PLAN_TAB].indexOf(h)];
  assert.equal(at('세미나명'), '=HYPERLINK(1)');
  assert.equal(at('운영정책메모'), '+1 행사');
  assert.equal(at('시작일'), '-3');
  assert.equal(at('종료일'), '@SUM(A1)');
  assert.equal(at('세미나ID'), ' =1+1');
  // 쓴 칸(2행)은 텍스트 형식이어야 한다
  assert.ok(sheet.formats.some((f) => f.fmt === 'General' && f.r0 <= 2 && f.r0 + f.nr - 1 >= 2), 'written row is plain-formatted so the apostrophe is hidden');
  assert.equal(at('운영상태'), '일반 글자');
  assert.equal(at('연도'), '2026');
});

test('업서트: 수식 글자로 시작하는 기록ID도 같은 행으로 맞춘다(시트가 작은따옴표를 숨기든 남기든)', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  assert.deepEqual(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': '-K1' })] }), { ok: true, inserted: 1, updated: 0, total: 1 });
  assert.deepEqual(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [based(tabs, PLAN_TAB, '-K1', { '세미나명': '수정' })] }), { ok: true, inserted: 0, updated: 1, total: 1 });
  // 시트가 작은따옴표를 숨겨 값만 "-K2"로 돌려주는 경우를 흉내 낸다.
  sheet.data[1][0] = '-K2';
  assert.deepEqual(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [based(tabs, PLAN_TAB, '-K2', { '세미나명': '다시' })] }), { ok: true, inserted: 0, updated: 1, total: 1 });
  assert.equal(sheet.getLastRow(), 2);
  assert.equal(sheet.data[1][3], '다시');
});

test('업서트: 한 묶음에 같은 기록ID가 두 번 오면 한 행으로 합친다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  assert.deepEqual(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': 'P-9' }), PLAN({ '기록ID': 'P-9', '세미나명': '나중' })] }),
    { ok: true, inserted: 1, updated: 1, total: 1 });
  assert.equal(sheet.getLastRow(), 2);
  assert.equal(sheet.data[1][3], '나중');
});

test('충돌 검사: 시트의 수정일시가 기대값과 다르면 묶음 전체를 CONFLICT로 거절하고 아무것도 쓰지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': 'P-1' }), PLAN({ '기록ID': 'P-2' })] });
  const stale = based(tabs, PLAN_TAB, 'P-2', { '세미나명': '내 수정' });
  // 다른 사람이 먼저 P-2를 저장한 상황
  sheet.data[2][EXPECTED_HEADERS[PLAN_TAB].indexOf('수정일시')] = '2026-12-01T00:00:00.000Z';
  const before = JSON.stringify(sheet.data);
  const r = sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [based(tabs, PLAN_TAB, 'P-1', { '세미나명': '같이 바뀌면 안 됨' }), stale] });
  assert.equal(r.code, 'CONFLICT');
  assert.equal(r.ok, false);
  assert.deepEqual(r.conflicts, ['P-2']);
  assert.equal(JSON.stringify(sheet.data), before, 'P-1 must not be written when P-2 conflicts');
});

test('충돌 검사: 기대 시각이 없는 기존 행 수정은 거절하고, 새 행 추가는 기대 시각 없이 된다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': 'P-1' })] });
  const before = JSON.stringify(sheet.data);
  assert.equal(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': 'P-1', '세미나명': '기대값 없음' })] }).code, 'CONFLICT');
  assert.equal(JSON.stringify(sheet.data), before);
  assert.deepEqual(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': 'P-7' })] }), { ok: true, inserted: 1, updated: 0, total: 2 });
});

test('충돌 검사: 시트가 시각 앞에 작은따옴표를 남겨도 같은 시각으로 본다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': 'P-1' })] });
  const at = EXPECTED_HEADERS[PLAN_TAB].indexOf('수정일시');
  const stamp = sheet.data[1][at];
  sheet.data[1][at] = "'" + stamp;
  assert.deepEqual(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [based(tabs, PLAN_TAB, 'P-1', { '세미나명': '통과' })] }), { ok: true, inserted: 0, updated: 1, total: 1 });
});

test('충돌 검사: 변경이력 탭은 변경시각을 기준으로 본다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const log = tabs.get('세미나_변경이력');
  const H = (over) => Object.assign({ '기록ID': 'H-1', '세미나ID': 'S-1', '연도': '2026', '대상구분': 'staff', '대상ID': 'T-1', '작업': '수정', '변경전': 'a', '변경후': 'b', '사유': '', '변경자': '가', '변경시각': '2026-03-01T00:00:00.000Z' }, over);
  sem(ctx, { action: 'seminarUpsertRows', tab: '세미나_변경이력', rows: [H({})] });
  const ok = based(tabs, '세미나_변경이력', 'H-1', { '사유': '확인' });
  assert.equal(sem(ctx, { action: 'seminarUpsertRows', tab: '세미나_변경이력', rows: [ok] }).ok, true);
  const stale = Object.assign({}, ok, { '_기대수정일시': '2026-01-01T00:00:00.000Z' });
  assert.equal(sem(ctx, { action: 'seminarUpsertRows', tab: '세미나_변경이력', rows: [stale] }).code, 'CONFLICT');
  assert.equal(log.data.length, 2);
});

test('업서트: 한 번에 200행까지 받고, 201행이나 빈 묶음은 BAD_BATCH로 거절하며 아무것도 쓰지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  const rows = [];
  for (let i = 0; i < 201; i++) rows.push(PLAN({ '기록ID': 'B' + i }));
  assert.equal(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows }).code, 'BAD_BATCH');
  assert.equal(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [] }).code, 'BAD_BATCH');
  assert.equal(sheet.getLastRow(), 1);
  assert.deepEqual(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: rows.slice(0, 200) }), { ok: true, inserted: 200, updated: 0, total: 200 });
  assert.equal(sheet.getLastRow(), 201);
});

test('업서트: 기록ID가 없거나 비었거나 값이 객체면 묶음 전체를 거절하고 아무것도 쓰지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  const ok = PLAN({ '기록ID': 'OK-1' });
  const cases = [
    [ok, PLAN({ '기록ID': '' })],
    [ok, PLAN({ '기록ID': '   ' })],
    [ok, { '세미나명': '키 없음' }],
    [ok, PLAN({ '기록ID': 7 })],
    [ok, PLAN({ '기록ID': 'OK-2', '세미나명': { a: 1 } })],
    [ok, null]
  ];
  for (const rowsCase of cases) {
    assert.equal(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: rowsCase }).code, 'BAD_ROW');
  }
  assert.equal(sheet.getLastRow(), 1);
});

test('업서트: 탭이 없으면 TAB_MISSING, 머리글이 다르면 HEADER_MISMATCH이고 쓰지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  assert.equal(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN()] }).code, 'TAB_MISSING');
  assert.equal(tabs.size, 0);
  const sheet = makeSheet(PLAN_TAB);
  sheet.data.push(['기록ID', '다른열'], ['P-1', '옛값']);
  tabs.set(PLAN_TAB, sheet);
  assert.equal(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN()] }).code, 'HEADER_MISMATCH');
  assert.deepEqual(sheet.data, [['기록ID', '다른열'], ['P-1', '옛값']]);
});

test('읽기: 탭이 없으면 빈 목록이고 오류가 아니며 탭을 만들지 않는다', () => {
  const { ctx, tabs } = makeEnv();
  assert.deepEqual(sem(ctx, { action: 'seminarReadRows', tab: '세미나_참여인원' }), { ok: true, rows: [], truncated: false });
  assert.equal(tabs.size, 0);
});

test('읽기: 빈 행은 건너뛰고, 머리글 이름을 키로 한 객체를 돌려준다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': 'P-1' }), PLAN({ '기록ID': 'P-2', '세미나명': '두번째' })] });
  const sheet = tabs.get(PLAN_TAB);
  sheet.data.splice(2, 0, []);
  const r = sem(ctx, { action: 'seminarReadRows', tab: PLAN_TAB });
  assert.equal(r.ok, true);
  assert.equal(r.truncated, false);
  assert.deepEqual(r.rows.map((x) => x['기록ID']), ['P-1', 'P-2']);
  assert.equal(r.rows[1]['세미나명'], '두번째');
  assert.deepEqual(Object.keys(r.rows[0]), EXPECTED_HEADERS[PLAN_TAB]);
});

test('읽기: 최대 20000행까지 돌려주고, 더 있으면 truncated를 true로 한다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  for (let i = 0; i < 20000; i++) sheet.data.push(['K' + i]);
  let r = sem(ctx, { action: 'seminarReadRows', tab: PLAN_TAB });
  assert.equal(r.rows.length, 20000);
  assert.equal(r.truncated, false);
  sheet.data.push(['K20000']);
  r = sem(ctx, { action: 'seminarReadRows', tab: PLAN_TAB });
  assert.equal(r.rows.length, 20000);
  assert.equal(r.truncated, true);
  assert.equal(r.rows[19999]['기록ID'], 'K19999');
});

test('잠금을 못 잡으면 LOCK_BUSY로 끝내고 시트를 만들거나 쓰지 않는다', () => {
  const { ctx, tabs, locks } = makeEnv({ lockBusy: true });
  assert.equal(sem(ctx, { action: 'seminarEnsureTabs' }).code, 'LOCK_BUSY');
  assert.equal(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN()] }).code, 'LOCK_BUSY');
  assert.equal(sem(ctx, { action: 'seminarReadRows', tab: PLAN_TAB }).code, 'LOCK_BUSY');
  assert.equal(tabs.size, 0);
  assert.deepEqual(locks, { acquired: 0, released: 0 });
});

test('잠금은 잡은 만큼 푼다', () => {
  const { ctx, locks } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN()] });
  sem(ctx, { action: 'seminarReadRows', tab: PLAN_TAB });
  assert.equal(locks.acquired, 3);
  assert.equal(locks.released, 3);
});

test('세미나 액션도 같은 인증을 거친다: 토큰 없음·확인 실패는 AUTH, 공용 계정이 아니면 FORBIDDEN, 시트는 생기지 않는다', () => {
  const bodies = [
    { action: 'seminarEnsureTabs' },
    { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN()] },
    { action: 'seminarReadRows', tab: PLAN_TAB }
  ];
  for (const b of bodies) {
    const noUser = makeEnv({ lookupOk: false });
    assert.equal(post(noUser.ctx, Object.assign({ idToken: 'x' }, b)).code, 'AUTH', b.action);
    assert.equal(post(noUser.ctx, b).code, 'AUTH', b.action);
    assert.equal(noUser.tabs.size, 0, b.action);
    const other = makeEnv({ uid: 'someone-else' });
    assert.equal(post(other.ctx, Object.assign({ idToken: 'x' }, b)).code, 'FORBIDDEN', b.action);
    assert.equal(other.tabs.size, 0, b.action);
  }
});

test('업서트: 1,000행을 넘는 행도 쓰기 전에 행을 늘리고 텍스트 형식으로 쓴다', () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  const sheet = tabs.get(PLAN_TAB);
  // 한 번에 200행까지이므로 여섯 번 나눠 1,200행을 쓴다.
  for (let batch = 0; batch < 6; batch++) {
    const rows = [];
    for (let i = 0; i < 200; i++) rows.push(PLAN({ '기록ID': 'R' + (batch * 200 + i), '시작일': '2027-01-01' }));
    assert.equal(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: rows }).ok, true);
  }
  assert.equal(sheet.getLastRow(), 1201, 'header + 1200 rows');
  assert.ok(sheet.getMaxRows() >= 1201, 'sheet grew before writing past 1000 rows');
  // 1001행 이후에 쓴 칸도 텍스트 형식 범위 안에 있어야 한다
  assert.ok(sheet.formats.some((f) => f.fmt === 'General' && f.r0 <= 1201 && f.r0 + f.nr - 1 >= 1201), 'row 1201 is plain-formatted so the apostrophe is hidden');
  // 날짜 문자열이 그대로 남아 있어야 한다(변환되지 않음)
  assert.equal(sheet.data[1200][EXPECTED_HEADERS[PLAN_TAB].indexOf('시작일')], '2027-01-01');
});

// 통합: 클라이언트 동기화 모듈(seminar-sheet-sync.js)을 실제 수신 코드에 연결해 두 사람이 같은 기록을 고치는 경우를 본다.
const SYNC = require(path.join(__dirname, '..', 'seminar-sheet-sync.js'));
test('통합: 먼저 저장한 쪽이 이기고, 나중 쪽은 충돌을 보고 저장되지 않으며, 최신 내용을 받은 뒤 다시 저장할 수 있다', async () => {
  const { ctx, tabs } = makeEnv();
  const post = async (action, body) => sem(ctx, Object.assign({}, body, { action }));
  const sheet = () => tabs.get(PLAN_TAB);
  const nameOf = (id) => sheet().data.slice(1).find((r) => r[0] === id)[3];

  // A가 새 기록을 올린다
  const A = { version: 1, plans: [PLAN({ '기록ID': 'P-1', '세미나명': '원래', '수정일시': 'T1' })], targets: [], staff: [], history: [] };
  let baseA = SYNC.emptyBase();
  let r = await SYNC.syncOnce({ post, store: A, base: baseA });
  assert.equal(r.ok, true, JSON.stringify(r.report));
  assert.equal(r.report.pushed, 1);
  baseA = r.base;

  // B가 같은 기록을 불러온다
  let B = { version: 1, plans: [], targets: [], staff: [], history: [] };
  let baseB = SYNC.emptyBase();
  r = await SYNC.syncOnce({ post, store: B, base: baseB });
  assert.equal(r.ok, true);
  B = r.store; baseB = r.base;
  assert.equal(B.plans[0]['세미나명'], '원래');

  // A가 먼저 고쳐 저장한다
  A.plans[0]['세미나명'] = 'A가 고침'; A.plans[0]['수정일시'] = 'T2';
  r = await SYNC.syncOnce({ post, store: A, base: baseA });
  assert.equal(r.ok, true);
  assert.equal(nameOf('P-1'), 'A가 고침');

  // B는 옛 내용을 바탕으로 고친다 → 충돌, 시트는 그대로
  B.plans[0]['세미나명'] = 'B가 고침'; B.plans[0]['수정일시'] = 'T1b';
  r = await SYNC.syncOnce({ post, store: B, base: baseB });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'CONFLICT');
  assert.deepEqual(r.report.conflicts.map((c) => c.id), ['P-1']);
  assert.equal(nameOf('P-1'), 'A가 고침', 'the rejected edit must not reach the sheet');

  // B가 최신 내용을 받도록 로컬 기록을 비우고 다시 불러온다
  r = await SYNC.syncOnce({ post, store: { version: 1, plans: [], targets: [], staff: [], history: [] }, base: SYNC.emptyBase() });
  assert.equal(r.ok, true);
  assert.equal(r.store.plans[0]['세미나명'], 'A가 고침');
});

test('통합: 기대 시각이 없이 기존 행을 덮으면 수신 프로그램이 거절하고 시트를 바꾸지 않는다', async () => {
  const { ctx, tabs } = makeEnv();
  sem(ctx, { action: 'seminarEnsureTabs' });
  sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': 'P-1', '세미나명': '원래' })] });
  const before = JSON.stringify(tabs.get(PLAN_TAB).data);
  const res = await Promise.resolve(sem(ctx, { action: 'seminarUpsertRows', tab: PLAN_TAB, rows: [PLAN({ '기록ID': 'P-1', '세미나명': '덮어씀' })] }));
  assert.equal(res.code, 'CONFLICT');
  assert.equal(JSON.stringify(tabs.get(PLAN_TAB).data), before);
});
