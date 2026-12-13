-- Online shop activity (PYS-41): anonymous daily counts per product. No names, phones, IPs or cookies:
-- only "how many" per day (Phnom Penh date), product (0 = the shop as a whole) and event.
-- visit = someone opened the shop, view = a product page, chat = Telegram/Messenger button,
-- call = a call button, order = an order sent with the website form.
CREATE TABLE shop_stats (
  day TEXT NOT NULL,
  product_id INTEGER NOT NULL DEFAULT 0,
  event TEXT NOT NULL CHECK (event IN ('visit', 'view', 'chat', 'call', 'order')),
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, product_id, event)
) WITHOUT ROWID;
CREATE INDEX idx_shop_stats_product ON shop_stats(product_id, day);
