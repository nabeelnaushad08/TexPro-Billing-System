// Sets a shop's usual discounts and details on the screens and makes bills with them: node test/run.mjs customers-ui <folder for pictures>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const base = process.argv[2], out = process.argv[3] ?? '.wrangler/shots-customers'; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage({ viewport: { width: 1280, height: 900 } }); p.setDefaultTimeout(8000);
const errors = []; p.on('pageerror', (e) => errors.push(String(e))); p.on('dialog', (d) => d.accept());
let n = 0; const shot = async (name) => { await p.waitForTimeout(250); await p.screenshot({ path: `${out}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true }); };
const btn = (name) => p.getByRole('button', { name, exact: true }), box = (name) => p.getByLabel(name, { exact: true }), go = async (x) => { await p.goto(base + x); await p.locator('h1').first().waitFor(); };
const send = (path, body, method = 'PUT') => p.evaluate(async ([path, body, method]) => { const r = await fetch('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(path + ' ' + (await r.text())); return r.json(); }, [path, body, method]);
const item = async (i, find, pick, qty) => { if (i) await btn('+ Add line').click(); await p.getByLabel('Choose or type an item').nth(i).fill(find); await p.getByRole('button', { name: pick, exact: true }).click(); await box('Quantity').nth(i).fill(String(qty)); };
const pay = () => p.locator('.totals .big').innerText(), choose = async (shop) => { await p.getByRole('combobox', { name: 'Type the shop name' }).fill(shop); await p.locator('.opt', { hasText: shop }).first().click(); };
const preview = async () => { await p.waitForTimeout(300); return p.frameLocator('iframe[title=Preview]').locator('body').innerText(); };
try {
  await p.goto(base); await box('Set-up code').fill('test-code'); await box('Your name').fill('Owner'); await p.getByLabel('Username').fill('owner'); const pw = p.locator('input[type=password]'); await pw.first().fill('local-test-only'); await pw.nth(1).fill('local-test-only'); await p.locator('form button').click(); await p.getByText('Orders waiting').waitFor();
  const P = Object.fromEntries((await send('bootstrap', null, 'GET')).products.map((x) => [x.id, x])), price = (id, rg, cg, price) => send('products/' + id, { ...P[id], prices: [{ rg, cg, price }] });
  await price('senorita', 'white', '40', 10000); await price('apsara', 'white', '40', 20000); await price('panties', 's-l', 'all', 5000); await price('school-socks', 'l', 'bw', 10000);

  // a new customer with the usual details and one of our own
  await go('/customers'); await btn('New customer').click(); await box('Shop or customer name').fill('Sample Shop'); await p.getByLabel('Discount %').fill('10'); await box('Route or area').fill('North route'); await box('VAT number').fill('123');
  await p.getByLabel('Add a detail of your own').fill('Birthday'); await btn('+ Add').click(); await box('Birthday').fill('1 May'); await shot('form'); await btn('Save customer').click(); await p.getByRole('dialog').waitFor({ state: 'detached' });
  await box('Find').fill('north'); await p.getByRole('link', { name: 'Sample Shop' }).click(); await p.locator('.details', { hasText: 'Birthday' }).waitFor(); assert.equal(await p.locator('.details dt').count(), 3);

  // discounts for single products
  await p.getByRole('tab', { name: 'Discounts' }).click(); await box('Discount for Apsara').selectOption('own'); await btn('Save discounts').click(); await p.getByText('Type the discount for Apsara', { exact: true }).waitFor();
  await box('Percent for Apsara').pressSequentially('0.5'); assert.equal(await box('Percent for Apsara').inputValue(), '0.5'); await box('Percent for Apsara').fill('5'); await box('Discount for Panties').selectOption('none');
  await shot('discounts'); await btn('Save discounts').click(); await p.getByText('Discounts saved').waitFor(); await p.getByText('Panties: no discount').waitFor(); await p.getByText('Apsara: 5%').waitFor();
  await p.reload(); await p.getByRole('tab', { name: 'Discounts' }).click(); assert.equal(await box('Percent for Apsara').inputValue(), '5'); assert.equal(await box('Discount for Panties').inputValue(), 'none');

  // the bill takes them by itself, also when the items were there before the shop was chosen
  await go('/bills/new'); await item(0, 'senorita white 40', 'Senorita White 40', 1); await item(1, 'apsara white 40', 'Apsara White 40', 1); await item(2, 'panties s', 'Panties S/M/L', 1); await item(3, 'socks large two', 'School Socks Large Two Tone', 1);
  assert.match(await pay(), /5,400/); await choose('Sample Shop'); await p.getByText('The usual discount of Sample Shop').waitFor();
  // 1,200 less 10%, 2,400 less 5%, 600 and 1,200 with nothing off
  assert.match(await pay(), /5,160/); assert.equal(await box('Discount percent for Apsara White 40').inputValue(), '5'); await shot('bill');
  await btn('No discount on this bill').click(); assert.match(await pay(), /5,400/); await btn('Use the usual discount').click(); assert.match(await pay(), /5,160/);
  await box('Discount percent for Senorita White 40').fill('20'); assert.match(await pay(), /5,040/); await p.getByText('Set for this bill only').waitFor(); await box('Discount percent for Senorita White 40').fill('10'); await p.getByText('The usual discount of Sample Shop').waitFor();
  await box('Discount percent for Apsara White 40').fill(''); assert.match(await pay(), /5,280/); assert.equal(await box('Discount percent for Apsara White 40').inputValue(), ''); await btn('Use the usual discount').click(); assert.match(await pay(), /5,160/);
  await btn('Save bill').click(); await p.getByText('This bill', { exact: true }).waitFor(); let t = await preview(); for (const x of ['Discount 10% on 1,200', 'Discount 5% on 2,400', '5,160']) assert(t.includes(x), t); assert(!t.includes('Birthday')); await shot('bill-made'); const made = p.url();

  // a special price has nothing more off, unless we say so
  await go('/customers'); await p.getByRole('link', { name: 'Sample Shop' }).click(); await p.getByRole('tab', { name: 'Special prices' }).click(); await box('White 40').fill('90'); await p.getByText('No discount comes off them').waitFor(); await shot('special'); await btn('Save special prices').click(); await p.getByText('Special prices saved').waitFor();
  await p.getByRole('tab', { name: 'Discounts' }).click(); await p.getByText('1 special price, with nothing more off').waitFor();
  await p.getByRole('link', { name: 'New bill' }).click(); await item(0, 'senorita white 40', 'Senorita White 40', 1); assert.match(await pay(), /1,080/);

  // changing the discounts leaves the finished bill alone; hidden discounts work line by line
  await go('/customers'); await p.getByRole('link', { name: 'Sample Shop' }).click(); await p.getByRole('tab', { name: 'Discounts' }).click(); await p.getByLabel('Usual discount %').fill('50'); await btn('Save discounts').click(); await p.getByText('Discounts saved').waitFor();
  await p.goto(made); await p.getByText('This bill', { exact: true }).waitFor(); assert.match(await preview(), /5,160/); await p.getByRole('link', { name: 'Edit bill' }).click(); await p.getByText('Set for this bill only').waitFor(); assert.match(await pay(), /5,160/);
  await box('Show discount').selectOption('hidden'); await btn('Save changes').click(); await p.getByText('Not shown on the bill').waitFor(); t = await preview(); assert(!/discount/i.test(t) && t.includes('190') && t.includes('5,160'), t);

  await p.setViewportSize({ width: 390, height: 844 }); for (const x of ['/bills/new', new URL(made).pathname + '/edit', '/customers']) { await go(x); await p.waitForTimeout(400); await shot('phone'); assert(await p.evaluate(() => document.documentElement.scrollWidth) <= 391, x); }
  await p.getByRole('link', { name: 'Sample Shop' }).click(); await p.getByRole('tab', { name: 'Discounts' }).click(); await shot('phone-discounts'); assert(await p.evaluate(() => document.documentElement.scrollWidth) <= 391);
  assert.deepEqual(errors, []); console.log('ALL SCREENS PASSED');
} catch (e) { await p.screenshot({ path: `${out}/FAILED.png`, fullPage: true }); console.log(String(e.stack).slice(0, 1500), errors); process.exitCode = 1; }
await b.close();
