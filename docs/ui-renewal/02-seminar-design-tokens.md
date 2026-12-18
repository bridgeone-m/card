# UI 리뉴얼 Step 2 — 찾아가는 세미나 기준 디자인 토큰 (정적 추출)

기준 파일: `seminar-menu.css` (80줄, 모든 선택자가 `#seminarView` 로 시작), 공통 토큰: `design-refresh.css` `:root` (20–87행).

> 주의: 아래 값은 **CSS 선언값**이다. 브라우저 computed style 측정은 로그인 후 가능하므로 아직 `[미측정]`이다.

## 1. 글꼴

- 본문·숫자 공통: `'Pretendard Variable', 'Pretendard', 'Apple SD Gothic Neo', 'Malgun Gothic', system-ui, …` (design-refresh.css:354)
- 세미나 화면 기본 글자 크기: **13.5px** (`#seminarView.sem-view`, seminar-menu.css:5)
- 제목 `.sem-title`: 15px / 700, 색 `--navy`
- 패널 제목 `h3`: 14px, 색 `--navy`
- 보조 문구 `.sem-hint`: 12.5px, `#64748b`
- 테이블 셀: 행 패딩 `7px 9px`, 표 글자 `inherit`(13.5px), 셀 내 입력 12.5px
- 통계 숫자 `.sem-card b`: 20px / 기본 굵기, 설명 `span` 12.5px
- 연도 요약 카드 숫자 `strong`: 18px, 설명 14px
- 미리보기·코드 `pre`: 12px

## 2. 색상

| 역할 | 값 | 출처 |
|---|---|---|
| 전체 바탕 | `#EFF5FC` (`--bg`) | design-refresh.css:33 |
| 카드·패널 배경 | `#FFFFFF` (`--surface`) | :37 |
| 기본 테두리 | `#DFE8F3` (`--line`) | :41 |
| 주 네이비 (제목·선택) | `#14284B` (`--primary-navy`, `--navy`) | :22, :29 |
| 주요 버튼 hover | `#0D1D3A` (`--navy-700`) | :23 |
| 본문 색 | `#151C2A` (`--text`) | :38 |
| 보조 텍스트 | `#5D6676` (`--text-muted`) | :39 |
| 선택 항목 배경 | `#ECEFF4` (`--soft-blue-2`) | :43 |
| 호버 배경 | `#F2F4F8` (`--soft-blue`) | :42 |
| 표 헤더 배경 | `#f8fafc` (하드코딩) | seminar-menu.css:55 |
| 표 행 구분선 | `#eef1f5` (하드코딩) | :54 |
| 강조 파랑(연도 선택) | `#2b6cb0` (하드코딩) | :83 |
| 성공 메시지 | `#ecfdf3` / `#b7e4c7` / `#14532d` | :34 |
| 정보 메시지 | `#eff6ff` / `#bfdbfe` / `#1e3a8a` | :36 |
| 경고 메시지 | 배경 **깨짐**, 테두리 `#fecdd3`, 글자 `#9f1239` | :35 (아래 이슈 참조) |

- 하드코딩 색(`#64748b`, `#f8fafc`, `#eef1f5`, `#2b6cb0`)이 토큰과 섞여 있다. 공통 토큰화 대상.

## 3. 모양

- 패널·카드 모서리: **10px** (`.sem-panel`, `.sem-card`, `.sem-table-wrap`), 토큰 `--dr-radius-card` 14px 와 불일치
- 버튼·입력: **6px** (`#seminarView button`, `select/input/textarea`), 토큰 `--dr-radius-ctrl` 9px 와 불일치
- 선택 메뉴 강조: 왼쪽 3px 네이비 막대 (`box-shadow: inset 3px 0 0 var(--primary-navy)`, :69) + 굵게 + 배경 `--soft-blue-2`
- 카드 그림자: 없음 (`--dr-shadow-card` 는 design-refresh.css 에서 적용)

## 4. 버튼 · 입력 높이

- 버튼 패딩: `6px 12px` (선언값). 높이는 `font 13.5px` + 패딩 → 약 **30px 내외** `[미측정]`
- 표 안 입력: 패딩 `3px 6px`, 글자 12.5px → 약 **24px 내외** `[미측정]`
- 기본 입력: 패딩 `5px 8px` → 약 **28px 내외** `[미측정]`
- 주요 버튼(`.sem-primary`): 배경 `#14284B`, 글자 `#fff`

## 5. 레이아웃 수치

| 항목 | 값 |
|---|---|
| 세미나 화면 top 오프셋 | `top: 52px` (전역 상단 메뉴 높이 52px 가정) [미측정] |
| 좌측 사이드바 너비 | **184px** (`.sem-nav`, :27) |
| 사이드바 메뉴 버튼 | 패딩 `8px 10px`, 간격 2px |
| 사이드바 패딩 | `10px 8px` |
| 본문 패딩 | `14px 18px 40px` |
| 헤더 패딩 | `10px 16px` |
| 패널 간격 | 하단 14px, 내부 `14px 16px` |
| 카드 그리드 간격 | 10px ~ 14px |
| 모바일 전환 | 760px 이하 사이드바가 상단 가로 스크롤로 변경 (:60–64) |

## 6. 이 기준을 적용할 때 주의

- 세미나 화면은 `position: fixed` 오버레이(`#seminarView`)라서 **다른 대메뉴와 구조가 다르다**. 공통 레이아웃으로 옮길 때 이 오버레이 방식을 그대로 복제하지 말고, 사이드바 규격(184px, 10px 패딩, 선택 막대)만 공통 토큰으로 뽑는다.
- 기존 `#seminarView` 선택자를 바꾸면 세미나 기능이 깨질 수 있으므로 선택자는 건드리지 않는다.

## 7. 발견한 기준 이슈 (수정 보류, 기록만)

- `seminar-menu.css:35` — `background: var(--surface)1f2;` 는 잘못된 선언이다(아마 `#fff1f2` 의도). 브라우저에서는 이 선언이 무시되어 오류 메시지 배경이 투명하게 보일 가능성이 높다 `[미측정]`. 기준 디자인에 영향을 주므로 사용자 승인 후 수정한다.
