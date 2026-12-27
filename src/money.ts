// Payments, cheques, supplier bills, expenses, reminders and reports.
import { type AppEnv, type Ctx, HttpError, all, audit, bump, can, date, id, int, list, need, nextNumber, one, oneOf, optId, RECENT, save, stmt, str, wantsAll } from './lib';
import { addDays, daysBetween, formatMoney, niceDate, today } from '../shared/calc';
import { type Sum, customerSums, supplierLedgers } from './ledger';
import { broughtIn, lowStock, returnedGoods, undoMoves } from './stock';
import { backupTrouble } from './backup';
import { deliveryAlerts } from './deliveries';
import { ownerTrouble } from './owners';
import { labelingAlerts } from './labeling';
import type { Alert, User } from '../shared/types';

const PAY_COLS = ['id', 'number', 'direction', 'customer_id', 'supplier_id', 'invoice_id', 'date', 'method', 'amount_cents', 'cheque_no', 'bank', 'cheque_date', 'cheque_status', 'status_date', 'notes', 'goods', 'void', 'created_by', 'created_at', 'party_name', 'invoice_number'];
/** ?method=cheque gives every cheque ever, so an old one never drops off the list. */
export const listPayments = (c: Ctx) => list(c.env, PAY_COLS, `
  SELECT p.*, coalesce(c.name, s.name) party_name, i.number invoice_number FROM payments p
  LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN invoices i ON i.id = p.invoice_id
  WHERE ((p.direction = 'in' AND ?1) OR (p.direction = 'out' AND ?2)) ${c.url.searchParams.get('method') === 'cheque' ? `AND p.method = 'cheque'` : ''}
  ORDER BY p.date DESC, p.created_at DESC LIMIT ${c.url.searchParams.get('method') === 'cheque' ? 50000 : wantsAll(c) ? 3000 : RECENT}`, can(c, 'payments.view') ? 1 : 0, can(c, 'suppliers.money') ? 1 : 0);

export async function savePayment(c: Ctx) {
  const b = c.body, pid = id(c.params[0]), dir = oneOf(b.direction, ['in', 'out'] as const, 'Direction');
  need(c, dir === 'in' ? 'payments.edit' : 'suppliers.money');
  const method = oneOf(b.method, ['cash', 'cheque', 'bank', 'return'] as const, 'Method'), cheque = method === 'cheque';
  const customer = dir === 'in' ? id(b.customer_id, 'Customer') : null, supplier = dir === 'out' ? id(b.supplier_id, 'Supplier') : null;
  const inv = dir === 'in' ? optId(b.invoice_id, 'Bill') : null, amount = int(b.amount_cents, 'Amount', 1);
  if (inv && !(await one(c.env, 'SELECT 1 FROM invoices WHERE id = ? AND customer_id = ? AND void = 0', inv, customer))) throw new HttpError(400, 'That bill does not belong to this customer');
  const key = dir === 'in' ? 'receipt' : 'voucher';
  // Goods returned say what came back, so the stock can follow. Without it the return is listed on the Stock page until someone says.
  const goods = method !== 'return' ? null : b.no_goods === true ? 'none' : b.items ? 'items' : null;
  const back = goods === 'items' ? await returnedGoods(c, pid, dir, inv, amount, b.items) : [];
  await save(c.env, [
    stmt(c.env, `INSERT INTO payments (id, number, direction, customer_id, supplier_id, invoice_id, date, method, amount_cents, cheque_no, bank, cheque_date, cheque_status, status_date, notes, created_by, goods)
      VALUES (?, ${nextNumber}, ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, pid, key, dir, customer, supplier, inv, date(b.date, 'Date'), method, amount,
      cheque ? str(b.cheque_no, 'Cheque number', 40, true) : null, cheque || method === 'bank' ? str(b.bank, 'Bank', 80) : null, cheque ? date(b.cheque_date, 'Cheque date') : null,
      cheque ? 'in_hand' : null, cheque ? date(b.date, 'Date') : null, str(b.notes, 'Notes', 500), c.user.id, goods),
    ...back,
    bump(c.env, key),
    audit(c, dir === 'in' ? 'Received payment' : 'Paid supplier', formatMoney(amount) + (cheque ? `, cheque ${b.cheque_no} dated ${niceDate(b.cheque_date as string)}` : ''), pid),
  ]);
  return one(c.env, 'SELECT * FROM payments WHERE id = ?', pid);
}
export async function voidPayment(c: Ctx) {
  const pid = id(c.params[0]);
  const p = await one(c.env, 'SELECT number, amount_cents, cheque_no FROM payments WHERE id = ?', pid);
  if (!p) throw new HttpError(404, 'Payment not found');
  await save(c.env, [stmt(c.env, 'UPDATE payments SET void = 1 WHERE id = ?', pid), undoMoves(c, pid, 'Return removed'), audit(c, 'Removed payment', [`${p.number}, ${formatMoney(p.amount_cents)}`, p.cheque_no && `cheque ${p.cheque_no}`, str(c.body.reason, 'Reason', 300)].filter(Boolean).join(', '), pid)]);
  return { ok: true };
}
const CHEQUE: Record<string, string> = { in_hand: 'in hand', deposited: 'banked', cleared: 'passed', bounced: 'returned' };
export async function chequeStatus(c: Ctx) {
  const pid = id(c.params[0]), to = oneOf(c.body.status, ['in_hand', 'deposited', 'cleared', 'bounced'] as const, 'Status');
  const p = await one(c.env, 'SELECT direction, cheque_no, amount_cents, cheque_status FROM payments WHERE id = ?', pid);
  if (p) need(c, p.direction === 'in' ? 'payments.edit' : 'suppliers.money');
  const r = await c.env.DB.batch([
    stmt(c.env, `UPDATE payments SET cheque_status = ?, status_date = ? WHERE id = ? AND method = 'cheque' AND void = 0`, to, today(), pid),
    audit(c, 'Cheque marked ' + CHEQUE[to], p ? `Cheque ${p.cheque_no}, ${formatMoney(p.amount_cents)}, was ${CHEQUE[p.cheque_status]}` : '', pid),
  ]);
  if (!r[0].meta.changes) throw new HttpError(404, 'Cheque not found');
  return { ok: true };
}

export async function saveSupplierBill(c: Ctx) {
  const b = c.body, bid = id(c.params[0]), amount = int(b.amount_cents, 'Amount', 1);
  await save(c.env, [
    stmt(c.env, 'INSERT INTO supplier_bills (id, supplier_id, order_id, bill_no, date, amount_cents, notes, created_by) VALUES (?,?,?,?,?,?,?,?)',
      bid, id(b.supplier_id, 'Supplier'), optId(b.order_id, 'Order'), str(b.bill_no, 'Bill number', 60), date(b.date, 'Date'), amount, str(b.notes, 'Notes', 500), c.user.id),
    audit(c, 'Added supplier bill', formatMoney(amount), bid),
  ]);
  return { ok: true };
}
export async function voidRow(c: Ctx, table: 'supplier_bills' | 'expenses') {
  const rid = id(c.params[0]);
  if (table === 'expenses' && (await one(c.env, 'SELECT 1 FROM label_payments WHERE id = ?1 AND void = 0 UNION ALL SELECT 1 FROM label_fares WHERE id = ?1 AND void = 0', rid))) throw new HttpError(409, 'This was entered on the Labeling page. Remove it there, and it goes from here too.');
  await save(c.env, [stmt(c.env, `UPDATE ${table} SET void = 1 WHERE id = ?`, rid), audit(c, table === 'expenses' ? 'Removed expense' : 'Removed supplier bill', '', rid)]);
  return { ok: true };
}
export const listExpenses = (c: Ctx) => all(c.env, 'SELECT * FROM expenses WHERE void = 0 ORDER BY date DESC, created_at DESC LIMIT 2000');
export async function saveExpense(c: Ctx) {
  const b = c.body, eid = id(c.params[0]), amount = int(b.amount_cents, 'Amount', 1), cat = str(b.category, 'What it was for', 60, true);
  await save(c.env, [
    stmt(c.env, 'INSERT INTO expenses (id, date, category, amount_cents, notes, created_by) VALUES (?,?,?,?,?,?)', eid, date(b.date, 'Date'), cat, amount, str(b.notes, 'Notes', 500), c.user.id),
    audit(c, 'Added expense', `${cat} ${formatMoney(amount)}`, eid),
  ]);
  return { ok: true };
}

const when = (d: string, now: string) => {
  const n = daysBetween(now, d);
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n < 0 ? `${-n} days ago` : `in ${n} days`;
};

export const forUser = (list: Alert[], user: User) => list.filter((a) => (!a.user || a.user === user.id) && (a.need.length ? can({ user }, ...a.need) : user.role === 'owner'));

/** Every reminder there is, each saying who it is for. */
export async function allAlerts(env: AppEnv, sums?: Promise<Sum[]>): Promise<Alert[]> {
  const now = today();
  const prefs = JSON.parse((await one<{ value: string }>(env, `SELECT value FROM settings WHERE key = 'prefs'`))?.value ?? '{}');
  const ahead = addDays(now, prefs.chequeDays ?? 3);
  const [cheques, orders, owed, low, brought, hand, stuck] = await Promise.all([
    all(env, `SELECT p.id, p.direction, p.cheque_no, p.bank, p.cheque_date, p.amount_cents, coalesce(c.name, s.name) name FROM payments p
      LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.method = 'cheque' AND p.void = 0 AND p.cheque_status = 'in_hand' AND p.cheque_date <= ? ORDER BY p.cheque_date`, ahead),
    all(env, `SELECT o.id, o.number, o.date, o.due_date, o.status, c.name FROM orders o JOIN customers c ON c.id = o.customer_id
      WHERE o.kind = 'customer' AND o.status IN ('open','checked','billed') AND NOT (o.status = 'billed' AND EXISTS (SELECT 1 FROM deliveries d WHERE d.order_id = o.id AND d.status IN ('new','assigned','accepted','on_way','arrived','failed'))) AND (o.due_date <= ? OR o.date <= ?) ORDER BY coalesce(o.due_date, o.date)`, addDays(now, 1), addDays(now, -2)),
    sums ?? customerSums(env, now),
    lowStock(env),
    broughtIn(env),
    all(env, `SELECT c.id, c.name, c.prices, count(*) n FROM campaign_sends s JOIN campaign_runs r ON r.id = s.run_id JOIN campaigns c ON c.id = r.campaign_id WHERE s.status = 'hand' AND r.status = 'sending' GROUP BY c.id`),
    all(env, `SELECT c.id, c.name, c.prices, r.problem FROM campaign_runs r JOIN campaigns c ON c.id = r.campaign_id WHERE r.status = 'sending' AND r.problem <> ''
      UNION SELECT c.id, c.name, c.prices, c.problem FROM campaigns c WHERE c.problem <> '' AND c.status IN ('scheduled','done') AND c.send_at > ?
      UNION SELECT c.id, c.name, c.prices, t.reason FROM campaigns c JOIN wa_templates t ON t.name = c.wa_template WHERE t.state = 'rejected' AND (c.status = 'scheduled' OR EXISTS (SELECT 1 FROM campaign_runs r WHERE r.campaign_id = c.id AND r.status = 'sending'))`, Date.now() - 7 * 864e5),
  ]);
  const [trouble, unsent, work, labels] = await Promise.all([backupTrouble(env), ownerTrouble(env), deliveryAlerts(env), labelingAlerts(env)]);
  const out: Alert[] = cheques.map((q) => ({
    need: [q.direction === 'in' ? 'payments.view' : 'suppliers.money'], kind: q.direction === 'in' ? 'cheque' : 'cheque_out', key: `cheque|${q.id}|${q.cheque_date}`, level: q.cheque_date <= now ? 'now' : 'soon', amount: q.amount_cents, link: '/cheques',
    text: q.direction === 'in' ? `Bank the cheque from ${q.name}` : `Your cheque to ${q.name} is due`,
    detail: `Cheque ${q.cheque_no}${q.bank ? ', ' + q.bank : ''}, dated ${niceDate(q.cheque_date)} (${when(q.cheque_date, now)})`,
  }));
  // The order goes to whoever has the next step: stores, then billing, then delivery. It turns urgent on its day, or after waiting 3 days.
  const step = { open: ['check', 'orders.check', 'Check items for'], checked: ['bill', 'bills.edit', 'Make the bill for'], billed: ['delivery', 'deliveries.assign', 'Deliver to'] } as const;
  for (const o of orders) {
    const [kind, who, text] = step[o.status as keyof typeof step], age = daysBetween(o.date, now);
    out.push({ kind, need: [who], level: (o.due_date ? o.due_date <= now : age >= 3) ? 'now' : 'soon', link: `/orders/${o.id}`, text: `${text} ${o.name}, ${o.number}`, detail: o.due_date ? `Needed ${when(o.due_date, now)}` : `Waiting for ${age} days` });
  }
  if (trouble) out.push({ need: [], kind: 'backup', level: 'now', link: '/settings?tab=data', text: 'Check the backup', detail: trouble });
  if (unsent) out.push({ need: [], kind: 'whatsapp', level: 'now', link: '/settings?tab=whatsapp', text: 'Check the reminders to the owners', detail: unsent });
  for (const l of owed) if (l.late) out.push({ need: ['customers.money'], kind: 'overdue', level: 'soon', link: `/customers/${l.id}`, amount: l.overdue, text: `Collect from ${l.name}`, detail: `${l.late} ${l.late === 1 ? 'bill' : 'bills'} past the due date` });
  const sizes = (n: number) => `${n} ${n === 1 ? 'size' : 'sizes'}`;
  for (const p of low) {
    // The low level is the owner's choice for each item. Without one there is nothing to remind about.
    if (p.low_pcs > 0 && p.low) out.push({ need: ['stock.view'], kind: 'stock', key: `low|${p.id}|${p.empty ? 'finished' : ''}`, level: 'soon', link: `/stock?p=${p.id}`, text: `${p.name} is running low`, detail: `${sizes(p.low)} at or under the low level${p.empty ? `, ${p.empty} of them finished` : ''}` });
    if (p.wrong) out.push({ need: ['stock.count'], kind: 'stock', level: 'soon', link: `/stock?p=${p.id}`, text: `Count ${p.name} again`, detail: `${sizes(p.wrong)} sold more than the system had` });
  }
  for (const d of brought.pickups) out.push({ need: ['buying.edit'], kind: 'stock', key: `pickup|${d.number}`, level: 'now', link: d.order_id ? `/buying/${d.order_id}` : '/buying', text: `Take in the goods from ${d.place}`, detail: `${d.order_number ?? d.number} was collected. Stock goes up when you receive it` });
  for (const r of brought.returns) out.push({ need: ['payments.edit'], kind: 'stock', key: `return|${r.number}`, level: 'now', link: `/customers/${r.customer_id}`, text: `Record the return from ${r.place}`, detail: `${r.number}: ${r.notes}` });
  out.push(...work, ...labels);
  for (const h of hand) out.unshift({ need: [h.prices === 'cost' ? 'costs.view' : 'campaigns.send'], kind: 'campaign', key: `hand|${h.id}`, level: 'now', link: `/campaigns/${h.id}`, text: `Send ${h.n} WhatsApp ${h.n === 1 ? 'message' : 'messages'}`, detail: `${h.name} is ready to send from your phone` });
  for (const h of stuck) out.unshift({ need: [h.prices === 'cost' ? 'costs.view' : 'campaigns.send'], kind: 'campaign', level: 'now', link: `/campaigns/${h.id}`, text: `${h.name} needs you`, detail: h.problem });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'now' ? -1 : 1));
}

export async function report(c: Ctx) {
  const from = date(c.url.searchParams.get('from'), 'From'), to = date(c.url.searchParams.get('to'), 'To');
  const r = [from, to];
  const [days, byCustomer, byProduct, totals, pays, expenses, purchases, short, sl] = await Promise.all([
    all(c.env, 'SELECT date, count(*) n, sum(total_cents) cents FROM invoices WHERE void = 0 AND date BETWEEN ? AND ? GROUP BY date ORDER BY date', ...r),
    all(c.env, 'SELECT c.id, c.name, c.town, count(*) n, sum(i.total_cents) cents FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.void = 0 AND i.date BETWEEN ? AND ? GROUP BY c.id ORDER BY cents DESC', ...r),
    all(c.env, `SELECT coalesce(p.name, 'Other items') name, l.product_id, l.row_group, l.col_group, max(l.description) description, sum(l.pcs) pcs, sum(l.net_cents) cents
      FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN products p ON p.id = l.product_id
      WHERE i.void = 0 AND i.date BETWEEN ? AND ? GROUP BY l.product_id, l.row_group, l.col_group, CASE WHEN l.product_id IS NULL THEN l.description END ORDER BY cents DESC`, ...r),
    one(c.env, 'SELECT count(*) n, coalesce(sum(gross_cents),0) gross, coalesce(sum(discount_cents),0) discount, coalesce(sum(total_cents),0) total FROM invoices WHERE void = 0 AND date BETWEEN ? AND ?', ...r),
    all(c.env, `SELECT method, sum(amount_cents) cents, count(*) n FROM payments WHERE void = 0 AND direction = 'in' AND coalesce(cheque_status,'') <> 'bounced' AND date BETWEEN ? AND ? GROUP BY method`, ...r),
    all(c.env, 'SELECT category, sum(amount_cents) cents FROM expenses WHERE void = 0 AND date BETWEEN ? AND ? GROUP BY category ORDER BY cents DESC', ...r),
    one(c.env, 'SELECT coalesce(sum(amount_cents),0) cents FROM supplier_bills WHERE void = 0 AND date BETWEEN ? AND ?', ...r),
    all(c.env, `SELECT os.product_id, os.title, oc.row_id r, oc.col_id c, max(os.layout) layout, sum(oc.ordered_pcs - oc.supplied_pcs) pcs FROM order_cells oc JOIN order_sheets os ON os.id = oc.sheet_id JOIN orders o ON o.id = os.order_id
      WHERE o.kind = 'customer' AND o.status <> 'cancelled' AND oc.supplied_pcs < oc.ordered_pcs AND o.date BETWEEN ? AND ? GROUP BY os.product_id, oc.row_id, oc.col_id ORDER BY pcs DESC LIMIT 200`, ...r),
    supplierLedgers(c.env),
  ]);
  const shortages = short.map(({ layout, ...s }) => {
    const l = JSON.parse(layout);
    return { ...s, row: l.rows.find((x: any) => x.id === s.r)?.label ?? '', col: l.cols.find((x: any) => x.id === s.c)?.label ?? '' };
  });
  return { days, byCustomer, byProduct, totals, pays, expenses, purchases: purchases.cents, shortages, weOwe: [...sl.values()].reduce((a, l) => a + Math.max(0, l.balance), 0) };
}
