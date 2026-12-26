-- Money is stored in whole cents and quantities in whole pieces, so sums are always exact.
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','staff')),
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE login_attempts (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX login_attempts_key ON login_attempts(key, at);

-- Running numbers for orders, supplier orders and receipts. Bills are numbered per bill type.
CREATE TABLE counters (key TEXT PRIMARY KEY, prefix TEXT NOT NULL, next INTEGER NOT NULL DEFAULT 1);
CREATE TABLE bill_types (
  key TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  show_company INTEGER NOT NULL DEFAULT 1,
  prefix TEXT NOT NULL DEFAULT '',
  next INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
  opening_cents INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE customers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '', town TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '', whatsapp TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  discount_bp INTEGER NOT NULL DEFAULT 0,
  discount_show TEXT NOT NULL DEFAULT 'full' CHECK (discount_show IN ('full','amount','hidden')),
  bill_type TEXT REFERENCES bill_types(key),
  credit_days INTEGER NOT NULL DEFAULT 0,
  credit_limit_cents INTEGER NOT NULL DEFAULT 0,
  opening_cents INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- A product is an order sheet: rows x columns, each belonging to a price group.
CREATE TABLE products (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT '',
  supplier_id TEXT REFERENCES suppliers(id),
  unit_key TEXT NOT NULL DEFAULT 'doz',
  layout TEXT NOT NULL,
  discountable INTEGER NOT NULL DEFAULT 1,
  track_stock INTEGER NOT NULL DEFAULT 0,
  low_pcs INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE prices (
  product_id TEXT NOT NULL REFERENCES products(id), row_group TEXT NOT NULL, col_group TEXT NOT NULL,
  price_cents INTEGER, cost_cents INTEGER,
  PRIMARY KEY (product_id, row_group, col_group)
);
CREATE TABLE customer_prices (
  customer_id TEXT NOT NULL REFERENCES customers(id), product_id TEXT NOT NULL REFERENCES products(id),
  row_group TEXT NOT NULL, col_group TEXT NOT NULL, price_cents INTEGER NOT NULL,
  PRIMARY KEY (customer_id, product_id, row_group, col_group)
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('customer','supplier')),
  customer_id TEXT REFERENCES customers(id), supplier_id TEXT REFERENCES suppliers(id),
  date TEXT NOT NULL, due_date TEXT,
  status TEXT NOT NULL CHECK (status IN ('open','checked','billed','delivered','cancelled','sent','received')),
  notes TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((kind = 'customer' AND customer_id IS NOT NULL) OR (kind = 'supplier' AND supplier_id IS NOT NULL))
);
CREATE INDEX orders_kind ON orders(kind, status, date);
CREATE INDEX orders_customer ON orders(customer_id);
CREATE INDEX orders_supplier ON orders(supplier_id);
-- The layout is copied into the order, so later changes to a product never alter old orders.
CREATE TABLE order_sheets (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), product_id TEXT NOT NULL REFERENCES products(id),
  title TEXT NOT NULL, layout TEXT NOT NULL, unit_label TEXT NOT NULL, unit_pcs INTEGER NOT NULL CHECK (unit_pcs > 0),
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX order_sheets_order ON order_sheets(order_id);
CREATE TABLE order_cells (
  sheet_id TEXT NOT NULL REFERENCES order_sheets(id) ON DELETE CASCADE, row_id TEXT NOT NULL, col_id TEXT NOT NULL,
  ordered_pcs INTEGER NOT NULL CHECK (ordered_pcs >= 0),
  supplied_pcs INTEGER CHECK (supplied_pcs >= 0),
  PRIMARY KEY (sheet_id, row_id, col_id)
);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, type_key TEXT NOT NULL REFERENCES bill_types(key),
  title TEXT NOT NULL, show_company INTEGER NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id), order_id TEXT REFERENCES orders(id),
  date TEXT NOT NULL, due_date TEXT,
  discount_mode TEXT NOT NULL CHECK (discount_mode IN ('percent','amount')),
  discount_value INTEGER NOT NULL DEFAULT 0,
  discount_show TEXT NOT NULL CHECK (discount_show IN ('full','amount','hidden')),
  gross_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
  notes TEXT NOT NULL DEFAULT '', void INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (total_cents = gross_cents - discount_cents AND total_cents >= 0)
);
CREATE INDEX invoices_customer ON invoices(customer_id, date);
CREATE INDEX invoices_date ON invoices(date);
CREATE TABLE invoice_lines (
  id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL REFERENCES invoices(id), sort INTEGER NOT NULL,
  sheet_id TEXT, product_id TEXT REFERENCES products(id), row_group TEXT, col_group TEXT,
  description TEXT NOT NULL, unit_label TEXT NOT NULL, unit_pcs INTEGER NOT NULL CHECK (unit_pcs > 0),
  pcs INTEGER NOT NULL CHECK (pcs > 0), rate_cents INTEGER NOT NULL CHECK (rate_cents >= 0),
  amount_cents INTEGER NOT NULL, net_cents INTEGER NOT NULL, discountable INTEGER NOT NULL DEFAULT 1,
  cost_cents INTEGER,
  CHECK (amount_cents = pcs * rate_cents)
);
CREATE INDEX invoice_lines_invoice ON invoice_lines(invoice_id);
-- The primary key is what stops an order sheet from ever being billed twice.
CREATE TABLE invoice_sheets (sheet_id TEXT PRIMARY KEY REFERENCES order_sheets(id), invoice_id TEXT NOT NULL REFERENCES invoices(id));
CREATE INDEX invoice_sheets_invoice ON invoice_sheets(invoice_id);

CREATE TABLE payments (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  customer_id TEXT REFERENCES customers(id), supplier_id TEXT REFERENCES suppliers(id),
  invoice_id TEXT REFERENCES invoices(id),
  date TEXT NOT NULL, method TEXT NOT NULL CHECK (method IN ('cash','cheque','bank','return')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  cheque_no TEXT, bank TEXT, cheque_date TEXT,
  cheque_status TEXT CHECK (cheque_status IN ('in_hand','deposited','cleared','bounced')),
  status_date TEXT,
  notes TEXT NOT NULL DEFAULT '', void INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((direction = 'in' AND customer_id IS NOT NULL) OR (direction = 'out' AND supplier_id IS NOT NULL)),
  CHECK (method <> 'cheque' OR (cheque_no IS NOT NULL AND cheque_date IS NOT NULL AND cheque_status IS NOT NULL))
);
CREATE INDEX payments_customer ON payments(customer_id);
CREATE INDEX payments_supplier ON payments(supplier_id);
CREATE INDEX payments_date ON payments(date);
CREATE INDEX payments_cheque ON payments(cheque_status, cheque_date) WHERE method = 'cheque';

CREATE TABLE supplier_bills (
  id TEXT PRIMARY KEY, supplier_id TEXT NOT NULL REFERENCES suppliers(id), order_id TEXT REFERENCES orders(id),
  bill_no TEXT NOT NULL DEFAULT '', date TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  notes TEXT NOT NULL DEFAULT '', void INTEGER NOT NULL DEFAULT 0, created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX supplier_bills_supplier ON supplier_bills(supplier_id);

CREATE TABLE expenses (
  id TEXT PRIMARY KEY, date TEXT NOT NULL, category TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  notes TEXT NOT NULL DEFAULT '', void INTEGER NOT NULL DEFAULT 0, created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX expenses_date ON expenses(date);

CREATE TABLE stock_moves (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(12)))),
  product_id TEXT NOT NULL REFERENCES products(id), row_id TEXT NOT NULL, col_id TEXT NOT NULL,
  pcs INTEGER NOT NULL, reason TEXT NOT NULL CHECK (reason IN ('sale','purchase','count')),
  ref_id TEXT, date TEXT NOT NULL, created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX stock_moves_product ON stock_moves(product_id, row_id, col_id, pcs);
CREATE INDEX stock_moves_ref ON stock_moves(ref_id);

CREATE TABLE push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id));
CREATE TABLE audit (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  user_name TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', ref_id TEXT
);
CREATE INDEX audit_ref ON audit(ref_id);
