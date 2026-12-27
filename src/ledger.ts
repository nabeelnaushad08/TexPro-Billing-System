import { type AppEnv, all } from './lib';
import { type LedgerBill, settle } from '../shared/calc';

type Ledger = ReturnType<typeof settle> & { bills: LedgerBill[] };

function build(parties: any[], bills: any[], payments: any[]): Map<string, Ledger> {
  const m = new Map<string, { opening: number; bills: LedgerBill[]; pays: any[] }>(parties.map((p) => [p.id, { opening: p.opening_cents, bills: [], pays: [] }]));
  for (const b of bills) m.get(b.party)?.bills.push(b);
  for (const p of payments) m.get(p.party)?.pays.push({ ...p, pending: !!p.pending });
  return new Map([...m].map(([k, x]) => [k, { ...settle(x.opening, x.bills, x.pays), bills: x.bills }]));
}
// A bounced cheque is left out, so its amount goes straight back on what the customer owes.
const LIVE = `void = 0 AND coalesce(cheque_status,'') <> 'bounced'`;
const PENDING = `(method = 'cheque' AND cheque_status IN ('in_hand','deposited')) pending`;

export async function customerLedgers(env: AppEnv, only?: string) {
  const w = (col: string) => (only ? ` AND ${col} = ?1` : ''), a = only ? [only] : [];
  const [parties, bills, pays] = await Promise.all([
    all(env, `SELECT id, opening_cents FROM customers WHERE 1=1${w('id')}`, ...a),
    all(env, `SELECT id, customer_id party, date, due_date, total_cents total FROM invoices WHERE void = 0${w('customer_id')}`, ...a),
    all(env, `SELECT customer_id party, invoice_id, amount_cents amount, ${PENDING} FROM payments WHERE direction = 'in' AND ${LIVE}${w('customer_id')}`, ...a),
  ]);
  return build(parties, bills, pays);
}
export async function supplierLedgers(env: AppEnv, only?: string) {
  const w = (col: string) => (only ? ` AND ${col} = ?1` : ''), a = only ? [only] : [];
  const [parties, bills, pays] = await Promise.all([
    all(env, `SELECT id, opening_cents FROM suppliers WHERE 1=1${w('id')}`, ...a),
    all(env, `SELECT id, supplier_id party, date, NULL due_date, amount_cents total FROM supplier_bills WHERE void = 0${w('supplier_id')}`, ...a),
    all(env, `SELECT supplier_id party, NULL invoice_id, amount_cents amount, ${PENDING} FROM payments WHERE direction = 'out' AND ${LIVE}${w('supplier_id')}`, ...a),
  ]);
  return build(parties, bills, pays);
}

/**
 * The same sums as settle() in shared/calc.ts, worked out by the database for every customer at once, so that
 * years of bills never have to be sent to the server. test/ledger.test.ts checks that both always agree.
 * Gives a table "left_on": every live bill with what is still to be paid on it, and "sums": one row for each customer.
 */
export const SUMS = `
  bill AS MATERIALIZED (SELECT i.id, i.customer_id party, i.date, i.due_date, i.total_cents total, i.total_cents - min(i.total_cents, coalesce(n.amount, 0)) rest
    FROM invoices i LEFT JOIN (SELECT invoice_id, customer_id, sum(amount_cents) amount FROM payments WHERE invoice_id IS NOT NULL AND direction = 'in' AND ${LIVE} GROUP BY invoice_id, customer_id) n
      ON n.invoice_id = i.id AND n.customer_id = i.customer_id WHERE i.void = 0),
  got AS MATERIALIZED (SELECT party, sum(amount) amount, sum(CASE WHEN pending THEN amount ELSE 0 END) pending FROM (SELECT customer_id party, amount_cents amount, ${PENDING} FROM payments WHERE direction = 'in' AND ${LIVE}) GROUP BY party),
  bills AS MATERIALIZED (SELECT party, sum(total) billed, sum(total - rest) named, max(date) last FROM bill GROUP BY party),
  sums AS MATERIALIZED (SELECT c.id, c.name, c.opening_cents + coalesce(b.billed, 0) - coalesce(g.amount, 0) balance, coalesce(g.pending, 0) pending, coalesce(b.billed, 0) billed, coalesce(b.last, '') last,
    max(0, max(0, -c.opening_cents) + coalesce(g.amount, 0) - coalesce(b.named, 0) - max(0, c.opening_cents)) pool
    FROM customers c LEFT JOIN bills b ON b.party = c.id LEFT JOIN got g ON g.party = c.id),
  queue AS (SELECT *, sum(rest) OVER (PARTITION BY party ORDER BY date, id) - rest before FROM bill),
  left_on AS (SELECT q.id, q.party, q.due_date, q.total, q.rest - min(q.rest, max(0, s.pool - q.before)) due FROM queue q CROSS JOIN sums s ON s.id = q.party)`;
export interface Sum { id: string; name: string; balance: number; pending: number; billed: number; last: string; overdue: number; late: number }
export const customerSums = (env: AppEnv, now: string) => all<Sum>(env, `WITH ${SUMS},
  late AS (SELECT party, sum(due) overdue, count(*) late FROM left_on WHERE due > 0 AND due_date < ?1 GROUP BY party)
  SELECT s.id, s.name, s.balance, s.pending, s.billed, s.last, coalesce(l.overdue, 0) overdue, coalesce(l.late, 0) late FROM sums s LEFT JOIN late l ON l.party = s.id`, now);
