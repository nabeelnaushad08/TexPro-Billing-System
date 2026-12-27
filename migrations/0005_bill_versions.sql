-- Before a bill is changed, the bill as it was is copied here, so no earlier version is ever lost.
CREATE TABLE invoice_versions (
  invoice_id TEXT NOT NULL REFERENCES invoices(id), version INTEGER NOT NULL, number TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), user_name TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (invoice_id, version)
);
CREATE INDEX invoice_versions_number ON invoice_versions(number);
CREATE INDEX payments_invoice ON payments(invoice_id);
CREATE INDEX invoices_order ON invoices(order_id);
