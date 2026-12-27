// Checks the server rules end to end: node test/run.mjs api
import assert from 'node:assert/strict';
const base = process.argv[2] ?? 'http://localhost:8799';
const uid = () => crypto.randomUUID(), K = 'a'.repeat(64), K2 = 'b'.repeat(64);
const client = () => {
  let cookie = '';
  const go = async (method, path, body, headers = {}) => {
    const r = await fetch(base + '/api/' + path, { method, headers: { cookie, ...(method === 'GET' ? {} : { origin: base, 'content-type': 'application/json' }), ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: r.status, data: await r.json() };
  };
  const ok = async (...a) => { const r = await go(...a); assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${JSON.stringify(r.data)}`); return r.data; };
  const no = async (status, ...a) => { const r = await go(...a); assert.equal(r.status, status, `${a[0]} ${a[1]} gave ${r.status}: ${JSON.stringify(r.data)}`); return r.data.error; };
  return { go, ok, no };
};
let n = 0; const step = (t) => console.log(`ok ${++n} ${t}`);
const a = client(), day = (d) => new Date(Date.now() + 5.5 * 36e5 + d * 864e5).toISOString().slice(0, 10), T = day(0);

// sign-in
await a.no(401, 'GET', 'bootstrap'); await a.no(401, 'PUT', 'customers/x', {});
await a.no(403, 'POST', 'setup', { code: 'WRONG', username: 'boss', name: 'Boss', key: K });
await a.ok('POST', 'setup', { code: 'test-code', username: 'Boss', name: 'Boss', key: K });
await a.no(409, 'POST', 'setup', { code: 'TEST-CODE', username: 'evil', name: 'Evil', key: K });
await a.no(403, 'PUT', 'customers/x', {}, { origin: 'https://evil.example' });
const s = client();
const sid = uid(); await a.ok('PUT', `users/${sid}`, { username: 'staff', name: 'Staff', role: 'manager', changes: { 'bills.cancel': 0 }, key: K2 });
await s.no(401, 'POST', 'login', { username: 'staff', key: K });
await s.ok('POST', 'login', { username: 'STAFF', key: K2 });
await s.no(403, 'GET', 'users'); await s.no(403, 'PUT', 'settings', { prefs: {} }); await s.no(403, 'GET', 'backup');
step('sign-in, roles and set-up code');

const b = await a.ok('GET', 'bootstrap'), P = Object.fromEntries(b.products.map((p) => [p.id, p]));
assert.equal(b.products.length, 6);
const cust = uid(), other = uid(), sup = uid();
const party = { contact: '', phone: '', whatsapp: '', email: '', address: '', opening_cents: 0, notes: '', active: 1 };
const custBody = { ...party, name: 'Test Shop', town: 'Town', discount_bp: 1000, discount_show: 'full', bill_type: 'company', credit_days: 30, credit_limit_cents: 0 };
await s.ok('PUT', `customers/${cust}`, { ...custBody, opening_cents: 100000 });
await s.ok('PUT', `customers/${other}`, { ...custBody, name: 'Other' });
await a.ok('PUT', `suppliers/${sup}`, { ...party, name: 'Factory' });
await a.ok('PUT', `products/senorita`, { ...P.senorita, supplier_id: sup, prices: [{ rg: 'white', cg: '30-34', price: 20000, cost: 15000 }] });
assert.equal((await s.ok('GET', 'bootstrap')).products.find((p) => p.id === 'senorita').prices[0].cost, null);
step('customers, suppliers, prices; staff cannot see cost');

const sheet = (pid, cells) => ({ id: uid(), product_id: pid, title: P[pid].name, layout: P[pid].layout, unit_label: 'Doz', unit_pcs: 12, cells });
await a.ok('POST', 'stock/senorita/count', { cells: [{ r: 'whitehl', c: '32', pcs: 100 }, { r: 'blacksl', c: '40', pcs: 5 }] });
const oid = uid(), sh1 = sheet('senorita', [{ r: 'whitehl', c: '32', o: 72, s: null }, { r: 'blacksl', c: '40', o: 24, s: null }]), sh2 = sheet('school-socks', [{ r: 'l', c: 'bw', o: 24, s: null }]);
const order = { kind: 'customer', customer_id: cust, date: T, due_date: T, notes: '', status: 'open', sheets: [sh1, sh2] };
await s.no(400, 'PUT', `orders/${uid()}`, { ...order, sheets: [sheet('senorita', [])] });
await s.no(400, 'PUT', `orders/${uid()}`, { ...order, sheets: [sheet('senorita', [{ r: 'nope', c: '32', o: 1, s: null }])] });
let o = await s.ok('PUT', `orders/${oid}`, order);
assert.equal(o.number, 'ORD-0001');
sh1.cells[0].s = 66;
o = await s.ok('PUT', `orders/${oid}`, { ...order, status: 'checked', version: o.version, sheets: [sh1, sh2] });
await s.no(409, 'PUT', `orders/${oid}`, { ...order, version: 1 });
const both = await Promise.all([1, 2].map(() => s.go('PUT', `orders/${oid}`, { ...order, status: 'checked', version: o.version, sheets: [sh1, sh2] })));
assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
o = await s.ok('GET', `orders/${oid}`);
assert.equal(o.sheets[0].cells.find((c) => c.c === '32').s, 66);
step('order sheet saved, checked, and protected when two people save together');

const line = (sh, rg, cg, pcs, rate, disc = 1) => ({ sheet_id: sh?.id ?? null, product_id: sh?.product_id ?? null, row_group: rg, col_group: cg, description: 'x', unit_label: 'Doz', unit_pcs: 12, pcs, rate_cents: rate, discountable: disc });
const lines = [line(sh1, 'white', '30-34', 66, 20000), line(sh1, 'colour', '40', 24, 25000)];
const bill = { type_key: 'company', title: 'INVOICE', show_company: 1, customer_id: cust, order_id: oid, sheet_ids: [sh1.id], date: T, due_date: day(30), discount_mode: 'percent', discount_value: 1000, discount_show: 'full', notes: '', lines, expect_total: 1728000 };
const iid = uid();
await s.no(409, 'PUT', `invoices/${uid()}`, { ...bill, expect_total: 1728001 });
await s.no(409, 'PUT', `invoices/${uid()}`, { ...bill, lines: [{ ...lines[0], pcs: 72 }, lines[1]] });
await s.no(409, 'PUT', `invoices/${uid()}`, { ...bill, lines: [lines[0]], expect_total: 1188000 });
await s.no(409, 'PUT', `invoices/${uid()}`, { ...bill, customer_id: other });
await s.no(400, 'PUT', `invoices/${uid()}`, { ...bill, discount_mode: 'amount', discount_value: 9e9 });
let i = await s.ok('PUT', `invoices/${iid}`, { ...bill, lines: [lines[0], { ...lines[1], keep: 'customer' }] });
assert.deepEqual([i.number, i.gross_cents, i.discount_cents, i.total_cents], ['INV-0001', 1920000, 192000, 1728000]);
assert.equal((await s.ok('GET', `customers/${cust}/prices`))[0].price, 25000);
await s.no(409, 'PUT', `invoices/${uid()}`, bill);
assert.equal((await s.ok('PUT', `invoices/${iid}`, bill)).number, 'INV-0001');
o = await s.ok('GET', `orders/${oid}`);
assert.equal(o.status, 'checked'); assert.equal(o.sheets[0].invoice_number, 'INV-0001');
await s.no(409, 'POST', `orders/${oid}/status`, { status: 'cancelled' });
step('bill: wrong totals, changed quantities, missing lines and double billing are refused');

const race = await Promise.all([1, 2, 3].map(() => s.go('PUT', `invoices/${uid()}`, { ...bill, type_key: 'approval', title: 'ON APPROVAL', show_company: 0, sheet_ids: [sh2.id], discount_value: 0, lines: [line(sh2, 'l', 'bw', 24, 15800, 0)], expect_total: 379200 })));
assert.deepEqual(race.map((r) => r.status).sort(), [200, 409, 409]);
const app = race.find((r) => r.status === 200).data;
assert.equal(app.number, 'APP-0001'); assert.equal((await s.ok('GET', `orders/${oid}`)).status, 'billed');
let st = Object.fromEntries((await s.ok('GET', 'stock')).map((x) => [`${x.r}|${x.c}`, x.pcs]));
assert.deepEqual([st['whitehl|32'], st['blacksl|40']], [34, -19]);
step('three people billing at once make one bill; stock goes down by what was supplied');

i = await s.ok('PUT', `invoices/${iid}`, { ...bill, version: i.version, discount_show: 'hidden' });
assert.equal(i.total_cents, 1728000);
await s.no(409, 'PUT', `invoices/${iid}`, { ...bill, version: 1 });
const pay = (x) => ({ direction: 'in', customer_id: cust, date: T, notes: '', ...x });
await s.no(400, 'PUT', `payments/${uid()}`, pay({ method: 'cash', amount_cents: 100, customer_id: other, invoice_id: iid }));
await s.no(400, 'PUT', `payments/${uid()}`, pay({ method: 'cheque', amount_cents: 100 }));
await s.ok('PUT', `payments/${uid()}`, pay({ method: 'cash', amount_cents: 300000 }));
const chq = uid();
await s.ok('PUT', `payments/${chq}`, pay({ method: 'cheque', amount_cents: 379200, cheque_no: '123456', bank: 'Bank', cheque_date: day(2), invoice_id: app.id }));
let d = await s.ok('GET', `customers/${cust}`);
assert.deepEqual([d.balance, d.pending], [100000 + 1728000 + 379200 - 300000 - 379200, 379200]);
assert.equal(d.invoices.find((x) => x.id === app.id).paid_cents, 379200);
assert.equal(d.invoices.find((x) => x.id === iid).paid_cents, 200000);
let al = await s.ok('GET', 'alerts');
assert(al.some((x) => x.kind === 'cheque' && x.level === 'soon')); assert(al.some((x) => x.kind === 'delivery' && x.level === 'now'));
await s.ok('POST', `payments/${chq}/cheque`, { status: 'deposited' }); await s.ok('POST', `payments/${chq}/cheque`, { status: 'bounced' });
d = await s.ok('GET', `customers/${cust}`);
assert.deepEqual([d.balance, d.pending], [1907200, 0]);
step('payments settle the right bills; a bounced cheque goes back on the balance');

await s.no(403, 'POST', `invoices/${iid}/void`, {});
await a.ok('POST', `invoices/${iid}/void`, { reason: 'test' });
st = Object.fromEntries((await s.ok('GET', 'stock')).map((x) => [`${x.r}|${x.c}`, x.pcs]));
assert.deepEqual([st['whitehl|32'], st['blacksl|40']], [100, 5]);
o = await s.ok('GET', `orders/${oid}`); assert.equal(o.status, 'checked'); assert.equal(o.sheets[0].invoice_id, null);
assert.equal((await s.ok('PUT', `invoices/${uid()}`, bill)).number, 'INV-0002');
step('cancelling a bill puts the stock and order back, and it can be billed again');

const po = uid(), psh = sheet('senorita', [{ r: 'whitehl', c: '30', o: 120, s: null }]);
let p = await s.ok('PUT', `orders/${po}`, { kind: 'supplier', supplier_id: sup, date: T, notes: '', status: 'sent', sheets: [psh] });
assert.equal(p.number, 'PO-0001');
psh.cells[0].s = 100;
for (let k = 0; k < 2; k++) p = await s.ok('PUT', `orders/${po}`, { kind: 'supplier', supplier_id: sup, date: T, notes: '', status: 'received', version: p.version, sheets: [psh] });
st = Object.fromEntries((await s.ok('GET', 'stock')).map((x) => [`${x.r}|${x.c}`, x.pcs]));
assert.equal(st['whitehl|30'], 100);
await s.ok('PUT', `supplier-bills/${uid()}`, { supplier_id: sup, order_id: po, bill_no: 'F1', date: T, amount_cents: 1500000, notes: '' });
await s.ok('PUT', `payments/${uid()}`, { direction: 'out', supplier_id: sup, date: T, method: 'cheque', amount_cents: 500000, cheque_no: '9', cheque_date: T, notes: '' });
assert.equal((await s.ok('GET', `suppliers/${sup}`)).balance, 1000000);
step('supplier order received once into stock; supplier balance');

await s.ok('PUT', `expenses/${uid()}`, { date: T, category: 'Fuel', amount_cents: 50000, notes: '' });
const r = await a.ok('GET', `reports?from=${T}&to=${T}`);
assert.equal(r.totals.total, 1728000 + 379200);
assert.equal(r.byProduct.reduce((x, y) => x + y.cents, 0), r.totals.total);
assert(!JSON.stringify(r).includes('profit'));
assert.equal(r.shortages[0].pcs, 6);
for (const g of ['dashboard', 'invoices', 'payments', 'expenses', 'customers/balances', 'suppliers/balances', 'orders?kind=customer', 'orders/waiting', 'activity', 'backup', 'push', 'search?q=te%25', 'search?q=INV']) await a.ok('GET', g);
const back = await a.ok('GET', 'backup');
assert(!back.tables.users && !JSON.stringify(back.tables.settings).includes('jwk'));
await a.no(400, 'POST', 'push', { endpoint: 'https://evil.example/x' });
step('reports add up; backup leaves out passwords and keys');

{
// each kind of login, with a real session of its own
let people = 0; const join = async (role, changes = {}) => { const c = client(), u = uid(), username = role + ++people; await a.ok('PUT', `users/${u}`, { username, name: role, role, changes, key: K2 }); await c.ok('POST', 'login', { username, key: K2 }); return Object.assign(c, { uid: u, username }); };
const taker = await join('orders'), stores = await join('stores'), acc = await join('accounts'), del = await join('delivery');
await a.no(400, 'PUT', `users/${uid()}`, { username: 'bad', name: 'x', role: 'boss', key: K2 }); await a.no(400, 'PUT', `users/${uid()}`, { username: 'bad', name: 'x', role: 'stores', changes: { nonsense: 1 }, key: K2 });
let tb = await taker.ok('GET', 'bootstrap'); const shop = tb.customers.find((x) => x.id === cust);
assert.deepEqual([shop.opening_cents, shop.discount_bp, shop.credit_days], [0, 0, 0]); assert(tb.products[0].prices.every((x) => x.cost === null)); assert.equal(tb.suppliers.length, 0);
await taker.ok('PUT', `customers/${cust}`, { ...shop, phone: '0770000000', opening_cents: 5, discount_bp: 9000 });
const kept = (await a.ok('GET', 'bootstrap')).customers.find((x) => x.id === cust); assert.deepEqual([kept.phone, kept.opening_cents, kept.discount_bp, kept.credit_days], ['0770000000', 100000, 1000, 30]);
const seen = await taker.ok('GET', `customers/${cust}`); assert.deepEqual([seen.balance, seen.invoices, seen.payments], [null, null, null]); assert(!('billed' in seen));
step('an order taker sees no money, and saving a shop cannot change its terms');

const sh = () => sheet('apsara', [{ r: 'white', c: '32', o: 12, s: 12 }, { r: 'black', c: '32', o: 24, s: null }]), id2 = uid(), ord2 = { kind: 'customer', customer_id: cust, date: T, due_date: null, notes: '', status: 'checked', sheets: [sh()] };
let q = await taker.ok('PUT', `orders/${id2}`, ord2); assert.equal(q.status, 'open'); assert(q.sheets[0].cells.every((x) => x.s === null));
await taker.no(403, 'POST', `orders/${id2}/status`, { status: 'cancelled' });
await stores.no(403, 'PUT', `orders/${uid()}`, ord2);
const sb = await stores.ok('GET', 'bootstrap'); assert.equal(sb.customers.length, 0); assert(sb.products.length && sb.products.every((x) => !x.prices.length));
q = await stores.ok('PUT', `orders/${id2}`, { ...q, customer_id: other, notes: 'hacked', status: 'checked', sheets: [{ ...q.sheets[0], cells: [{ r: 'white', c: '32', o: 999, s: 6 }, { r: 'black', c: '32', o: 24, s: 24 }] }] });
assert.deepEqual([q.customer_id, q.notes, q.status, q.sheets[0].cells.find((x) => x.r === 'white').o, q.sheets[0].cells.find((x) => x.r === 'white').s], [cust, '', 'checked', 12, 6]);
q = await taker.ok('PUT', `orders/${id2}`, { ...q, notes: 'call first' }); assert.equal(q.status, 'checked'); assert.equal(q.sheets[0].cells.find((x) => x.r === 'white').s, 6);
q = await taker.ok('PUT', `orders/${id2}`, { ...q, sheets: [{ ...q.sheets[0], cells: [{ r: 'white', c: '32', o: 36, s: 36 }] }] }); assert.equal(q.status, 'open'); assert.equal(q.sheets[0].cells[0].s, null);
step('taking an order and checking it stay separate jobs on the server');

const shut = { taker: ['invoices', 'payments', 'reports?from=' + T + '&to=' + T, 'customers/balances', 'users', 'backup', 'activity', 'suppliers/' + sup, 'orders?kind=supplier', 'expenses'], stores: ['invoices', `customers/${cust}`, 'payments', 'suppliers/balances', `customers/${cust}/prices`, `activity?ref=${iid}`], del: ['orders?kind=customer', `orders/${id2}`, 'invoices', 'stock', `customers/${cust}`, 'payments', 'reports?from=' + T + '&to=' + T], acc: ['reports/profit?from=' + T + '&to=' + T, 'users', 'backup', 'activity', `activity?ref=${id2}`] };
for (const [who, c] of Object.entries({ taker, stores, del, acc })) { for (const x of shut[who]) await c.no(403, 'GET', x); for (const x of ['bootstrap', 'alerts', 'dashboard', 'search?q=sh']) await c.ok('GET', x); }
for (const c of [taker, stores, del]) { await c.no(403, 'PUT', `invoices/${uid()}`, bill); await c.no(403, 'PUT', `payments/${uid()}`, pay({ method: 'cash', amount_cents: 1 })); await c.no(403, 'PUT', 'settings', {}); await c.no(403, 'PUT', `users/${uid()}`, { role: 'owner' }); await c.no(403, 'PUT', 'products/senorita', P.senorita); }
const db = await del.ok('GET', 'bootstrap'); assert.deepEqual([db.customers, db.suppliers, db.products], [[], [], []]); assert.deepEqual(await del.ok('GET', 'search?q=sh'), []); assert.deepEqual(await del.ok('GET', 'alerts'), []);
const dd = await stores.ok('GET', 'dashboard'); for (const x of ['sales', 'got', 'owed', 'top', 'inHand']) assert(!(x in dd), x); assert((await stores.ok('GET', 'alerts')).every((x) => ['check', 'stock'].includes(x.kind)));
assert((await acc.ok('GET', `reports?from=${T}&to=${T}`)).byProduct.every((x) => !('profit' in x) && !('cost' in x)));
step('each kind of login reaches only its own work, by address as well as on screen');

const td = await taker.ok('GET', 'dashboard'), od = await a.ok('GET', 'dashboard'), ld = await del.ok('GET', 'dashboard'), n = (d, l) => d.done.today.find((x) => x.label === l)?.n;
assert(dd.queue.some((x) => x.id === id2)); assert.equal(dd.following, null); assert(!('team' in dd) && !('days' in dd)); assert(dd.news.some((x) => x.who === 'orders' && x.link === '/orders/' + id2)); assert(dd.news.every((x) => !/bill|payment/.test(x.did)));
assert.equal(n(td, 'Orders taken'), 1); assert(td.following.some((x) => x.id === id2)); assert(td.news.every((x) => x.who !== 'orders')); assert.equal(td.done.days.length, 7); assert.equal(td.done.days[6].day, T); assert.equal(td.done.days[6].n, td.done.today.reduce((x, y) => x + y.n, 0));
assert.equal(n(dd, 'Orders checked'), 1);
assert.equal(od.team.find((x) => x.id === taker.uid).today, 1); assert(od.sales.today > 0 && od.team.length >= 5);
assert.deepEqual([ld.queue, ld.news, ld.alerts, ld.orders], [[], [], [], null]); assert(Math.abs(od.now - Date.now()) < 6e4);
step('each dashboard shows that person’s own work and nothing they may not see');

await acc.no(403, 'GET', 'stock'); await a.ok('PUT', `users/${acc.uid}`, { name: 'accounts', role: 'accounts', changes: { 'stock.view': 1, 'payments.view': 0 } }); // takes effect at once
await acc.ok('GET', 'stock'); await acc.no(403, 'PUT', `payments/${uid()}`, pay({ method: 'cash', amount_cents: 1 }));
assert((await acc.ok('GET', 'payments')).every((x) => x.direction === 'out'));
const pe = await join('manager', { 'products.edit': 1 }); const mine = (await pe.ok('GET', 'bootstrap')).products.find((x) => x.id === 'senorita'); assert.equal(mine.prices[0].cost, null);
await pe.ok('PUT', 'products/senorita', { ...mine, prices: [{ ...mine.prices[0], price: 21000, cost: 1 }] });
assert.deepEqual((await a.ok('GET', 'bootstrap')).products.find((x) => x.id === 'senorita').prices.map((x) => [x.price, x.cost]), [[21000, 15000]]);
await a.ok('PUT', `users/${del.uid}`, { name: 'delivery', role: 'delivery', active: 0 }); await del.no(401, 'GET', 'bootstrap');
step('the owner can allow or stop one thing for one person; a closed login stops at once');
}

// real cost and profit, on days of their own
const D = day(-40), prof = (f = D, t = D) => a.ok('GET', `reports/profit?from=${f}&to=${t}`), cost = async (list, bp, price = 20000) => a.ok('PUT', 'products/apsara', { ...P.apsara, buy_discount_bp: bp, prices: list === null ? [] : [{ rg: 'white', cg: aps, price, list }] });
const aps = P.apsara.layout.colGroups[0].id, item = (pcs, rate, x = {}) => ({ sheet_id: null, product_id: 'apsara', row_group: 'white', col_group: aps, description: 'Apsara White', unit_label: 'Doz', unit_pcs: 12, pcs, rate_cents: rate, discountable: 1, ...x });
const mk = (lines, total, x = {}) => ({ type_key: 'company', title: 'INVOICE', show_company: 1, customer_id: other, order_id: null, sheet_ids: [], date: D, due_date: null, discount_mode: 'percent', discount_value: 1000, discount_show: 'full', notes: '', lines, expect_total: total, ...x });
await cost(16000, 1000);
let ap = (await a.ok('GET', 'bootstrap')).products.find((x) => x.id === 'apsara');
assert.deepEqual([ap.buy_discount_bp, ap.prices[0].list, ap.prices[0].cost, ap.prices[0].price], [1000, 16000, 14400, 20000]);
ap = (await s.ok('GET', 'bootstrap')).products.find((x) => x.id === 'apsara'); assert.deepEqual([ap.buy_discount_bp, ap.prices[0].list, ap.prices[0].cost], [0, null, null]);
const typed = { product_id: null, row_group: null, col_group: null }, b1 = uid();
// 120 at 210 by hand and 10 typed at 50, less 10%: 22,680 + 450
let v1 = await s.ok('PUT', `invoices/${b1}`, mk([item(120, 21000), item(10, 5000, { ...typed, description: 'Loose A' }), item(10, 5000, { ...typed, description: 'Loose B' })], 2358000));
await a.ok('PUT', `expenses/${uid()}`, { date: D, category: 'Fuel', amount_cents: 100000, notes: '' });
let q = await prof();
assert.deepEqual([q.gross, q.discount, q.sales, q.unknown, q.cost, q.goods, q.spent, q.profit], [2620000, 262000, 2358000, 90000, 1728000, 540000, 100000, 440000]);
assert.equal(q.byProduct.find((x) => x.product_id === 'apsara').vs_standard, 120 * 18900 - 120 * 20000);
assert.deepEqual(q.missing.map((x) => x.description).sort(), ['Loose A', 'Loose B']);
step('a missing cost is reported, never counted as profit');

await cost(19000, 0); assert.equal((await prof()).profit, 440000);
v1 = await s.ok('PUT', `invoices/${b1}`, { ...mk(v1.lines.map((l) => (l.product_id ? { ...l, pcs: 60 } : l)), 1224000), version: v1.version });
q = await prof(); assert.deepEqual([q.sales, q.cost, q.profit], [1224000, 60 * 14400, 1224000 - 90000 - 60 * 14400 - 100000]);
const b2 = uid(); await s.ok('PUT', `invoices/${b2}`, mk([item(12, 20000)], 216000)); assert.equal((await prof()).cost, 60 * 14400 + 12 * 19000);
step('a cost change moves new bills only, also after an old bill is edited');

await a.ok('POST', 'reports/costs', { from: D, to: D, items: [{ ...typed, description: 'Loose A', cost: 3000 }, { product_id: 'apsara', row_group: 'white', col_group: aps, description: 'x', cost: 1 }] });
q = await prof(); assert.deepEqual([q.unknown, q.cost], [45000, 60 * 14400 + 12 * 19000 + 30000]);
v1 = await s.ok('GET', `invoices/${b1}`); assert(!JSON.stringify(v1).includes('cost_cents'));
v1 = await s.ok('PUT', `invoices/${b1}`, { ...mk(v1.lines, 1224000), version: v1.version });
assert.deepEqual((await a.ok('GET', `invoices/${b1}/costs`)).map((x) => x.cost_cents), [14400, 3000, null]);
const ln = await a.ok('GET', `invoices/${b1}/costs`);
await a.ok('POST', `invoices/${b1}/costs`, { lines: [{ id: ln[2].id, cost: 4000 }] }); await a.no(409, 'POST', `invoices/${b2}/costs`, { lines: [{ id: ln[2].id, cost: 1 }] });
await s.ok('PUT', `payments/${uid()}`, { direction: 'in', customer_id: other, date: D, notes: '', method: 'return', amount_cents: 20000 });
q = await prof(); assert.deepEqual([q.unknown, q.returned, q.missing.length], [0, 20000, 0]);
assert.equal(q.profit, q.sales - q.cost - 20000 - 100000); assert.equal(q.byCustomer.reduce((x, y) => x + y.sales - y.cost, 0) - 120000, q.profit);
q = await prof(D, T); assert.equal(q.months.reduce((x, m) => x + m.profit, 0), q.profit); assert.equal(q.byProduct.reduce((x, y) => x + y.sales, 0), q.sales);
for (const g of [`reports/profit?from=${D}&to=${D}`, `invoices/${b1}/costs`]) await s.no(403, 'GET', g);
await s.no(403, 'POST', 'reports/costs', {}); await s.no(403, 'POST', `invoices/${b1}/costs`, {});
await a.ok('POST', `invoices/${b2}/void`, {}); assert.equal((await prof()).cost, 60 * 14400 + 30000 + 40000);
step('costs can be filled in and corrected; returns, months and cancelled bills add up; staff see none of it');

await s.ok('POST', 'password', { old: K2, key: K }); await s.no(403, 'POST', 'password', { old: K2, key: K });
await s.ok('POST', 'logout'); await s.no(401, 'GET', 'bootstrap');
const z = client(); let last; for (let k = 0; k < 12; k++) last = (await z.go('POST', 'login', { username: 'nobody', key: K })).status;
assert.equal(last, 429);
step('password change, sign-out and too many wrong tries');
console.log('ALL PASSED');
