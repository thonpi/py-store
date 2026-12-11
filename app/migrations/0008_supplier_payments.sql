-- PYS-38 (2026-12-11): payments to the wholesale store / agent for a batch's goods (deposit, balance…).
-- Cash flow counts stock bought on the day it was paid; what is still owed shows on the batch and the dashboard.
-- Batch costs (shipping, customs…) are not part of this: they count as paid on the day they are logged.
CREATE TABLE purchase_payments (
  id INTEGER PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  amount REAL NOT NULL,            -- USD
  paid_at TEXT NOT NULL,           -- YYYY-MM-DD (Phnom Penh)
  method TEXT,                     -- aba | cash
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_ppay_purchase ON purchase_payments(purchase_id);

-- Batches entered before this change were paid in full on their ordered date.
INSERT INTO purchase_payments (purchase_id, amount, paid_at, note)
  SELECT pu.id, ROUND(SUM(COALESCE(pi.total_usd, pi.qty * pi.unit_cny / pu.cny_rate)), 2),
    COALESCE(pu.ordered_at, date(pu.created_at, '+7 hours')), 'opening'
  FROM purchases pu JOIN purchase_items pi ON pi.purchase_id = pu.id
  WHERE pu.status != 'cancelled'
  GROUP BY pu.id;
