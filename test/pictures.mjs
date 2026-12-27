// Adds pictures to products the way the owner does, then takes an order as an order taker: node test/run.mjs pictures <folder for pictures>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const base = process.argv[2], out = process.argv[3] ?? '.wrangler/shots-pictures', PW = 'local-test-only';
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), errors = [];
const open = async (size = { width: 1280, height: 900 }) => {
  const p = await (await b.newContext({ viewport: size, acceptDownloads: true })).newPage(); p.setDefaultTimeout(9000);
  p.on('pageerror', (e) => errors.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/login|pictures/.test(r.url())) errors.push(`${r.status()} ${r.url()}`); }); p.on('dialog', (d) => d.accept());
  return p;
};
const o = await open(), shot = (p, name) => p.screenshot({ path: `${out}/${name}.png`, fullPage: true });
const send = (p, path, body, method = 'PUT') => p.evaluate(async ([path, body, method]) => { const r = await fetch('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(path + (await r.text())); return r.json(); }, [path, body, method]);
/** A drawn "garment" photo. Noise makes the file as heavy as a real photo from a phone. */
const photo = async (w, h, colour, noise) => Buffer.from(await o.evaluate(async ([w, h, colour, noise]) => {
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = w; c.height = h; g.fillStyle = '#e9e4da'; g.fillRect(0, 0, w, h);
  g.fillStyle = colour; g.beginPath(); g.ellipse(w * 0.32, h * 0.5, w * 0.17, h * 0.26, 0, 0, 7); g.ellipse(w * 0.68, h * 0.5, w * 0.17, h * 0.26, 0, 0, 7); g.fill(); g.fillStyle = '#c00'; g.fillRect(0, 0, w * 0.12, h * 0.12);
  if (noise) { const t = document.createElement('canvas'), k = t.getContext('2d'); t.width = t.height = 512; const d = k.createImageData(512, 512); for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 70 : Math.random() * 255; k.putImageData(d, 0, 0); g.fillStyle = g.createPattern(t, 'repeat'); g.fillRect(0, 0, w, h); }
  const buf = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95))).arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); return btoa(s);
}, [w, h, colour, noise]), 'base64');
/** Phones save the photo sideways and note "turn it" in the file. 6 means a quarter turn to the right. */
const sideways = (j) => { const tiff = Buffer.from('49492a0008000000010012010300010000000600000000000000', 'hex'), body = Buffer.concat([Buffer.from('Exif\0\0'), tiff]), head = Buffer.from([0xff, 0xe1, 0, 0]); head.writeUInt16BE(body.length + 2, 2); return Buffer.concat([j.subarray(0, 2), head, body, j.subarray(2)]); };
const size = (p, sel) => p.locator(sel).first().evaluate(async (i) => { await i.decode(); return [i.naturalWidth, i.naturalHeight]; });
try {
  await o.goto(base); await o.getByLabel('Set-up code').fill('test-code'); await o.getByLabel('Your name').fill('Test Owner'); await o.getByLabel('Username').fill('owner1');
  for (const i of [0, 1]) await o.locator('input[type=password]').nth(i).fill(PW);
  await o.locator('form button').click(); await o.locator('.side .who').waitFor();

  // before any picture: the order page is as it always was
  await o.goto(base + '/orders/new'); await o.locator('.chip').first().waitFor(); assert.equal(await o.locator('.pic, .tile').count(), 0); await shot(o, '01-none');

  // a heavy sideways photo from a phone, added straight from the list
  const big = sideways(await photo(4000, 3000, '#2f4d8f', true)); console.log('phone photo', (big.length / 1e6).toFixed(1), 'MB'); assert(big.length > 5e6);
  await o.goto(base + '/products'); await o.getByRole('button', { name: 'Add a picture of Senorita', exact: true }).waitFor(); await shot(o, '02-products');
  const up = o.waitForRequest((r) => /picture$/.test(r.url())), t0 = Date.now(), chooser = o.waitForEvent('filechooser'); await o.getByRole('button', { name: 'Add a picture of Senorita', exact: true }).click(); await (await chooser).setFiles({ name: 'IMG_1.jpg', mimeType: 'image/jpeg', buffer: big });
  const sent = (await up).postData().length; await o.getByText('Picture saved').waitFor(); console.log('sent', Math.round(sent / 1000), 'KB, ready after', Date.now() - t0, 'ms'); assert(sent < 600_000);
  assert.equal(new URL(o.url()).pathname, '/products'); assert.deepEqual(await size(o, '.named .pic img'), [180, 240]); // upright
  assert(await o.locator('.named .pic img').first().evaluate((i) => { const a = i.getBoundingClientRect(), b = i.parentElement.getBoundingClientRect(); return a.height <= b.height && a.width <= b.width; })); // all of it shows, nothing cut off
  // the red corner was top left in the sideways file, so it is top right once upright
  assert(await o.locator('.named .pic img').first().evaluate((i) => { const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = i.naturalWidth; c.height = i.naturalHeight; g.drawImage(i, 0, 0); const d = g.getImageData(c.width - 8, 8, 1, 1).data; return d[0] > d[1] + 60; }));

  // the product page: a wrong file, change, larger view, and unsaved typing is not lost
  await o.goto(base + '/products/apsara'); await o.getByRole('button', { name: 'Add a picture' }).waitFor(); const file = o.locator('.picedit input[type=file]');
  await file.setInputFiles({ name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') }); await o.getByText('cannot open that picture').waitFor();
  await o.getByLabel('Product name').fill('Apsara X'); await file.setInputFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: await photo(900, 1200, '#b0457a', false) }); await o.getByRole('button', { name: 'Change picture' }).waitFor(); assert.equal(await o.getByLabel('Product name').inputValue(), 'Apsara X'); await o.getByLabel('Product name').fill('Apsara');
  await o.getByRole('button', { name: 'Save product' }).click(); await o.getByText('Product saved').waitFor(); await o.getByRole('button', { name: 'See the picture of Apsara' }).click(); assert.deepEqual(await size(o, '.bigpic'), [750, 1000]); await shot(o, '03-large'); await o.getByRole('button', { name: 'Close' }).click(); await shot(o, '04-product');

  // a new product with its picture, then a copy of it, which starts without one
  await o.goto(base + '/products/new'); await o.locator('.picedit input[type=file]').setInputFiles({ name: 'n.png', mimeType: 'image/png', buffer: await photo(300, 200, '#1c6b3c', false) }); await o.getByLabel('Product name').fill('Teen Bra'); await o.getByRole('button', { name: 'Remove picture' }).waitFor();
  await o.getByRole('button', { name: 'Save product' }).click(); await o.getByText('Product saved').waitFor(); await o.getByRole('button', { name: 'See the picture of Teen Bra' }).waitFor();
  await o.getByRole('link', { name: 'Copy to a new sheet' }).click(); await o.getByRole('button', { name: 'Add a picture' }).waitFor();

  // an order taker on a phone
  const uid = await o.evaluate(() => crypto.randomUUID()); await o.goto(base + '/settings?tab=users'); await o.getByRole('button', { name: 'Add a person' }).click(); const d = o.getByRole('dialog');
  await d.getByLabel('Name', { exact: true }).fill('Test taker'); await d.getByLabel('Username').fill('taker'); await d.locator('input[type=password]').fill(PW); await d.getByRole('radio', { name: /^Order taker/ }).click(); await d.getByRole('button', { name: 'Create login' }).click(); await d.waitFor({ state: 'detached' });
  await send(o, 'customers/' + uid, { name: 'Sample Shop', town: 'Sampletown', contact: '', phone: '', whatsapp: '', email: '', address: '', opening_cents: 0, notes: '', active: 1, discount_bp: 0, discount_show: 'full', bill_type: null, credit_days: 0, credit_limit_cents: 0 });
  const p = await open({ width: 390, height: 844 }); await p.goto(base); await p.getByLabel('Username').fill('taker'); await p.locator('input[type=password]').fill(PW); await p.locator('form button').click(); await p.locator('.side .who').waitFor({ state: 'attached' });
  await p.goto(base + '/orders/new?customer=' + uid); await p.locator('.tile').first().waitFor(); assert.equal(await p.locator('.tile').count(), 7); await p.waitForTimeout(400); assert.equal(await p.locator('.tile img').count(), 3); await shot(p, '05-phone-choose');
  await p.getByRole('button', { name: 'Senorita', exact: true }).click(); await p.getByRole('button', { name: 'See the picture of Senorita' }).waitFor(); await p.getByLabel('Senorita White H/L 32', { exact: true }).fill('6');
  await p.getByRole('button', { name: '+ Add sheet' }).click(); await shot(p, '06-phone-add'); await p.getByRole('dialog').getByRole('button', { name: 'School Socks', exact: true }).click(); await p.locator('.chip.withpic').nth(1).waitFor(); assert.equal(await p.getByRole('button', { name: /See the picture/ }).count(), 0); await shot(p, '07-phone-socks');
  await p.locator('.chip.withpic').first().click(); await shot(p, '08-phone-sheet'); assert((await p.evaluate(() => document.documentElement.scrollWidth)) <= 391);
  await p.getByRole('button', { name: 'See the picture of Senorita' }).click(); await size(p, '.bigpic'); await shot(p, '09-phone-large'); await p.getByRole('button', { name: 'Close' }).click();
  await p.goto(base + '/products'); await p.locator('.named').first().waitFor(); assert.equal(await p.locator('.addpic').count(), 0);
  await p.goto(base + '/orders/new'); await p.getByRole('button', { name: 'Save order' }).click(); await p.getByText('Print or send this order sheet').waitFor(); const order = new URL(p.url()).pathname;

  // paper: what goes to the printer has no product picture, and printing the page itself leaves them out
  const hook = () => o.evaluate(() => { window.paper = ''; new MutationObserver((m) => m.forEach((x) => x.addedNodes.forEach((f) => { if (f.id === 'printer') { const poll = setInterval(() => { if (f.contentWindow && f.contentDocument?.body?.children.length) { f.contentWindow.print = () => { window.paper = f.contentDocument.documentElement.outerHTML; }; clearInterval(poll); } }, 1); } }))).observe(document.body, { childList: true }); });
  const printed = async () => { await hook(); await o.getByRole('button', { name: 'Print', exact: true }).click(); await o.waitForFunction(() => window.paper); return o.evaluate(() => window.paper); };
  await o.goto(base + order); await o.locator('.pic img').first().waitFor(); const paper = async () => { await o.locator('iframe[title=Preview]').waitFor(); await o.waitForTimeout(500); return o.frameLocator('iframe[title=Preview]').locator('body').innerHTML(); };
  let h = await printed(); assert(h.includes('Sample Shop') && !/pictures\/|image\/jpeg/.test(h)); await o.emulateMedia({ media: 'print' }); assert.equal(await o.locator('.pic:visible').count(), 0); await o.emulateMedia({ media: 'screen' }); await shot(o, '10-order');
  await o.getByRole('button', { name: 'All are here' }).click(); await o.getByRole('button', { name: 'Checking finished' }).click(); await o.getByRole('button', { name: 'Make bill' }).click(); await o.getByText('Bill for order').waitFor(); for (const r of await o.getByLabel(/^Rate for/).all()) await r.fill('100');
  await o.getByRole('button', { name: 'Save bill' }).click(); await o.getByText('This bill', { exact: true }).waitFor(); for (const get of [paper, printed]) { h = await get(); assert(h.includes('INV-0001') && !/pictures\/|image\/jpeg/.test(h)); } assert.equal(await o.locator('.pic').count(), 0); await shot(o, '11-bill');

  // speed: 60 products, each with its own picture. Sending the pages again must not fetch any picture again.
  const { products } = await o.evaluate(async () => (await fetch('/api/bootstrap')).json()), like = products.find((x) => x.id === 'senorita'), small = (await photo(240, 180, '#444', true)).toString('base64'), large = (await photo(1000, 750, '#444', false)).toString('base64');
  const had = new Set(); // a busy computer may load the lower pictures only on a later visit, but never the same one twice
  const visit = async () => { let n = 0, kb = 0; const seen = (r) => { if (/\/api\/pictures/.test(r.url()) && !r.fromServiceWorker()) n++; }; p.on('response', seen); const t = Date.now(); await p.goto(base + '/orders/new?customer=' + uid); await p.locator('.tile, .chip').first().waitFor(); const ready = Date.now() - t; await p.waitForTimeout(1200); p.off('response', seen); const got = await p.evaluate(() => performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/pictures')).map((e) => [e.name, e.transferSize])); for (const [name, size] of got) if (size > 0) { assert(!had.has(name), 'fetched twice: ' + name); had.add(name); } return { ready, pictures: n, fetched: got.filter((x) => x[1] > 0).length, kb: Math.round(got.reduce((a, x) => a + x[1], 0) / 1000) }; };
  await p.evaluate(() => localStorage.clear()); for (const x of products) if (x.picture) await send(o, `products/${x.id}/picture/remove`, {}, 'POST');
  for (let i = 0; i < 53; i++) await send(o, `products/many${i}`, { ...like, name: `Product ${String(i).padStart(2, '0')}`, prices: [] });
  const plain = [await visit(), await visit(), await visit()];
  for (let i = 0; i < 53; i++) await send(o, `products/many${i}/picture`, { small, large }); for (const x of products) await send(o, `products/${x.id}/picture`, { small, large });
  const first = await visit(), again = [await visit(), await visit(), await visit()], mid = (l) => l.map((x) => x.ready).sort((a, b) => a - b)[1]; await shot(p, '12-phone-many');
  console.log('no pictures', JSON.stringify(plain), '\nfirst time', JSON.stringify(first), '\nafter that', JSON.stringify(again), `\nmiddle time to usable page: ${mid(plain)} ms without, ${mid(again)} ms with`);
  assert(first.fetched > 0);
  assert.deepEqual(errors, []); console.log('PICTURES PASSED');
} catch (e) { await o.screenshot({ path: `${out}/FAILED-o.png` }); for (const [i, c] of b.contexts().entries()) await c.pages()[0]?.screenshot({ path: `${out}/FAILED-${i}.png` }); console.log(String(e.stack).slice(0, 1500), '\nerrors:', errors); process.exitCode = 1; }
await b.close();
