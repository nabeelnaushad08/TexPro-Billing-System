-- Labeling people: they get goods and materials from us, label and pack them, and send them back, often part by part.
-- A new kind of login. The old column only accepted the kinds known then, so it is replaced; what each person is stays the same.
ALTER TABLE users ADD COLUMN kind TEXT NOT NULL DEFAULT 'accounts' CHECK (kind IN ('manager','orders','stores','accounts','delivery','labeling'));
UPDATE users SET kind = job;
ALTER TABLE users DROP COLUMN job;
ALTER TABLE users RENAME COLUMN kind TO job;

INSERT INTO counters (key, prefix) VALUES ('labeling','LBL-');
-- What is paid for one dozen now, and the materials offered when goods are given out. The owner changes both on the Labeling page.
INSERT INTO settings (key, value) VALUES ('labeling', '{"rate_cents":6000,"materials":["Tags","Labels","Packages","Boxes"]}');

-- One hand-over of goods and materials to one person.
CREATE TABLE label_batches (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, worker_id TEXT NOT NULL REFERENCES users(id), date TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '', materials TEXT NOT NULL DEFAULT '[]', -- [{"name":"Tags","qty":600}]
  void INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX label_batches_worker ON label_batches(worker_id, date);

-- One size in a batch. The goods still belong to the company, so giving them out never changes the stock.
-- done_pcs is what the person says is finished: a note for the office, never pay. back_pcs is what the office received and checked,
-- lost_pcs what will never come back. The last check makes it impossible to receive more than was given, also when two people save at once.
CREATE TABLE label_lines (
  id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES label_batches(id), sort INTEGER NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id), row_id TEXT NOT NULL, col_id TEXT NOT NULL, description TEXT NOT NULL,
  pcs INTEGER NOT NULL CHECK (pcs > 0), done_pcs INTEGER NOT NULL DEFAULT 0, done_at TEXT, back_pcs INTEGER NOT NULL DEFAULT 0, lost_pcs INTEGER NOT NULL DEFAULT 0,
  CHECK (done_pcs BETWEEN 0 AND pcs), CHECK (back_pcs >= 0 AND lost_pcs >= 0 AND back_pcs + lost_pcs <= pcs)
);
CREATE INDEX label_lines_batch ON label_lines(batch_id);
CREATE INDEX label_lines_out ON label_lines(product_id) WHERE pcs > back_pcs + lost_pcs;

-- A payment closes everything it covers, with the rate of that day. Changing the rate later never touches it.
CREATE TABLE label_payments (
  id TEXT PRIMARY KEY, worker_id TEXT NOT NULL REFERENCES users(id), month TEXT NOT NULL, date TEXT NOT NULL,
  pcs INTEGER NOT NULL, rate_cents INTEGER NOT NULL, work_cents INTEGER NOT NULL, fares_cents INTEGER NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  notes TEXT NOT NULL DEFAULT '', signature TEXT, signed_at TEXT, signed_name TEXT NOT NULL DEFAULT '',
  void INTEGER NOT NULL DEFAULT 0, created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (amount_cents = work_cents + fares_cents)
);
CREATE INDEX label_payments_worker ON label_payments(worker_id, month);

-- Goods that came back on one day, perhaps from several batches. Pay counts these and nothing else.
CREATE TABLE label_receipts (
  id TEXT PRIMARY KEY, worker_id TEXT NOT NULL REFERENCES users(id), date TEXT NOT NULL, pcs INTEGER NOT NULL, notes TEXT NOT NULL DEFAULT '',
  payment_id TEXT REFERENCES label_payments(id), void INTEGER NOT NULL DEFAULT 0, by_name TEXT NOT NULL, created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX label_receipts_worker ON label_receipts(worker_id, date);
CREATE INDEX label_receipts_unpaid ON label_receipts(worker_id) WHERE payment_id IS NULL AND void = 0;
CREATE TABLE label_receipt_lines (
  receipt_id TEXT NOT NULL REFERENCES label_receipts(id), line_id TEXT NOT NULL REFERENCES label_lines(id),
  pcs INTEGER NOT NULL CHECK (pcs >= 0), lost_pcs INTEGER NOT NULL DEFAULT 0 CHECK (lost_pcs >= 0), PRIMARY KEY (receipt_id, line_id)
);

-- Transport. Paid by the company: only on record. Paid by the person: the company owes it back with the next payment.
CREATE TABLE label_fares (
  id TEXT PRIMARY KEY, worker_id TEXT NOT NULL REFERENCES users(id), batch_id TEXT REFERENCES label_batches(id), date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), paid_by TEXT NOT NULL CHECK (paid_by IN ('company','worker')), notes TEXT NOT NULL DEFAULT '',
  payment_id TEXT REFERENCES label_payments(id), void INTEGER NOT NULL DEFAULT 0, created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (paid_by = 'worker' OR payment_id IS NULL)
);
CREATE INDEX label_fares_worker ON label_fares(worker_id, date);
CREATE INDEX label_fares_unpaid ON label_fares(worker_id) WHERE payment_id IS NULL AND void = 0 AND paid_by = 'worker';
CREATE INDEX label_batches_date ON label_batches(date);
CREATE INDEX label_payments_unsigned ON label_payments(worker_id) WHERE signature IS NULL AND void = 0;
