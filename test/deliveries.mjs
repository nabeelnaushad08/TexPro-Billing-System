// Checks deliveries end to end, above all who may see what: node test/run.mjs deliveries
import assert from 'node:assert/strict';
const base = process.argv[2], uid = () => crypto.randomUUID(), K = 'a'.repeat(64);
const client = () => {
  let cookie = '';
  const go = async (method, path, body) => {
    const r = await fetch(base + '/api/' + path, { method, headers: { cookie, ...(method === 'GET' ? {} : { origin: base, 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: r.status, data: await r.json() };
  };
  const ok = async (...a) => { const r = await go(...a); assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${JSON.stringify(r.data)}`); return r.data; };
  const no = async (status, ...a) => { const r = await go(...a); assert.equal(r.status, status, `${a[0]} ${a[1]} gave ${r.status}: ${JSON.stringify(r.data)}`); return r.data.error; };
  return { go, ok, no };
};
let n = 0; const step = (t) => console.log(`ok ${++n} ${t}`);
const day = (d) => new Date(Date.now() + 5.5 * 36e5 + d * 864e5).toISOString().slice(0, 10), T = day(0);
const boss = client(), man = client(), acc = client(), ann = client(), ben = client(), take = client();
await boss.ok('POST', 'setup', { code: 'TEST-CODE', username: 'boss', name: 'Boss', key: K });
const ids = {};
for (const [c, name, role, works_for] of [[man, 'Mano', 'manager', 'company'], [acc, 'Acca', 'accounts', 'company'], [ann, 'Ann', 'delivery', 'third'], [ben, 'Ben', 'delivery', 'company'], [take, 'Tara', 'orders', 'company']]) {
  ids[name] = uid(); const username = name.toLowerCase();
  await boss.ok('PUT', `users/${ids[name]}`, { username, name, role, works_for, phone: '0770000001', active: 1, perms: {}, key: K });
  await c.ok('POST', 'login', { username, key: K });
}
const party = { contact: 'Mr Test', phone: '0112000000', phone2: '0772000000', whatsapp: '', email: '', address: '1 Main Street', opening_cents: 0, notes: 'secret note', active: 1, lat: 6.9271, lng: 79.8612 };
const cust = uid(), sup = uid(), cb = { ...party, name: 'Test Shop', town: 'Town', discount_bp: 0, discount_show: 'full', bill_type: null, credit_days: 0, credit_limit_cents: 0 };
await boss.ok('PUT', `customers/${cust}`, cb); await boss.ok('PUT', `suppliers/${sup}`, { ...party, name: 'Factory' });
await boss.no(400, 'PUT', `customers/${cust}`, { ...cb, lat: 95 });
const { lat, lng, phone2, ...old } = cb; await boss.ok('PUT', `customers/${cust}`, old);
let c = (await boss.ok('GET', 'bootstrap')).customers[0]; assert.deepEqual([c.lat, c.lng, c.phone2], [6.9271, 79.8612, '0772000000']);
step('exact places are saved, and a page from before this update does not wipe them');

const blank = { kind: 'deliver', order_id: null, customer_id: cust, place: 'Test Shop', address: '1 Main Street', lat: 6.9, lng: 79.8, contact: 'Mr Test', phone: '0112000000', phone2: '', due_date: T, due_time: '23:59', parcels: '2 boxes', notes: '', to_collect_cents: 500000, assignee_id: null, carrier_name: '', carrier_phone: '', works_for: 'company' };
const d1 = uid();
await ann.no(403, 'PUT', `deliveries/${d1}`, blank); await take.no(403, 'PUT', `deliveries/${d1}`, blank); await take.no(403, 'GET', 'deliveries');
let d = await man.ok('PUT', `deliveries/${d1}`, blank);
assert.deepEqual([d.number, d.status], ['DEL-0001', 'new']); assert.equal((await man.ok('PUT', `deliveries/${d1}`, blank)).number, 'DEL-0001');
await man.no(400, 'PUT', `deliveries/${d1}`, { ...blank, version: d.version, assignee_id: ids.Tara });
await man.no(400, 'PUT', `deliveries/${uid()}`, { ...blank, due_time: '25:00' });
await ann.no(404, 'GET', `deliveries/${d1}`); assert.equal((await ann.ok('GET', 'deliveries')).length, 0);
d = await man.ok('PUT', `deliveries/${d1}`, { ...blank, version: d.version, assignee_id: ids.Ann, works_for: 'company' });
assert.deepEqual([d.status, d.works_for, d.carrier_name], ['assigned', 'third', 'Ann']);
await man.no(409, 'PUT', `deliveries/${d1}`, { ...blank, version: 1 });
step('only whoever is in charge can make and give out deliveries');

assert.equal((await ann.ok('GET', 'deliveries')).length, 1); assert.equal((await ben.ok('GET', 'deliveries')).length, 0);
await ben.no(404, 'GET', `deliveries/${d1}`); await ben.no(404, 'POST', `deliveries/${d1}/step`, { to: 'accepted', version: d.version }); await ben.no(404, 'POST', `deliveries/${d1}/items`, { id: uid(), kind: 'other', notes: 'x' });
const seen = await ann.ok('GET', `deliveries/${d1}`); assert.deepEqual([seen.phone, seen.contact, seen.lat], ['0112000000', 'Mr Test', 6.9]);
const boot = await ann.ok('GET', 'bootstrap'); assert.deepEqual([boot.customers.length, boot.suppliers.length, boot.products.length], [0, 0, 0]); assert(!JSON.stringify([boot, seen]).includes('secret note'));
for (const p of ['orders?kind=customer', 'invoices', 'payments', `customers/${cust}`, 'delivery-people', 'delivery-items/waiting', 'reports', 'backup', `orders/${uid()}/deliveries`]) await ann.no(403, 'GET', p);
assert((await ann.ok('GET', 'alerts')).some((a) => a.text === 'New: Deliver to Test Shop' && a.level === 'now')); assert.equal((await ben.ok('GET', 'alerts')).length, 0);
step('a delivery person sees only their own deliveries and nothing else of the business');

await ann.no(409, 'POST', `deliveries/${d1}/step`, { to: 'cancelled', version: d.version });
d = await ann.ok('POST', `deliveries/${d1}/step`, { to: 'accepted', version: d.version });
await ann.no(409, 'POST', `deliveries/${d1}/step`, { to: 'on_way', version: 1 });
d = await ann.ok('POST', `deliveries/${d1}/step`, { to: 'on_way', version: d.version, lat: 6.91, lng: 79.81 });
assert.equal((await man.ok('GET', 'deliveries'))[0].status, 'on_way');
const chq = uid(), cheque = { id: chq, kind: 'cheque', amount_cents: 300000, cheque_no: '000111', bank: 'Test Bank', cheque_date: day(10), notes: '' };
await ann.no(400, 'POST', `deliveries/${d1}/items`, { ...cheque, id: uid(), cheque_no: '' }); await ann.no(400, 'POST', `deliveries/${d1}/items`, { id: uid(), kind: 'return', notes: '' });
await ann.ok('POST', `deliveries/${d1}/items`, cheque); d = await ann.ok('POST', `deliveries/${d1}/items`, cheque); assert.equal(d.items.length, 1);
const cash = uid(), wrong = uid(), ret = uid();
await ann.ok('POST', `deliveries/${d1}/items`, { id: cash, kind: 'cash', amount_cents: 200000, notes: '' }); await ann.ok('POST', `deliveries/${d1}/items`, { id: ret, kind: 'return', notes: '1 dozen' });
await ann.ok('POST', `deliveries/${d1}/items`, { id: wrong, kind: 'cash', amount_cents: 1, notes: '' }); d = await ann.ok('POST', `deliveries/${d1}/items/${wrong}/remove`); assert.equal(d.items.length, 3);
d = await ann.ok('POST', `deliveries/${d1}/step`, { to: 'done', version: d.version, received_by: 'Mr Shop', note: 'All fine', lat: 6.9, lng: 79.8 });
assert.deepEqual([d.status, d.received_by, d.result_note], ['done', 'Mr Shop', 'All fine']); await ann.no(409, 'POST', `deliveries/${d1}/step`, { to: 'reopened', version: d.version });
let dash = await ann.ok('GET', 'dashboard'); assert.deepEqual([dash.done.today, dash.news, dash.queue], [[{ label: 'Deliveries done', n: 1 }], [], []]);
dash = await man.ok('GET', 'dashboard'); assert(dash.news.some((x) => x.who === 'Ann' && x.did === 'finished a delivery' && x.what === 'DEL-0001, Test Shop' && x.link === '/deliveries/' + d1));
assert((await take.ok('GET', 'dashboard')).news.some((x) => x.did === 'finished a delivery' && !x.link.startsWith('/deliveries')));
step('accept, start, collect and deliver; the office sees each step');

assert.equal((await acc.ok('GET', `customers/${cust}`)).balance, 0);
assert.equal((await acc.ok('GET', 'delivery-items/waiting')).length, 3); assert((await acc.ok('GET', 'alerts')).some((a) => a.link === '/deliveries/collected' && a.amount === 500000));
await ann.no(403, 'POST', `delivery-items/${chq}/receive`);
const twice = await Promise.all([1, 2, 3].map(() => acc.go('POST', `delivery-items/${chq}/receive`))); assert(twice.some((r) => r.status === 200) && twice.every((r) => r.status < 500), JSON.stringify(twice));
await acc.ok('POST', `delivery-items/${cash}/receive`); await acc.ok('POST', `delivery-items/${ret}/receive`);
const pays = await acc.ok('GET', 'payments'); assert.equal(pays.length, 2); const p = pays.find((x) => x.id === chq);
assert.deepEqual([p.method, p.amount_cents, p.cheque_no, p.cheque_status, p.customer_id], ['cheque', 300000, '000111', 'in_hand', cust]);
assert.equal((await acc.ok('GET', `customers/${cust}`)).balance, -500000); await ann.no(409, 'POST', `deliveries/${d1}/items/${chq}/remove`);
step('a collected cheque becomes one payment, only once the office has it');

const sheets = (await boss.ok('GET', 'bootstrap')).products.find((x) => x.id === 'senorita'), sh = { id: uid(), product_id: 'senorita', title: 'Senorita', layout: sheets.layout, unit_label: 'Doz', unit_pcs: 12, cells: [{ r: 'whitehl', c: '32', o: 12, s: 12 }] }, oid = uid();
let o = await boss.ok('PUT', `orders/${oid}`, { kind: 'customer', customer_id: cust, date: T, due_date: T, notes: '', status: 'checked', sheets: [sh] });
await boss.ok('PUT', `invoices/${uid()}`, { type_key: 'company', title: 'INVOICE', show_company: 1, customer_id: cust, order_id: oid, sheet_ids: [sh.id], date: T, due_date: null, discount_mode: 'percent', discount_value: 0, discount_show: 'full', notes: '', expect_total: 120000, lines: [{ sheet_id: sh.id, product_id: 'senorita', row_group: 'white', col_group: '30-34', description: 'x', unit_label: 'Doz', unit_pcs: 12, pcs: 12, rate_cents: 10000, discountable: 1 }] });
const d2 = uid(); await man.no(400, 'PUT', `deliveries/${uid()}`, { ...blank, kind: 'collect', customer_id: undefined, supplier_id: sup, to_collect_cents: null, order_id: oid });
d = await man.ok('PUT', `deliveries/${d2}`, { ...blank, order_id: oid, assignee_id: ids.Ben }); assert.deepEqual(d.goods, ['Senorita 1 Doz']);
assert(!(await man.ok('GET', 'alerts')).some((a) => a.link === `/orders/${oid}`));
await boss.no(409, 'POST', `orders/${oid}/status`, { status: 'delivered' });
let r = await ben.ok('POST', `deliveries/${d2}/step`, { to: 'declined', version: d.version, note: 'Bike broken' }); assert(r.gone); await ben.no(404, 'GET', `deliveries/${d2}`);
d = await man.ok('GET', `deliveries/${d2}`); assert.deepEqual([d.status, d.assignee_id], ['new', null]);
d = await man.ok('PUT', `deliveries/${d2}`, { ...d, assignee_id: null, carrier_name: 'City Couriers', carrier_phone: '0115', works_for: 'third' }); assert.equal(d.status, 'assigned');
d = await man.ok('POST', `deliveries/${d2}/step`, { to: 'done', version: d.version }); assert.equal((await boss.ok('GET', `orders/${oid}`)).status, 'delivered');
d = await man.ok('POST', `deliveries/${d2}/step`, { to: 'reopened', version: d.version }); assert.equal((await boss.ok('GET', `orders/${oid}`)).status, 'billed');
await man.no(400, 'POST', `deliveries/${d2}/step`, { to: 'failed', version: d.version }); d = await man.ok('POST', `deliveries/${d2}/step`, { to: 'failed', version: d.version, note: 'Shop closed' });
assert((await man.ok('GET', 'alerts')).some((a) => a.text === 'Not delivered: Test Shop'));
step('an order follows its delivery; saying no, couriers without a sign-in, and failed deliveries');

const d3 = uid(), pick = { ...blank, kind: 'collect', customer_id: null, supplier_id: sup, place: 'Factory', to_collect_cents: null, assignee_id: ids.Ben, due_date: day(-1), lat: 7.1, lng: 80.1, keep_place: true };
await man.no(400, 'PUT', `deliveries/${uid()}`, { ...pick, to_collect_cents: 5 }); d = await man.ok('PUT', `deliveries/${d3}`, pick);
assert.equal((await boss.ok('GET', 'bootstrap')).suppliers[0].lat, 7.1); await ben.no(400, 'POST', `deliveries/${d3}/items`, { ...cheque, id: uid() });
assert((await man.ok('GET', 'alerts')).some((a) => a.text === 'Late: Collect from Factory'));
d = await man.ok('PUT', `deliveries/${d3}`, { ...pick, keep_place: false, version: d.version, lat: null, lng: null }); d = await ben.ok('POST', `deliveries/${d3}/step`, { to: 'arrived', version: d.version, lat: 7.2, lng: 80.2 });
d = await man.ok('POST', `deliveries/${d3}/keep-spot`); assert.deepEqual([d.lat, (await boss.ok('GET', 'bootstrap')).suppliers[0].lng], [7.2, 80.2]);
step('collecting from a supplier, late reminders, and keeping the exact place');

await boss.no(400, 'PUT', 'settings', { maps: { key: 'nonsense' } }); await man.no(400, 'POST', 'place', { link: 'https://evil.example/' }); await ann.no(403, 'POST', 'place', { link: 'https://maps.app.goo.gl/x' });
assert.equal((await boss.ok('GET', 'backup')).tables.deliveries.length, 3);
step('map key, links and backup'); console.log('ALL PASSED');
