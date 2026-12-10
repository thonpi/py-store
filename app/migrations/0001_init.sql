-- PY Store: Phase 1 schema.
-- Money is stored in USD (REAL). Purchase prices from China are stored in CNY with the rate used.
-- Stock is never stored: it is always SUM(stock_movements.qty) for a variant.

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner', 'staff')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT INTO settings (key, value) VALUES
  ('shop_name', 'PY Store - ហាង ភីវ៉ាយ'),
  ('shop_phone', ''),
  ('cny_rate', '7.1'),            -- CNY per 1 USD
  ('khr_rate', '4000'),           -- KHR per 1 USD
  ('agent_fee_pct', '3'),         -- sourcing agent fee, % of goods + China shipping
  ('retail_margin_pct', '60'),    -- target retail margin, % of selling price
  ('wholesale_markup', '1.6'),    -- wholesale price = cost x this
  ('wholesale_min_qty', '10'),
  ('min_margin_pct', '35'),       -- warn when a retail price gives less than this
  ('low_stock', '5');             -- default low-stock level per SKU

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  retail_margin_pct REAL,         -- NULL = use the shop default
  wholesale_markup REAL
);

CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  platform TEXT,                  -- 1688, Pinduoduo, Taobao, agent, local...
  url TEXT,
  contact TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  name_km TEXT NOT NULL,
  name_en TEXT,
  category_id INTEGER REFERENCES categories(id),
  supplier_id INTEGER REFERENCES suppliers(id),
  source_url TEXT,
  photo_key TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE variants (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
  option TEXT,                    -- e.g. "Black / M"
  weight_g REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,   -- average landed cost per unit, USD
  retail_price REAL NOT NULL DEFAULT 0,
  wholesale_price REAL NOT NULL DEFAULT 0,
  low_stock INTEGER,              -- NULL = shop default
  active INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_variants_product ON variants(product_id);

CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY,
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  qty INTEGER NOT NULL,           -- + in, - out
  type TEXT NOT NULL CHECK (type IN ('receive', 'sale', 'cancel', 'return', 'damage', 'adjust', 'sample')),
  ref_type TEXT,                  -- 'order' | 'purchase'
  ref_id INTEGER,
  unit_cost REAL,
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_moves_variant ON stock_movements(variant_id);

-- A purchase is one batch bought in China and shipped together by the agent/forwarder.
-- Until it is received, its items count as "incoming" with an ETA.
CREATE TABLE purchases (
  id INTEGER PRIMARY KEY,
  code TEXT UNIQUE,
  supplier_id INTEGER REFERENCES suppliers(id),
  forwarder TEXT,
  tracking TEXT,
  status TEXT NOT NULL DEFAULT 'ordered'
    CHECK (status IN ('ordered', 'warehouse', 'shipping', 'received', 'cancelled')),
  cny_rate REAL NOT NULL,
  agent_fee_pct REAL NOT NULL DEFAULT 0,
  domestic_ship_cny REAL NOT NULL DEFAULT 0,
  freight_usd REAL NOT NULL DEFAULT 0,
  other_fees_usd REAL NOT NULL DEFAULT 0,
  alloc TEXT NOT NULL DEFAULT 'weight' CHECK (alloc IN ('weight', 'value')),
  ordered_at TEXT,
  eta TEXT,                       -- expected arrival date in Phnom Penh (YYYY-MM-DD)
  received_at TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE purchase_items (
  id INTEGER PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  qty INTEGER NOT NULL,
  unit_cny REAL NOT NULL,
  weight_g REAL NOT NULL DEFAULT 0,  -- per unit
  received_qty INTEGER,
  damaged_qty INTEGER,
  landed_unit REAL                   -- USD per good unit, set when received
);
CREATE INDEX idx_pitems_variant ON purchase_items(variant_id);

CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  name TEXT,
  type TEXT NOT NULL DEFAULT 'retail' CHECK (type IN ('retail', 'wholesale')),
  province TEXT,
  address TEXT,
  source TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  code TEXT UNIQUE,
  customer_id INTEGER REFERENCES customers(id),
  channel TEXT NOT NULL,          -- facebook, tiktok, khmer24, walkin, other
  tier TEXT NOT NULL DEFAULT 'retail' CHECK (tier IN ('retail', 'wholesale')),
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'confirmed', 'packed', 'shipped', 'delivered', 'paid', 'returned', 'cancelled')),
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  delivery_fee REAL NOT NULL DEFAULT 0,   -- charged to the customer
  delivery_cost REAL NOT NULL DEFAULT 0,  -- paid by the shop to the courier
  total REAL NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cod' CHECK (payment_method IN ('cod', 'aba', 'cash')),
  paid_amount REAL NOT NULL DEFAULT 0,
  courier TEXT,
  tracking TEXT,
  province TEXT,
  address TEXT,
  note TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_orders_customer ON orders(customer_id);
CREATE INDEX idx_orders_created ON orders(created_at);

CREATE TABLE order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  qty INTEGER NOT NULL,
  unit_price REAL NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0
);
CREATE INDEX idx_oitems_order ON order_items(order_id);
CREATE INDEX idx_oitems_variant ON order_items(variant_id);

-- Who changed an order's status, and when.
CREATE TABLE order_events (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  status TEXT NOT NULL,
  note TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_oevents_order ON order_events(order_id);
