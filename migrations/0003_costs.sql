-- Real buying costs. prices.cost_cents stays the true cost of one piece: the supplier's price less the supplier's discount.
ALTER TABLE products ADD COLUMN buy_discount_bp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE prices ADD COLUMN list_cents INTEGER;
UPDATE prices SET list_cents = cost_cents;
-- The standard price on the day of the bill, kept beside the cost of that day.
ALTER TABLE invoice_lines ADD COLUMN std_cents INTEGER;
