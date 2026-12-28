-- A shared invitation is never a payment attempt. The canonical ledger stays unchanged.
CREATE TABLE IF NOT EXISTS ticket_reservation_groups (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 order_id BIGINT UNSIGNED NOT NULL,
 public_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 created_by VARCHAR(190) NOT NULL,
 created_at DATETIME NOT NULL,
 expires_at DATETIME NULL,
 revoked_at DATETIME NULL,
 settled_at DATETIME NULL,
 active_order BIGINT UNSIGNED AS (IF(revoked_at IS NULL,order_id,NULL)) VIRTUAL,
 UNIQUE KEY uq_active_reservation_group (active_order),
 INDEX idx_group_order (order_id),
 CONSTRAINT fk_group_order FOREIGN KEY(order_id) REFERENCES ticket_orders(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ticket_reservation_contributions (
 link_id BIGINT UNSIGNED PRIMARY KEY,
 group_id BIGINT UNSIGNED NOT NULL,
 payer_alias VARCHAR(40) NOT NULL,
 request_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 created_at DATETIME NOT NULL,
 UNIQUE KEY uq_group_request (group_id,request_digest),
 INDEX idx_group_time (group_id,created_at),
 CONSTRAINT fk_contribution_group FOREIGN KEY(group_id) REFERENCES ticket_reservation_groups(id) ON DELETE CASCADE,
 CONSTRAINT fk_contribution_link FOREIGN KEY(link_id) REFERENCES ticket_reservation_links(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
