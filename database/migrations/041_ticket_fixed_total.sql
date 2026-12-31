-- NULL preserves base pricing for every existing type. No orders are changed.
ALTER TABLE ticket_types
  ADD COLUMN IF NOT EXISTS fixed_total_cents INT UNSIGNED NULL DEFAULT NULL AFTER price_cents;
