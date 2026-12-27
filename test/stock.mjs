// Follows the stock through everything that can throw it off: node test/run.mjs stock
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
const base = process.argv[2], uid = () => crypto.randomUUID(), K = 'a'.repeat(64);
const client = () => {
  let cookie = '';
  const go = async (method, path, body) => { const r = await fetch(base + '/api/' + path, { method, headers: { cookie, ...(method === 'GET' ? {} : { origin: base, 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }); const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]; return { status: r.status, data: await r.json() }; };
  const ok = async (...a) => { const r = await go(...a); assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${JSON.stringify(r.data)}`); return r.data; };
  const no = async (st, ...a) => { const r = await go(...a); assert.equal(r.status, st, `${a[0]} ${a[1]} gave ${r.status}: ${JSON.stringify(r.data)}`); return r.data.error; };
  return { go, ok, no, raw: (path) => fetch(base + '/api/' + path, { headers: { cookie } }) };
};
let n = 0; const step = (t) => console.log(`ok ${++n} ${t}`), pause = () => new Promise((r) => setTimeout(r, 15));
const a = client(), T = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
await a.ok('POST', 'setup', { code: 'test-code', username: 'boss', name: 'Boss', key: K });
const P = Object.fromEntries((await a.ok('GET', 'bootstrap')).products.map((p) => [p.id, p])), shop = uid(), sup = uid(), party = { contact: '', phone: '', whatsapp: '', email: '', address: '', opening_cents: 0, notes: '', active: 1 };
await a.ok('PUT', `customers/${shop}`, { ...party, name: 'Shop', town: '', discount_bp: 0, discount_show: 'full', bill_type: 'company', credit_days: 0, credit_limit_cents: 0 }); await a.ok('PUT', `suppliers/${sup}`, { ...party, name: 'Factory' });
await a.ok('PUT', 'products/apsara', { ...P.apsara, low_pcs: 12, prices: [{ rg: 'white', cg: '30-34', price: 10000, list: 7000 }, { rg: 'colour', cg: '30-34', price: 10000, list: 7500 }] });
const stock = async () => Object.fromEntries((await a.ok('GET', 'stock')).map((x) => [`${x.product_id}|${x.r}|${x.c}`, x.pcs])), of = async (k) => (await stock())[k];
const count = (pid, cells, x = {}) => a.go('POST', `stock/${pid}/count`, { cells: cells.map(([r, c, pcs, was]) => ({ r, c, pcs, was })), ...x }), counted = async (...x) => { const r = await count(...x); assert.equal(r.status, 200, JSON.stringify(r.data)); };
const line = (pcs, x = {}) => ({ sheet_id: null, product_id: 'apsara', row_group: 'white', col_group: '30-34', description: 'Apsara White', unit_label: 'Doz', unit_pcs: 12, pcs, rate_cents: 10000, discountable: 1, ...x });
const bill = (lines, x = {}) => ({ type_key: 'company', title: 'INVOICE', show_company: 1, customer_id: shop, order_id: null, sheet_ids: [], date: T, due_date: null, discount_mode: 'percent', discount_value: 0, discount_show: 'full', notes: '', lines, expect_total: lines.reduce((t, l) => t + l.pcs * l.rate_cents, 0), ...x });
const W = 'apsara|white|32', B = 'apsara|white|34', w = (pcs, c = '32') => ({ r: 'white', c, pcs }), hist = (q = '?r=white&c=32') => a.ok('GET', `stock/apsara/history${q}`);

// every table as the weekly backup keeps it
const copy = async () => {
  const { id } = await a.ok('POST', 'backups'); let b; for (let i = 0; i < 200; i++) { b = (await a.ok('GET', 'backups')).list.find((x) => x.id === id); if (b.status !== 'running') break; await new Promise((r) => setTimeout(r, 150)); } assert.equal(b.status, 'ok');
  const [head, ...lines] = gunzipSync(Buffer.from(await (await a.raw(`backups/${id}/file`)).arrayBuffer())).toString().trim().split('\n').map((x) => JSON.parse(x)), cols = Object.fromEntries(head.tables.map((x) => [x.name, x.cols])), out = {}; let t;
  for (const x of lines) if (Array.isArray(x)) out[t].push(Object.fromEntries(x.map((v, i) => [cols[t][i], v]))); else if (x.t) out[t = x.t] ??= [];
  return out;
};

// a bill made before anything was counted
const early = uid(); let e = await a.ok('PUT', `invoices/${early}`, bill([line(24, { boxes: [w(24)] })])); assert.equal(await of(W), undefined);
await pause(); await counted('apsara', [['white', '32', 120, 0], ['white', '34', 66, 0]]);
assert.deepEqual([await of(W), await of(B)], [120, 66]); assert.equal((await hist())[0].note, 'First count');
assert.equal((await count('apsara', [['white', '32', 119, 120]])).status, 400); // no reason given
await a.ok('POST', `invoices/${early}/void`, {}); assert.equal(await of(W), 120);
step('opening count; a bill from before it gives nothing back when cancelled; a difference needs a reason');

// written straight on the bill: half dozens and single pieces
const id1 = uid(); let i = await a.ok('PUT', `invoices/${id1}`, bill([line(66, { boxes: [w(66)] }), line(5, { unit_label: 'Nos', unit_pcs: 1, boxes: [w(3), w(2, '34')] })]));
assert.deepEqual([await of(W), await of(B)], [51, 64]); assert.deepEqual(i.lines[0].boxes, [w(66)]);
for (const boxes of [[w(65)], [w(66, '36')], [{ r: 'black', c: '32', pcs: 66 }], [w(33), w(33)], [{ r: 'blank1', c: '32', pcs: 66 }]]) await a.no(400, 'PUT', `invoices/${uid()}`, bill([line(66, { boxes })]));
assert.equal((await a.ok('PUT', `invoices/${id1}`, bill([line(66, { boxes: [w(66)] })]))).version, 1); assert.equal(await of(W), 51); // sent twice
const edit = async (lines, x = {}) => (i = await a.ok('PUT', `invoices/${id1}`, { ...bill(lines, x), version: i.version }));
await edit(i.lines, { notes: 'only a note' }); assert.equal(await of(W), 51);
await edit([{ ...i.lines[0], pcs: 60, boxes: [w(48), w(12, '34')] }, i.lines[1]]); assert.deepEqual([await of(W), await of(B)], [69, 52]);
await edit(i.lines.map(({ boxes, ...l }) => l)); assert.deepEqual([await of(W), await of(B)], [69, 52]); // a page that does not know about sizes
await edit([i.lines[0]]); assert.deepEqual([await of(W), await of(B)], [72, 54]);
const two = await Promise.all([24, 36].map((k) => a.go('PUT', `invoices/${id1}`, { ...bill([{ ...i.lines[0], pcs: k, boxes: [w(k)] }]), version: i.version }))); assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]);
assert.equal(await of(W), 120 - (two[0].status === 200 ? 24 : 36));
const both = await Promise.all([1, 2].map(() => a.go('POST', `invoices/${id1}/void`, {}))); assert(both.every((r) => r.status === 200)); assert.deepEqual([await of(W), await of(B)], [120, 66]);
let h = await hist(); assert.equal(h[0].note, 'Bill cancelled'); assert.equal(h.reduce((t, x) => t + x.pcs, 0), 120); assert.equal(h[0].user_name, 'Boss'); assert.equal(h[0].party, 'Shop');
step('direct bills move exact sizes; edits by the difference; cancelling puts all back once and stays on record');

// many bills on the same size at once
await Promise.all(Array.from({ length: 6 }, () => a.ok('PUT', `invoices/${uid()}`, bill([line(5, { boxes: [w(5)] })])))); assert.equal(await of(W), 90);
// one size in the group needs no choosing
await counted('school-socks', [['l', 'bw', 48, 0]]); await a.ok('PUT', `invoices/${uid()}`, bill([line(12, { product_id: 'school-socks', row_group: 'l', col_group: 'bw', description: 'Socks' })])); assert.equal(await of('school-socks|l|bw'), 36);
// sizes not said: listed, and sorted out later or by a new count
const id2 = uid(); let k = await a.ok('PUT', `invoices/${id2}`, bill([line(12)])); assert.deepEqual(k.unplaced, ['Apsara White']); assert.equal(await of(W), 90);
let o = await a.ok('GET', 'stock/open'); assert.equal(o.bills[0].id, id2);
k = await a.ok('PUT', `invoices/${id2}`, { ...bill([{ ...k.lines[0], boxes: [w(12)] }]), version: k.version }); assert.equal(await of(W), 78); assert.deepEqual(k.unplaced, []); assert.equal((await a.ok('GET', 'stock/open')).bills.length, 0);
const id3 = uid(); k = await a.ok('PUT', `invoices/${id3}`, bill([line(6)])); await pause(); await counted('apsara', [['white', '32', 72, 78], ['white', '34', 66, 66]], { reason: 'Counted wrong before' }); assert.equal((await a.ok('GET', 'stock/open')).bills.length, 0);
k = await a.ok('PUT', `invoices/${id3}`, { ...bill([{ ...k.lines[0], boxes: [w(6)] }]), version: k.version }); assert.equal(await of(W), 72); // already seen by the count
step('bills at the same moment all count; missing sizes are listed until chosen or counted again, never taken twice');

// counting while someone sells, the same count twice, and two people counting
await a.ok('PUT', `invoices/${uid()}`, bill([line(2, { boxes: [w(2)] })]));
assert.match((await count('apsara', [['white', '32', 72, 72]], { reason: 'x' })).data.error, /White 32/); assert.equal(await of(W), 70);
const batch = uid(); for (let x = 0; x < 2; x++) await counted('apsara', [['white', '32', 69, 70], ['white', '34', 66, 66]], { id: batch, reason: 'Damaged' }); assert.equal(await of(W), 69);
const race = await Promise.all([60, 61].map((x) => count('apsara', [['white', '32', x, 69]], { reason: 'Lost' }))); assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]); assert.equal(await of(W), race[0].status === 200 ? 60 : 61);
await counted('apsara', [['white', '32', 69, await of(W)]], { reason: 'Found more' });
h = await hist(); assert.deepEqual([h[0].note, h[0].counted, h[0].user_name], ['Found more', 69, 'Boss']); assert((await hist('?r=white&c=34')).some((x) => x.pcs === 0 && x.counted === 66));
assert.match((await a.ok('GET', 'activity?q=Counted')).find((x) => /Damaged/.test(x.detail)).detail, /White 32 5\+10 to 5\.75 Doz/);
step('a count that something moved under is refused; every count keeps who, why, before and after');

// supplier goods: short, corrected, the rest later
const po = uid(), sh = { id: uid(), product_id: 'apsara', title: 'Apsara', layout: P.apsara.layout, unit_label: 'Doz', unit_pcs: 12, cells: [{ r: 'white', c: '32', o: 120, s: null }, { r: 'blank1', c: '32', o: 12, s: 12 }] }, buy = { kind: 'supplier', supplier_id: sup, date: T, notes: '', sheets: [sh] };
let p = await a.ok('PUT', `orders/${po}`, { ...buy, status: 'sent' }); assert.equal(await of(W), 69);
const recv = async (s) => { sh.cells[0].s = s; p = await a.ok('PUT', `orders/${po}`, { ...buy, status: 'received', version: p.version }); return of(W); };
assert.equal(await recv(90), 159); assert.equal(await recv(90), 159); assert.equal(await recv(80), 149); assert.equal(await recv(120), 189); assert.equal(await of('apsara|blank1|32'), undefined);
await a.no(409, 'PUT', `orders/${po}`, { ...buy, status: 'sent', version: p.version }); h = await hist(); assert.deepEqual(h.slice(0, 3).map((x) => x.pcs), [40, -10, 90]);
step('supplier goods add what really arrived; a correction moves the difference and keeps the history');

// checked with another amount than ordered
const co = uid(), cs = { ...sh, id: uid(), cells: [{ r: 'white', c: '32', o: 24, s: 18 }] }; await a.ok('PUT', `orders/${co}`, { kind: 'customer', customer_id: shop, date: T, notes: '', status: 'checked', sheets: [cs] }); assert.equal(await of(W), 189);
const cb = uid(); await a.ok('PUT', `invoices/${cb}`, bill([{ ...line(18), sheet_id: cs.id }, line(2, { boxes: [w(2)] })], { order_id: co, sheet_ids: [cs.id] })); assert.equal(await of(W), 169);
assert.equal((await a.ok('GET', 'stock/open')).packed.find((x) => x.c === '32').pcs, 18);
step('an order takes out what was found, not what was ordered; packed goods are shown to whoever counts');

// goods returned
const ret = (x) => ({ direction: 'in', customer_id: shop, date: T, method: 'return', notes: '', ...x }), it = (pcs, value, x = {}) => ({ product_id: 'apsara', row_group: 'white', col_group: '30-34', damaged: 0, boxes: [w(pcs)], value_cents: value, ...x }), r1 = uid();
await a.no(400, 'PUT', `payments/${uid()}`, ret({ amount_cents: 60000, items: [it(6, 50000)] })); await a.no(400, 'PUT', `payments/${uid()}`, ret({ amount_cents: 210000, invoice_id: cb, items: [it(21, 210000)] }));
await a.ok('PUT', `payments/${r1}`, ret({ amount_cents: 80000, invoice_id: cb, items: [it(6, 60000), it(2, 20000, { damaged: 1 })] })); assert.equal(await of(W), 175);
const back = (await copy()); assert.deepEqual(back.return_items.map((x) => [x.payment_id, x.row_group, x.col_group, x.description, x.pcs, x.value_cents, x.cost_cents, x.damaged]).sort((x, y) => y[4] - x[4]), [[r1, 'white', '30-34', 'Apsara White 30/32/34', 6, 60000, 7000, 0], [r1, 'white', '30-34', 'Apsara White 30/32/34', 2, 20000, 7000, 1]]); assert(back.stock_counts.length > 3);
assert(!JSON.stringify(await a.ok('GET', `payments/${r1}/goods`)).includes('cost')); await a.no(400, 'PUT', `payments/${uid()}`, ret({ amount_cents: 130000, invoice_id: cb, items: [it(13, 130000)] }));
for (let x = 0; x < 2; x++) await a.ok('POST', `payments/${r1}/void`, {}); assert.equal(await of(W), 169); await a.ok('PUT', `payments/${uid()}`, ret({ amount_cents: 1000, no_goods: true }));
const r2 = uid(); await a.ok('PUT', `payments/${r2}`, ret({ amount_cents: 10000 })); o = await a.ok('GET', 'stock/open'); assert.deepEqual(o.returns.map((x) => x.id), [r2]);
await a.ok('POST', `payments/${r2}/goods`, { items: [it(1, 10000)] }); await a.no(409, 'POST', `payments/${r2}/goods`, { items: [it(1, 10000)] }); assert.equal(await of(W), 170); assert.equal((await a.ok('GET', 'stock/open')).returns.length, 0);
assert.equal((await copy()).return_items.find((x) => x.payment_id === r2).cost_cents, null);
await a.ok('PUT', `payments/${uid()}`, { direction: 'out', supplier_id: sup, date: T, method: 'return', notes: '', amount_cents: 70000, items: [it(10, 70000)] }); assert.equal(await of(W), 160);
step('returned goods go back on the shelf, damaged ones do not, and goods sent back to a supplier leave');

// goods brought by a delivery person wait until the office takes them in, and are counted once
const bo = uid(), bs = { ...sh, id: uid(), cells: [{ r: 'white', c: '32', o: 24, s: null }] }, bbuy = { kind: 'supplier', supplier_id: sup, date: T, notes: '', sheets: [bs] }; let bp = await a.ok('PUT', `orders/${bo}`, { ...bbuy, status: 'sent' });
const trip = async (x, items = []) => { const t = uid(); let d = await a.ok('PUT', `deliveries/${t}`, { place: 'Test Place', address: '', contact: '', phone: '', phone2: '', parcels: '', notes: '', due_date: null, works_for: 'company', carrier_name: 'Rider', carrier_phone: '', assignee_id: null, ...x }); for (const i of items) d = await a.ok('POST', `deliveries/${t}/items`, { id: uid(), ...i }); return a.ok('POST', `deliveries/${t}/step`, { to: 'done', version: d.version }); };
const waits = async () => { const x = await a.ok('GET', 'stock/open'); return [x.pickups.map((y) => y.order_id), x.brought.map((y) => y.notes)]; }, told = async () => (await a.ok('GET', 'alerts')).filter((x) => /^(Take in the goods|Record the return)/.test(x.text)).length;
await trip({ kind: 'collect', supplier_id: sup, order_id: bo }); assert.equal(await of(W), 160); assert.deepEqual(await waits(), [[bo], []]); assert.equal(await told(), 1);
bs.cells[0].s = 24; bp = await a.ok('GET', `orders/${bo}`); await a.ok('PUT', `orders/${bo}`, { ...bbuy, status: 'received', version: bp.version }); assert.equal(await of(W), 184); assert.deepEqual(await waits(), [[], []]);
await trip({ kind: 'deliver', customer_id: shop }, [{ kind: 'return', notes: '6 white 32' }]); assert.equal(await of(W), 184); assert.deepEqual(await waits(), [[], ['6 white 32']]); assert.equal(await told(), 1);
await a.ok('PUT', `payments/${uid()}`, ret({ amount_cents: 60000, items: [it(6, 60000)] })); assert.equal(await of(W), 190); assert.deepEqual(await waits(), [[], []]); assert.equal(await told(), 0);
step('collected goods and returns are announced until the office takes them in, and counted once');

// low, finished, below zero, and sizes that cannot vanish
await counted('apsara', [['white', '34', 0, 66]], { reason: 'Lost or stolen' }); let al = (await a.ok('GET', 'alerts')).filter((x) => x.kind === 'stock'); assert.match(al[0].detail, /1 size at or under the low level, 1 of them finished/);
await a.ok('PUT', `invoices/${uid()}`, bill([line(3, { boxes: [w(3, '34')] })])); al = (await a.ok('GET', 'alerts')).filter((x) => x.kind === 'stock'); assert.deepEqual(al.map((x) => x.text), ['Count Apsara again']);
const now = (await a.ok('GET', 'bootstrap')).products.find((x) => x.id === 'apsara'); assert.match(await a.no(409, 'PUT', 'products/apsara', { ...now, layout: { ...now.layout, cols: now.layout.cols.filter((x) => x.id !== '32') } }), /White 32 still has stock/);
await a.ok('PUT', 'products/apsara', { ...now, layout: { ...now.layout, cols: now.layout.cols.filter((x) => x.id !== '40'), colGroups: now.layout.colGroups.filter((x) => x.id !== '40') } });
step('low, finished and impossible figures are announced; a size with stock cannot be taken off the sheet');

const join = async (role) => { const c = client(), username = role + 'x'; await a.ok('PUT', `users/${uid()}`, { username, name: role, role, changes: {}, key: K }); await c.ok('POST', 'login', { username, key: K }); return c; };
const st = await join('stores'), acc = await join('accounts'), tk = await join('orders');
assert((await st.ok('GET', 'stock/apsara/history')).every((x) => x.party === null && x.link === null)); assert.deepEqual([(o = await st.ok('GET', 'stock/open')).bills, o.returns], [[], []]); await st.ok('POST', 'stock/apsara/count', { cells: [{ r: 'black', c: '32', pcs: 5 }] });
for (const x of ['stock/open', 'stock/apsara/history']) await acc.no(403, 'GET', x); await tk.no(403, 'POST', 'stock/apsara/count', { cells: [] }); await tk.no(403, 'GET', `payments/${r2}/goods`);
const sum = {}; for (const m of (await copy()).stock_moves) sum[`${m.product_id}|${m.row_id}|${m.col_id}`] = (sum[`${m.product_id}|${m.row_id}|${m.col_id}`] ?? 0) + m.pcs; for (const [x, v] of Object.entries(await stock())) assert.equal(v, sum[x] ?? 0, x);
step('each login sees only its part, and every figure is the sum of its history');
console.log('ALL STOCK CHECKS PASSED');
