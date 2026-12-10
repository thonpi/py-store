-- Phase 3: wholesale credit and shop contact details used on invoices, labels and the public catalogue.
ALTER TABLE customers ADD COLUMN credit_limit REAL NOT NULL DEFAULT 0;  -- 0 = no credit allowed beyond COD

INSERT INTO settings (key, value) VALUES
  ('shop_address', ''),
  ('shop_messenger', ''),   -- e.g. https://m.me/pystore
  ('shop_telegram', ''),    -- e.g. https://t.me/pystore
  ('catalog_enabled', '0'); -- 1 = public catalogue at /shop is on
