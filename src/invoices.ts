import { type AppEnv, type Ctx, HttpError, all, arr, audit, can, changes, date, flag, id, int, list, mustHaveChanged, need, one, oneOf, optDate, optId, RECENT, save, stmt, str, wantsAll } from './lib';
import { calcInvoice, formatMoney, formatPercent, found, lineRate, niceDate, summarise, today } from '../shared/calc';
import { customerLedgers, customerSums } from './ledger';
import { lineCosts } from './profit';
import { type Move, addMoves, checkBoxes, correction, layouts as productLayouts, undoMoves, unplaced } from './stock';
import type { Box, Invoice } from '../shared/types';

export async function listInvoices(c: Ctx) {
  // {bill: still to pay}. Every bill that is not fully paid is always in the list, however old it is.
  const due = JSON.stringify(Object.fromEntries((await customerSums(c.env, today())).flatMap((x) => x.dues.map(([bill, , left]) => [bill, left]))));
  const which = wantsAll(c) ? '' : `WHERE i.id IN (SELECT id FROM (SELECT id FROM invoices ORDER BY date DESC, created_at DESC LIMIT ${RECENT}) UNION ALL SELECT key FROM json_each(?1))`;
  return list(c.env, ['id', 'number', 'title', 'type_key', 'customer_id', 'customer_name', 'town', 'date', 'due_date', 'total_cents', 'void', 'paid_cents'], `
    SELECT i.id, i.number, i.title, i.type_key, i.customer_id, c.name customer_name, c.town, i.date, i.due_date, i.total_cents, i.void, CASE WHEN i.void THEN 0 ELSE i.total_cents - coalesce(json_extract(?1, '$."' || i.id || '"'), 0) END paid_cents
      FROM invoices i JOIN customers c ON c.id = i.customer_id ${which} ORDER BY i.date DESC, i.created_at DESC LIMIT 3000`, due);
}

async function load(c: Ctx, iid: string): Promise<Invoice> {
  const env = c.env;
  const [i, lines, payments] = await Promise.all([
    one(env, 'SELECT i.*, o.number order_number, u.name made_by FROM invoices i LEFT JOIN orders o ON o.id = i.order_id LEFT JOIN users u ON u.id = i.created_by WHERE i.id = ?', iid),
    all(env, `SELECT id, sheet_id, product_id, row_group, col_group, description, unit_label, unit_pcs, pcs, rate_cents, amount_cents, net_cents, discountable, discount_bp, boxes
      FROM invoice_lines WHERE invoice_id = ? ORDER BY sort`, iid),
    all(env, 'SELECT id, number, date, method, amount_cents, cheque_no, cheque_status FROM payments WHERE invoice_id = ? AND void = 0 ORDER BY date, number', iid),
  ]);
  if (!i) throw new HttpError(404, 'Bill not found');
  const l = (await customerLedgers(env, i.customer_id)).get(i.customer_id)!;
  const open = i.void ? [] : (await unplaced(env, iid)).bills;
  return {
    ...i, lines: lines.map((x) => ({ ...x, boxes: x.boxes ? JSON.parse(x.boxes) : null })), unplaced: open.map((x) => x.description), payments: can(c, 'payments.view') ? payments : [], payments_n: payments.length,
    paid_cents: l.paid.get(iid) ?? 0, customer_balance: can(c, 'customers.money') ? l.balance : null,
  } as Invoice;
}
export const getInvoice = (c: Ctx) => load(c, id(c.params[0]));

/** The bill as it was before each change, newest first. */
export async function invoiceVersions(c: Ctx) {
  const rows = await all(c.env, 'SELECT version, number, at, user_name, data FROM invoice_versions WHERE invoice_id = ? ORDER BY version DESC LIMIT 100', id(c.params[0]));
  return rows.map((r) => {
    const data = JSON.parse(r.data);
    if (!can(c, 'costs.view')) for (const l of data.lines) { delete l.cost_cents; delete l.std_cents; }
    if (!can(c, 'customers.money')) for (const k of ['opening_cents', 'discount_bp', 'discounts', 'discount_show', 'bill_type', 'credit_days', 'credit_limit_cents']) delete data.customer[k];
    return { ...r, data };
  });
}

/** Moves the type's next number past any that were typed onto a bill by hand, so making a bill never gets stuck on a used number. */
const skipUsed = (env: AppEnv, type: string) => stmt(env, `UPDATE bill_types SET next = (
  WITH RECURSIVE n(p, i) AS (SELECT prefix, next FROM bill_types WHERE key = ?1 UNION ALL SELECT p, i + 1 FROM n WHERE EXISTS (SELECT 1 FROM invoices WHERE number = p || printf('%04d', i)))
  SELECT max(i) FROM n) WHERE key = ?1`, type);
const NEXT = `(SELECT prefix || printf('%04d', next) FROM bill_types WHERE key = ?)`;
const bumpType = (env: AppEnv, type: string) => stmt(env, 'UPDATE bill_types SET next = next + 1 WHERE key = ?', type);

export async function saveInvoice(c: Ctx) {
  const b = c.body, iid = id(c.params[0]);
  const old = await one(c.env, 'SELECT * FROM invoices WHERE id = ?', iid);
  if (old?.void) throw new HttpError(409, 'This bill is cancelled');
  if (old && b.version === undefined) return load(c, iid); // the same new bill sent twice
  if (old && old.version !== b.version) throw new HttpError(409, 'Someone else changed this bill. Open it again to see the latest.');
  const customer = id(b.customer_id, 'Customer'), orderId = old ? old.order_id : optId(b.order_id, 'Order'), moved = !!old && old.customer_id !== customer;

  const lines = arr(b.lines, 'Lines', 500).map((l) => ({
    id: optId(l.id), sheet_id: optId(l.sheet_id), product_id: optId(l.product_id, 'Product'), row_group: optId(l.row_group), col_group: optId(l.col_group),
    description: str(l.description, 'Description', 200, true), unit_label: str(l.unit_label, 'Unit', 12, true), unit_pcs: int(l.unit_pcs, 'Unit', 1, 100000),
    pcs: int(l.pcs, 'Quantity', 1, 1e7), rate_cents: int(l.rate_cents, 'Rate', 0, 1e9), discountable: flag(l.discountable),
    discount_bp: b.discount_mode === 'percent' && l.discountable && typeof l.discount_bp === 'number' && l.discount_bp !== b.discount_value ? int(l.discount_bp, 'Discount', 0, 10000) : null,
    keep: ['customer', 'standard'].includes(l.keep) ? (l.keep as string) : '', boxes: l.boxes as Box[] | null | undefined,
  }));
  if (!lines.length) throw new HttpError(400, 'Add at least one line');

  // Lines written straight on the bill move stock by their exact sizes. late = sizes that are only now being said for goods that left before.
  const direct: Move[] = [], late: Move[] = [], prods = await productLayouts(c.env);
  const wasLines = old ? (await all(c.env, 'SELECT id, sheet_id, product_id, row_group, col_group, pcs, boxes FROM invoice_lines WHERE invoice_id = ?', iid)).map((x) => ({ ...x, boxes: (x.boxes ? JSON.parse(x.boxes) : null) as Box[] | null })) : [];
  for (const l of lines) {
    if (l.sheet_id || !l.product_id) { l.boxes = null; continue; }
    const was = wasLines.find((x) => x.id === l.id && !x.sheet_id && x.product_id === l.product_id && x.row_group === l.row_group && x.col_group === l.col_group);
    l.boxes = checkBoxes(prods.get(l.product_id)?.layout, l, l.boxes === undefined && was?.pcs === l.pcs ? was.boxes : l.boxes, was?.boxes ?? []);
    for (const x of l.boxes ?? []) (was && !was.boxes ? late : direct).push({ p: l.product_id, r: x.r, c: x.c, pcs: -x.pcs });
  }
  for (const x of wasLines) for (const y of x.boxes ?? []) direct.push({ p: x.product_id, r: y.r, c: y.c, pcs: y.pcs });

  // Lines that came from order sheets must match those sheets exactly, box for box.
  const had: string[] = old ? (await all(c.env, 'SELECT sheet_id FROM invoice_sheets WHERE invoice_id = ?', iid)).map((x) => x.sheet_id) : [];
  const sheetIds: string[] = b.sheet_ids === undefined ? had : [...new Set(arr(b.sheet_ids, 'Sheets', 40).map((x) => id(x)))];
  const added = sheetIds.filter((x) => !had.includes(x)), removed = had.filter((x) => !sheetIds.includes(x));
  // Boxes corrected while changing the bill. The order sheet is corrected with it, so order, bill and stock always agree.
  const boxes = (old ? arr(b.cells ?? [], 'Boxes', 5000) : []).map((x) => ({ sheet: id(x.sheet_id), r: id(x.r), c: id(x.c), s: int(x.s, 'Quantity', 0, 1e7) }));
  const moves: Move[] = [];
  let orderVersion = 0;
  if (sheetIds.length || had.length || boxes.length || lines.some((l) => l.sheet_id)) {
    const ids = JSON.stringify([...new Set([...had, ...sheetIds])]);
    const [sheets, cells] = await Promise.all([
      all(c.env, `SELECT os.*, o.customer_id, o.status, o.version FROM order_sheets os JOIN orders o ON o.id = os.order_id WHERE os.id IN (SELECT value FROM json_each(?))`, ids),
      all(c.env, 'SELECT sheet_id, row_id r, col_id c, ordered_pcs o, supplied_pcs s FROM order_cells WHERE sheet_id IN (SELECT value FROM json_each(?))', ids),
    ]);
    const changed = () => { throw new HttpError(409, old ? 'The order changed after this bill was opened. Open the bill again to see the latest.' : 'The order changed after this bill was opened. Go back to the order and press Make bill again.'); };
    if (sheets.length !== new Set([...had, ...sheetIds]).size || sheets.some((s) => s.order_id !== orderId || (!old && s.customer_id !== customer))) changed();
    if (added.length && sheets.some((s) => s.status === 'cancelled')) throw new HttpError(409, 'This order is cancelled');
    orderVersion = sheets[0]?.version;
    const layouts = new Map(sheets.map((s) => [s.id, JSON.parse(s.layout)])), productOf = new Map(sheets.map((s) => [s.id, s.product_id]));
    if (old) {
      const move = (sheet: string, r: string, k: string, pcs: number) => { if (pcs) moves.push({ p: productOf.get(sheet)!, r, c: k, pcs }); };
      for (const x of cells) if (removed.includes(x.sheet_id)) move(x.sheet_id, x.r, x.c, found(x as any));
      for (const e of boxes) {
        const l = layouts.get(e.sheet);
        if (!l || !sheetIds.includes(e.sheet) || !l.rows.some((x: any) => x.id === e.r) || !l.cols.some((x: any) => x.id === e.c)) throw new HttpError(400, 'A box does not belong to this sheet');
        let x = cells.find((y) => y.sheet_id === e.sheet && y.r === e.r && y.c === e.c);
        if (!x) cells.push((x = { sheet_id: e.sheet, r: e.r, c: e.c, o: 0, s: 0 }));
        if (!added.includes(e.sheet)) move(e.sheet, e.r, e.c, found(x as any) - e.s);
        x.s = e.s;
      }
      for (const x of cells) if (added.includes(x.sheet_id)) move(x.sheet_id, x.r, x.c, -found(x as any));
    }
    const want = new Map<string, number>();
    for (const s of sheets.filter((x) => sheetIds.includes(x.id))) for (const r of summarise(layouts.get(s.id), cells.filter((x) => x.sheet_id === s.id) as any).rows) if (r.pcs) want.set(`${s.id}|${r.rg}|${r.cg}`, r.pcs);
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

  const costs = await lineCosts(c.env, lines, old ? iid : null);
  const rows = lines.map((l, i) => ({ ...l, id: crypto.randomUUID(), sort: i, amount: sum.lines[i].amount, net: sum.lines[i].net, ...costs[i], boxes: l.boxes ? JSON.stringify(l.boxes) : null }));
  const type = id(b.type_key, 'Bill type');
  if (!(await one(c.env, 'SELECT 1 FROM bill_types WHERE key = ?', type))) throw new HttpError(400, 'That kind of bill no longer exists');
  const head = [str(b.title, 'Bill name', 60, true), flag(b.show_company), date(b.date, 'Date'), optDate(b.due_date, 'Due date'), d.mode, d.value, d.show, sum.gross, sum.discount, sum.total, str(b.notes, 'Notes', 2000)];

  // A changed bill keeps its number, takes a typed one, or (number: null) the next one of its new kind.
  const renumber = !!old && b.number === null && old.type_key !== type;
  const number = !old || renumber ? null : b.number === undefined || b.number === null ? old.number : str(b.number, 'Bill number', 30, true);
  if (old && number !== null && number !== old.number && (await one(c.env, 'SELECT 1 FROM invoices WHERE number = ? AND id <> ?', number, iid))) throw new HttpError(409, `Another bill already has the number ${number}`);

  let before: D1PreparedStatement | null = null, said = `Total ${formatMoney(sum.total)}`, orderMoves = false;
  if (old) {
    const [was, names, paid, others] = await Promise.all([
      all(c.env, 'SELECT id, sheet_id, product_id, row_group, col_group, description, unit_label, unit_pcs, pcs, rate_cents, amount_cents, net_cents, discountable, discount_bp, cost_cents, std_cents, boxes FROM invoice_lines WHERE invoice_id = ? ORDER BY sort', iid),
      all(c.env, 'SELECT * FROM customers WHERE id IN (?, ?)', old.customer_id, customer),
      one(c.env, 'SELECT count(*) n FROM payments WHERE invoice_id = ? AND void = 0', iid),
      one(c.env, 'SELECT count(*) n FROM invoices WHERE order_id = ? AND void = 0 AND id <> ? AND customer_id <> ?', orderId, iid, customer),
    ]);
    if (moved && paid.n && typeof b.move_payments !== 'boolean') throw new HttpError(409, 'A payment was received for this bill after you opened it. Open it again to see the latest.');
    // The order goes to the new customer too, unless another bill of the same order stays with someone else.
    orderMoves = moved && sheetIds.length > 0 && !others.n;
    const { notes: _private, details: _own, ...shop } = names.find((x) => x.id === old.customer_id)!;
    before = stmt(c.env, 'INSERT INTO invoice_versions (invoice_id, version, number, user_name, data) VALUES (?,?,?,?,?)', iid, old.version, old.number, c.user.name, JSON.stringify({ ...old, lines: was, customer: shop }));
    const bill = (x: any) => JSON.stringify(x.map((l: any) => [l.description, l.unit_label, l.pcs, l.rate_cents]));
    // Every percentage on the bill, and how many lines have none when others do.
    const discount = (mode: string, value: number, of: any[]) => {
      if (mode !== 'percent') return 'Rs ' + formatMoney(value);
      const rates = of.map((l) => lineRate(l, value)), some = [...new Set(rates)].filter(Boolean).sort((x, y) => y - x);
      return some.length ? some.map((r) => `${formatPercent(r)}% on ${rates.filter((x) => x === r).length} of ${rates.length}`).join(', ') : 'none';
    };
    const nameOf = (x: string) => names.find((y) => y.id === x)?.name;
    said = changes(
      { ...old, customer: nameOf(old.customer_id), discount: discount(old.discount_mode, old.discount_value, was) },
      { number: number ?? 'a new number', customer: nameOf(customer), title: head[0], date: head[2], due_date: head[3], discount: discount(d.mode, d.value, lines), total_cents: sum.total },
      { number: ['Number'], customer: ['Customer'], title: ['Kind'], date: ['Date', niceDate], due_date: ['Pay before', niceDate], discount: ['Discount'], total_cents: ['Total', formatMoney] });
    const rest = [bill(was) !== bill(lines) && 'Items', old.notes !== head[10] && 'Note', (old.show_company !== head[1] || old.discount_show !== d.show) && 'What is printed'].filter(Boolean);
    said = [said, rest.length ? `${rest.join(', ')} changed` : ''].filter(Boolean).join('; ').slice(0, 1000);
  }

  const list = old
    ? [
      ...(renumber ? [skipUsed(c.env, type)] : []),
      stmt(c.env, `UPDATE invoices SET number = coalesce(?, ${NEXT}), type_key=?, customer_id=?, order_id=?, title=?, show_company=?, date=?, due_date=?, discount_mode=?, discount_value=?, discount_show=?, gross_cents=?, discount_cents=?, total_cents=?, notes=?, version=version+1 WHERE id = ? AND version = ?`, number, type, type, customer, sheetIds.length ? orderId : null, ...head, iid, old.version),
      mustHaveChanged(c.env),
      ...(renumber ? [bumpType(c.env, type)] : []),
      before!,
      stmt(c.env, 'DELETE FROM invoice_lines WHERE invoice_id = ?', iid),
    ]
    : [
      skipUsed(c.env, type),
      stmt(c.env, `INSERT INTO invoices (id, number, type_key, customer_id, order_id, created_by, title, show_company, date, due_date, discount_mode, discount_value, discount_show, gross_cents, discount_cents, total_cents, notes)
        VALUES (?, ${NEXT}, ?,?,?,?, ?,?,?,?,?,?,?,?,?,?,?)`, iid, type, type, customer, orderId, c.user.id, ...head),
      bumpType(c.env, type),
    ];
  const f = (k: string) => `json_extract(value,'$.${k}')`;
  list.push(stmt(c.env, `INSERT INTO invoice_lines (id, invoice_id, sort, sheet_id, product_id, row_group, col_group, description, unit_label, unit_pcs, pcs, rate_cents, amount_cents, net_cents, discountable, discount_bp, cost_cents, std_cents, boxes)
    SELECT ${f('id')}, ?1, ${['sort', 'sheet_id', 'product_id', 'row_group', 'col_group', 'description', 'unit_label', 'unit_pcs', 'pcs', 'rate_cents', 'amount', 'net', 'discountable', 'discount_bp', 'cost', 'std', 'boxes'].map(f).join(', ')} FROM json_each(?2)`, iid, JSON.stringify(rows)));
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
  if (old && (orderMoves || boxes.length || added.length || removed.length)) {
    const reshaped = added.length || removed.length;
    list.push(
      stmt(c.env, 'DELETE FROM invoice_sheets WHERE invoice_id = ?1 AND sheet_id IN (SELECT value FROM json_each(?2))', iid, JSON.stringify(removed)),
      stmt(c.env, 'INSERT INTO invoice_sheets (sheet_id, invoice_id) SELECT value, ?1 FROM json_each(?2)', iid, JSON.stringify(added)),
      stmt(c.env, `INSERT INTO order_cells (sheet_id, row_id, col_id, ordered_pcs, supplied_pcs) SELECT ${['sheet', 'r', 'c'].map(f).join(', ')}, 0, ${f('s')} FROM json_each(?) WHERE true
        ON CONFLICT DO UPDATE SET supplied_pcs = excluded.supplied_pcs`, JSON.stringify(boxes)),
      stmt(c.env, `UPDATE orders SET version = version + 1, customer_id = ?${reshaped ? `, status = CASE
          WHEN EXISTS (SELECT 1 FROM order_sheets os WHERE os.order_id = orders.id AND os.id NOT IN (SELECT sheet_id FROM invoice_sheets)) THEN 'checked' WHEN status = 'delivered' THEN status ELSE 'billed' END` : ''}
        WHERE id = ? AND version = ?`, orderMoves ? customer : (await one(c.env, 'SELECT customer_id FROM orders WHERE id = ?', orderId)).customer_id, orderId, orderVersion),
      mustHaveChanged(c.env),
      audit(c, 'Order corrected with its bill', old.number, orderId),
    );
  }
  // Stock follows the bill by the difference. Taking something off gives back only what this bill took out in the first place.
  const shift = old ? await correction(c.env, iid, [...moves, ...direct], 'out') : direct;
  if (shift.length) list.push(addMoves(c, shift, 'sale', iid, old ? 'Bill changed' : ''));
  if (late.length) list.push(addMoves(c, late, 'sale', iid, 'Sizes added later', old!.created_at));
  if (moved) {
    // Money received for this bill goes with it, or stays with the first customer and counts for their other bills.
    const move = b.move_payments === true;
    list.push(
      stmt(c.env, `INSERT INTO audit (user_name, user_id, action, detail, ref_id) SELECT ?, ?, ?, ?, id FROM payments WHERE invoice_id = ? AND customer_id = ? AND void = 0`,
        c.user.name, c.user.id, move ? 'Payment moved with its bill' : 'Payment kept, its bill was moved', said, iid, old.customer_id),
      move ? stmt(c.env, 'UPDATE payments SET customer_id = ? WHERE invoice_id = ? AND customer_id = ? AND void = 0', customer, iid, old.customer_id)
        : stmt(c.env, 'UPDATE payments SET invoice_id = NULL WHERE invoice_id = ? AND customer_id = ? AND void = 0', iid, old.customer_id),
    );
  }
  const std = rows.filter((r) => r.keep === 'standard' && r.product_id), own = rows.filter((r) => r.keep === 'customer' && r.product_id);
  if (std.length) {
    need(c, 'products.edit');
    list.push(stmt(c.env, `INSERT INTO prices (product_id, row_group, col_group, price_cents) SELECT ${f('product_id')}, ${f('row_group')}, ${f('col_group')}, ${f('rate_cents')} FROM json_each(?) WHERE true
      ON CONFLICT DO UPDATE SET price_cents = excluded.price_cents`, JSON.stringify(std)));
  }
  // The next bill has to come out like this one, so the price remembers whether a discount came off it here.
  if (own.length) need(c, 'prices.special');
  if (own.length) list.push(stmt(c.env, `INSERT INTO customer_prices (customer_id, product_id, row_group, col_group, price_cents, plus_discount) SELECT ?1, ${f('product_id')}, ${f('row_group')}, ${f('col_group')}, ${f('rate_cents')}, ${f('plus')} FROM json_each(?2) WHERE true
      ON CONFLICT DO UPDATE SET price_cents = excluded.price_cents, plus_discount = excluded.plus_discount`, customer, JSON.stringify(own.map((r) => ({ ...r, plus: d.mode === 'percent' && lineRate(r, d.value) > 0 ? 1 : 0 })))));
  list.push(renumber
    ? stmt(c.env, `INSERT INTO audit (user_name, user_id, action, detail, ref_id) SELECT ?, ?, 'Changed bill', replace(?, 'a new number', number), id FROM invoices WHERE id = ?`, c.user.name, c.user.id, said, iid)
    : audit(c, old ? 'Changed bill' : 'Made bill', said, iid));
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
    undoMoves(c, iid, 'Bill cancelled'),
    stmt(c.env, `UPDATE orders SET status = 'checked', version = version + 1 WHERE id = ? AND status IN ('billed','delivered')`, i.order_id),
    audit(c, 'Cancelled bill', str(c.body.reason, 'Reason', 300), iid),
  ]);
  return load(c, iid);
}
