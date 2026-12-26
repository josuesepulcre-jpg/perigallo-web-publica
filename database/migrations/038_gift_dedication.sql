-- Only the invitation and the buyer's receipt read this optional text.
ALTER TABLE gift_vouchers ADD COLUMN IF NOT EXISTS dedication TEXT NULL;
