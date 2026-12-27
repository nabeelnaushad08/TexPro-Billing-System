-- One picture for each product, in two sizes: a small one for the order screens and a larger one for a closer look.
-- They are kept here, in the database, so the backup has them and no other storage service is needed.
CREATE TABLE product_pictures (
  product_id TEXT PRIMARY KEY REFERENCES products(id), small BLOB NOT NULL, large BLOB NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Empty when there is no picture. It changes with every new picture, so a device can keep the ones it has for good.
ALTER TABLE products ADD COLUMN picture TEXT;
