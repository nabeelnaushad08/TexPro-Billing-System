-- Exact places. Empty means nobody has marked the place yet.
ALTER TABLE customers ADD COLUMN lat REAL;
ALTER TABLE customers ADD COLUMN lng REAL;
ALTER TABLE customers ADD COLUMN phone2 TEXT NOT NULL DEFAULT '';
ALTER TABLE suppliers ADD COLUMN lat REAL;
ALTER TABLE suppliers ADD COLUMN lng REAL;
ALTER TABLE suppliers ADD COLUMN phone2 TEXT NOT NULL DEFAULT '';

INSERT INTO counters (key, prefix) VALUES ('delivery','DEL-');

-- kind: 'deliver' takes goods to a customer, 'collect' brings goods from a supplier.
-- The place, contact and phones are copied in, so they can be changed for one delivery only.
-- assignee_id is someone with a sign-in. A person without one is only a carrier_name and carrier_phone, and the office updates it for them.
CREATE TABLE deliveries (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('deliver','collect')),
  order_id TEXT REFERENCES orders(id), customer_id TEXT REFERENCES customers(id), supplier_id TEXT REFERENCES suppliers(id),
  place TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', lat REAL, lng REAL,
  contact TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', phone2 TEXT NOT NULL DEFAULT '',
  due_date TEXT, due_time TEXT,
  parcels TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', to_collect_cents INTEGER CHECK (to_collect_cents > 0),
  works_for TEXT NOT NULL DEFAULT 'company' CHECK (works_for IN ('company','third','tied')),
  assignee_id TEXT REFERENCES users(id), carrier_name TEXT NOT NULL DEFAULT '', carrier_phone TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('new','assigned','accepted','on_way','arrived','done','failed','cancelled')),
  received_by TEXT NOT NULL DEFAULT '', result_note TEXT NOT NULL DEFAULT '', done_at TEXT,
  version INTEGER NOT NULL DEFAULT 1, created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((kind = 'deliver' AND customer_id IS NOT NULL AND supplier_id IS NULL) OR (kind = 'collect' AND supplier_id IS NOT NULL AND customer_id IS NULL)),
  CHECK ((lat IS NULL) = (lng IS NULL))
);
CREATE INDEX deliveries_status ON deliveries(status, due_date);
CREATE INDEX deliveries_assignee ON deliveries(assignee_id, status);
CREATE INDEX deliveries_order ON deliveries(order_id);

CREATE TABLE delivery_events (
  id INTEGER PRIMARY KEY, delivery_id TEXT NOT NULL REFERENCES deliveries(id),
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), by_name TEXT NOT NULL,
  what TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', lat REAL, lng REAL
);
CREATE INDEX delivery_events_delivery ON delivery_events(delivery_id);

-- What the delivery person was given at the place. Money counts on the customer's balance only once the office has it in hand:
-- then a payment with the same id is made, which is what stops one cheque from being entered twice.
CREATE TABLE delivery_items (
  id TEXT PRIMARY KEY, delivery_id TEXT NOT NULL REFERENCES deliveries(id),
  kind TEXT NOT NULL CHECK (kind IN ('cheque','cash','return','other')),
  amount_cents INTEGER CHECK (amount_cents > 0), cheque_no TEXT NOT NULL DEFAULT '', bank TEXT NOT NULL DEFAULT '', cheque_date TEXT,
  notes TEXT NOT NULL DEFAULT '', by_id TEXT REFERENCES users(id), by_name TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  received_at TEXT, received_by TEXT, payment_id TEXT REFERENCES payments(id),
  CHECK (kind NOT IN ('cheque','cash') OR amount_cents IS NOT NULL),
  CHECK (kind <> 'cheque' OR (cheque_no <> '' AND cheque_date IS NOT NULL))
);
CREATE INDEX delivery_items_delivery ON delivery_items(delivery_id);
CREATE INDEX delivery_items_waiting ON delivery_items(received_at) WHERE received_at IS NULL;
