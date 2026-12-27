// Campaigns, contact lists and the connections they are sent through. src/index.ts says who may use each address:
// people with campaigns.send, and only the owner for the connections. Campaigns with cost prices also need costs.view.
import { type Ctx, HttpError, all, arr, audit, flag, id, int, mustHaveChanged, need, one, oneOf, optId, random, save, stmt, str } from './lib';
import { type MailBox, type WaBox, lock, shown, unlock } from './vault';
import { MailError, Smtp, compose } from './smtp';
import { WaError, advanceTemplate, graph, templateFor } from './whatsapp';
import { content, message, people } from './sending';
import { reconnected } from './owners';
import { type Audience, type Contact, cleanEmail, cleanPhone, templateProblem, toLocal } from '../shared/campaign';

const ids = (v: unknown, name: string, max = 5000) => arr(v ?? [], name, max).map((x) => id(x, name));
function audience(v: any): Audience {
  if (!v || typeof v !== 'object') throw new HttpError(400, 'Choose who to send to');
  return { customers: oneOf(v.customers, ['none', 'all', 'filter', 'pick'] as const, 'Customers'), ids: ids(v.ids, 'Customers'), towns: arr(v.towns ?? [], 'Towns').map((t) => str(t, 'Town', 80)), products: ids(v.products, 'Products'),
    activity: oneOf(v.activity ?? '', ['', 'recent', 'quiet'] as const, 'Buying'), days: int(v.days ?? 60, 'Days', 1, 3650), lists: ids(v.lists, 'Lists', 200) };
}
/** A campaign with cost prices leads to pages that show them, so it is closed to people who may not see costs. */
async function open(c: Ctx, cid: string) {
  const x = await one<{ prices: string; version: number }>(c.env, 'SELECT prices, version FROM campaigns WHERE id = ?', cid);
  if (x?.prices === 'cost') need(c, 'costs.view');
  return x;
}
const country = async (c: Ctx) => JSON.parse((await one<{ value: string }>(c.env, `SELECT value FROM settings WHERE key = 'prefs'`))?.value ?? '{}').countryCode || '94';

export async function overview(c: Ctx) {
  const [campaigns, counts, lists, stops, mail, wa] = await Promise.all([
    all(c.env, `SELECT c.id, c.name, c.status, c.whatsapp, c.email, c.by_hand, c.prices, c.send_at, c.repeat, c.problem, t.state wa_state, t.reason wa_reason,
      (SELECT max(at) FROM campaign_runs r WHERE r.campaign_id = c.id) last_at, (SELECT problem FROM campaign_runs r WHERE r.campaign_id = c.id AND r.status = 'sending' AND r.problem <> '' LIMIT 1) run_problem
      FROM campaigns c LEFT JOIN wa_templates t ON t.name = c.wa_template ORDER BY CASE c.status WHEN 'scheduled' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, coalesce(c.send_at, 0) DESC, c.created_at DESC LIMIT 300`),
    all(c.env, `SELECT r.campaign_id id, s.status, count(*) n FROM campaign_sends s JOIN campaign_runs r ON r.id = s.run_id GROUP BY r.campaign_id, s.status`),
    all(c.env, 'SELECT l.id, l.name, count(x.id) n FROM contact_lists l LEFT JOIN contacts x ON x.list_id = l.id GROUP BY l.id ORDER BY l.name COLLATE NOCASE'),
    all(c.env, 'SELECT address, how, at FROM opt_outs ORDER BY at DESC LIMIT 1000'), shown(c.env, '_mail'), shown(c.env, '_wa'),
  ]);
  const by = new Map<string, Record<string, number>>();
  for (const x of counts) by.set(x.id, { ...by.get(x.id), [x.status]: x.n });
  return { campaigns: campaigns.map((x) => ({ ...x, counts: by.get(x.id) ?? {} })), lists, stops, ...(c.user.role === 'owner' ? { mail, wa, hook: `${c.url.origin}/hook/whatsapp` } : { mail: mail && { user: mail.user }, wa: wa && { shown: wa.shown, paid: !!wa.paid } }) };
}

export async function detail(c: Ctx) {
  const cid = id(c.params[0]), x = await one(c.env, `SELECT c.*, t.state wa_state, t.reason wa_reason FROM campaigns c LEFT JOIN wa_templates t ON t.name = c.wa_template WHERE c.id = ?`, cid);
  if (!x) throw new HttpError(404, 'Campaign not found');
  if (x.prices === 'cost') need(c, 'costs.view');
  const runs = await all(c.env, 'SELECT id, at, status, problem FROM campaign_runs WHERE campaign_id = ? ORDER BY at DESC LIMIT 60', cid), want = c.url.searchParams.get('run') || runs[0]?.id;
  return { ...x, audience: JSON.parse(x.audience), products: JSON.parse(x.products), runs, run: want ?? null,
    sends: want ? await all(c.env, `SELECT s.id, s.channel, s.name, s.address, s.status, s.error, s.at FROM campaign_sends s JOIN campaign_runs r ON r.id = s.run_id WHERE s.run_id = ? AND r.campaign_id = ? ORDER BY s.name COLLATE NOCASE LIMIT 5000`, id(want), cid) : [] };
}

export async function who(c: Ctx) {
  const { list, stopped } = await people(c.env, audience(c.body.audience));
  return { total: list.length, phones: list.filter((p) => p.phone).length, emails: list.filter((p) => p.email).length, stopped, list: list.slice(0, 1000).map(({ name, phone, email }) => ({ name, phone, email })) };
}

export async function saveCampaign(c: Ctx) {
  const b = c.body, cid = id(c.params[0]), action = oneOf(b.action, ['draft', 'schedule', 'now'] as const, 'Action'), go = action !== 'draft', now = Date.now();
  const name = str(b.name, 'Name', 100, true), a = audience(b.audience), wa = flag(b.whatsapp), em = flag(b.email), prices = oneOf(b.prices, ['none', 'selling', 'cost'] as const, 'Price list');
  const text = str(b.message, 'Message', 4000), subject = str(b.subject, 'Subject', 150), media = optId(b.media_id, 'Picture'), only = ids(b.products, 'Products', 500), repeat = oneOf(b.repeat, ['none', 'weekly', 'monthly'] as const, 'Repeat');
  if (prices === 'cost') need(c, 'costs.view'); else if (prices === 'selling') need(c, 'prices.view');
  const send_at = action === 'now' ? now : b.send_at == null ? null : int(b.send_at, 'Time', 1, 4e12), anchor = Number(toLocal(send_at ?? now).slice(8, 10));
  if (prices === 'cost' && repeat !== 'none') throw new HttpError(400, 'Cost prices can only be sent once, not again and again');
  const [mail, box] = await Promise.all([shown(c.env, '_mail'), wa ? shown(c.env, '_wa') : null]);
  const hand = wa && (!box?.paid || b.by_hand) ? 1 : 0;
  let template: Awaited<ReturnType<typeof templateFor>> | null = null;
  if (go) {
    if (!wa && !em) throw new HttpError(400, 'Choose WhatsApp, email or both');
    if (em && !mail) throw new HttpError(400, 'Connect your email first, under Connections. You can save this as a draft until then.');
    if (em && !subject) throw new HttpError(400, 'Type a subject for the email');
    if (!text && !media && prices === 'none') throw new HttpError(400, 'Add a message, a picture or a price list');
    if (action === 'schedule' && (send_at === null || send_at < now - 60e3)) throw new HttpError(400, 'Choose a time that has not passed');
    if (prices === 'cost' && b.cost_ok !== true) throw new HttpError(400, 'Tick the box to confirm that these people may see your cost prices');
    if (wa && !hand) { const p = templateProblem(text); if (p) throw new HttpError(400, p); template = await templateFor(c.env, text, media, c.url.origin); }
    const { list } = await people(c.env, a);
    if (!list.some((p) => (wa && p.phone) || (em && p.email))) throw new HttpError(400, 'Nobody here can be reached. Add phone numbers or emails, or choose other people.');
    if (list.length > 5000) throw new HttpError(400, 'That is more than 5,000 people. Split them into smaller campaigns.');
    if (prices !== 'none' && !(await content(c.env, { message: '', subject: '', media_id: null, prices, products: JSON.stringify(only), origin: '' })).tables.length) throw new HttpError(400, `No ${prices} prices are entered for these products yet. Add them under Products, prices.`);
  }
  const values = [name, go ? 'scheduled' : 'draft', JSON.stringify(a), wa, em, hand, subject, text, media, prices, JSON.stringify(only), send_at, repeat, anchor, template?.name ?? null, c.url.origin];
  const cols = ['name', 'status', 'audience', 'whatsapp', 'email', 'by_hand', 'subject', 'message', 'media_id', 'prices', 'products', 'send_at', 'repeat', 'anchor_day', 'wa_template', 'origin'];
  const old = await open(c, cid);
  await save(c.env, [
    ...(template ? [template.save] : []),
    old ? stmt(c.env, `UPDATE campaigns SET ${cols.map((k) => k + ' = ?').join(', ')}, problem = '', version = version + 1 WHERE id = ? AND version = ? AND status <> 'done'`, ...values, cid, int(b.version, 'Version', 1))
      : stmt(c.env, `INSERT INTO campaigns (${cols.join(', ')}, id, created_by) VALUES (${cols.map(() => '?').join(',')},?,?)`, ...values, cid, c.user.id),
    ...(old ? [mustHaveChanged(c.env)] : []),
    audit(c, go ? 'Set a campaign to send' : 'Saved a campaign draft', `${name}${prices === 'cost' ? ', with COST prices' : prices === 'selling' ? ', with selling prices' : ''}`, cid),
  ]);
  if (template) { const w = await unlock<WaBox>(c.env, '_wa'); if (w) await advanceTemplate(c.env, w, template.name); }
  return { ok: true, by_hand: hand };
}

export async function stopCampaign(c: Ctx) {
  const cid = id(c.params[0]);
  await save(c.env, [
    stmt(c.env, `UPDATE campaigns SET status = 'stopped', version = version + 1 WHERE id = ?`, cid),
    stmt(c.env, `UPDATE campaign_sends SET status = 'skipped', error = 'You stopped the campaign' WHERE status IN ('queued','hand') AND run_id IN (SELECT id FROM campaign_runs WHERE campaign_id = ?)`, cid),
    stmt(c.env, `UPDATE campaign_runs SET status = 'stopped' WHERE campaign_id = ? AND status = 'sending'`, cid),
    audit(c, 'Stopped a campaign', '', cid),
  ]);
  return { ok: true };
}
/** Turns the WhatsApp messages still waiting into ones the owner sends from their own phone. */
export async function byHand(c: Ctx) {
  const cid = id(c.params[0]);
  await open(c, cid);
  await save(c.env, [
    stmt(c.env, `UPDATE campaigns SET by_hand = 1, wa_template = NULL, version = version + 1 WHERE id = ?`, cid),
    stmt(c.env, `UPDATE campaign_sends SET status = 'hand' WHERE status = 'queued' AND channel = 'whatsapp' AND run_id IN (SELECT id FROM campaign_runs WHERE campaign_id = ? AND status = 'sending')`, cid),
    audit(c, 'Changed a campaign to sending by hand', '', cid),
  ]);
  return { ok: true };
}
export async function handSent(c: Ctx) {
  const s = oneOf(c.body.status, ['sent', 'skipped', 'hand'] as const, 'Status');
  await stmt(c.env, `UPDATE campaign_sends SET status = ?, at = ? WHERE id = ? AND channel = 'whatsapp' AND provider_id IS NULL AND status IN ('hand','sent','skipped')`, s, Date.now(), id(c.params[0])).run();
  await stmt(c.env, `UPDATE campaign_runs SET status = CASE WHEN EXISTS (SELECT 1 FROM campaign_sends s WHERE s.run_id = campaign_runs.id AND s.status IN ('queued','sending','hand')) THEN 'sending' ELSE 'done' END WHERE status <> 'stopped' AND id = (SELECT run_id FROM campaign_sends WHERE id = ?)`, id(c.params[0])).run();
  return { ok: true };
}

export async function addMedia(c: Ctx) {
  const data = str(c.body.data, 'Picture', 1_300_000, true);
  // Only a real JPEG is kept. The browser turns every picture into one first.
  if (!/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new HttpError(400, 'That picture could not be read');
  const mid = crypto.randomUUID();
  await stmt(c.env, `INSERT INTO media (id, mime, data) VALUES (?,'image/jpeg',?)`, mid, data).run();
  return { id: mid };
}

export async function getList(c: Ctx) { return all(c.env, 'SELECT id, name, phone, email FROM contacts WHERE list_id = ? ORDER BY name COLLATE NOCASE LIMIT 5000', id(c.params[0])); }
export async function saveList(c: Ctx) {
  const lid = id(c.params[0]), name = str(c.body.name, 'List name', 80, true), cc = await country(c);
  const add: Contact[] = arr(c.body.contacts ?? [], 'Contacts', 5000).map((x) => ({ name: str(x.name, 'Name', 120), phone: cleanPhone(str(x.phone, 'Phone', 60), cc), email: cleanEmail(str(x.email, 'Email', 120)) })).filter((x) => x.phone || x.email);
  if (add.length && c.body.agreed !== true) throw new HttpError(400, 'Tick the box to confirm that these people agreed to get messages from you');
  await save(c.env, [
    stmt(c.env, 'INSERT INTO contact_lists (id, name) VALUES (?,?) ON CONFLICT (id) DO UPDATE SET name = excluded.name', lid, name),
    stmt(c.env, `INSERT INTO contacts (list_id, name, phone, email) SELECT ?1, json_extract(value,'$.name'), json_extract(value,'$.phone'), json_extract(value,'$.email') FROM json_each(?2) WHERE true ON CONFLICT (list_id, phone, email) DO UPDATE SET name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE name END`, lid, JSON.stringify(add)),
    audit(c, 'Saved a contact list', `${name}${add.length ? `, ${add.length} people who agreed to messages` : ''}`, lid),
  ]);
  return { added: add.length };
}
export async function deleteList(c: Ctx) {
  const lid = id(c.params[0]);
  await save(c.env, [audit(c, 'Deleted a contact list', (await one(c.env, 'SELECT name FROM contact_lists WHERE id = ?', lid))?.name ?? '', lid), stmt(c.env, 'DELETE FROM contacts WHERE list_id = ?', lid), stmt(c.env, 'DELETE FROM contact_lists WHERE id = ?', lid)]);
  return { ok: true };
}
export async function deleteContact(c: Ctx) { await stmt(c.env, 'DELETE FROM contacts WHERE id = ?', id(c.params[0])).run(); return { ok: true }; }
export async function optOut(c: Ctx) {
  const raw = str(c.body.address, 'Number or email', 120, true), x = raw.includes('@') ? cleanEmail(raw) : cleanPhone(raw, await country(c));
  if (!x) throw new HttpError(400, 'Type a phone number or an email');
  // A person's own request can only be undone by that person.
  await save(c.env, c.body.on === false ? [stmt(c.env, `DELETE FROM opt_outs WHERE address = ? AND how = 'owner'`, x), audit(c, 'Allowed messages again', x)] : [stmt(c.env, `INSERT INTO opt_outs (address, how) VALUES (?,'owner') ON CONFLICT DO NOTHING`, x), audit(c, 'Stopped messages to', x)]);
  return { ok: true };
}

const again = (c: Ctx, channel: string) => stmt(c.env, `UPDATE campaign_runs SET retry_at = 0, problem = '' WHERE status = 'sending' AND id IN (SELECT run_id FROM campaign_sends WHERE channel = ? AND status = 'queued')`, channel);
export async function connectMail(c: Ctx) {
  const b = c.body, user = cleanEmail(str(b.user, 'Email', 120, true)), host = str(b.host || 'smtp.gmail.com', 'Mail server', 200).toLowerCase();
  if (!user) throw new HttpError(400, 'Type a full email address');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || /^[\d.]+$/.test(host)) throw new HttpError(400, 'The mail server name is not valid');
  const pass = str(b.pass, 'App password', 300, true), box: MailBox = { host, port: 465, user, pass: host === 'smtp.gmail.com' ? pass.replace(/\s/g, '') : pass, name: str(b.name, 'Sender name', 80, true), daily: int(b.daily, 'Most emails in a day', 1, 100000) };
  try { await (await Smtp.open(c.env, box)).close(); } catch (e) { throw new HttpError(400, e instanceof MailError && [534, 535].includes(e.code) ? 'The email or app password was not accepted. Use the 16-letter app password from Google, not your normal password.' : 'The mail service could not be reached. Check the details and try again.'); }
  const { pass: p, ...open } = box;
  await save(c.env, [await lock(c.env, '_mail', open, { pass: p }), again(c, 'email'), audit(c, 'Connected email', user)]);
  return { ok: true };
}
export async function connectWhatsapp(c: Ctx) {
  const b = c.body, num = (v: unknown, n: string) => { const s = str(v, n, 40, true); if (!/^\d{5,30}$/.test(s)) throw new HttpError(400, `${n} should be only digits`); return s; };
  const open = { phoneId: num(b.phoneId, 'Phone number ID'), wabaId: num(b.wabaId, 'Business account ID'), appId: num(b.appId, 'App ID'), daily: int(b.daily, 'Most people in a day', 1, 100000), shown: '', verify: random(16), test: false, paid: false };
  const token = str(b.token, 'Access token', 1000, true), secret = str(b.secret, 'App secret', 200, true);
  try {
    const p = await graph(c.env, token, `${open.phoneId}?fields=display_phone_number,verified_name`);
    open.shown = `${p.verified_name ?? ''} ${p.display_phone_number ?? ''}`.trim();
    await graph(c.env, token, `${open.wabaId}/message_templates?limit=1&fields=name`);
    // Unless Meta says so itself, the number counts as one that can be charged.
    open.test = (await graph(c.env, token, `${open.phoneId}?fields=account_mode`).catch(() => null))?.account_mode === 'SANDBOX';
  } catch (e) { throw new HttpError(400, `WhatsApp did not accept these details: ${e instanceof WaError ? e.message : 'it could not be reached'}`); }
  await save(c.env, [await lock(c.env, '_wa', open, { token, secret }), again(c, 'whatsapp'), ...reconnected(c.env), audit(c, 'Connected WhatsApp Business', open.shown)]);
  return { ok: true };
}
/** Campaigns to customers by automatic WhatsApp cost money, so they stay off until the owner says yes. */
export async function allowPaid(c: Ctx) {
  const on = c.body.on === true;
  await save(c.env, [stmt(c.env, `UPDATE settings SET value = json_set(value, '$.open.paid', json(?)) WHERE key = '_wa'`, on ? 'true' : 'false'), audit(c, on ? 'Allowed WhatsApp campaigns that Meta charges for' : 'Stopped WhatsApp campaigns that Meta charges for', '')]);
  return { ok: true };
}
export async function disconnect(c: Ctx) {
  const k = oneOf(c.params[0], ['mail', 'whatsapp'] as const, 'Connection');
  await save(c.env, [stmt(c.env, 'DELETE FROM settings WHERE key = ?', k === 'mail' ? '_mail' : '_wa'), audit(c, 'Disconnected', k)]);
  return { ok: true };
}
/** One email to an address the owner types, marked as a test. */
export async function testMail(c: Ctx) {
  const to = cleanEmail(str(c.body.to, 'Email', 120, true)), x = await one(c.env, 'SELECT * FROM campaigns WHERE id = ?', id(c.params[0])), box = await unlock<MailBox>(c.env, '_mail');
  if (!to) throw new HttpError(400, 'Type a full email address');
  if (!x) throw new HttpError(404, 'Campaign not found');
  if (x.prices === 'cost') need(c, 'costs.view');
  if (!box) throw new HttpError(400, 'Connect your email first, under Connections');
  let s: Smtp | null = null;
  try { s = await Smtp.open(c.env, box); await s.send(box.user, to, compose(message({ ...(await content(c.env, x)), subject: `TEST: ${x.subject || x.name}` }, '', to, null), box)); }
  catch (e) { throw new HttpError(400, e instanceof MailError ? `The test was not sent: ${e.message}` : 'The test was not sent'); } finally { await s?.close(); }
  return { ok: true };
}
