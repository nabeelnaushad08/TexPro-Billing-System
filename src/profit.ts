// Real cost and profit. Every bill line keeps the cost it had when it was billed, so a later cost change never moves a past profit.
// A line without a cost is never counted as profit: it is reported as missing until someone gives its cost.
import { type AppEnv, type Ctx, HttpError, all, arr, audit, date, id, int, one, optId, ownerOnly, save, stmt, str } from './lib';
import { netCost } from '../shared/calc';

const itemKey = (x: { product_id: string | null; row_group: string | null; col_group: string | null; description: string }) =>
  x.product_id ? `${x.product_id}|${x.row_group}|${x.col_group}` : `typed|${x.description}`;

/** The cost and standard price to keep on each line of a bill. Lines that were already on the bill keep what was recorded then. */
export async function lineCosts(env: AppEnv, lines: { id: string | null; product_id: string | null; row_group: string | null; col_group: string | null; description: string }[], oldBill: string | null) {
  type Known = { cost: number | null; std: number | null };
  const [now, before] = await Promise.all([
    all(env, `SELECT product_id, row_group, col_group, '' description, cost_cents cost, price_cents std FROM prices`),
    oldBill ? all(env, 'SELECT id, product_id, row_group, col_group, description, cost_cents cost, std_cents std FROM invoice_lines WHERE invoice_id = ?', oldBill) : [],
  ]);
  const today = new Map<string, Known>(now.map((x) => [itemKey(x), x])), same = new Map<string, Known>(before.map((x) => [itemKey(x), x])), line = new Map(before.map((x) => [x.id, x]));
  return lines.map((l): Known => {
    const k = itemKey(l), was = line.get(l.id), from = was && itemKey(was) === k ? was : same.get(k) ?? today.get(k);
    return { cost: from?.cost ?? null, std: from?.std ?? null };
  });
}

/** Works out the real cost of each price from the supplier's price and discount. */
export const withCost = <T extends { list: number | null }>(prices: T[], discountBp: number) => prices.map((p) => ({ ...p, cost: netCost(p.list, discountBp) }));

const SUMS = `sum(l.net_cents) sales, coalesce(sum(CASE WHEN l.cost_cents IS NULL THEN l.net_cents END), 0) unknown, coalesce(sum(l.pcs * l.cost_cents), 0) cost`;
const FROM = 'FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id';
const LIVE = 'i.void = 0 AND i.date BETWEEN ? AND ?';
const ITEM = 'l.product_id, l.row_group, l.col_group, CASE WHEN l.product_id IS NULL THEN l.description END';
const RETURNS = `FROM payments WHERE void = 0 AND direction = 'in' AND method = 'return' AND date BETWEEN ? AND ?`;

export async function profitReport(c: Ctx) {
  ownerOnly(c);
  const r = [date(c.url.searchParams.get('from'), 'From'), date(c.url.searchParams.get('to'), 'To')];
  const [bills, lines, returns, expenses, bought, byProduct, byCustomer, missing, mSales, mReturns, mExpenses] = await Promise.all([
    one(c.env, `SELECT count(*) n, coalesce(sum(gross_cents),0) gross, coalesce(sum(discount_cents),0) discount, coalesce(sum(total_cents),0) sales FROM invoices i WHERE ${LIVE}`, ...r),
    one(c.env, `SELECT ${SUMS} ${FROM} WHERE ${LIVE}`, ...r),
    one(c.env, `SELECT coalesce(sum(amount_cents),0) cents ${RETURNS}`, ...r),
    all(c.env, 'SELECT category, sum(amount_cents) cents FROM expenses WHERE void = 0 AND date BETWEEN ? AND ? GROUP BY category ORDER BY cents DESC', ...r),
    one(c.env, 'SELECT coalesce(sum(amount_cents),0) cents FROM supplier_bills WHERE void = 0 AND date BETWEEN ? AND ?', ...r),
    all(c.env, `SELECT l.product_id, l.row_group, l.col_group, max(l.description) description, sum(l.pcs) pcs, ${SUMS},
      sum(CASE WHEN l.std_cents IS NOT NULL THEN l.net_cents - l.pcs * l.std_cents END) vs_standard ${FROM} WHERE ${LIVE} GROUP BY ${ITEM} ORDER BY sales DESC`, ...r),
    all(c.env, `SELECT c.id, c.name, c.town, ${SUMS} ${FROM} JOIN customers c ON c.id = i.customer_id WHERE ${LIVE} GROUP BY c.id ORDER BY sales DESC`, ...r),
    all(c.env, `SELECT l.product_id, l.row_group, l.col_group, max(l.description) description, sum(l.pcs) pcs, sum(l.net_cents) sales, count(DISTINCT i.id) bills, max(p.cost_cents) now_cost
      ${FROM} LEFT JOIN prices p ON p.product_id = l.product_id AND p.row_group = l.row_group AND p.col_group = l.col_group
      WHERE l.cost_cents IS NULL AND ${LIVE} GROUP BY ${ITEM} ORDER BY sales DESC LIMIT 500`, ...r),
    all(c.env, `SELECT substr(i.date,1,7) month, ${SUMS} ${FROM} WHERE ${LIVE} GROUP BY month`, ...r),
    all(c.env, `SELECT substr(date,1,7) month, sum(amount_cents) cents ${RETURNS} GROUP BY month`, ...r),
    all(c.env, 'SELECT substr(date,1,7) month, sum(amount_cents) cents FROM expenses WHERE void = 0 AND date BETWEEN ? AND ? GROUP BY month', ...r),
  ]);
  const cents = (list: any[], m: string) => list.find((x) => x.month === m)?.cents ?? 0;
  const months = [...new Set([...mSales, ...mReturns, ...mExpenses].map((x) => x.month as string))].sort().map((month) => {
    const s = mSales.find((x) => x.month === month) ?? { sales: 0, unknown: 0, cost: 0 }, returned = cents(mReturns, month), spent = cents(mExpenses, month);
    return { month, sales: s.sales, unknown: s.unknown, cost: s.cost, returned, spent, profit: s.sales - s.unknown - s.cost - returned - spent };
  });
  const cost = lines.cost ?? 0, unknown = lines.unknown ?? 0, spent = expenses.reduce((a, e) => a + e.cents, 0), goods = bills.sales - unknown - returns.cents - cost;
  return { bills: bills.n, gross: bills.gross, discount: bills.discount, sales: bills.sales, unknown, returned: returns.cents, cost, goods, expenses, spent, profit: goods - spent, bought: bought.cents, byProduct, byCustomer, missing, months };
}

/** Gives a cost to lines that have none, on the bills of these dates. A cost that is already recorded is never touched here. */
export async function fillCosts(c: Ctx) {
  ownerOnly(c);
  const from = date(c.body.from, 'From'), to = date(c.body.to, 'To');
  const items = arr(c.body.items, 'Items', 500).map((x) => ({ p: optId(x.product_id, 'Product'), rg: optId(x.row_group), cg: optId(x.col_group), d: str(x.description, 'Description', 200), cost: int(x.cost, 'Cost', 0, 1e9) }));
  if (!items.length) throw new HttpError(400, 'Type at least one cost');
  await save(c.env, [
    ...items.map((x) => stmt(c.env, `UPDATE invoice_lines SET cost_cents = ? WHERE cost_cents IS NULL AND product_id IS ? AND row_group IS ? AND col_group IS ? AND (product_id IS NOT NULL OR description = ?)
      AND invoice_id IN (SELECT id FROM invoices WHERE void = 0 AND date BETWEEN ? AND ?)`, x.cost, x.p, x.rg, x.cg, x.d, from, to)),
    audit(c, 'Added missing costs', `${items.length} ${items.length === 1 ? 'item' : 'items'}, bills from ${from} to ${to}`),
  ]);
  return { ok: true };
}

export async function invoiceCosts(c: Ctx) {
  ownerOnly(c);
  return all(c.env, 'SELECT id, description, unit_label, unit_pcs, pcs, net_cents, cost_cents, std_cents FROM invoice_lines WHERE invoice_id = ? ORDER BY sort', id(c.params[0]));
}
/** Corrects the costs recorded on one bill. */
export async function saveInvoiceCosts(c: Ctx) {
  ownerOnly(c);
  const iid = id(c.params[0]), lines = arr(c.body.lines, 'Lines', 500).map((l) => ({ id: id(l.id), cost: l.cost === null ? null : int(l.cost, 'Cost', 0, 1e9) }));
  const have = new Set((await all(c.env, 'SELECT id FROM invoice_lines WHERE invoice_id = ?', iid)).map((x) => x.id));
  if (!lines.length || lines.some((l) => !have.has(l.id))) throw new HttpError(409, 'This bill was changed. Open it again to see the latest.');
  await save(c.env, [
    ...lines.map((l) => stmt(c.env, 'UPDATE invoice_lines SET cost_cents = ? WHERE id = ? AND invoice_id = ?', l.cost, l.id, iid)),
    audit(c, 'Corrected the costs on this bill', '', iid), // no amounts here: staff can read a bill's history
  ]);
  return { ok: true };
}
