// Campaign rules end to end, with pretend mail and WhatsApp services: node test/run.mjs campaigns
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { JPEG, openMail, pretend } from './pretend.mjs';
const base = process.argv[2], uid = () => crypto.randomUUID(), K = 'a'.repeat(64), K2 = 'b'.repeat(64), x = await pretend(base);
const client = () => {
  let cookie = '';
  const go = async (method, path, body) => { const r = await fetch(base + '/api/' + path, { method, headers: { cookie, ...(method === 'GET' ? {} : { origin: base, 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }); const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]; return { status: r.status, data: await r.json() }; };
  const ok = async (...a) => { const r = await go(...a); assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${JSON.stringify(r.data)}`); return r.data; };
  const no = async (status, re, ...a) => { const r = await go(...a); assert.equal(r.status, status, `${a[0]} ${a[1]} gave ${r.status}: ${JSON.stringify(r.data)}`); assert.match(r.data.error, re); };
  return { go, ok, no };
};
let n = 0; const step = (t) => console.log(`ok ${++n} ${t}`);
const a = client(), s = client(), g = client();
try {
  await a.ok('POST', 'setup', { code: 'TEST-CODE', username: 'boss', name: 'Boss', key: K });
  await a.ok('PUT', `users/${uid()}`, { username: 'staff', name: 'Staff', role: 'stores', key: K2 }); await s.ok('POST', 'login', { username: 'staff', key: K2 });
  const party = { town: '', discount_bp: 0, discount_show: 'full', bill_type: 'company', credit_days: 0, credit_limit_cents: 0, contact: '', phone: '', whatsapp: '', email: '', address: '', opening_cents: 0, notes: '', active: 1 };
  const [c1, c2, c3, c4] = [uid(), uid(), uid(), uid()];
  await a.ok('PUT', `customers/${c1}`, { ...party, name: 'Shop One', contact: 'Kamal', town: 'Kandy', phone: '077 000 0001', email: 'one@example.com' });
  await a.ok('PUT', `customers/${c2}`, { ...party, name: 'Shop Two', town: 'Galle', phone: '0770000002', email: 'two@example.com' });
  await a.ok('PUT', `customers/${c3}`, { ...party, name: 'Zed, same number', town: 'Galle', phone: '+94770000002' });
  await a.ok('PUT', `customers/${c4}`, { ...party, name: 'Hidden', town: 'Galle', phone: '0770000004', active: 0 });
  const co = (await a.ok('GET', 'bootstrap')).company; await a.ok('PUT', 'settings', { company: { ...co, phones: [{ name: 'Office', number: '011 000 0000', show: true }, { name: 'Private', number: '077 999 9999', show: false }] } });
  const P = Object.fromEntries((await a.ok('GET', 'bootstrap')).products.map((p) => [p.id, p]));
  await a.ok('PUT', 'products/senorita', { ...P.senorita, prices: [{ rg: 'white', cg: '30-34', price: 20000, list: 13700 }] });
  for (const [m, p] of [['GET', 'campaigns'], ['POST', 'campaigns/audience'], ['PUT', 'campaigns/x'], ['PUT', 'connections/mail'], ['GET', 'contact-lists/x'], ['POST', 'opt-outs'], ['POST', 'campaign-media'], ['POST', 'campaign-sends/x']]) await s.no(403, /owner/, m, p);
  await a.ok('PUT', `users/${uid()}`, { username: 'mgr', name: 'Manager', role: 'manager', key: K2 }); await g.ok('POST', 'login', { username: 'mgr', key: K2 });
  await g.ok('GET', 'campaigns'); for (const p of ['mail', 'whatsapp']) await g.no(403, /owner/i, 'PUT', `connections/${p}`); await g.no(403, /owner/i, 'POST', 'connections/mail/off');
  step('only people the owner allows can use campaigns, and only the owner the connections');

  const who = { customers: 'all', ids: [], towns: [], products: [], activity: '', days: 60, lists: [] }, L = uid();
  await a.no(400, /agreed/, 'PUT', `contact-lists/${L}`, { name: 'New', contacts: [{ name: 'Nimal', phone: '0770000009', email: '' }] });
  await a.ok('PUT', `contact-lists/${L}`, { name: 'New', agreed: true, contacts: [{ name: 'Nimal', phone: '0770000009', email: 'nine@example.com' }, { name: 'Also Kamal', phone: '0770000001', email: '' }, { name: 'bad', phone: '12', email: 'x' }] });
  const count = async (w) => { const r = await a.ok('POST', 'campaigns/audience', { audience: { ...who, ...w } }); return [r.total, r.phones, r.emails]; };
  assert.deepEqual(await count({}), [2, 2, 2]); assert.deepEqual(await count({ lists: [L] }), [3, 3, 3]); assert.deepEqual(await count({ customers: 'none', lists: [L] }), [2, 2, 1]);
  assert.deepEqual(await count({ customers: 'filter', towns: ['Kandy'] }), [1, 1, 1]); assert.deepEqual(await count({ customers: 'filter', activity: 'recent' }), [0, 0, 0]); assert.deepEqual(await count({ customers: 'filter', activity: 'quiet' }), [2, 2, 2]);
  assert.deepEqual(await count({ customers: 'pick', ids: [c2] }), [1, 1, 1]);
  step('recipients: all, by town, by buying, ticked, lists; each number once; hidden shops left out');

  const C = { name: 'Offer', audience: who, whatsapp: 0, email: 1, subject: 'New stock\r\nBcc: evil@example.com', message: 'Hello {name}, <b>look</b>. නව තොග', media_id: null, prices: 'none', products: [], send_at: null, repeat: 'none', by_hand: false };
  const put = (id, o) => a.ok('PUT', `campaigns/${id}`, { ...C, ...o }), get = (id) => a.ok('GET', `campaigns/${id}`);
  await a.no(400, /Connect your email/, 'PUT', `campaigns/${uid()}`, { ...C, action: 'now' });
  await a.no(400, /not accepted/, 'PUT', 'connections/mail', { user: 'me@example.com', pass: 'wrong', name: 'TexPro', daily: 400 });
  await a.ok('PUT', 'connections/mail', { user: 'me@example.com', pass: 'good password', name: 'TexPro Marketing', daily: 400 });
  assert(!JSON.stringify(await a.ok('GET', 'campaigns')).includes('goodpassword'));
  const media = (await a.ok('POST', 'campaign-media', { data: JPEG })).id; await a.no(400, /picture/, 'POST', 'campaign-media', { data: 'PHNjcmlwdD4=' });
  const pic = await fetch(`${base}/m/${media}`); assert.equal(pic.headers.get('content-type'), 'image/jpeg'); assert.equal(Buffer.from(await pic.arrayBuffer()).toString('base64'), JPEG);
  step('email connects, refuses a wrong password, and never shows the password again');

  const e1 = uid(); await put(e1, { action: 'now', media_id: media, prices: 'selling' }); assert.equal(x.mails.length, 0);
  await Promise.all([x.tick(), x.tick()]); await x.tick();
  assert.deepEqual(x.mails.map((m) => m.to).sort(), ['one@example.com', 'two@example.com']);
  const m1 = openMail(x.mails.find((m) => m.to === 'one@example.com'));
  assert(!/^Bcc:/m.test(m1.head)); assert.match(m1.head, /Subject: New stock/); assert.match(m1.head, /List-Unsubscribe-Post/);
  assert.match(m1.text, /Hello Kamal, .*නව තොග/); assert(m1.html.includes('&#60;b&#62;look') && m1.html.includes('200') && !m1.html.includes('137'));
  let d = await get(e1); assert.equal(d.status, 'done'); assert.equal(d.runs[0].status, 'done'); assert(d.sends.every((q) => q.status === 'sent'));
  step('email goes out by itself, once each even when two rounds overlap, with the selling price list');

  assert(m1.html.includes('Office: 011 000 0000') && !m1.html.includes('077 999 9999')); // only the phone numbers the owner shows on papers
  const link = m1.head.match(/List-Unsubscribe: <([^>]+)>/)[1], pg = link.replace('/stop', ''), page = async (u, o) => { const r = await fetch(u, { redirect: 'manual', ...o }); return { status: r.status, t: await r.text() }; };
  let h = await page(pg); assert(h.t.includes('200') && h.t.includes('Stop these messages') && h.t.includes('Office: 011 000 0000') && !h.t.includes('077 999 9999') && !h.t.includes('137'));
  assert.equal((await page(link)).status, 302); assert.deepEqual(await count({}), [2, 2, 2]);
  await page(link, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  assert.deepEqual(await count({}), [1, 1, 1]); assert.equal((await page(`${base}/c/${'0'.repeat(32)}`)).status, 404);
  assert.deepEqual(await count({ customers: 'none', lists: [L] }), [1, 1, 1]); // Kamal's phone is stopped too, though he pressed Stop in an email
  step('Stop works from the link; only opening it stops nobody');

  await a.no(400, /Tick the box/, 'PUT', `campaigns/${uid()}`, { ...C, action: 'now', prices: 'cost' });
  await a.no(400, /only be sent once/, 'PUT', `campaigns/${uid()}`, { ...C, action: 'draft', prices: 'cost', repeat: 'weekly' });
  x.mails.length = 0; const ec = uid(); await put(ec, { action: 'now', prices: 'cost', cost_ok: true }); await x.tick(); await x.tick();
  assert.equal(x.mails.length, 1); const cm = openMail(x.mails[0]); assert(!cm.html.includes('137') && !cm.text.includes('137'));
  assert((await page(cm.text.match(/http\S+\/c\/[0-9a-f]{32}/)[0])).t.includes('137'));
  await g.no(403, /./, 'PUT', `campaigns/${uid()}`, { ...C, action: 'draft', prices: 'cost' }); await g.no(403, /./, 'GET', `campaigns/${ec}`); await g.no(403, /./, 'PUT', `campaigns/${ec}`, { ...C, action: 'draft', version: 1 });
  await g.no(403, /./, 'POST', `campaigns/${ec}/hand`); await g.no(403, /./, 'POST', `campaigns/${ec}/test`, { to: 'me@example.com' }); const seen = await g.ok('GET', 'campaigns'); assert.deepEqual([seen.mail, seen.hook], [{ user: 'me@example.com' }, undefined]);
  await g.ok('PUT', `campaigns/${uid()}`, { ...C, action: 'draft', prices: 'selling' });
  step('cost prices need a clear yes and the right to see costs, go once, and stay out of the email itself');

  await a.ok('POST', 'opt-outs', { address: '0770000099' }); x.mails.length = 0; x.rule.mail = (to) => (to === 'two@example.com' ? '550 5.1.1 no such user' : null);
  const e3 = uid(); await put(e3, { action: 'now', audience: { ...who, lists: [L] } }); await x.tick(); await x.tick();
  d = await get(e3); assert.deepEqual(Object.fromEntries(d.sends.map((q) => [q.address, q.status])), { 'two@example.com': 'failed', 'nine@example.com': 'sent' });
  x.rule.mail = () => '421 4.7.0 try later'; const e4 = uid(); await put(e4, { action: 'now' }); await x.tick(); d = await get(e4); assert.equal(d.sends[0].status, 'queued'); assert.match(d.runs[0].problem, /waiting/);
  assert((await a.ok('GET', 'alerts')).some((q) => q.kind === 'campaign' && q.link.endsWith(e4))); assert(!(await s.ok('GET', 'alerts')).some((q) => q.kind === 'campaign'));
  x.rule.mail = null; const before = x.mails.length; await x.tick(); assert.equal(x.mails.length, before); // waits, does not hammer
  await a.ok('PUT', 'connections/mail', { user: 'me@example.com', pass: 'goodpassword', name: 'T', daily: 400 }); await x.tick(); await x.tick(); d = await get(e4); assert.equal(d.sends[0].status, 'sent'); assert.equal(d.runs[0].status, 'done');
  x.rule.dropAfterData = true; const e5 = uid(); await put(e5, { action: 'now' }); await x.tick(); await x.tick(); d = await get(e5); assert.equal(d.sends[0].status, 'failed'); assert.match(d.sends[0].error, /may or may not/);
  step('a bad address fails alone, a busy service waits and carries on, a broken line is never sent twice');

  await a.ok('PUT', 'connections/mail', { user: 'me@example.com', pass: 'goodpassword', name: 'T', daily: 1 }); const e6 = uid(); await put(e6, { action: 'now' }); await x.tick(); await x.tick(); assert.equal((await get(e6)).sends[0].status, 'queued');
  await a.ok('POST', `campaigns/${e6}/stop`); assert.equal((await get(e6)).sends[0].status, 'skipped');
  await a.ok('PUT', 'connections/mail', { user: 'me@example.com', pass: 'goodpassword', name: 'T', daily: 400 });
  const e7 = uid(), soon = Date.now() + 36e5; await a.no(400, /not passed/, 'PUT', `campaigns/${e7}`, { ...C, action: 'schedule', send_at: Date.now() - 36e5 });
  await put(e7, { action: 'schedule', send_at: soon, repeat: 'weekly' }); await x.tick(); assert.equal((await get(e7)).runs.length, 0);
  await a.no(409, /./, 'PUT', `campaigns/${e7}`, { ...C, action: 'draft', version: 9 });
  await put(e7, { action: 'now', repeat: 'weekly', version: 1 }); await x.tick(); await x.tick(); d = await get(e7); assert.equal(d.status, 'scheduled'); assert.equal(d.runs.length, 1); assert(d.send_at > Date.now() + 6.9 * 864e5);
  step('daily limit, stop, waiting for the time, and repeating every week');

  // WhatsApp by hand
  const w1 = uid(); assert.equal((await put(w1, { action: 'now', whatsapp: 1, email: 0 })).by_hand, 1); await x.tick(); d = await get(w1); assert.equal(d.sends[0].status, 'hand'); assert.equal(x.sent.length, 0);
  await a.ok('POST', `campaign-sends/${d.sends[0].id}`, { status: 'sent' }); assert.equal((await get(w1)).runs[0].status, 'done');
  step('without WhatsApp Business the messages wait for the owner to send by hand');

  const wa = { phoneId: '1000001', wabaId: '1000002', appId: '1000003', token: 'goodtoken', secret: 'appsecret', daily: 250 };
  await a.no(400, /Bad token/, 'PUT', 'connections/whatsapp', { ...wa, token: 'nope' }); await a.ok('PUT', 'connections/whatsapp', wa);
  const w0 = uid(); assert.equal((await put(w0, { action: 'now', whatsapp: 1, email: 0, message: 'Costs nothing' })).by_hand, 1); await x.tick(); assert.equal(x.sent.length, 0); // nothing that Meta charges for until the owner says yes
  await g.no(403, /owner/i, 'POST', 'connections/whatsapp/paid', { on: true }); await a.ok('POST', 'connections/whatsapp/paid', { on: true });
  let o = await a.ok('GET', 'campaigns'); assert.equal(o.wa.shown, 'Pretend Shop +94 11 000 0000'); assert(!/goodtoken|appsecret/.test(JSON.stringify(o)));
  await a.no(400, /\{name\}/, 'PUT', `campaigns/${uid()}`, { ...C, action: 'now', whatsapp: 1, email: 0, message: '{name} hello' });
  x.rule.approve = false; const w2 = uid(), W = { action: 'now', whatsapp: 1, email: 0, media_id: media, message: 'Hello {name}, new stock', audience: { ...who, lists: [L] } };
  await put(w2, W); assert.equal(x.templates.size, 1); const t = [...x.templates.values()][0]; assert.equal(t.category, 'marketing'); assert.equal(t.components[0].example.header_handle[0], 'handle1'); assert.equal(t.components[1].text, 'Hello {{name}}, new stock');
  await x.tick(); assert.equal(x.sent.length, 0); assert.equal((await get(w2)).sends.filter((q) => q.status === 'queued').length, 2);
  t.status = 'APPROVED'; await put(uid(), W); await x.tick(); await x.tick();
  assert.equal(x.templates.size, 1); assert.deepEqual([...new Set(x.sent.map((m) => m.to))].sort(), ['94770000002', '94770000009']); assert.equal(x.sent.length, 4);
  const m = x.sent[0].template; assert.equal(m.components[0].parameters[0].image.link, `${base}/m/${media}`); assert.match(m.components[2].parameters[0].text, /^[0-9a-f]{32}$/);
  step('automatic WhatsApp waits for approval, asks once for the same wording, then sends');

  const hook = (body, key = 'appsecret') => { const b = JSON.stringify(body); return fetch(`${base}/hook/whatsapp`, { method: 'POST', headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', key).update(b).digest('hex') }, body: b }).then((r) => r.status); };
  const v = (value) => ({ entry: [{ changes: [{ value }] }] });
  assert.equal(await (await fetch(`${base}/hook/whatsapp?hub.mode=subscribe&hub.verify_token=${o.wa.verify}&hub.challenge=77`)).text(), '77'); assert.equal((await fetch(`${base}/hook/whatsapp?hub.mode=subscribe&hub.verify_token=no&hub.challenge=77`)).status, 403);
  assert.equal(await hook(v({ messages: [{ from: '94770000009', text: { body: 'STOP' } }] }), 'wrong'), 403); assert.deepEqual(await count({ customers: 'none', lists: [L] }), [1, 1, 1]);
  assert.equal(await hook(v({ statuses: [{ id: 'wamid.1', status: 'read' }], messages: [{ from: '94770000009', text: { body: ' Stop. ' } }] })), 200); await hook(v({ statuses: [{ id: 'wamid.1', status: 'delivered' }] }));
  assert.equal((await get(w2)).sends.filter((q) => q.status === 'read').length + (await a.ok('GET', 'campaigns')).campaigns.reduce((z, q) => z + (q.counts.read ?? 0), 0) > 0, true); assert.deepEqual(await count({ customers: 'none', lists: [L] }), [0, 0, 0]);
  step('delivery news and STOP replies are believed only when signed by Meta');

  x.rule.wa = () => 190; const w3 = uid(); await put(w3, { ...W, audience: who }); await x.tick(); d = await get(w3); assert.equal(d.sends[0].status, 'queued'); assert.match(d.runs[0].problem, /190/);
  await a.ok('POST', `campaigns/${w3}/hand`); assert.equal((await get(w3)).sends[0].status, 'hand');
  x.rule.wa = null; x.rule.approve = false; const w4 = uid(); await put(w4, { ...W, message: 'Something else' }); [...x.templates.values()].at(-1).status = 'REJECTED';
  await a.ok('GET', 'campaigns'); await a.ok('GET', 'backups'); await a.ok('GET', 'activity');
  step('a WhatsApp account problem pauses the campaign, and it can be finished by hand');
  console.log('ALL CAMPAIGN RULES PASSED');
} catch (e) { console.log(String(e.stack).slice(0, 1800)); process.exitCode = 1; }
x.close(); process.exit();
