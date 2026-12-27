// The database's sums for what customers owe must always equal settle(), which the bill and customer pages use.
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import { settle } from '../shared/calc';
import { SUMS, customerSums } from '../src/ledger';

let s = 11; const rnd = (n: number) => (s = (s * 48271) % 2147483647) % n;
test('customer sums from the database equal settle()', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE customers (id TEXT, name TEXT, opening_cents INT); CREATE TABLE invoices (id TEXT, customer_id TEXT, date TEXT, due_date TEXT, total_cents INT, void INT);
    CREATE TABLE payments (customer_id TEXT, invoice_id TEXT, amount_cents INT, method TEXT, cheque_status TEXT, direction TEXT, void INT)`);
  const day = () => `2026-0${1 + rnd(9)}-1${rnd(10)}`, want: any[] = [], left = new Map<string, number>(), now = '2026-06-01';
  for (let c = 0; c < 400; c++) {
    const id = 'c' + c, opening = [0, 0, rnd(5000), -rnd(5000)][rnd(4)], bills: any[] = [], pays: any[] = [];
    db.prepare('INSERT INTO customers VALUES (?,?,?)').run(id, 'n' + c, opening);
    for (let i = rnd(7); i > 0; i--) { const b = { id: `${id}b${i}`, date: day(), due_date: rnd(3) ? day() : null, total: rnd(5) ? rnd(4000) : 0, void: rnd(6) ? 0 : 1 }; db.prepare('INSERT INTO invoices VALUES (?,?,?,?,?,?)').run(b.id, id, b.date, b.due_date, b.total, b.void); bills.push(b); }
    for (let i = rnd(7); i > 0; i--) {
      const st = ['in_hand', 'deposited', 'cleared', 'bounced', null][rnd(5)], p = { invoice_id: bills.length && rnd(2) ? bills[rnd(bills.length)].id : null, amount: 1 + rnd(4000), pending: st === 'in_hand' || st === 'deposited' }, gone = rnd(6) ? 0 : 1;
      db.prepare('INSERT INTO payments VALUES (?,?,?,?,?,?,?)').run(id, p.invoice_id, p.amount, st ? 'cheque' : 'cash', st, 'in', gone); if (!gone && st !== 'bounced') pays.push(p);
    }
    const live = bills.filter((b) => !b.void), x = settle(opening, live, pays), late = live.filter((b) => b.due_date && b.due_date < now && x.paid.get(b.id)! < b.total);
    live.forEach((b) => left.set(b.id, b.total - x.paid.get(b.id)!));
    want.push({ id, name: 'n' + c, balance: x.balance, pending: x.pending, billed: x.billed, last: live.reduce((a, b) => (b.date > a ? b.date : a), ''), overdue: late.reduce((a, b) => a + b.total - x.paid.get(b.id)!, 0), late: late.length });
  }
  const env: any = { DB: { prepare: (sql: string) => ({ bind: (...a: any[]) => ({ all: async () => ({ results: db.prepare(sql.replaceAll('?1', '?')).all(...a) }) }) }) } };
  const plain = (r: any[]) => r.map((x) => ({ ...x })).sort((a, b) => a.id.localeCompare(b.id));
  expect(plain(await customerSums(env, now))).toEqual(plain(want));
  expect(new Map(db.prepare(`WITH ${SUMS} SELECT id, due FROM left_on`).all().map((x: any) => [x.id, x.due]))).toEqual(left);
  expect(want.some((x) => x.late > 1)).toBe(true);
});
