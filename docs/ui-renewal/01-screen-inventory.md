> **정정 (2026-12-18, Phase 4 확인):** 상단 메뉴는 7개다. 아래 표의 B2B KPI·계약서 발송이 빠져 있었다.

# UI 리뉴얼 Step 1 — 메뉴 구조 1차 전수 목록

> 정적 코드(`index.html`, `addons-menu.js`, `seminar-menu.js`)만 기준으로 정리했다. 화면별 computed style 과 로그인 후 동작은 아직 확인하지 않았다(`[미확인]` 표시).

## 상단 대메뉴 (index.html:11858–11862)

| 순서 | 메뉴 | 요소 id | data-tab | 세부 구조 |
|---|---|---|---|---|
| 1 | 고객관리 | `crmTabCustomer` | customer | 업체 목록·상세·KPI·지도 등 [미확인 하위 목록] |
| 2 | MOU 진행상황 | `crmTabWorkQueue` | workqueue | 상단 요약·필터·테이블 [미확인] |
| 3 | 메일 설정 | `crmTabMailSettings` | mailsettings | 메일 템플릿 가로 탭 [미확인] |
| 4 | 타공법 비교 | `crmTabBidCompare` | bidcompare | 단일 화면 [미확인] |
| 5 | 찾아가는 세미나 | `crmTabSeminar` | seminar | 좌측 사이드바 10개 메뉴 (아래 참조) |
| 6 | B2B KPI | (정정: 04 단계에서 확인, 누락) | - | [미확인] |
| 7 | 계약서 발송 | (정정: 04 단계에서 확인, 누락) | - | [미확인] |

- 부가기능 ▾ 드롭다운(`crmAddonsBtn` / `crmAddonsPanel`): **협력사 지도** 팝업, **월말실적정리** 틀. (`addons-menu.js`)
- 상단 대메뉴 외 팝업·모달·드롭다운은 전수 목록화하지 않았다. `[미확인]`

## 찾아가는 세미나 좌측 메뉴 (seminar-menu.js:21–)

1. 통합 대시보드 (`overview`)
2. 세미나 기획 (`plan`)
3. 대상 업체 (`targets`)
4. 메일·질문서 (`mail`)
5. 담당자 관리 (`staff`)
6. 일정·자동배정 (`assign`)
7. 방문·후속 관리 (`visit`)
8. 성과 분석 (`analysis`)
9. 연도별 아카이브 (`archive`)
10. 운영 설정 (`settings`)

## 후속 확인 필요

- 고객관리 하위 기능(목록, 상세, 활동이력, KPI, 지도) 중 좌측 사이드바 전환 대상 여부 — 기능 구조 검토 필요.
- 나머지 팝업·모달·계약서 발송 화면 — 로그인 후 실화면 기준으로 재정리 필요.

