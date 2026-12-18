# 프로젝트 기준

메인 저장소:
bridgeone-m/card

메인 브랜치:
main

운영 URL:
https://bridgeone-m.github.io/card/

Firebase:
pour-dashboard

GitHub Pages:
GitHub Actions 방식 유지

Secret:
KAKAO_MAP_JS_KEY 유지

# 작업 원칙

- 고객관리 관련 모든 작업은 bridgeone-m/card 기준
- hansol941201/card 수정 금지
- tazan0068/customer-card 수정 금지
- 작업 시작 전 main 최신 상태 확인
- 기존 Firebase 고객 데이터 초기화/삭제 금지
- 기존 고객정보, 미팅, MOU, 활동이력, 메모, 매출, 시공실적 보존
- Firebase projectId 변경 금지
- KAKAO_MAP_JS_KEY 구조 유지
- 기존 Pages 배포 방식 유지
- 기능 수정 시 기존 운영 데이터와 호환성 우선
- 배포 후 운영 URL 확인

# Apps Script 프로젝트 연결 정보 (2026-12-17 갱신)

배포 전에는 아래 값으로 대조한다. 프로젝트 이름이 비슷하거나 코드 줄 번호가 같다는 이유로 같은 프로젝트라고 판단하지 않는다.
웹 앱 전체 주소는 적지 않는다(카드의 `crmSheetConfig.js`에 있다). 여기에는 ID와 배포 ID 앞부분만 둔다.

| 역할 | 프로젝트 (Script ID) | 배포 ID 앞부분 | 연결 시트 | 현재 버전 |
|---|---|---|---|---|
| 고객관리카드 → 구글시트 수신 웹 앱 | 제목 없는 프로젝트, 시트 안에 묶인(바인딩) 프로젝트 `1_XnfvwqMRg0lBkmEB4YpUgt842EjuSGoADuI0y2AR-JJ3MZAGx_wrl2u` (parentId = 시트 ID 확인됨) | `AKfycbzHnvkL` | `1xWprSMYdHenHVaVoGoPGVhoFNRZW-XoO3J0-fLK7FJg` (고객관리카드(B2B전용시트 토탈)) | 버전 10 (2026-12-18 배포, 저장 충돌 검사 추가. 이전 운영 버전 9) |
| B2B 통합 KPI 대시보드 (읽기 전용 웹 앱) | B2B 통합 KPI 대시보드 (읽기 전용 웹앱), 독립형 `1h28OWTQN9W445yCkcxgdFk3Hy9nkZSVBmQJn1Ub8dDQ0JgTtatCbkbms` | `AKfycbxVUyuJ` (운영) | 대시보드 자체 시트 (수신 시트 아님) | 운영 버전 25 (2026-12-11 되돌림) |

규칙
- 수신 코드는 `sheet-kpi-sync/Code.gs` 하나뿐이다. 대시보드 프로젝트에 붙이지 않는다. (2026-12-10 잘못된 프로젝트에 붙여 넣어 대시보드 운영 버전이 영향을 받았다.)
- 배포 전 확인: 프로젝트 parentId가 시트 ID와 같고, 배포 목록에 대상 배포 ID 앞부분이 있을 때만 `clasp push`와 `clasp deploy -i`를 한다.
- 미해결: 대시보드 편집기의 index.html(약 402KB)은 운영 버전 25의 HTML(약 335KB)과 다르다. 어느 쪽이 최신인지 확인이 필요하다. TrackerPush.js는 staffOnly_를 쓰는데 v25 Code.js에는 정의가 없다.
