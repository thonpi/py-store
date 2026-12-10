-- Phase 2: money. Every amount received is a payment row; orders.paid_amount stays as their running total.

-- A courier paying out a batch of COD parcels. amount = what actually arrived;
-- fees = collected − arrived, split evenly over the parcels as delivery cost.
CREATE TABLE cod_settlements (
  id INTEGER PRIMARY KEY,
  courier TEXT,
  amount REAL NOT NULL,
  fees REAL NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'aba' CHECK (method IN ('aba', 'cash')),
  received_at TEXT NOT NULL,          -- YYYY-MM-DD
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  amount REAL NOT NULL,               -- negative for a correction or refund
  method TEXT NOT NULL CHECK (method IN ('cod', 'aba', 'cash')),
  settlement_id INTEGER REFERENCES cod_settlements(id),
  received_at TEXT NOT NULL,          -- YYYY-MM-DD, Phnom Penh
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_payments_order ON payments(order_id);
CREATE INDEX idx_payments_received ON payments(received_at);

-- Money already recorded on orders before this migration.
INSERT INTO payments (order_id, amount, method, received_at, note, user_id)
  SELECT id, paid_amount, payment_method, date(updated_at, '+7 hours'), 'opening', created_by FROM orders WHERE paid_amount <> 0;

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY,
  spent_at TEXT NOT NULL,             -- YYYY-MM-DD
  category TEXT NOT NULL,             -- ads_facebook, ads_tiktok, ads_khmer24, packaging, delivery, rent, salary, utilities, platform_fees, other
  amount REAL NOT NULL,
  method TEXT NOT NULL DEFAULT 'aba' CHECK (method IN ('aba', 'cash')),
  note TEXT,
  photo_key TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_expenses_date ON expenses(spent_at);

-- Days from ordering in China to stock on the shelf; used for reorder suggestions.
INSERT INTO settings (key, value) VALUES ('lead_time_days', '20');
