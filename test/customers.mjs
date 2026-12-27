// Usual discounts and customer details on the server: node test/run.mjs customers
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
let n = 0; const step = (t) => console.log(`ok ${++n} ${t}`), a = client(), T = new Date().toISOString().slice(0, 10);
await a.ok('POST', 'setup', { code: 'test-code', username: 'boss', name: 'Boss', key: K });
const join = async (role) => { const c = client(); await a.ok('PUT', `users/${uid()}`, { username: role, name: role, role, changes: {}, key: K }); await c.ok('POST', 'login', { username: role, key: K }); return c; };
const taker = await join('orders'), acc = await join('accounts');
const shop = uid(), full = { name: 'Shop', town: '', contact: '', phone: '', whatsapp: '', email: '', address: '', opening_cents: 0, notes: 'private', active: 1, discount_bp: 1000, discount_show: 'full', bill_type: null, credit_days: 0, credit_limit_cents: 0 };
const seen = async (c = a) => (await c.ok('GET', 'bootstrap')).customers.find((x) => x.id === shop);

// details, also from a page that does not know them yet
await a.ok('PUT', `customers/${shop}`, full); assert.deepEqual([(await seen()).details, (await seen()).discounts], [[], {}]);
const details = [{ label: 'Route or area', value: 'North' }, { label: 'Birthday', value: '1 May' }];
await a.ok('PUT', `customers/${shop}`, { ...full, details: [...details, { label: 'Closed on', value: ' ' }] }); assert.deepEqual((await seen()).details, details);
await a.ok('PUT', `customers/${shop}`, { ...full, town: 'New' }); assert.deepEqual((await seen()).details, details);
await a.no(400, 'PUT', `customers/${shop}`, { ...full, details: [{ label: '', value: 'x' }] }); await a.no(400, 'PUT', `customers/${shop}`, { ...full, details: [{ label: 'A', value: 'x' }, { label: 'a', value: 'y' }] });
await taker.ok('PUT', `customers/${shop}`, { ...(await seen(taker)), details: [...details, { label: 'Shop size', value: 'Big' }] }); assert.equal((await seen()).details.length, 3);
step('details are kept, checked, and safe from an older page');

// discounts
const D = { discount_bp: 1000, discount_show: 'full', discounts: { apsara: 500, panties: 0, 'school-socks': 300 } };
await taker.no(403, 'PUT', `customers/${shop}/discounts`, D); await a.no(404, 'PUT', `customers/${uid()}/discounts`, D);
for (const bad of [{ nope: 100 }, { apsara: 10001 }, { apsara: -1 }, { apsara: null }, []]) await a.no(400, 'PUT', `customers/${shop}/discounts`, { ...D, discounts: bad });
await acc.ok('PUT', `customers/${shop}/discounts`, D); assert.deepEqual((await seen()).discounts, D.discounts);
assert.deepEqual([(await seen(taker)).discounts, (await seen(taker)).discount_bp], [{}, 0]);
await taker.ok('PUT', `customers/${shop}`, { ...(await seen(taker)), phone: '077' }); let c = await seen(); assert.deepEqual([c.discounts, c.discount_bp, c.phone], [D.discounts, 1000, '077']);
const log = (await a.ok('GET', `activity?ref=${shop}`)).find((x) => x.action === 'Changed discounts'); assert.match(log.detail, /Apsara 5%, Panties none, School Socks 3%/);
step('discounts are saved only by people who may, hidden from the rest, and written in the history');

// bills
const line = (product_id, row_group, col_group, rate_cents, discount_bp = null, discountable = 1) => ({ sheet_id: null, product_id, row_group, col_group, description: product_id, unit_label: 'Doz', unit_pcs: 12, pcs: 12, rate_cents, discountable, discount_bp });
const lines = [line('senorita', 'white', '40', 10000), line('apsara', 'white', '40', 20000, 500), line('panties', 's-l', 'all', 5000, null, 0), line('school-socks', 'l', 'bw', 10000, 300)];
const bill = (l, expect_total, x = {}) => ({ type_key: 'company', title: 'INVOICE', show_company: 1, customer_id: shop, order_id: null, sheet_ids: [], date: T, due_date: null, discount_mode: 'percent', discount_value: 1000, discount_show: 'full', notes: '', lines: l, expect_total, ...x });
const total = 108000 + 228000 + 60000 + 116400, iid = uid();
await a.no(409, 'PUT', `invoices/${iid}`, bill(lines, total + 1)); await a.no(400, 'PUT', `invoices/${iid}`, bill([line('apsara', 'white', '40', 20000, 10001)], 0));
let i = await a.ok('PUT', `invoices/${iid}`, bill(lines, total));
assert.deepEqual([i.total_cents, i.discount_cents, i.lines.map((l) => l.discount_bp), i.lines.map((l) => l.net_cents)], [total, 27600, [null, 500, null, 300], [108000, 228000, 60000, 116400]]);
await a.ok('PUT', `customers/${shop}/discounts`, { discount_bp: 2000, discount_show: 'hidden', discounts: {} });
const same = await a.ok('GET', `invoices/${iid}`); assert.deepEqual([same.total_cents, same.discount_value, same.discount_show, same.lines], [i.total_cents, 1000, 'full', i.lines]);
step('a bill keeps its own discounts when the usual ones change later');

i = await a.ok('PUT', `invoices/${iid}`, bill(lines.map((l) => ({ ...l, discount_bp: null })), 540000, { discount_value: 0, version: 1 })); assert.equal(i.discount_cents, 0);
const old = (await a.ok('GET', `invoices/${iid}/versions`))[0].data; assert.deepEqual([old.lines[1].discount_bp, old.total_cents, old.customer.details, old.customer.notes], [500, total, undefined, undefined]);
assert.match((await a.ok('GET', `activity?ref=${iid}`))[0].detail, /Discount 10% on 1 of 4, 5% on 1 of 4, 3% on 1 of 4 to none/);
i = await a.ok('PUT', `invoices/${iid}`, bill(lines, 540000 - 5000, { discount_mode: 'amount', discount_value: 5000, version: 2 })); assert(i.lines.every((l) => l.discount_bp === null));
step('a discount can be taken off or changed on one bill, and the earlier bill stays on record');

// special prices remember whether a discount came off them
const prices = async () => Object.fromEntries((await a.ok('GET', `customers/${shop}/prices`)).map((x) => [x.product_id, [x.price, x.plus_discount]]));
await a.ok('PUT', `customers/${shop}/prices`, { prices: [{ product_id: 'panties', rg: 's-l', cg: 'all', price: 4000 }] }); assert.deepEqual(await prices(), { panties: [4000, 0] });
await a.ok('PUT', `invoices/${uid()}`, bill([{ ...lines[0], keep: 'customer' }, { ...lines[2], keep: 'customer' }], 168000)); assert.deepEqual(await prices(), { senorita: [10000, 1], panties: [5000, 0] });
await a.ok('PUT', `customers/${shop}/prices`, { prices: [{ product_id: 'senorita', rg: 'white', cg: '40', price: 9000 }, { product_id: 'panties', rg: 's-l', cg: 'all', price: 4000, plus_discount: 1 }] }); assert.deepEqual(await prices(), { senorita: [9000, 1], panties: [4000, 1] });
step('a special price is not discounted twice');

// profit with a different discount on each line, shown or taken off the rates, and goods that come back
{
  const p = (await a.ok('GET', 'bootstrap')).products, day = '2026-01-10', prof = () => a.ok('GET', `reports/profit?from=${day}&to=${day}`), cost = { senorita: 7000, apsara: 15000, panties: 3000, 'school-socks': 6000 };
  for (const [k, v] of Object.entries(cost)) { const l = lines.find((x) => x.product_id === k), x = p.find((y) => y.id === k); await a.ok('PUT', `products/${k}`, { ...x, buy_discount_bp: 0, prices: [{ rg: l.row_group, cg: l.col_group, price: l.rate_cents, list: v }] }); }
  const b1 = uid(), spent = 12 * 31000; await a.ok('PUT', `invoices/${b1}`, bill(lines, total, { date: day }));
  let r = await prof(); assert.deepEqual([r.gross, r.discount, r.sales, r.cost, r.profit], [540000, 27600, total, spent, total - spent]);
  assert.deepEqual(Object.fromEntries(r.byProduct.map((x) => [x.product_id, x.sales - x.cost])), { senorita: 24000, apsara: 48000, panties: 24000, 'school-socks': 44400 });
  await a.ok('PUT', `payments/${uid()}`, { direction: 'in', customer_id: shop, invoice_id: b1, date: day, notes: '', method: 'return', amount_cents: 57000, items: [{ product_id: 'apsara', row_group: 'white', col_group: '40', damaged: 0, value_cents: 57000, boxes: [{ r: 'white', c: '40', pcs: 3 }] }] });
  r = await prof(); assert.deepEqual([r.returned, r.back, r.profit], [57000, 45000, total - spent - 12000]); assert.equal(r.byProduct.find((x) => x.product_id === 'apsara').returned, 57000);
  await a.ok('PUT', `invoices/${uid()}`, bill(lines, total, { date: day, discount_show: 'hidden' })); r = await prof(); assert.equal(r.profit, 2 * (total - spent) - 12000); assert.equal(r.byProduct.reduce((x, y) => x + y.sales, 0), r.sales);
}
step('profit follows the discount of each line, and goods that come back at it');
console.log('ALL PASSED');
