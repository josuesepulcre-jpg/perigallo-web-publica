-- Separate outbox. No backfill and no change to the original payment ledger.
CREATE TABLE IF NOT EXISTS holded_reservation_receipts (
    payment_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    status ENUM('pending','processing','verifying','synced','requires_review') NOT NULL,
    document_id VARCHAR(80) NULL UNIQUE,
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    next_attempt_at DATETIME NULL,
    error_code VARCHAR(80) NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    INDEX idx_holded_reservation_due (status,next_attempt_at),
    CONSTRAINT fk_holded_reservation_receipt FOREIGN KEY(payment_id)
        REFERENCES ticket_reservation_payments(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
