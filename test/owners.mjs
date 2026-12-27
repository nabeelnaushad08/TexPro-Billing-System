// Business reminders to the owners, only in free ways, with a pretend WhatsApp and mail service: node test/run.mjs owners
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { openMail, pretend } from './pretend.mjs';
const base = process.argv[2], uid = () => crypto.randomUUID(), K = 'a'.repeat(64), x = await pretend(base), MAIL = { user: 'me@example.com', pass: 'goodpassword', name: 'T', daily: 400 }; x.rule.mode = 'SANDBOX';
const client = () => {
  let cookie = '';
  const go = async (method, path, body) => { const r = await fetch(base + '/api/' + path, { method, headers: { cookie, ...(method === 'GET' ? {} : { origin: base, 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }); const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]; return { status: r.status, data: await r.json() }; };
  const ok = async (...a) => { const r = await go(...a); assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${JSON.stringify(r.data)}`); return r.data; };
  const no = async (status, re, ...a) => { const r = await go(...a); assert.equal(r.status, status, `${a[0]} ${a[1]} gave ${r.status}: ${JSON.stringify(r.data)}`); assert.match(r.data.error, re); };
  return { ok, no };
};
let n = 0; const t0 = Date.now(), step = (t) => console.log(`ok ${++n} ${t} (${Math.round((Date.now() - t0) / 1000)} s)`), a = client(), m = client(), SL = 5.5 * 36e5;
const T = new Date(Date.now() + SL).toISOString().slice(0, 10), day = (k) => new Date(Date.parse(T) + k * 864e5).toISOString().slice(0, 10);
/** Runs the every-minute job as if it were that time in Sri Lanka, k days from now, and gives what was sent. */
const at = async (k, hm) => { x.sent.length = 0; await x.tick(Date.parse(`${day(k)}T${hm}:00Z`) - SL); return x.sent.map((q) => ({ to: q.to, name: q.template.name.split('_')[2], p: Object.fromEntries(q.template.components[0].parameters.map((y) => [y.parameter_name, y.text])), link: q.template.components[1].parameters[0].text })); };
try {
  await a.ok('POST', 'setup', { code: 'TEST-CODE', username: 'boss', name: 'Boss', key: K });
  await a.ok('PUT', `users/${uid()}`, { username: 'mgr', name: 'Manager', role: 'manager', key: K }); await m.ok('POST', 'login', { username: 'mgr', key: K });
  for (const [q, p] of [['GET', 'owner-alerts'], ['PUT', 'owner-alerts'], ['POST', 'owner-alerts/test'], ['POST', 'owner-alerts/list'], ['POST', 'owner-alerts/wording']]) await m.no(403, /owner/i, q, p);
  const party = { town: '', discount_bp: 0, discount_show: 'full', bill_type: 'company', credit_days: 0, credit_limit_cents: 0, contact: '', phone: '', whatsapp: '', email: '', address: '', opening_cents: 0, notes: '', active: 1 }, shop = uid(), sup = uid();
  await a.ok('PUT', `customers/${shop}`, { ...party, name: 'Sample Shop' }); await a.ok('PUT', `suppliers/${sup}`, { ...party, name: 'Factory' });
  const cheque = async (dir, no, date, amount) => { const id = uid(); await a.ok('PUT', `payments/${id}`, { direction: dir, ...(dir === 'in' ? { customer_id: shop } : { supplier_id: sup }), date: T, method: 'cheque', amount_cents: amount, cheque_no: no, bank: 'Bank\nOne', cheque_date: date }); return id; };
  const c1 = await cheque('in', '111', T, 4500000);
  const how = { cheques: 'now', pay: 'now', collect: 'now', orders: 'now', stock: 'now', other: 'now' }, S = { on: true, people: [{ name: 'Kamal', phone: '077 000 0001' }, { name: 'Nimal', phone: '+94 77 000 0002' }], how, times: ['08:00'], day: '19:00', from: '08:00', to: '20:00' };
  await a.no(400, /at least one/, 'PUT', 'owner-alerts', { ...S, people: [] }); await a.no(400, /full phone/, 'PUT', 'owner-alerts', { ...S, people: [{ name: 'Kamal', phone: '12' }] });
  await a.no(400, /twice/, 'PUT', 'owner-alerts', { ...S, people: [S.people[0], { name: 'B', phone: '+94770000001' }] }); await a.no(400, /before/, 'PUT', 'owner-alerts', { ...S, from: '21:00' }); await a.no(400, /not a valid time/, 'PUT', 'owner-alerts', { ...S, times: ['25:00'] });
  step('only the owner can see or set the numbers, and a wrong number or time is refused');

  let d = await a.ok('PUT', 'owner-alerts', S); assert.deepEqual(d.set.people.map((p) => p.phone), ['94770000001', '94770000002']); assert.equal(d.connected, null); assert.match(d.preview, /Cheques: 1: Bank the cheque from Sample Shop, Rs 45,000, Cheque 111, Bank One/);
  assert.equal((await at(1, '08:00')).length, 0); assert((await a.ok('GET', 'alerts')).some((q) => q.kind === 'whatsapp' && /Nothing can reach Kamal, Nimal/.test(q.detail))); assert(!(await m.ok('GET', 'alerts')).some((q) => q.kind === 'whatsapp'));
  const wa = { phoneId: '1000001', wabaId: '1000002', appId: '1000003', token: 'goodtoken', secret: 'appsecret', daily: 250 }; x.rule.approve = false; await a.ok('PUT', 'connections/whatsapp', wa);
  assert.equal((await at(1, '08:00')).length, 0); assert.equal(x.templates.size, 4); assert([...x.templates.values()].every((t) => t.category === 'utility' && t.parameter_format === 'named' && t.components[1].buttons[0].url === `${base}/{{1}}`));
  await a.no(400, /still be checking/, 'POST', 'owner-alerts/test', { i: 0, to: '94770000001' });
  for (const t of x.templates.values()) t.status = 'APPROVED';
  step('nothing goes before WhatsApp is connected and Meta has approved the wording');

  let s = await at(1, '08:05'); assert.deepEqual(s.map((q) => [q.to, q.name]).sort(), [['94770000001', 'list'], ['94770000002', 'list']]); assert.match(s[0].p.cheques, /^1: Bank the cheque from Sample Shop, Rs 45,000/); assert.equal(s[0].p.stock, 'Nothing now'); assert.equal(s[0].link, 'home');
  for (const hm of ['08:10', '08:30', '09:30', '12:00']) assert.equal((await at(1, hm)).length, 0, hm);
  step('the morning list goes once to every owner, late starts included, and nothing in it is told again');

  await a.ok('POST', `payments/${c1}/cheque`, { status: 'deposited' }); await a.ok('POST', `payments/${c1}/cheque`, { status: 'bounced' });
  s = await at(1, '12:15'); assert.equal(s.length, 2); assert.equal(s[0].name, 'one'); assert.equal(s[0].p.what, 'The bank returned the cheque from Sample Shop, Rs 45,000'); assert.equal(s[0].link, `customers/${shop}`); assert.equal((await at(1, '12:20')).length, 0);
  await cheque('in', '222', T, 100000); await cheque('in', '333', day(2), 100000); await cheque('out', '444', T, 200000);
  s = await at(1, '12:30'); assert.equal(s.length, 2); assert.equal(s[0].name, 'list'); assert.match(s[0].p.cheques, /^2, Rs 3,000 in all: .*222.*444|^2, Rs 3,000 in all: .*444.*222/); assert(!s[0].p.cheques.includes('333')); // not due yet: it waits for the list
  step('a new urgent matter goes straight away and once; two together are one message');

  const P = Object.fromEntries((await a.ok('GET', 'bootstrap')).products.map((p) => [p.id, p])); await a.ok('PUT', 'products/apsara', { ...P.apsara, low_pcs: 12 });
  const count = (pcs, was) => a.ok('POST', 'stock/apsara/count', { cells: [{ r: 'white', c: '32', pcs, was }], reason: 'counted', note: 'counted' });
  await count(100, 0); assert.equal((await at(1, '13:00')).length, 0); await count(5, 100); s = await at(1, '13:15'); assert.match(s[0].p.what, /running low/);
  await count(100, 5); assert.equal((await at(1, '13:30')).length, 0); await count(5, 100); assert.equal((await at(1, '13:45')).length, 0);
  await count(0, 5); s = await at(1, '14:00'); assert.match(s[0].p.detail, /finished/);
  await count(100, 0); await at(1, '14:15'); await at(2, '08:00'); await at(2, '12:00'); await count(5, 100); s = await at(2, '12:15'); assert.match(s[0]?.p.what ?? '', /running low/);
  step('low stock is told once, again when it is finished, and again after it was filled up and fell');

  const o1 = uid(), order = { kind: 'customer', status: 'open', customer_id: shop, date: T, due_date: T, notes: '', sheets: [{ id: uid(), product_id: 'apsara', title: 'Apsara', layout: P.apsara.layout, unit_label: 'Doz', unit_pcs: 12, cells: [{ r: 'white', c: '32', o: 12, s: null }] }] };
  await a.ok('PUT', `orders/${o1}`, order); s = await at(2, '21:00'); assert(!s.some((q) => q.name !== 'day')); // night: it waits
  x.sent.length = 0; s = await at(3, '08:00'); assert.match(s[0].p.orders, /Check items for Sample Shop/);
  step('nothing straight away at night; the order is in the morning list');

  s = await at(3, '19:00'); s = s.filter((q) => q.name === 'day'); assert.equal(s.length, 2); assert.equal(s[0].p.orders, '1'); assert.match(s[0].p.received, /^Rs 2,000, of which cheques Rs 2,000$/); assert.match(s[0].p.paid, /suppliers Rs 2,000/); assert.equal((await at(3, '19:05')).length, 0);
  step('the day\'s work goes in the evening, without the returned cheque');

  await a.ok('PUT', 'owner-alerts', { ...S, how: { ...how, cheques: 'off', pay: 'list', orders: 'list' }, day: '' });
  await cheque('in', '555', T, 100); await cheque('out', '666', T, 100); assert.equal((await at(4, '12:00')).length, 0); d = await a.ok('GET', 'owner-alerts'); assert(!/555/.test(d.preview) && /666/.test(d.preview));
  assert.equal((await at(4, '19:05')).length, 0); await a.ok('PUT', 'owner-alerts', S);
  step('each kind can be straight away, only in the list, or off');

  await x.tick(Date.parse(`${day(5)}T08:00:00Z`) - SL); await cheque('in', '777', T, 100); x.rule.wa = () => 131042; assert.equal((await at(5, '12:00')).length, 0); d = await a.ok('GET', 'owner-alerts'); assert.match(d.trouble, /131042/); assert.equal(d.sends.filter((q) => q.status === 'queued').length, 2);
  x.rule.wa = null; assert.equal((await at(5, '12:05')).length, 1); assert.equal((await at(5, '12:20')).length, 1); assert.equal((await a.ok('GET', 'owner-alerts')).trouble, null);
  await cheque('in', '888', T, 100); x.rule.wa = (to) => (to.endsWith('2') ? 131026 : null); s = await at(5, '13:00'); assert.deepEqual(s.map((q) => q.to), ['94770000001']); assert.match((await a.ok('GET', 'owner-alerts')).trouble, /did not reach Nimal/);
  x.rule.wa = () => 131042; await cheque('in', '999', T, 100); await at(5, '14:00'); x.rule.wa = null; await a.ok('PUT', 'owner-alerts', { ...S, people: [S.people[0]] }); s = await at(5, '14:30'); assert(s.length && s.every((q) => q.to === '94770000001'));
  step('an account problem waits and carries on, one bad number fails alone and is reported, a removed number gets nothing more');

  await cheque('in', '1010', T, 100); x.sent.length = 0; const t = Date.parse(`${day(5)}T15:00:00Z`) - SL; await Promise.all([x.tick(t), x.tick(t), x.tick(t)]); assert.equal(x.sent.length, 1);
  step('rounds that overlap send it once');

  await a.no(400, /Save this person/, 'POST', 'owner-alerts/test', { i: 0, to: '94770000002' }); x.sent.length = 0; await a.ok('POST', 'owner-alerts/test', { i: 0, to: '94770000001' }); assert.equal(x.sent.length, 1); assert.deepEqual(x.sent[0].template.components[0].parameters, [{ type: 'text', parameter_name: 'name', text: 'Kamal' }]);
  await a.ok('POST', 'owner-alerts/list'); assert.equal(x.sent.length, 2); const id = 'wamid.' + x.sent.length, body = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id, status: 'read' }] } }] }] });
  await fetch(`${base}/hook/whatsapp`, { method: 'POST', headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'appsecret').update(body).digest('hex') }, body }); d = await a.ok('GET', 'owner-alerts'); assert(d.sends.some((q) => q.status === 'read')); assert(!/goodtoken|appsecret/.test(JSON.stringify(d)));
  step('a test goes only to a saved person, the list can be sent by hand, and Meta\'s news shows who read it');

  x.rule.ends = Math.floor(Date.now() / 1000) + 5 * 86400; s = await at(7, '12:00'); d = await a.ok('GET', 'owner-alerts'); assert.match(d.trouble, /token ends on/); assert.equal(d.wording, 'approved');
  await a.ok('PUT', 'owner-alerts', { ...S, on: false }); assert.equal((await at(8, '08:00')).length, 0); assert.equal((await a.ok('GET', 'owner-alerts')).trouble, null);
  step('the owner is warned before the connection ends, and off means off');

  // A real business number: only answers within 24 hours after the person wrote are free.
  const dir = '.wrangler/test-owners/v3/d1/miniflare-D1DatabaseObject', db = new DatabaseSync(`${dir}/${fs.readdirSync(dir).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')}`); db.exec('PRAGMA busy_timeout = 5000');
  const hook = (value) => { const b = JSON.stringify({ entry: [{ changes: [{ value }] }] }); return fetch(`${base}/hook/whatsapp`, { method: 'POST', headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'appsecret').update(b).digest('hex') }, body: b }); };
  const writes = (from) => hook({ messages: [{ from, timestamp: String(Math.floor(Date.now() / 1000)), text: { body: 'Hi' } }] }), test0 = ['POST', 'owner-alerts/test', { i: 0, to: '94770000001' }];
  x.rule.ends = 0; x.rule.mode = 'LIVE'; await a.ok('PUT', 'connections/whatsapp', wa); await a.ok('PUT', 'owner-alerts', S); db.exec('DELETE FROM alert_sends'); x.sent.length = 0;
  await a.no(400, /as soon as they write/, ...test0); await x.tick(Date.parse(`${day(9)}T08:00:00Z`) - SL); await x.tick(Date.parse(`${day(9)}T12:00:00Z`) - SL); assert.equal(x.sent.length, 0);
  db.exec('DELETE FROM alert_sends'); await writes('94770000099'); await writes('94770000001'); d = await a.ok('GET', 'owner-alerts'); assert.deepEqual(Object.keys(d.open), ['94770000001']); assert.equal(d.connected.test, false);
  await a.no(400, /Nimal/, 'POST', 'owner-alerts/list'); assert.deepEqual(x.sent.map((q) => [q.to, q.type]), [['94770000001', 'text']]); assert(x.sent[0].text.body.endsWith(`\n\n${base}/`));
  await writes('94770000002'); await a.ok(...test0); assert.deepEqual(x.sent.map((q) => [q.to, q.type]), [['94770000001', 'text'], ['94770000002', 'text'], ['94770000001', 'text']]); assert.equal((await a.ok('GET', 'owner-alerts')).free.used, 3);
  step('a real number only answers within 24 hours after that owner wrote, and what waited goes as soon as they write');

  x.sent.length = 0; x.rule.wa = () => 131047; await a.no(400, /as soon as they write/, ...test0); x.rule.wa = null; assert.deepEqual(Object.keys((await a.ok('GET', 'owner-alerts')).open), ['94770000002']);
  db.exec('UPDATE alert_windows SET at = at - 86400000'); await a.no(400, /as soon as they write/, 'POST', 'owner-alerts/test', { i: 1, to: '94770000002' }); assert.equal(x.sent.length, 0);
  await a.ok('PUT', 'connections/mail', MAIL); const E = { ...S, people: [{ ...S.people[0], email: 'kamal@example.com' }, { name: 'Office', phone: '', email: 'office@example.com' }] }; await a.ok('PUT', 'owner-alerts', E); db.exec('DELETE FROM alert_sends'); x.mails.length = 0;
  await a.ok('POST', 'owner-alerts/list'); assert.equal(x.sent.length, 0); assert.deepEqual(x.mails.map((q) => q.to).sort(), ['kamal@example.com', 'office@example.com']); const letter = openMail(x.mails[0]); assert.match(letter.text, /Sample Shop/); assert(letter.text.includes(base) && letter.html.includes('Open the system'));
  step('when WhatsApp has no free way open, the reminder goes by email');

  await writes('94770000001'); x.mails.length = 0; await a.ok(...test0); assert.equal(x.sent.length, 1); assert.equal(x.mails.length, 0);
  db.prepare(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < 900) INSERT INTO alert_sends (id, kind, name, phone, email, via, template, params, link, text, status, created, expires) SELECT 'z' || i, 'one', 'K', '94770000001', '', 'text', '', '{}', '', '', 'sent', ?, 0 FROM k`).run(Date.now());
  await a.ok(...test0); assert.equal(x.sent.length, 1); assert.equal(x.mails.length, 1); db.exec(`DELETE FROM alert_sends WHERE id LIKE 'z%'`); await a.ok(...test0); assert.equal(x.sent.length, 2);
  await hook({ statuses: [{ id: 'wamid.2', status: 'sent', pricing: { billable: false, type: 'free_customer_service' } }] }); assert.equal((await a.ok('GET', 'owner-alerts')).trouble, null);
  await hook({ statuses: [{ id: 'wamid.2', status: 'sent', pricing: { billable: true, type: 'regular' } }] }); assert.match((await a.ok('GET', 'owner-alerts')).trouble, /Meta charged/); await a.ok(...test0); assert.equal(x.sent.length, 2); assert.equal(x.mails.length, 2);
  step('it stops before the free answers of the month run out, and for good if Meta ever charges');
  db.close(); console.log('ALL OWNER REMINDER RULES PASSED');
} catch (e) { console.log(String(e.stack).slice(0, 1800)); process.exitCode = 1; }
x.close(); process.exit();
