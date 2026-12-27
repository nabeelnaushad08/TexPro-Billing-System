// Fills a throwaway local database with invented records, to measure speed with several years of work in it.
// node test/seed.mjs <folder used with --persist-to> [orders]
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
const [dir, count = '8000'] = process.argv.slice(2), N = Number(count);
if (!dir?.includes('.wrangler')) throw new Error('Give the .wrangler test folder');
const d1 = path.join(dir, 'v3/d1/miniflare-D1DatabaseObject'), file = fs.readdirSync(d1).filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')[0];
const db = new DatabaseSync(path.join(d1, file));
let s = 7; const rnd = (n) => (s = (s * 48271) % 2147483647) % n, day = (back) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
const prods = db.prepare('SELECT id, name, layout FROM products').all().map((p) => ({ ...p, l: JSON.parse(p.layout) }));
const q = (sql) => { const st = db.prepare(sql); return (...a) => st.run(...a); };
db.exec('BEGIN');
const cust = q('INSERT INTO customers (id,name,town,phone,credit_days) VALUES (?,?,?,?,30)'), ord = q(`INSERT INTO orders (id,number,kind,customer_id,date,due_date,status) VALUES (?,?,'customer',?,?,?,?)`),
  sh = q('INSERT INTO order_sheets (id,order_id,product_id,title,layout,unit_label,unit_pcs,sort) VALUES (?,?,?,?,?,?,12,?)'), cell = q('INSERT INTO order_cells VALUES (?,?,?,?,?)'),
  inv = q(`INSERT INTO invoices (id,number,type_key,title,show_company,customer_id,order_id,date,due_date,discount_mode,discount_show,gross_cents,discount_cents,total_cents) VALUES (?,?,'company','INVOICE',1,?,?,?,?,'percent','full',?,0,?)`),
  line = q('INSERT INTO invoice_lines (id,invoice_id,sort,sheet_id,product_id,row_group,col_group,description,unit_label,unit_pcs,pcs,rate_cents,amount_cents,net_cents,cost_cents) VALUES (?,?,?,?,?,?,?,?,?,12,?,?,?,?,?)'),
  ish = q('INSERT INTO invoice_sheets VALUES (?,?)'), pay = q(`INSERT INTO payments (id,number,direction,customer_id,date,method,amount_cents) VALUES (?,?,'in',?,?,'cash',?)`), mv = q(`INSERT INTO stock_moves (product_id,row_id,col_id,pcs,reason,ref_id,date) VALUES (?,?,?,?,'sale',?,?)`),
  aud = q('INSERT INTO audit (user_name,action,detail,ref_id,at) VALUES (?,?,?,?,?)');
for (let i = 0; i < 300; i++) cust('sc' + i, `Sample Shop ${i}`, 'Town ' + (i % 25), '0110000' + i);
for (let i = 0; i < N; i++) {
  const back = Math.floor(((N - i) / N) * 1000), c = 'sc' + rnd(300), o = 'so' + i, open = i > N - 40;
  ord(o, 'S-' + i, c, day(back), day(back - 3), open ? 'open' : 'delivered');
  let total = 0; const lines = [];
  for (let k = 0; k < 2; k++) {
    const p = prods[rnd(prods.length)], id = `${o}-${k}`; sh(id, o, p.id, p.name, p.layout, 'Doz', k);
    const seen = new Set();
    for (let x = 0; x < 9; x++) { const r = p.l.rows[rnd(p.l.rows.length)], cc = p.l.cols[rnd(p.l.cols.length)]; if (r.blank || seen.has(r.id + cc.id)) continue; seen.add(r.id + cc.id); const pcs = 12 * (1 + rnd(9)); cell(id, r.id, cc.id, pcs, open ? null : pcs); if (!open) mv(p.id, r.id, cc.id, -pcs, 'si' + i, day(back)); }
    for (let x = 0; x < 2; x++) { const pcs = 12 * (1 + rnd(20)), rate = 100 * (100 + rnd(150)); total += pcs * rate; lines.push([`${id}l${x}`, 'si' + i, k * 2 + x, rnd(10) ? id : null, p.id, p.l.rowGroups[0].id, p.l.colGroups[0].id, p.name, 'Doz', pcs, rate, pcs * rate, pcs * rate, rate - 2000]); }
  }
  if (!open) { inv('si' + i, 'SI-' + i, c, o, day(back), day(back - 30), total, total); lines.forEach((l) => line(...l)); ish(`${o}-0`, 'si' + i); ish(`${o}-1`, 'si' + i); if (rnd(10) < 9) pay('sp' + i, 'SR-' + i, c, day(Math.max(0, back - 20)), total); }
  for (let k = 0; k < 4; k++) aud('Sample', 'Changed order', '', o, day(back) + 'T06:00:00.000Z');
}
// Things a later version may add, so the backup test covers them: pictures, and a table with many columns.
if (process.argv[4] === 'extra') {
  db.exec(`CREATE TABLE zz_files (id TEXT PRIMARY KEY, data BLOB, small BLOB, note TEXT); CREATE TABLE zz_wide (${Array.from({ length: 60 }, (_, i) => 'c' + i).join(', ')})`);
  const pic = q('INSERT INTO zz_files VALUES (?,?,?,?)'), wide = db.prepare(`INSERT INTO zz_wide VALUES (${'?,'.repeat(60).slice(0, -1)})`);
  [0, 1, 29_999, 30_000, 30_001, 250_000, 700_000].forEach((n, i) => pic('p' + i, Uint8Array.from({ length: n }, () => rnd(256)), Uint8Array.from({ length: Math.min(n, 40_000) }, () => rnd(256)), i % 2 ? null : "රූපය😀'".repeat(1 + i * 1200)));
  // Campaign pictures (flyers), kept as base64 text: small, and as large as the server takes.
  for (const n of [900, 90_000, 1_400_000]) q('INSERT INTO media (id, mime, data) VALUES (?,?,?)')('m' + n, 'image/jpeg', Buffer.from(Uint8Array.from({ length: (n / 4) * 3 }, () => rnd(256))).toString('base64'));
  for (let i = 0; i < 50; i++) wide.run(...Array.from({ length: 60 }, (_, k) => [null, i * k, i / 7, "o'k " + k, ''][k % 5]));
}
db.exec('COMMIT'); db.close(); console.log('seeded', N, 'orders,', Math.round(fs.statSync(path.join(d1, file)).size / 1e6), 'MB (before the log is folded in)');
