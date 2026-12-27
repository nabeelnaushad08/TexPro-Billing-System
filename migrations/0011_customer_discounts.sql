-- The usual discount of a customer for single products: {"senorita":1000} is 10%, 0 is none. Products not listed follow discount_bp.
ALTER TABLE customers ADD COLUMN discounts TEXT NOT NULL DEFAULT '{}';
-- Anything else worth keeping about a customer: [{"label":"Route or area","value":"Town"}].
ALTER TABLE customers ADD COLUMN details TEXT NOT NULL DEFAULT '[]';
-- 1 = the usual discount is taken off this special price too. Otherwise the special price is already what the shop pays.
-- Prices saved before this for a shop with a discount were billed that way, so they stay as they were.
ALTER TABLE customer_prices ADD COLUMN plus_discount INTEGER NOT NULL DEFAULT 0;
UPDATE customer_prices SET plus_discount = 1 WHERE customer_id IN (SELECT id FROM customers WHERE discount_bp > 0);
-- The line's own discount. Empty = the discount of the whole bill, as on every bill made before this.
ALTER TABLE invoice_lines ADD COLUMN discount_bp INTEGER;
