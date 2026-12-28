// Prints from an Android phone, an iPhone, a tablet and an office computer to pretend printers: node test/run.mjs printing-ui <folder for pictures>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { decode } from './printer.mjs';
const base = process.argv[2], out = process.argv[3] ?? '.wrangler/shots-printing'; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), errors = [], PW = 'local-test-only', K2 = 'b'.repeat(64);
const UA = { android: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36', tab: 'Mozilla/5.0 (Linux; Android 14; SM-X210) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36', iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' };
/** Stands in for the outside: links to RawBT and pictures for another app are caught, and pages for the print window are kept. */
const open = async (viewport, userAgent) => {
  const x = await b.newContext({ viewport, ...(userAgent ? { userAgent, hasTouch: true } : {}) }), p = await x.newPage(); p.setDefaultTimeout(9000);
  p.on('pageerror', (e) => errors.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && r.status() !== 409 && !/login/.test(r.url())) errors.push(`${r.status()} ${r.url()}`); }); p.on('dialog', (d) => d.accept());
  await p.addInitScript(() => {
    window.links = []; window.shared = []; window.papers = []; window.refuse = false;
    document.addEventListener('click', (e) => { const a = e.target.closest?.('a[href^="intent:"]'); if (a) { e.preventDefault(); window.links.push(a.getAttribute('href')); if (!window.noApp) window.dispatchEvent(new Event('blur')); } }, true);
    navigator.canShare = () => true; navigator.share = async (d) => { if (window.refuse) { window.refuse = false; throw new DOMException('no press', 'NotAllowedError'); } const f = d.files[0]; window.shared.push({ name: f.name, type: f.type, data: await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(f); }) }); };
    if (window === top) new MutationObserver((m) => m.forEach((c) => c.addedNodes.forEach((f) => { if (f.id === 'printer') { const t = setInterval(() => { if (f.contentDocument?.body?.children.length) { f.contentWindow.print = () => { window.papers.push({ html: f.contentDocument.documentElement.outerHTML, sandbox: f.getAttribute('sandbox') }); }; clearInterval(t); } }, 1); } }))).observe(document, { childList: true, subtree: true });
  });
  return p;
};
const o = await open({ width: 1280, height: 900 }); let now = o, n = 0;
const step = (t) => console.log('ok', t), btn = (p, name) => p.getByRole('button', { name, exact: true }), box = (p, name) => p.getByLabel(name, { exact: true });
const go = async (p, to) => { now = p; await p.goto(base + to); await p.locator('h1').first().waitFor(); };
const shot = async (p, name) => { await p.waitForTimeout(300); await p.screenshot({ path: `${out}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true }); const w = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert(w[0] <= w[1] + 1, `${name} is ${w[0]} wide on a screen of ${w[1]}`); };
const send = (p, method, path, body) => p.evaluate(async ([method, path, body]) => { const r = await fetch('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, data: await r.json() }; }, [method, path, body]);
const ok = async (...a) => { const r = await send(...a); assert.equal(r.status, 200, `${a[1]} ${a[2]} ${JSON.stringify(r.data)}`); return r.data; };
const job = (link, across) => { const m = /^intent:base64,([A-Za-z0-9+/=]+)#Intent;scheme=rawbt;package=ru\.a402d\.rawbtprinter;end;$/.exec(link); assert(m, link.slice(0, 80)); return decode(Buffer.from(m[1], 'base64'), across); };
/** What came out of the pretend printer, as a picture to look at. */
const save = async (copy, across, name) => { const rows = copy.length / across, url = await o.evaluate(([bits, across, rows]) => { const s = atob(bits), c = document.createElement('canvas'), g = c.getContext('2d'); c.width = across * 8; c.height = rows; const d = g.createImageData(c.width, rows); for (let i = 0; i < c.width * rows; i++) { const v = s.charCodeAt(i >> 3) & (128 >> (i & 7)) ? 0 : 255; d.data.set([v, v, v, 255], i * 4); } g.putImageData(d, 0, 0); return c.toDataURL(); }, [Buffer.from(copy).toString('base64'), across, rows]); fs.writeFileSync(`${out}/paper-${name}.png`, Buffer.from(url.split(',')[1], 'base64')); };
const links = (p) => p.evaluate(() => window.links.splice(0)), black = (c) => c.reduce((a, x) => a + (x ? 1 : 0), 0) / c.length;
const signIn = async (p, username) => { await p.goto(base); await p.getByLabel('Username').waitFor(); const r = await send(p, 'POST', 'login', { username, key: K2 }); assert.equal(r.status, 200); };
const day = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10), uid = () => crypto.randomUUID();
try {
  await o.goto(base); await o.getByLabel('Set-up code').fill('test-code'); await o.getByLabel('Your name').fill('Test Owner'); await o.getByLabel('Username').fill('owner1'); for (const i of [0, 1]) await o.locator('input[type=password]').nth(i).fill(PW); await o.locator('form button').click(); await o.locator('.side .who').waitFor();
  const ids = { manager: uid(), manager2: uid(), driver: uid() };
  for (const [name, role] of [['manager', 'manager'], ['manager2', 'manager'], ['driver', 'delivery']]) await ok(o, 'PUT', 'users/' + ids[name], { username: name, name, role, changes: {}, key: K2 });
  await o.goto(base + '/customers'); await btn(o, 'New customer').click(); await o.getByLabel('Shop or customer name').fill('Sample Shop'); await o.getByLabel('Town').first().fill('கொழும்பு කොළඹ'); await btn(o, 'Add customer').or(btn(o, 'Save customer')).or(btn(o, 'Save')).first().click(); await o.waitForTimeout(700);
  const cust = (await ok(o, 'GET', 'bootstrap')).customers[0].id, bid = uid(), pid = uid();
  const lines = ['Senorita White H/L 32', 'පාසල් මේස් Large', 'பள்ளி காலுறை Medium Two Tone with a long name that needs more than one line', ...Array.from({ length: 9 }, (_, i) => `Sample item number ${i + 1}`)].map((description) => ({ sheet_id: null, product_id: null, row_group: null, col_group: null, description, unit_label: 'Doz', unit_pcs: 12, pcs: 66, rate_cents: 10000, discountable: 1 }));
  await ok(o, 'PUT', 'invoices/' + bid, { type_key: 'company', title: 'INVOICE', show_company: 1, customer_id: cust, order_id: null, sheet_ids: [], date: day, due_date: null, discount_mode: 'percent', discount_value: 1000, discount_show: 'full', notes: '', lines, expect_total: 66 * 10000 * 12 * 0.9 });
  await ok(o, 'PUT', 'payments/' + pid, { direction: 'in', customer_id: cust, date: day, notes: '', method: 'cash', amount_cents: 300000 });

  // nothing changes for a computer that is not set to anything: the normal print window
  await go(o, '/bills/' + bid); await btn(o, 'Print').click(); await o.waitForFunction(() => window.papers.length === 1); assert.match(await o.evaluate(() => window.papers[0].html), /size: ?210mm 297mm/); step('a computer still opens the normal print window');

  // Android phone, straight to a thermal printer
  const a = await open({ width: 390, height: 844 }, UA.android); await signIn(a, 'manager'); await go(a, '/settings?tab=print'); await shot(a, 'android-settings');
  await a.getByRole('radio', { name: /Straight to a thermal printer/ }).check(); assert.equal(await a.getByLabel('Paper for bills and receipts here').inputValue(), '80'); await shot(a, 'android-direct');
  await btn(a, 'Print a test here').click(); await a.waitForFunction(() => window.links.length); let p = job((await links(a))[0], 72); assert.equal(p.copies.length, 1); assert.equal(p.cuts, 1); await save(p.copies[0], 72, 'test-80');
  await go(a, '/bills/' + bid); await box(a, 'Copies').selectOption('2'); const t = Date.now(); await btn(a, 'Print').click(); await a.waitForFunction(() => window.links.length); console.log('   ready after', Date.now() - t, 'ms');
  let l = (await links(a))[0]; p = job(l, 72); console.log('   link of', Math.round(l.length / 1000), 'KB for 2 copies'); assert.equal(p.copies.length, 2); assert.deepEqual(p.copies[0], p.copies[1]); assert(black(p.copies[0]) > 0.02 && black(p.copies[0]) < 0.5); await save(p.copies[0], 72, 'bill-80'); assert.equal(await a.evaluate(() => window.papers.length), 0);
  await box(a, 'Paper').selectOption('58'); await btn(a, 'Print').click(); await a.waitForFunction(() => window.links.length); await save(job((await links(a))[0], 48).copies[0], 48, 'bill-58');
  await a.waitForTimeout(2700); assert.equal(await a.getByRole('dialog').count(), 0); step('Android prints straight to 80 and 58 mm printers');
  await a.evaluate(() => { window.noApp = true; }); await btn(a, 'Print').click(); await a.getByText('Did it print?').waitFor(); await shot(a, 'android-no-app'); await links(a); await btn(a, 'Try again').click(); await a.waitForFunction(() => window.links.length === 1); assert.equal(await a.getByRole('dialog').count(), 0); await links(a); await a.evaluate(() => { window.noApp = false; }); step('if the app does not open, help and Try again appear');
  // a size nobody thought of, and a print too long for one go
  await go(a, '/settings?tab=print'); await a.getByLabel('Add another paper size').selectOption('roll'); await a.getByLabel('Width in mm').fill('110'); await a.getByLabel('Dots across').fill('832'); await btn(a, 'Add size').click(); await a.getByLabel('Add another paper size').selectOption('roll'); await a.getByLabel('Width in mm').fill('44'); await shot(a, 'android-size'); await btn(a, 'Add size').click(); await a.getByLabel('Paper for bills and receipts here').selectOption('roll-110@832'); await a.getByLabel('Copies here').selectOption('5');
  await go(a, '/bills/' + bid); assert.equal(await box(a, 'Copies').inputValue(), '5'); await btn(a, 'Print').click(); await a.waitForFunction(() => window.links.length); l = await links(a); const got = [...job(l[0], 104).copies]; await save(got[0], 104, 'bill-110');
  while (got.length < 5) { const next = a.getByRole('button', { name: /^Send part \d+ of \d+$/ }); await next.waitFor(); if (got.length < 3) await shot(a, 'android-parts'); await next.click(); await a.waitForFunction(() => window.links.length); got.push(...job((await links(a))[0], 104).copies); }
  assert.equal(got.length, 5); for (const c of got) assert.deepEqual(c, got[0]); step('110 mm paper, and five copies in parts, all the same');
  await a.waitForTimeout(300); if (await a.getByRole('dialog').count()) await a.keyboard.press('Escape'); await box(a, 'Paper').selectOption('roll-44@272'); await box(a, 'Copies').selectOption('1'); await btn(a, 'Print').click(); await a.waitForFunction(() => window.links.length); await save(job((await links(a))[0], 34).copies[0], 34, 'bill-44');
  // the receipt of a payment
  await go(a, '/payments'); await a.locator('main table button').first().click(); const dlg = a.getByRole('dialog'); await dlg.getByLabel('Paper', { exact: true }).selectOption('80'); await dlg.getByLabel('Copies', { exact: true }).selectOption('1'); await dlg.getByRole('button', { name: 'Print', exact: true }).click(); await a.waitForFunction(() => window.links.length); await save(job((await links(a))[0], 72).copies[0], 72, 'receipt-80'); step('the receipt of a payment, and narrow 44 mm paper');

  // iPhone: hands a sharp picture to a printer app
  const i = await open({ width: 375, height: 812 }, UA.iphone); await signIn(i, 'manager2'); await go(i, '/settings?tab=print'); assert(await i.getByRole('radio', { name: /Straight to a thermal printer/ }).isDisabled()); await i.getByRole('radio', { name: /Send to a printer app/ }).check(); await i.getByLabel('Paper for bills and receipts here').selectOption('80'); await shot(i, 'iphone-settings');
  await go(i, '/bills/' + bid); await i.evaluate(() => { window.refuse = true; }); await btn(i, 'Print').click(); await btn(i, 'Send to the printer app').click(); await i.waitForFunction(() => window.shared.length); let f = await i.evaluate(() => window.shared.pop()); assert.equal(f.type, 'image/png'); const png = Buffer.from(f.data.split(',')[1], 'base64'); assert.equal(png.readUInt32BE(16), 576); fs.writeFileSync(`${out}/paper-iphone.png`, png);
  await box(i, 'Paper').selectOption('A4'); await btn(i, 'Print').click(); await i.waitForFunction(() => window.shared.length); f = await i.evaluate(() => window.shared.pop()); assert.equal(f.type, 'application/pdf'); step('an iPhone hands a picture or a PDF to a printer app');

  // through the office computer, from the iPhone and from a tablet
  await go(o, '/settings?tab=print'); await box(o, 'Name of this computer').fill('Front desk'); await box(o, 'This computer prints for other devices').check(); await o.getByText('✓ Ready').waitFor(); await shot(o, 'computer-ready');
  await go(i, '/settings?tab=print'); await i.getByRole('radio', { name: /Through a computer/ }).check(); await i.locator('option', { hasText: 'Front desk' }).waitFor({ state: 'attached' }); await i.getByLabel('Computer that prints').selectOption({ label: 'Front desk' }); await shot(i, 'iphone-computer');
  await o.evaluate(() => { window.papers = []; }); await go(i, '/bills/' + bid); await box(i, 'Paper').selectOption('80'); await box(i, 'Copies').selectOption('2'); await btn(i, 'Print').click(); await i.getByText('Sent to Front desk').waitFor(); await o.waitForFunction(() => window.papers.length === 1);
  let page = await o.evaluate(() => window.papers[0]); assert.match(page.html, /Sample Shop/); assert.equal((page.html.match(/class="copy"/g) ?? []).length, 2); assert.match(page.html, /@page\{size:80mm \d+mm/); assert.equal(page.sandbox, 'allow-same-origin allow-modals');
  const tab = await open({ width: 820, height: 1180 }, UA.tab); await signIn(tab, 'driver'); await go(tab, '/settings?tab=print'); await shot(tab, 'tablet'); const who = (await ok(tab, 'GET', 'print/stations'))[0]; assert.equal(who.name, 'Front desk');
  const evil = '<html><body><div class="copy"><img src="x" onerror="parent.hacked=1"><script>parent.hacked=1</script>From the driver</div></body></html>', post = (x = {}) => send(tab, 'POST', 'print', { to: who.id, html: evil, size: 'page-105x148', title: 'T', copies: 1, ...x });
  const two = await Promise.all([post(), post()]); assert.deepEqual(two.map((x) => x.status), [200, 200]); await o.waitForFunction(() => window.papers.length === 3); assert.equal(await o.evaluate(() => window.hacked), undefined); step('any device prints through the computer, one after the other, and nothing in a print can run there');
  // who may, and what happens when the computer is away
  const ws = (p) => p.evaluate(() => new Promise((ok) => { const w = new WebSocket(location.origin.replace('http', 'ws') + '/api/print/station?id=spy&name=Spy'); w.onopen = () => { w.close(); ok('in'); }; w.onerror = () => ok('refused'); }));
  errors.length = 0; assert.equal(await ws(tab), 'refused'); assert.equal((await fetch(base + '/api/print/stations')).status, 401); assert.equal((await post({ size: '', copies: 1 })).status, 400); errors.length = 0;
  const second = await o.context().newPage(); await second.goto(base + '/settings?tab=print'); await second.getByText('✓ Ready').waitFor(); await o.getByText('open in another window').waitFor(); assert.equal((await ok(tab, 'GET', 'print/stations')).length, 1);
  await second.close(); await tab.waitForTimeout(500); assert.equal((await ok(tab, 'GET', 'print/stations')).length, 0); assert.equal((await post()).status, 409); await go(i, '/bills/' + bid); await btn(i, 'Print').click(); await i.getByText('That computer is not ready to print').waitFor(); await shot(i, 'iphone-away'); step('one print only when open twice, and a clear message when the computer is off');
  // someone who lost their login no longer gets prints
  const m = await open({ width: 1280, height: 900 }); await signIn(m, 'manager2'); await go(m, '/settings?tab=print'); await box(m, 'This computer prints for other devices').check(); await m.getByText('✓ Ready').waitFor(); const gone = (await ok(tab, 'GET', 'print/stations'))[0]; await ok(o, 'PUT', 'users/' + ids.manager2, { username: 'manager2', name: 'manager2', role: 'manager', changes: {}, active: 0 }); assert.equal((await post({ to: gone.id })).status, 409); assert.equal((await ok(tab, 'GET', 'print/stations')).length, 0); step('a person whose login was closed gets no more prints');

  // every size, on the page and in the PDF
  await go(o, '/bills/' + bid); for (const s of ['page-105x148', 'page-216x279', 'page-297x420', 'page-100x150', 'roll-110@832', 'roll-44@272']) { await o.evaluate((s) => { localStorage.setItem('paper-bill', s); window.dispatchEvent(new Event('paper')); }, s); await o.waitForTimeout(250); await o.locator('.preview').screenshot({ path: `${out}/size-${s}.png` }); assert(await o.locator('iframe[title=Preview]').evaluate((f) => f.contentDocument.documentElement.scrollWidth <= f.clientWidth + 1), s + ' is too wide'); const d = o.waitForEvent('download'); await btn(o, 'Save PDF').click(); await (await d).saveAs(`${out}/size-${s}.pdf`); }
  step('other page and roll sizes fit');
  assert.deepEqual(errors, []); console.log('PRINTING PASSED');
} catch (e) { await now.screenshot({ path: `${out}/FAILED.png`, fullPage: true }).catch(() => {}); console.log(String(e.stack).slice(0, 1800), errors); process.exitCode = 1; }
await b.close();
