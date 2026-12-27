// Goods given for labeling, what comes back, transport and pay: node test/run.mjs labeling
import assert from 'node:assert/strict';
const base = process.argv[2], uid = () => crypto.randomUUID(), K = 'a'.repeat(64);
const client = () => {
  let cookie = '';
  const go = async (method, path, body) => { const r = await fetch(base + '/api/' + path, { method, headers: { cookie, ...(method === 'GET' ? {} : { origin: base, 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }); const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]; return { status: r.status, data: await r.json() }; };
  const ok = async (...a) => { const r = await go(...a); assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${JSON.stringify(r.data)}`); return r.data; };
  const no = async (st, ...a) => { const r = await go(...a); assert.equal(r.status, st, `${a[0]} ${a[1]} gave ${r.status}: ${JSON.stringify(r.data)}`); return r.data.error; };
  return { go, ok, no };
};
let n = 0; const step = (t) => console.log(`ok ${++n} ${t}`);
const day = (k = 0) => new Date(Date.now() + 5.5 * 36e5 + k * 864e5).toISOString().slice(0, 10), T = day(), M = T.slice(0, 7), D = 12;
const a = client(); await a.ok('POST', 'setup', { code: 'test-code', username: 'boss', name: 'Boss', key: K });
const join = async (username, name, role, changes = {}) => { const id = uid(), c = client(); await a.ok('PUT', `users/${id}`, { username, name, role, changes, key: K }); await c.ok('POST', 'login', { username, key: K }); return Object.assign(c, { id }); };
const [w, v, m, st, acc] = [await join('worker', 'Worker One', 'labeling'), await join('other', 'Worker Two', 'labeling'), await join('mgr', 'Manager', 'manager'), await join('stores', 'Stores', 'stores', { 'labeling.manage': 1 }), await join('acc', 'Accounts', 'accounts')];
const S = 'school-socks', L = (r, c, pcs) => ({ product_id: S, r, c, pcs }), one = (id) => a.ok('GET', `labeling/workers/${id}`), sheet = () => one(w.id);
const give = (id, lines, x = {}, who = a) => who.go('PUT', `labeling/batches/${id}`, { worker_id: w.id, date: T, notes: '', materials: [], lines, ...x }), back = (lines, x = {}, who = a, id = uid()) => who.go('PUT', `labeling/receipts/${id}`, { worker_id: w.id, date: T, notes: '', lines, ...x });
const good = async (p) => { const r = await p; assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; }, bad = async (st, p) => { const r = await p; assert.equal(r.status, st, JSON.stringify(r.data)); return r.data.error; };
const stock = async (r, c) => (await a.ok('GET', 'stock')).find((x) => x.product_id === S && x.r === r && x.c === c)?.pcs, count = (cells, x = {}) => a.go('POST', `stock/${S}/count`, { cells, ...x });
const layout = (await a.ok('GET', 'bootstrap')).products.find((p) => p.id === S).layout, rows = layout.rows.filter((r) => !r.blank).map((r) => r.id), cols = layout.cols.map((c) => c.id), [R, R2] = rows, C = cols[0];

await good(count([{ r: R, c: C, pcs: 100 * D, was: 0 }, { r: R2, c: C, pcs: 50 * D, was: 0 }]));
const b1 = uid(), x1 = await good(give(b1, [L(R, C, 50 * D), L(R2, C, 20 * D)], { materials: [{ name: 'Tags', qty: 840 }, { name: 'Pins', qty: 2 }], fare: { id: uid(), amount_cents: 50000, paid_by: 'company' } }));
assert.match(x1.number, /^LBL-/); assert.equal((await good(give(b1, [L(R, C, 50 * D)]))).number, x1.number); // sent twice changes nothing
let s = await sheet(); assert.equal(s.batches.length, 1); assert.deepEqual(s.batches[0].materials, [{ name: 'Tags', qty: 840 }, { name: 'Pins', qty: 2 }]); assert.equal(s.due.total_cents, 0);
assert((await a.ok('GET', 'labeling')).materials.includes('Pins')); assert.equal(await stock(R, C), 100 * D);
const [l1, l2] = s.batches[0].lines; assert.deepEqual([l1.pcs, l2.pcs], [600, 240]);
await bad(400, give(uid(), [])); await bad(400, give(uid(), [L('nope', C, 12)])); await bad(400, give(uid(), [L(R, C, 12), L(R, C, 12)])); await bad(400, give(uid(), [L(R, C, 12)], { worker_id: m.id }));
step('goods, tags and other things are given; they stay in the stock; a new thing is remembered');

await good(back([{ line_id: l1.id, pcs: 25 * D }]));
s = await sheet(); assert.equal(s.batches[0].lines[0].back_pcs, 300); assert.equal(s.due.total_cents, 25 * 6000);
assert.match(await bad(409, back([{ line_id: l1.id, pcs: 25 * D + 1 }])), /25/); await bad(409, back([{ line_id: l1.id, pcs: 1 }], { worker_id: v.id }));
const twice = uid(); await good(back([{ line_id: l1.id, pcs: 5 * D }], {}, a, twice)); await good(back([{ line_id: l1.id, pcs: 5 * D }], {}, a, twice)); assert.equal((await sheet()).batches[0].lines[0].back_pcs, 360);
const race = await Promise.all(Array.from({ length: 4 }, () => back([{ line_id: l1.id, pcs: 15 * D }]))); assert.equal(race.filter((r) => r.status === 200).length, 1, JSON.stringify(race)); assert(race.every((r) => [200, 409].includes(r.status)));
s = await sheet(); assert.equal(s.batches[0].lines[0].back_pcs, 45 * D); assert.equal(s.due.pcs, 45 * D);
await a.ok('POST', `labeling/receipts/${twice}/remove`); await a.no(409, 'POST', `labeling/receipts/${twice}/remove`); assert.equal((await sheet()).due.pcs, 40 * D);
step('goods come back part by part, never more than was given, also when several people save at once');

await w.ok('POST', 'labeling/done', { lines: [{ id: l2.id, pcs: 10 * D }] }); await w.no(400, 'POST', 'labeling/done', { lines: [{ id: l2.id, pcs: 21 * D }] }); await v.no(404, 'POST', 'labeling/done', { lines: [{ id: l2.id, pcs: 12 }] });
const o = (await a.ok('GET', 'labeling')).workers.find((x) => x.id === w.id); assert.deepEqual([o.out, o.ready, o.due.pcs], [30 * D, 10 * D, 40 * D]);
assert((await a.ok('GET', 'dashboard')).alerts.some((x) => x.kind === 'labeling' && /Worker One/.test(x.text)));
step('a finished note tells the office what to collect and does not change the pay');

// what a labeling person can reach
const mine = await w.ok('GET', `labeling/mine?worker=${v.id}&id=${v.id}`); assert.equal(mine.worker.id, w.id); assert.equal((await v.ok('GET', 'labeling/mine')).batches.length, 0);
for (const p of ['labeling', `labeling/workers/${w.id}`, `labeling/workers/${v.id}`, 'customers', 'customers/balances', 'invoices', 'orders', 'payments', 'expenses', 'reports', 'reports/profit', 'stock', 'stock/open', 'suppliers', 'users', 'deliveries', 'activity', 'backups', 'search?q=a']) { const r = await w.go('GET', p); assert([403, 404].includes(r.status) || (r.status === 200 && JSON.stringify(r.data).length < 60), `${p}: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); }
for (const [k, p] of [['PUT', `labeling/batches/${uid()}`], ['PUT', `labeling/receipts/${uid()}`], ['PUT', `labeling/fares/${uid()}`], ['PUT', `labeling/payments/${uid()}`], ['PUT', 'labeling/settings'], ['POST', `labeling/batches/${b1}/cancel`]]) { await w.no(403, k, p, {}); await acc.no(403, k, p, {}); }
await a.ok('PUT', `customers/${uid()}`, { name: 'Secret Shop', town: '', contact: '', phone: '', whatsapp: '', email: '', address: '', opening_cents: 0, notes: '', active: 1, discount_bp: 0, discount_show: 'full', bill_type: 'company', credit_days: 0, credit_limit_cents: 0 });
const boot = await w.ok('GET', 'bootstrap'), seen = JSON.stringify([boot, await w.ok('GET', 'dashboard'), await w.ok('GET', 'alerts'), mine]); assert(!/Secret Shop|"list"|cost_|profit|Worker Two/.test(seen)); assert(!boot.products?.length, 'no products or prices'); assert(!/"price"/.test(seen));
assert((await w.ok('GET', 'dashboard')).alerts.some((x) => /New goods|Sign/.test(x.text)) || mine.batches[0].lines[1].done_pcs > 0);
const half = await st.ok('GET', `labeling/workers/${w.id}`); assert.equal(half.due, null); assert.equal(half.rate_cents, null); assert.deepEqual(half.payments, []); await st.no(403, 'PUT', `labeling/payments/${uid()}`, {}); assert((await st.ok('GET', 'labeling')).workers.every((x) => x.due === null));
step('a labeling person reaches only their own work and pay; people who only give goods see no pay');

const f = uid(); await m.ok('PUT', `labeling/fares/${f}`, { worker_id: w.id, date: T, amount_cents: 30000, paid_by: 'worker', notes: 'bus' });
s = await sheet(); assert.equal(s.due.total_cents, 40 * 6000 + 30000);
const img = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', pay = (x = {}, who = m, id = uid()) => who.go('PUT', `labeling/payments/${id}`, { worker_id: w.id, upto: T, date: T, rate_cents: 6000, notes: '', expect_total: 270000, ...x });
await bad(409, pay({ expect_total: 1 })); await bad(400, pay({ upto: day(-40), expect_total: 0 })); await bad(400, pay({ signature: 'data:image/svg+xml;base64,PHN2Zz4=' }));
const pays = await Promise.all(Array.from({ length: 4 }, () => pay())); assert.equal(pays.filter((r) => r.status === 200).length, 1, JSON.stringify(pays));
s = await sheet(); assert.equal(s.due.total_cents, 0); assert.equal(s.payments.length, 1); const pid = s.payments[0].id; assert.equal(s.payments[0].month, M); assert(!('signature' in s.payments[0]));
let ex = await a.ok('GET', 'expenses'); ex = ex.list ?? ex; const live = () => ex.filter((x) => !x.void && /^Labeling/.test(x.category)).map((x) => x.amount_cents).sort((p, q) => p - q); assert.deepEqual(live(), [50000, 270000]);
await a.no(409, 'POST', `expenses/${pid}/void`, {}); await a.no(409, 'POST', `labeling/fares/${f}/remove`); await a.no(409, 'POST', `labeling/receipts/${s.receipts[0].id}/remove`);
await v.no(404, 'GET', `labeling/payments/${pid}`); await v.no(404, 'POST', `labeling/payments/${pid}/sign`, { signature: img }); await w.ok('POST', `labeling/payments/${pid}/sign`, { signature: img }); await w.no(409, 'POST', `labeling/payments/${pid}/sign`, { signature: img });
const seenPay = await w.ok('GET', `labeling/payments/${pid}`); assert.equal(seenPay.signature, img); assert.equal(seenPay.signed_name, 'Worker One');
step('pay is dozens x rate and their transport, only once, signed only by the right person, and in Expenses by itself');

await m.ok('PUT', 'labeling/settings', { rate_cents: 7000, materials: ['Tags', 'tags', 'Boxes'] }); await good(back([{ line_id: l1.id, pcs: 10 * D }]));
s = await sheet(); assert.equal(s.due.total_cents, 70000); assert.deepEqual([s.payments[0].rate_cents, s.payments[0].amount_cents], [6000, 270000]);
await w.no(403, 'POST', `labeling/payments/${pid}/remove`); await a.ok('POST', `labeling/payments/${pid}/remove`); s = await sheet(); assert.equal(s.due.pcs, 50 * D); assert.equal(s.due.fares_cents, 30000); assert.equal(s.payments.length, 0);
ex = await a.ok('GET', 'expenses'); ex = ex.list ?? ex; assert.deepEqual(live(), [50000]);
await good(pay({ rate_cents: 7000, expect_total: 50 * 7000 + 30000, signature: img })); assert((await sheet()).payments[0].signed_at);
step('a new rate leaves old payments alone; a removed payment opens its work again');

// stock: only a loss changes it, and counting the shelf allows for what is out
await bad(400, back([{ line_id: l2.id, pcs: 0, lost: 6 }])); const lostId = uid(); await good(back([{ line_id: l2.id, pcs: 12, lost: 6 }], { notes: 'torn' }, a, lostId)); assert.equal(await stock(R2, C), 50 * D - 6);
await a.ok('POST', `labeling/receipts/${lostId}/remove`); assert.equal(await stock(R2, C), 50 * D); await good(back([{ line_id: l2.id, pcs: 12, lost: 6 }], { notes: 'torn' }));
const out = (await a.ok('GET', 'stock/open')).out; assert.deepEqual(out, [{ product_id: S, r: R2, c: C, pcs: 240 - 18 }]);
await bad(409, count([{ r: R2, c: C, pcs: 594, was: 594 }])); await good(count([{ r: R2, c: C, pcs: 594, out: 222, was: 594 }])); assert.equal(await stock(R2, C), 594);
step('lost pieces leave the stock and come back if that was a mistake; a count allows for goods that are out');

// changing and cancelling
s = await sheet(); const ver = s.batches[0].version, keep = [L(R, C, 50 * D), L(R2, C, 30 * D)];
await bad(409, give(b1, [L(R, C, 50 * D)], { version: ver })); await bad(409, give(b1, [L(R, C, 49 * D), keep[1]], { version: ver })); await bad(409, give(b1, keep, { version: ver, worker_id: v.id })); await a.no(409, 'POST', `labeling/batches/${b1}/cancel`);
const ed = await Promise.all([1, 2].map(() => give(b1, keep, { version: ver }))); assert.deepEqual(ed.map((r) => r.status).sort(), [200, 409]);
const b2 = uid(); await good(give(b2, [L(R, C, 12)], { worker_id: v.id })); await a.ok('POST', `labeling/batches/${b2}/cancel`); assert.equal((await one(v.id)).batches.length, 0);
const old = uid(), last = day(-35); await good(give(old, [L(R, C, 24)], { worker_id: v.id, date: last })); s = await one(v.id); assert.equal(s.batches.length, 1); await good(back([{ line_id: s.batches[0].lines[0].id, pcs: 24 }], { worker_id: v.id })); assert.equal((await one(v.id)).batches.length, 0); assert.equal((await a.ok('GET', `labeling/workers/${v.id}?month=${last.slice(0, 7)}`)).batches.length, 1); await a.no(400, 'GET', `labeling/workers/${v.id}?month=xx`);
// someone who stops doing this work stays on the list until they are paid
await a.ok('PUT', `users/${v.id}`, { name: 'Worker Two', role: 'labeling', active: 0, changes: {} }); assert((await a.ok('GET', 'labeling')).workers.some((x) => x.id === v.id && !x.active)); await good(pay({ worker_id: v.id, rate_cents: 7000, expect_total: 14000 })); assert(!(await a.ok('GET', 'labeling')).workers.some((x) => x.id === v.id));
step('batches can be corrected but never below what came back; older unfinished work stays on the sheet');
console.log('LABELING PASSED');
