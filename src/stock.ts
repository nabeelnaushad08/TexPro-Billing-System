// The stock record. What is in the store is the sum of stock_moves; nothing is ever deleted from it, a mistake is put right by another move.
import { type AppEnv, type Ctx, HttpError, all, arr, audit, can, id, int, mustHaveChanged, need, one, save, stmt, str } from './lib';
import { formatQty, groupLabel, today } from '../shared/calc';
import { outForLabeling } from './labeling';
import type { Box, Layout } from '../shared/types';

export interface Move extends Box { p: string }
const at = (m: { p: string; r: string; c: string }) => `${m.p}|${m.r}|${m.c}`;

/** Adds the moves of the same box together and drops those that come to nothing. */
export function total(moves: Move[]): Move[] {
  const sums = new Map<string, Move>();
  for (const m of moves) { const x = sums.get(at(m)); if (x) x.pcs += m.pcs; else sums.set(at(m), { ...m }); }
  return [...sums.values()].filter((m) => m.pcs);
}
/**
 * The moves for a change to something already saved. It can take back only what it moved before:
 * a bill made before the item was counted never took anything out, so it has nothing to give back.
 */
export async function correction(env: AppEnv, ref: string, moves: Move[], takes: 'out' | 'in'): Promise<Move[]> {
  const change = total(moves);
  if (!change.length) return [];
  const net = new Map((await all(env, 'SELECT product_id p, row_id r, col_id c, sum(pcs) pcs FROM stock_moves WHERE ref_id = ? GROUP BY 1,2,3', ref)).map((m) => [at(m), m.pcs as number]));
  return change.map((m) => {
    const n = net.get(at(m)) ?? 0;
    return { ...m, pcs: takes === 'out' ? Math.min(m.pcs, Math.max(0, -n)) : Math.max(m.pcs, -Math.max(0, n)) };
  }).filter((m) => m.pcs);
}
/**
 * Writes moves for items whose stock is counted. Rows left empty for writing by hand are not an item, so they are never counted.
 * since = when the goods really moved, if that is only being written down now: a box counted after that was already counted right.
 */
export function addMoves(c: Ctx, moves: Move[], reason: 'sale' | 'purchase' | 'return' | 'count', ref: string, note = '', since: string | null = null) {
  return stmt(c.env, `INSERT INTO stock_moves (product_id, row_id, col_id, pcs, reason, ref_id, date, created_by, note)
    SELECT p.id, json_extract(value,'$.r'), json_extract(value,'$.c'), json_extract(value,'$.pcs'), ?2, ?3, ?4, ?5, ?6 FROM json_each(?1) JOIN products p ON p.id = json_extract(value,'$.p')
    WHERE p.track_stock = 1 AND json_extract(value,'$.r') NOT LIKE 'blank%' AND (?7 IS NULL OR NOT EXISTS (
      SELECT 1 FROM stock_counts k WHERE k.product_id = p.id AND k.row_id = json_extract(value,'$.r') AND k.col_id = json_extract(value,'$.c') AND k.at > ?7))`,
    JSON.stringify(total(moves)), reason, ref, today(), c.user.id, note, since);
}
/** Puts back everything a bill or return moved, and keeps both on record. Doing it twice changes nothing. */
export const undoMoves = (c: Ctx, ref: string, note: string) => stmt(c.env, `INSERT INTO stock_moves (product_id, row_id, col_id, pcs, reason, ref_id, date, created_by, note)
  SELECT product_id, row_id, col_id, -sum(pcs), min(reason), ref_id, ?2, ?3, ?4 FROM stock_moves WHERE ref_id = ?1 GROUP BY product_id, row_id, col_id HAVING sum(pcs) <> 0`, ref, today(), c.user.id, note);

/** The real sizes inside one price group of a sheet. */
export const groupBoxes = (l: Layout, rg: string | null, cg: string | null) =>
  l.rows.filter((r) => r.group === rg && !r.blank && !r.id.startsWith('blank')).flatMap((r) => l.cols.filter((x) => x.group === cg).map((x) => ({ r: r.id, c: x.id })));

/** Checks the sizes sent for a price group. With only one size in the group there is nothing to choose. null = not known. */
export function checkBoxes(l: Layout | undefined, x: { row_group: string | null; col_group: string | null; pcs: number; description: string }, sent: unknown, before: Box[] = []): Box[] | null {
  if (!l) return null;
  const may = groupBoxes(l, x.row_group, x.col_group), list = sent ? arr(sent, 'Sizes', 5000) : [];
  if (!list.length) return may.length === 1 ? [{ ...may[0], pcs: x.pcs }] : null;
  const seen = new Set<string>();
  const out = list.map((b): Box => {
    if (!b || ![...may, ...before].some((m) => m.r === b.r && m.c === b.c) || seen.has(`${b.r}|${b.c}`)) throw new HttpError(400, `A size does not belong to ${x.description}`);
    seen.add(`${b.r}|${b.c}`);
    return { r: b.r, c: b.c, pcs: int(b.pcs, 'Quantity', 1, 1e7) };
  });
  if (out.reduce((a, b) => a + b.pcs, 0) !== x.pcs) throw new HttpError(400, `The sizes of ${x.description} do not add up to its quantity`);
  return out;
}
export const layouts = async (env: AppEnv) => new Map<string, { name: string; layout: Layout; track: number }>((await all(env, 'SELECT id, name, layout, track_stock FROM products')).map((p) => [p.id, { name: p.name, layout: JSON.parse(p.layout), track: p.track_stock }]));

/** Every box that was ever counted or moved. counted_at is empty for a box nobody has counted: its figure is only what came and went. */
export async function stock(c: Ctx) {
  return all(c.env, 'SELECT product_id, row_id r, col_id c, pcs, counted_at FROM stock_levels');
}

const boxName = (l: Layout, b: { r: string; c: string }) => [l.rows.find((x) => x.id === b.r)?.label ?? b.r, l.cols.find((x) => x.id === b.c)?.label ?? b.c].filter(Boolean).join(' ');

/** Saves what is really on the shelf. The difference goes on record with who counted and why. */
export async function countStock(c: Ctx) {
  const pid = id(c.params[0]), batch = c.body.id ? id(c.body.id) : crypto.randomUUID(), reason = str(c.body.reason, 'Reason', 200);
  const p = await one(c.env, 'SELECT p.name, p.layout, p.unit_key, (SELECT value FROM settings WHERE key = ?) units FROM products p WHERE id = ?', 'units', pid);
  if (!p) throw new HttpError(404, 'Product not found');
  if (await one(c.env, 'SELECT 1 FROM stock_counts WHERE id = ?', batch)) return { ok: true }; // the same count sent twice
  const l: Layout = JSON.parse(p.layout), units = JSON.parse(p.units), unit = units.find((u: any) => u.key === p.unit_key) ?? units[0];
  const now = new Map((await all(c.env, 'SELECT row_id r, col_id c, pcs, counted_at IS NOT NULL counts FROM stock_levels WHERE product_id = ?', pid)).map((x) => [`${x.r}|${x.c}`, x]));
  const seen = new Set<string>();
  const cells = arr(c.body.cells, 'Boxes', 5000).map((x) => {
    const r = id(x.r), k = id(x.c), had = now.get(`${r}|${k}`);
    if (((!l.rows.some((y) => y.id === r && !y.blank) || !l.cols.some((y) => y.id === k)) && !had) || seen.has(`${r}|${k}`)) throw new HttpError(400, 'A box does not belong to this sheet');
    seen.add(`${r}|${k}`);
    return { r, c: k, n: int(x.pcs, 'Quantity', 0, 1e7), was: x.was === undefined || x.was === null ? null : int(x.was, 'Quantity', -1e9, 1e9), away: x.out === undefined ? 0 : int(x.out, 'With labeling people', 0, 1e9), have: (had?.pcs ?? 0) as number, first: !had?.counts };
  });
  if (!cells.length) throw new HttpError(400, 'Count at least one box');
  // Goods out for labeling are ours but not on the shelf. The page adds them to what was counted, and says how many it added.
  const out = await outForLabeling(c.env, pid), other = cells.filter((x) => x.away !== (out.find((o) => o.r === x.r && o.c === x.c)?.pcs ?? 0));
  if (other.length) throw new HttpError(409, `Goods went out for labeling or came back while you were counting: ${other.slice(0, 5).map((x) => boxName(l, x)).join(', ')}. Open the page again and count those.`);
  const moved = cells.filter((x) => x.was !== null && x.was !== x.have);
  if (moved.length) throw new HttpError(409, `Stock moved while you were counting: ${moved.slice(0, 5).map((x) => boxName(l, x)).join(', ')}${moved.length > 5 ? ` and ${moved.length - 5} more` : ''}. Count those again.`);
  const wrong = cells.filter((x) => x.n !== x.have && !x.first);
  if (wrong.length && !reason) throw new HttpError(400, 'Say why the count is different');
  const changed = cells.filter((x) => x.n !== x.have), json = JSON.stringify(cells), j = (k: string) => `json_extract(value,'$.${k}')`;
  const HAVE = `coalesce((SELECT pcs FROM stock_levels m WHERE m.product_id = ?1 AND m.row_id = ${j('r')} AND m.col_id = ${j('c')}), 0)`;
  await save(c.env, [
    // If anything moved between looking and saving, nothing is saved.
    stmt(c.env, `INSERT INTO settings (key, value) SELECT '_conflict', NULL WHERE EXISTS (SELECT 1 FROM json_each(?2) WHERE ${HAVE} <> ${j('have')})`, pid, json),
    stmt(c.env, `INSERT INTO stock_counts (id, product_id, row_id, col_id, was, counted, reason, user_name, user_id) SELECT ?3, ?1, ${j('r')}, ${j('c')}, ${j('have')}, ${j('n')}, CASE WHEN ${j('first')} THEN 'First count' ELSE ?4 END, ?5, ?6 FROM json_each(?2)`,
      pid, json, batch, reason, c.user.name, c.user.id),
    stmt(c.env, `INSERT INTO stock_moves (product_id, row_id, col_id, pcs, reason, ref_id, date, created_by, note)
      SELECT ?1, ${j('r')}, ${j('c')}, ${j('n')} - ${j('have')}, 'count', ?3, ?4, ?5, CASE WHEN ${j('first')} THEN 'First count' ELSE ?6 END FROM json_each(?2) WHERE ${j('n')} <> ${j('have')}`, pid, json, batch, today(), c.user.id, reason),
    stmt(c.env, 'UPDATE products SET track_stock = 1 WHERE id = ?', pid),
    audit(c, 'Counted stock', [p.name, `${cells.length} ${cells.length === 1 ? 'box' : 'boxes'}, ${changed.length ? `${changed.length} changed` : 'all correct'}`, wrong.length ? reason : '',
      changed.map((x) => `${boxName(l, x)} ${formatQty(x.have, unit.pcs)} to ${formatQty(x.n, unit.pcs)} ${unit.label}`).join('; ')].filter(Boolean).join('. ').slice(0, 1000), pid),
  ]);
  return { ok: true };
}

/** What happened to one item, or one size of it, newest first. */
export async function stockHistory(c: Ctx) {
  const pid = id(c.params[0]), r = c.url.searchParams.get('r'), k = c.url.searchParams.get('c');
  const rows = await all(c.env, `SELECT x.*, coalesce(u.name, x.by_name) user_name, coalesce(o.number, i.number, y.number) number, coalesce(cu.name, s.name) party, o.id order_id, i.id invoice_id, y.id payment_id, y.direction FROM (
      SELECT m.rowid n, m.row_id r, m.col_id c, m.pcs, m.reason, m.ref_id, m.note, m.created_by, m.created_at at, k.was, k.counted, k.user_name by_name FROM stock_moves m
        LEFT JOIN stock_counts k ON m.reason = 'count' AND k.id = m.ref_id AND k.row_id = m.row_id AND k.col_id = m.col_id WHERE m.product_id = ?1
      UNION ALL SELECT 0, row_id, col_id, 0, 'count', id, reason, user_id, at, was, counted, user_name FROM stock_counts WHERE product_id = ?1 AND was = counted) x
    LEFT JOIN users u ON u.id = x.created_by LEFT JOIN orders o ON o.id = x.ref_id LEFT JOIN invoices i ON i.id = x.ref_id LEFT JOIN payments y ON y.id = x.ref_id
    LEFT JOIN customers cu ON cu.id = coalesce(i.customer_id, y.customer_id) LEFT JOIN suppliers s ON s.id = coalesce(o.supplier_id, y.supplier_id)
    WHERE (?2 IS NULL OR (x.r = ?2 AND x.c = ?3)) ORDER BY x.at DESC, x.n DESC LIMIT 500`, pid, r && id(r), k && id(k));
  // Names of shops and suppliers only for people who may see them elsewhere too.
  return rows.map(({ n, by_name, created_by, ref_id, direction, order_id, invoice_id, payment_id, party, ...x }) => {
    const see = order_id ? can(c, 'buying.view') : invoice_id ? can(c, 'bills.view') : payment_id ? can(c, direction === 'in' ? 'payments.view' : 'suppliers.money') : false;
    return { ...x, party: see ? party : null, link: !see ? null : order_id ? `/buying/${order_id}` : invoice_id ? `/bills/${invoice_id}` : null };
  });
}

/**
 * Goods that left or came back without anyone saying which sizes, so the count could not follow them.
 * A size counted again after that is right again and drops off the list by itself.
 */
export async function unplaced(env: AppEnv, invoice: string | null = null) {
  // Only what was moved after a count can put a count wrong.
  if (!(await one(env, 'SELECT 1 FROM stock_counts LIMIT 1'))) return { bills: [], returns: [] };
  const [lines, returns] = await Promise.all([
    all(env, `SELECT l.invoice_id id, i.number, i.date, i.created_at at, l.description, l.product_id, l.row_group, l.col_group, l.pcs, l.unit_label, l.unit_pcs FROM invoice_lines l CROSS JOIN invoices i ON i.id = l.invoice_id JOIN products p ON p.id = l.product_id
      WHERE i.void = 0 AND l.sheet_id IS NULL AND l.boxes IS NULL AND p.track_stock = 1 ${invoice ? 'AND l.invoice_id = ?' : ''} ORDER BY i.created_at DESC`, ...(invoice ? [invoice] : [])),
    invoice ? [] : all(env, `SELECT y.id, y.number, y.date, y.direction, y.amount_cents, coalesce(c.name, s.name) party FROM payments y LEFT JOIN customers c ON c.id = y.customer_id LEFT JOIN suppliers s ON s.id = y.supplier_id
      WHERE y.void = 0 AND y.method = 'return' AND y.goods IS NULL AND y.created_at > (SELECT min(at) FROM stock_counts) ORDER BY y.created_at DESC LIMIT 200`),
  ]);
  if (!lines.length) return { bills: [], returns };
  const [counts, prods] = await Promise.all([all(env, 'SELECT product_id p, row_id r, col_id c, counted_at at FROM stock_levels WHERE counted_at IS NOT NULL'), layouts(env)]);
  const last = new Map(counts.map((x) => [at(x), x.at as string]));
  const bills = lines.filter((l) => groupBoxes(prods.get(l.product_id)!.layout, l.row_group, l.col_group).some((b) => { const k = last.get(at({ p: l.product_id, ...b })); return k && k < l.at; }));
  return { bills: bills.map(({ at: _, ...l }) => l), returns };
}
/** Goods a delivery person brought that the office has not taken in: supplier goods until the buying order is received, returns until the return is recorded.
 *  A pickup or return with nothing to tie it to is taken as done once a later buying order or return of the same party is in, and is let go after 30 days. */
export async function broughtIn(env: AppEnv) {
  const old = "strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days')";
  const [pickups, returns] = await Promise.all([
    all(env, `SELECT d.id, d.number, d.place, d.parcels, d.done_at at, d.order_id, o.number order_number FROM deliveries d LEFT JOIN orders o ON o.id = d.order_id WHERE d.kind = 'collect' AND d.status = 'done'
      AND CASE WHEN d.order_id IS NOT NULL THEN o.status IN ('open','sent') ELSE d.done_at >= ${old} AND NOT EXISTS (SELECT 1 FROM orders x WHERE x.supplier_id = d.supplier_id AND x.status = 'received' AND x.created_at >= d.created_at) END ORDER BY d.done_at`),
    all(env, `SELECT i.id, d.number, d.place, i.notes, i.at, d.customer_id FROM delivery_items i JOIN deliveries d ON d.id = i.delivery_id WHERE i.kind = 'return' AND d.customer_id IS NOT NULL AND i.at >= ${old}
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.customer_id = d.customer_id AND p.method = 'return' AND p.void = 0 AND p.created_at >= i.at) ORDER BY i.at`),
  ]);
  return { pickups, returns };
}

export async function openStock(c: Ctx) {
  const [u, brought, out, packed] = await Promise.all([
    unplaced(c.env), broughtIn(c.env), outForLabeling(c.env),
    // Billed but not delivered: already out of the count, though the goods may still be standing in the store.
    all(c.env, `SELECT os.product_id, oc.row_id r, oc.col_id c, sum(coalesce(oc.supplied_pcs, oc.ordered_pcs)) pcs FROM orders o CROSS JOIN order_sheets os ON os.order_id = o.id CROSS JOIN invoice_sheets x ON x.sheet_id = os.id
      CROSS JOIN order_cells oc ON oc.sheet_id = os.id WHERE o.kind = 'customer' AND o.status IN ('billed','checked') AND oc.row_id NOT LIKE 'blank%' GROUP BY 1,2,3 HAVING pcs > 0`),
  ]);
  return { bills: can(c, 'bills.view') ? u.bills : [], returns: u.returns.filter((x) => can(c, x.direction === 'in' ? 'payments.view' : 'suppliers.money')), pickups: can(c, 'buying.view') ? brought.pickups : [], brought: can(c, 'payments.view') ? brought.returns : [], packed, out };
}

/** For each counted item: how many sizes are at or under its low level, empty, or below zero. */
export const lowStock = (env: AppEnv) => all(env, `SELECT p.id, p.name, sum(CASE WHEN pcs BETWEEN 0 AND p.low_pcs AND (p.low_pcs > 0 OR pcs = 0) THEN 1 ELSE 0 END) low, sum(CASE WHEN pcs = 0 THEN 1 ELSE 0 END) empty, sum(CASE WHEN pcs < 0 THEN 1 ELSE 0 END) wrong, p.low_pcs FROM (
    SELECT product_id, row_id, col_id, pcs FROM stock_levels WHERE counted_at IS NOT NULL) x
  JOIN products p ON p.id = x.product_id WHERE p.active = 1 AND EXISTS (SELECT 1 FROM json_each(p.layout, '$.rows') WHERE json_extract(value,'$.id') = x.row_id) AND EXISTS (SELECT 1 FROM json_each(p.layout, '$.cols') WHERE json_extract(value,'$.id') = x.col_id) GROUP BY p.id`);

interface Returned { product_id: string; row_group: string; col_group: string; description: string; pcs: number; value: number; cost: number | null; boxes: Box[]; damaged: number }
/** What to save for goods that came back from a customer (in) or went back to a supplier (out). */
export async function returnedGoods(c: Ctx, pid: string, dir: 'in' | 'out', invoice: string | null, amount: number, sent: unknown, since: string | null = null) {
  const prods = await layouts(c.env);
  const items = arr(sent, 'Items', 500).map((x): Returned => {
    const p = prods.get(id(x.product_id, 'Product')), row_group = id(x.row_group), col_group = id(x.col_group);
    if (!p) throw new HttpError(400, 'Product not found');
    const description = `${p.name} ${groupLabel(p.layout, row_group, col_group)}`.trim(), pcs = arr(x.boxes, 'Sizes', 5000).reduce((a, b) => a + int(b?.pcs, 'Quantity', 1, 1e7), 0);
    return { product_id: x.product_id, row_group, col_group, description, pcs, value: int(x.value_cents, 'Value'), cost: null, boxes: checkBoxes(p.layout, { row_group, col_group, pcs, description }, x.boxes)!, damaged: x.damaged ? 1 : 0 };
  });
  if (!items.length || items.some((x) => !x.pcs)) throw new HttpError(400, 'Say what came back');
  if (items.reduce((a, x) => a + x.value, 0) !== amount) throw new HttpError(400, 'The values of the items do not add up to the amount');
  if (invoice) {
    const [lines, earlier] = await Promise.all([
      all(c.env, 'SELECT product_id, row_group, col_group, pcs, cost_cents FROM invoice_lines WHERE invoice_id = ?', invoice),
      all(c.env, 'SELECT r.product_id, r.row_group, r.col_group, r.pcs FROM return_items r JOIN payments y ON y.id = r.payment_id WHERE y.invoice_id = ? AND y.void = 0', invoice),
    ]);
    const same = (a: any) => (b: any) => a.product_id === b.product_id && a.row_group === b.row_group && a.col_group === b.col_group, sum = (l: any[]) => l.reduce((a, x) => a + x.pcs, 0);
    for (const x of items) {
      const on = lines.filter(same(x)), left = sum(on) - sum(earlier.filter(same(x)));
      if (sum(items.filter(same(x))) > left) throw new HttpError(400, on.length ? `Only ${left} pieces of ${x.description} on this bill can still come back` : `${x.description} is not on this bill`);
      // The cost of that day. When the bill has the item at two different costs, nobody can say which one came back.
      if (new Set(on.map((l) => l.cost_cents)).size === 1) x.cost = on[0].cost_cents;
    }
  }
  const f = (k: string) => `json_extract(value,'$.${k}')`;
  return [
    stmt(c.env, `INSERT INTO return_items (id, payment_id, sort, product_id, row_group, col_group, description, pcs, value_cents, cost_cents, boxes, damaged)
      SELECT lower(hex(randomblob(12))), ?1, key, ${['product_id', 'row_group', 'col_group', 'description', 'pcs', 'value', 'cost', 'boxes', 'damaged'].map(f).join(', ')} FROM json_each(?2)`, pid, JSON.stringify(items)),
    // Damaged goods from a customer never go back on the shelf. Goods sent back to a supplier leave it.
    addMoves(c, items.filter((x) => dir === 'out' || !x.damaged).flatMap((x) => x.boxes.map((b) => ({ p: x.product_id, ...b, pcs: dir === 'in' ? b.pcs : -b.pcs }))), 'return', pid, '', since),
  ];
}
async function ofReturn(c: Ctx) {
  const y = await one(c.env, 'SELECT * FROM payments WHERE id = ?', id(c.params[0]));
  if (!y || y.method !== 'return') throw new HttpError(404, 'Return not found');
  return y;
}
export async function getGoods(c: Ctx) {
  const y = await ofReturn(c);
  need(c, y.direction === 'in' ? 'payments.view' : 'suppliers.money');
  const rows = await all(c.env, 'SELECT product_id, row_group, col_group, description, pcs, value_cents, boxes, damaged FROM return_items WHERE payment_id = ? ORDER BY sort', y.id);
  return { goods: y.goods, items: rows.map((r) => ({ ...r, boxes: JSON.parse(r.boxes) })) };
}
/** Says afterwards what came back with a return that was saved without it. This can be done once. */
export async function saveGoods(c: Ctx) {
  const y = await ofReturn(c);
  need(c, y.direction === 'in' ? 'payments.edit' : 'suppliers.money');
  if (y.void || y.goods) throw new HttpError(409, y.void ? 'This return was removed' : 'What came back is already recorded');
  const none = c.body.none === true, list = none ? [] : await returnedGoods(c, y.id, y.direction, y.invoice_id, y.amount_cents, c.body.items, y.created_at);
  await save(c.env, [stmt(c.env, 'UPDATE payments SET goods = ? WHERE id = ? AND goods IS NULL AND void = 0', none ? 'none' : 'items', y.id), mustHaveChanged(c.env), ...list, audit(c, 'Added what came back', none ? 'No goods to record' : '', y.id)]);
  return { ok: true };
}
