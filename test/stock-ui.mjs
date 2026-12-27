// The stock screens in Chrome: node test/run.mjs stock-ui <folder for pictures>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const base = process.argv[2], out = process.argv[3] ?? '.wrangler/shots-stock'; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage(), errors = []; p.setDefaultTimeout(8000);
p.on('pageerror', (e) => errors.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/count$/.test(r.url())) errors.push(`${r.status()} ${r.url()}`); }); p.on('dialog', (d) => d.accept());
let n = 0; const shot = async (name) => { await p.waitForTimeout(300); await p.screenshot({ path: `${out}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true }); };
const btn = (name) => p.getByRole('button', { name, exact: true }), box = (name) => p.getByLabel(name, { exact: true }), dlg = p.getByRole('dialog'), go = async (x) => { await p.goto(base + x); await p.locator('h1').first().waitFor(); };
const send = (path, body, method = 'PUT') => p.evaluate(async ([path, body, method]) => { const r = await fetch('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(path + await r.text()); return r.json(); }, [path, body, method]);
try {
  await p.goto(base); await p.getByLabel('Set-up code').fill('test-code'); await p.getByLabel('Your name').fill('Test Owner'); await p.getByLabel('Username').fill('owner1'); for (const i of [0, 1]) await p.locator('input[type=password]').nth(i).fill('local-test-only'); await p.locator('form button').click(); await p.locator('.side .who').waitFor();
  const boot = await p.evaluate(() => fetch('/api/bootstrap').then((r) => r.json())), A = boot.products.find((x) => x.id === 'apsara'), shop = 'shop1', party = { contact: '', phone: '', whatsapp: '', email: '', address: '', opening_cents: 0, notes: '', active: 1 };
  await send('customers/' + shop, { ...party, name: 'Sample Shop', town: '', discount_bp: 1000, discount_show: 'full', bill_type: null, credit_days: 0, credit_limit_cents: 0 });
  await send('products/apsara', { ...A, low_pcs: 24, prices: A.layout.rowGroups.flatMap((r) => A.layout.colGroups.map((c) => ({ rg: r.id, cg: c.id, price: 20000, list: 15000 }))) });
  await go('/stock'); await p.getByText('Not counted yet').first().waitFor(); await shot('empty');

  // first count
  await p.getByRole('link', { name: 'Apsara', exact: true }).click(); await btn('Count Apsara').click(); await box('Apsara White 32').fill('10'); await box('Apsara White 34').fill('5.5'); await box('Apsara Black 32').fill('2'); await shot('counting');
  await btn('All the empty boxes are 0').click(); await btn('Save count').click(); await dlg.getByText('Check the count').waitFor(); await dlg.getByRole('button', { name: 'Save', exact: true }).click(); await p.getByText('17.5 Doz').first().waitFor(); await shot('item');

  // a bill written directly, with its sizes
  await go('/bills/new?customer=shop1'); await p.getByLabel('Choose or type an item').fill('Apsara White 30'); await p.getByRole('button', { name: 'Apsara White 30/32/34' }).click(); await box('Sizes of Apsara White 30/32/34').click();
  await box('Apsara White 32').fill('1.5'); await box('Apsara White 34').fill('0+6'); await shot('sizes'); await btn('Use these sizes').click(); await p.waitForFunction(() => document.querySelector('[aria-label="Quantity"]')?.value === '2', null, { timeout: 1000 }); await shot('bill'); await btn('Save bill').click(); await p.getByText('This bill', { exact: true }).waitFor();
  await go('/stock?p=apsara'); await p.getByRole('button', { name: 'Apsara White 32: 8.5', exact: true }).waitFor();

  // goods come back: half a dozen good, two pieces damaged; 180 each after the discount
  await go('/bills'); await p.getByRole('link', { name: 'INV-0001' }).click(); await btn('Goods returned').click(); await dlg.getByRole('button', { name: 'Apsara', exact: true }).click(); await box('Apsara White 32').fill('0.5'); await btn('Damaged, not for sale').click(); await box('Apsara White 32').fill('0+2'); await p.waitForTimeout(200);
  assert.equal(await dlg.getByLabel('Amount (Rs)').inputValue(), '1,440'); await shot('return'); await btn('Save payment').click(); await p.getByText('Payment saved').waitFor(); await go('/payments'); await btn('RCP-0001').click(); await dlg.getByText('damaged').waitFor(); await shot('return-view');
  // 24 sold at 180 that cost 150; 6 are back on the shelf and 2 are lost: 16 x 30 - 2 x 150
  await go('/reports'); await p.getByText('Real cost of returned goods you can sell again').waitFor(); assert.match(await p.locator('tfoot').innerText(), /Real profit\s+180/); await p.getByText('had cost you Rs 300').waitFor(); await shot('profit');
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(200); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await shot('profit-phone'); await p.setViewportSize({ width: 1280, height: 900 });

  // one size: its history, and a correction with a reason
  await go('/stock?p=apsara'); await p.getByRole('button', { name: 'Apsara White 32: 9', exact: true }).click(); await dlg.getByText('INV-0001').first().waitFor(); await box('Really on the shelf').fill('8'); assert(await dlg.getByRole('button', { name: 'Save count' }).isDisabled());
  await dlg.getByLabel('Why is it different?').selectOption('Lost or stolen'); await shot('box'); await dlg.getByRole('button', { name: 'Save count' }).click(); await p.getByRole('button', { name: 'Apsara White 32: 8', exact: true }).waitFor(); await p.getByText('Lost or stolen').first().waitFor();

  // someone sells while this person counts
  await btn('Count Apsara').click(); await box('Apsara White 32').fill('7');
  await send('invoices/other1', { type_key: 'company', title: 'INVOICE', show_company: 1, customer_id: shop, order_id: null, sheet_ids: [], date: '2026-12-27', due_date: null, discount_mode: 'percent', discount_value: 0, discount_show: 'full', notes: '', expect_total: 240000, lines: [{ product_id: 'apsara', row_group: 'white', col_group: '30-34', description: 'Apsara White', unit_label: 'Doz', unit_pcs: 12, pcs: 12, rate_cents: 20000, discountable: 1, boxes: [{ r: 'white', c: '32', pcs: 12 }] }] });
  await btn('Save count').click(); await dlg.getByLabel('Why is it different?').selectOption('Damaged'); await dlg.getByRole('button', { name: 'Save', exact: true }).click(); await p.getByText('White 32 is now 7').waitFor(); await shot('moved');
  await btn('I have checked them').click(); await btn('Save count').click(); await dlg.getByText('exactly as the system says').waitFor(); await dlg.getByRole('button', { name: 'Save', exact: true }).click(); await p.getByText('Counted, correct').first().waitFor();

  // a line without sizes is listed until they are chosen
  await send('invoices/other2', { type_key: 'company', title: 'INVOICE', show_company: 1, customer_id: shop, order_id: null, sheet_ids: [], date: '2026-12-27', due_date: null, discount_mode: 'percent', discount_value: 0, discount_show: 'full', notes: '', expect_total: 240000, lines: [{ product_id: 'apsara', row_group: 'white', col_group: '30-34', description: 'Apsara White', unit_label: 'Doz', unit_pcs: 12, pcs: 12, rate_cents: 20000, discountable: 1 }] });
  await go('/stock'); await p.getByText('Not in the count yet').waitFor(); await shot('overview'); await box('Find size').fill('white 3'); await p.getByRole('cell', { name: 'Apsara White 34', exact: true }).waitFor();
  await p.getByRole('link', { name: /Choose sizes/ }).click(); await box('Sizes of Apsara White').click(); await box('Apsara White 34').fill('1'); await btn('Use these sizes').click(); await btn('Save changes').click(); await p.getByText('This bill', { exact: true }).waitFor(); await go('/stock'); assert.equal(await p.getByText('Not in the count yet').count(), 0);

  // supplier goods that arrive short
  await send('suppliers/sup1', { ...party, name: 'Sample Factory' }); await go('/buying/new?supplier=sup1'); await btn('Apsara').click(); await box('Apsara White 32').fill('10'); await btn('Save order').click(); await btn('I have sent it').click(); await box('Apsara White 32 found').fill('9.5'); await btn('Goods received').click(); await p.getByText('Did not arrive').waitFor(); await shot('short');
  await btn('Make a new buying order for these').click(); await p.getByText('New buying order').first().waitFor(); assert.equal(await box('Apsara White 32').inputValue(), '0.5'); await go('/stock?p=apsara'); await p.getByRole('button', { name: 'Apsara White 32: 16.5', exact: true }).waitFor();
  await p.setViewportSize({ width: 390, height: 844 }); for (const x of ['/stock', '/stock?p=apsara']) { await go(x); await p.waitForTimeout(300); await shot('phone'); const w = await p.evaluate(() => document.documentElement.scrollWidth); assert(w <= 391, `${x} is ${w} wide`); }
  assert.deepEqual(errors, []); console.log('STOCK SCREENS PASSED');
} catch (e) { await p.screenshot({ path: `${out}/FAILED.png` }); console.log(String(e.stack).slice(0, 1500), errors); process.exitCode = 1; }
await b.close();
