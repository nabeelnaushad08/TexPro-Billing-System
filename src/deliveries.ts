// Deliveries and collections: who takes what where, how far it has got, and what was handed over at the place.
import { type AppEnv, type Ctx, HttpError, all, audit, bump, can, date, id, int, mustHaveChanged, need, nextNumber, one, oneOf, optDate, optId, save, stmt, str } from './lib';
import { person } from './auth';
import { notify } from './push';
import { type Delivery, type Step, LIVE, isLate, isShortLink, localNow, niceTime, readPlace, round, stepsFrom } from '../shared/place';
import { addDays, formatMoney, formatQty, niceDate, today } from '../shared/calc';
import type { Alert } from '../shared/types';

const live = LIVE.map((s) => `'${s}'`).join(',');
const office = (c: Ctx) => can(c, 'deliveries.assign');

export function point(b: any): [number | null, number | null] {
  if (b.lat === null || b.lat === undefined || b.lng === null || b.lng === undefined) return [null, null];
  if (typeof b.lat !== 'number' || typeof b.lng !== 'number' || !(Math.abs(b.lat) <= 90) || !(Math.abs(b.lng) <= 180)) throw new HttpError(400, 'That place on the map is not valid');
  return [round(b.lat), round(b.lng)];
}
function time(v: unknown): string | null {
  if (!v) return null;
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new HttpError(400, 'Time is not valid');
  return v;
}

const LIST = `SELECT d.*, o.number order_number, (SELECT count(*) FROM delivery_items i WHERE i.delivery_id = d.id AND i.received_at IS NULL) waiting_items
  FROM deliveries d LEFT JOIN orders o ON o.id = d.order_id`;

/** The office sees every delivery. Anyone else sees only what is given to them now. */
export async function listDeliveries(c: Ctx) {
  const done = c.url.searchParams.get('show') === 'done', mine = !office(c) || c.url.searchParams.get('mine') === '1';
  return all<Delivery>(c.env, `${LIST} WHERE (?1 IS NULL OR d.assignee_id = ?1) AND ${done ? `d.status NOT IN (${live}) AND coalesce(d.done_at, d.created_at) >= ?2` : `d.status IN (${live}) AND ?2 IS NOT NULL`}
    ORDER BY ${done ? 'd.done_at DESC' : `d.due_date IS NULL, d.due_date, coalesce(d.due_time, '23:59'), d.number`} LIMIT 1000`, mine ? c.user.id : null, addDays(today(), mine ? -30 : -365));
}

async function load(env: AppEnv, did: string): Promise<Delivery> {
  const [d, events, items] = await Promise.all([
    one<Delivery>(env, `${LIST} WHERE d.id = ?`, did),
    all(env, 'SELECT id, at, by_name, what, note, lat, lng FROM delivery_events WHERE delivery_id = ? ORDER BY id', did),
    all(env, 'SELECT id, kind, amount_cents, cheque_no, bank, cheque_date, notes, by_name, at, received_at, received_by, payment_id FROM delivery_items WHERE delivery_id = ? ORDER BY at', did),
  ]);
  if (!d) throw new HttpError(404, 'Delivery not found');
  const sheets = d.order_id ? await all(env, `SELECT os.title, os.unit_label, os.unit_pcs, sum(coalesce(oc.supplied_pcs, oc.ordered_pcs)) pcs FROM order_sheets os JOIN order_cells oc ON oc.sheet_id = os.id
    WHERE os.order_id = ? GROUP BY os.id HAVING pcs > 0 ORDER BY os.sort`, d.order_id) : [];
  return { ...d, events, items, goods: sheets.map((s) => `${s.title} ${formatQty(s.pcs, s.unit_pcs)} ${s.unit_label}`) };
}
/** Loads it only if this person may see it. Someone else's delivery looks the same as one that does not exist. */
async function mine(c: Ctx): Promise<Delivery> {
  const d = await load(c.env, id(c.params[0]));
  if (!office(c) && d.assignee_id !== c.user.id) throw new HttpError(404, 'Delivery not found');
  return d;
}
export const getDelivery = (c: Ctx) => mine(c);
export const orderDeliveries = (c: Ctx) => all(c.env, `${LIST} WHERE d.order_id = ? ORDER BY d.created_at DESC`, id(c.params[0]));

/** Everyone who has a sign-in and may do deliveries. */
export async function deliveryPeople(c: Ctx) {
  const users = (await all(c.env, 'SELECT * FROM users WHERE active = 1 ORDER BY name')).map(person).filter((u) => u.perms.includes('deliveries.do'));
  const n = new Map((await all(c.env, `SELECT assignee_id a, count(*) n FROM deliveries WHERE status IN (${live}) GROUP BY 1`)).map((x) => [x.a, x.n]));
  return users.map((u) => ({ id: u.id, name: u.name, phone: u.phone, works_for: u.works_for, owner: u.role === 'owner', live: n.get(u.id) ?? 0 }));
}

const event = (c: Ctx, did: string, what: string, note = '', at: [number | null, number | null] = [null, null]) =>
  stmt(c.env, 'INSERT INTO delivery_events (delivery_id, by_name, what, note, lat, lng) VALUES (?,?,?,?,?,?)', did, c.user.name, what, note, ...at);

export async function saveDelivery(c: Ctx) {
  const b = c.body, did = id(c.params[0]);
  const old = await one<Delivery>(c.env, 'SELECT * FROM deliveries WHERE id = ?', did);
  if (old && b.version === undefined) return load(c.env, did); // the same new delivery sent twice
  if (old && old.version !== b.version) throw new HttpError(409, 'Someone else changed this delivery. Open it again to see the latest.');
  if (old && !(LIVE as readonly string[]).includes(old.status)) throw new HttpError(409, 'This delivery is closed. Open it again first.');
  const kind = old?.kind ?? oneOf(b.kind, ['deliver', 'collect'] as const, 'Kind');
  const customer = old ? old.customer_id : kind === 'deliver' ? id(b.customer_id, 'Customer') : null, supplier = old ? old.supplier_id : kind === 'collect' ? id(b.supplier_id, 'Supplier') : null;
  const order = old ? old.order_id : optId(b.order_id, 'Order');
  if (order && !old) {
    const o = await one(c.env, 'SELECT customer_id, supplier_id, status FROM orders WHERE id = ?', order);
    if (!o || o.customer_id !== customer || o.supplier_id !== supplier) throw new HttpError(400, 'That order belongs to someone else');
    if (['cancelled', 'delivered', 'received'].includes(o.status)) throw new HttpError(409, 'This order is already closed');
  }
  const assignee = optId(b.assignee_id, 'Person');
  let works = oneOf(b.works_for ?? 'company', ['company', 'third', 'tied'] as const, 'Kind of person'), name = str(b.carrier_name, 'Name', 80), phone = str(b.carrier_phone, 'Phone', 60);
  if (assignee) {
    const row = await one(c.env, 'SELECT * FROM users WHERE id = ? AND active = 1', assignee), u = row && person(row);
    if (!u || !u.perms.includes('deliveries.do')) throw new HttpError(400, 'That person cannot take deliveries. Allow it in Settings, People.');
    works = u.works_for; name = u.name; phone = u.phone;
  }
  const at = point(b), given = !!(assignee || name), changed = !old || old.assignee_id !== assignee || old.carrier_name !== name;
  const status = !given ? 'new' : changed || old!.status === 'new' ? 'assigned' : old!.status;
  const collect = b.to_collect_cents === null || b.to_collect_cents === undefined ? null : int(b.to_collect_cents, 'Amount to collect', 1);
  if (collect && kind === 'collect') throw new HttpError(400, 'Money is collected only from customers');
  const vals = [str(b.place, 'Name of the place', 120, true), str(b.address, 'Address', 400), ...at, str(b.contact, 'Contact person', 120), str(b.phone, 'Phone', 60), str(b.phone2, 'Second phone', 60),
    optDate(b.due_date, 'Date'), b.due_date ? time(b.due_time) : null, str(b.parcels, 'Parcels', 200), str(b.notes, 'Notes', 1000), collect, works, assignee, name, phone, status];
  const cols = ['place', 'address', 'lat', 'lng', 'contact', 'phone', 'phone2', 'due_date', 'due_time', 'parcels', 'notes', 'to_collect_cents', 'works_for', 'assignee_id', 'carrier_name', 'carrier_phone', 'status'];
  const list = old
    ? [stmt(c.env, `UPDATE deliveries SET ${cols.map((x) => x + ' = ?').join(', ')}, version = version + 1 WHERE id = ? AND version = ?`, ...vals, did, old.version), mustHaveChanged(c.env)]
    : [stmt(c.env, `INSERT INTO deliveries (id, number, kind, order_id, customer_id, supplier_id, created_by, ${cols.join(', ')}) VALUES (?, ${nextNumber}, ?,?,?,?,?${',?'.repeat(cols.length)})`, did, 'delivery', kind, order, customer, supplier, c.user.id, ...vals), bump(c.env, 'delivery'), event(c, did, 'made')];
  if (changed && (given || old)) list.push(event(c, did, given ? 'assigned' : 'unassigned', name));
  else if (old) list.push(event(c, did, 'changed'));
  if (b.keep_place && at[0] !== null) {
    need(c, customer ? 'customers.edit' : 'suppliers.edit');
    list.push(stmt(c.env, `UPDATE ${customer ? 'customers' : 'suppliers'} SET lat = ?, lng = ? WHERE id = ?`, ...at, customer ?? supplier));
  }
  list.push(audit(c, old ? 'Changed delivery' : 'Made delivery', name && `Given to ${name}`, did));
  await save(c.env, list);
  if (changed && assignee && assignee !== c.user.id) await notify(c.env, assignee);
  return load(c.env, did);
}

const TITLE: Record<Step, string> = { accepted: 'accepted', declined: 'declined', on_way: 'started', arrived: 'arrived', done: 'finished', failed: 'could not be finished', cancelled: 'cancelled', reopened: 'opened again' };
export async function stepDelivery(c: Ctx) {
  const d = await mine(c), to = oneOf(c.body.to, ['accepted', 'declined', 'on_way', 'arrived', 'done', 'failed', 'cancelled', 'reopened'] as const, 'Step');
  if (d.status === to) return d; // the same tap sent twice
  if (d.version !== c.body.version) throw new HttpError(409, 'This delivery was changed. Check the details again, then carry on.');
  if (!stepsFrom(d.status, office(c)).includes(to)) throw new HttpError(409, 'That step is not possible for this delivery now');
  const note = str(c.body.note, 'Note', 500), who = str(c.body.received_by, 'Received by', 120), at = point(c.body);
  if (to === 'failed' && !note) throw new HttpError(400, 'Say why it could not be done');
  const given = !!(d.assignee_id || d.carrier_name), status = to === 'declined' ? 'new' : to === 'reopened' ? (given ? 'assigned' : 'new') : to;
  const ended = ['done', 'failed', 'cancelled'].includes(to);
  const list = [
    stmt(c.env, `UPDATE deliveries SET status = ?, version = version + 1, received_by = ?, result_note = ?, done_at = ${ended ? `strftime('%Y-%m-%dT%H:%M:%fZ','now')` : 'NULL'}
      ${to === 'declined' ? `, assignee_id = NULL, carrier_name = '', carrier_phone = ''` : ''} WHERE id = ? AND version = ?`, status, to === 'done' ? who : '', ended ? note : '', d.id, d.version),
    mustHaveChanged(c.env), event(c, d.id, to, [who && `Received by ${who}`, note].filter(Boolean).join('. '), at), audit(c, `Delivery ${TITLE[to]}`, note, d.id),
  ];
  // A billed order is finished once nothing of it is still on the road.
  if (to === 'done' && d.kind === 'deliver' && d.order_id) list.push(stmt(c.env, `UPDATE orders SET status = 'delivered', version = version + 1 WHERE id = ?1 AND status = 'billed'
    AND NOT EXISTS (SELECT 1 FROM deliveries x WHERE x.order_id = ?1 AND x.status IN (${live}))`, d.order_id));
  if (to === 'reopened' && d.status === 'done' && d.kind === 'deliver' && d.order_id) list.push(stmt(c.env, `UPDATE orders SET status = 'billed', version = version + 1 WHERE id = ?1 AND status = 'delivered'
    AND NOT EXISTS (SELECT 1 FROM order_sheets os WHERE os.order_id = ?1 AND os.id NOT IN (SELECT sheet_id FROM invoice_sheets))`, d.order_id));
  await save(c.env, list);
  if (to === 'reopened' && d.assignee_id && d.assignee_id !== c.user.id) await notify(c.env, d.assignee_id);
  // Someone who says no can no longer open it.
  return to === 'declined' && !office(c) ? { ok: true, gone: true } : load(c.env, d.id);
}

export async function addItem(c: Ctx) {
  const d = await mine(c), b = c.body, iid = id(b.id), kind = oneOf(b.kind, ['cheque', 'cash', 'return', 'other'] as const, 'What was collected');
  if (d.items!.some((i) => i.id === iid)) return d; // sent twice
  if (d.status === 'cancelled') throw new HttpError(409, 'This delivery is cancelled');
  const money = kind === 'cheque' || kind === 'cash', cheque = kind === 'cheque';
  if (money && !d.customer_id) throw new HttpError(400, 'Money is collected only from customers');
  const notes = str(b.notes, 'Details', 500, !money);
  await save(c.env, [
    stmt(c.env, 'INSERT INTO delivery_items (id, delivery_id, kind, amount_cents, cheque_no, bank, cheque_date, notes, by_id, by_name) VALUES (?,?,?,?,?,?,?,?,?,?)', iid, d.id, kind,
      money ? int(b.amount_cents, 'Amount', 1) : null, cheque ? str(b.cheque_no, 'Cheque number', 40, true) : '', cheque ? str(b.bank, 'Bank', 80) : '', cheque ? date(b.cheque_date, 'Cheque date') : null, notes, c.user.id, c.user.name),
    event(c, d.id, 'collected', money ? `${cheque ? 'Cheque' : 'Cash'} Rs ${formatMoney(b.amount_cents as number)}` : notes),
    audit(c, 'Collected at delivery', money ? `${kind} ${formatMoney(b.amount_cents as number)}` : notes, d.id),
  ]);
  return load(c.env, d.id);
}
/** Taking back a wrong entry, possible until the office has the item. */
export async function removeItem(c: Ctx) {
  const d = await mine(c), i = d.items!.find((x) => x.id === c.params[1]);
  if (!i) return d;
  await save(c.env, [
    stmt(c.env, 'DELETE FROM delivery_items WHERE id = ? AND received_at IS NULL', i.id), mustHaveChanged(c.env),
    event(c, d.id, 'removed item', i.amount_cents ? `${i.kind} Rs ${formatMoney(i.amount_cents)} ${i.cheque_no}`.trim() : i.notes),
    audit(c, 'Removed item collected at delivery', `${i.kind} ${i.amount_cents ? formatMoney(i.amount_cents) : ''} ${i.cheque_no} ${i.notes}`.trim(), d.id),
  ]);
  return load(c.env, d.id);
}

/** Everything the delivery people still have to hand in at the office. */
export const waitingItems = (c: Ctx) => all(c.env, `SELECT i.*, d.number delivery_number, d.place FROM delivery_items i JOIN deliveries d ON d.id = i.delivery_id WHERE i.received_at IS NULL ORDER BY i.at`);

/** The office has it in hand. Cash and cheques become a payment from the customer. */
export async function receiveItem(c: Ctx) {
  const iid = id(c.params[0]), i = await one(c.env, 'SELECT i.*, d.customer_id, d.number delivery_number FROM delivery_items i JOIN deliveries d ON d.id = i.delivery_id WHERE i.id = ?', iid);
  if (!i) throw new HttpError(404, 'This was removed. Open the page again.');
  if (i.received_at) return { ok: true };
  const money = i.kind === 'cash' || i.kind === 'cheque';
  need(c, ...(money ? ['payments.edit'] as const : ['deliveries.assign', 'payments.edit'] as const));
  const list = [];
  if (money) list.push(
    stmt(c.env, `INSERT INTO payments (id, number, direction, customer_id, date, method, amount_cents, cheque_no, bank, cheque_date, cheque_status, status_date, notes, created_by) VALUES (?, ${nextNumber}, 'in', ?,?,?,?,?,?,?,?,?,?,?)`,
      iid, 'receipt', i.customer_id, today(), i.kind, i.amount_cents, i.cheque_no || null, i.kind === 'cheque' ? i.bank : null, i.cheque_date, i.kind === 'cheque' ? 'in_hand' : null, i.kind === 'cheque' ? today() : null,
      [`Collected by ${i.by_name}, ${i.delivery_number}`, i.notes].filter(Boolean).join('. ').slice(0, 500), c.user.id),
    bump(c.env, 'receipt'), audit(c, 'Received payment', formatMoney(i.amount_cents), iid));
  list.push(stmt(c.env, `UPDATE delivery_items SET received_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), received_by = ?, payment_id = ? WHERE id = ? AND received_at IS NULL`, c.user.name, money ? iid : null, iid),
    mustHaveChanged(c.env), event(c, i.delivery_id, 'handed in', money ? `${i.kind === 'cheque' ? 'Cheque' : 'Cash'} Rs ${formatMoney(i.amount_cents)}` : i.notes));
  await save(c.env, list);
  return { ok: true };
}

/** Opens a short Google Maps link to find the place in it. Only Google's own addresses are ever opened. */
export async function resolvePlace(c: Ctx) {
  let link = str(c.body.link, 'Link', 2000, true);
  if (!isShortLink(link)) throw new HttpError(400, 'Paste a Google Maps link');
  for (let n = 0; n < 4; n++) {
    const p = readPlace(link);
    if (p) return p;
    const u = new URL(link);
    if (u.protocol !== 'https:' || !/^(maps\.app\.goo\.gl|goo\.gl|maps\.google\.com|(www\.)?google\.(com|lk))$/.test(u.hostname)) break;
    const r = await fetch(u.href, { redirect: 'manual', signal: AbortSignal.timeout(6000) }).catch(() => null), next = r?.headers.get('location');
    await r?.body?.cancel();
    if (!next) break;
    link = new URL(next, u).href;
  }
  throw new HttpError(422, 'That link does not show an exact place. Open it in Google Maps, hold your finger on the shop until a pin drops, and share that.');
}

/** Reminders about deliveries. The ones with "user" are for that person only. */
export async function deliveryAlerts(env: AppEnv): Promise<Alert[]> {
  const now = localNow(), [rows, items] = await Promise.all([
    all<Delivery>(env, `SELECT * FROM deliveries WHERE status IN (${live}) OR (status = 'failed' AND done_at >= ?) ORDER BY due_date IS NULL, due_date, due_time`, addDays(today(), -7)),
    all(env, 'SELECT i.kind, i.amount_cents, i.by_name, i.at FROM delivery_items i WHERE i.received_at IS NULL'),
  ]);
  const out: Alert[] = [];
  for (const d of rows) {
    const late = isLate(d, now), link = '/deliveries/' + d.id, title = `${d.kind === 'deliver' ? 'Deliver to' : 'Collect from'} ${d.place}`;
    const detail = [d.number, d.due_date ? `needed ${d.due_date === now.slice(0, 10) ? 'today' : niceDate(d.due_date)} ${niceTime(d.due_time)}`.trim() : ''].filter(Boolean).join(', ');
    const soon = !!d.due_date && d.due_date <= addDays(today(), 1);
    if (d.status === 'failed') out.push({ kind: 'delivery', need: ['deliveries.assign'], level: 'now', link, text: `Not delivered: ${d.place}`, detail: `${d.number}. ${d.result_note}` });
    else {
      if (d.assignee_id) out.push({ kind: 'delivery', need: ['deliveries.do'], user: d.assignee_id, level: d.status === 'assigned' || late ? 'now' : 'soon', link, text: d.status === 'assigned' ? `New: ${title}` : title, detail: late ? `Late. ${detail}` : detail });
      if (d.status === 'new' && (soon || late || !d.due_date)) out.push({ kind: 'delivery', need: ['deliveries.assign'], level: late || (d.due_date && d.due_date <= today()) ? 'now' : 'soon', link, text: `Choose who does it: ${title}`, detail });
      else if (late) out.push({ kind: 'delivery', need: ['deliveries.assign'], level: 'now', link, text: `Late: ${title}`, detail: `${detail}, with ${d.carrier_name}` });
    }
  }
  if (items.length) {
    const cents = items.reduce((a, i) => a + (i.amount_cents ?? 0), 0);
    out.push({ kind: 'delivery', need: ['payments.edit'], level: items.some((i) => i.at.slice(0, 10) < today()) ? 'now' : 'soon', link: '/deliveries/collected', text: 'Take in what was collected on deliveries', detail: `${items.length} ${items.length === 1 ? 'item' : 'items'} from ${[...new Set(items.map((i) => i.by_name))].join(', ')}`, ...(cents ? { amount: cents } : {}) });
  }
  return out;
}

/** Uses where the delivery person stood when they arrived as the exact place, for this delivery and the customer or supplier. */
export async function keepSpot(c: Ctx) {
  const d = await mine(c), table = d.customer_id ? 'customers' : 'suppliers';
  need(c, d.customer_id ? 'customers.edit' : 'suppliers.edit');
  const e = [...d.events!].reverse().find((x) => x.lat !== null && (x.what === 'done' || x.what === 'arrived'));
  if (!e) throw new HttpError(409, 'The delivery person did not share where they were');
  await save(c.env, [
    stmt(c.env, 'UPDATE deliveries SET lat = ?, lng = ?, version = version + 1 WHERE id = ?', e.lat, e.lng, d.id),
    stmt(c.env, `UPDATE ${table} SET lat = ?, lng = ? WHERE id = ?`, e.lat, e.lng, d.customer_id ?? d.supplier_id),
    audit(c, 'Marked the exact place', d.place, d.id),
  ]);
  return load(c.env, d.id);
}
