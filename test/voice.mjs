// The voice assistant in the real screens, with a pretend microphone and voice: node test/run.mjs voice <folder for pictures>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const base = process.argv[2], out = process.argv[3] ?? '.wrangler/voice-shots'; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.addInitScript(() => {
  window.ears = []; window.spoken = [];
  window.SpeechRecognition = window.webkitSpeechRecognition = class { start() { window.ears.push(this); } abort() { window.ears = window.ears.filter((x) => x !== this); } };
  window.hear = (t) => { const e = window.ears.at(-1); if (!e) throw new Error('Not listening'); const r = [{ transcript: t }]; r.isFinal = true; e.onresult({ resultIndex: 0, results: [r] }); if (!e.continuous) { window.ears = window.ears.filter((x) => x !== e); e.onend(); } };
  Object.defineProperty(window, 'speechSynthesis', { value: { cancel() {}, getVoices: () => [], speak(u) { window.spoken.push(u.text); setTimeout(() => u.onend(), 30); } } });
});
const p = await ctx.newPage(); p.setDefaultTimeout(8000); p.on('dialog', (d) => d.accept());
const errors = []; p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error' && !/40[0-9]|503/.test(m.text())) errors.push(m.text()); });
const api = (method, path, data) => p.evaluate(async ([m, u, d]) => { const r = await fetch('/api/' + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: d && JSON.stringify(d) }); const j = await r.json(); if (!r.ok) throw new Error(u + ': ' + JSON.stringify(j)); return j; }, [method, path, data]);
const say = p.locator('.assistant .say'), says = async (re) => { try { await p.waitForFunction(([s]) => new RegExp(s, 'i').test(document.querySelector('.assistant .say')?.textContent ?? ''), [re.source]); } catch { throw new Error(`Wanted ${re}, got: ${await say.textContent()}`); } };
const hear = async (t) => { await p.waitForFunction(() => window.ears.length > 0); await p.evaluate((x) => window.hear(x), t); };
const speak = async (t) => { if (!(await p.evaluate(() => window.ears.length))) await p.getByRole('button', { name: 'Speak', exact: true }).click(); await hear(t); };
const ok = (t) => console.log('ok', t);
try {
  await p.goto(base); await p.getByLabel('Set-up code').fill('test-code'); await p.getByLabel('Your name').fill('Test Owner'); await p.getByLabel('Username').fill('tester');
  const pw = p.locator('input[type=password]'); await pw.first().fill('local-test-only'); await pw.nth(1).fill('local-test-only'); await p.locator('form button').click(); await p.getByText('Orders waiting').waitFor();
  const cust = (name) => ({ name, town: 'Sampletown', phone: '', address: '', notes: '', opening_cents: 0, credit_days: 30, credit_limit_cents: 0, discount_bp: 0, discount_show: 'full', bill_type: null, active: true });
  await api('PUT', 'customers/v-one', cust('Sample Shop')); await api('PUT', 'customers/v-two', cust('Sample Store')); await api('PUT', 'customers/v-three', cust('Kamal Textiles'));
  const day = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
  await api('PUT', 'payments/v-chq', { direction: 'in', customer_id: 'v-three', invoice_id: null, amount_cents: 250000, method: 'cheque', cheque_no: '000456', bank: 'Test Bank', cheque_date: day, date: day, notes: '' });
  await p.goto(base); await p.getByRole('button', { name: 'Speak to the assistant' }).click(); await p.locator('.assistant').waitFor();

  await hear('open bills'); await says(/Opening bills/); assert.equal(new URL(p.url()).pathname, '/bills'); assert.deepEqual(await p.evaluate(() => window.spoken), ['Opening bills.']); ok('opens a page, and says so');
  await speak('check my reminders'); await says(/reminder/); ok('reads reminders');
  await speak('how much does Kamal Textiles owe'); await says(/Kamal Textiles has paid 2,500 rupees too much/); assert.equal(new URL(p.url()).pathname, '/customers/v-three'); ok('opens a shop and reads its balance');

  // money: nothing is saved before a clear yes
  await speak('received 5000 cash from Kamal Textiles'); await says(/^Save 5,000 rupees in cash received from Kamal Textiles/); await p.screenshot({ path: out + '/ask.png' });
  assert.equal((await api('GET', 'payments')).length, 1); await hear('no'); await says(/nothing was changed/); assert.equal((await api('GET', 'payments')).length, 1);
  await speak('received 5000 cash from Kamal Textiles'); await says(/^Save 5,000/); await hear('yes'); await says(/^Saved\. Receipt/);
  const pay = (await api('GET', 'payments')).find((x) => x.method === 'cash'); assert.equal(pay.amount_cents, 500000); assert.equal(pay.customer_id, 'v-three'); ok('a payment waits for a yes, and no means no');
  await speak('mark cheque 456 as banked'); await says(/^Mark cheque 000456 from Kamal Textiles/); await p.getByRole('button', { name: 'Mark as banked' }).click(); await says(/marked as banked/);
  assert.equal((await api('GET', 'payments')).find((x) => x.id === 'v-chq').cheque_status, 'deposited'); ok('a cheque is changed after pressing yes');

  // two names alike: it asks which, and the answer can be spoken
  await speak('received 100 cash from Sample'); await says(/^Which one/); await p.screenshot({ path: out + '/which.png' }); await hear('the second one'); await says(/^Save 100 rupees in cash received from Sample St?h?ore?p?/); await hear('no'); ok('asks which one when names are alike');

  // a page with unsaved work is never left
  await speak('how many Senorita do we have'); await says(/Stock is not counted for Senorita yet/);
  await p.goto(base + '/orders/new?customer=v-one'); await p.getByRole('button', { name: 'Senorita', exact: true }).click(); await p.getByLabel('Senorita White H/L 32', { exact: true }).fill('2');
  await p.getByRole('button', { name: 'Speak to the assistant' }).click(); await hear('open bills'); await says(/not saved/); assert.equal(new URL(p.url()).pathname, '/orders/new');
  await p.getByRole('button', { name: 'Save order' }).click(); await p.waitForURL(/\/orders\/(?!new)/); await speak('check this order'); await says(/^Order .*Sample Shop/); ok('unsaved work stays, and "this order" is the one on the screen');
  await speak('open orders'); await says(/Opening orders/); await speak('mark order 1 as delivered'); await says(/^Mark as delivered order/); await hear('yes'); await says(/not possible/); ok('the server still refuses a step that is not allowed');

  // straight after another command, while the first one is still being worked on
  const slow = async (r) => { await new Promise((f) => setTimeout(f, 700)); await r.continue(); }, press = () => p.getByRole('button', { name: 'Speak', exact: true }).click(), busy = () => says(/^One moment/);
  await p.route('**/api/orders/*', slow); await p.route('**/api/customers/*', slow);
  await speak('check order 1'); await busy(); await press(); await hear('mark order 1 as delivered'); await says(/^Mark as delivered order/); await hear('no'); await says(/nothing was changed/); ok('a command said while the first is still working is done next');
  const paid = (await api('GET', 'payments')).length;
  await speak('check order 1'); await busy(); await press(); await says(/^Order /); assert.equal(await p.evaluate(() => window.ears.length), 1); await hear('received 70 cash from Kamal Textiles'); await says(/^Save 70 rupees/); await hear('no'); await says(/nothing was changed/); ok('an answer that comes while the person begins to speak does not cut them off');
  await speak('mark order 1 as delivered'); await p.waitForTimeout(60); if (/^One moment/.test(await say.textContent())) { await press(); await hear('yes'); } await says(/^Mark as delivered order/); await p.waitForTimeout(300); await says(/^Mark as delivered order/); await hear('no'); await says(/nothing was changed/);
  await p.route('**/api/assistant/find*', slow); await speak('mark order 1 as delivered'); await busy(); await press(); await hear('yes'); await says(/^Mark as delivered order/); await p.waitForTimeout(900); await says(/^Mark as delivered order/); await hear('no'); await says(/nothing was changed/);
  await speak('mark order 1 as delivered'); await busy(); await press(); await says(/^Mark as delivered order/); await p.evaluate(() => { window.spoken = []; }); await hear('yes'); await p.waitForFunction(() => window.spoken.some((x) => /^Mark as delivered/.test(x))); await says(/^Mark as delivered order/); await hear('no'); await says(/nothing was changed/); ok('a yes said before the question was asked confirms nothing');
  await p.route('**/api/payments/*', slow); await speak('received 60 cash from Kamal Textiles'); await says(/^Save 60 rupees/); await hear('yes'); await busy(); await press(); await hear('open bills'); await says(/^Saved\. Receipt .*Opening bills/); assert.equal((await api('GET', 'payments')).length, paid + 1); ok('what was saved is still told when another command follows at once');
  await p.unroute('**/api/orders/*'); await p.unroute('**/api/customers/*'); await p.unroute('**/api/assistant/find*'); await p.unroute('**/api/payments/*');
  await p.evaluate(() => { const s = window.speechSynthesis; s.keep = s.speak; s.speak = (u) => { window.spoken.push(u.text); s.last = u; }; s.cancel = () => s.last?.onend?.(); });
  await speak('open orders'); await says(/Opening orders/); await press(); await hear('open bills'); await says(/Opening bills/); await p.evaluate(() => { const s = window.speechSynthesis; s.last.onend(); s.speak = s.keep; s.cancel = () => {}; }); ok('pressing the microphone while it is still speaking listens at once');

  // a bill is only opened, never saved by voice, and the shop's usual discounts come with it
  const P = (await api('GET', 'bootstrap')).products.find((x) => x.id === 'senorita'); await api('PUT', 'products/senorita', { ...P, prices: [{ rg: 'white', cg: '40', price: 10000 }] });
  await api('PUT', 'customers/v-three/discounts', { discount_bp: 1000, discount_show: 'full', discounts: { senorita: 500 } }); const bills = (await api('GET', 'invoices')).length;
  await p.goto(base); await p.getByRole('button', { name: 'Speak to the assistant' }).click(); await hear('new bill for Kamal Textiles'); await says(/new bill for Kamal Textiles/); assert.equal(new URL(p.url()).pathname, '/bills/new');
  await p.getByRole('button', { name: 'Close', exact: true }).click(); await p.getByLabel('Choose or type an item').first().fill('senorita white 40'); await p.getByRole('button', { name: 'Senorita White 40', exact: true }).click(); await p.getByLabel('Quantity', { exact: true }).first().fill('1');
  assert.equal(await p.getByLabel('Discount percent for Senorita White 40', { exact: true }).inputValue(), '5'); assert.match(await p.locator('.totals .big').innerText(), /1,140/);
  assert.equal((await api('GET', 'invoices')).length, bills); ok('a new bill opens with the usual discount of the shop, and nothing is saved by voice');
  await p.goto(base); await p.getByRole('button', { name: 'Speak to the assistant' }).click(); await p.waitForFunction(() => window.ears.length > 0);

  // sentences the quick rules do not know go to the server's AI (answered here by a stand-in)
  await p.route('**/api/assistant', (r) => r.fulfill({ json: { action: 'add_expense', amount: 2500, text: 'petrol' } }));
  await speak('we spent two thousand five hundred on petrol'); await says(/Save an expense of 2,500 rupees for Petrol/); await hear('yes'); await says(/^Saved/); assert.equal((await api('GET', 'expenses'))[0].amount_cents, 250000); ok('an unusual sentence works through AI, also only after a yes');

  await p.unroute('**/api/assistant'); await p.route('**/api/assistant', (r) => r.fulfill({ status: 503, json: { error: "Today's free AI is used up, so I only understand simple words now" } }));
  await speak('kindly tell me something unusual'); await says(/free AI is used up/); await speak('open bills'); await says(/Opening bills/); ok('without AI it says so, and simple sentences still work');

  // hands-free
  await p.getByText('Keep listening for').click(); await p.waitForFunction(() => window.ears.at(-1)?.continuous);
  const before = p.url(); await p.waitForTimeout(8500); await hear('open settings'); await p.waitForTimeout(300); assert.equal(p.url(), before);
  await hear('tex pro open customers'); await says(/Opening customers/); assert.equal(new URL(p.url()).pathname, '/customers'); ok('hands-free answers only to its name');
  await p.getByLabel('Type to the assistant').fill('open stock'); await p.keyboard.press('Enter'); await says(/Opening stock/); ok('typing works too');
  await p.getByRole('button', { name: 'Close', exact: true }).click(); await p.waitForTimeout(200); assert.equal(await p.evaluate(() => window.ears.length), 0); ok('closing it stops the microphone');

  await p.goto(base + '/settings?tab=voice'); await p.getByRole('tab', { name: 'Voice assistant' }).click(); await p.getByText('It is free.').waitFor(); await p.screenshot({ path: out + '/settings.png' });
  await p.setViewportSize({ width: 390, height: 780 }); await p.goto(base); await p.getByRole('button', { name: 'Speak to the assistant' }).click(); await p.locator('.assistant').waitFor(); await p.screenshot({ path: out + '/phone.png' });

  // a page left open while an update went live: the assistant's old file is gone and the site answers with its front page
  const seen = errors.length; await p.goto(base + '/bills'); await p.locator('h1').first().waitFor(); await p.route('**/assets/Assistant-*.js', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await p.getByRole('button', { name: 'Speak to the assistant' }).click(); await p.getByText('TexPro was updated').waitFor(); assert(await p.locator('h1', { hasText: 'Bills' }).isVisible()); errors.length = seen;
  await p.unroute('**/assets/Assistant-*.js'); await p.getByRole('button', { name: 'Open the page again' }).click(); await p.waitForLoadState('load'); await p.locator('h1').first().waitFor(); await p.getByRole('button', { name: 'Speak to the assistant' }).click(); await p.getByLabel('Type to the assistant').waitFor(); ok('after an update an old page says so, stays usable, and works again');

  assert.deepEqual(errors, []); console.log('ALL VOICE CHECKS PASSED');
} catch (e) { await p.screenshot({ path: out + '/failed.png' }).catch(() => {}); console.log('FAILED', String(e.stack).slice(0, 900), errors); process.exitCode = 1; }
await b.close();
