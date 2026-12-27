// Sends the business reminders to the owners by themselves, and only in ways that cost nothing. Runs every five minutes.
// WhatsApp goes through Meta's official service in the two ways that are free: from Meta's own test number, which has no
// payment method, or as an answer within 24 hours after the owner wrote, inside the free answers of the month. Anything else
// Meta would charge for, so it is never sent. It goes by email instead, or waits until the owner writes.
// Only the owner can set the numbers and emails, and nothing here can send to any other. Every message is written down and marked
// "sending" before it goes. One that may already have gone is reported, never sent again.
import { type AppEnv, type Ctx, HttpError, all, arr, audit, one, oneOf, save, sha256, stmt, str } from './lib';
import { addDays, niceDate, today } from '../shared/calc';
import { cleanEmail, cleanPhone, toLocal } from '../shared/campaign';
import { FREE_MONTH, GROUPS, WINDOW, WORDING, clean, due, fill, forOwners, groupOf, inHours, keyOf, listParams, noOwners, oneParams, rs, straightAway, windowOpen, type How, type Kind, type OwnerAlerts } from '../shared/owners';
import type { Alert } from '../shared/types';
import { allAlerts } from './money';
import { notify } from './push';
import { PAUSE, SLOW } from './sending';
import { MailError, Smtp, compose } from './smtp';
import { type MailBox, type WaBox, shown, unlock } from './vault';
import { type Spec, WaError, advanceTemplate, graph } from './whatsapp';

const HOUR = 36e5, KINDS = Object.keys(WORDING) as Kind[];
type Saved = OwnerAlerts & { origin: string; names: Record<Kind, string> };
/** What the sender remembers between rounds. Its key starts with _ so it stays out of backups. */
interface State { looked: number; mark: number; checked: number; ends: number; problem: string }
const setting = async (env: AppEnv, key: string) => { const r = await one<{ value: string }>(env, 'SELECT value FROM settings WHERE key = ?', key); return r ? JSON.parse(r.value) : null; };
const put = (env: AppEnv, key: string, v: unknown) => stmt(env, 'INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(v));
const settings = (env: AppEnv): Promise<Saved | null> => setting(env, 'owner_alerts');
const state = async (env: AppEnv): Promise<State> => ({ looked: 0, mark: -1, checked: 0, ends: 0, problem: '', ...(await setting(env, '_owners')) });
/** Meta said this message of ours was charged. That must never happen, so WhatsApp reminders stop until the owner connects again. Meta's test number has nothing to charge. */
export const charged = (env: AppEnv, provider: string) => stmt(env, `INSERT INTO settings (key, value) SELECT '_owners_stop', 'true' WHERE EXISTS (SELECT 1 FROM alert_sends WHERE provider_id = ?) AND NOT EXISTS (SELECT 1 FROM settings WHERE key = '_wa' AND json_extract(value, '$.open.test')) ON CONFLICT DO NOTHING`, provider);
/** An owner wrote to the business number. Other people's messages are not kept. */
export const wrote = (env: AppEnv, phone: string, at: number) => stmt(env, `INSERT INTO alert_windows (phone, at) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM settings s, json_each(s.value, '$.people') p WHERE s.key = 'owner_alerts' AND json_extract(p.value, '$.phone') = ?1) ON CONFLICT (phone) DO UPDATE SET at = max(at, excluded.at)`, phone, Math.min(at, Date.now()));
/** Room kept free of campaigns in the day's limit, so a big campaign never holds up the owners' reminders. */
export const ownerCount = async (env: AppEnv) => { const s = await settings(env); return s?.on ? s.people.filter((p) => p.phone).length : 0; };
/** After connecting again, perhaps to another account, the wording is checked again and waiting messages go at once. */
export const reconnected = (env: AppEnv) => [
  stmt(env, `UPDATE wa_templates SET state = 'new', reason = '', checked_at = 0 WHERE name LIKE 'texpro\\_owner\\_%' ESCAPE '\\'`),
  stmt(env, `UPDATE alert_sends SET retry_at = 0 WHERE status = 'queued'`), stmt(env, `DELETE FROM settings WHERE key IN ('_owners','_owners_stop')`),
];

/** Something the owner must know because the reminders themselves cannot say it. */
export async function ownerTrouble(env: AppEnv): Promise<string | null> {
  const s = await settings(env);
  if (!s?.on) return null;
  const [wa, mail, stop] = await Promise.all([shown(env, '_wa'), shown(env, '_mail'), setting(env, '_owners_stop')]);
  if (stop) return 'Meta charged for a reminder, so WhatsApp reminders were stopped. Take the payment method off at Meta, then connect again.';
  const none = s.people.filter((p) => !(p.phone && wa) && !(p.email && mail));
  if (none.length) return `Nothing can reach ${none.map((p) => p.name).join(', ')} yet. Connect WhatsApp or email under Campaigns, Connections.`;
  const [st, refused, failed] = await Promise.all([state(env), one<{ reason: string }>(env, `SELECT reason FROM wa_templates WHERE state = 'rejected' AND ?2 AND name IN (SELECT value FROM json_each(?1))`, JSON.stringify(Object.values(s.names)), wa?.test ? 1 : 0),
    one<{ name: string; error: string }>(env, `SELECT name, error FROM alert_sends a WHERE status = 'failed' AND created > ? AND NOT EXISTS (SELECT 1 FROM alert_sends b WHERE b.phone = a.phone AND b.email = a.email AND b.created > a.created AND b.status IN ('sent','delivered','read')) ORDER BY created DESC LIMIT 1`, Date.now() - 2 * 864e5)]);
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
  return stmt(env, `INSERT INTO alert_sends (id, kind, name, phone, email, template, params, link, text, status, created, expires) VALUES (?,?,?,?,?,?,?,?,?,'queued',?,?)`, crypto.randomUUID().replace(/-/g, ''), kind, p.name, p.phone, p.email, s.names[kind], JSON.stringify(mine), link, fill(kind, mine), now, now + hours * HOUR);
});
/** An older list that is still waiting is of no use beside a new one. */
const instead = (env: AppEnv, kind: Kind) => stmt(env, `UPDATE alert_sends SET status = 'skipped', error = 'A newer one took its place' WHERE status = 'queued' AND kind = ?`, kind);
const told = (env: AppEnv, keys: string[], now: number) => stmt(env, 'INSERT INTO alert_told (key, at) SELECT value, ?1 FROM json_each(?2) WHERE true ON CONFLICT (key) DO UPDATE SET gone_at = NULL', now, JSON.stringify([...new Set(keys)]));
/** Saves all of it or, when another round was first, nothing. */
const together = async (env: AppEnv, list: D1PreparedStatement[]) => { try { await save(env, list); return true; } catch (e) { if (e instanceof HttpError && e.status === 409) return false; throw e; } };
const claim = (env: AppEnv, key: string, now: number) => stmt(env, 'INSERT INTO alert_told (key, at) VALUES (?,?)', key, now);

async function plan(env: AppEnv, s: Saved, now: number) {
  const local = toLocal(now), day = local.slice(0, 10), hm = local.slice(11), slots = [...due(s.times, hm).map((t) => `slot:${day}:list:${t}`), ...(s.day ? due([s.day], hm).map((t) => `slot:${day}:day:${t}`) : [])];
  const taken = new Set(slots.length ? (await all<{ key: string }>(env, 'SELECT key FROM alert_told WHERE key IN (SELECT value FROM json_each(?))', JSON.stringify(slots))).map((x) => x.key) : []);
  const fresh = slots.filter((x) => !taken.has(x)), lists = fresh.filter((x) => x.includes(':list:'));
  if (fresh.length) await stmt(env, 'DELETE FROM alert_sends WHERE created < ?', now - 90 * 864e5).run();
  if (lists.length) {
    const list = await current(env, s);
    await together(env, [...lists.map((k) => claim(env, k, now)), ...(list.length ? [instead(env, 'list'), ...queue(env, s, 'list', listParams(niceDate(day), list), '', now, 10), told(env, list.map(keyOf), now)] : [])]);
  }
  for (const k of fresh.filter((x) => x.includes(':day:'))) { const p = await dayWork(env); await together(env, [claim(env, k, now), ...(p ? [instead(env, 'day'), ...queue(env, s, 'day', p, '', now, 14)] : [])]); }
  if (!inHours(s, hm)) return;
  // Looking costs many reads, so it is done when somebody has saved something, and every two hours because time passes too.
  const st = await state(env), mark = (await one<{ n: number }>(env, 'SELECT coalesce(max(id), 0) n FROM audit'))!.n;
  if (now - st.looked < 14 * 60e3 || (mark === st.mark && now - st.looked < 2 * HOUR)) return;
  const list = await current(env, s), keys = JSON.stringify(list.map(keyOf));
  await env.DB.batch([
    stmt(env, `UPDATE alert_told SET gone_at = NULL WHERE gone_at IS NOT NULL AND key IN (SELECT value FROM json_each(?))`, keys),
    stmt(env, `UPDATE alert_told SET gone_at = ? WHERE gone_at IS NULL AND key NOT LIKE 'slot:%' AND key NOT IN (SELECT value FROM json_each(?))`, now, keys),
    stmt(env, `DELETE FROM alert_told WHERE gone_at < ? OR (key LIKE 'slot:%' AND at < ?)`, now - 20 * HOUR, now - 3 * 864e5),
  ]);
  const known = new Set((await all<{ key: string }>(env, 'SELECT key FROM alert_told WHERE key IN (SELECT value FROM json_each(?))', keys)).map((x) => x.key));
  const news = list.filter((a) => straightAway(a, s.how) && !known.has(keyOf(a))), unique = [...new Set(news.map(keyOf))];
  // Several at once go as one message, not one each.
  if (news.length && await together(env, [...unique.map((k) => claim(env, k, now)), ...(news.length === 1 ? queue(env, s, 'one', oneParams(news[0]), news[0].link, now, 12) : queue(env, s, 'list', listParams(niceDate(day), news), '', now, 12))])) for (const u of await all<{ id: string }>(env, `SELECT id FROM users WHERE role = 'owner' AND active = 1`)) await notify(env, u.id);
  await put(env, '_owners', { ...(await state(env)), looked: now, mark }).run();
}

const say = async (env: AppEnv, problem: string) => { const st = await state(env); if (st.problem !== problem) await put(env, '_owners', { ...st, problem }).run(); };
/** How each number can be reached on WhatsApp without paying. Nothing else is ever used. */
async function freeWays(env: AppEnv, box: WaBox | null, now: number) {
  const never = { box: null, text: () => false, template: (_: string) => false, used: () => {} };
  if (!box || (await setting(env, '_owners_stop'))) return never;
  const [open, month, words] = await Promise.all([all<{ phone: string; at: number }>(env, 'SELECT phone, at FROM alert_windows'),
    one<{ n: number }>(env, `SELECT count(*) n FROM alert_sends WHERE via = 'text' AND created >= ?`, Date.parse(toLocal(now).slice(0, 7) + '-01T00:00:00Z') - 5.5 * HOUR), box.test ? all<{ name: string }>(env, `SELECT name FROM wa_templates WHERE state = 'approved' AND name LIKE 'texpro\\_owner\\_%' ESCAPE '\\'`) : []]);
  let left = FREE_MONTH - month!.n; const wrote = new Map(open.map((x) => [x.phone, x.at])), ok = new Set(words.map((w) => w.name));
  return { box, text: (phone: string) => left > 0 && windowOpen(wrote.get(phone), now), template: (name: string) => !!box.test && ok.has(name), used: () => { left--; } };
}
async function send(env: AppEnv, box: WaBox | null, mail: MailBox | null, now: number, origin: string) {
  const waiting = await all(env, `SELECT * FROM alert_sends WHERE status = 'queued' AND (retry_at <= ?1 OR expires < ?1) ORDER BY created, id LIMIT 40`, now);
  if (!waiting.length) return;
  const old = waiting.filter((r) => r.expires < now), ways = await freeWays(env, box, now);
  if (old.length) await stmt(env, `UPDATE alert_sends SET status = 'skipped', error = 'No free way was open in time' WHERE status = 'queued' AND id IN (SELECT value FROM json_each(?))`, JSON.stringify(old.map((r) => r.id))).run();
  const mark = (id: string, status: string, error = '', provider: string | null = null) => stmt(env, `UPDATE alert_sends SET status = ?, error = ?, provider_id = ? WHERE id = ? AND status = 'sending'`, status, error.slice(0, 300), provider, id).run();
  const later = (id: string, mins: number, noPhone = false) => stmt(env, `UPDATE alert_sends SET status = 'queued', via = '', at = NULL, retry_at = ? ${noPhone ? `, phone = ''` : ''} WHERE status = 'sending' AND id = ?`, now + mins * 60e3, id).run();
  let blocked = '', smtp: Smtp | null = null;
  try {
    for (const r of waiting.filter((x) => x.expires >= now)) {
      const via = !blocked && r.phone && ways.text(r.phone) ? 'text' : !blocked && r.phone && ways.template(r.template) ? 'template' : r.email && mail ? 'email' : '';
      // Only one of two overlapping rounds can take it.
      if (!via || !(await stmt(env, `UPDATE alert_sends SET status = 'sending', via = ?, at = ? WHERE id = ? AND status = 'queued'`, via, now, r.id).run()).meta.changes) continue;
      if (via === 'email') {
        try {
          smtp ??= await Smtp.open(env, mail!);
          await smtp.send(mail!.user, r.email, compose(letter(r, origin), mail!)); await mark(r.id, 'sent');
        } catch (e) {
          if (!(e instanceof MailError)) throw e;
          await smtp?.close(); smtp = null;
          if (e.unsure) { await mark(r.id, 'failed', 'The connection broke while sending, so this may or may not have arrived'); continue; }
          if ([550, 551, 553, 554, 501].includes(e.code)) { await mark(r.id, 'failed', e.message); continue; }
          await later(r.id, 15); await say(env, `Email is not taking the reminders: ${e.message}`); return;
        }
        continue;
      }
      if (via === 'text') ways.used();
      try {
        const d = await graph(env, ways.box!.token, `${ways.box!.phoneId}/messages`, { json: { messaging_product: 'whatsapp', recipient_type: 'individual', to: r.phone, ...(via === 'text' ? { type: 'text', text: { preview_url: false, body: `${r.text}\n\n${origin}${r.link || '/'}` } }
          : { type: 'template', template: { name: r.template, language: { code: 'en' }, components: [{ type: 'body', parameters: Object.entries(JSON.parse(r.params) as Record<string, string>).map(([parameter_name, text]) => ({ type: 'text', parameter_name, text })) }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: r.link.replace(/^\//, '') || 'home' }] }] } }) } });
        await mark(r.id, 'sent', '', String(d.messages?.[0]?.id ?? ''));
      } catch (e) {
        if (!(e instanceof WaError)) { await mark(r.id, 'failed', 'The connection broke while sending, so this may or may not have arrived'); continue; }
        // The 24 hours were over after all.
        if (e.code === 131047) { await env.DB.batch([stmt(env, 'DELETE FROM alert_windows WHERE phone = ?', r.phone)]); await later(r.id, 0); continue; }
        if (PAUSE.has(e.code) || SLOW.has(e.code) || e.status === 401) {
          await later(r.id, SLOW.has(e.code) ? 5 : 15); blocked = `WhatsApp is not taking the reminders: ${e.message}`;
          // The wording itself is the trouble: ask Meta how it stands.
          if ([132001, 132015, 132016].includes(e.code)) await stmt(env, `UPDATE wa_templates SET state = 'new', checked_at = 0 WHERE name = ?`, r.template).run();
          continue;
        }
        // This number cannot be reached: the email is still a way.
        if (r.email && mail) await later(r.id, 0, true); else await mark(r.id, 'failed', e.message);
      }
    }
    await say(env, blocked);
  } finally { await smtp?.close(); }
}
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const letter = (r: { email: string; name: string; kind: string; text: string; link: string }, origin: string) => {
  const url = origin + (r.link || '/'), text = r.text.replace('chose this number', 'chose this address'), first = text.split('\n')[0].replace(/\.$/, '');
  return { to: r.email, toName: r.name, subject: first.slice(0, 150), text: `${text}\n\n${url}`, html: `<div style="font:16px/1.5 sans-serif;max-width:640px">${text.split('\n\n').map((p) => `<p>${esc(p)}</p>`).join('')}<p><a href="${esc(url)}">Open the system</a></p></div>` };
};
/** Once a day: is the wording still allowed, and how long will the connection last? */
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
  if (!s?.on || !s.people.length) return;
  await step('stale', () => stmt(env, `UPDATE alert_sends SET status = 'failed', error = 'Sending was interrupted, so this may or may not have arrived' WHERE status = 'sending' AND at < ?`, now - 10 * 60e3).run());
  await step('plan', () => plan(env, s, now));
  const box = await unlock<WaBox>(env, '_wa'), mail = s.people.some((p) => p.email) ? await unlock<MailBox>(env, '_mail') : null;
  if (box) await step('health', () => health(env, box, s, now));
  // Only the test number may start a conversation for free, so only it needs approved wording.
  if (box?.test) await step('wording', () => wording(env, box, s, now - 3 * 60e3));
  await step('send', () => send(env, box, mail, now, s.origin));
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
  const [wa, mail, windows, words, sends, count, trouble, list] = await Promise.all([shown(c.env, '_wa'), shown(c.env, '_mail'), all<{ phone: string; at: number }>(c.env, 'SELECT phone, at FROM alert_windows'), all(c.env, 'SELECT name, state, reason, category FROM wa_templates WHERE name IN (SELECT value FROM json_each(?))', JSON.stringify(Object.values(use.names))),
    all(c.env, 'SELECT id, kind, name, phone, email, via, text, status, error, created FROM alert_sends ORDER BY created DESC, id LIMIT 30'),
    one<{ n: number }>(c.env, `SELECT count(*) n FROM alert_sends WHERE created >= ? AND via = 'text'`, from), ownerTrouble(c.env), current(c.env, use)]);
  const { origin: _o, names: _n, ...set } = use;
  return { set, connected: wa ? { shown: wa.shown as string, test: !!wa.test } : null, mail: !!mail, free: { used: count!.n, of: FREE_MONTH }, open: Object.fromEntries(windows.filter((w) => windowOpen(w.at, Date.now())).map((w) => [w.phone, w.at + WINDOW])), wording: !words.length ? 'new' : words.some((w) => w.state === 'rejected') ? 'rejected' : words.every((w) => w.state === 'approved') ? 'approved' : 'pending', reason: words.find((w) => w.reason)?.reason ?? '',
    sends, trouble, preview: fill('list', listParams(niceDate(today()), list)), waiting: list.length };
}
const time = (v: unknown, name: string) => { const t = str(v, name, 5); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new HttpError(400, `${name} is not a valid time`); return t; };
export async function saveOwners(c: Ctx) {
  const b = c.body as any, old = await setting(c.env, 'prefs'), cc = old?.countryCode || '94', seen = new Set<string>();
  const people = arr(b.people, 'Numbers', 10).map((p) => {
    const name = str(p?.name, 'Name', 60, true), tel = str(p?.phone, 'WhatsApp number', 40), mail = str(p?.email, 'Email', 120), phone = cleanPhone(tel, cc), email = cleanEmail(mail);
    if (tel && !phone) throw new HttpError(400, `The WhatsApp number for ${name} is not a full phone number`);
    if (mail && !email) throw new HttpError(400, `The email for ${name} is not a full email address`);
    if (!phone && !email) throw new HttpError(400, `Type a WhatsApp number or an email for ${name}`);
    for (const x of [phone, email]) { if (x && seen.has(x)) throw new HttpError(400, `The number or email for ${name} is there twice`); seen.add(x); }
    return { name, phone, email };
  });
  if (b.on && !people.length) throw new HttpError(400, 'Add at least one person');
  const how = Object.fromEntries(GROUPS.map(([k, label]) => [k, oneOf(b.how?.[k], ['now', 'list', 'off'] as const satisfies readonly How[], label)])) as OwnerAlerts['how'];
  const times = [...new Set(arr(b.times, 'Times', 4).map((t) => time(t, 'The time of the list')))].sort(), from = time(b.from, 'The first time'), to = time(b.to, 'The last time');
  if (from >= to) throw new HttpError(400, 'The first time must be before the last time');
  const { out, list } = await names(c.env, c.url.origin), s: Saved = { on: !!b.on, people, how, times, day: b.day ? time(b.day, 'The time of the day\'s work') : '', from, to, origin: c.url.origin, names: out };
  await save(c.env, [put(c.env, 'owner_alerts', s), ...list,
    // A number that was taken off gets nothing more, not even what was already waiting.
    stmt(c.env, `UPDATE alert_sends SET status = 'skipped', error = 'Turned off or taken off the list' WHERE status = 'queued' AND (?1 = 0 OR phone || '|' || email NOT IN (SELECT value FROM json_each(?2)))`, s.on ? 1 : 0, JSON.stringify(people.flatMap((p) => [`${p.phone}|${p.email}`, `|${p.email}`]))),
    stmt(c.env, 'DELETE FROM alert_windows WHERE phone NOT IN (SELECT value FROM json_each(?))', JSON.stringify(people.map((p) => p.phone))),
    audit(c, 'Changed owner reminders', s.on ? `On, to ${people.map((p) => p.name).join(', ')}` : 'Off')]);
  return show(c);
}
async function sendNow(c: Ctx, s: Saved, now: number) {
  const box = await unlock<WaBox>(c.env, '_wa'), mail = await unlock<MailBox>(c.env, '_mail');
  if (box?.test) await wording(c.env, box, s, Date.now() - 3 * 60e3);
  await send(c.env, box, mail, now, s.origin);
  const bad = await one<{ name: string; status: string; error: string }>(c.env, `SELECT name, status, error FROM alert_sends WHERE created = ? AND status IN ('failed','queued') LIMIT 1`, now);
  if (bad) throw new HttpError(400, bad.error ? `Not sent to ${bad.name}: ${bad.error}` : (await state(c.env)).problem || `No free way to reach ${bad.name} is open now, so the message waits. ${box?.test ? 'Meta may still be checking the wording.' : 'It goes as soon as they write to the business number.'}`);
  return show(c);
}
const running = async (c: Ctx) => { const s = await settings(c.env); if (!s?.on || !s.people.length) throw new HttpError(400, 'Turn the reminders on and save first'); return s; };
/** One harmless message to one of the saved people, with no business details, to see that it arrives. */
export async function test(c: Ctx) {
  const s = await running(c), i = Number(c.body.i), to = Number.isInteger(i) ? s.people[i] : undefined, now = Date.now();
  if (!to || (to.phone || to.email) !== c.body.to) throw new HttpError(400, 'Save this person first');
  await save(c.env, [...queue(c.env, s, 'test', {}, '', now, 1, [to]), audit(c, 'Sent a test reminder', to.name)]);
  return sendNow(c, s, now);
}
export async function listNow(c: Ctx) {
  const s = await running(c), list = await current(c.env, s), now = Date.now();
  if (!list.length) throw new HttpError(400, 'There is nothing to remind about now');
  await save(c.env, [instead(c.env, 'list'), ...queue(c.env, s, 'list', listParams(niceDate(today()), list), '', now, 10), told(c.env, list.map(keyOf), now), audit(c, 'Sent the reminders', `${list.length} to ${s.people.map((p) => p.name).join(', ')}`)]);
  return sendNow(c, s, now);
}
/** After Meta refused the wording: ask how it stands now. */
export async function askAgain(c: Ctx) {
  const s = await settings(c.env), box = await unlock<WaBox>(c.env, '_wa');
  if (!s || !box) throw new HttpError(400, 'Connect WhatsApp Business first, under Campaigns, Connections');
  await stmt(c.env, `UPDATE wa_templates SET state = 'new', reason = '', checked_at = 0 WHERE state = 'rejected' AND name IN (SELECT value FROM json_each(?))`, JSON.stringify(Object.values(s.names))).run();
  await wording(c.env, box, s, Date.now());
  return show(c);
}
