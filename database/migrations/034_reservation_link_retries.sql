-- A link can have several finished attempts but only one open checkout.
-- Redsys order and receipt uniqueness are unchanged.
ALTER TABLE payment_attempts
 ADD COLUMN IF NOT EXISTS open_reservation_link_id BIGINT UNSIGNED
   AS (CASE WHEN status='created' THEN reservation_link_id ELSE NULL END) VIRTUAL,
 ADD UNIQUE INDEX IF NOT EXISTS uq_open_reservation_link (open_reservation_link_id),
 ADD INDEX IF NOT EXISTS idx_payment_reservation_link (reservation_link_id),
 DROP INDEX IF EXISTS uq_payment_reservation_link;

-- NULL means no deadline was requested. Existing deadlines are not changed.
ALTER TABLE ticket_reservation_links MODIFY COLUMN expires_at DATETIME NULL;
