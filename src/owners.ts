// Sends the business reminders to the owners' own WhatsApp numbers through Meta's official service. Runs once a minute.
// Only the owner can set the numbers, and nothing here can send to any other. Every message is written down and marked
// "sending" before it goes. One that may already have gone is reported, never sent again.
import { type AppEnv, type Ctx, HttpError, all, arr, audit, one, oneOf, save, sha256, stmt, str } from './lib';
import { addDays, niceDate, today } from '../shared/calc';
import { cleanPhone, toLocal } from '../shared/campaign';
import { GROUPS, WORDING, clean, due, fill, forOwners, groupOf, inHours, keyOf, listParams, noOwners, oneParams, rs, straightAway, type How, type Kind, type OwnerAlerts } from '../shared/owners';
import type { Alert } from '../shared/types';
import { allAlerts } from './money';
import { PAUSE, SLOW } from './sending';
import { type WaBox, shown, unlock } from './vault';
import { type Spec, WaError, advanceTemplate, graph } from './whatsapp';

const HOUR = 36e5, KINDS = Object.keys(WORDING) as Kind[];
type Saved = OwnerAlerts & { origin: string; names: Record<Kind, string> };
/** What the sender remembers between rounds. Its key starts with _ so it stays out of backups. */
interface State { looked: number; mark: number; checked: number; ends: number; problem: string }
const setting = async (env: AppEnv, key: string) => { const r = await one<{ value: string }>(env, 'SELECT value FROM settings WHERE key = ?', key); return r ? JSON.parse(r.value) : null; };
const put = (env: AppEnv, key: string, v: unknown) => stmt(env, 'INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(v));
const settings = (env: AppEnv): Promise<Saved | null> => setting(env, 'owner_alerts');
const state = async (env: AppEnv): Promise<State> => ({ looked: 0, mark: -1, checked: 0, ends: 0, problem: '', ...(await setting(env, '_owners')) });
/** Room kept free of campaigns in the day's limit, so a big campaign never holds up the owners' reminders. */
export const ownerCount = async (env: AppEnv) => { const s = await settings(env); return s?.on ? s.people.length : 0; };
/** After connecting again, perhaps to another account, the wording is checked again and waiting messages go at once. */
export const reconnected = (env: AppEnv) => [
  stmt(env, `UPDATE wa_templates SET state = 'new', reason = '', checked_at = 0 WHERE name LIKE 'texpro\\_owner\\_%' ESCAPE '\\'`),
  stmt(env, `UPDATE alert_sends SET retry_at = 0 WHERE status = 'queued'`), stmt(env, `DELETE FROM settings WHERE key = '_owners'`),
];

/** Something the owner must know because the reminders themselves cannot say it. */
export async function ownerTrouble(env: AppEnv): Promise<string | null> {
  const s = await settings(env);
  if (!s?.on) return null;
  if (!(await shown(env, '_wa'))) return 'WhatsApp Business is not connected, so no reminder reaches the owners';
  const [st, refused, failed] = await Promise.all([state(env), one<{ reason: string }>(env, `SELECT reason FROM wa_templates WHERE state = 'rejected' AND name IN (SELECT value FROM json_each(?))`, JSON.stringify(Object.values(s.names))),
    one<{ name: string; error: string }>(env, `SELECT name, error FROM alert_sends a WHERE status = 'failed' AND created > ? AND NOT EXISTS (SELECT 1 FROM alert_sends b WHERE b.phone = a.phone AND b.created > a.created AND b.status IN ('sent','delivered','read')) ORDER BY created DESC LIMIT 1`, Date.now() - 2 * 864e5)]);
  if (st.problem) return st.problem;
  if (refused) return refused.reason || 'Meta did not approve the wording';
  if (st.ends && st.ends < Date.now() + 10 * 864e5) return `The WhatsApp access token ends on ${niceDate(toLocal(st.ends).slice(0, 10))}. Make a new one in Meta and connect again before then.`;
  if (failed) return `A reminder did not reach ${failed.name}: ${failed.error}`;
  return null;
}

/** Everything waiting now, with what only the owners are told about. */
async function current(env: AppEnv, s: Saved): Promise<Alert[]> {
  const [list, back] = await Promise.all([allAlerts(env), all(env, `SELECT p.id, p.cheque_no, p.bank, p.amount_cents, p.status_date, c.name, c.id cid FROM payments p JOIN customers c ON c.id = p.customer_id WHERE p.method = 'cheque' AND p.cheque_status = 'bounced' AND p.void = 0 AND p.status_date >= ? ORDER BY p.status_date DESC`, addDays(today(), -1))]);
  const returned: Alert[] = back.map((p) => ({ kind: 'cheque', need: [], key: `bounced|${p.id}`, level: 'now', link: `/customers/${p.cid}`, amount: p.amount_cents, text: `The bank returned the cheque from ${p.name}`, detail: `Cheque ${p.cheque_no}${p.bank ? ', ' + p.bank : ''}, returned ${niceDate(p.status_date)}` }));
  return forOwners([...returned, ...list]).filter((a) => s.how[groupOf(a)] !== 'off');
}
async function dayWork(env: AppEnv): Promise<Record<string, string> | null> {
  const d = today(), from = new Date(Date.parse(d) - 5.5 * HOUR).toISOString(), n = (x: any) => Number(x?.n ?? 0), money = (x: any) => rs(Number(x?.cents ?? 0));
  const [bills, got, orders, dels, spent, paid] = await Promise.all([
    one(env, 'SELECT count(*) n, sum(total_cents) cents FROM invoices WHERE void = 0 AND date = ?', d),
    one(env, `SELECT count(*) n, sum(amount_cents) cents, sum(CASE WHEN method = 'cheque' THEN amount_cents ELSE 0 END) cheques FROM payments WHERE void = 0 AND direction = 'in' AND method <> 'return' AND coalesce(cheque_status,'') <> 'bounced' AND date = ?`, d),
    one(env, `SELECT count(*) n FROM orders WHERE kind = 'customer' AND status <> 'cancelled' AND created_at >= ?`, from),
    one(env, `SELECT count(*) n FROM deliveries WHERE kind = 'deliver' AND status = 'done' AND done_at >= ?`, from),
    one(env, 'SELECT count(*) n, sum(amount_cents) cents FROM expenses WHERE void = 0 AND date = ?', d),
    one(env, `SELECT count(*) n, sum(amount_cents) cents FROM payments WHERE void = 0 AND direction = 'out' AND method <> 'return' AND coalesce(cheque_status,'') <> 'bounced' AND date = ?`, d),
  ]);
  if (![bills, got, orders, dels, spent, paid].some((x) => n(x))) return null;
  return { day: niceDate(d), bills: n(bills) ? `${n(bills)}, ${money(bills)}` : 'None', received: n(got) ? `${money(got)}${got.cheques ? `, of which cheques ${rs(got.cheques)}` : ''}` : 'None', orders: String(n(orders) || 'None'), deliveries: String(n(dels) || 'None'), paid: n(spent) + n(paid) ? `${rs(Number(spent?.cents ?? 0) + Number(paid?.cents ?? 0))}${n(paid) ? `, of which suppliers ${money(paid)}` : ''}` : 'None' };
}

const queue = (env: AppEnv, s: Saved, kind: Kind, params: Record<string, string>, link: string, now: number, hours: number, to = s.people) => to.map((p) => {
  const mine = kind === 'test' ? { name: clean(p.name, 60) } : params;
  return stmt(env, `INSERT INTO alert_sends (id, kind, name, phone, template, params, link, text, status, created, expires) VALUES (?,?,?,?,?,?,?,?,'queued',?,?)`, crypto.randomUUID().replace(/-/g, ''), kind, p.name, p.phone, s.names[kind], JSON.stringify(mine), link, fill(kind, mine), now, now + hours * HOUR);
});
const told = (env: AppEnv, keys: string[], now: number) => stmt(env, 'INSERT INTO alert_told (key, at) SELECT value, ?1 FROM json_each(?2) WHERE true ON CONFLICT (key) DO UPDATE SET gone_at = NULL', now, JSON.stringify([...new Set(keys)]));
/** Saves all of it or, when another round was first, nothing. */
const together = async (env: AppEnv, list: D1PreparedStatement[]) => { try { await save(env, list); return true; } catch (e) { if (e instanceof HttpError && e.status === 409) return false; throw e; } };
const claim = (env: AppEnv, key: string, now: number) => stmt(env, 'INSERT INTO alert_told (key, at) VALUES (?,?)', key, now);

async function plan(env: AppEnv, s: Saved, now: number) {
  const local = toLocal(now), day = local.slice(0, 10), hm = local.slice(11), slots = [...due(s.times, hm).map((t) => `slot:${day}:list:${t}`), ...(s.day ? due([s.day], hm).map((t) => `slot:${day}:day:${t}`) : [])];
  const taken = new Set(slots.length ? (await all<{ key: string }>(env, 'SELECT key FROM alert_told WHERE key IN (SELECT value FROM json_each(?))', JSON.stringify(slots))).map((x) => x.key) : []);
  const fresh = slots.filter((x) => !taken.has(x)), lists = fresh.filter((x) => x.includes(':list:'));
  if (lists.length) {
    const list = await current(env, s);
    await together(env, [...lists.map((k) => claim(env, k, now)), ...(list.length ? [...queue(env, s, 'list', listParams(niceDate(day), list), '', now, 3), told(env, list.map(keyOf), now)] : [])]);
  }
  for (const k of fresh.filter((x) => x.includes(':day:'))) { const p = await dayWork(env); await together(env, [claim(env, k, now), ...(p ? queue(env, s, 'day', p, '', now, 5) : [])]); }
  if (!inHours(s, hm)) return;
  // Looking costs many reads, so it is done when somebody has saved something, and once an hour because time passes too.
  const st = await state(env), mark = (await one<{ n: number }>(env, 'SELECT coalesce(max(id), 0) n FROM audit'))!.n;
  if (now - st.looked < 5 * 60e3 || (mark === st.mark && now - st.looked < HOUR)) return;
  const list = await current(env, s), keys = JSON.stringify(list.map(keyOf));
  await env.DB.batch([
    stmt(env, `UPDATE alert_told SET gone_at = NULL WHERE gone_at IS NOT NULL AND key IN (SELECT value FROM json_each(?))`, keys),
    stmt(env, `UPDATE alert_told SET gone_at = ? WHERE gone_at IS NULL AND key NOT LIKE 'slot:%' AND key NOT IN (SELECT value FROM json_each(?))`, now, keys),
    stmt(env, `DELETE FROM alert_told WHERE gone_at < ? OR (key LIKE 'slot:%' AND at < ?)`, now - 20 * HOUR, now - 3 * 864e5),
  ]);
  const known = new Set((await all<{ key: string }>(env, 'SELECT key FROM alert_told WHERE key IN (SELECT value FROM json_each(?))', keys)).map((x) => x.key));
  const news = list.filter((a) => straightAway(a, s.how) && !known.has(keyOf(a))), unique = [...new Set(news.map(keyOf))];
  // Several at once go as one message, not one each.
  if (news.length) await together(env, [...unique.map((k) => claim(env, k, now)), ...(news.length === 1 ? queue(env, s, 'one', oneParams(news[0]), news[0].link, now, 12) : queue(env, s, 'list', listParams(niceDate(day), news), '', now, 12))]);
  await put(env, '_owners', { ...(await state(env)), looked: now, mark }).run();
}

const say = async (env: AppEnv, problem: string) => { const st = await state(env); if (st.problem !== problem) await put(env, '_owners', { ...st, problem }).run(); };
async function send(env: AppEnv, box: WaBox, now: number) {
  await stmt(env, `UPDATE alert_sends SET status = 'skipped', error = 'It waited too long to be of use' WHERE status = 'queued' AND expires < ?`, now).run();
  const rows = await all(env, `UPDATE alert_sends SET status = 'sending', at = ?1 WHERE id IN (SELECT a.id FROM alert_sends a JOIN wa_templates t ON t.name = a.template WHERE a.status = 'queued' AND a.retry_at <= ?1 AND t.state = 'approved' ORDER BY a.created, a.id LIMIT 20) RETURNING *`, now);
  if (!rows.length) return;
  const mark = (id: string, status: string, error = '', provider: string | null = null) => stmt(env, `UPDATE alert_sends SET status = ?, error = ?, provider_id = ? WHERE id = ? AND status = 'sending'`, status, error.slice(0, 300), provider, id).run();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], body = Object.entries(JSON.parse(r.params) as Record<string, string>).map(([parameter_name, text]) => ({ type: 'text', parameter_name, text }));
    try {
      const d = await graph(env, box.token, `${box.phoneId}/messages`, { json: { messaging_product: 'whatsapp', recipient_type: 'individual', to: r.phone, type: 'template', template: { name: r.template, language: { code: 'en' }, components: [{ type: 'body', parameters: body }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: r.link.replace(/^\//, '') || 'home' }] }] } } });
      await mark(r.id, 'sent', '', String(d.messages?.[0]?.id ?? ''));
    } catch (e) {
      if (!(e instanceof WaError)) { await mark(r.id, 'failed', 'The connection broke while sending, so this may or may not have arrived'); continue; }
      if (PAUSE.has(e.code) || SLOW.has(e.code) || e.status === 401) {
        await env.DB.batch([
          stmt(env, `UPDATE alert_sends SET status = 'queued', at = NULL, retry_at = ? WHERE status = 'sending' AND id IN (SELECT value FROM json_each(?))`, now + (SLOW.has(e.code) ? 5 : 15) * 60e3, JSON.stringify(rows.slice(i).map((x) => x.id))),
          // The wording itself is the trouble: ask Meta how it stands.
          ...([132001, 132015, 132016].includes(e.code) ? [stmt(env, `UPDATE wa_templates SET state = 'new', checked_at = 0 WHERE name = ?`, r.template)] : []),
        ]);
        return say(env, `WhatsApp is not taking the reminders: ${e.message}`);
      }
      await mark(r.id, 'failed', e.message);
    }
  }
  await say(env, '');
}
/** Once a day: is the wording still allowed, at which price, and how long will the connection last? */
async function health(env: AppEnv, box: WaBox, s: Saved, now: number) {
  const st = await state(env);
  if (now - st.checked < 24 * HOUR) return;
  await put(env, '_owners', { ...st, checked: now }).run();
  const d = (await graph(env, `${box.appId}|${box.secret}`, `debug_token?input_token=${encodeURIComponent(box.token)}`)).data;
  await put(env, '_owners', { ...(await state(env)), checked: now, ends: Number(d?.expires_at ?? 0) * 1000 }).run();
  await stmt(env, `UPDATE wa_templates SET state = 'pending', checked_at = 0 WHERE state = 'approved' AND name IN (SELECT value FROM json_each(?))`, JSON.stringify(Object.values(s.names))).run();
}
const wording = async (env: AppEnv, box: WaBox, s: Saved, before: number) => {
  for (const t of await all(env, `SELECT name FROM wa_templates WHERE state IN ('new','pending') AND checked_at < ? AND name IN (SELECT value FROM json_each(?))`, before, JSON.stringify(Object.values(s.names)))) await advanceTemplate(env, box, t.name);
};
export async function ownerTick(env: AppEnv, now = Date.now()) {
  const step = async (what: string, f: () => Promise<unknown>) => { try { await f(); } catch (e) { console.error('Owner reminder step failed', what, e); } };
  const s = await settings(env);
  if (!s?.on || !s.people.length || !(await shown(env, '_wa'))) return;
  await step('stale', () => stmt(env, `UPDATE alert_sends SET status = 'failed', error = 'Sending was interrupted, so this may or may not have arrived' WHERE status = 'sending' AND at < ?`, now - 10 * 60e3).run());
  const box = await unlock<WaBox>(env, '_wa');
  if (!box) return;
  await step('health', () => health(env, box, s, now));
  await step('wording', () => wording(env, box, s, now - 3 * 60e3));
  // Nothing is planned until Meta has approved the wording, so no old pile goes out when it does.
  const ok = await one<{ n: number }>(env, `SELECT count(*) n FROM wa_templates WHERE state = 'approved' AND name IN (SELECT value FROM json_each(?))`, JSON.stringify([s.names.one, s.names.list, s.names.day]));
  if (ok!.n === 3) await step('plan', () => plan(env, s, now));
  await step('send', () => send(env, box, now));
}

/* ---------- the owner's screen ---------- */
async function names(env: AppEnv, origin: string) {
  const out = {} as Record<Kind, string>, list: D1PreparedStatement[] = [];
  for (const k of KINDS) {
    const { body, sample } = WORDING[k];
    const spec: Spec = { body, media_id: null, origin, ready: { category: 'utility', components: [
      { type: 'body', text: body, example: { body_text_named_params: Object.entries(sample).map(([param_name, example]) => ({ param_name, example })) } },
      { type: 'buttons', buttons: [{ type: 'url', text: 'Open the system', url: `${origin}/{{1}}`, example: [`${origin}/home`] }] }] } };
    out[k] = `texpro_owner_${k}_${(await sha256(JSON.stringify(spec))).slice(0, 12)}`;
    list.push(stmt(env, `INSERT INTO wa_templates (name, lang, state, spec) VALUES (?,'en','new',?) ON CONFLICT (name) DO NOTHING`, out[k], JSON.stringify(spec)));
  }
  return { out, list };
}
export async function show(c: Ctx) {
  const s = await settings(c.env), use = s ?? { ...noOwners, origin: c.url.origin, names: {} as any }, month = toLocal(Date.now()).slice(0, 7), from = Date.parse(month + '-01T00:00:00Z') - 5.5 * HOUR;
  const [wa, words, sends, count, trouble, list] = await Promise.all([shown(c.env, '_wa'), all(c.env, 'SELECT name, state, reason, category FROM wa_templates WHERE name IN (SELECT value FROM json_each(?))', JSON.stringify(Object.values(use.names))),
    all(c.env, 'SELECT id, kind, name, phone, text, status, error, created FROM alert_sends ORDER BY created DESC, id LIMIT 30'),
    one<{ n: number }>(c.env, `SELECT count(*) n FROM alert_sends WHERE created >= ? AND status IN ('sent','delivered','read')`, from), ownerTrouble(c.env), current(c.env, use)]);
  const { origin: _o, names: _n, ...set } = use;
  return { set, connected: wa?.shown ?? (wa ? 'WhatsApp' : null), wording: !words.length ? 'new' : words.some((w) => w.state === 'rejected') ? 'rejected' : words.every((w) => w.state === 'approved') ? 'approved' : 'pending', reason: words.find((w) => w.reason)?.reason ?? '',
    marketing: words.some((w) => w.category === 'marketing'), sends, month: count!.n, trouble, preview: fill('list', listParams(niceDate(today()), list)), waiting: list.length };
}
const time = (v: unknown, name: string) => { const t = str(v, name, 5); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new HttpError(400, `${name} is not a valid time`); return t; };
export async function saveOwners(c: Ctx) {
  const b = c.body as any, old = await setting(c.env, 'prefs'), cc = old?.countryCode || '94', seen = new Set<string>();
  const people = arr(b.people, 'Numbers', 10).map((p) => {
    const name = str(p?.name, 'Name', 60, true), phone = cleanPhone(str(p?.phone, 'WhatsApp number', 40, true), cc);
    if (!phone) throw new HttpError(400, `The WhatsApp number for ${name} is not a full phone number`);
    if (seen.has(phone)) throw new HttpError(400, `The number for ${name} is there twice`);
    seen.add(phone); return { name, phone };
  });
  if (b.on && !people.length) throw new HttpError(400, 'Add at least one WhatsApp number');
  const how = Object.fromEntries(GROUPS.map(([k, label]) => [k, oneOf(b.how?.[k], ['now', 'list', 'off'] as const satisfies readonly How[], label)])) as OwnerAlerts['how'];
  const times = [...new Set(arr(b.times, 'Times', 4).map((t) => time(t, 'The time of the list')))].sort(), from = time(b.from, 'The first time'), to = time(b.to, 'The last time');
  if (from >= to) throw new HttpError(400, 'The first time must be before the last time');
  const { out, list } = await names(c.env, c.url.origin), s: Saved = { on: !!b.on, people, how, times, day: b.day ? time(b.day, 'The time of the day\'s work') : '', from, to, origin: c.url.origin, names: out };
  await save(c.env, [put(c.env, 'owner_alerts', s), ...list,
    // A number that was taken off gets nothing more, not even what was already waiting.
    stmt(c.env, `UPDATE alert_sends SET status = 'skipped', error = 'Turned off or taken off the list' WHERE status = 'queued' AND (?1 = 0 OR phone NOT IN (SELECT value FROM json_each(?2)))`, s.on ? 1 : 0, JSON.stringify(people.map((p) => p.phone))),
    audit(c, 'Changed WhatsApp reminders', s.on ? `On, to ${people.map((p) => p.name).join(', ')}` : 'Off')]);
  return show(c);
}
async function ready(c: Ctx, kind: Kind) {
  const s = await settings(c.env), box = await unlock<WaBox>(c.env, '_wa');
  if (!s?.on || !s.people.length) throw new HttpError(400, 'Turn the reminders on and save first');
  if (!box) throw new HttpError(400, 'Connect WhatsApp Business first, under Campaigns, Connections');
  const t = () => one<{ state: string; reason: string }>(c.env, 'SELECT state, reason FROM wa_templates WHERE name = ?', s.names[kind]);
  if ((await t())?.state !== 'approved') await wording(c.env, box, s, Date.now());
  const w = await t();
  if (w?.state !== 'approved') throw new HttpError(400, w?.state === 'rejected' ? w.reason || 'Meta did not approve the wording' : 'Meta is still checking the wording. This can take up to 24 hours. Try again later.');
  return { s, box };
}
async function sendNow(c: Ctx, box: WaBox, now: number) {
  await send(c.env, box, now);
  const bad = await one<{ status: string; error: string }>(c.env, `SELECT status, error FROM alert_sends WHERE created = ? AND status IN ('failed','queued') LIMIT 1`, now);
  if (bad) throw new HttpError(400, `Not sent: ${bad.error || (await state(c.env)).problem || 'WhatsApp is busy, so it is tried again by itself'}`);
  return show(c);
}
/** One harmless message to one of the saved numbers, with no business details, to see that it arrives. */
export async function test(c: Ctx) {
  const { s, box } = await ready(c, 'test'), to = s.people.filter((p) => p.phone === String(c.body.phone)), now = Date.now();
  if (!to.length) throw new HttpError(400, 'Save this number first');
  await save(c.env, [...queue(c.env, s, 'test', {}, '', now, 1, to), audit(c, 'Sent a test WhatsApp reminder', to[0].name)]);
  return sendNow(c, box, now);
}
export async function listNow(c: Ctx) {
  const { s, box } = await ready(c, 'list'), list = await current(c.env, s), now = Date.now();
  if (!list.length) throw new HttpError(400, 'There is nothing to remind about now');
  await save(c.env, [...queue(c.env, s, 'list', listParams(niceDate(today()), list), '', now, 1), told(c.env, list.map(keyOf), now), audit(c, 'Sent the WhatsApp reminders', `${list.length} to ${s.people.map((p) => p.name).join(', ')}`)]);
  return sendNow(c, box, now);
}
/** After Meta refused the wording: ask how it stands now. */
export async function askAgain(c: Ctx) {
  const s = await settings(c.env), box = await unlock<WaBox>(c.env, '_wa');
  if (!s || !box) throw new HttpError(400, 'Connect WhatsApp Business first, under Campaigns, Connections');
  await stmt(c.env, `UPDATE wa_templates SET state = 'new', reason = '', checked_at = 0 WHERE state = 'rejected' AND name IN (SELECT value FROM json_each(?))`, JSON.stringify(Object.values(s.names))).run();
  await wording(c.env, box, s, Date.now());
  return show(c);
}
