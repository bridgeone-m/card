'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('./jandi-send-admin-core.js');

const COS = [
  { id: 'a', name: '가 업체', code: 'B2B001', jandiNewCompanyNotice: { status: 'sent', at: '2026-12-05T01:00:00.000Z' }, jandiMouNotice: { status: 'failed', at: '2026-12-07T01:00:00.000Z', code: 'JANDI_HTTP_500' } },
  { id: 'b', name: '나 업체', code: 'B2B002', jandiUpdateNotice: { status: 'unknown', eventId: 'e1', at: '2026-12-08T02:00:00.000Z', changes: [{ label: '대표자', before: 'x', after: 'y' }] } },
  { id: 'c', name: '다 업체', code: 'B2B003', deletedAt: '2026-12-01', jandiNewCompanyNotice: { status: 'failed', at: '2026-12-02T00:00:00.000Z' } },
  { id: 'd', name: '라 업체' },
];

test('자동 발송 설정: 기본 켜짐, 끄면 저장되고 다시 읽는다', () => {
  const mem = {};
  const storage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  const s = core.autoSettings(storage);
  assert.equal(s.isOn('newCompany'), true);
  assert.equal(s.isOn('mou'), true);
  s.set('mou', false);
  assert.equal(core.autoSettings(storage).isOn('mou'), false);
  assert.equal(core.autoSettings(storage).isOn('newCompany'), true);
  // 저장소가 깨져 있어도 기본값으로 동작
  assert.equal(core.autoSettings({ getItem: () => '{broken' }).isOn('mou'), true);
});

test('행: 업체마다 유형별 마지막 상태만, 삭제된 업체는 뺀다, 최신순', () => {
  const rows = core.buildRows(COS);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.companyId + ':' + r.type), ['b:customerUpdate', 'a:mou', 'a:newCompany']);
  assert.equal(rows[0].statusLabel, '확인 필요');
  assert.equal(rows[0].b2bCode, 'B2B002');
  assert.equal(rows[1].topic, '기존 MOU 체결 토픽');
  assert.equal(rows[2].topic, '신규 업체 전용 토픽');
});

test('상단 4칸: 대기 = 응답 미확인, 성공으로 세지 않는다', () => {
  const s = core.summarize(core.buildRows(COS));
  assert.deepEqual(s, { total: 3, sent: 1, failed: 1, pending: 1 });
});

test('필터: 기간·업체명·유형·상태', () => {
  const rows = core.buildRows(COS);
  assert.equal(core.filterRows(rows, { type: 'mou' }).length, 1);
  assert.equal(core.filterRows(rows, { status: 'sent' }).length, 1);
  assert.equal(core.filterRows(rows, { q: '나' }).length, 1);
  assert.equal(core.filterRows(rows, { from: '2026-12-07', to: '2026-12-07' }).length, 1);
  assert.equal(core.filterRows(rows, { from: '2026-12-06' }).length, 2);
  assert.equal(core.filterRows(rows, { type: 'all', status: 'all', q: '' }).length, 3);
});

test('수동 발송: 같은 유형이 성공했으면 막는다, 고객정보 수정은 수동 대상이 아니다', () => {
  const row = { newCompany: COS[0].jandiNewCompanyNotice, mou: COS[0].jandiMouNotice };
  assert.equal(core.canManualSend(row, 'newCompany').ok, false);
  assert.match(core.canManualSend(row, 'newCompany').reason, /중복/);
  assert.equal(core.canManualSend(row, 'mou').ok, true, '실패한 건은 수동으로 다시 보낼 수 있다');
  assert.equal(core.canManualSend({}, 'newCompany').ok, true);
  assert.equal(core.canManualSend({}, 'customerUpdate').ok, false);
});

test('재발송 정책: 실패는 바로, 확인 필요는 확인 후, 성공은 대상 아님', () => {
  assert.deepEqual(core.resendPolicy({ status: 'failed' }), { can: true, confirm: false });
  assert.deepEqual(core.resendPolicy({ status: 'unknown' }), { can: true, confirm: true });
  assert.equal(core.resendPolicy({ status: 'sent' }).can, false);
});
