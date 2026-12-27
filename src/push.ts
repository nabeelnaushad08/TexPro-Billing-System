// Phone and desktop reminders. Each morning every signed-up device gets an empty "wake up" message;
// the device then asks this server, with its own sign-in, what to show. No business details pass through Google or Apple.
import { type AppEnv, type Ctx, HttpError, all, one, stmt } from './lib';
import { allAlerts, forUser } from './money';
import { person } from './auth';

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /\.push\.apple\.com$/];

async function keys(env: AppEnv): Promise<{ pub: string; jwk: JsonWebKey }> {
  const row = await one<{ value: string }>(env, `SELECT value FROM settings WHERE key = '_push'`);
  if (row) return JSON.parse(row.value);
  const k = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const value = { pub: b64((await crypto.subtle.exportKey('raw', k.publicKey)) as ArrayBuffer), jwk: await crypto.subtle.exportKey('jwk', k.privateKey) };
  await stmt(env, `INSERT INTO settings (key, value) VALUES ('_push', ?) ON CONFLICT DO NOTHING`, JSON.stringify(value)).run();
  return keys(env);
}
export const pushKey = async (c: Ctx) => ({ key: (await keys(c.env)).pub });

export async function subscribe(c: Ctx) {
  let u: URL;
  try { u = new URL(String(c.body.endpoint)); } catch { throw new HttpError(400, 'This device cannot get reminders'); }
  if (u.protocol !== 'https:' || !HOSTS.some((h) => h.test(u.hostname)) || u.href.length > 1000) throw new HttpError(400, 'This device cannot get reminders');
  await stmt(c.env, 'INSERT INTO push_subs (endpoint, user_id) VALUES (?,?) ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id', u.href, c.user.id).run();
  return { sent: await send(c.env, u.href) };
}

async function send(env: AppEnv, endpoint: string): Promise<boolean> {
  const { pub, jwk } = await keys(env);
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const enc = (o: unknown) => b64(new TextEncoder().encode(JSON.stringify(o)));
  const head = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://texpro-billing-system.nabeelnaushad08.workers.dev' })}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(head));
  const r = await fetch(endpoint, { method: 'POST', headers: { TTL: '43200', Urgency: 'high', Authorization: `vapid t=${head}.${b64(sig)}, k=${pub}` } });
  if (r.status === 404 || r.status === 410) await stmt(env, 'DELETE FROM push_subs WHERE endpoint = ?', endpoint).run();
  if (!r.ok) console.error('Reminder not delivered', r.status);
  return r.ok;
}

/** Wakes one person's devices, for example when a delivery is given to them. Never stops the work that caused it. */
export async function notify(env: AppEnv, userId: string) {
  const subs = await all<{ endpoint: string }>(env, 'SELECT endpoint FROM push_subs WHERE user_id = ? LIMIT 5', userId);
  await Promise.all(subs.map((s) => send(env, s.endpoint).catch((e) => console.error('Reminder failed', e))));
}

export async function remind(env: AppEnv, urgentOnly: boolean, kind?: string) {
  const list = (await allAlerts(env)).filter((a) => (!urgentOnly || a.level === 'now') && (!kind || a.kind === kind));
  if (!list.length) return;
  const subs = (await all(env, 'SELECT p.endpoint, u.* FROM push_subs p JOIN users u ON u.id = p.user_id WHERE u.active = 1')).filter((s) => forUser(list, person(s)).length).slice(0, 40);
  await Promise.all(subs.map((s) => send(env, s.endpoint).catch((e) => console.error('Reminder failed', e))));
}
