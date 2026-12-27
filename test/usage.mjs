// Counts the rows that a busy day reads and writes, and fails if it comes near Cloudflare's free daily limits:
// 5,000,000 rows read and 100,000 written. node test/run.mjs usage   (runs on 8,000 invented orders, only on this computer)
// It also checks that nobody is ever shown an old answer, and that balances are right after many people save at once.
import assert from 'node:assert/strict';
const base = process.argv[2], uid = () => crypto.randomUUID(), K = 'a'.repeat(64), T = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
const client = () => {
  let cookie = ''; const marks = {};
  const go = async (method, path, body, fresh = false) => {
    const r = await fetch(base + '/api/' + path, { method, headers: { cookie, ...(marks[path] && !fresh ? { 'x-mark': marks[path] } : {}), 'x-why': '1', ...(method === 'GET' ? {} : { origin: base, 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const s = r.headers.get('set-cookie'); if (s) cookie = s.split(';')[0]; if (r.headers.get('x-mark')) marks[path] = r.headers.get('x-mark');
    const t = await r.text(); return { status: r.status, rows: JSON.parse(r.headers.get('x-rows')), by: r.headers.get('x-by'), data: t && r.status !== 204 ? JSON.parse(t) : null };
  };
  const ok = async (...a) => { const r = await go(...a); assert(r.status === 200 || r.status === 204, `${a[0]} ${a[1]} ${r.status}: ${JSON.stringify(r.data)}`); return r; };
  return { go, ok };
};
const a = client(); await a.ok('POST', 'setup', { code: 'test-code', username: 'boss', name: 'Boss', key: K });
await a.ok('PUT', `users/${uid()}`, { username: 'staff', name: 'Staff', role: 'manager', changes: {}, key: K }); const b = client(); await b.ok('POST', 'login', { username: 'staff', key: K });
const boot = (await a.ok('GET', 'bootstrap')).data; await a.ok('GET', 'dashboard'); // the first visit after the update works out every total once
const P = boot.products.find((p) => p.id === 'senorita'), boxes = P.layout.rows.filter((r) => !r.blank).flatMap((r) => P.layout.cols.map((c) => ({ r: r.id, c: c.id }))).slice(0, 25);
await a.ok('POST', 'stock/senorita/count', { cells: boxes.map((x) => ({ ...x, pcs: 100000 })), reason: 'Test' });

const cost = {}, note = (k, r) => { const c = (cost[k] ??= { n: 0, read: 0, written: 0 }); c.n++; c.read += r.rows[0]; c.written += r.rows[1]; if (process.env.WHY && r.rows[0] > 900) console.log(k, r.rows, JSON.parse(decodeURIComponent(r.by)).map(([q, n]) => '\n      ' + n + ' ' + q.slice(0, 100)).join('')); return r.data; };
// One order from start to paid, with every page the staff open on the way.
const visit = async (who, paths) => { for (const p of paths) note('pages', await who.ok('GET', p)); };
const cust = 'sc7';
for (let i = 0; i < 3; i++) {
  const sheets = [0, 1].map((k) => ({ id: uid(), product_id: P.id, title: P.name, layout: P.layout, unit_label: 'Doz', unit_pcs: 12, cells: boxes.map((x) => ({ ...x, o: 24, s: null })) })), oid = uid(), body = { kind: 'customer', customer_id: cust, date: T, due_date: T, notes: '', status: 'open', sheets };
  await visit(b, ['orders?kind=customer&open=1', `customers/${cust}/prices`]);
  let o = note('save order', await b.ok('PUT', `orders/${oid}`, body)); await visit(b, ['bootstrap', `orders/${oid}`]);
  await visit(a, ['orders?kind=customer&open=1', `orders/${oid}`, 'stock']); for (const s of sheets) for (const c of s.cells) c.s = 24;
  o = note('check order', await a.ok('PUT', `orders/${oid}`, { ...body, status: 'checked', version: o.version }));
  await visit(a, ['invoices', `customers/${cust}/prices`, `customers/${cust}`, 'stock']);
  const g = {}; for (const s of sheets) for (const c of s.cells) { const rg = P.layout.rows.find((r) => r.id === c.r).group, cg = P.layout.cols.find((x) => x.id === c.c).group, k = [s.id, rg, cg].join(); (g[k] ??= { sheet_id: s.id, product_id: P.id, row_group: rg, col_group: cg, description: 'x', unit_label: 'Doz', unit_pcs: 12, pcs: 0, rate_cents: 12000, discountable: 1 }).pcs += 24; }
  const lines = Object.values(g), total = lines.reduce((x, l) => x + l.pcs * l.rate_cents, 0), iid = uid();
  const inv = note('make bill', await a.ok('PUT', `invoices/${iid}`, { type_key: 'company', title: 'INVOICE', show_company: 1, customer_id: cust, order_id: oid, sheet_ids: sheets.map((s) => s.id), date: T, due_date: T, discount_mode: 'percent', discount_value: 0, discount_show: 'full', notes: '', lines, expect_total: total }));
  await visit(a, ['bootstrap', `invoices/${iid}`, `activity?ref=${iid}`]);
  await visit(b, ['deliveries', `orders/${oid}/deliveries`]); note('delivered', await b.ok('POST', `orders/${oid}/status`, { status: 'delivered', version: (await b.ok('GET', `orders/${oid}`)).data.version })); await visit(b, ['orders?kind=customer&open=1', 'deliveries']);
  await visit(a, ['payments', 'payments?method=cheque', 'customers/balances']);
  note('payment', await a.ok('PUT', `payments/${uid()}`, { direction: 'in', customer_id: cust, invoice_id: iid, date: T, method: 'cash', amount_cents: inv.total_cents, cheque_no: '', bank: '', cheque_date: null, notes: '' })); await visit(a, ['bootstrap', `invoices/${iid}`]);
  for (const q of ['Sample Shop', inv.number, inv.number.slice(-3)]) note('search', await a.ok('GET', 'search?q=' + encodeURIComponent(q)));
  note('home after a save', await a.ok('GET', 'dashboard')); note('home already worked out', await b.ok('GET', 'dashboard')); note('bell already worked out', await b.ok('GET', 'alerts'));
  for (const w of [a, b]) { const r = await w.ok('GET', 'dashboard'); assert.equal(r.status, 204); note('nothing changed', r); }
}
for (const p of [`reports?from=${T.slice(0, 8)}01&to=${T}`, `reports/profit?from=${T.slice(0, 8)}01&to=${T}`]) note('report', await a.ok('GET', p));
// Labeling: a person with a year of finished batches gets one more, sends it back in two parts, and is paid.
const wid = uid(), lw = client(); await a.ok('PUT', `users/${wid}`, { username: 'labeler', name: 'Labeler', role: 'labeling', changes: {}, key: K }); await lw.ok('POST', 'login', { username: 'labeler', key: K });
const pages = async () => { for (const p of ['labeling', `labeling/workers/${wid}`]) note('labeling', await a.ok('GET', p)); note('labeling', await lw.ok('GET', 'labeling/mine')); };
for (let i = 0; i < 61; i++) {
  const d = new Date(Date.parse(T) - (60 - i) * 6 * 864e5).toISOString().slice(0, 10), bid = uid(), rec = (x) => a.ok('PUT', `labeling/receipts/${uid()}`, { worker_id: wid, date: d, notes: '', lines: x }), give = await a.ok('PUT', `labeling/batches/${bid}`, { worker_id: wid, date: d, notes: '', materials: [{ name: 'Tags', qty: 5 }], lines: boxes.slice(0, 12).map((x) => ({ product_id: P.id, ...x, pcs: 24 })) });
  const ls = (await a.ok('GET', `labeling/workers/${wid}?month=${d.slice(0, 7)}`, undefined, true)).data.batches.find((x) => x.id === bid).lines, last = i === 60; if (last) { note('labeling', give); await pages(); }
  for (const pcs of last ? [12, 12] : [24]) { const x = await rec(ls.map((l) => ({ line_id: l.id, pcs }))); if (last) { note('labeling', x); await pages(); } }
  if (i % 5 === 0) { const x = await a.ok('PUT', `labeling/payments/${uid()}`, { worker_id: wid, upto: d, date: d, rate_cents: 6000, notes: '', expect_total: (i ? 5 : 1) * 24 * 6000 }); if (last) { note('labeling', x); await pages(); } }
}
const back = await fetch(base + '/api/health?cron=*+*+*+*+*'); note('every minute', { rows: JSON.parse(back.headers.get('x-rows')) });
// Reminders to the owners: every five minutes, with a full look after somebody saved something.
const how = Object.fromEntries(['cheques', 'pay', 'collect', 'orders', 'stock', 'other'].map((k) => [k, 'now']));
await a.ok('PUT', 'owner-alerts', { on: true, people: [{ name: 'Owner', phone: '+94770000001', email: '' }], how, times: ['08:00'], day: '19:00', from: '00:01', to: '23:58' });
const noon = Date.parse(T + 'T06:30:00Z'), five = async (k, at) => { const r = await fetch(base + '/api/health?cron=*+*+*+*+*&at=' + at, { headers: { 'x-why': '1' } }); note(k, { rows: JSON.parse(r.headers.get('x-rows')), by: r.headers.get('x-by') }); };
await five('reminders, first', noon); await five('reminders, quiet', noon + 3e5);
await a.ok('PUT', `payments/${uid()}`, { direction: 'in', customer_id: 'sc30', invoice_id: null, date: T, method: 'cash', amount_cents: 100, cheque_no: '', bank: '', cheque_date: null, notes: '' }); await five('reminders, after a save', noon + 12e5);
console.log('ok 1 a full order, with every page on the way');

// Many saving at once, while others look. Afterwards every total must equal the customer's own page, which adds up the real records.
const three = ['sc11', 'sc12', 'sc13'], bills = [];
await Promise.all(Array.from({ length: 24 }, async (_, i) => {
  const c = three[i % 3], iid = uid(), line = { sheet_id: null, product_id: null, row_group: null, col_group: null, description: 'x', unit_label: 'Pcs', unit_pcs: 1, pcs: 10 + i, rate_cents: 100, discountable: 0 }, w = i % 2 ? a : b;
  const body = { type_key: 'company', title: 'INVOICE', show_company: 1, customer_id: c, order_id: null, sheet_ids: [], date: T, due_date: '2026-01-01', discount_mode: 'percent', discount_value: 0, discount_show: 'full', notes: '', lines: [line], expect_total: line.pcs * 100 };
  const x = await w.ok('PUT', `invoices/${iid}`, body); bills.push(iid); await w.ok('GET', ['dashboard', 'invoices', 'customers/balances'][i % 3], undefined, true);
  if (i % 4 === 0) await w.ok('POST', `invoices/${iid}/void`, { reason: 'x' });
  else if (i % 4 === 1) await w.ok('PUT', `invoices/${iid}`, { ...body, version: x.data.version, customer_id: three[(i + 1) % 3], lines: [{ ...line, id: x.data.lines[0].id, pcs: 5 }], expect_total: 500, reason: 'x' });
  else { const pid = uid(); await w.ok('PUT', `payments/${pid}`, { direction: 'in', customer_id: c, invoice_id: i % 3 ? iid : null, date: T, method: i % 4 === 2 ? 'cheque' : 'return', amount_cents: 700, cheque_no: '9' + i, bank: '', cheque_date: T, notes: '', no_goods: true }); if (i % 8 === 2) await w.ok('POST', `payments/${pid}/cheque`, { status: 'bounced' }); if (i % 8 === 3) await w.ok('POST', `payments/${pid}/void`, { reason: 'x' }); }
}));
const bal = new Map((await a.ok('GET', 'customers/balances', undefined, true)).data.map((x) => [x.id, x])), list = (await a.ok('GET', 'invoices?all=1')).data;
for (const c of [...three, cust, 'sc1', 'sc2']) {
  const d = (await a.ok('GET', `customers/${c}`)).data, x = bal.get(c); assert.deepEqual([x.balance, x.pending, x.billed], [d.balance, d.pending, d.billed], c);
  for (const i of d.invoices) { const y = list.find((z) => z.id === i.id); if (y) assert.equal(y.paid_cents, i.void ? 0 : i.paid_cents, i.number); }
}
// Each save is seen by the other person straight away, although their answer was "nothing changed" a moment before.
for (let i = 1; i <= 3; i++) {
  const before = (await b.ok('GET', 'customers/balances', undefined, true)).data.find((x) => x.id === 'sc20').balance; assert.equal((await b.go('GET', 'customers/balances')).status, 204);
  await a.ok('PUT', `payments/${uid()}`, { direction: 'in', customer_id: 'sc20', invoice_id: null, date: T, method: 'cash', amount_cents: 100 * i, cheque_no: '', bank: '', cheque_date: null, notes: '' });
  const r = await b.go('GET', 'customers/balances'); assert.equal(r.status, 200); assert.equal(r.data.find((x) => x.id === 'sc20').balance, before - 100 * i);
}
console.log('ok 2 totals are right after 24 people saved at once, and nobody sees an old answer');

// The busy day: 60 orders from start to paid, 10 people signed in for 10 hours, 4 home pages always open, 200 searches, 30 reports.
const per = (k) => [cost[k].read / cost[k].n, cost[k].written / cost[k].n], day = { read: 0, written: 0 }, rows = [];
const add = (what, times, k, scale = 1) => { const [r, w] = per(k), x = [Math.round(r * times * scale), Math.round(w * times * scale)]; day.read += x[0]; day.written += x[1]; rows.push([what, times, ...x]); };
const ORDERS = 60, saves = ORDERS * 5, polls = 10 * 60 * 4 + 10 * 30 * 10;
for (const k of ['save order', 'check order', 'make bill', 'delivered', 'payment']) add(k, ORDERS, k);
add('pages opened while working', ORDERS * (cost.pages.n / 3), 'pages');
add('home page worked out again', saves + 60, 'home after a save'); add('home pages and bells, shared answer', Math.min(polls, (saves + 60) * 8), 'home already worked out');
add('refreshes with nothing new', polls, 'nothing changed'); add('labeling pages and saves', 200, 'labeling'); add('searches', 200, 'search'); add('reports', 30, 'report'); add('the job every minute', 1440, 'every minute');
add('reminders to the owners, the first look', 1, 'reminders, first'); add('reminders to the owners, a full look', 60, 'reminders, after a save'); add('reminders to the owners, nothing new', 288, 'reminders, quiet');
for (const r of rows) console.log(`   ${r[0].padEnd(38)} ${String(r[1]).padStart(6)} times ${r[2].toLocaleString('en').padStart(11)} read ${r[3].toLocaleString('en').padStart(8)} written`);
console.log(`   A busy day: ${day.read.toLocaleString('en')} rows read (${(day.read / 5e4).toFixed(0)}% of the free limit), ${day.written.toLocaleString('en')} written (${(day.written / 1e3).toFixed(0)}%)`);
assert(day.read < 3e6 && day.written < 6e4, 'A busy day must leave 40% of the free limits unused');
console.log('ok 3 a busy day leaves at least 40% of the free limits unused');

// The weekly backup reads every record once, and again if somebody saves in the meantime (three times at most).
await fetch(base + '/api/health?cron=30+20+*+*+SAT'); let used = '';
for (let i = 0; i < 90 && !used; i++) { await new Promise((r) => setTimeout(r, 1000)); used = await (await fetch(base + '/api/health?meter=1')).text(); }
const [read, written] = JSON.parse(used); console.log(`   The weekly backup: ${read.toLocaleString('en')} rows read, ${written} written`);
assert(day.read + read < 4e6, 'A busy day with a backup must fit too'); console.log('ok 4 the weekly backup fits beside a busy day');
