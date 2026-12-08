// 잔디 MOU 체결 알림 웹 앱 주소(Google Apps Script). 웹훅 주소(비밀값)는 여기 넣지 않는다 —
// Apps Script 의 스크립트 속성(JANDI_WEBHOOK_URL)에만 있다.
// 웹 앱 URL은 비밀이 아니다. 발송은 Apps Script 쪽에서 카드 공용 계정 토큰을 확인한 뒤에만 일어난다.
// 빈 값이면 발송을 시도하지 않고 "잔디 알림 발송 실패"로 기록된다(체결 상태는 그대로).
window.SHIN2_JANDI_CONFIG = { endpoint: 'https://script.google.com/macros/s/AKfycby8qhqqA66-T6QWDppmXrwpeH6mlmIUKS7w-hSIfRRT2r4DheB9_cQHSVvPfWHGef5lYA/exec' };
