-- Existing links are deliberately left unscheduled.
ALTER TABLE ticket_reservation_links
 ADD COLUMN IF NOT EXISTS reminder_channel ENUM('email','whatsapp') NULL,
 ADD COLUMN IF NOT EXISTS reminder_due_utc DATETIME NULL,
 ADD COLUMN IF NOT EXISTS reminder_done_utc DATETIME NULL,
 ADD INDEX IF NOT EXISTS idx_reservation_reminders (reminder_channel,status,reminder_done_utc,reminder_due_utc);
