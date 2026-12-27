// Sends campaigns by itself. Runs once a minute, a few messages at a time, so it stays inside the limits of every service.
// Each message is marked "sending" before it goes out. If anything breaks halfway it is reported, never sent twice.
import { type AppEnv, HttpError, all, mustHaveChanged, newMark, one, save, stmt } from './lib';
import { products } from './catalog';
import { type MailBox, type WaBox, unlock } from './vault';
import { type Mail, MailError, Smtp, compose } from './smtp';
import { WaError, advanceTemplate, pendingTemplates, sendTemplate } from './whatsapp';
import { mailBody } from './page';
import { remind } from './push';
import { ownerCount } from './owners';
import { type Audience, type PriceTable, cleanEmail, cleanPhone, nextTime, personal, priceTables } from '../shared/campaign';
import { addDays, companyOf, printedCompany, today } from '../shared/calc';
import type { Company } from '../shared/types';

export interface Content { message: string; subject: string; media_id: string | null; prices: 'none' | 'selling' | 'cost'; tables: PriceTable[]; date: string; company: Company; origin: string; expires: number }
export interface Person { person: string; name: string; phone: string; email: string }

/** Everyone the campaign is for, each number and email once, without those who asked to stop. */
export async function people(env: AppEnv, a: Audience): Promise<{ list: Person[]; stopped: number }> {
  const [prefs, stops, customers, bought, contacts] = await Promise.all([
    one<{ value: string }>(env, `SELECT value FROM settings WHERE key = 'prefs'`),
    all<{ address: string }>(env, 'SELECT address FROM opt_outs'),
    a.customers === 'none' ? [] : all(env, 'SELECT id, name, contact, town, phone, whatsapp, email FROM customers WHERE active = 1 ORDER BY name COLLATE NOCASE'),
    a.customers === 'filter' && (a.products.length || a.activity) ? all(env, `SELECT DISTINCT i.customer_id cid, i.date, l.product_id pid FROM invoices i LEFT JOIN invoice_lines l ON l.invoice_id = i.id WHERE i.void = 0`) : [],
    a.lists.length ? all(env, `SELECT id, name, phone, email FROM contacts WHERE list_id IN (SELECT value FROM json_each(?)) ORDER BY name COLLATE NOCASE`, JSON.stringify(a.lists)) : [],
  ]);
  const cc = JSON.parse(prefs?.value ?? '{}').countryCode || '94', stop = new Set(stops.map((s) => s.address)), since = addDays(today(), -a.days);
  const any = new Set(bought.filter((b) => a.products.includes(b.pid)).map((b) => b.cid)), recent = new Set(bought.filter((b) => b.date >= since).map((b) => b.cid));
  const chosen = customers.filter((c: any) => a.customers === 'all' || (a.customers === 'pick' ? a.ids.includes(c.id)
    : (!a.towns.length || a.towns.includes(c.town)) && (!a.products.length || any.has(c.id)) && (!a.activity || recent.has(c.id) === (a.activity === 'recent'))));
  const seen = new Set<string>(), list: Person[] = []; let stopped = 0;
  for (const x of [...chosen.map((c: any) => ({ person: 'c:' + c.id, name: c.contact || c.name, phone: cleanPhone(c.whatsapp || c.phone, cc), email: cleanEmail(c.email) })), ...contacts.map((c: any) => ({ person: 'l:' + c.id, name: c.name, phone: c.phone, email: c.email }))]) {
    if (stop.has(x.phone) || stop.has(x.email)) { stopped++; continue; }
    for (const k of ['phone', 'email'] as const) { if (x[k] && seen.has(x[k])) x[k] = ''; else if (x[k]) seen.add(x[k]); }
    if (x.phone || x.email) list.push(x);
  }
  return { list, stopped };
}

export async function content(env: AppEnv, c: any): Promise<Content> {
  const [prods, company] = await Promise.all([c.prices === 'none' ? [] : products(env), one<{ value: string }>(env, `SELECT value FROM settings WHERE key = 'company'`)]);
  return { message: c.message, subject: c.subject, media_id: c.media_id, prices: c.prices, tables: priceTables(prods, c.prices, JSON.parse(c.products)), date: today(), company: printedCompany(companyOf(JSON.parse(company!.value))), origin: c.origin, expires: Date.now() + (c.prices === 'cost' ? 14 : 90) * 864e5 };
}

async function begin(env: AppEnv, c: any, now: number) {
  const next = nextTime(c.send_at, c.repeat, c.anchor_day, now), body = await content(env, c), { list } = await people(env, JSON.parse(c.audience));
  const problem = c.prices !== 'none' && !body.tables.length ? 'No prices are entered for these products, so nothing was sent' : !list.some((p) => (c.whatsapp && p.phone) || (c.email && p.email)) ? 'There was nobody to send to' : '';
  const run = crypto.randomUUID(), rows: string[][] = [];
  if (!problem) for (const p of list) {
    if (c.whatsapp && p.phone) rows.push([crypto.randomUUID().replace(/-/g, ''), 'whatsapp', p.person, p.name, p.phone, c.by_hand ? 'hand' : 'queued']);
    if (c.email && p.email) rows.push([crypto.randomUUID().replace(/-/g, ''), 'email', p.person, p.name, p.email, 'queued']);
  }
  const chunks: string[][][] = []; for (let i = 0; i < rows.length; i += 2000) chunks.push(rows.slice(i, i + 2000));
  try {
    await save(env, [
      // Only one of two overlapping runs can change this row; the other is undone completely.
      stmt(env, `UPDATE campaigns SET status = ?, send_at = coalesce(?, send_at), problem = ? WHERE id = ? AND status = 'scheduled' AND send_at = ?`, next ? 'scheduled' : 'done', next, problem, c.id, c.send_at),
      mustHaveChanged(env),
      ...(problem ? [] : [stmt(env, `INSERT INTO campaign_runs (id, campaign_id, at, status, content, wa_template) VALUES (?,?,?,'sending',?,?)`, run, c.id, now, JSON.stringify(body), c.whatsapp && !c.by_hand ? c.wa_template : null)]),
      ...chunks.map((x) => stmt(env, `INSERT INTO campaign_sends (id, run_id, channel, person, name, address, status) SELECT json_extract(value,'$[0]'), ?1, json_extract(value,'$[1]'), json_extract(value,'$[2]'), json_extract(value,'$[3]'), json_extract(value,'$[4]'), json_extract(value,'$[5]') FROM json_each(?2)`, run, JSON.stringify(x))),
    ]);
  } catch (e) { if (e instanceof HttpError && e.status === 409) return; throw e; }
  // Messages to send by hand are of no use until somebody knows about them.
  if (c.by_hand && c.whatsapp && !problem) await remind(env, true, 'campaign');
}

/** Takes the next few waiting messages. Those who asked to stop since the campaign began are left out here. */
async function take(env: AppEnv, channel: 'email' | 'whatsapp', n: number, now: number) {
  await stmt(env, `UPDATE campaign_sends SET status = 'skipped', error = 'Asked to stop' WHERE status = 'queued' AND channel = ? AND address IN (SELECT address FROM opt_outs)`, channel).run();
  return all(env, `UPDATE campaign_sends SET status = 'sending', at = ?1 WHERE id IN (
    SELECT s.id FROM campaign_sends s JOIN campaign_runs r ON r.id = s.run_id LEFT JOIN wa_templates t ON t.name = r.wa_template
    WHERE s.status = 'queued' AND s.channel = ?2 AND r.status = 'sending' AND r.retry_at <= ?1 AND (?2 = 'email' OR t.state = 'approved') ORDER BY r.at, s.id LIMIT ?3)
    RETURNING id, run_id, name, address, person`, now, channel, n);
}
const left = async (env: AppEnv, channel: string, daily: number, now: number) => daily - (await one<{ n: number }>(env, `SELECT count(*) n FROM campaign_sends WHERE channel = ? AND at > ? AND status <> 'queued'`, channel, now - 864e5))!.n;
const mark = (env: AppEnv, id: string, status: string, error = '', provider: string | null = null) => stmt(env, `UPDATE campaign_sends SET status = ?, error = ?, provider_id = coalesce(?, provider_id) WHERE id = ? AND status = 'sending'`, status, error.slice(0, 300), provider, id).run();
/** Puts messages that certainly did not go out back in the queue and says why, then tries again later. */
const hold = (env: AppEnv, rows: any[], problem: string, wait: number) => env.DB.batch([
  stmt(env, `UPDATE campaign_sends SET status = 'queued', at = NULL WHERE status = 'sending' AND id IN (SELECT value FROM json_each(?))`, JSON.stringify(rows.map((r) => r.id))),
  stmt(env, `UPDATE campaign_runs SET problem = ?, retry_at = ? WHERE id IN (SELECT value FROM json_each(?))`, problem, Date.now() + wait, JSON.stringify([...new Set(rows.map((r) => r.run_id))])),
]);
async function contents(env: AppEnv, rows: any[]) {
  const runs = await all(env, `SELECT r.id, r.content, t.name, t.lang, t.spec FROM campaign_runs r LEFT JOIN wa_templates t ON t.name = r.wa_template WHERE r.id IN (SELECT value FROM json_each(?))`, JSON.stringify([...new Set(rows.map((r) => r.run_id))]));
  return new Map(runs.map((r) => [r.id, { ...r, content: JSON.parse(r.content) as Content }]));
}

const mailTrouble = (e: MailError) => (e.code === 535 || e.code === 534 ? 'The mail service did not accept the password. Connect the email again.' : `Email is waiting: ${e.message}`);
async function emails(env: AppEnv, now: number) {
  if (!(await one(env, `SELECT 1 FROM campaign_sends s JOIN campaign_runs r ON r.id = s.run_id WHERE s.status = 'queued' AND s.channel = 'email' AND r.status = 'sending' AND r.retry_at <= ? LIMIT 1`, now))) return;
  const box = await unlock<MailBox>(env, '_mail'), n = box ? Math.min(12, await left(env, 'email', box.daily, now)) : 1;
  if (n <= 0) return;
  const rows = await take(env, 'email', n, now);
  if (!rows.length) return;
  if (!box) return void (await hold(env, rows, 'Connect your email to send these', 15 * 60e3));
  const by = await contents(env, rows);
  let s: Smtp | null = null;
  try {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], c = by.get(r.run_id)!.content;
      try {
        s ??= await Smtp.open(env, box);
        await s.send(box.user, r.address, compose(message(c, r.name, r.address, r.id), box));
        await mark(env, r.id, 'sent');
      } catch (e) {
        if (!(e instanceof MailError)) throw e;
        if (e.unsure) { await mark(env, r.id, 'failed', 'The connection broke while sending, so this may or may not have arrived'); await s?.close(); s = null; continue; }
        // A lasting refusal of one address concerns that address only. Everything else stops the round.
        if (s && [550, 551, 553, 554, 501].includes(e.code) && !/5\.4\.5|limit|quota/i.test(e.message)) { await mark(env, r.id, 'failed', e.message); await s.reset(); continue; }
        await hold(env, rows.slice(i), mailTrouble(e), e.code === 0 ? 5 * 60e3 : 60 * 60e3);
        return;
      }
    }
    await clear(env, rows);
  } finally { await s?.close(); }
}
const clear = (env: AppEnv, rows: any[]) => stmt(env, `UPDATE campaign_runs SET problem = '' WHERE problem <> '' AND id IN (SELECT value FROM json_each(?))`, JSON.stringify(rows.map((r) => r.run_id))).run();
export function message(c: Content, name: string, to: string, id: string | null): Mail {
  const link = id ? `${c.origin}/c/${id}` : c.origin;
  return { to, toName: name, subject: personal(c.subject, name).slice(0, 200), stop: id ? `${link}/stop` : undefined, ...mailBody(c, name, link) };
}

export const PAUSE = new Set([190, 10, 200, 368, 130497, 131005, 131031, 131042, 131045, 131057, 131063, 132001, 132015, 132016]), SLOW = new Set([4, 80007, 130429, 131048, 131056, 131064]);
async function whatsapps(env: AppEnv, now: number) {
  if (!(await one(env, `SELECT 1 FROM campaign_sends s JOIN campaign_runs r ON r.id = s.run_id JOIN wa_templates t ON t.name = r.wa_template WHERE s.status = 'queued' AND s.channel = 'whatsapp' AND r.status = 'sending' AND r.retry_at <= ? AND t.state = 'approved' LIMIT 1`, now))) return;
  const box = await unlock<WaBox>(env, '_wa'), n = box ? Math.min(20, await left(env, 'whatsapp', box.daily - (await ownerCount(env)), now)) : 1;
  if (n <= 0) return;
  const rows = await take(env, 'whatsapp', n, now);
  if (!rows.length) return;
  if (!box) return void (await hold(env, rows, 'Connect WhatsApp Business to send these', 15 * 60e3));
  if (!box.paid) return void (await hold(env, rows, 'Meta charges for these, so they were not sent. Send them by hand for free, or allow it under Connections.', 15 * 60e3));
  const by = await contents(env, rows);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], x = by.get(r.run_id)!;
    try {
      await mark(env, r.id, 'sent', '', await sendTemplate(env, box, x, r.address, r.name, r.id, x.content.media_id ? `${x.content.origin}/m/${x.content.media_id}` : null));
    } catch (e) {
      if (!(e instanceof WaError)) { await mark(env, r.id, 'failed', 'The connection broke while sending, so this may or may not have arrived'); continue; }
      if (PAUSE.has(e.code) || SLOW.has(e.code) || e.status === 401) { await hold(env, rows.slice(i), `WhatsApp is waiting: ${e.message}`, SLOW.has(e.code) ? 10 * 60e3 : 60 * 60e3); return; }
      if (e.code === 131050) await stmt(env, `INSERT INTO opt_outs (address, how) VALUES (?,'person') ON CONFLICT DO NOTHING`, r.address).run();
      await mark(env, r.id, 'failed', e.message);
    }
  }
  await clear(env, rows);
}

export async function tick(env: AppEnv, now = Date.now()) {
  const step = async (what: string, f: () => Promise<unknown>) => { try { await f(); } catch (e) { console.error('Campaign step failed', what, e); } };
  await step('stale', () => stmt(env, `UPDATE campaign_sends SET status = 'failed', error = 'Sending was interrupted, so this may or may not have arrived' WHERE status = 'sending' AND at < ?`, now - 10 * 60e3).run());
  await step('begin', async () => { for (const c of await all(env, `SELECT * FROM campaigns WHERE status = 'scheduled' AND send_at <= ? ORDER BY send_at LIMIT 2`, now)) { await begin(env, c, now); await newMark(env); } }); // the home pages must show it straight away
  await step('templates', async () => {
    const list = await pendingTemplates(env, now - 3 * 60e3);
    if (list.length) { const box = await unlock<WaBox>(env, '_wa'); if (box) for (const t of list) await advanceTemplate(env, box, t.name); }
  });
  await Promise.all([step('email', () => emails(env, now)), step('whatsapp', () => whatsapps(env, now))]);
  await step('finish', async () => { if ((await stmt(env, `UPDATE campaign_runs SET status = 'done' WHERE status = 'sending' AND NOT EXISTS (SELECT 1 FROM campaign_sends s WHERE s.run_id = campaign_runs.id AND s.status IN ('queued','sending','hand'))`).run()).meta.changes) await newMark(env); });
}
