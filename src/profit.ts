// Real cost and profit. Every bill line keeps the cost it had when it was billed, so a later cost change never moves a past profit.
// A line without a cost is never counted as profit: it is reported as missing until someone gives its cost.
import { type AppEnv, type Ctx, HttpError, all, arr, audit, date, id, int, one, optId, save, stmt, str } from './lib';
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
/**
 * Everything customers brought back, one row for each item, or one for the whole return when nobody said what came back.
 * The bill it came from decides the cost, so a cost filled in or corrected on the bill counts here too. The cost kept with the
 * return is used when there is no such bill, or when the bill has the item at two costs.
 */
const RETURNED = `SELECT substr(y.date,1,7) month, y.customer_id, c.name, c.town, y.invoice_id, i.number, r.product_id, r.row_group, r.col_group, r.description, r.pcs, r.damaged, coalesce(r.value_cents, y.amount_cents) value, r.cost_cents kept,
    (SELECT json_group_array(DISTINCT l.cost_cents) FROM invoice_lines l WHERE l.invoice_id = y.invoice_id AND l.product_id = r.product_id AND l.row_group = r.row_group AND l.col_group = r.col_group) billed,
    (SELECT p.cost_cents FROM prices p WHERE p.product_id = r.product_id AND p.row_group = r.row_group AND p.col_group = r.col_group) now_cost
  FROM payments y JOIN customers c ON c.id = y.customer_id LEFT JOIN return_items r ON r.payment_id = y.id LEFT JOIN invoices i ON i.id = y.invoice_id
  WHERE y.void = 0 AND y.direction = 'in' AND y.method = 'return' AND y.date BETWEEN ? AND ?`;
/** returned = taken off the profit. back = the cost of goods that can be sold again. out = left out, like the sale it undoes, because the bill has no cost. */
interface Back { returned: number; back: number; out: number }
const NONE: Back = { returned: 0, back: 0, out: 0 };
function countReturns(rows: any[]) {
  const total = { ...NONE }, months = new Map<string, Back>(), products = new Map<string, Back & { row: any }>(), customers = new Map<string, Back & { row: any }>(), ask = new Map<string, any>(), open = new Map<string, string>();
  let damaged = 0, unsaid = 0;
  const at = <T extends Back>(m: Map<string, T>, k: string, row?: any) => m.get(k) ?? m.set(k, { ...NONE, row } as unknown as T).get(k)!;
  for (const x of rows) {
    const costs: (number | null)[] = x.product_id ? JSON.parse(x.billed) : [], cost: number | null = costs.length === 1 ? costs[0] : x.kept, k = itemKey(x);
    const add: Back = { returned: x.value, back: 0, out: 0 };
    if (!x.product_id) unsaid += x.value;
    else if (costs.length === 1 && cost === null) { add.returned = 0; add.out = x.value; open.set(x.invoice_id, x.number); }
    else if (x.damaged) damaged += x.pcs * (cost ?? 0);
    else if (cost !== null) add.back = x.pcs * cost;
    else {
      const a = ask.get(k) ?? { product_id: x.product_id, row_group: x.row_group, col_group: x.col_group, description: x.description, pcs: 0, sales: 0, bills: 0, now_cost: x.now_cost };
      a.pcs += x.pcs; a.sales += x.value; a.bills++; ask.set(k, a);
    }
    for (const t of [total, at(months, x.month), at(customers, x.customer_id, x), ...(x.product_id ? [at(products, k, x)] : [])]) { t.returned += add.returned; t.back += add.back; t.out += add.out; }
  }
  return { total, months, products, customers, damaged, unsaid, ask: [...ask.values()], open: [...open].map(([bill, number]) => ({ id: bill, number })) };
}
/** Puts what came back next to what was sold, also for something that only came back in these dates. */
function withReturns(sold: any[], back: Map<string, Back & { row: any }>, key: (x: any) => string, blank: (row: any) => object) {
  const seen = new Set(sold.map(key)), nothing = { sales: 0, unknown: 0, cost: 0 };
  return [...sold.map((x) => { const { returned, back: b, out } = back.get(key(x)) ?? NONE; return { ...x, returned, back: b, out }; }),
    ...[...back].filter(([k]) => !seen.has(k)).map(([, { row, ...b }]) => ({ ...blank(row), ...nothing, ...b }))];
}

export async function profitReport(c: Ctx) {
  const r = [date(c.url.searchParams.get('from'), 'From'), date(c.url.searchParams.get('to'), 'To')];
  const [bills, lines, returns, expenses, bought, soldProduct, soldCustomer, missing, mSales, mExpenses] = await Promise.all([
    one(c.env, `SELECT count(*) n, coalesce(sum(gross_cents),0) gross, coalesce(sum(discount_cents),0) discount, coalesce(sum(total_cents),0) sales FROM invoices i WHERE ${LIVE}`, ...r),
    one(c.env, `SELECT ${SUMS} ${FROM} WHERE ${LIVE}`, ...r),
    all(c.env, RETURNED, ...r).then(countReturns),
    all(c.env, 'SELECT category, sum(amount_cents) cents FROM expenses WHERE void = 0 AND date BETWEEN ? AND ? GROUP BY category ORDER BY cents DESC', ...r),
    one(c.env, 'SELECT coalesce(sum(amount_cents),0) cents FROM supplier_bills WHERE void = 0 AND date BETWEEN ? AND ?', ...r),
    all(c.env, `SELECT l.product_id, l.row_group, l.col_group, max(l.description) description, sum(l.pcs) pcs, ${SUMS},
      sum(CASE WHEN l.std_cents IS NOT NULL THEN l.net_cents - l.pcs * l.std_cents END) vs_standard ${FROM} WHERE ${LIVE} GROUP BY ${ITEM} ORDER BY sales DESC`, ...r),
    all(c.env, `SELECT c.id, c.name, c.town, ${SUMS} ${FROM} JOIN customers c ON c.id = i.customer_id WHERE ${LIVE} GROUP BY c.id ORDER BY sales DESC`, ...r),
    all(c.env, `SELECT l.product_id, l.row_group, l.col_group, max(l.description) description, sum(l.pcs) pcs, sum(l.net_cents) sales, count(DISTINCT i.id) bills, max(p.cost_cents) now_cost
      ${FROM} LEFT JOIN prices p ON p.product_id = l.product_id AND p.row_group = l.row_group AND p.col_group = l.col_group
      WHERE l.cost_cents IS NULL AND ${LIVE} GROUP BY ${ITEM} ORDER BY sales DESC LIMIT 500`, ...r),
    all(c.env, `SELECT substr(i.date,1,7) month, ${SUMS} ${FROM} WHERE ${LIVE} GROUP BY month`, ...r),
    all(c.env, 'SELECT substr(date,1,7) month, sum(amount_cents) cents FROM expenses WHERE void = 0 AND date BETWEEN ? AND ? GROUP BY month', ...r),
  ]);
  const months = [...new Set([...mSales.map((x) => x.month as string), ...returns.months.keys(), ...mExpenses.map((x) => x.month as string)])].sort().map((month) => {
    const s = mSales.find((x) => x.month === month) ?? { sales: 0, unknown: 0, cost: 0 }, { returned, back, out } = returns.months.get(month) ?? NONE, spent = mExpenses.find((x) => x.month === month)?.cents ?? 0;
    return { month, sales: s.sales, unknown: s.unknown, cost: s.cost, returned, back, out, spent, profit: s.sales - s.unknown - s.cost - returned + back - spent };
  });
  const { returned, back, out } = returns.total;
  const cost = lines.cost ?? 0, unknown = lines.unknown ?? 0, spent = expenses.reduce((a, e) => a + e.cents, 0), goods = bills.sales - unknown - returned - cost + back;
  const byProduct = withReturns(soldProduct, returns.products, itemKey, (x) => ({ product_id: x.product_id, row_group: x.row_group, col_group: x.col_group, description: x.description, pcs: 0, vs_standard: null }));
  const byCustomer = withReturns(soldCustomer, returns.customers, (x) => x.id ?? x.customer_id, (x) => ({ id: x.customer_id, name: x.name, town: x.town }));
  return { bills: bills.n, gross: bills.gross, discount: bills.discount, sales: bills.sales, unknown, returned, back, out, damaged: returns.damaged, unsaid: returns.unsaid, returnBills: returns.open, missingBack: returns.ask,
    cost, goods, expenses, spent, profit: goods - spent, bought: bought.cents, byProduct, byCustomer, missing, months };
}

/** Gives a cost to lines that have none, on the bills of these dates, and to returned goods (back) that have none. A cost that is already recorded is never touched here. */
export async function fillCosts(c: Ctx) {
  const from = date(c.body.from, 'From'), to = date(c.body.to, 'To');
  const items = arr(c.body.items, 'Items', 500).map((x) => ({ p: optId(x.product_id, 'Product'), rg: optId(x.row_group), cg: optId(x.col_group), d: str(x.description, 'Description', 200), cost: int(x.cost, 'Cost', 0, 1e9), back: x.back === true }));
  if (!items.length) throw new HttpError(400, 'Type at least one cost');
  await save(c.env, [
    ...items.map((x) => x.back ? stmt(c.env, `UPDATE return_items SET cost_cents = ? WHERE cost_cents IS NULL AND damaged = 0 AND product_id IS ? AND row_group IS ? AND col_group IS ?
      AND payment_id IN (SELECT id FROM payments WHERE void = 0 AND direction = 'in' AND date BETWEEN ? AND ?)`, x.cost, x.p, x.rg, x.cg, from, to) : stmt(c.env, `UPDATE invoice_lines SET cost_cents = ? WHERE cost_cents IS NULL AND product_id IS ? AND row_group IS ? AND col_group IS ? AND (product_id IS NOT NULL OR description = ?)
      AND invoice_id IN (SELECT id FROM invoices WHERE void = 0 AND date BETWEEN ? AND ?)`, x.cost, x.p, x.rg, x.cg, x.d, from, to)),
    audit(c, 'Added missing costs', `${items.length} ${items.length === 1 ? 'item' : 'items'}, bills and returns from ${from} to ${to}`),
  ]);
  return { ok: true };
}

export async function invoiceCosts(c: Ctx) {
  return all(c.env, 'SELECT id, description, unit_label, unit_pcs, pcs, net_cents, cost_cents, std_cents FROM invoice_lines WHERE invoice_id = ? ORDER BY sort', id(c.params[0]));
}
/** Corrects the costs recorded on one bill. */
export async function saveInvoiceCosts(c: Ctx) {
  const iid = id(c.params[0]), lines = arr(c.body.lines, 'Lines', 500).map((l) => ({ id: id(l.id), cost: l.cost === null ? null : int(l.cost, 'Cost', 0, 1e9) }));
  const have = new Set((await all(c.env, 'SELECT id FROM invoice_lines WHERE invoice_id = ?', iid)).map((x) => x.id));
  if (!lines.length || lines.some((l) => !have.has(l.id))) throw new HttpError(409, 'This bill was changed. Open it again to see the latest.');
  await save(c.env, [
    ...lines.map((l) => stmt(c.env, 'UPDATE invoice_lines SET cost_cents = ? WHERE id = ? AND invoice_id = ?', l.cost, l.id, iid)),
    audit(c, 'Corrected the costs on this bill', '', iid), // no amounts here: staff can read a bill's history
  ]);
  return { ok: true };
}
