-- PYS-32..34 (2026-12-11): money in USD + riel only, purchase batches entered as totals per line,
-- batch costs with owner-defined cost types, and batch (lot) costing: oldest batch sells first.

-- Each order keeps the riel rate of the day it was made, so old invoices don't change with the setting.
ALTER TABLE orders ADD COLUMN khr_rate REAL;
UPDATE orders SET khr_rate = (SELECT CAST(value AS REAL) FROM settings WHERE key = 'khr_rate');

-- Cost types for purchase batches: the owner's own list, like categories.
CREATE TABLE cost_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  name_en TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
INSERT INTO cost_types (id, name, name_en, sort) VALUES
  (1, 'ដឹកជញ្ជូន', 'Shipping', 1),
  (2, 'ដឹកក្នុងប្រទេសចិន', 'China shipping', 2),
  (3, 'កម្រៃភ្នាក់ងារ', 'Agent fee', 3),
  (4, 'ពន្ធគយ', 'Customs', 4),
  (5, 'ផ្សេងៗ', 'Other', 9);

-- Extra costs logged on a batch at any time (before or after it arrives).
CREATE TABLE purchase_costs (
  id INTEGER PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  cost_type_id INTEGER REFERENCES cost_types(id),
  amount REAL NOT NULL,             -- USD
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_pcosts_purchase ON purchase_costs(purchase_id);

-- A batch line is entered as totals: number of items, total grams, total USD.
ALTER TABLE purchase_items ADD COLUMN total_usd REAL;
ALTER TABLE purchase_items ADD COLUMN total_g REAL;
UPDATE purchase_items SET
  total_usd = ROUND(qty * unit_cny / (SELECT cny_rate FROM purchases WHERE id = purchase_items.purchase_id), 2),
  total_g = qty * weight_g;

-- Old purchases' yuan-era costs become cost lines in USD.
INSERT INTO purchase_costs (purchase_id, cost_type_id, amount, note)
  SELECT id, 1, freight_usd, 'freight' FROM purchases WHERE freight_usd > 0;
INSERT INTO purchase_costs (purchase_id, cost_type_id, amount, note)
  SELECT id, 5, other_fees_usd, 'other fees' FROM purchases WHERE other_fees_usd > 0;
INSERT INTO purchase_costs (purchase_id, cost_type_id, amount, note)
  SELECT id, 2, ROUND(domestic_ship_cny / cny_rate, 2), 'China shipping' FROM purchases WHERE domestic_ship_cny > 0;
INSERT INTO purchase_costs (purchase_id, cost_type_id, amount, note)
  SELECT pu.id, 3, ROUND((SELECT SUM(qty * unit_cny) FROM purchase_items WHERE purchase_id = pu.id) * pu.agent_fee_pct / 100 / pu.cny_rate
    + pu.domestic_ship_cny * pu.agent_fee_pct / 100 / pu.cny_rate, 2), 'agent fee'
  FROM purchases pu WHERE pu.agent_fee_pct > 0;

-- Batches (lots): one per stock-in. Cost and selling prices belong to the batch.
-- "remaining" is a cache rebuilt from stock_movements by the Worker after every stock change.
CREATE TABLE lots (
  id INTEGER PRIMARY KEY,
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  purchase_id INTEGER REFERENCES purchases(id),
  purchase_item_id INTEGER REFERENCES purchase_items(id),
  movement_id INTEGER REFERENCES stock_movements(id),
  source TEXT NOT NULL DEFAULT 'purchase',   -- purchase | manual
  unit_cost REAL NOT NULL DEFAULT 0,         -- USD per good unit
  retail_price REAL,
  wholesale_price REAL,
  remaining INTEGER NOT NULL DEFAULT 0,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_lots_variant ON lots(variant_id);

ALTER TABLE stock_movements ADD COLUMN lot_id INTEGER REFERENCES lots(id);

-- Every existing stock-in becomes a batch, at the cost it came in with and today's prices.
INSERT INTO lots (variant_id, purchase_id, purchase_item_id, movement_id, source, unit_cost, retail_price, wholesale_price, received_at)
  SELECT m.variant_id,
    CASE WHEN m.ref_type = 'purchase' THEN m.ref_id END,
    CASE WHEN m.ref_type = 'purchase' THEN (SELECT pi.id FROM purchase_items pi WHERE pi.purchase_id = m.ref_id AND pi.variant_id = m.variant_id LIMIT 1) END,
    m.id,
    CASE WHEN m.ref_type = 'purchase' THEN 'purchase' ELSE 'manual' END,
    COALESCE(m.unit_cost, v.cost, 0), v.retail_price, v.wholesale_price, m.created_at
  FROM stock_movements m JOIN variants v ON v.id = m.variant_id
  WHERE m.type = 'receive' AND m.qty > 0;
UPDATE stock_movements SET lot_id = (SELECT id FROM lots WHERE lots.movement_id = stock_movements.id) WHERE type = 'receive' AND qty > 0;

-- The Worker rebuilds batch balances and sale costs once after this migration.
INSERT INTO settings (key, value) VALUES ('lots_built', '0') ON CONFLICT(key) DO UPDATE SET value = '0';
