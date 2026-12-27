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
  const raw = (path) => fetch(base + '/api/' + path, { headers: { cookie } });
  return { go, ok, no, raw };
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
await s.no(403, 'GET', 'users'); await s.no(403, 'PUT', 'settings', { prefs: {} }); await s.no(403, 'GET', 'backups');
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
for (const g of ['dashboard', 'invoices', 'payments', 'expenses', 'customers/balances', 'suppliers/balances', 'orders?kind=customer', 'orders/waiting', 'activity', 'backups', 'drive', 'assistant/setup', 'push', 'search?q=te%25', 'search?q=INV']) await a.ok('GET', g);
await a.no(400, 'POST', 'push', { endpoint: 'https://evil.example/x' });
step('reports add up');

let people = 0; const join = async (role, changes = {}) => { const c = client(), u = uid(), username = role + ++people; await a.ok('PUT', `users/${u}`, { username, name: role, role, changes, key: K2 }); await c.ok('POST', 'login', { username, key: K2 }); return Object.assign(c, { uid: u, username }); };
{
// each kind of login, with a real session of its own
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

const shut = { taker: ['invoices', 'payments', 'reports?from=' + T + '&to=' + T, 'customers/balances', 'users', 'backups', 'drive', 'assistant/setup', 'activity', 'suppliers/' + sup, 'orders?kind=supplier', 'expenses'], stores: ['invoices', `customers/${cust}`, 'payments', 'suppliers/balances', `customers/${cust}/prices`, `activity?ref=${iid}`], del: ['orders?kind=customer', `orders/${id2}`, 'invoices', 'stock', `customers/${cust}`, 'payments', 'reports?from=' + T + '&to=' + T], acc: ['reports/profit?from=' + T + '&to=' + T, 'users', 'backups', 'drive', 'assistant/setup', 'activity', `activity?ref=${id2}`] };
for (const [who, c] of Object.entries({ taker, stores, del, acc })) { for (const x of shut[who]) await c.no(403, 'GET', x); for (const x of ['bootstrap', 'alerts', 'dashboard', 'search?q=sh']) await c.ok('GET', x); }
for (const c of [taker, stores, del]) { await c.no(403, 'PUT', `invoices/${uid()}`, bill); await c.no(403, 'PUT', `payments/${uid()}`, pay({ method: 'cash', amount_cents: 1 })); await c.no(403, 'PUT', 'settings', {}); await c.no(403, 'PUT', `users/${uid()}`, { role: 'owner' }); await c.no(403, 'PUT', 'products/senorita', P.senorita); }
// The voice assistant finds only what the person may see.
assert.equal((await a.ok('GET', 'assistant/find?kind=bill&ref=latest')).length, 1); await a.no(400, 'GET', 'assistant/find?kind=bill&ref=x'); assert.equal((await a.ok('POST', 'assistant', { text: 'open bills' })).page, 'bills');
await stores.no(403, 'GET', 'assistant/find?kind=bill&ref=1'); await stores.no(403, 'GET', 'assistant/find?kind=cheque&ref=1'); await del.no(403, 'GET', 'assistant/find?kind=order&ref=1'); await taker.no(403, 'GET', 'assistant/find?kind=bill&ref=latest');
assert((await taker.ok('GET', 'assistant/find?kind=order&ref=latest')).every((x) => x.kind === 'customer')); await acc.no(403, 'PUT', 'assistant/setup', { key: '' }); await client().no(401, 'POST', 'assistant', { text: 'open bills' });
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

// goods that came back, on a later day than the sale
{
  const S = day(-50), R = day(-45), W = (n, value, x = {}) => ({ product_id: 'apsara', row_group: 'white', col_group: aps, damaged: 0, boxes: [{ r: 'white', c: '32', pcs: n }], value_cents: value, ...x });
  const back = async (invoice_id, items, x = {}) => { const k = uid(); await s.ok('PUT', `payments/${k}`, { direction: 'in', customer_id: other, invoice_id, date: R, notes: '', method: 'return', amount_cents: items?.reduce((n, i) => n + i.value_cents, 0), items, ...x }); return k; };
  const fig = (r) => [r.sales, r.unknown, r.returned, r.cost, r.back, r.out, r.profit], one = uid(), two = uid(), none = uid();
  await cost(16000, 1000); await s.ok('PUT', `invoices/${one}`, mk([item(100, 20000)], 1800000, { date: S }));
  const sold = await prof(S, S); assert.deepEqual(fig(sold), [1800000, 0, 0, 1440000, 0, 0, 360000]);
  await cost(19000, 0); // today's cost must not touch what comes back from the old bill
  // 10 good and 4 damaged, 180 each: the good ones give their 144 back, the damaged ones are lost
  const r1 = await back(one, [W(10, 180000), W(4, 72000, { damaged: 1 })]);
  q = await prof(R, R); assert.deepEqual(fig(q), [0, 0, 252000, 0, 144000, 0, -108000]); assert.equal(q.damaged, 4 * 14400); assert.equal(q.missingBack.length, 0);
  assert.deepEqual(await prof(S, S), sold); // the month of the sale does not move
  assert.deepEqual(q.byProduct.map((x) => [x.product_id, x.sales, x.returned, x.back]), [['apsara', 0, 252000, 144000]]); assert.deepEqual(q.byCustomer.map((x) => [x.id, x.returned, x.back]), [[other, 252000, 144000]]);
  q = await prof(S, R); assert.equal(q.profit, 252000); assert.equal(q.profit, 86 * (18000 - 14400) - 4 * 14400); assert.deepEqual([q.byProduct.length, q.byCustomer.length], [1, 1]);
  // a cost corrected on the bill counts for what came back from it too
  const [l1] = await a.ok('GET', `invoices/${one}/costs`); await a.ok('POST', `invoices/${one}/costs`, { lines: [{ id: l1.id, cost: 14000 }] }); assert.equal((await prof(R, R)).back, 140000);
  await a.ok('POST', `invoices/${one}/costs`, { lines: [{ id: l1.id, cost: 14400 }] });
  // without a bill, or without saying what came back: full value, until a cost is given
  await back(null, [W(5, 90000)]); await back(null, null, { amount_cents: 30000 });
  q = await prof(R, R); assert.deepEqual([q.returned, q.back, q.unsaid], [372000, 144000, 30000]); assert.deepEqual(q.missingBack.map((x) => [x.product_id, x.pcs, x.sales, x.now_cost]), [['apsara', 5, 90000, 19000]]); assert.equal(q.missing.length, 0);
  await a.ok('POST', 'reports/costs', { from: R, to: R, items: [{ product_id: 'apsara', row_group: 'white', col_group: aps, description: 'Apsara White', cost: 15000, back: true }] });
  q = await prof(R, R); assert.deepEqual([q.back, q.missingBack.length], [144000 + 75000, 0]);
  // the bill has the item at two costs: nobody can say which came back, so it asks
  await s.ok('PUT', `invoices/${two}`, mk([item(10, 20000), item(10, 20000)], 360000, { date: S })); const ls = await a.ok('GET', `invoices/${two}/costs`); await a.ok('POST', `invoices/${two}/costs`, { lines: [{ id: ls[0].id, cost: 14000 }, { id: ls[1].id, cost: 16000 }] });
  const r2 = await back(two, [W(2, 36000)]); assert.equal((await prof(R, R)).missingBack[0].pcs, 2); await a.ok('POST', `payments/${r2}/void`, {}); assert.equal((await prof(R, R)).missingBack.length, 0);
  // the bill has no cost: the return is left out with its sale, and both count once the bill has a cost
  await cost(null); await s.ok('PUT', `invoices/${none}`, mk([item(10, 20000)], 180000, { date: S })); await cost(19000, 0); const was = (await prof(S, R)).profit;
  await back(none, [W(3, 54000)]); q = await prof(S, R); assert.equal(q.profit, was); assert.deepEqual([q.unknown, q.out, q.returnBills.map((x) => x.id)], [180000, 54000, [none]]);
  await a.ok('POST', 'reports/costs', { from: S, to: S, items: [{ product_id: 'apsara', row_group: 'white', col_group: aps, description: 'x', cost: 15000 }] });
  q = await prof(S, R); assert.deepEqual([q.unknown, q.out, q.returnBills.length], [0, 0, 0]); assert.equal(q.profit, was + 7 * 3000);
  const add = (l) => l.reduce((n, x) => n + x.sales - x.unknown - x.returned - x.cost + x.back, 0); assert.equal(add(q.byCustomer), q.goods); assert.equal(add(q.byProduct) - q.unsaid, q.goods); assert.equal(q.months.reduce((n, x) => n + x.profit, 0), q.profit);
  await a.ok('POST', `payments/${r1}/void`, {}); assert.equal((await prof(R, R)).back, 75000 + 45000);
}
step('goods that come back give their real cost back, damaged ones do not, and what is not known is said');
// editing a finished bill
{
  const stock = async () => Object.fromEntries((await s.ok('GET', 'stock')).map((x) => [`${x.product_id}|${x.r}|${x.c}`, x.pcs])), bal = async (c) => (await s.ok('GET', `customers/${c}`)).balance;
  const A = uid(), B = uid(), oid = uid(), iid = uid(), cash = uid(), chq = uid();
  await s.ok('PUT', `customers/${A}`, { ...custBody, name: 'Shop A' }); await s.ok('PUT', `customers/${B}`, { ...custBody, name: 'Shop B' });
  await a.ok('POST', 'stock/school-socks/count', { cells: [{ r: 'l', c: 'bw', pcs: 240 }] });
  const x1 = sheet('senorita', [{ r: 'whitehl', c: '30', o: 24, s: 12 }, { r: 'blacksl', c: '40', o: 12, s: null }]), x2 = sheet('school-socks', [{ r: 'l', c: 'bw', o: 24, s: null }]);
  let o = await s.ok('PUT', `orders/${oid}`, { ...order, customer_id: A, status: 'checked', sheets: [x1, x2] });
  const start = await stock(), L = (w, k) => [line(x1, 'white', '30-34', w, 20000), line(x1, 'colour', '40', k, 25000)];
  const base = { ...bill, customer_id: A, order_id: oid, sheet_ids: [x1.id], discount_value: 0, lines: L(12, 12), expect_total: 540000 };
  let i = await s.ok('PUT', `invoices/${iid}`, base); const first = i.number;
  await s.ok('POST', `orders/${oid}/status`, { status: 'delivered' });
  await s.ok('PUT', `payments/${cash}`, pay({ customer_id: A, method: 'cash', amount_cents: 100000, invoice_id: iid }));
  await s.ok('PUT', `payments/${chq}`, pay({ customer_id: A, method: 'cheque', amount_cents: 200000, cheque_no: '777', bank: 'Bank', cheque_date: day(5), invoice_id: iid }));
  assert.equal(await bal(A), 240000);
  const edit = async (c, x) => c.go('PUT', `invoices/${iid}`, { ...base, sheet_ids: undefined, version: i.version, ...x });
  const good = async (x) => { const r = await edit(s, x); assert.equal(r.status, 200, JSON.stringify(r.data)); return (i = r.data); }, refused = async (st, x) => { const r = await edit(s, x); assert.equal(r.status, st, JSON.stringify(r.data)); };

  // quantities: the order and the stock follow, and only by the difference
  await refused(409, { lines: L(24, 12), expect_total: 780000 });
  await refused(400, { cells: [{ sheet_id: x2.id, r: 'l', c: 'bw', s: 5 }] });
  await good({ cells: [{ sheet_id: x1.id, r: 'whitehl', c: '30', s: 18 }, { sheet_id: x1.id, r: 'whitesl', c: '32', s: 6 }], lines: L(24, 12), expect_total: 780000 });
  let st = await stock(); assert.equal(st['senorita|whitehl|30'], start['senorita|whitehl|30'] - 18); assert.equal(st['senorita|whitesl|32'], -6); assert.equal(st['senorita|blacksl|40'], start['senorita|blacksl|40'] - 12);
  o = await s.ok('GET', `orders/${oid}`); assert.equal(o.status, 'delivered'); assert.equal(o.sheets[0].cells.find((c) => c.c === '30').s, 18); assert.equal(o.sheets[0].cells.find((c) => c.r === 'whitesl').s, 6);
  assert.equal(await bal(A), 480000);

  // another sheet of the order on, the first one off, and back again
  const cells = { lines: [...L(24, 12), line(x2, 'l', 'bw', 24, 15800, 0)], expect_total: 1159200 };
  await good({ ...cells, sheet_ids: [x1.id, x2.id] }); st = await stock(); assert.equal(st['school-socks|l|bw'], 216);
  await good({ sheet_ids: [x2.id], lines: [cells.lines[2]], expect_total: 379200 }); st = await stock();
  assert.deepEqual([st['senorita|whitehl|30'], st['senorita|whitesl|32'], st['senorita|blacksl|40'], st['school-socks|l|bw']], [start['senorita|whitehl|30'], 0, start['senorita|blacksl|40'], 216]);
  o = await s.ok('GET', `orders/${oid}`); assert.equal(o.status, 'checked'); assert.equal(o.sheets[0].invoice_id, null);
  await good({ ...cells, sheet_ids: [x1.id, x2.id] }); assert.equal((await s.ok('GET', `orders/${oid}`)).status, 'billed');

  // a new customer: balances, payments, cheque and order go along; the number and kind can change
  await refused(409, { ...cells, customer_id: B });
  const a0 = await bal(A), b0 = await bal(B);
  await good({ ...cells, customer_id: B, move_payments: true, type_key: 'approval', title: 'ON APPROVAL', number: null, date: day(-3) });
  assert.match(i.number, /^APP-/); assert((await s.ok('GET', `activity?ref=${iid}`))[0].detail.includes(`to ${i.number};`)); assert.equal(i.date, day(-3)); assert.equal(i.customer_balance, 1159200 - 300000);
  assert.deepEqual([await bal(A) - a0, await bal(B) - b0], [-859200, 859200]);
  assert.equal((await s.ok('GET', 'payments')).find((p) => p.id === chq).customer_id, B); assert.equal((await s.ok('GET', `orders/${oid}`)).customer_id, B);
  assert((await s.ok('GET', `activity?ref=${chq}`)).some((x) => x.action === 'Payment moved with its bill'));
  // back to the first one, but the money stays with B
  await good({ ...cells, customer_id: A, move_payments: false, type_key: 'approval', title: 'ON APPROVAL', number: 'OLD-77' });
  assert.equal(i.number, 'OLD-77'); assert.deepEqual([await bal(A), await bal(B), i.paid_cents], [1159200, -300000, 0]);
  assert.equal((await s.ok('GET', `orders/${oid}`)).customer_id, A);
  await refused(409, { ...cells, number: 'INV-0002' }); await refused(409, { ...cells, version: 1 });

  // earlier versions stay, and an old number still finds the bill
  const v = await s.ok('GET', `invoices/${iid}/versions`); assert.equal(v.length, i.version - 1);
  assert.deepEqual([v.at(-1).number, v.at(-1).data.total_cents, v.at(-1).data.customer.name, v.at(-1).data.lines.length], [first, 540000, 'Shop A', 2]);
  assert(!JSON.stringify(v).includes('cost_cents')); assert((await s.ok('GET', `search?q=${first}`)).some((x) => x.id === iid));

  // a number typed by hand never blocks the next bill
  const free = (n) => ({ ...base, customer_id: B, order_id: null, sheet_ids: [], lines: [line(null, null, null, 12, 100)], expect_total: 1200, ...n });
  const next = Number((await a.ok('GET', 'bootstrap')).billTypes.find((t) => t.key === 'company').next), num = (k) => 'INV-' + String(k).padStart(4, '0');
  await good({ ...cells, type_key: 'company', number: num(next) });
  assert.equal((await s.ok('PUT', `invoices/${uid()}`, free())).number, num(next + 1));

  // two people editing at once: one wins, nothing is half saved
  const two = await Promise.all([1, 2].map((k) => edit(s, { ...cells, type_key: 'company', notes: 'n' + k, cells: [{ sheet_id: x1.id, r: 'whitehl', c: '30', s: 18 + k }], lines: [{ ...cells.lines[0], pcs: 24 + k }, ...cells.lines.slice(1)], expect_total: 1159200 + 20000 * k })));
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]); const won = two.findIndex((r) => r.status === 200) + 1;
  assert.equal((await stock())['senorita|whitehl|30'], start['senorita|whitehl|30'] - 18 - won);

  // someone allowed to change bills but not to see orders, payments or what customers owe
  const few = await join('orders', { 'bills.view': 1, 'bills.edit': 1, 'orders.view': 0 }), look = await join('orders', { 'bills.view': 1 }), pid = uid();
  await s.ok('PUT', `payments/${pid}`, { direction: 'in', customer_id: A, invoice_id: iid, date: T, method: 'cash', amount_cents: 5000 });
  const seen = await few.ok('GET', `invoices/${iid}`), had = await stock();
  assert.deepEqual([seen.payments, seen.payments_n, seen.customer_balance], [[], 1, null]);
  const body = { ...seen, version: seen.version, sheet_ids: undefined, notes: 'by few', customer_id: B, expect_total: seen.total_cents };
  await look.no(403, 'PUT', `invoices/${iid}`, body); await few.no(409, 'PUT', `invoices/${iid}`, body);
  const kept = await few.ok('PUT', `invoices/${iid}`, { ...body, move_payments: true });
  assert.deepEqual([kept.notes, kept.order_id, kept.lines.length], ['by few', oid, seen.lines.length]); assert.deepEqual(await stock(), had);
  assert.equal((await s.ok('GET', 'payments')).find((p) => p.id === pid).customer_id, B);
  const oldOnes = await few.ok('GET', `invoices/${iid}/versions`); assert.equal('credit_limit_cents' in oldOnes[0].data.customer, false); assert.equal('credit_limit_cents' in (await s.ok('GET', `invoices/${iid}/versions`))[0].data.customer, true);
  assert((await a.ok('GET', `invoices/${iid}/versions`)).some((v) => 'cost_cents' in v.data.lines[0]));
  await few.no(403, 'POST', `invoices/${iid}/void`, {}); await few.no(403, 'GET', `activity?ref=${pid}`); await few.ok('GET', `activity?ref=${iid}`);
  await (await join('stores')).no(403, 'GET', `invoices/${iid}/versions`);

  await a.ok('POST', `invoices/${iid}/void`, {}); st = await stock();
  assert.deepEqual([st['senorita|whitehl|30'], st['senorita|whitesl|32'] ?? 0, st['school-socks|l|bw']], [start['senorita|whitehl|30'], 0, 240]);
  i = await s.ok('GET', `invoices/${iid}`); await refused(409, cells);
  step('a finished bill can be edited in every part; balance, payments, cheque, order and stock follow');

  const company = { name: 'Co', address: '', email: 'e', reg: '', bank: '', footer: '', hide: ['email'], phones: [{ name: 'Owner', number: '1', show: true }, { name: 'Manager', number: '2', show: false }] }, was = await a.ok('GET', 'bootstrap');
  assert.deepEqual(was.company.phones, []);
  await a.ok('PUT', 'settings', { company, prefs: { ...was.prefs, copiesOn: true, copies: 3 } });
  const now = await a.ok('GET', 'bootstrap'); assert.deepEqual(now.company, company); assert.deepEqual([now.prefs.copiesOn, now.prefs.copies], [true, 3]);
  await a.no(400, 'PUT', 'settings', { prefs: { ...was.prefs, copies: 50 } });
  assert.equal((await s.ok('GET', 'payments?method=cheque')).every((p) => p.method === 'cheque'), true);
  assert.match((await a.ok('GET', 'activity?q=cheque%20marked'))[0].detail, /123456/);
  await s.ok('PUT', `customers/${B}`, { ...custBody, name: 'Shop B', phone: '077' }); await few.no(403, 'GET', `activity?ref=${B}`); assert.match((await a.ok('GET', `activity?ref=${B}`))[0].detail, /Phone nothing to 077/);
  // changed bills and cheques count on the dashboards, for the one who did them and as news for others
  const q = uid(); await s.ok('PUT', `payments/${q}`, pay({ customer_id: B, method: 'cheque', amount_cents: 700, cheque_no: '777001', bank: 'X', cheque_date: T }));
  for (const status of ['deposited', 'bounced']) await s.ok('POST', `payments/${q}/cheque`, { status });
  const mine = (await s.ok('GET', 'dashboard')).done.today.map((x) => x.label); assert(mine.includes('Bills changed') && mine.includes('Cheques banked'), mine.join());
  assert((await a.ok('GET', 'dashboard')).news.some((x) => x.did === 'marked a cheque as returned'));
  step('phone numbers, print copies, cheque register, what-changed history and dashboards');
}

{ // product pictures
  const jpg = (n, fill) => { const x = Buffer.alloc(n, fill); x[0] = 0xff; x[1] = 0xd8; x[2] = 0xff; x[n - 2] = 0xff; x[n - 1] = 0xd9; return x; };
  const pics = { small: jpg(9000, 1).toString('base64'), large: jpg(90000, 2).toString('base64') }, now = async (who = s) => (await who.ok('GET', 'bootstrap')).products.find((p) => p.id === 'senorita').picture;
  await s.no(403, 'PUT', 'products/senorita/picture', pics); await s.no(403, 'POST', 'products/senorita/picture/remove'); await a.no(404, 'PUT', 'products/nothing/picture', pics);
  for (const bad of [{ small: pics.small }, { ...pics, large: Buffer.from('<svg onload=alert(1)>'.repeat(20)).toString('base64') }, { ...pics, small: '%%%' }]) await a.no(400, 'PUT', 'products/senorita/picture', bad);
  await a.no(413, 'PUT', 'products/senorita/picture', { ...pics, small: jpg(50000, 1).toString('base64') }); await a.no(413, 'PUT', 'products/senorita/picture', { ...pics, large: jpg(500000, 1).toString('base64') });
  assert.equal(await now(), null);
  const v1 = (await a.ok('PUT', 'products/senorita/picture', pics)).picture; assert.equal(await now(), v1);
  let r = await s.raw(`pictures/senorita/small/${v1}`); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg'); assert.match(r.headers.get('cache-control'), /private.*immutable/); assert(Buffer.from(await r.arrayBuffer()).equals(jpg(9000, 1)));
  r = await s.raw(`pictures/senorita/large/${v1}`); assert(Buffer.from(await r.arrayBuffer()).equals(jpg(90000, 2)));
  await a.ok('PUT', 'products/senorita', { ...P.senorita, picture: null }); assert.equal(await now(), v1); // saving the product leaves the picture alone
  const v2 = (await a.ok('PUT', 'products/senorita/picture', { ...pics, small: jpg(8000, 3).toString('base64') })).picture; assert.notEqual(v2, v1);
  r = await s.raw(`pictures/senorita/small/${v1}`); assert.equal(r.headers.get('cache-control'), 'no-store'); assert.equal((await r.arrayBuffer()).byteLength, 8000); // an old address shows the new picture and is not kept
  assert.equal((await client().raw(`pictures/senorita/small/${v2}`)).status, 401);
  const did = uid(), d = client(); await a.ok('PUT', `users/${did}`, { username: 'driver9', name: 'Driver', role: 'delivery', changes: {}, key: K2 }); await d.ok('POST', 'login', { username: 'driver9', key: K2 }); assert.equal((await d.raw(`pictures/senorita/small/${v2}`)).status, 403);
  await a.ok('POST', 'products/senorita/picture/remove'); assert.equal(await now(), null); r = await s.raw(`pictures/senorita/small/${v2}`); assert.equal(r.status, 404); assert.equal(r.headers.get('cache-control'), 'no-store');
  step('product pictures: who may add and see them, what is refused, and new versions');
}

await s.ok('POST', 'password', { old: K2, key: K }); await s.no(403, 'POST', 'password', { old: K2, key: K });
await s.ok('POST', 'logout'); await s.no(401, 'GET', 'bootstrap');
const z = client(); let last; for (let k = 0; k < 12; k++) last = (await z.go('POST', 'login', { username: 'nobody', key: K })).status;
assert.equal(last, 429);
step('password change, sign-out and too many wrong tries');
console.log('ALL PASSED');
