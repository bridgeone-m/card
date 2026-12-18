# UI 리뉴얼 Step 0 — 기준 상태 기록 (2026-12-18)

## 저장소 상태

| 항목 | 값 |
|---|---|
| 원격 저장소 | `https://github.com/bridgeone-m/card` (CLAUDE.md 기준 메인 저장소) |
| 원격 main HEAD | `98982321b6de65f31caea1fcb430255f25fb1725` |
| 최신 커밋 | `9898232 feat: 찾아가는 세미나 화면 맨 위에 연도별 요약 카드 (26년·27년)` |
| 작업 폴더 | `C:\Users\User\Documents\NETFORM-card-ui-renewal` (main 을 새로 clone, 미커밋 변경 0건) |
| 작업 브랜치 | `ui/netform-design-renewal` (main 에서 분기, 원격 push 안 함) |
| 복구 지점 | 태그 `backup/pre-ui-renewal-98982321` (main 의 기준 커밋) |

## 기존 로컬 폴더 상태 (읽기만 함, 수정하지 않음)

`C:\Users\User\Desktop\card-site-trade-filter`

- `.git` 파일이 `C:/Users/User/Desktop/card-site/.git/worktrees/card-site-trade-filter` 를 가리키지만 해당 경로가 없어 **유효한 저장소가 아니다** (`fatal: gitfile does not point to a valid repository`).
- `index.html` 해시가 원격 main 과 다르다 → **main 보다 오래된 스냅샷**이다. 세미나 관련 파일(`seminar-*.js`, `seminar-menu.css`)이 없고 `index.html` 안의 "세미나" 문자열도 3건뿐이다(main 은 6건, 별도 파일 다수).
- 로컬 미커밋 변경의 존재 여부는 확인할 수 없다. 이 폴더는 건드리지 않았다.
- 같은 폴더에 `design-refresh.css`(2026-11 디자인 리프레시, 107KB)가 있으며 main 에도 동일 파일이 있다.

## 운영 및 외부 연동 (CLAUDE.md 기준, 변경 없음)

- 운영 URL: https://bridgeone-m.github.io/card/ (GitHub Pages, GitHub Actions 배포 유지)
- Firebase 프로젝트: `pour-dashboard` (projectId 변경 금지)
- Secret `KAKAO_MAP_JS_KEY` 구조 유지
- 수정 금지 저장소: `hansol941201/card`, `tazan0068/customer-card`
- README.md 의 "열기" 링크는 `hansol941201.github.io/card` 를 가리킨다(오래된 주소로 보임 — 기록만 하고 수정하지 않음).

## 실화면 접근 상태

- 운영 URL 을 열면 **비밀번호 입력 화면(로그인 게이트)** 이 나온다. 로그인 이후 화면은 현재 검증하지 못했다.
- 팀 공용 비밀번호는 Claude 가 입력하지 않는다. 로그인 후 화면 캡처·computed style 측정은 사용자가 로그인 상태를 제공하거나 테스트 환경을 지정해야 가능하다.

## 데이터 보호 확인

- 이번 단계는 읽기·브랜치·태그·문서 작성만 수행했다.
- localStorage, IndexedDB, Firebase, 구글시트, Apps Script, 메일(EmailJS), 잔디 연동에는 접근하지 않았다.
