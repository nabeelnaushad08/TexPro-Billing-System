import { type AppEnv, type Ctx, HttpError, all, arr, audit, bump, can, date, id, int, list, mustHaveChanged, need, nextNumber, one, oneOf, optDate, optId, save, stmt, str } from './lib';
import { checkLayout } from './catalog';
import type { Cell, Layout, Order, Sheet } from '../shared/types';
import { today } from '../shared/calc';

export async function listOrders(c: Ctx) {
  const kind = oneOf(c.url.searchParams.get('kind'), ['customer', 'supplier'] as const, 'Kind');
  need(c, kind === 'customer' ? 'orders.view' : 'buying.view');
  return list(c.env, ['id', 'number', 'date', 'due_date', 'status', 'notes', 'party_id', 'party_name', 'town', 'sheets', 'pcs'], `
    SELECT o.id, o.number, o.date, o.due_date, o.status, o.notes, coalesce(o.customer_id, o.supplier_id) party_id, coalesce(c.name, s.name) party_name, coalesce(c.town, '') town,
      (SELECT group_concat(title, ', ') FROM (SELECT title FROM order_sheets WHERE order_id = o.id ORDER BY sort)) sheets,
      (SELECT coalesce(sum(coalesce(oc.supplied_pcs, oc.ordered_pcs)), 0) FROM order_cells oc JOIN order_sheets os ON os.id = oc.sheet_id WHERE os.order_id = o.id) pcs
    FROM (SELECT * FROM orders WHERE kind = ? ORDER BY date DESC, created_at DESC LIMIT 2000) o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN suppliers s ON s.id = o.supplier_id
    ORDER BY o.date DESC, o.created_at DESC`, kind);
}

export async function loadOrder(env: AppEnv, oid: string): Promise<Order> {
  const [o, sheets, cells] = await Promise.all([
    one(env, `SELECT o.*, coalesce(c.name, s.name) party_name FROM orders o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN suppliers s ON s.id = o.supplier_id WHERE o.id = ?`, oid),
    all(env, `SELECT os.*, x.invoice_id, i.number invoice_number FROM order_sheets os LEFT JOIN invoice_sheets x ON x.sheet_id = os.id LEFT JOIN invoices i ON i.id = x.invoice_id
      WHERE os.order_id = ? ORDER BY os.sort`, oid),
    all(env, 'SELECT oc.* FROM order_cells oc JOIN order_sheets os ON os.id = oc.sheet_id WHERE os.order_id = ?', oid),
  ]);
  if (!o) throw new HttpError(404, 'Order not found');
  return {
    ...o,
    sheets: sheets.map(({ order_id, sort, ...s }) => ({
      ...s, layout: JSON.parse(s.layout),
      cells: cells.filter((x) => x.sheet_id === s.id).map((x) => ({ r: x.row_id, c: x.col_id, o: x.ordered_pcs, s: x.supplied_pcs })),
    })),
  };
}
export async function getOrder(c: Ctx) {
  const o = await loadOrder(c.env, id(c.params[0]));
  need(c, o.kind === 'customer' ? 'orders.view' : 'buying.view');
  return o;
}

const same = (a: Cell[], b: Cell[]) => { const k = (l: Cell[]) => l.filter((x) => x.o > 0).map((x) => `${x.r}|${x.c}|${x.o}`).sort().join(); return k(a) === k(b); };
/**
 * Taking an order and checking it are different jobs. Someone who only checks can fill in what was found and nothing else;
 * someone who only takes orders can change what is wanted, but cannot say it was found.
 */
async function byJob(c: Ctx, b: any, oid: string, old: any): Promise<any> {
  if (b.kind === 'supplier') { need(c, 'buying.edit'); return b; }
  const edit = can(c, 'orders.edit'), check = can(c, 'orders.check');
  if (edit && check) return b;
  if (!edit) need(c, 'orders.check');
  if (!old) { need(c, 'orders.edit'); return { ...b, status: 'open', sheets: arr(b.sheets, 'Sheets', 40).map((s) => ({ ...s, cells: arr(s.cells, 'Boxes', 5000).map((x) => ({ ...x, s: null })) })) }; }
  const was = await loadOrder(c.env, oid), sent = arr(b.sheets, 'Sheets', 40);
  if (!edit) {
    const sheets = was.sheets.map((s) => {
      const cells: Cell[] = arr(sent.find((x) => x.id === s.id)?.cells ?? [], 'Boxes', 5000);
      return { ...s, cells: [...s.cells.map((x) => ({ ...x, s: cells.find((y) => y.r === x.r && y.c === x.c)?.s ?? null })), ...cells.filter((y) => !s.cells.some((x) => x.r === y.r && x.c === y.c)).map((y) => ({ ...y, o: 0 }))] };
    });
    return { ...was, sheets, status: b.status, version: b.version };
  }
  let touched = false;
  const sheets = sent.map((s) => {
    const before = was.sheets.find((x) => x.id === s.id), cells: Cell[] = arr(s.cells, 'Boxes', 5000);
    if (before && !before.invoice_id && same(before.cells, cells)) return { ...s, cells: before.cells };
    if (!before?.invoice_id) touched = true;
    return { ...s, cells: cells.map((x) => ({ ...x, s: null })) };
  });
  return { ...b, sheets, status: touched ? 'open' : was.status };
}

function checkSheet(v: any): Sheet {
  const layout: Layout = checkLayout(v.layout);
  const rows = new Set(layout.rows.map((r) => r.id)), cols = new Set(layout.cols.map((r) => r.id)), seen = new Set<string>();
  const cells: Cell[] = arr(v.cells, 'Boxes', 5000).map((x) => {
    if (!rows.has(x.r) || !cols.has(x.c) || seen.has(`${x.r}|${x.c}`)) throw new HttpError(400, 'A box does not belong to this sheet');
    seen.add(`${x.r}|${x.c}`);
    return { r: x.r, c: x.c, o: int(x.o, 'Quantity', 0, 1e7), s: x.s === null || x.s === undefined ? null : int(x.s, 'Quantity', 0, 1e7) };
  }).filter((x) => x.o > 0 || (x.s ?? 0) > 0);
  return { id: id(v.id), product_id: id(v.product_id), title: str(v.title, 'Sheet name', 80, true), layout, unit_label: str(v.unit_label, 'Unit', 12, true), unit_pcs: int(v.unit_pcs, 'Unit', 1, 100000), cells };
}

const purchaseMoves = (c: Ctx, oid: string) => stmt(c.env, `
  INSERT INTO stock_moves (product_id, row_id, col_id, pcs, reason, ref_id, date, created_by)
  SELECT os.product_id, oc.row_id, oc.col_id, coalesce(oc.supplied_pcs, oc.ordered_pcs), 'purchase', ?1, ?2, ?3
  FROM order_cells oc JOIN order_sheets os ON os.id = oc.sheet_id JOIN products p ON p.id = os.product_id
  WHERE os.order_id = ?1 AND p.track_stock = 1 AND oc.row_id NOT LIKE 'blank%' AND coalesce(oc.supplied_pcs, oc.ordered_pcs) > 0`, oid, today(), c.user.id);

export async function saveOrder(c: Ctx) {
  const oid = id(c.params[0]);
  const kind = oneOf(c.body.kind, ['customer', 'supplier'] as const, 'Kind');
  const old = await one(c.env, 'SELECT * FROM orders WHERE id = ?', oid), b = await byJob(c, c.body, oid, old);
  if (old && (old.kind !== kind || old.version !== b.version)) throw new HttpError(409, 'Someone else changed this order. Open it again to see the latest.');
  if (old && ['cancelled', 'delivered'].includes(old.status)) throw new HttpError(409, 'This order is closed');
  const customer = kind === 'customer' ? id(b.customer_id, 'Customer') : null, supplier = kind === 'supplier' ? id(b.supplier_id, 'Supplier') : null;
  const billed = old ? await all<{ sheet_id: string }>(c.env, 'SELECT x.sheet_id FROM invoice_sheets x JOIN order_sheets os ON os.id = x.sheet_id WHERE os.order_id = ?', oid) : [];
  const locked = new Set(billed.map((x) => x.sheet_id));
  if (locked.size && old.customer_id !== customer) throw new HttpError(409, 'Part of this order is already billed, so the customer cannot change');
  const all_ = arr(b.sheets, 'Sheets', 40);
  const sheets = all_.map((s, i) => ({ s: checkSheet(s), i })).filter((x) => !locked.has(x.s.id) && x.s.cells.length);
  if (!sheets.length && !locked.size) throw new HttpError(400, 'Fill in at least one box first');
  let status: string = kind === 'customer'
    ? oneOf(b.status, ['open', 'checked', 'billed'] as const, 'Status')
    : oneOf(b.status, ['open', 'sent', 'received'] as const, 'Status');
  if (kind === 'customer') status = !sheets.length ? 'billed' : status === 'billed' ? 'checked' : status;
  const keep = JSON.stringify([...locked]);
  const list = [
    old
      ? stmt(c.env, 'UPDATE orders SET customer_id = ?, supplier_id = ?, date = ?, due_date = ?, status = ?, notes = ?, version = version + 1 WHERE id = ? AND version = ?',
        customer, supplier, date(b.date, 'Date'), optDate(b.due_date, 'Needed by'), status, str(b.notes, 'Notes', 2000), oid, old.version)
      : stmt(c.env, `INSERT INTO orders (id, number, kind, customer_id, supplier_id, date, due_date, status, notes, created_by) VALUES (?, ${nextNumber}, ?,?,?,?,?,?,?,?)`,
        oid, kind === 'customer' ? 'order' : 'purchase', kind, customer, supplier, date(b.date, 'Date'), optDate(b.due_date, 'Needed by'), status, str(b.notes, 'Notes', 2000), c.user.id),
    // Billed sheets are never touched: the bill was made from exactly those numbers.
    stmt(c.env, 'DELETE FROM order_cells WHERE sheet_id IN (SELECT id FROM order_sheets WHERE order_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2)))', oid, keep),
    stmt(c.env, 'DELETE FROM order_sheets WHERE order_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))', oid, keep),
    stmt(c.env, `INSERT INTO order_sheets (id, order_id, product_id, title, layout, unit_label, unit_pcs, sort)
      SELECT json_extract(value,'$.id'), ?1, json_extract(value,'$.product_id'), json_extract(value,'$.title'), json_extract(value,'$.layout'), json_extract(value,'$.unit_label'), json_extract(value,'$.unit_pcs'), json_extract(value,'$.sort') FROM json_each(?2)`,
      oid, JSON.stringify(sheets.map(({ s, i }) => ({ ...s, cells: undefined, layout: JSON.stringify(s.layout), sort: i })))),
    stmt(c.env, `INSERT INTO order_cells SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]'), json_extract(value,'$[3]'), json_extract(value,'$[4]') FROM json_each(?)`,
      JSON.stringify(sheets.flatMap(({ s }) => s.cells.map((x) => [s.id, x.r, x.c, x.o, x.s])))),
  ];
  if (old) list.splice(1, 0, mustHaveChanged(c.env));
  if (!old) list.push(bump(c.env, kind === 'customer' ? 'order' : 'purchase'));
  if (kind === 'supplier') {
    // Stock goes in when goods are received. Saving a received order again replaces its earlier entry.
    const had = old?.status === 'received' && !!(await one(c.env, `SELECT 1 FROM stock_moves WHERE ref_id = ? LIMIT 1`, oid));
    if (old) list.push(stmt(c.env, `DELETE FROM stock_moves WHERE ref_id = ? AND reason = 'purchase'`, oid));
    if (status === 'received' && (old?.status !== 'received' || had)) list.push(purchaseMoves(c, oid));
  }
  list.push(audit(c, old ? (old.status === status ? 'Changed order' : `Order marked ${status}`) : 'Made order', '', oid));
  await save(c.env, list);
  return loadOrder(c.env, oid);
}

export async function setOrderStatus(c: Ctx) {
  const oid = id(c.params[0]), to = oneOf(c.body.status, ['delivered', 'cancelled', 'billed', 'open', 'sent'] as const, 'Status');
  const o = await loadOrder(c.env, oid);
  if (o.kind === 'supplier') need(c, 'buying.edit'); else need(c, to === 'cancelled' || (to === 'open' && o.status === 'cancelled') ? 'orders.cancel' : 'deliveries.assign');
  const billed = o.sheets.some((s) => s.invoice_id), allBilled = o.sheets.length > 0 && o.sheets.every((s) => s.invoice_id);
  const ok =
    to === 'cancelled' ? !billed && !['received', 'delivered', 'cancelled'].includes(o.status)
    : to === 'delivered' ? o.kind === 'customer' && ['billed', 'checked'].includes(o.status)
    : to === 'billed' ? o.status === 'delivered' && allBilled
    : to === 'open' ? o.status === 'cancelled' || (o.status === 'delivered' && !allBilled)
    : o.kind === 'supplier' && o.status === 'open';
  if (!ok) throw new HttpError(409, billed && to === 'cancelled' ? 'This order has a bill. Cancel the bill first.' : 'That step is not possible for this order now');
  const out = ['delivered', 'cancelled'].includes(to) ? await one(c.env, `SELECT number, carrier_name FROM deliveries WHERE order_id = ? AND status IN ('new','assigned','accepted','on_way','arrived')`, oid) : null;
  if (out) throw new HttpError(409, `Delivery ${out.number}${out.carrier_name ? ` with ${out.carrier_name}` : ''} is not finished. Finish or cancel that first.`);
  await save(c.env, [
    stmt(c.env, 'UPDATE orders SET status = ?, version = version + 1 WHERE id = ? AND version = ?', to, oid, o.version),
    mustHaveChanged(c.env),
    audit(c, to === 'open' ? 'Reopened order' : `Order marked ${to}`, o.number, oid),
  ]);
  return loadOrder(c.env, oid);
}

/** What customers are waiting for, by box: used to fill a supplier order. */
export async function waiting(c: Ctx) {
  return all(c.env, `
    SELECT os.product_id, oc.row_id r, oc.col_id c, sum(oc.ordered_pcs) pcs
    FROM order_cells oc JOIN order_sheets os ON os.id = oc.sheet_id JOIN orders o ON o.id = os.order_id
    WHERE o.kind = 'customer' AND o.status IN ('open','checked') AND oc.row_id NOT LIKE 'blank%'
      AND NOT EXISTS (SELECT 1 FROM invoice_sheets x WHERE x.sheet_id = os.id)
    GROUP BY 1,2,3 HAVING sum(oc.ordered_pcs) > 0`);
}

export async function stock(c: Ctx) {
  return all(c.env, 'SELECT product_id, row_id r, col_id c, sum(pcs) pcs FROM stock_moves GROUP BY 1,2,3');
}
/** Saves a shelf count: writes the difference between the count and what the system thought. */
export async function countStock(c: Ctx) {
  const pid = id(c.params[0]);
  const p = await one(c.env, 'SELECT name, layout FROM products WHERE id = ?', pid);
  if (!p) throw new HttpError(404, 'Product not found');
  const l: Layout = JSON.parse(p.layout);
  const cells = arr(c.body.cells, 'Boxes', 5000).map((x) => {
    if (!l.rows.some((r) => r.id === x.r) || !l.cols.some((r) => r.id === x.c)) throw new HttpError(400, 'A box does not belong to this sheet');
    return { r: x.r, c: x.c, n: int(x.pcs, 'Quantity', 0, 1e7) };
  });
  await save(c.env, [
    stmt(c.env, `INSERT INTO stock_moves (product_id, row_id, col_id, pcs, reason, date, created_by)
      SELECT ?1, r, c, n - have, 'count', ?3, ?4 FROM (
        SELECT json_extract(value,'$.r') r, json_extract(value,'$.c') c, json_extract(value,'$.n') n,
          (SELECT coalesce(sum(pcs), 0) FROM stock_moves m WHERE m.product_id = ?1 AND m.row_id = json_extract(value,'$.r') AND m.col_id = json_extract(value,'$.c')) have
        FROM json_each(?2)) WHERE n <> have`, pid, JSON.stringify(cells), today(), c.user.id),
    stmt(c.env, 'UPDATE products SET track_stock = 1 WHERE id = ?', pid),
    audit(c, 'Counted stock', p.name, pid),
  ]);
  return { ok: true };
}
