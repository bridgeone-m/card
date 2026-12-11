# 구글시트 KPI 연동 — Apps Script 설정 절차

대상: `sheet-kpi-sync/Code.gs` (고객관리카드 → 구글시트, 단방향)

## 원칙
- 시트에서 Firebase로 되돌리는 경로는 없다. Firebase 데이터는 바꾸지 않는다.
- 웹 앱 주소는 `crmSheetConfig.js`의 `endpoint`에 넣는다. 비어 있으면 카드는 시트로 아무것도 보내지 않는다.
- 토큰(`FIREBASE_API_KEY`, `CARD_SHARED_UID`)은 코드·파일·채팅에 적지 않는다. 스크립트 속성 화면에서만 입력한다.
- 배포(웹 앱 새 배포 또는 갱신)는 사용자 승인 후에만 한다.

## 최초 설정 (한 번만)
1. 구글 시트를 새로 만든다(KPI 분석용). 외부에 공유하지 않는다.
2. 시트에서 확장 프로그램 → Apps Script를 열고, 기존 내용을 지운 뒤 `Code.gs` 내용을 붙여넣는다.
3. 프로젝트 설정 → 스크립트 속성에 두 개를 추가한다.
   - `FIREBASE_API_KEY`: Firebase 웹 API 키
   - `CARD_SHARED_UID`: 고객관리카드 공용 계정의 uid
4. 편집기 위쪽에서 `setupSheets`를 한 번 실행한다. 탭 네 개가 만들어지고, 월별 KPI에 집계 수식이 들어간다. 권한 요청이 뜨면 승인한다.
5. 배포 → 새 배포 → 유형 "웹 앱"
   - 실행 사용자: 나
   - 액세스 권한: 모든 사용자 (토큰이 없으면 응답하지 않는다)
6. 발급된 웹 앱 URL을 `crmSheetConfig.js`의 `endpoint`에 넣고 배포한다(사용자 승인 후).

## 확인
- 빈 토큰으로 POST하면 `AUTH`가 와야 한다(데이터는 쓰이지 않는다).
- 카드를 연 뒤 약 30초 후 한 번 동기화된다. `업체별 종합현황` 탭에 행이 생기면 정상이다.

## 주의
- `KPI1·2·3`은 이 시트가 계산하지 않는다. 팀장님 CSV 파이프라인 값을 `월별 KPI`의 F열에 직접 입력한다.
- 단계 이력의 "변경일시"는 카드가 변화를 감지한 시각이다. 실제 변경 시각이 아니다.
- 첫 동기화 때 이미 있던 단계는 이력을 만들지 않고 기준으로만 저장한다(과거 이력을 지어내지 않기 위해서).
## 배포 방식 (2026-12-11 개정, clasp 직접 배포)
1. 연결 정보 대조: 위 CLAUDE.md 표와 같은 프로젝트·parentId·배포 ID 앞부분인지 확인한다.
2. `sheet-kpi-sync/Code.gs`와 `appsscript.json`을 수신 프로젝트 폴더에 두고 `clasp push -f`.
3. `clasp deploy -i <기존 배포 ID> -d "설명"`: 배포 ID가 그대로라 웹 앱 주소도 바뀌지 않는다.
4. 확인: `listCompanyIds`가 ids를 돌려주고, `verifySummary`가 companies와 이력 행 수를 돌려주면 정상. 두 action 모두 읽기 전용이다.
5. 카드에서 전체 동기화 후 관리자 모드 상세 줄(시트 N/M곳, 누락 0, 중복 0)을 확인한다.

action 목록: upsertCompanies, appendStageEvents, appendUsage (쓰기) / listCompanyIds, verifySummary (읽기 전용)
