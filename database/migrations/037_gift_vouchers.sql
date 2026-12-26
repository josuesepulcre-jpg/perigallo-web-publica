-- Independent of dated admissions. Only Reservas owns table availability and redemption.
CREATE TABLE IF NOT EXISTS gift_vouchers (
  reference CHAR(12) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  environment ENUM('test','production') NOT NULL,
  receipt_hash CHAR(64) CHARACTER SET ascii NOT NULL UNIQUE,
  voucher_hash CHAR(64) CHARACTER SET ascii NULL UNIQUE,
  buyer_email VARCHAR(254) NOT NULL,
  people TINYINT UNSIGNED NOT NULL,
  amount_cents INT UNSIGNED NOT NULL,
  status ENUM('pending','denied','paid','void') NOT NULL DEFAULT 'pending',
  response_code CHAR(4) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at DATETIME NULL,
  emailed_at DATETIME NULL,
  origin_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  INDEX gift_throttle (origin_hash, created_at),
  INDEX gift_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
