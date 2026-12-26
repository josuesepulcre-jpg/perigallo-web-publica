-- Only paid vouchers get an indexed digest. The printed code itself is never stored.
ALTER TABLE gift_vouchers
  ADD COLUMN IF NOT EXISTS code_hash CHAR(64) CHARACTER SET ascii NULL,
  ADD COLUMN IF NOT EXISTS delivery_method VARCHAR(16) NOT NULL DEFAULT 'personal',
  ADD COLUMN IF NOT EXISTS delivery_contact VARCHAR(254) NULL,
  ADD COLUMN IF NOT EXISTS delivery_status VARCHAR(16) NULL,
  ADD UNIQUE INDEX IF NOT EXISTS gift_code (code_hash);
