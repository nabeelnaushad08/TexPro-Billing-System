import { type AppEnv, all, stmt } from './lib';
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
    all(env, `SELECT supplier_id party, NULL invoice_id, amount_cents amount, ${PENDING} FROM payments WHERE supplier_id > '' AND direction = 'out' AND ${LIVE}${w('supplier_id')}`, ...a),
  ]);
  return build(parties, bills, pays);
}

/**
 * The same sums as settle() in shared/calc.ts, worked out by the database for the customers in "dirty", whose stored
 * totals were thrown away because something changed. test/stored.test.ts checks that both always agree.
 * One command does all of it, so nothing can be saved halfway through.
 */
const FILL = `INSERT OR REPLACE INTO customer_sums (customer_id, balance, pending, billed, last, dues)
  WITH dirty AS MATERIALIZED (SELECT id, opening_cents opening FROM customers WHERE id IN (SELECT value FROM json_each(?))),
  pay AS MATERIALIZED (SELECT customer_id party, invoice_id, amount_cents amount, ${PENDING} FROM payments WHERE customer_id IN (SELECT id FROM dirty) AND direction = 'in' AND ${LIVE}),
  bill AS MATERIALIZED (SELECT i.id, i.customer_id party, i.date, i.due_date, i.total_cents total, i.total_cents - min(i.total_cents, coalesce(n.amount, 0)) rest
    FROM invoices i LEFT JOIN (SELECT invoice_id, party, sum(amount) amount FROM pay WHERE invoice_id IS NOT NULL GROUP BY invoice_id, party) n
      ON n.invoice_id = i.id AND n.party = i.customer_id WHERE i.customer_id IN (SELECT id FROM dirty) AND i.void = 0),
  got AS MATERIALIZED (SELECT party, sum(amount) amount, sum(CASE WHEN pending THEN amount ELSE 0 END) pending FROM pay GROUP BY party),
  bills AS MATERIALIZED (SELECT party, sum(total) billed, sum(total - rest) named, max(date) last FROM bill GROUP BY party),
  sums AS MATERIALIZED (SELECT d.id, d.opening + coalesce(b.billed, 0) - coalesce(g.amount, 0) balance, coalesce(g.pending, 0) pending, coalesce(b.billed, 0) billed, coalesce(b.last, '') last,
    max(0, max(0, -d.opening) + coalesce(g.amount, 0) - coalesce(b.named, 0) - max(0, d.opening)) pool
    FROM dirty d LEFT JOIN bills b ON b.party = d.id LEFT JOIN got g ON g.party = d.id),
  queue AS (SELECT *, sum(rest) OVER (PARTITION BY party ORDER BY date, id) - rest before FROM bill),
  dues AS MATERIALIZED (SELECT party, json_group_array(json_array(id, due_date, due)) list FROM
    (SELECT q.id, q.party, q.due_date, q.rest - min(q.rest, max(0, s.pool - q.before)) due FROM queue q CROSS JOIN sums s ON s.id = q.party) WHERE due > 0 GROUP BY party)
  SELECT s.id, s.balance, s.pending, s.billed, s.last, coalesce(d.list, '[]') FROM sums s LEFT JOIN dues d ON d.party = s.id`;
const READ = 'SELECT c.id, c.name, s.balance, s.pending, s.billed, s.last, s.dues FROM customers c LEFT JOIN customer_sums s ON s.customer_id = c.id';
export interface Sum { id: string; name: string; balance: number; pending: number; billed: number; last: string; overdue: number; late: number; dues: [bill: string, due: string | null, left: number][] }

/** What every customer owes, from the stored totals. Those that changed since are worked out first. */
export async function customerSums(env: AppEnv, now: string): Promise<Sum[]> {
  const rows = await all(env, READ), gone = JSON.stringify(rows.filter((r) => r.dues === null).map((r) => r.id));
  // Together in one transaction, so a save by someone else comes before both or after both.
  const again = gone === '[]' ? [] : (await env.DB.batch<any>([stmt(env, FILL, gone), stmt(env, `${READ} WHERE c.id IN (SELECT value FROM json_each(?))`, gone)]))[1].results;
  const fresh = new Map(again.map((r) => [r.id, r]));
  return rows.map((r) => fresh.get(r.id) ?? r).filter((r) => r.dues !== null).map((r) => {
    const dues = JSON.parse(r.dues) as Sum['dues'], late = dues.filter(([, d]) => d && d < now);
    return { ...r, dues, overdue: late.reduce((a, d) => a + d[2], 0), late: late.length };
  });
}
