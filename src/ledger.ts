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
