# 찾아가는 세미나 수신 — 테스트 환경 설정 절차

이 절차는 **테스트 전용**이다. 운영 수신 코드(`sheet-kpi-sync/Code.gs`)를 운영 Apps Script에 붙이거나 운영 배포를 바꾸지 않는다.
시크릿 값, 웹 앱 주소, 토큰은 이 문서나 저장소에 적지 않는다.

## 1. 테스트 시트 (바인딩 대상)

- 제목: `[TEST] 세미나 수신 검증` (2026-12-17 Google 스프레드시트 목록에서 확인. 소유자는 로그인한 계정 "나", 공유 표시 없음)
- 링크: https://docs.google.com/spreadsheets/d/1cFRGVc4lzRut4r2rQtm3lQlBic1oJQRtM2-96MdCDx0/edit
- 시트 ID: `1cFRGVc4lzRut4r2rQtm3lQlBic1oJQRtM2-96MdCDx0`
- 사용하지 않는 시트: `110rJ6zQLPbBPzVIPW-xGiGLel2ViHJB404A41Sz44rU` (커넥터로 만들었고 Apps Script에 바인딩되지 않았다. 쓰지 않는다)

## 2. 테스트 Apps Script 프로젝트

- 테스트 프로젝트 ID는 `1_JfPXwEae…`로 시작한다. 시트 ID와 일치하는 바인딩 프로젝트다.
- 편집기는 시트 소유 계정(clasp 로그인 계정)으로 연다. 같은 브라우저에 다른 Google 계정이 기본값으로 로그인되어 있으면 링크가 그 계정으로 열릴 수 있으므로, 편집기 우측 상단 계정을 확인한 뒤 `setupSheets` 실행과 배포를 한다.
- 운영 프로젝트 `1_XnfvwqMRg0…`(운영 수신), 대시보드 프로젝트 `1h28OWTQN9…`에는 아무것도 하지 않는다.

## 3. 스크립트 속성 (편집기 → 프로젝트 설정 → 스크립트 속성)

| 속성 | 값 | 설명 |
|---|---|---|
| `TEST_SHEET_ID` | `1cFRGVc4lzRut4r2rQtm3lQlBic1oJQRtM2-96MdCDx0` | 이 시트에서만 동작한다. 바인딩 시트가 다르면 모든 요청을 거부한다. |
| `TEST_SECRET` | 아래 명령으로 만든 32자 이상 임의 값 | 요청 본문의 `testSecret`과 같아야 통과한다. 로컬 파일에만 보관한다. |
| `TEST_WRITES` | `off` (기본값) | 검증을 실행하는 동안에만 `on`으로 바꾼다. 끝나면 바로 `off`. |

**넣지 않는다:** `FIREBASE_API_KEY`, `CARD_SHARED_UID`. 운영 인증정보는 테스트 프로젝트에 두지 않는다. 테스트 복사본은 운영 Firebase를 호출하지 않는다.

시크릿 생성 (PowerShell, 출력값을 스크립트 속성에 붙여 넣고 로컬 파일에도 저장):

```powershell
$b = New-Object byte[] 32; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join ''
```

## 4. 배포

1. 편집기에서 `setupSheets`를 한 번 실행하고 권한을 승인한다. (테스트 시트에 세미나 탭과 머리글을 만든다.)
2. 배포 → 배포 관리 → 테스트 배포(`TEST seminar receiver`)를 편집하고 **새 버전**으로 배포한다. 웹 앱 주소는 그대로다.
3. 액세스는 **모든 사용자**로 둔다. 익명 요청을 받아야 검증할 수 있다. 막는 것은 `TEST_SECRET`과 `TEST_SHEET_ID`다. 시크릿이 없으면 모든 요청이 `AUTH`로 거부된다.
4. 웹 앱 주소는 배포 관리에서 복사해 로컬 파일 `test-receiver\web-app-url.txt`에 저장한다. (저장소에 넣지 않는다)
5. 운영 배포 `AKfycbzHnvkL…`와 대시보드 배포는 건드리지 않는다.

## 5. 검증 실행 (검증 시점에만)

1. 스크립트 속성 `TEST_WRITES`를 `on`으로 바꾼다.
2. PowerShell에서 (경로는 로컬 파일 위치에 맞춘다):

```powershell
$env:TEST_SECRET = Get-Content "<로컬 경로>\test-secret.txt"
node "<로컬 경로>\test-receiver\checks.cjs"
```

3. 실행이 끝나면 `TEST_WRITES`를 `off`로 되돌린다. 결과 로그는 `test-receiver\checks-*.log`에 남는다.

## 6. 게이트 검사 (오프라인, 외부 호출 없음)

```powershell
node "<로컬 경로>\test-receiver\gate-check.cjs"
```

기대 결과: `summary pass=11 fail=0 outbound_calls_total=0`.
이 검사는 시크릿 없음, 틀린 시크릿, 짧은 시크릿, 바인딩 시트 불일치, 운영 시트 ID 설정, 운영 로그인 토큰만 있는 요청, 쓰기 스위치 꺼짐을 확인한다.

## 7. 운영 데이터·인증정보 접근이 없다는 확인

- 테스트 복사본은 `UrlFetchApp`(Firebase 호출)을 쓰지 않는다. 게이트 검사에서 외부 호출 수 0을 확인했다.
- `CARD_SHARED_UID`와 `FIREBASE_API_KEY`는 테스트 복사본에서 읽지 않는다.
- 운영 시트 ID(`1xWprS…`)는 차단 가드 안에만 있다. 바인딩 시트가 그 ID이면 거부한다.
- 운영 Script ID, 운영 배포 ID, 대시보드 프로젝트 ID는 테스트 복사본에 없다.
