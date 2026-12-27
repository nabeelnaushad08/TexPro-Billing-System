// The stored totals (migration 0013) must always equal the sums of the real bills, payments and stock moves,
// whatever is added, changed, cancelled, returned, moved to another customer or deleted, and in whatever order.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { expect, test } from 'vitest';
import { customerLedgers, customerSums } from '../src/ledger';

let s = 11; const rnd = (n: number) => (s = (s * 48271) % 2147483647) % n, pick = <T,>(l: T[]) => l[rnd(l.length)];
function setup() {
  const db = new DatabaseSync(':memory:');
  for (const f of fs.readdirSync('migrations').filter((x) => x.endsWith('.sql')).sort()) db.exec(fs.readFileSync('migrations/' + f, 'utf8'));
  db.exec('PRAGMA foreign_keys = OFF');
  const prepare = (sql: string) => { const st = (a: any[]) => ({ bind: (...b: any[]) => st(b), all: async () => ({ results: run(sql, a) }), sql, a }); return st([]); };
  const run = (sql: string, a: any[]) => (/\?1/.test(sql) ? db.prepare(sql.replaceAll('?1', ':p')).all({ p: a[0] }) : db.prepare(sql).all(...a)).map((x: any) => ({ ...x }));
  return { db, env: { DB: { prepare, batch: async (l: any[]) => l.map((x) => ({ results: run(x.sql, x.a) })) } } as any };
}
const day = () => `2026-0${1 + rnd(9)}-1${rnd(10)}`, now = '2026-06-01';

test('what customers owe never drifts from the bills and payments', async () => {
  const { db, env } = setup(), q = (sql: string, ...a: any[]) => db.prepare(sql).run(...a), bills: string[] = [], pays: string[] = []; let n = 0, late = 0;
  const custs = Array.from({ length: 25 }, (_, i) => 'c' + i); custs.forEach((c) => q('INSERT INTO customers (id, name, opening_cents) VALUES (?,?,?)', c, c, [0, 0, rnd(5000), -rnd(5000)][rnd(4)]));
  const ops: (() => void)[] = [
    () => { const id = 'b' + ++n; bills.push(id); q(`INSERT INTO invoices (id, number, type_key, title, show_company, customer_id, date, due_date, discount_mode, discount_show, gross_cents, discount_cents, total_cents) SELECT :i,:i,'company','I',1,:c,:d,:u,'percent','full',:t,0,:t`, { i: id, c: pick(custs), d: day(), u: rnd(3) ? day() : null, t: rnd(5) ? rnd(4000) : 0 }); },
    () => { const id = 'p' + ++n, cheque = rnd(2), b: any = bills.length && rnd(2) ? db.prepare('SELECT id, customer_id FROM invoices WHERE id = ?').get(pick(bills)) : null; pays.push(id);
      q(`INSERT INTO payments (id, number, direction, customer_id, invoice_id, date, method, amount_cents, cheque_no, cheque_date, cheque_status) VALUES (?,?,'in',?,?,?,?,?,?,?,?)`, id, id, b?.customer_id ?? pick(custs), b?.id ?? null, day(), cheque ? 'cheque' : pick(['cash', 'bank', 'return']), 1 + rnd(4000), cheque ? '1' : null, cheque ? day() : null, cheque ? pick(['in_hand', 'deposited', 'cleared', 'bounced']) : null); },
    () => bills.length && q('UPDATE invoices SET gross_cents = :t, discount_cents = 0, total_cents = :t, date = :d, due_date = :u WHERE id = :i', { t: rnd(5000), d: day(), u: rnd(3) ? day() : null, i: pick(bills) }),
    () => bills.length && q('UPDATE invoices SET void = 1 WHERE id = ?', pick(bills)),
    () => { if (!bills.length) return; const b = pick(bills), to = pick(custs); q('UPDATE invoices SET customer_id = ? WHERE id = ?', to, b); if (rnd(2)) q('UPDATE payments SET customer_id = ? WHERE invoice_id = ?', to, b); else q('UPDATE payments SET invoice_id = NULL WHERE invoice_id = ?', b); },
    () => pays.length && q('UPDATE payments SET void = 1 WHERE id = ?', pick(pays)),
    () => pays.length && q(`UPDATE payments SET cheque_status = ? WHERE id = ? AND method = 'cheque'`, pick(['in_hand', 'deposited', 'cleared', 'bounced']), pick(pays)),
    () => q('UPDATE customers SET opening_cents = ? WHERE id = ?', rnd(9000) - 4000, pick(custs)),
    () => rnd(4) || (pays.length && q('DELETE FROM payments WHERE id = ?', pick(pays))),
    () => { if (rnd(4)) return; const id = 'new' + ++n; custs.push(id); q('INSERT INTO customers (id, name, opening_cents) VALUES (?,?,?)', id, id, rnd(100)); },
  ];
  for (let round = 0; round < 400; round++) {
    for (let k = 1 + rnd(4); k > 0; k--) pick(ops)();
    const stored = new Map((await customerSums(env, now)).map((x) => [x.id, x])), real = await customerLedgers(env);
    expect(stored.size).toBe(custs.length);
    for (const [id, l] of real) {
      const x = stored.get(id)!, open = l.bills.map((b) => [b.id, b.due_date ?? null, b.total - l.paid.get(b.id)!] as const).filter((d) => d[2] > 0), over = open.filter((d) => d[1] && d[1] < now);
      expect({ balance: x.balance, pending: x.pending, billed: x.billed, last: x.last, late: x.late, overdue: x.overdue, dues: [...x.dues].sort() }, `round ${round}, ${id}`).toEqual({ balance: l.balance, pending: l.pending, billed: l.billed, last: l.bills.reduce((a, b) => (b.date > a ? b.date : a), ''), late: over.length, overdue: over.reduce((a, d) => a + d[2], 0), dues: open.map((d) => [...d]).sort() });
      late += over.length;
    }
  }
  expect(late).toBeGreaterThan(100);
});

test('stock levels never drift from the stock moves and counts', () => {
  const { db } = setup(), ids = ['x', 'y'], box = () => [pick(ids), 'r' + rnd(3), 'c' + rnd(3)];
  for (const p of ids) db.prepare(`INSERT INTO products (id, name, layout, unit_key) VALUES (?, ?, '{}', 'doz')`).run(p, p);
  for (let i = 0; i < 1500; i++) {
    const k = rnd(12);
    if (k < 8) db.prepare(`INSERT INTO stock_moves (product_id, row_id, col_id, pcs, reason, date) VALUES (?,?,?,?,'sale','2026-01-01')`).run(...(box() as [string, string, string]), rnd(200) - 100);
    else if (k === 8) db.prepare(`INSERT INTO stock_counts (id, product_id, row_id, col_id, was, counted, reason, user_name, at) VALUES (?,?,?,?,0,0,'x','x',?)`).run('k' + i, ...(box() as [string, string, string]), day());
    else if (k === 9) db.exec('UPDATE stock_moves SET pcs = pcs + 5 WHERE rowid = (SELECT rowid FROM stock_moves ORDER BY rowid DESC LIMIT 1)');
    else if (k === 10) db.exec(`UPDATE stock_moves SET row_id = 'r9' WHERE rowid = (SELECT min(rowid) FROM stock_moves)`);
    else db.exec('DELETE FROM stock_moves WHERE rowid = (SELECT min(rowid) FROM stock_moves)');
    if (i % 25) continue;
    const want = db.prepare('SELECT product_id p, r, c, sum(pcs) pcs, max(at) at FROM (SELECT product_id, row_id r, col_id c, pcs, NULL at FROM stock_moves UNION ALL SELECT product_id, row_id, col_id, 0, at FROM stock_counts) GROUP BY 1,2,3 HAVING sum(pcs) <> 0 OR max(at) IS NOT NULL ORDER BY 1,2,3').all();
    expect(db.prepare('SELECT product_id p, row_id r, col_id c, pcs, counted_at at FROM stock_levels WHERE pcs <> 0 OR counted_at IS NOT NULL ORDER BY 1,2,3').all()).toEqual(want);
  }
});
