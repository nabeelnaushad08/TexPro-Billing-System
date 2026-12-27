-- Every change to the stock stays on record with its reason. Goods returned join sales, goods received and counts.
CREATE TABLE stock_moves_new (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(12)))),
  product_id TEXT NOT NULL REFERENCES products(id), row_id TEXT NOT NULL, col_id TEXT NOT NULL,
  pcs INTEGER NOT NULL, reason TEXT NOT NULL CHECK (reason IN ('sale','purchase','count','return')),
  ref_id TEXT, date TEXT NOT NULL, created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  note TEXT NOT NULL DEFAULT ''
);
INSERT INTO stock_moves_new (id, product_id, row_id, col_id, pcs, reason, ref_id, date, created_by, created_at)
  SELECT id, product_id, row_id, col_id, pcs, reason, ref_id, date, created_by, created_at FROM stock_moves ORDER BY rowid;
DROP TABLE stock_moves;
ALTER TABLE stock_moves_new RENAME TO stock_moves;
CREATE INDEX stock_moves_product ON stock_moves(product_id, row_id, col_id, pcs);
CREATE INDEX stock_moves_ref ON stock_moves(ref_id);

-- One row for every box in every count, also when the count was the same as the system. A box with no row here was never counted.
-- counted is empty only for counts made before this table existed.
CREATE TABLE stock_counts (
  id TEXT NOT NULL, product_id TEXT NOT NULL REFERENCES products(id), row_id TEXT NOT NULL, col_id TEXT NOT NULL,
  was INTEGER, counted INTEGER, reason TEXT NOT NULL DEFAULT '', user_name TEXT NOT NULL DEFAULT '', user_id TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (id, row_id, col_id)
);
CREATE INDEX stock_counts_box ON stock_counts(product_id, row_id, col_id, at);
INSERT INTO stock_counts (id, product_id, row_id, col_id, user_name, user_id, at)
  SELECT m.id, m.product_id, m.row_id, m.col_id, coalesce(u.name, ''), m.created_by, m.created_at FROM stock_moves m LEFT JOIN users u ON u.id = m.created_by WHERE m.reason = 'count';

-- The exact sizes of a line written straight on a bill: [{"r":"whitehl","c":"32","pcs":12}]. Empty = not known, so stock was not changed.
ALTER TABLE invoice_lines ADD COLUMN boxes TEXT;

-- What came back with a payment of the method 'return'. cost_cents is for one piece, from the original bill, and empty when that is not known.
CREATE TABLE return_items (
  id TEXT PRIMARY KEY, payment_id TEXT NOT NULL REFERENCES payments(id), sort INTEGER NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id), row_group TEXT NOT NULL, col_group TEXT NOT NULL, description TEXT NOT NULL,
  pcs INTEGER NOT NULL CHECK (pcs > 0), value_cents INTEGER NOT NULL CHECK (value_cents >= 0), cost_cents INTEGER,
  boxes TEXT NOT NULL, damaged INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX return_items_payment ON return_items(payment_id);
-- For returns only: 'items' = listed above, 'none' = no goods to record, empty = nobody has said yet.
ALTER TABLE payments ADD COLUMN goods TEXT CHECK (goods IN ('items','none'));
