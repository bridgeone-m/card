# UI 리뉴얼 Phase 3 — 공통 디자인 시스템 1차 (2026-12-18)

## 무엇을 추가했나

- `design-system.css` (신규, 루트): 토큰 + 공통 컴포넌트. 모든 선택자는 `.nf-ds-` 접두사.
  - 토큰: 글꼴, 역할별 글자 크기(13.5 / 12.5 / 14 / 15 / 20px), 굵기 400·600·700, 색(기존 토큰 재사용), 패널 10px·컨트롤 6px 반경, 컨트롤 높이(버튼 30 / 입력 28 / 표 안 입력 24 / 표 행 32), 간격, 사이드바 184px.
  - 컴포넌트: 레이아웃(`nf-ds-layout`, `nf-ds-sidebar`, `nf-ds-nav-item`, `nf-ds-main`), 화면 제목(`nf-ds-page-head`, `nf-ds-page-title`), 패널(`nf-ds-panel`, `nf-ds-panel-title`, `nf-ds-hint`), 통계 카드(`nf-ds-cards`, `nf-ds-card`), 표(`nf-ds-table-wrap`, `nf-ds-table`), 버튼(`nf-ds-btn`, `--primary`), 입력(`nf-ds-input`, `nf-ds-select`, `nf-ds-field`), 배지·메시지·빈 상태(`nf-ds-badge`, `nf-ds-msg--ok|info|err`, `nf-ds-empty`).
  - `!important` 없음. 기존 화면 선택자를 건드리지 않는다.
- `index.html`: `design-refresh.css` 바로 뒤에 `design-system.css` 링크 한 줄 추가. 기존 화면은 이 클래스를 쓰지 않으므로 화면 변화 없음.
- `seminar-menu.css:35` 수정: `background: var(--surface)1f2` → `background: #fff1f2`. 세미나 오류 메시지 배경이 이제 실제로 옅은 붉은색으로 보인다(이전에는 배경이 적용되지 않았을 것으로 추정).

## 검증 결과

- 미리보기 `docs/ui-renewal/design-system-preview.html` 을 로컬 정적 서버(127.0.0.1:8765)에서 열어 확인.
  - 1280px 폭: 사이드바 **184px**(카드 본체와 같은 border-box 기준), 가로 넘침 없음.
  - 글자: 본문 13.5px, 통계 숫자 20px/700, 화면 제목 15px/700, 패널 반경 10px, 버튼 반경 6px.
  - 760px 이하: 사이드바가 상단 가로 메뉴로 전환.
- 미리보기 글꼴은 Pretendard CDN 로드 실패 시 시스템 고딕으로 대체되었다. 실제 운영 화면과 글꼴 차이 가능.

## 아직 확인하지 못한 것

- 실제 운영 화면(로그인 후)에서의 적용 — 로그인 필요. 이 Phase 에서는 기존 화면에 클래스를 붙이지 않았으므로 기존 화면 변화는 없어야 한다. 단, 실제 페이지에서 `design-system.css` 로딩 후 콘솔 오류가 없는지는 로그인 후 확인 필요.
- 세미나 화면의 실제 computed style 측정 — 로그인 필요.

## 되돌리기

- `index.html` 의 `<link rel="stylesheet" href="design-system.css">` 한 줄을 지우면 된다.
- `seminar-menu.css` 의 `#fff1f2` 수정은 이전 값으로 되돌릴 수 있다(단, 이전 값은 무효 선언이었다).

## 다음 단계 (Phase 4 예정, 별도 승인 필요)

- 고객관리 등 기존 화면에 `.nf-ds-` 클래스를 적용해 사이드바·제목·표 규격을 맞춘다. 이 단계부터 화면 변화가 생기므로 로그인 후 실화면 검수가 필수.
