# 잔디 알림 Apps Script 배포 절차

대상: `apps-script-jandi/Code.gs` (고객관리카드 → 잔디 MOU 체결 알림 웹 앱)

## 원칙
- 운영 배포 ID `AKfycby8qhqqA66-T6QWDppmXrwpeH6mlmIUKS7w-hSIfRRT2r4DheB9_cQHSVvPfWHGef5lYA` 는 사용자 승인 없이 바꾸지 않는다.
  새 버전을 올리더라도 **같은 배포 ID** 를 갱신해야 웹 앱 URL이 바뀌지 않는다(`clasp redeploy <배포ID>`).
- 스크립트 속성(`JANDI_WEBHOOK_URL`, `JANDI_NEW_COMPANY_WEBHOOK_URL`, `FIREBASE_API_KEY`, `CARD_SHARED_UID`)은 코드·파일·채팅에 적지 않는다. 속성 화면에서만 입력한다.
- 업무 유형별 웹훅: MOU 체결·고객정보 수정은 `JANDI_WEBHOOK_URL`(공용), 신규 업체 등록은 `JANDI_NEW_COMPANY_WEBHOOK_URL`(전용). 새 유형은 `Code.gs`의 `EVENT_ROUTES`에 한 줄 추가한다.
- 신규 업체 전용 웹훅 속성은 주소를 받기 전까지 비워 둔다. 비어 있으면 신규 업체 알림은 "설정 없음"으로 실패 기록만 남고 다른 토픽으로 가지 않는다.
- `.clasp.json`(프로젝트 연결)과 `.clasprc.json`(로그인 정보)은 저장소에 올리지 않는다. `.gitignore` 에 제외되어 있다.

## 최초 설정 (사용자가 직접, 한 번만)
1. Node.js 22 이상 설치 확인.
2. `npm install -g @google/clasp` 로 clasp 설치.
3. `clasp login` 실행 → 브라우저에서 Google 계정으로 로그인 (계정은 Apps Script 프로젝트 소유 계정).
4. 기존 프로젝트 ID 확인: script.google.com → 프로젝트 설정 → 스크립트 ID 복사.
5. `apps-script-jandi` 폴더에서 `clasp clone <스크립트ID>` 또는 `.clasp.json` 을 직접 만들어 `{"scriptId":"<스크립트ID>","rootDir":"."}` 를 넣는다. 이 파일은 커밋하지 않는다.

## 코드 올리기 (배포 전 확인만, 운영 반영 아님)
- `clasp push` → Apps Script 프로젝트의 코드만 바뀐다. 웹 앱 URL과 운영 응답은 바뀌지 않는다.
- 모의 테스트: `node --test Code.test.cjs` (실제 잔디·Google 호출 없음).

## 운영 배포 갱신 (사용자 승인 후에만)
1. `clasp version "<설명>"` → 새 버전 번호 생성.
2. `clasp redeploy AKfycby8q...lYA <버전번호>` → 기존 배포 ID를 새 버전으로 갱신.
3. 갱신 후 웹 앱 URL이 그대로인지 확인하고, 빈 토큰 POST 로 `AUTH` 응답이 오는지 확인한다(잔디 발송 없음).

## 하면 안 되는 것
- `clasp deploy` 로 새 배포를 만들기 → URL이 바뀌어 카드 설정과 어긋난다.
- 스크립트 속성 값을 채팅·파일·커밋에 적기.
- 승인 없이 실제 잔디 방에 테스트 메시지 보내기.
