# UI 리뉴얼 — 미해결 사항·발견 이슈 목록

## 진행을 막는 항목 (사용자 확인 필요)

1. **로그인 정보 필요.** 운영 화면은 비밀번호 게이트가 있다. 로그인 후 화면의 캡처·computed style 측정·회귀 테스트가 불가능하다. 팀 공용 비밀번호는 Claude 가 입력하지 않는다. 사용자가 로그인된 브라우저 세션을 제공하거나, 테스트 환경(로컬 dev 서버 또는 staging)을 지정해야 한다.
2. **작업 범위 확정 필요.** 요청 범위(전체 메뉴 + 공통 디자인 시스템 + 전 화면 검수)는 여러 세션 분량이다. 단계별 승인 방식(예: 1단계 토큰·사이드바, 2단계 고객관리, 3단계 MOU·메일·타공법)으로 진행할지 확인이 필요하다.

## 저장소·환경 이슈

3. `C:\Users\User\Desktop\card-site-trade-filter` 는 유효한 git 저장소가 아니다(`.git` 이 없는 worktree 를 가리킴). main 보다 오래된 스냅샷이다. 이 폴더의 미커밋 변경 여부는 확인 불가.
4. `README.md` 의 "열기" 링크가 `hansol941201.github.io/card` 를 가리킨다. CLAUDE.md 상 운영 URL 은 `bridgeone-m.github.io/card` 이다. 수정은 하지 않았다(문서 변경은 별도 승인).

## 기존 코드 이슈 (발견만, 미수정)

5. `seminar-menu.css:35` — `var(--surface)1f2` 잘못된 선언. 세미나 오류 메시지 배경 깨짐 가능성.
6. 하드코딩 색상이 토큰과 섞여 있음 (`#64748b`, `#f8fafc`, `#eef1f5`, `#2b6cb0` 등). 공통 토큰화 대상.
7. 세미나 버튼·카드 반경(6px / 10px)과 `design-refresh.css` 토큰(9px / 14px)이 다르다. 통일 시 화면 변화가 있으므로 승인 필요.

## 작업 중 주의할 데이터·연동 (변경 금지)

- Firebase projectId `pour-dashboard`, Firestore 규칙, `firebaseConfig.js`
- localStorage 키 (`shin2-seminar-v1` 등), IndexedDB, 세미나 저장 키
- 구글시트 통합(진행 중 별도 작업), Apps Script 수신 코드
- EmailJS 설정·발송 로직, 메일 본문 HTML, 첨부, 발송 이력
- 잔디(JANDI) 알림, 카카오 지도 키
- 2026·2027 세미나 데이터, 협약사·고객관리카드 원본 데이터
