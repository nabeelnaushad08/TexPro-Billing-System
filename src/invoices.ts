import { type AppEnv, type Ctx, HttpError, all, arr, audit, can, date, flag, id, int, mustHaveChanged, need, one, oneOf, optDate, optId, save, stmt, str } from './lib';
import { calcInvoice, summarise, today } from '../shared/calc';
import { customerLedgers } from './ledger';
import type { Invoice } from '../shared/types';

export async function listInvoices(c: Ctx) {
  const [rows, ledgers] = await Promise.all([
    all(c.env, `SELECT i.id, i.number, i.title, i.type_key, i.customer_id, c.name customer_name, c.town, i.date, i.due_date, i.total_cents, i.void
      FROM invoices i JOIN customers c ON c.id = i.customer_id ORDER BY i.date DESC, i.created_at DESC LIMIT 3000`),
    customerLedgers(c.env),
  ]);
  return rows.map((r) => ({ ...r, paid_cents: ledgers.get(r.customer_id)?.paid.get(r.id) ?? 0 }));
}

async function load(c: Ctx, iid: string): Promise<Invoice> {
  const env = c.env;
  const [i, lines] = await Promise.all([
    one(env, 'SELECT i.*, o.number order_number, u.name made_by FROM invoices i LEFT JOIN orders o ON o.id = i.order_id LEFT JOIN users u ON u.id = i.created_by WHERE i.id = ?', iid),
    all(env, `SELECT id, sheet_id, product_id, row_group, col_group, description, unit_label, unit_pcs, pcs, rate_cents, amount_cents, net_cents, discountable
      FROM invoice_lines WHERE invoice_id = ? ORDER BY sort`, iid),
  ]);
  if (!i) throw new HttpError(404, 'Bill not found');
  const l = (await customerLedgers(env, i.customer_id)).get(i.customer_id)!;
  return { ...i, lines, paid_cents: l.paid.get(iid) ?? 0, customer_balance: can(c, 'customers.money') ? l.balance : null } as Invoice;
}
export const getInvoice = (c: Ctx) => load(c, id(c.params[0]));

export async function saveInvoice(c: Ctx) {
  const b = c.body, iid = id(c.params[0]);
  const old = await one(c.env, 'SELECT * FROM invoices WHERE id = ?', iid);
  if (old?.void) throw new HttpError(409, 'This bill is cancelled');
  if (old && b.version === undefined) return load(c, iid); // the same new bill sent twice
  if (old && old.version !== b.version) throw new HttpError(409, 'Someone else changed this bill. Open it again to see the latest.');
  const customer = id(b.customer_id, 'Customer'), orderId = old ? old.order_id : optId(b.order_id, 'Order');
  if (old && old.customer_id !== customer) throw new HttpError(409, 'The customer of a saved bill cannot change. Cancel it and make a new one.');

  const lines = arr(b.lines, 'Lines', 500).map((l) => ({
    sheet_id: optId(l.sheet_id), product_id: optId(l.product_id, 'Product'), row_group: optId(l.row_group), col_group: optId(l.col_group),
    description: str(l.description, 'Description', 200, true), unit_label: str(l.unit_label, 'Unit', 12, true), unit_pcs: int(l.unit_pcs, 'Unit', 1, 100000),
    pcs: int(l.pcs, 'Quantity', 1, 1e7), rate_cents: int(l.rate_cents, 'Rate', 0, 1e9), discountable: flag(l.discountable),
    keep: ['customer', 'standard'].includes(l.keep) ? (l.keep as string) : '',
  }));
  if (!lines.length) throw new HttpError(400, 'Add at least one line');

  // Lines that came from order sheets must match those sheets exactly, box for box.
  const sheetIds: string[] = old
    ? (await all(c.env, 'SELECT sheet_id FROM invoice_sheets WHERE invoice_id = ?', iid)).map((x) => x.sheet_id)
    : arr(b.sheet_ids ?? [], 'Sheets', 40).map((x) => id(x));
  let orderVersion = 0;
  if (sheetIds.length || lines.some((l) => l.sheet_id)) {
    const ids = JSON.stringify(sheetIds);
    const [sheets, cells] = await Promise.all([
      all(c.env, `SELECT os.*, o.customer_id, o.status, o.version FROM order_sheets os JOIN orders o ON o.id = os.order_id WHERE os.id IN (SELECT value FROM json_each(?))`, ids),
      all(c.env, 'SELECT sheet_id, row_id r, col_id c, ordered_pcs o, supplied_pcs s FROM order_cells WHERE sheet_id IN (SELECT value FROM json_each(?))', ids),
    ]);
    const changed = () => { throw new HttpError(409, 'The order changed after this bill was opened. Go back to the order and press Make bill again.'); };
    if (sheets.length !== new Set(sheetIds).size || sheets.some((s) => s.order_id !== orderId || s.customer_id !== customer)) changed();
    if (!old && sheets.some((s) => s.status === 'cancelled')) throw new HttpError(409, 'This order is cancelled');
    orderVersion = sheets[0]?.version;
    const want = new Map<string, number>();
    for (const s of sheets) for (const r of summarise(JSON.parse(s.layout), cells.filter((x) => x.sheet_id === s.id)).rows) if (r.pcs) want.set(`${s.id}|${r.rg}|${r.cg}`, r.pcs);
    for (const l of lines.filter((x) => x.sheet_id)) {
      const k = `${l.sheet_id}|${l.row_group}|${l.col_group}`;
      if (want.get(k) !== l.pcs) changed();
      want.delete(k);
    }
    if (want.size) changed();
  }

  const d = { mode: oneOf(b.discount_mode, ['percent', 'amount'] as const, 'Discount'), value: int(b.discount_value, 'Discount'), show: oneOf(b.discount_show, ['full', 'amount', 'hidden'] as const, 'Discount display') };
  if (d.mode === 'percent') int(d.value, 'Discount', 0, 10000);
  let sum;
  try { sum = calcInvoice(lines, d); } catch (e) { throw new HttpError(400, (e as Error).message); }
  if (sum.total !== b.expect_total) throw new HttpError(409, 'The total on your screen does not match. Refresh the page and try again.');

  const [costs, oldLines] = await Promise.all([
    all(c.env, 'SELECT product_id p, row_group rg, col_group cg, cost_cents cost FROM prices WHERE cost_cents IS NOT NULL'),
    old ? all(c.env, 'SELECT product_id p, row_group rg, col_group cg, cost_cents cost FROM invoice_lines WHERE invoice_id = ? AND cost_cents IS NOT NULL', iid) : [],
  ]);
  const cost = new Map([...costs, ...oldLines].map((x) => [`${x.p}|${x.rg}|${x.cg}`, x.cost]));
  const rows = lines.map((l, i) => ({ ...l, id: crypto.randomUUID(), sort: i, amount: sum.lines[i].amount, net: sum.lines[i].net, cost: cost.get(`${l.product_id}|${l.row_group}|${l.col_group}`) ?? null }));
  const type = id(b.type_key, 'Bill type');
  const head = [str(b.title, 'Bill name', 60, true), flag(b.show_company), date(b.date, 'Date'), optDate(b.due_date, 'Due date'), d.mode, d.value, d.show, sum.gross, sum.discount, sum.total, str(b.notes, 'Notes', 2000)];

  const list = old
    ? [
      stmt(c.env, `UPDATE invoices SET title=?, show_company=?, date=?, due_date=?, discount_mode=?, discount_value=?, discount_show=?, gross_cents=?, discount_cents=?, total_cents=?, notes=?, version=version+1 WHERE id = ? AND version = ?`, ...head, iid, old.version),
      mustHaveChanged(c.env),
      stmt(c.env, 'DELETE FROM invoice_lines WHERE invoice_id = ?', iid),
    ]
    : [
      stmt(c.env, `INSERT INTO invoices (id, number, type_key, customer_id, order_id, created_by, title, show_company, date, due_date, discount_mode, discount_value, discount_show, gross_cents, discount_cents, total_cents, notes)
        VALUES (?, (SELECT prefix || printf('%04d', next) FROM bill_types WHERE key = ?), ?,?,?,?, ?,?,?,?,?,?,?,?,?,?,?)`, iid, type, type, customer, orderId, c.user.id, ...head),
      stmt(c.env, 'UPDATE bill_types SET next = next + 1 WHERE key = ?', type),
    ];
  const f = (k: string) => `json_extract(value,'$.${k}')`;
  list.push(stmt(c.env, `INSERT INTO invoice_lines (id, invoice_id, sort, sheet_id, product_id, row_group, col_group, description, unit_label, unit_pcs, pcs, rate_cents, amount_cents, net_cents, discountable, cost_cents)
    SELECT ${f('id')}, ?1, ${['sort', 'sheet_id', 'product_id', 'row_group', 'col_group', 'description', 'unit_label', 'unit_pcs', 'pcs', 'rate_cents', 'amount', 'net', 'discountable', 'cost'].map(f).join(', ')} FROM json_each(?2)`, iid, JSON.stringify(rows)));
  if (!old && sheetIds.length) {
    list.push(
      stmt(c.env, 'INSERT INTO invoice_sheets (sheet_id, invoice_id) SELECT value, ?1 FROM json_each(?2)', iid, JSON.stringify(sheetIds)),
      stmt(c.env, `INSERT INTO stock_moves (product_id, row_id, col_id, pcs, reason, ref_id, date, created_by)
        SELECT os.product_id, oc.row_id, oc.col_id, -coalesce(oc.supplied_pcs, oc.ordered_pcs), 'sale', ?1, ?2, ?3
        FROM order_cells oc JOIN order_sheets os ON os.id = oc.sheet_id JOIN invoice_sheets x ON x.sheet_id = os.id JOIN products p ON p.id = os.product_id
        WHERE x.invoice_id = ?1 AND p.track_stock = 1 AND oc.row_id NOT LIKE 'blank%' AND coalesce(oc.supplied_pcs, oc.ordered_pcs) > 0`, iid, today(), c.user.id),
      stmt(c.env, `UPDATE orders SET version = version + 1, status = CASE WHEN status = 'delivered' THEN status
          WHEN EXISTS (SELECT 1 FROM order_sheets os WHERE os.order_id = orders.id AND os.id NOT IN (SELECT sheet_id FROM invoice_sheets)) THEN 'checked' ELSE 'billed' END WHERE id = ? AND version = ?`, orderId, orderVersion),
      mustHaveChanged(c.env),
    );
  }
  const std = rows.filter((r) => r.keep === 'standard' && r.product_id), own = rows.filter((r) => r.keep === 'customer' && r.product_id);
  if (std.length) {
    need(c, 'products.edit');
    list.push(stmt(c.env, `INSERT INTO prices (product_id, row_group, col_group, price_cents) SELECT ${f('product_id')}, ${f('row_group')}, ${f('col_group')}, ${f('rate_cents')} FROM json_each(?) WHERE true
      ON CONFLICT DO UPDATE SET price_cents = excluded.price_cents`, JSON.stringify(std)));
  }
  if (own.length) need(c, 'prices.special');
  if (own.length) list.push(stmt(c.env, `INSERT INTO customer_prices (customer_id, product_id, row_group, col_group, price_cents) SELECT ?1, ${f('product_id')}, ${f('row_group')}, ${f('col_group')}, ${f('rate_cents')} FROM json_each(?2) WHERE true
      ON CONFLICT DO UPDATE SET price_cents = excluded.price_cents`, customer, JSON.stringify(own)));
  list.push(audit(c, old ? 'Changed bill' : 'Made bill', old && old.total_cents !== sum.total ? `Total ${old.total_cents / 100} to ${sum.total / 100}` : `Total ${sum.total / 100}`, iid));
  await save(c.env, list);
  return load(c, iid);
}

export async function voidInvoice(c: Ctx) {
  const iid = id(c.params[0]), i = await one(c.env, 'SELECT * FROM invoices WHERE id = ?', iid);
  if (!i) throw new HttpError(404, 'Bill not found');
  if (i.void) return load(c, iid);
  await save(c.env, [
    stmt(c.env, 'UPDATE invoices SET void = 1, version = version + 1 WHERE id = ?', iid),
    stmt(c.env, 'DELETE FROM invoice_sheets WHERE invoice_id = ?', iid),
    stmt(c.env, `DELETE FROM stock_moves WHERE ref_id = ? AND reason = 'sale'`, iid),
    stmt(c.env, `UPDATE orders SET status = 'checked', version = version + 1 WHERE id = ? AND status IN ('billed','delivered')`, i.order_id),
    audit(c, 'Cancelled bill', str(c.body.reason, 'Reason', 300), iid),
  ]);
  return load(c, iid);
}
