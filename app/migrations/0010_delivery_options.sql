-- Delivery options: the owner's own list (In Phnom Penh with a delivery time window, or To provinces),
-- attached to each product and shown on its page on the public shop.

CREATE TABLE delivery_options (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('phnom_penh', 'provinces')),
  time_from TEXT,            -- 'HH:MM', Phnom Penh only
  time_to TEXT,
  fee REAL,                  -- USD; NULL = not shown
  note TEXT,                 -- e.g. "2–3 days", "Free over $20"
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE product_delivery (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  delivery_option_id INTEGER NOT NULL REFERENCES delivery_options(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, delivery_option_id)
);
CREATE INDEX idx_pdelivery_option ON product_delivery(delivery_option_id);

-- Orders sent from the public shop's product page. Each is also sent to the shop's Telegram chat
-- (setting order_chat_id, else the alerts chat). Kept as a record and to limit repeated sends.
CREATE TABLE web_orders (
  id INTEGER PRIMARY KEY,
  product_id INTEGER,          -- a record only: no links, so products and options can still be changed or deleted
  variant_id INTEGER,
  option TEXT,
  qty INTEGER NOT NULL,
  unit_price REAL NOT NULL,
  delivery_option_id INTEGER,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  note TEXT,
  ip TEXT,
  sent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_web_orders_created ON web_orders(created_at);
