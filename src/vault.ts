// Passwords and access tokens for the sending services. They are locked with the server's own CAMPAIGN_KEY secret,
// so neither the database nor a backup of it is enough to read them, and they are never sent back to a browser.
import { type AppEnv, HttpError, one, stmt } from './lib';

async function key(env: AppEnv) {
  if (!env.CAMPAIGN_KEY) throw new HttpError(503, 'Connections are not ready on the server: the CAMPAIGN_KEY secret is missing');
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.CAMPAIGN_KEY)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer)));
const raw = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface MailBox { host: string; port: number; user: string; pass: string; name: string; daily: number }
export interface WaBox { phoneId: string; wabaId: string; appId: string; token: string; secret: string; verify: string; daily: number; shown: string; /** Meta's own test number: it needs no payment method, so nothing can be charged. */ test?: boolean; /** The owner agreed that campaigns are charged. */ paid?: boolean }

export async function lock(env: AppEnv, name: '_mail' | '_wa', open: Record<string, unknown>, hidden: Record<string, string>) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), new TextEncoder().encode(JSON.stringify(hidden)));
  return stmt(env, 'INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', name, JSON.stringify({ open, iv: b64(iv), box: b64(box) }));
}
const row = async (env: AppEnv, name: string) => { const r = await one<{ value: string }>(env, 'SELECT value FROM settings WHERE key = ?', name); return r ? JSON.parse(r.value) : null; };
export const shown = async (env: AppEnv, name: '_mail' | '_wa') => ((await row(env, name))?.open ?? null) as Record<string, any> | null;
export async function unlock<T>(env: AppEnv, name: '_mail' | '_wa'): Promise<T | null> {
  const r = await row(env, name);
  if (!r) return null;
  const hidden = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw(r.iv) }, await key(env), raw(r.box));
  return { ...r.open, ...JSON.parse(new TextDecoder().decode(hidden)) } as T;
}
