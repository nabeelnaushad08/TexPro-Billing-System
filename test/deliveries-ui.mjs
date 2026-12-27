// The office gives out a delivery, the delivery person does it on a phone: node test/run.mjs deliveries-ui <folder for pictures>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const base = process.argv[2], out = process.argv[3] ?? '.wrangler/shots-deliveries', PW = 'local-test-only';
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), errors = [];
const open = async (o) => { const c = await b.newContext({ geolocation: { latitude: 6.9344, longitude: 79.8428 }, permissions: ['geolocation'], ...o }), p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); p.on('dialog', (d) => d.accept()); return p; };
const tiles = []; let o;
const shot = async (p, name, full = true) => { await p.waitForTimeout(900); await p.screenshot({ path: `${out}/${name}.png`, fullPage: full }); };
const wide = async (p, what) => { const w = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert(w <= 1, `${what} is ${w} too wide`); };
let d;
try {
  o = await open({ viewport: { width: 1280, height: 900 } }); o.on('response', (r) => { if (r.url().includes('tile.openstreetmap')) tiles.push([r.status(), r.request().headers().referer]); });
  await o.goto(base); await o.getByLabel('Set-up code').fill('test-code'); await o.getByLabel('Your name').fill('Test Owner'); await o.getByLabel('Username').fill('owner1');
  for (const i of [0, 1]) await o.locator('input[type=password]').nth(i).fill(PW);
  await o.locator('form button').click(); await o.locator('.side .who').waitFor();
  await o.goto(base + '/settings?tab=users'); await o.getByRole('button', { name: 'Add a person' }).click(); const g = o.getByRole('dialog');
  await g.getByLabel('Name', { exact: true }).fill('Test Driver'); await g.getByLabel('Username').fill('driver'); await g.locator('input[type=password]').fill(PW); await g.getByRole('radio', { name: /^Delivery/ }).click(); await g.getByLabel('Who do they work for?').selectOption('third'); await g.getByRole('button', { name: 'Create login' }).click(); await g.waitFor({ state: 'detached' });

  // a customer with an exact place, pasted the way WhatsApp shares it, then moved on the map
  await o.goto(base + '/customers'); await o.getByRole('button', { name: 'New customer' }).click(); await g.getByLabel('Shop or customer name').fill('Sample Shop'); await g.getByLabel('Phone', { exact: true }).fill('0112000000'); await g.getByLabel('Second phone').fill('0772000000'); await g.getByLabel('Contact person').fill('Mr Sample'); await g.getByLabel('Address').fill('1 Sample Road, Sampletown');
  await g.locator('.leaflet-container').waitFor(); await g.getByLabel('Paste a location').fill('not a place'); await g.getByRole('button', { name: 'Find' }).click(); await o.getByText('That is not a location').waitFor();
  await g.getByLabel('Paste a location').fill('https://maps.google.com/?q=6.9271,79.8612'); await g.getByRole('button', { name: 'Find' }).click(); await g.getByText('6.9271, 79.8612').waitFor(); await g.locator('.pin').waitFor(); await shot(o, '1-customer', false);
  await g.locator('.leaflet-container').click({ position: { x: 60, y: 60 } }); await g.getByText('6.9271, 79.8612').waitFor({ state: 'detached' }); await g.getByRole('button', { name: 'I am there now' }).click(); await g.getByText('6.9344, 79.8428').waitFor();
  await g.getByRole('button', { name: 'Save customer' }).click(); await g.waitFor({ state: 'detached' }); await o.getByRole('link', { name: 'Sample Shop' }).click(); assert.match(await o.getByRole('link', { name: 'Directions' }).getAttribute('href'), /destination=6\.9344%2C79\.8428/);

  await o.goto(base + '/deliveries/new'); await o.getByRole('combobox', { name: 'Type the shop name' }).fill('Sample'); await o.locator('.combo .opt').first().click(); assert.equal(await o.getByLabel('Second phone').inputValue(), '0772000000');
  await o.getByRole('button', { name: /^Test Driver/ }).click(); await o.getByLabel('Date', { exact: true }).fill(new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10)); await o.getByLabel('Before what time').fill('23:58'); await o.getByLabel('Parcels').fill('2 boxes'); await o.getByLabel('Money to collect there').fill('5000'); await o.getByLabel('Message for the delivery person').fill('Use the side door'); await shot(o, '2-give');
  await o.getByRole('button', { name: 'Save delivery' }).click(); await o.getByText('Waiting for a yes').waitFor();

  d = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await d.goto(base); await d.getByLabel('Username').fill('driver'); await d.locator('input[type=password]').fill(PW); await Promise.all([d.waitForResponse((r) => r.url().includes('/api/bootstrap')), d.locator('form button').click()]);
  await d.getByText('Use the side door').waitFor(); await d.locator('.leaflet-container').waitFor(); assert.equal(await d.getByText('New: Deliver to').count(), 0); await wide(d, 'driver home'); await shot(d, '0-driver-home'); await d.goto(base + '/deliveries');
  await d.getByText('Use the side door').waitFor(); await d.locator('.leaflet-container').waitFor(); await wide(d, 'driver list'); await shot(d, '3-driver-new');
  await d.getByRole('button', { name: 'Accept' }).click(); await d.getByRole('button', { name: 'Start the trip' }).click(); await d.getByText('You are doing this now').waitFor(); await d.getByRole('link', { name: 'Sample Shop' }).click(); await d.getByText('Progress').waitFor();
  for (const x of ['0112000000', '0772000000', 'Mr Sample', '1 Sample Road', '11:58 PM']) await d.getByText(x).first().waitFor(); assert.match(await d.getByRole('link', { name: 'Directions' }).getAttribute('href'), /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/); await wide(d, 'delivery page'); await shot(d, '4-driver-page');
  await d.getByRole('button', { name: 'I have arrived' }).click(); await d.getByRole('button', { name: 'Delivered', exact: true }).click(); const m = d.getByRole('dialog'); await m.getByLabel('Who received it').fill('Mr Sample');
  await m.getByRole('button', { name: 'Add a cheque, cash or goods' }).click(); await m.getByLabel('Amount (Rs)').fill('5000'); await m.getByLabel('Cheque number').fill('000123'); await m.getByLabel('Date on the cheque').fill('2027-02-01'); await m.getByLabel('Bank').fill('Test Bank'); await shot(d, '5-driver-cheque', false); await m.getByRole('button', { name: 'Save', exact: true }).click(); await m.getByText('Not handed in yet').waitFor();
  await m.getByRole('button', { name: 'Mark as delivered' }).click(); await m.waitFor({ state: 'detached' }); await d.getByText('Received by').first().waitFor(); await shot(d, '6-driver-done');

  await o.reload(); await o.getByText('Took').waitFor(); await shot(o, '7-office-track'); await o.goto(base + '/deliveries/collected'); await o.getByRole('button', { name: 'I have it' }).click(); await o.getByText('Nothing is waiting').waitFor(); await o.goto(base + '/cheques'); await o.getByText('000123').waitFor();
  await o.goto(base + '/deliveries'); await o.getByRole('tab', { name: 'Finished', exact: true }).click(); await o.getByRole('link', { name: 'Sample Shop' }).waitFor();
  // Google's own map appears once there is a key. The key is made up, so only the frame's address is checked.
  await o.route('https://www.google.com/**', (r) => r.fulfill({ body: 'map', contentType: 'text/html' })); await o.goto(base + '/settings'); await o.getByRole('tab', { name: 'Maps' }).click(); await o.getByLabel('Google Maps key').fill('AIza' + 'x'.repeat(35)); await o.getByRole('button', { name: 'Save maps' }).click(); await o.getByText('Maps saved').waitFor();
  await o.goto(base + '/deliveries'); await o.getByRole('tab', { name: 'Finished', exact: true }).click(); await o.getByRole('link', { name: 'Sample Shop' }).click(); assert.match(await o.locator('iframe[title=Map]').getAttribute('src'), /embed\/v1\/place\?key=AIza/); await o.frameLocator('iframe[title=Map]').getByText('map').waitFor();
  console.log('map pictures:', tiles.length, 'statuses', [...new Set(tiles.map((t) => t[0]))], 'site sent', tiles[0]?.[1]); assert(tiles.length && tiles.every((t) => t[0] < 400));
  assert.deepEqual(errors, []); console.log('ALL SCREENS PASSED');
} catch (e) { for (const [p, x] of [[o, 'office'], [d, 'driver']]) await p?.screenshot({ path: `${out}/FAILED-${x}.png` }).catch(() => {}); console.log(String(e.stack).slice(0, 1200), '\nerrors:', errors); process.exitCode = 1; }
await b.close();
