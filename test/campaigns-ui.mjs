// Walks through the campaign screens in Chrome, with pretend mail and WhatsApp: node test/run.mjs campaigns-ui <folder for pictures>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { pretend } from './pretend.mjs';
const base = process.argv[2], out = process.argv[3] ?? '.wrangler/shots-campaigns', x = await pretend(base);
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] }), p = await ctx.newPage();
p.setDefaultTimeout(8000);
// Nothing may leave this computer: WhatsApp's own site is answered here.
const opened = []; await ctx.route((u) => u.origin !== base, (r) => { opened.push(r.request().url()); return r.fulfill({ contentType: 'text/html', body: 'WhatsApp' }); });
const errors = []; p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error' && !/40[0-9]/.test(m.text())) errors.push(m.text()); }); p.on('dialog', (d) => d.accept());
let n = 0; const shot = async (name, full = true, q = p) => { await q.waitForTimeout(250); await q.screenshot({ path: `${out}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: full }); };
const btn = (name, exact = true) => p.getByRole('button', { name, exact }), box = (name) => p.getByLabel(name).first(), go = async (path) => { await p.goto(base + path); await p.locator('h1').first().waitFor(); }, tab = (name) => p.getByRole('tab', { name }).click();
const width = async (what) => { const w = await p.evaluate(() => document.documentElement.scrollWidth); assert(w <= 390, `${what} is ${w} wide on a phone`); };
try {
  await p.goto(base); await box('Set-up code').fill('test-code'); await box('Your name').fill('Test Owner'); await p.getByLabel('Username').fill('tester');
  for (const i of [0, 1]) await p.locator('input[type=password]').nth(i).fill('local-test-only'); await p.locator('form button').click(); await p.getByText('Orders waiting').waitFor();
  await p.evaluate(async () => {
    const send = async (path, body) => { const r = await fetch('/api/' + path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(path + await r.text()); };
    const party = { discount_bp: 0, discount_show: 'full', bill_type: 'company', credit_days: 0, credit_limit_cents: 0, contact: '', whatsapp: '', address: '', opening_cents: 0, notes: '', active: 1 };
    for (const [name, town, phone, email] of [['Sample Shop A', 'Kandy', '0770000001', 'a@example.com'], ['Sample Shop B', 'Galle', '0770000002', 'b@example.com'], ['Sample Shop C', 'Galle', '0770000003', '']]) await send('customers/' + crypto.randomUUID(), { ...party, name, town, phone, email });
    const s = (await (await fetch('/api/bootstrap')).json()).products.find((q) => q.id === 'senorita'), price = (rg, cg, price, list) => ({ rg, cg, price, list });
    await send('products/senorita', { ...s, prices: [price('white', '30-34', 20000, 13700), price('white', '36-38', 21000, 14300), price('colour', '30-34', 20500, 13900)] });
  });
  await go('/campaigns'); await p.getByText('Make the first campaign').waitFor(); await shot('empty');

  // a contact list from a phone's contacts file, and from typing
  await tab('Contact lists'); await btn('+ New contact list').click(); await box('Name of the list').fill('New shops');
  await p.getByLabel('Contacts file').setInputFiles({ name: 'c.vcf', mimeType: 'text/vcard', buffer: Buffer.from('BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Nimal Stores\r\nTEL;TYPE=CELL:077 000 0009\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:No number\r\nEND:VCARD\r\n') });
  await p.getByText('1 person to add').waitFor(); await p.locator('textarea').fill('Typed Shop, 0770000008, typed@example.com'); await btn('Add these lines').click(); await p.getByText('2 people to add').waitFor();
  await btn('Save list').click(); await p.getByText('Tick the box to confirm').waitFor(); await shot('list'); await p.getByLabel(/These people agreed/).check(); await btn('Save list').click(); await p.getByRole('dialog').waitFor({ state: 'detached' }); await p.getByRole('cell', { name: '2 people' }).waitFor();
  await tab('Connections'); await p.getByRole('heading', { name: 'WhatsApp Business' }).waitFor(); await shot('connections');
  await box('Gmail or email address').fill('me@example.com'); await box('App password').fill('wrong'); await btn('Connect email').click(); await p.getByText('was not accepted').waitFor();
  await box('App password').fill('good password'); await btn('Connect email').click(); await p.getByText('Connected: me@example.com').waitFor();

  // price list and flyer, set for later, by WhatsApp and email
  await go('/campaigns'); await p.getByRole('link', { name: 'New campaign' }).click(); await box('Name of this campaign').fill('New Year offer');
  await p.getByText('3 people: 3 with a phone number, 2 with an email.').waitFor(); await btn(/^New shops/, false).click(); await p.getByText('5 people: 5 with a phone number, 3 with an email.').waitFor();
  await btn('See who').click(); await p.getByRole('dialog').getByText('Typed Shop').waitFor(); await p.keyboard.press('Escape'); await p.getByRole('dialog').waitFor({ state: 'detached' });
  await p.getByLabel('Email', { exact: true }).check(); await box('Email subject').fill('New Year offer'); await p.locator('textarea').fill('Hello {name}, our new stock is here.\nCall us to order.');
  await p.getByLabel('Picture', { exact: true }).setInputFiles('web/public/logo.png'); await p.getByAltText('Flyer').waitFor();
  await p.getByRole('radio', { name: 'My cost prices' }).or(btn('My cost prices')).first().click(); await p.getByText('These are the prices you pay your suppliers.').waitFor(); assert(await btn('Send now').last().isDisabled()); await shot('cost-warning');
  await btn('Selling prices').or(p.getByRole('radio', { name: 'Selling prices' })).first().click(); await btn('Choose a time').or(p.getByRole('radio', { name: 'Choose a time' })).first().click();
  await btn('Every month').or(p.getByRole('radio', { name: 'Every month' })).first().click(); await shot('edit');
  await btn('Set and send by itself').click(); await p.getByText(/Goes out on .*then every month/).waitFor(); await shot('scheduled');

  // changed to go now: email by itself, WhatsApp one by one
  await p.getByRole('link', { name: 'Change', exact: true }).click(); await p.getByRole('heading', { name: 'Change campaign' }).waitFor(); await p.getByText('5 people:').waitFor(); assert.equal(await box('Name of this campaign').inputValue(), 'New Year offer');
  await btn('Send now').or(p.getByRole('radio', { name: 'Send now' })).first().click(); await btn('Send now').last().click(); await p.getByText('Starting within a minute').waitFor(); await x.tick(); await x.tick(); assert.equal(x.mails.length, 3);
  await go('/'); await p.getByText('Send 5 WhatsApp messages').first().waitFor(); await shot('home', false); await p.getByText('Send 5 WhatsApp messages').first().click(); await p.getByText('5 WhatsApp messages for you to send').waitFor(); await shot('by-hand');
  const pop = ctx.waitForEvent('page'); await p.getByRole('link', { name: /^Open WhatsApp for/ }).click(); await (await pop).close(); await p.getByText('4 WhatsApp messages for you to send').waitFor();
  const wa = new URL(opened.find((u) => u.startsWith('https://wa.me/'))), text = wa.searchParams.get('text'); assert.match(wa.pathname, /^\/9477000000\d$/); assert.match(text, /^Hello .+, our new stock/); const link = text.match(/http\S+\/c\/[0-9a-f]{32}/)[0];

  // what the customer sees
  const q = await ctx.newPage(); await q.setViewportSize({ width: 390, height: 844 }); await q.goto(link); await q.getByText('Price list').first().waitFor(); assert((await q.locator('main').innerText()).includes('200')); assert(!(await q.locator('main').innerText()).includes('137'));
  assert((await q.evaluate(() => document.documentElement.scrollWidth)) <= 390); await shot('customer-page', true, q); await q.getByRole('button', { name: 'Stop these messages' }).click(); await q.getByText('You will not get these messages again').waitFor(); await q.close();
  await go('/campaigns'); await tab('Asked to stop'); await p.getByText('They asked to stop').first().waitFor(); await shot('stops');

  // the official WhatsApp service, then everything by itself
  await tab('Connections'); for (const [k, v] of [['Phone number ID', '1000001'], ['Business account ID', '1000002'], ['App ID', '1000003'], ['App secret', 'appsecret'], ['Access token', 'goodtoken']]) await box(k).fill(v);
  await btn('Connect WhatsApp Business').click(); await p.getByText('Connected: Pretend Shop').waitFor(); await p.getByText('Callback URL').waitFor(); await shot('connected'); await p.getByLabel(/Let campaigns go to customers by themselves/).click(); await p.waitForTimeout(600); assert(await p.getByLabel(/Let campaigns go to customers by themselves/).isChecked());
  await go('/campaigns/new'); await box('Name of this campaign').fill('Automatic'); await p.locator('textarea').fill('{name} hello'); await p.getByText('Meta checks the wording first').waitFor(); await p.locator('.note', { hasText: '{name}' }).first().waitFor();
  await p.locator('textarea').fill('Hello {name}, new stock today.'); await btn('Send now').last().click(); await p.getByText('Starting within a minute').waitFor(); await x.tick(); await x.tick(); assert(x.sent.length >= 2); await p.reload(); await p.getByText('Sent', { exact: true }).first().waitFor(); await shot('automatic'); await go('/campaigns'); await p.getByRole('link', { name: 'Automatic' }).waitFor(); await shot('all');

  // phone
  await p.setViewportSize({ width: 390, height: 844 });
  await go('/campaigns'); await p.getByRole('link', { name: 'Automatic' }).waitFor(); await width('/campaigns'); await shot('phone-all', false);
  await p.getByRole('link', { name: 'New Year offer' }).click(); await p.getByText('for you to send').first().waitFor(); await width('campaign'); await shot('phone-one');
  await go('/campaigns/new'); await p.getByText('people:').waitFor(); await width('/campaigns/new'); await shot('phone-new'); await go('/campaigns?tab=connect'); await p.getByText('Callback URL').waitFor(); await width('connections'); await shot('phone-connect');
  assert.deepEqual(errors, []); assert(opened.every((u) => /^https:\/\/(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com)\//.test(u)), String(opened)); console.log('ALL CAMPAIGN SCREENS PASSED');
} catch (e) { await p.screenshot({ path: `${out}/FAILED.png`, fullPage: true }); console.log(String(e.stack).slice(0, 1500), '\npage errors:', errors); process.exitCode = 1; }
await b.close(); x.close(); process.exit();
