// Goods given out for labeling and packing, what came back, transport, and the monthly pay.
// The goods stay the company's all the time, so only a loss changes the stock. A labeling person reaches nothing but their own sheet.
import { type AppEnv, type Ctx, HttpError, all, arr, audit, bump, can, date, id, int, mustHaveChanged, nextNumber, one, oneOf, optId, save, stmt, str } from './lib';
import { person } from './auth';
import { notify } from './push';
import { addMoves, layouts, undoMoves } from './stock';
import { type LabelBatch, type LabelFare, type LabelOverview, type LabelPayment, type LabelReceipt, type LabelSheet, type LabelWorker, type Material, doz, dueOf, monthEnd, monthName } from '../shared/labeling';
import { formatMoney, niceDate, today } from '../shared/calc';
import type { Alert, Box, Layout } from '../shared/types';

const setting = async (env: AppEnv): Promise<{ rate_cents: number; materials: string[] }> => JSON.parse((await one<{ value: string }>(env, `SELECT value FROM settings WHERE key = 'labeling'`))?.value ?? '{"rate_cents":6000,"materials":[]}');
const keep = (env: AppEnv, v: { rate_cents: number; materials: string[] }) => stmt(env, `INSERT INTO settings (key, value) VALUES ('labeling', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(v));
const OUT = `label_lines l INDEXED BY label_lines_out JOIN label_batches b ON b.id = l.batch_id AND b.void = 0`, IS_OUT = 'l.pcs > l.back_pcs + l.lost_pcs';
const LEFT = 'l.pcs - l.back_pcs - l.lost_pcs', READY = `max(0, min(l.done_pcs - l.back_pcs, ${LEFT}))`;
const LINE = 'l.id, l.batch_id, l.product_id, l.row_id r, l.col_id c, l.description, l.pcs, max(l.done_pcs, l.back_pcs) done_pcs, l.done_at, l.back_pcs, l.lost_pcs';

/** Pieces of each size that are with labeling people now. They are in the stock figure but not on the shelf. */
export const outForLabeling = (env: AppEnv, product: string | null = null) => all<{ product_id: string } & Box>(env, `SELECT l.product_id, l.row_id r, l.col_id c, sum(${LEFT}) pcs FROM ${OUT} WHERE ${IS_OUT} AND (?1 IS NULL OR l.product_id = ?1) GROUP BY 1,2,3`, product);

/** Everybody who does this work. Owners may do everything, but nobody gives them goods to label. */
async function workers(env: AppEnv) {
  return (await all(env, `SELECT * FROM users WHERE role = 'staff'`)).map((u) => ({ ...person(u), active: u.active as number })).filter((u) => u.perms.includes('labeling.do'));
}
export async function overview(c: Ctx): Promise<LabelOverview> {
  const [s, people, out, came, fares] = await Promise.all([
    setting(c.env), workers(c.env),
    all(c.env, `SELECT b.worker_id id, sum(${LEFT}) pcs, sum(${READY}) ready, max(b.date) last FROM ${OUT} WHERE ${IS_OUT} GROUP BY 1`),
    all(c.env, `SELECT worker_id id, date, pcs, payment_id FROM label_receipts WHERE payment_id IS NULL AND void = 0`),
    all(c.env, `SELECT worker_id id, date, amount_cents, paid_by, payment_id FROM label_fares WHERE payment_id IS NULL AND void = 0 AND paid_by = 'worker'`),
  ]);
  const money = can(c, 'labeling.pay'), mine = <T extends { id: string }>(l: T[], uid: string) => l.filter((x) => x.id === uid);
  // Somebody whose work changed still shows here until everything is back and paid.
  const known = new Set(people.map((u) => u.id)), more = [...new Set([...out, ...came, ...fares].map((x) => x.id as string))].filter((x) => !known.has(x));
  const others = more.length ? await all(c.env, 'SELECT id, name, phone, active FROM users WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(more)) : [];
  const list = [...people, ...others].map((u): LabelWorker => {
    const o = out.find((x) => x.id === u.id), due = dueOf(mine(came, u.id) as any, mine(fares, u.id) as any, s.rate_cents);
    return { id: u.id, name: u.name, phone: u.phone, active: known.has(u.id) ? u.active! : 0, out: o?.pcs ?? 0, ready: o?.ready ?? 0, last: o?.last ?? null, due: money ? due : null };
  }).filter((u) => u.active || u.out || u.due?.total_cents || came.some((x) => x.id === u.id));
  return { rate_cents: money ? s.rate_cents : null, materials: s.materials, workers: list.sort((a, b) => b.active - a.active || a.name.localeCompare(b.name)) };
}

const PAID = 'id, month, date, pcs, rate_cents, work_cents, fares_cents, amount_cents, notes, signed_at, signed_name';
async function sheet(c: Ctx, wid: string, money: boolean): Promise<LabelSheet> {
  const q = c.url.searchParams.get('month') ?? today().slice(0, 7), month = date(q + '-01', 'Month').slice(0, 7), a = month + '-01', z = monthEnd(month);
  const [w, s, batches, lines, receipts, got, fares, payments] = await Promise.all([
    one(c.env, 'SELECT id, name, phone, active FROM users WHERE id = ?', wid), setting(c.env),
    // This month's, and older ones that are not finished.
    all(c.env, `SELECT id, number, date, notes, materials, version FROM label_batches WHERE worker_id = ?1 AND void = 0 AND (date BETWEEN ?2 AND ?3 OR id IN (SELECT l.batch_id FROM ${OUT} WHERE ${IS_OUT} AND b.worker_id = ?1)) ORDER BY date DESC, number DESC`, wid, a, z),
    all(c.env, `SELECT ${LINE} FROM label_batches b JOIN label_lines l ON l.batch_id = b.id WHERE b.worker_id = ?1 AND b.void = 0 AND (b.date BETWEEN ?2 AND ?3 OR b.id IN (SELECT l.batch_id FROM ${OUT} WHERE ${IS_OUT} AND b.worker_id = ?1)) ORDER BY l.sort`, wid, a, z),
    all(c.env, 'SELECT id, date, pcs, notes, by_name, payment_id FROM label_receipts WHERE worker_id = ?1 AND void = 0 AND (date BETWEEN ?2 AND ?3 OR payment_id IS NULL) ORDER BY date DESC, created_at DESC', wid, a, z),
    all(c.env, `SELECT x.receipt_id, x.line_id, l.description, b.number, x.pcs, x.lost_pcs FROM label_receipts r JOIN label_receipt_lines x ON x.receipt_id = r.id JOIN label_lines l ON l.id = x.line_id JOIN label_batches b ON b.id = l.batch_id
      WHERE r.worker_id = ?1 AND r.void = 0 AND (r.date BETWEEN ?2 AND ?3 OR r.payment_id IS NULL) ORDER BY b.number, l.sort`, wid, a, z),
    all(c.env, `SELECT f.id, f.date, f.amount_cents, f.paid_by, f.notes, f.payment_id, b.number FROM label_fares f LEFT JOIN label_batches b ON b.id = f.batch_id
      WHERE f.worker_id = ?1 AND f.void = 0 AND (f.date BETWEEN ?2 AND ?3 OR (f.payment_id IS NULL AND f.paid_by = 'worker')) ORDER BY f.date DESC, f.created_at DESC`, wid, a, z),
    money ? all<LabelPayment>(c.env, `SELECT ${PAID} FROM label_payments WHERE worker_id = ? AND void = 0 ORDER BY month DESC, created_at DESC LIMIT 24`, wid) : [],
  ]);
  if (!w) throw new HttpError(404, 'This person was not found');
  return {
    worker: w, month, rate_cents: money ? s.rate_cents : null, payments, fares: fares as LabelFare[], due: money ? dueOf(receipts as LabelReceipt[], fares as LabelFare[], s.rate_cents) : null,
    batches: batches.map((b): LabelBatch => ({ ...b, materials: JSON.parse(b.materials), lines: lines.filter((l) => l.batch_id === b.id) })),
    receipts: receipts.map((r): LabelReceipt => ({ ...r, lines: got.filter((x) => x.receipt_id === r.id).map(({ receipt_id, ...x }) => x) })),
  };
}
/** A labeling person's own sheet: always theirs, whatever the address says. */
export const mine = (c: Ctx) => sheet(c, c.user.id, true);
export const workerSheet = (c: Ctx) => sheet(c, id(c.params[0]), can(c, 'labeling.pay'));

export async function saveSettings(c: Ctx) {
  const rate_cents = int(c.body.rate_cents, 'Pay for a dozen', 1, 1e8), names = arr(c.body.materials, 'Materials', 60).map((x) => str(x, 'Material', 40, true)), old = await setting(c.env);
  const materials = names.filter((x, i) => names.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);
  await save(c.env, [keep(c.env, { rate_cents, materials }), audit(c, 'Changed labeling settings', old.rate_cents === rate_cents ? 'Materials' : `Pay for a dozen ${formatMoney(old.rate_cents)} to ${formatMoney(rate_cents)}`)]);
  return { ok: true };
}

const worker = async (c: Ctx, v: unknown) => {
  const w = (await workers(c.env)).find((u) => u.id === id(v, 'Person'));
  if (!w?.active) throw new HttpError(400, 'Choose a person who does labeling');
  return w;
};
const somebody = async (c: Ctx, v: unknown) => {
  const w = await one<{ id: string; name: string }>(c.env, 'SELECT id, name FROM users WHERE id = ?', id(v, 'Person'));
  if (!w) throw new HttpError(400, 'This person was not found');
  return w;
};
const expense = (c: Ctx, eid: string, day: string, what: string, cents: number, notes: string) => stmt(c.env, 'INSERT INTO expenses (id, date, category, amount_cents, notes, created_by) VALUES (?,?,?,?,?,?)', eid, day, what, cents, notes.slice(0, 500), c.user.id);

/** Transport of one trip. What the company paid is an expense at once; what the person paid becomes one when it is given back. */
function fare(c: Ctx, w: { id: string; name: string }, x: any, day: string, batch: string | null) {
  const fid = id(x.id), cents = int(x.amount_cents, 'Transport', 1), by = oneOf(x.paid_by, ['company', 'worker'] as const, 'Who paid'), notes = str(x.notes, 'Note', 200);
  return [
    stmt(c.env, 'INSERT INTO label_fares (id, worker_id, batch_id, date, amount_cents, paid_by, notes, created_by) VALUES (?,?,?,?,?,?,?,?)', fid, w.id, batch, day, cents, by, notes, c.user.id),
    ...(by === 'company' ? [expense(c, fid, day, 'Labeling transport', cents, [w.name, notes].filter(Boolean).join(', '))] : []),
    audit(c, 'Added labeling transport', `${w.name}, ${formatMoney(cents)}, paid by ${by === 'company' ? 'the company' : 'them'}`, w.id),
  ];
}
export async function saveFare(c: Ctx) {
  const w = await somebody(c, c.body.worker_id), batch = optId(c.body.batch_id, 'Batch');
  if (batch && !(await one(c.env, 'SELECT 1 FROM label_batches WHERE id = ? AND worker_id = ? AND void = 0', batch, w.id))) throw new HttpError(400, 'That batch was given to someone else');
  await save(c.env, fare(c, w, { ...c.body, id: c.params[0] }, date(c.body.date, 'Date'), batch));
  return { ok: true };
}
export async function removeFare(c: Ctx) {
  const fid = id(c.params[0]), f = await one(c.env, 'SELECT f.*, u.name FROM label_fares f JOIN users u ON u.id = f.worker_id WHERE f.id = ?', fid);
  if (!f) throw new HttpError(404, 'Transport not found');
  if (f.payment_id) throw new HttpError(409, 'This was already given back with a payment');
  await save(c.env, [stmt(c.env, 'UPDATE label_fares SET void = 1 WHERE id = ? AND void = 0 AND payment_id IS NULL', fid), mustHaveChanged(c.env), stmt(c.env, 'UPDATE expenses SET void = 1 WHERE id = ?', fid), audit(c, 'Removed labeling transport', `${f.name}, ${formatMoney(f.amount_cents)}`, f.worker_id)]);
  return { ok: true };
}

const name = (l: Layout, r: string, k: string) => {
  const row = l.rows.find((x) => x.id === r && !x.blank), col = l.cols.find((x) => x.id === k);
  if (!row || !col) throw new HttpError(400, 'A size is not on the sheet of this item');
  const long = (label: string, group: string, gs: { id: string; label: string }[], all: { group: string }[]) => (all.filter((x) => x.group === group).length === 1 && gs.find((g) => g.id === group)?.label) || label;
  return [long(row.label, row.group, l.rowGroups, l.rows), long(col.label, col.group, l.colGroups, l.cols)].filter(Boolean).join(' ');
};
/** Goods and materials given out, or a correction of that. What has already come back can never be taken off again here. */
export async function saveBatch(c: Ctx) {
  const b = c.body, bid = id(c.params[0]), day = date(b.date, 'Date'), notes = str(b.notes, 'Note', 500), old = await one(c.env, 'SELECT * FROM label_batches WHERE id = ?', bid);
  if (old?.void) throw new HttpError(409, 'This batch was cancelled');
  if (old && b.version === undefined) return { id: bid, number: old.number }; // sent twice
  const had = old ? await all(c.env, 'SELECT * FROM label_lines WHERE batch_id = ?', bid) : [], w = old && old.worker_id === b.worker_id ? await somebody(c, b.worker_id) : await worker(c, b.worker_id), prods = await layouts(c.env);
  if (old && old.worker_id !== w.id && had.some((l) => l.back_pcs + l.lost_pcs + l.done_pcs > 0)) throw new HttpError(409, 'Work on this batch has started, so it cannot go to another person');
  const at = (x: any) => `${x.product_id}|${x.row_id ?? x.r}|${x.col_id ?? x.c}`, seen = new Set<string>();
  const lines = arr(b.lines, 'Items', 500).map((x, sort) => {
    const p = prods.get(id(x.product_id, 'Item')), k = at(x), o = had.find((h) => at(h) === k), pcs = int(x.pcs, 'Quantity', 1, 1e7);
    if (!p || seen.has(k)) throw new HttpError(400, p ? 'The same size is there twice' : 'Item not found');
    seen.add(k);
    if (o && pcs < o.back_pcs + o.lost_pcs) throw new HttpError(409, `${doz(o.back_pcs + o.lost_pcs)} of ${o.description} have already come back`);
    return { id: o?.id ?? crypto.randomUUID(), sort, p: x.product_id, r: x.r, c: x.c, pcs, text: o?.description ?? `${p.name} ${name(p.layout, x.r, x.c)}`.trim(), old: !!o };
  });
  const gone = had.filter((h) => !seen.has(at(h)));
  if (gone.some((h) => h.back_pcs + h.lost_pcs > 0)) throw new HttpError(409, `Some of ${gone.find((h) => h.back_pcs + h.lost_pcs > 0)!.description} has already come back, so it stays on the batch`);
  const materials = arr(b.materials, 'Materials', 60).map((x): Material => ({ name: str(x.name, 'Material', 40, true), qty: int(x.qty, 'Amount of material', 1, 1e7) }));
  if (!lines.length && !materials.length) throw new HttpError(400, 'Add the goods or materials you are giving');
  const s = await setting(c.env), fresh = materials.map((m) => m.name).filter((n) => !s.materials.some((x) => x.toLowerCase() === n.toLowerCase()));
  const j = (k: string) => `json_extract(value,'$.${k}')`, said = [w.name, lines.length ? doz(lines.reduce((a, l) => a + l.pcs, 0)) : '', materials.map((m) => `${m.name} ${m.qty}`).join(', ')].filter(Boolean).join('. ').slice(0, 1000);
  await save(c.env, [
    ...(old ? [stmt(c.env, 'UPDATE label_batches SET worker_id = ?, date = ?, notes = ?, materials = ?, version = version + 1 WHERE id = ? AND version = ? AND void = 0', w.id, day, notes, JSON.stringify(materials), bid, int(b.version, 'Version')), mustHaveChanged(c.env)]
      : [stmt(c.env, `INSERT INTO label_batches (id, number, worker_id, date, notes, materials, created_by) VALUES (?, ${nextNumber}, ?,?,?,?,?)`, bid, 'labeling', w.id, day, notes, JSON.stringify(materials), c.user.id), bump(c.env, 'labeling')]),
    ...(gone.length ? [stmt(c.env, 'DELETE FROM label_lines WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(gone.map((h) => h.id)))] : []),
    stmt(c.env, `UPDATE label_lines SET pcs = n.pcs, sort = n.sort, done_pcs = min(done_pcs, n.pcs) FROM (SELECT ${j('id')} id, ${j('pcs')} pcs, ${j('sort')} sort FROM json_each(?)) n WHERE label_lines.id = n.id`, JSON.stringify(lines.filter((l) => l.old))),
    stmt(c.env, `INSERT INTO label_lines (id, batch_id, sort, product_id, row_id, col_id, description, pcs) SELECT ${j('id')}, ?1, ${['sort', 'p', 'r', 'c', 'text', 'pcs'].map(j).join(', ')} FROM json_each(?2)`, bid, JSON.stringify(lines.filter((l) => !l.old))),
    // A name typed for the first time is offered from now on.
    ...(fresh.length ? [keep(c.env, { ...s, materials: [...s.materials, ...new Set(fresh)].slice(0, 60) })] : []),
    ...(!old && b.fare ? fare(c, w, b.fare, day, bid) : []),
    audit(c, old ? 'Changed labeling batch' : 'Gave goods for labeling', said, bid),
  ]);
  if (!old) await notify(c.env, w.id);
  return one(c.env, 'SELECT id, number FROM label_batches WHERE id = ?', bid);
}
export async function cancelBatch(c: Ctx) {
  const bid = id(c.params[0]), b = await one(c.env, 'SELECT b.number, u.name, (SELECT coalesce(sum(back_pcs + lost_pcs), 0) FROM label_lines WHERE batch_id = b.id) back FROM label_batches b JOIN users u ON u.id = b.worker_id WHERE b.id = ?', bid);
  if (!b) throw new HttpError(404, 'Batch not found');
  if (b.back) throw new HttpError(409, 'Some of this batch has come back, so it cannot be cancelled. Change the quantities instead.');
  await save(c.env, [
    stmt(c.env, 'UPDATE label_batches SET void = 1, version = version + 1 WHERE id = ?1 AND void = 0 AND NOT EXISTS (SELECT 1 FROM label_lines WHERE batch_id = ?1 AND back_pcs + lost_pcs > 0)', bid), mustHaveChanged(c.env),
    audit(c, 'Cancelled labeling batch', `${b.number}, ${b.name}`, bid),
  ]);
  return { ok: true };
}

/** Goods that came back and were checked, from any of the person's batches. Only this counts for pay. */
export async function receive(c: Ctx) {
  const b = c.body, rid = id(c.params[0]), w = await somebody(c, b.worker_id), day = date(b.date, 'Date'), notes = str(b.notes, 'Note', 300), seen = new Set<string>();
  if (await one(c.env, 'SELECT 1 FROM label_receipts WHERE id = ?', rid)) return { ok: true }; // sent twice
  const open = new Map((await all(c.env, `SELECT ${LINE}, b.number, ${LEFT} still FROM ${OUT} WHERE ${IS_OUT} AND b.worker_id = ?`, w.id)).map((l) => [l.id, l]));
  const lines = arr(b.lines, 'Items', 500).map((x) => {
    const l = open.get(id(x.line_id)), pcs = int(x.pcs ?? 0, 'Quantity', 0, 1e7), lost = int(x.lost ?? 0, 'Lost or damaged', 0, 1e7);
    if (!l || seen.has(l.id)) throw new HttpError(409, 'One of these has already come back. Open the page again.');
    seen.add(l.id);
    if (pcs + lost > l.still) throw new HttpError(409, `Only ${doz(l.still)} of ${l.description} (${l.number}) are still with ${w.name}`);
    return { id: l.id as string, pcs, lost, p: l.product_id as string, r: l.r as string, c: l.c as string, text: l.description as string };
  }).filter((x) => x.pcs + x.lost > 0);
  if (!lines.length) throw new HttpError(400, 'Type what came back');
  const total = lines.reduce((a, x) => a + x.pcs, 0), lost = lines.reduce((a, x) => a + x.lost, 0), json = JSON.stringify(lines), j = (k: string) => `json_extract(value,'$.${k}')`;
  if (lost && !notes) throw new HttpError(400, 'Say what happened to the pieces that will not come back');
  await save(c.env, [
    stmt(c.env, 'INSERT INTO label_receipts (id, worker_id, date, pcs, notes, by_name, created_by) VALUES (?,?,?,?,?,?,?)', rid, w.id, day, total, notes, c.user.name, c.user.id),
    stmt(c.env, `INSERT INTO label_receipt_lines (receipt_id, line_id, pcs, lost_pcs) SELECT ?1, ${j('id')}, ${j('pcs')}, ${j('lost')} FROM json_each(?2)`, rid, json),
    stmt(c.env, `UPDATE label_lines SET back_pcs = back_pcs + n.back, lost_pcs = lost_pcs + n.lost FROM (SELECT ${j('id')} id, ${j('pcs')} back, ${j('lost')} lost FROM json_each(?)) n WHERE label_lines.id = n.id`, json),
    ...(lost ? [addMoves(c, lines.filter((x) => x.lost).map((x) => ({ p: x.p, r: x.r, c: x.c, pcs: -x.lost })), 'count', rid, `Lost at labeling: ${notes}`)] : []),
    ...(b.fare ? fare(c, w, b.fare, day, null) : []),
    audit(c, 'Received labeled goods', `${w.name}, ${doz(total)}${lost ? `, ${doz(lost)} lost or damaged` : ''}: ${lines.map((x) => `${x.text} ${doz(x.pcs)}`).join(', ')}`.slice(0, 1000), w.id),
  ]);
  return { ok: true };
}
export async function removeReceipt(c: Ctx) {
  const rid = id(c.params[0]), r = await one(c.env, 'SELECT r.*, u.name FROM label_receipts r JOIN users u ON u.id = r.worker_id WHERE r.id = ?', rid);
  if (!r) throw new HttpError(404, 'This was not found');
  if (r.payment_id) throw new HttpError(409, 'This is already paid. Remove the payment first.');
  await save(c.env, [
    stmt(c.env, 'UPDATE label_receipts SET void = 1 WHERE id = ? AND void = 0 AND payment_id IS NULL', rid), mustHaveChanged(c.env),
    stmt(c.env, 'UPDATE label_lines SET back_pcs = back_pcs - x.pcs, lost_pcs = label_lines.lost_pcs - x.lost_pcs FROM label_receipt_lines x WHERE x.receipt_id = ? AND x.line_id = label_lines.id', rid),
    undoMoves(c, rid, 'Lost at labeling, put back'), audit(c, 'Removed labeled goods received', `${r.name}, ${niceDate(r.date)}, ${doz(r.pcs)}`, r.worker_id),
  ]);
  return { ok: true };
}

/** The labeling person's own note of how much is finished. It tells the office what to ask for and never changes the pay. */
export async function markDone(c: Ctx) {
  const mine = new Map((await all(c.env, `SELECT l.id, l.pcs, l.done_pcs, l.back_pcs, l.description FROM ${OUT} WHERE ${IS_OUT} AND b.worker_id = ?`, c.user.id)).map((l) => [l.id, l]));
  const lines = arr(c.body.lines, 'Items', 500).map((x) => {
    const l = mine.get(id(x.id)), pcs = int(x.pcs, 'Finished', 0, 1e7);
    if (!l) throw new HttpError(404, 'This item is not with you now');
    if (pcs > l.pcs) throw new HttpError(400, `You were given ${doz(l.pcs)} of ${l.description}`);
    if (pcs < l.back_pcs) throw new HttpError(400, `${doz(l.back_pcs)} of ${l.description} are already back at the office`);
    return { id: l.id, pcs, was: l.done_pcs, text: l.description };
  }).filter((x) => x.pcs !== x.was);
  if (lines.length) await save(c.env, [
    stmt(c.env, `UPDATE label_lines SET done_pcs = max(back_pcs, min(pcs, n.done)), done_at = ? FROM (SELECT json_extract(value,'$.id') id, json_extract(value,'$.pcs') done FROM json_each(?)) n WHERE label_lines.id = n.id`, new Date().toISOString(), JSON.stringify(lines)),
    audit(c, 'Marked labeling finished', lines.map((x) => `${x.text} ${doz(x.pcs)}`).join(', ').slice(0, 1000), c.user.id),
  ]);
  return { ok: true };
}

const drawing = (v: unknown) => {
  if (typeof v !== 'string' || v.length > 200_000 || !/^data:image\/png;base64,iVBOR[A-Za-z0-9+/]+=*$/.test(v)) throw new HttpError(400, 'The signature is not valid. Sign again.');
  return v;
};
/** Pays for everything received up to a day and gives back the transport the person paid. All of it is closed together or not at all. */
export async function pay(c: Ctx) {
  const b = c.body, pid = id(c.params[0]), w = await somebody(c, b.worker_id), upto = date(b.upto, 'Up to'), day = date(b.date, 'Date'), rate = int(b.rate_cents, 'Pay for a dozen', 1, 1e8), notes = str(b.notes, 'Note', 300), sign = b.signature ? drawing(b.signature) : null;
  if (await one(c.env, 'SELECT 1 FROM label_payments WHERE id = ?', pid)) return { ok: true }; // sent twice
  const [came, fares] = await Promise.all([
    all(c.env, 'SELECT id, date, pcs, payment_id FROM label_receipts WHERE worker_id = ? AND payment_id IS NULL AND void = 0 AND date <= ?', w.id, upto),
    all(c.env, `SELECT id, date, amount_cents, paid_by, payment_id FROM label_fares WHERE worker_id = ? AND payment_id IS NULL AND void = 0 AND paid_by = 'worker' AND date <= ?`, w.id, upto),
  ]);
  const d = dueOf(came as any, fares as any, rate, upto);
  if (!d.total_cents) throw new HttpError(400, 'There is nothing to pay up to this day');
  if (int(b.expect_total, 'Total') !== d.total_cents) throw new HttpError(409, `The amount has changed to Rs ${formatMoney(d.total_cents)}. Look at it again before paying.`);
  const close = (table: string, l: any[]) => [
    stmt(c.env, `UPDATE ${table} SET payment_id = ? WHERE payment_id IS NULL AND void = 0 AND id IN (SELECT value FROM json_each(?))`, pid, JSON.stringify(l.map((x) => x.id))),
    // If somebody else paid or removed one of these a moment ago, nothing is saved.
    stmt(c.env, `INSERT INTO settings (key, value) SELECT '_conflict', NULL WHERE (SELECT count(*) FROM ${table} WHERE worker_id = ? AND payment_id = ?) <> ?`, w.id, pid, l.length),
  ];
  const month = upto.slice(0, 7), text = `${doz(d.pcs)} at ${formatMoney(rate)}${d.fares_cents ? `, transport ${formatMoney(d.fares_cents)}` : ''}`;
  await save(c.env, [
    stmt(c.env, 'INSERT INTO label_payments (id, worker_id, month, date, pcs, rate_cents, work_cents, fares_cents, amount_cents, notes, signature, signed_at, signed_name, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      pid, w.id, month, day, d.pcs, rate, d.work_cents, d.fares_cents, d.total_cents, notes, sign, sign && new Date().toISOString(), sign ? w.name : '', c.user.id),
    ...close('label_receipts', came), ...close('label_fares', fares),
    expense(c, pid, day, 'Labeling pay', d.total_cents, `${w.name}, ${monthName(month)}: ${text}`),
    audit(c, 'Paid for labeling', `${w.name}, ${monthName(month)}, Rs ${formatMoney(d.total_cents)}: ${text}`, w.id),
  ]);
  if (!sign) await notify(c.env, w.id);
  return { ok: true };
}
const paid = async (c: Ctx, own: boolean) => {
  const p = await one(c.env, `SELECT p.*, u.name FROM label_payments p JOIN users u ON u.id = p.worker_id WHERE p.id = ? AND p.void = 0`, id(c.params[0]));
  // The same answer for a payment of someone else as for one that does not exist.
  if (!p || (!can(c, 'labeling.pay') && !(own && p.worker_id === c.user.id))) throw new HttpError(404, 'Payment not found');
  return p;
};
export async function getPayment(c: Ctx) {
  const { worker_id, created_by, void: _, ...p } = await paid(c, true);
  return p;
}
export async function sign(c: Ctx) {
  const p = await paid(c, true), s = drawing(c.body.signature);
  if (p.signature) throw new HttpError(409, 'This payment is already signed');
  await save(c.env, [stmt(c.env, 'UPDATE label_payments SET signature = ?, signed_at = ?, signed_name = ? WHERE id = ? AND signature IS NULL AND void = 0', s, new Date().toISOString(), p.name, p.id), mustHaveChanged(c.env),
    audit(c, 'Signed for labeling pay', `${p.name}, ${monthName(p.month)}, Rs ${formatMoney(p.amount_cents)}`, p.worker_id)]);
  return { ok: true };
}
export async function removePayment(c: Ctx) {
  const p = await paid(c, false);
  await save(c.env, [
    stmt(c.env, 'UPDATE label_payments SET void = 1 WHERE id = ? AND void = 0', p.id), mustHaveChanged(c.env),
    stmt(c.env, 'UPDATE label_receipts SET payment_id = NULL WHERE worker_id = ? AND payment_id = ?', p.worker_id, p.id), stmt(c.env, 'UPDATE label_fares SET payment_id = NULL WHERE worker_id = ? AND payment_id = ?', p.worker_id, p.id),
    stmt(c.env, 'UPDATE expenses SET void = 1 WHERE id = ?', p.id), audit(c, 'Removed labeling payment', `${p.name}, ${monthName(p.month)}, Rs ${formatMoney(p.amount_cents)}`, p.worker_id),
  ]);
  return { ok: true };
}

export async function labelingAlerts(env: AppEnv): Promise<Alert[]> {
  const [ready, fresh, unsigned] = await Promise.all([
    all(env, `SELECT b.worker_id id, u.name, sum(${READY}) pcs FROM ${OUT} JOIN users u ON u.id = b.worker_id WHERE ${IS_OUT} GROUP BY 1 HAVING sum(${READY}) > 0`),
    all(env, `SELECT b.id, b.number, b.worker_id FROM label_batches b WHERE b.date >= ? AND b.void = 0 AND NOT EXISTS (SELECT 1 FROM label_lines l WHERE l.batch_id = b.id AND l.done_pcs > 0)`, new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10)),
    all(env, 'SELECT id, worker_id, month, amount_cents FROM label_payments WHERE signature IS NULL AND void = 0'),
  ]);
  return [
    ...ready.map((x): Alert => ({ kind: 'labeling', need: ['labeling.manage'], level: 'soon', key: `label|${x.id}`, link: `/labeling/${x.id}`, text: `Collect labeled goods from ${x.name}`, detail: `${doz(x.pcs)} are finished` })),
    ...fresh.map((x): Alert => ({ kind: 'labeling', need: ['labeling.do'], user: x.worker_id, level: 'now', key: `label new|${x.id}`, link: '/labeling', text: `New goods for you, ${x.number}`, detail: 'Check that you got everything' })),
    ...unsigned.map((x): Alert => ({ kind: 'labeling', need: ['labeling.do'], user: x.worker_id, level: 'soon', key: `label sign|${x.id}`, link: '/labeling', amount: x.amount_cents, text: 'Sign for your pay', detail: monthName(x.month) })),
  ];
}
