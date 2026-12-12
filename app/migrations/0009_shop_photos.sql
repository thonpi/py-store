-- Public shop page: several photos per product, and a switch to keep a product off the public shop.
-- products.photo_key stays as the cover (the first photo), kept in step by the Worker.

ALTER TABLE products ADD COLUMN public INTEGER NOT NULL DEFAULT 1;

CREATE TABLE product_photos (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  key TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_pphotos_product ON product_photos(product_id, sort);

-- Each product's existing photo becomes its first photo.
INSERT INTO product_photos (product_id, key, sort) SELECT id, photo_key, 0 FROM products WHERE photo_key IS NOT NULL;
