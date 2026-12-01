-- Worty 0015: 앱키 입장(v14 E1) · 알림 받은 기기 수(v14 N1), 2026-12-01.
-- app_keys: 폰·PC 입장용 앱키(WORTY-XXXX-XXXX-XXXX). 값 자체는 두지 않고 HMAC(관리 열쇠, 앱키) 만. hint = 끝 4자(설정 화면 「WORTY-••••-••••-PX4A」).
-- pair_codes: QR 로 들어오기 한 번용 번호. code_hash = SHA-256(번호), sealed = 번호로 잠근 앱키(AES-GCM). 5분 뒤 지나면 못 씀, 쓰면 그 자리에서 지움.
-- notifications.push_sent / push_total: 그 알림을 푸시 서비스가 받아 간 기기 수 / 등록된 기기 수(받은편지함 「기기 1대에 보냄」).
CREATE TABLE IF NOT EXISTS app_keys (
  name TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  hint TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pair_codes (
  code_hash TEXT PRIMARY KEY,
  sealed TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
ALTER TABLE notifications ADD COLUMN push_sent INTEGER;
ALTER TABLE notifications ADD COLUMN push_total INTEGER;
