-- The reservation time is local to the event, independent of payment and expiry.
ALTER TABLE ticket_orders
 ADD COLUMN IF NOT EXISTS reservation_time TIME NULL;

ALTER TABLE ticket_reservation_payments
 ADD COLUMN IF NOT EXISTS cash_purpose ENUM('deposit','advance') NULL;
