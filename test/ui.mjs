// Walks through the real screens in Chrome: node test/run.mjs ui <folder for pictures>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const base = process.argv[2] ?? 'http://localhost:8799', out = process.argv[3] ?? '.wrangler/shots';
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }), p = await ctx.newPage();
p.setDefaultTimeout(8000);
const errors = []; p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error' && !/40[0-9]|429/.test(m.text())) errors.push(m.text()); }); p.on('dialog', (d) => d.accept());
let n = 0; const shot = async (name, full = true) => { await p.waitForTimeout(250); await p.screenshot({ path: `${out}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: full }); };
const btn = (name, exact = true) => p.getByRole('button', { name, exact }), box = (name) => p.getByLabel(name, { exact: true });
const sel = (name) => p.locator('label.f', { hasText: name }).locator('select');
const go = async (path) => { await p.goto(base + path); await p.locator('h1').first().waitFor(); };
/** Stands in for the printer: notes what would have been printed. */
const hook = async () => { await p.evaluate(() => { window.printed = 0; new MutationObserver((m) => m.forEach((x) => x.addedNodes.forEach((f) => { if (f.id === 'printer') { const poll = setInterval(() => { if (f.contentWindow && f.contentDocument?.body?.children.length) { f.contentWindow.print = () => { window.printed++; window.pages = f.contentDocument.querySelectorAll('.copy').length; window.page = [...f.contentDocument.querySelectorAll('style')].map((s) => s.textContent.match(/@page\{[^}]*\}/)?.[0]).filter(Boolean).join(); }; clearInterval(poll); } }, 1); } }))).observe(document.body, { childList: true }); }); };
try {
  await p.goto(base); await p.getByLabel('Username').waitFor();
  const first = await p.getByLabel('Set-up code').count();
  if (first) { await box('Set-up code').fill('test-code'); await box('Your name').fill('Test Owner'); }
  await p.getByLabel('Username').fill('tester');
  const pw = p.locator('input[type=password]'); await pw.first().fill('local-test-only'); if (first) await pw.nth(1).fill('local-test-only');
  await p.locator('form button').click(); await p.getByText('Orders waiting').waitFor(); await shot('home-empty');

  // prices
  await go('/products/senorita');
  for (const [k, v] of [['White 30/32/34', '200'], ['White 36/38', '210'], ['White 40', '220'], ['White 42', '230'], ['Colour 30/32/34', '205'], ['Colour 36/38', '215'], ['Colour 40', '225']]) await box(k).fill(v);
  await btn('Save product').click(); await p.getByText('Product saved').waitFor(); await shot('product');
  await p.getByRole('tab', { name: 'What it costs you' }).click(); await box('White 30/32/34').fill('160'); await box('White 40').fill('170'); await p.getByLabel('Discount the supplier gives you').fill('10'); await p.getByRole('cell', { name: '144', exact: true }).waitFor();
  await btn('Save product').click(); await p.getByText('Product saved').last().waitFor(); await p.getByText('Old orders and bills keep').waitFor({ state: 'detached' }); await shot('product-cost');

  // order sheet, with a new customer typed on the way
  await go('/orders/new'); await p.getByRole('combobox').click(); await p.getByRole('combobox').fill('Sample Shop'); await btn('+ Add new customer "Sample Shop"').click();
  await p.getByRole('dialog').getByLabel('Town').fill('Sampletown'); await btn('Add customer').click(); await p.getByRole('dialog').waitFor({ state: 'detached' });
  await btn('Senorita').click();
  await box('Senorita White H/L 32').fill('6'); await box('Senorita White H/L 32').press('Enter'); await p.keyboard.type('2'); // Enter goes down to White S/L 32
  await box('Senorita White H/L 40').fill('1.5'); await box('Senorita Black H/L 36').fill('3'); await box('Senorita Ivy S/L 42').fill('0+6'); await box('Senorita Beige H/L 30').fill('5.3');
  assert(await box('Senorita Beige H/L 30').evaluate((e) => e.classList.contains('err'))); await btn('Save order').click(); await p.getByText('not a whole number of pieces').waitFor(); await box('Senorita Beige H/L 30').fill('');
  await btn('+ Add sheet').click(); await p.getByRole('dialog').getByRole('button', { name: 'School Socks' }).click(); await box('School Socks L Black & White').fill('2'); await box('School Socks M Black & White').fill('1');
  await p.getByRole('button', { name: /^Senorita/ }).first().click(); await shot('order');
  assert.equal((await p.locator('.sum tbody tr').first().innerText()).replace(/\s+/g, ' '), 'WHITE 8 @ 200 @ 210 1.5 @ 220 @ 230');
  await p.goto(base + '/orders/new'); await p.getByText('order you had not saved').waitFor(); // a lost page keeps the order
  await btn('Save order').click(); await p.getByText('Order saved').waitFor(); await p.getByText('Print or send this order sheet').waitFor();

  // check the items: only 5.5 of 6 found
  await box('Senorita White H/L 32 found').fill('5.5'); await btn('All the rest are here').click(); await p.getByText('Not available').waitFor(); await shot('check');
  await p.getByRole('button', { name: /^School Socks/ }).click(); await btn('All are here').click(); await btn('Checking finished').click(); await btn('Make bill').waitFor(); await btn('Make bill').click();

  // bill: missing prices typed in, one kept for the shop, discount
  await p.getByText('Bill for order').waitFor(); await btn('Save bill').isDisabled().then((x) => assert(x));
  await box('Rate for Senorita Colour 42').fill('235'); await p.getByLabel('Keep this rate').first().selectOption('customer');
  await box('Rate for School Socks Large Two Tone').fill('158'); await box('Rate for School Socks Medium Two Tone').fill('155');
  await box('Discount percent').fill('10'); await shot('bill-edit');
  // 90x200 + 18x220 + 36x215 + 6x235 = 31110 less 10%; socks 24x158 + 12x155 = 5652, no discount
  assert.match(await p.locator('.totals .big').innerText(), /33,651/); await btn('Save bill').click(); await p.getByText('This bill', { exact: true }).waitFor(); await shot('bill');
  const frame = () => p.frameLocator('iframe[title=Preview]').locator('body'); let t = await frame().innerText(); for (const x of ['INVOICE', 'INV-0001', 'Discount 10% on 31,110', '3,111', '33,651', '7.5 Doz', 'Sample Shop']) assert(t.includes(x), x);
  for (const paper of ['A4', 'A5', '80', '58']) {
    await box('Paper').selectOption(paper); await p.waitForTimeout(300); await p.locator('.preview').screenshot({ path: `${out}/print-${paper}.png` });
    const d = p.waitForEvent('download'); await btn('Save PDF').click(); await (await d).saveAs(`${out}/bill-${paper}.pdf`);
  }
  // Print really opens the printer, with the right page
  await hook();
  await btn('Print').click(); await p.waitForFunction(() => window.printed === 1); console.log('58mm page:', await p.evaluate(() => window.page)); await box('Paper').selectOption('A4');

  // hidden discount
  await p.getByRole('link', { name: 'Edit bill' }).click(); await box('Show discount').selectOption('hidden'); await btn('Save changes').click(); await p.getByText('Not shown on the bill').waitFor(); await p.waitForTimeout(300); t = await frame().innerText();
  assert(!/discount/i.test(t) && t.includes('180') && t.includes('33,651'), t);

  // the handwritten bill, typed directly as On Approval
  await go('/bills/new?customer='); await p.getByRole('combobox', { name: 'Type the shop name' }).fill('Sample'); await p.getByRole('button', { name: /Sample Shop/ }).click(); await sel('Kind of bill').selectOption('approval');
  const items = [['Large two tone', 2, 158], ['Medium two tone', 1, 155], ['C. Medium two tone', 1, 153], ['School half', 1, 178], ['School two gore', 1, 188], ['Gents No 1', 7, 225]];
  for (const [i, [d, q, r]] of items.entries()) { if (i) await btn('+ Add line').click(); await p.getByLabel('Choose or type an item').nth(i).fill(d); await p.getByLabel('Choose or type an item').nth(i).press('Escape'); await p.getByLabel('Quantity', { exact: true }).nth(i).fill(String(q)); await box('Rate for ' + d).fill(String(r)); }
  await btn('Save bill').click(); await p.getByText('This bill', { exact: true }).waitFor(); await p.waitForTimeout(300); t = await frame().innerText(); for (const x of ['ON APPROVAL', 'APP-0001', '3,792', '1,860', '1,836', '2,136', '2,256', '18,900', 'Rs 30,780', '13 Doz']) assert(t.includes(x), x); assert(!t.includes('TexPro')); await shot('approval');

  // payment by cheque, reminder
  await btn('Receive payment').click(); await sel('How').selectOption('cheque'); await box('Cheque number').fill('000123'); await box('Date on the cheque').fill(new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10)); await box('Bank').fill('Test Bank'); await btn('Save payment').click(); await p.getByText('Payment saved').waitFor();
  await go('/cheques'); await p.getByText('Coming up').waitFor(); await shot('cheques'); await go('/customers'); await p.getByRole('link', { name: 'Sample Shop' }).click(); await p.getByText('Owes you now').waitFor(); await shot('customer');
  await p.getByRole('tab', { name: 'Statement' }).click(); await shot('statement'); await p.getByRole('tab', { name: 'Special prices' }).click(); await box('Colour 42').waitFor(); assert.equal(await box('Colour 42').inputValue(), '235'); await shot('special');

  // edit the finished bill: another shop, new kind and number, a corrected box, saved and printed with copies
  await go('/settings'); await p.getByLabel('Whose number 1').fill('Owner'); await p.getByLabel('Phone number 1', { exact: true }).fill('0771111111'); await btn('+ Add a phone number').click(); await p.getByLabel('Whose number 2').fill('Manager'); await p.getByLabel('Phone number 2', { exact: true }).fill('0772222222');
  await box('Email').fill('hidden@example.com'); await box('Print the email').uncheck(); await p.waitForTimeout(300); t = await frame().innerText(); assert(t.includes('Owner: 0771111111') && t.includes('Manager: 0772222222') && !t.includes('hidden@'), t); await shot('company');
  await box('Print it').nth(1).uncheck(); await btn('Save company').click(); await p.getByText('Company details saved').waitFor();
  await p.getByRole('tab', { name: 'Printing' }).click(); await box('Print extra copies').check(); await shot('copies'); await btn('Save copies').click(); await p.getByText('Every bill now prints 2 copies').waitFor();
  await go('/bills'); await p.getByRole('link', { name: 'INV-0001' }).click(); await p.getByRole('link', { name: 'Edit bill' }).click(); await p.getByText('Edit bill INV-0001').waitFor();
  await btn('Change quantity of Senorita Colour 36/38').click(); await box('Senorita Black H/L 36').fill('4'); await shot('edit-box', false); await btn('Use these quantities').click(); await p.getByRole('dialog').waitFor({ state: 'detached' });
  await p.getByRole('combobox', { name: 'Type the shop name' }).fill('Second Shop'); await btn('+ Add new customer "Second Shop"').click(); await btn('Add customer').click(); await p.getByText('This bill moves from').waitFor();
  await sel('Kind of bill').selectOption('approval'); await box('Print company details').check(); await box('Date').fill('2026-12-01'); await shot('edit-bill');
  await hook(); await btn('Save and print').click(); await p.waitForFunction(() => window.printed === 1); assert.equal(await p.evaluate(() => window.pages), 2);
  await p.getByText('This bill', { exact: true }).waitFor(); await p.getByText('Before it was changed').waitFor(); await p.waitForTimeout(300); t = await frame().innerText(); for (const x of ['ON APPROVAL', 'APP-0002', 'Second Shop', '01/12/2026', 'Owner: 0771111111', '4 Doz']) assert(t.includes(x), x + t); assert(!t.includes('0772222222') && !t.includes('hidden@'), t); await shot('edited');
  await p.getByRole('button', { name: 'See it' }).last().click(); await p.getByText('This is an earlier version').waitFor(); await shot('old-version'); await btn('Close').click();
  await go('/cheques'); await p.getByRole('tab', { name: 'All cheques' }).click(); await btn('000123').click(); await p.getByText('Received payment').waitFor(); await shot('cheque-history');

  // supplier order on the same sheet
  await go('/suppliers'); await btn('New supplier').click(); await box('Company name').fill('Sample Factory'); await btn('Save supplier').click(); await p.getByRole('link', { name: 'Sample Factory' }).click(); await p.getByRole('link', { name: 'New buying order' }).click();
  await btn('Apsara').click(); await box('Apsara White 34').fill('20'); await box('Name for the empty row').fill('Pink'); await box('Apsara Pink 36').fill('4'); await btn('Save order').click(); await p.getByText('Send this order sheet').waitFor();
  { const d = p.waitForEvent('download'); await btn('Save PDF').click(); await (await d).saveAs(`${out}/order-A4.pdf`); }
  await btn('I have sent it').click(); await btn('Goods received').waitFor(); await shot('buying');
  await go('/stock?p=senorita'); await btn('Count Senorita').click(); await box('Senorita White H/L 32').fill('10'); await btn('Save count').click(); await btn('Save').click(); await p.getByText('worth Rs').waitFor(); await shot('stock');

  // cost and profit: 90 x (180 - 144) + 18 x (198 - 153); everything else has no cost yet
  await go('/expenses'); await go('/reports'); await p.getByText('How the profit is worked out').waitFor(); await p.getByText('Costs are missing for').waitFor(); await shot('profit-missing');
  assert.match(await p.locator('tfoot').innerText(), /Real profit so far\s+4,050/);
  await btn('Fill in the costs').click(); for (const [d, v] of [['Large two tone', '120'], ['Gents No 1', '180']]) await box('Cost of ' + d).fill(v); await shot('profit-fill'); await btn('Save costs').click(); await p.getByText('Costs saved').waitFor();
  await p.locator('tfoot', { hasText: '8,742' }).waitFor(); assert.match(await p.locator('tfoot').innerText(), /8,742/); await shot('profit'); // + 24 x 38 + 84 x 45
  await p.getByRole('tab', { name: 'Sales and payments' }).click(); await p.getByText('Received').waitFor();
  await go('/bills'); await p.getByRole('link', { name: 'APP-0001' }).click(); await p.getByText('Profit on this bill').waitFor(); await shot('bill-profit'); assert(!/profit|cost/i.test(await frame().innerText()));
  await btn('Fill in the costs').click(); await box('Cost of School half').fill('150'); await shot('bill-costs'); await btn('Save costs').click(); await p.getByText('Costs saved').waitFor();

  // a new sheet made by the owner
  await go('/products/new'); await box('Product name').fill('Teen Bra'); await box('Add to Rows').fill('Pink, Skin'); await p.locator('form button').first().click(); await btn('Save product').click(); await p.getByText('Product saved').waitFor(); await p.getByRole('tab', { name: 'Sheet design' }).click(); await shot('designer');
  for (const x of ['/', '/orders', '/bills', '/buying', '/reports', '/settings', '/expenses', '/payments', '/products']) { await go(x); await p.waitForTimeout(300); await shot('page' + x.replace('/', '-')); }
  await p.getByRole('searchbox').fill('sample'); await p.locator('.search .drop a').first().waitFor();
  for (const x of ['Bills and numbers', 'Printing', 'Reminders', 'People', 'Backup and history']) { await go('/settings'); await p.getByRole('tab', { name: x }).click(); await shot('set-' + x.split(' ')[0]); }

  // phone
  await p.setViewportSize({ width: 390, height: 844 });
  for (const x of ['/', '/orders', '/bills', '/bills/new', '/reports', '/products/senorita']) { await go(x); await p.waitForTimeout(300); await shot('phone' + x.replaceAll('/', '-'), false); const w = await p.evaluate(() => document.documentElement.scrollWidth); assert(w <= 391, `${x} is ${w} wide on a phone`); }
  await go('/orders'); await p.locator('select').selectOption('all'); await p.getByRole('link', { name: 'ORD-0001' }).click(); await p.locator('.sheet').waitFor(); await shot('phone-sheet', true);
  assert.deepEqual(errors, []); console.log('ALL SCREENS PASSED');
} catch (e) { await p.screenshot({ path: `${out}/FAILED.png` }); console.log(String(e.stack).slice(0, 1500), '\npage errors:', errors); process.exitCode = 1; }
await b.close();
