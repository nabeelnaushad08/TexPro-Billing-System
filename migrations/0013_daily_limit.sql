-- Keeps ready-made totals, so that opening a page does not read every bill and stock move there ever was.
-- The free plan allows 5 million rows read and 100,000 rows written a day.

-- What each customer owes. A row is thrown away by the database itself the moment anything behind it changes,
-- and worked out again when somebody next needs it (src/ledger.ts). So it can be missing, but never out of date.
CREATE TABLE customer_sums (
  customer_id TEXT PRIMARY KEY, balance INTEGER NOT NULL, pending INTEGER NOT NULL, billed INTEGER NOT NULL, last TEXT NOT NULL,
  dues TEXT NOT NULL -- bills not fully paid: [[bill, due date, still to pay], ...]
);
CREATE TRIGGER sums_bill_new AFTER INSERT ON invoices BEGIN DELETE FROM customer_sums WHERE customer_id = NEW.customer_id; END;
CREATE TRIGGER sums_bill_change AFTER UPDATE OF id, customer_id, date, due_date, total_cents, void ON invoices BEGIN DELETE FROM customer_sums WHERE customer_id IN (OLD.customer_id, NEW.customer_id); END;
CREATE TRIGGER sums_bill_gone AFTER DELETE ON invoices BEGIN DELETE FROM customer_sums WHERE customer_id = OLD.customer_id; END;
CREATE TRIGGER sums_pay_new AFTER INSERT ON payments WHEN NEW.customer_id IS NOT NULL BEGIN DELETE FROM customer_sums WHERE customer_id = NEW.customer_id; END;
CREATE TRIGGER sums_pay_change AFTER UPDATE OF customer_id, invoice_id, amount_cents, method, cheque_status, direction, void ON payments BEGIN DELETE FROM customer_sums WHERE customer_id IN (OLD.customer_id, NEW.customer_id); END;
CREATE TRIGGER sums_pay_gone AFTER DELETE ON payments WHEN OLD.customer_id IS NOT NULL BEGIN DELETE FROM customer_sums WHERE customer_id = OLD.customer_id; END;
CREATE TRIGGER sums_customer_change AFTER UPDATE OF id, opening_cents ON customers BEGIN DELETE FROM customer_sums WHERE customer_id IN (OLD.id, NEW.id); END;
CREATE TRIGGER sums_customer_gone AFTER DELETE ON customers BEGIN DELETE FROM customer_sums WHERE customer_id = OLD.id; END;

-- What is in the store now, one row for each size: always the sum of its stock_moves, changed in the same step as they are.
CREATE TABLE stock_levels (
  product_id TEXT NOT NULL, row_id TEXT NOT NULL, col_id TEXT NOT NULL, pcs INTEGER NOT NULL DEFAULT 0,
  counted_at TEXT, -- when it was last counted; empty if never
  PRIMARY KEY (product_id, row_id, col_id)
);
INSERT INTO stock_levels (product_id, row_id, col_id, pcs, counted_at)
  SELECT product_id, r, c, sum(pcs), max(at) FROM (SELECT product_id, row_id r, col_id c, pcs, NULL at FROM stock_moves UNION ALL SELECT product_id, row_id, col_id, 0, at FROM stock_counts) GROUP BY 1, 2, 3;
CREATE TRIGGER level_move_new AFTER INSERT ON stock_moves BEGIN
  INSERT INTO stock_levels (product_id, row_id, col_id, pcs) VALUES (NEW.product_id, NEW.row_id, NEW.col_id, NEW.pcs) ON CONFLICT DO UPDATE SET pcs = pcs + excluded.pcs; END;
CREATE TRIGGER level_move_change AFTER UPDATE OF product_id, row_id, col_id, pcs ON stock_moves BEGIN
  UPDATE stock_levels SET pcs = pcs - OLD.pcs WHERE product_id = OLD.product_id AND row_id = OLD.row_id AND col_id = OLD.col_id;
  INSERT INTO stock_levels (product_id, row_id, col_id, pcs) VALUES (NEW.product_id, NEW.row_id, NEW.col_id, NEW.pcs) ON CONFLICT DO UPDATE SET pcs = pcs + excluded.pcs; END;
CREATE TRIGGER level_move_gone AFTER DELETE ON stock_moves BEGIN
  UPDATE stock_levels SET pcs = pcs - OLD.pcs WHERE product_id = OLD.product_id AND row_id = OLD.row_id AND col_id = OLD.col_id; END;
CREATE TRIGGER level_count_new AFTER INSERT ON stock_counts BEGIN
  INSERT INTO stock_levels (product_id, row_id, col_id, counted_at) VALUES (NEW.product_id, NEW.row_id, NEW.col_id, NEW.at) ON CONFLICT DO UPDATE SET counted_at = max(coalesce(counted_at, ''), excluded.counted_at); END;

-- One ready answer that everybody's home page and reminders share until something is saved (src/dashboard.ts).
CREATE TABLE kept (key TEXT PRIMARY KEY, mark TEXT NOT NULL, value TEXT NOT NULL);

-- So that the lists and reminders read only the rows they show.
CREATE INDEX orders_recent ON orders(kind, date);
CREATE INDEX payments_returns ON payments(created_at) WHERE method = 'return';
CREATE INDEX payments_cheque_no ON payments(cheque_no) WHERE cheque_no IS NOT NULL;
CREATE INDEX invoice_lines_no_sizes ON invoice_lines(invoice_id) WHERE sheet_id IS NULL AND boxes IS NULL;
CREATE INDEX stock_counts_at ON stock_counts(at);
