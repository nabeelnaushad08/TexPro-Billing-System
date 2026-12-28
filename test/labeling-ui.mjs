// The labeling screens in Chrome, for the office and for the labeling person: node test/run.mjs labeling-ui <folder for pictures>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const base = process.argv[2], out = process.argv[3] ?? '.wrangler/shots-labeling'; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), errors = [], PW = 'local-test-only';
const open = async (size) => { const p = await (await b.newContext({ viewport: size })).newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/login/.test(r.url())) errors.push(`${r.status()} ${r.url()}`); }); p.on('dialog', (d) => d.accept()); return p; };
const p = await open({ width: 1280, height: 900 }), q = await open({ width: 390, height: 844 }); let n = 0, now = p;
const shot = async (x, name) => { await x.waitForTimeout(350); await x.screenshot({ path: `${out}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true }); const w = await x.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert(w[0] <= w[1] + 1, `${name} is ${w[0]} wide`); };
const btn = (x, name) => x.getByRole('button', { name, exact: true }), box = (x, name) => x.getByLabel(name, { exact: true }), go = async (x, to) => { await x.goto(base + to); await x.locator('h1').first().waitFor(); };
const draw = async (x) => { const c = x.getByLabel('Sign here', { exact: true }); await c.scrollIntoViewIfNeeded(); const r = await c.boundingBox(); await x.mouse.move(r.x + 40, r.y + r.height / 2); await x.mouse.down(); for (let i = 0; i < 24; i++) await x.mouse.move(r.x + 40 + i * (r.width - 80) / 24, r.y + r.height / 2 + Math.sin(i) * r.height / 4); await x.mouse.up(); };
try {
  await p.goto(base); await p.getByLabel('Set-up code').fill('test-code'); await p.getByLabel('Your name').fill('Test Owner'); await p.getByLabel('Username').fill('owner1'); for (const i of [0, 1]) await p.locator('input[type=password]').nth(i).fill(PW); await p.locator('form button').click(); await p.locator('.side .who').waitFor();
  await go(p, '/labeling'); await p.getByText('Nobody does labeling yet').waitFor(); await p.getByRole('link', { name: 'Add a person' }).click(); await btn(p, 'Add a person').click(); const d = p.getByRole('dialog');
  await d.getByLabel('Name', { exact: true }).fill('Sample Worker'); await d.getByLabel('Username').fill('worker'); await d.locator('input[type=password]').fill(PW); await d.getByRole('radio', { name: /^Labeling and packing/ }).click(); await d.getByRole('button', { name: 'Create login' }).click(); await d.waitFor({ state: 'detached' });

  const sizes = await p.evaluate(async () => { const s = (await (await fetch('/api/bootstrap')).json()).products.find((x) => x.id === 'school-socks'), l = s.layout; const r = await fetch('/api/stock/school-socks/count', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cells: [{ r: l.rows[0].id, c: l.cols[0].id, pcs: 1200, was: 0 }] }) }); if (!r.ok) throw new Error(await r.text()); return s.name; });
  await go(p, '/labeling'); await p.getByRole('link', { name: 'Give goods' }).click(); await btn(p, sizes).click(); const cells = p.locator('.sheet input, .grid input, table input').filter({ visible: true }); await cells.first().waitFor(); const labels = await cells.evaluateAll((l) => l.map((x) => x.getAttribute('aria-label'))); console.log('sizes:', labels.join(' | '));
  await box(p, labels[0]).fill('50'); await box(p, labels[1]).fill('20'); await box(p, 'Tags').fill('840'); await box(p, 'Packages').fill('70'); await box(p, 'Something else').fill('Pins'); await btn(p, 'Add it').click(); await box(p, 'Pins').fill('2'); await box(p, 'Transport').fill('500'); await shot(p, 'give'); await btn(p, 'Issue goods').click(); await btn(p, 'Goods came back').waitFor(); await p.getByText('Tags 840').waitFor(); await shot(p, 'issued');

  // the labeling person, on a phone
  now = q; await q.goto(base); await q.getByLabel('Username').fill('worker'); await q.locator('input[type=password]').fill(PW); await q.locator('form button').click(); await q.getByText('With you now').first().waitFor(); assert.deepEqual(await q.locator('.side a.item').allInnerTexts(), ['Home', 'Labeling', 'Settings']);
  const line = q.getByLabel(/^Finished .*LBL-/); await shot(q, 'worker-home'); await line.first().fill('25'); await btn(q, 'Save').click(); await q.getByText('Saved').first().waitFor(); await btn(q, 'All finished').last().click(); await q.getByText('✓ All finished').waitFor(); await shot(q, 'worker-marked');
  await go(q, '/bills'); await q.getByText('not open to you').waitFor(); await go(q, '/labeling'); await q.getByText('With you now').first().waitFor();

  now = p; await go(p, '/'); await p.getByText('Collect labeled goods from Sample Worker').first().waitFor(); await go(p, '/labeling'); await p.getByText('45 doz').first().waitFor(); await shot(p, 'office'); await p.getByRole('link', { name: 'Sample Worker' }).click(); await btn(p, 'Goods came back').click(); const m = p.getByRole('dialog'), got = m.getByLabel(/^Received /);
  await got.first().fill('60'); await m.getByText(/are still out/).waitFor(); assert(await m.getByRole('button', { name: 'Save', exact: true }).isDisabled()); await got.first().fill('25'); await m.getByLabel('Transport').fill('300'); await shot(p, 'back'); await m.getByRole('button', { name: 'Save', exact: true }).click(); await m.waitFor({ state: 'detached' });
  await p.getByText('Part back').first().waitFor(); await p.getByText('1,800').first().waitFor(); await shot(p, 'part');
  await btn(p, 'Goods came back').click(); await m.getByRole('button', { name: 'All', exact: true }).first().click(); await m.getByRole('button', { name: 'Some will never come back (lost or damaged)' }).click(); await m.getByLabel(/^Lost /).last().fill('0+2'); await m.getByLabel('Note').fill('Torn'); await shot(p, 'lost'); await m.getByRole('button', { name: 'Save', exact: true }).click(); await m.waitFor({ state: 'detached' });

  // pay without a signature; the person signs on the phone
  await btn(p, 'Pay').click(); await m.getByText('3,300').first().waitFor(); await shot(p, 'pay'); await m.getByRole('button', { name: 'Mark as paid' }).click(); await m.waitFor({ state: 'detached' }); await p.getByText('Not signed yet').waitFor();
  now = q; await go(q, '/'); await btn(q, 'Check and sign').click(); await draw(q); await shot(q, 'sign'); await btn(q, 'Save signature').click(); await q.getByText('Paid and signed').first().waitFor(); await shot(q, 'worker-paid');
  now = p; await go(p, '/labeling'); await p.getByRole('link', { name: 'Sample Worker' }).click(); await p.getByRole('row', { name: /Paid and signed/ }).click(); await m.locator('img.signed').waitFor(); await shot(p, 'payment'); await p.keyboard.press('Escape');
  const [f] = await Promise.all([p.waitForEvent('download'), btn(p, 'Save PDF').click()]); await f.saveAs(`${out}/sheet.pdf`); assert(fs.statSync(`${out}/sheet.pdf`).size > 3000);

  // on a roll, from a device that hands the picture to a printer app: the signature is on it
  await p.evaluate(() => { localStorage.setItem('printer', '{"how":"share"}'); localStorage.setItem('paper-sheet', '80'); window.dispatchEvent(new Event('paper')); navigator.canShare = () => true; navigator.share = async (d) => { const r = new FileReader(); r.onload = () => { window.slip = r.result; }; r.readAsDataURL(d.files[0]); }; });
  await btn(p, 'Print').click(); await p.waitForFunction(() => window.slip); const slip = await p.evaluate(() => window.slip); assert.match(slip, /^data:image\/png/); fs.writeFileSync(`${out}/roll.png`, Buffer.from(slip.split(',')[1], 'base64')); const [f2] = await Promise.all([p.waitForEvent('download'), btn(p, 'Save PDF').click()]); await f2.saveAs(`${out}/roll.pdf`); await p.evaluate(() => localStorage.clear());

  // the shelf count adds what is out, and a batch can be changed
  await go(p, '/stock?p=school-socks'); await btn(p, 'Count ' + sizes).click(); await p.getByText('Count only what is on the shelf').waitFor(); await shot(p, 'count'); await go(p, '/stock'); await p.getByRole('heading', { name: 'Out for labeling' }).waitFor(); await shot(p, 'stock');
  await go(p, '/labeling'); await p.getByRole('link', { name: 'Sample Worker' }).click(); await p.getByRole('link', { name: 'Change', exact: true }).click(); await box(p, labels[1]).fill('22'); await btn(p, 'Save changes').click(); await p.getByText('22 doz').first().waitFor();
  await p.setViewportSize({ width: 390, height: 844 }); await go(p, '/labeling'); await shot(p, 'office-phone'); await p.getByRole('link', { name: 'Sample Worker' }).click(); await btn(p, 'Goods came back').waitFor(); await shot(p, 'person-phone'); await p.getByRole('link', { name: 'Give goods' }).click(); await btn(p, 'Issue goods').waitFor(); await shot(p, 'give-phone');
  assert.deepEqual(errors, []); console.log('LABELING SCREENS PASSED');
} catch (e) { await now.screenshot({ path: `${out}/FAILED.png`, fullPage: true }); console.log(String(e.stack).slice(0, 1500), errors); process.exitCode = 1; }
await b.close();
