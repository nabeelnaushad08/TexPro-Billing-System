// The owner sets up the WhatsApp reminders in Chrome, on a computer and a phone: node test/run.mjs owners-ui <folder for pictures>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { pretend } from './pretend.mjs';
const base = process.argv[2], out = process.argv[3] ?? '.wrangler/shots-owners', x = await pretend(base); x.rule.mode = 'SANDBOX';
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }), p = await ctx.newPage();
p.setDefaultTimeout(8000); await ctx.route((u) => u.origin !== base, (r) => r.abort());
const errors = []; p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error' && !/40[0-9]/.test(m.text())) errors.push(m.text()); }); p.on('dialog', (d) => d.accept());
let n = 0; const shot = async (name) => { await p.waitForTimeout(250); await p.screenshot({ path: `${out}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true }); };
const btn = (name) => p.getByRole('button', { name, exact: true }), box = (name) => p.getByLabel(name, { exact: true }), go = async (path) => { await p.goto(base + path); await p.locator('h1').first().waitFor(); };
const api = (method, path, body) => p.evaluate(async ([method, path, body]) => { const r = await fetch('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(path + await r.text()); }, [method, path, body]);
try {
  await p.goto(base); await box('Set-up code').fill('test-code'); await box('Your name').fill('Test Owner'); await p.getByLabel('Username').fill('tester');
  for (const i of [0, 1]) await p.locator('input[type=password]').nth(i).fill('local-test-only'); await p.locator('form button').click(); await p.getByText('Orders waiting').waitFor();
  const id = crypto.randomUUID(), T = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
  await api('PUT', 'customers/' + id, { name: 'Sample Shop', town: '', discount_bp: 0, discount_show: 'full', bill_type: 'company', credit_days: 0, credit_limit_cents: 0, contact: '', phone: '', whatsapp: '', email: '', address: '', opening_cents: 0, notes: '', active: 1 });
  await api('PUT', 'payments/' + crypto.randomUUID(), { direction: 'in', customer_id: id, date: T, method: 'cheque', amount_cents: 4500000, cheque_no: '100200', bank: 'Sample Bank', cheque_date: T });

  await go('/settings'); await p.getByRole('tab', { name: 'Reminders to owners' }).click(); await p.getByText('Connect one of these first').waitFor(); await p.getByText('Bank the cheque from Sample Shop').waitFor(); await shot('start');
  await box('Name 1').fill('Kamal'); await box('WhatsApp number 1').fill('077 00'); await p.getByText('Not a full number').waitFor(); await btn('Save and turn on').click(); await p.getByText('is not a full phone number').waitFor();
  await box('WhatsApp number 1').fill('077 000 0001'); await p.getByText('Goes to +94770000001').waitFor(); await btn('+ Add another person').click(); await box('Name 2').fill('Nimal'); await box('WhatsApp number 2').fill('0770000002'); await box('Email 2').fill('nimal@example.com');
  await p.getByRole('group', { name: 'The system itself' }).getByRole('button', { name: 'Only in the list' }).click(); await btn('+ Add a time').click(); await box('Time of the list 2').fill('15:30');
  await btn('Save and turn on').click(); await p.getByText('Reminders saved').waitFor(); await p.getByText('Connect WhatsApp or email', { exact: true }).waitFor(); await shot('saved');
  await go('/settings?tab=whatsapp'); await box('Name 2').waitFor(); assert.equal(await box('Time of the list 2').inputValue(), '15:30'); assert.equal(await p.getByRole('group', { name: 'The system itself' }).getByRole('button', { name: 'Only in the list' }).getAttribute('aria-pressed'), 'true');

  await go('/campaigns?tab=connect'); for (const [k, v] of [['Phone number ID', '1000001'], ['Business account ID', '1000002'], ['App ID', '1000003'], ['App secret', 'appsecret'], ['Access token', 'goodtoken']]) await p.getByLabel(k).first().fill(v);
  await btn('Connect WhatsApp Business').click(); await p.getByText(/Connected: Pretend Shop.*free test number/).waitFor(); await shot('connected'); await go('/settings?tab=whatsapp'); await p.getByText('Meta checks the wording once').waitFor();
  await btn('Send a test').first().click(); await p.getByText('Test sent').waitFor(); assert.equal(x.sent.length, 1); await btn('Send this list now').click(); await p.getByText('List sent').waitFor(); assert.equal(x.sent.length, 3); await p.getByText('What was sent').waitFor(); await p.locator('details summary').first().click(); await shot('sent');
  await p.setViewportSize({ width: 390, height: 844 }); await go('/settings?tab=whatsapp'); await box('Name 1').waitFor(); const w = await p.evaluate(() => document.documentElement.scrollWidth); await shot('phone'); assert(w <= 390, `${w} wide on a phone`);
  await btn('Turn off').click(); await p.getByText('Reminders to the owners are off').waitFor(); await btn('Save and turn on').waitFor();
  assert.deepEqual(errors, []); console.log('ALL OWNER REMINDER SCREENS PASSED');
} catch (e) { await p.screenshot({ path: `${out}/FAILED.png`, fullPage: true }); console.log(String(e.stack).slice(0, 1500), '\npage errors:', errors); process.exitCode = 1; }
await b.close(); x.close(); process.exit();
