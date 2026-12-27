// Makes one login of each kind on the owner's screen, then signs in as each of them: node test/run.mjs roles <folder for pictures>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const base = process.argv[2], out = process.argv[3] ?? '.wrangler/shots-roles';
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), errors = [];
const open = async (size = { width: 1280, height: 900 }) => {
  const p = await (await b.newContext({ viewport: size })).newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errors.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/login/.test(r.url())) errors.push(`${r.status()} ${r.url()}`); }); p.on('dialog', (d) => d.accept());
  return p;
};
const PW = 'local-test-only', o = await open();
const signIn = async (p, user) => { await p.goto(base); await p.getByLabel('Username').fill(user); await p.locator('input[type=password]').fill(PW); await p.locator('form button').click(); await p.locator('.side .who').waitFor({ state: 'attached' }); };
const menu = (p) => p.locator('.side a.item').allInnerTexts();
try {
  await o.goto(base); await o.getByLabel('Set-up code').fill('test-code'); await o.getByLabel('Your name').fill('Test Owner'); await o.getByLabel('Username').fill('owner1');
  for (const i of [0, 1]) await o.locator('input[type=password]').nth(i).fill(PW);
  await o.locator('form button').click(); await o.locator('.side .who').waitFor();
  const cid = await o.evaluate(async () => {
    const send = async (path, body) => { const r = await fetch('/api/' + path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(path + await r.text()); return r.json(); };
    const boot = await (await fetch('/api/bootstrap')).json(), P = boot.products.find((p) => p.id === 'apsara'), day = (n) => new Date(Date.now() + 5.5 * 36e5 + n * 864e5).toISOString().slice(0, 10), id = () => crypto.randomUUID();
    const mk = async (name, due) => { const c = id(); await send('customers/' + c, { name, town: 'Sampletown', contact: '', phone: '0770000000', whatsapp: '', email: '', address: '', opening_cents: 0, notes: '', active: 1, discount_bp: 0, discount_show: 'full', bill_type: null, credit_days: 0, credit_limit_cents: 0 }); await send('orders/' + id(), { kind: 'customer', customer_id: c, date: day(0), due_date: day(due), notes: '', status: 'open', sheets: [{ id: id(), product_id: P.id, title: P.name, layout: P.layout, unit_label: 'Doz', unit_pcs: 12, cells: [{ r: 'white', c: '32', o: 24, s: null }, { r: 'black', c: '34', o: 12, s: null }] }] }); return c; };
    const first = await mk('Sample Shop A', 0); await mk('Sample Shop B', 1); await mk('Sample Shop C', 6); return first;
  });
  await o.goto(base + '/settings?tab=users');
  const people = [['Manager', 'mgr'], ['Order taker', 'taker'], ['Stores', 'stores'], ['Accounts and billing', 'acc'], ['Delivery', 'driver'], ['Labeling and packing', 'labeler']];
  for (const [job, user] of people) {
    await o.getByRole('button', { name: 'Add a person' }).click(); const d = o.getByRole('dialog');
    await d.getByLabel('Name', { exact: true }).fill('Test ' + user); await d.getByLabel('Username').fill(user); await d.locator('input[type=password]').fill(PW); await d.getByRole('radio', { name: new RegExp('^' + job) }).click();
    if (user === 'driver') await d.getByLabel('Who do they work for?').selectOption('third');
    if (user === 'taker') { await d.getByLabel('See stock').uncheck(); await d.getByText('stopped by you').waitFor(); await o.screenshot({ path: `${out}/person.png` }); }
    await d.getByRole('button', { name: 'Create login' }).click(); await d.waitFor({ state: 'detached' });
  }
  await o.getByText('1 changed').waitFor(); await o.waitForTimeout(3500); await o.screenshot({ path: `${out}/people.png`, fullPage: true });
  await o.goto(base + '/'); await o.locator('h1').first().waitFor(); await o.waitForTimeout(500); await o.screenshot({ path: `${out}/home-owner.png`, fullPage: true });

  const want = { mgr: ['Home', 'Orders', 'Deliveries', 'Bills', 'Customers', 'Cheques', 'Payments', 'Stock', 'Buying orders', 'Suppliers', 'Products, prices', 'Expenses', 'Campaigns', 'Reports', 'Settings'], taker: ['Home', 'Orders', 'Customers', 'Products, prices', 'Settings'], stores: ['Home', 'Orders', 'Stock', 'Settings'], acc: ['Home', 'Orders', 'Deliveries', 'Bills', 'Customers', 'Cheques', 'Payments', 'Suppliers', 'Products, prices', 'Expenses', 'Reports', 'Settings'], driver: ['Home', 'Deliveries', 'Settings'], labeler: ['Home', 'Settings'] };
  await Promise.all(Object.keys(want).map(async (user) => {
    const p = await open(); await signIn(p, user); const items = await menu(p);
    // Other parts of the system may add their own pages, so look for what has to be there and what must not be.
    assert.deepEqual(items.filter((x) => want.mgr.includes(x)), want[user], user);
    await p.waitForTimeout(600); await p.screenshot({ path: `${out}/home-${user}.png`, fullPage: true });
    for (const to of await p.locator('.side a.item').evaluateAll((l) => l.map((x) => x.getAttribute('href')))) { await p.goto(base + to); await p.locator('h1').first().waitFor(); await p.waitForTimeout(250); assert.equal(await p.getByText('not open to you').count(), 0, user + to); }
    if (user !== 'mgr' && user !== 'acc') { await p.goto(base + '/bills'); await p.getByText('not open to you').waitFor(); }
    if (user === 'taker') { await p.goto(base + '/customers/' + cid); await p.getByRole('button', { name: 'Edit details' }).click(); await p.getByRole('dialog').waitFor(); assert.equal(await p.getByText('Usual terms for this shop').count(), 0); }
    if (user === 'stores') {
      await p.goto(base + '/orders'); await p.getByRole('link', { name: 'ORD-0001' }).click(); await p.getByRole('button', { name: 'All are here' }).click(); await p.screenshot({ path: `${out}/stores-check.png`, fullPage: true });
      await p.getByRole('button', { name: 'Checking finished' }).click(); await p.getByText('To bill').first().waitFor(); assert.equal(await p.getByRole('button', { name: 'Make bill' }).count(), 0);
    }
    await p.setViewportSize({ width: 390, height: 844 }); await p.goto(base); await p.locator('h1').first().waitFor(); await p.waitForTimeout(500); await p.screenshot({ path: `${out}/phone-${user}.png`, fullPage: true });
    const w = await p.evaluate(() => document.documentElement.scrollWidth); assert(w <= 391, `${user} home is ${w} wide on a phone`);
  }));

  // Someone who bills but may not open orders, payments or customers can still change a bill that came from an order.
  const p = await open(); await signIn(p, 'acc');
  await p.goto(base + '/orders'); await p.getByRole('link', { name: 'ORD-0001' }).click(); await p.getByRole('button', { name: 'Make bill' }).click(); await p.getByText('Bill for order').waitFor();
  for (const r of await p.getByLabel(/^Rate for/).all()) await r.fill('100');
  await p.getByRole('button', { name: 'Save bill' }).click(); await p.getByRole('link', { name: 'Edit bill' }).waitFor(); const bill = p.url(), total = await p.locator('.panel .row b').first().innerText();
  await o.evaluate(async () => { const u = (await (await fetch('/api/users')).json()).find((x) => x.username === 'acc'); const r = await fetch('/api/users/' + u.id, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: u.name, role: 'accounts', active: 1, changes: { 'orders.view': 0, 'payments.view': 0, 'customers.edit': 0, 'customers.money': 0 } }) }); if (!r.ok) throw new Error(await r.text()); });
  await p.goto(bill + '/edit'); await p.getByText('Edit bill').first().waitFor(); assert.equal(await p.getByText("Correct this customer's name").count(), 0); assert.equal(await p.getByRole('button', { name: /^Change quantity/ }).count(), 0);
  await p.getByLabel('Note printed on the bill').fill('Leave at the back door'); await p.screenshot({ path: `${out}/edit-few.png`, fullPage: true }); await p.getByRole('button', { name: 'Save changes' }).click();
  await p.getByText('Before it was changed').waitFor(); assert.equal(await p.locator('.panel .row b').first().innerText(), total); await p.screenshot({ path: `${out}/bill-few.png`, fullPage: true });
  assert.deepEqual(errors, []); console.log('ALL LOGINS PASSED');
} catch (e) { console.log(String(e.stack).slice(0, 1500), '\nerrors:', errors); process.exitCode = 1; }
await b.close();
