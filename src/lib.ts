import type { User } from '../shared/types';
import { isDate, today } from '../shared/calc';
import type { Perm } from '../shared/access';

export type AppEnv = Env & { SETUP_CODE?: string; CAMPAIGN_KEY?: string; TEST_SMTP?: string; TEST_GRAPH?: string; GOOGLE_TEST?: string };
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export interface Ctx { env: AppEnv; req: Request; url: URL; params: string[]; body: Record<string, unknown>; user: User }
export type Handler = (c: Ctx) => Promise<unknown>;

export const stmt = (env: AppEnv, sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds);
export async function all<T = any>(env: AppEnv, sql: string, ...binds: unknown[]): Promise<T[]> {
  return (await stmt(env, sql, ...binds).all<T>()).results;
}
/** Lists open with the newest ones (and whatever is unfinished). ?all=1 asks for the older ones too. */
export const RECENT = 300;
export const wantsAll = (c: Ctx) => c.url.searchParams.get('all') === '1';
/** Changes with every save (src/index.ts), and every ten minutes for what changes by itself. */
export const markNow = async (env: AppEnv) => `${(await one<{ value: string }>(env, `SELECT value FROM settings WHERE key = '_mark'`))?.value} ${tenMinutes()}`;
export const tenMinutes = () => `${today()} ${Math.floor(Date.now() / 600e3)}`;
export const newMark = (env: AppEnv) => stmt(env, `INSERT INTO settings (key, value) VALUES ('_mark', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, random(8)).run();
/** An answer that is the same for everybody, worked out once for each mark. Take the mark before working it out, never after. */
export async function kept<T>(env: AppEnv, key: string, mark: string, make: () => Promise<T>): Promise<T> {
  const old = await one<{ value: string }>(env, 'SELECT value FROM kept WHERE key = ? AND mark = ?', key, mark);
  if (old) return JSON.parse(old.value);
  const value = await make();
  await stmt(env, 'INSERT INTO kept (key, mark, value) VALUES (?,?,?) ON CONFLICT (key) DO UPDATE SET mark = excluded.mark, value = excluded.value', key, mark, JSON.stringify(value)).run();
  return value;
}
/** Joins many pieces in groups of ten, because the database allows only 100 nested steps in one expression. */
export const joined = (parts: string[], by: string): string => { const g: string[] = []; for (let i = 0; i < parts.length; i += 10) g.push(`(${parts.slice(i, i + 10).join(by)})`); return g.join(by); };
/** A long list as a ready answer. The database writes the JSON, so the server does not have to read every row. */
export async function list(env: AppEnv, cols: string[], sql: string, ...binds: unknown[]) {
  const row = joined(cols.map((c, i) => `'${i ? ',' : '{'}"${c}":' || json_quote(${c})`), ' || ');
  const rows = await all<{ t: string }>(env, `SELECT ${row} || '}' t FROM (${sql})`, ...binds);
  return new Response(`[${rows.map((r) => r.t).join(',')}]`, { headers: { 'content-type': 'application/json' } });
}
export const one = <T = any>(env: AppEnv, sql: string, ...binds: unknown[]) => stmt(env, sql, ...binds).first<T>();

const bad = (what: string): never => { throw new HttpError(400, what); };
export function str(v: unknown, name: string, max = 200, required = false): string {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') return bad(`${name} is not valid`);
  const t = v.trim();
  if (required && !t) bad(`${name} is needed`);
  if (t.length > max) bad(`${name} is too long`);
  return t;
}
export function int(v: unknown, name: string, min = 0, max = 1e12): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) return bad(`${name} is not valid`);
  return v;
}
export const flag = (v: unknown) => (v ? 1 : 0);
export function date(v: unknown, name: string): string { return isDate(v) ? v : bad(`${name} is not a valid date`); }
export const optDate = (v: unknown, name: string) => (v ? date(v, name) : null);
export function oneOf<T extends string>(v: unknown, list: readonly T[], name: string): T {
  return list.includes(v as T) ? (v as T) : bad(`${name} is not valid`);
}
export function arr(v: unknown, name: string, max = 500): any[] {
  if (!Array.isArray(v) || v.length > max) return bad(`${name} is not valid`);
  return v;
}
export function id(v: unknown, name = 'Record'): string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : bad(`${name} is not valid`);
}
export const optId = (v: unknown, name?: string) => (v ? id(v, name) : null);

export function audit(c: Ctx, action: string, detail: string, ref: string | null = null) {
  return stmt(c.env, 'INSERT INTO audit (user_name, user_id, action, detail, ref_id) VALUES (?,?,?,?,?)', c.user.name, c.user.id, action, detail, ref);
}
/** What a person changed, in words: "Phone 077 to 078; Discount 10% to 12%". */
export function changes(old: any, now: any, parts: Record<string, [label: string, show?: (v: any) => string]>): string {
  return Object.entries(parts).filter(([k]) => String(old[k] ?? '') !== String(now[k] ?? '')).map(([k, [label, show]]) => {
    const f = (v: any) => (v === null || v === undefined || v === '' ? 'nothing' : show ? show(v) : String(v));
    return `${label} ${f(old[k])} to ${f(now[k])}`;
  }).join('; ');
}
export function ownerOnly(c: Ctx) {
  if (c.user.role !== 'owner') throw new HttpError(403, 'Only the owner can do this');
}
/** Has at least one of these permissions. Owners have them all. */
export const can = (c: { user: User }, ...any: Perm[]) => any.some((p) => c.user.perms.includes(p));
/** Stops the request unless the person has at least one of these permissions. */
export function need(c: Ctx, ...any: Perm[]) {
  if (!can(c, ...any)) throw new HttpError(403, 'You are not allowed to do this. Ask the owner if you need it.');
}

/** Runs the statements as one unit: either everything is saved or nothing is. */
export async function save(env: AppEnv, statements: D1PreparedStatement[]) {
  try {
    return await env.DB.batch(statements);
  } catch (e) {
    const m = String(e);
    if (m.includes('invoice_sheets.sheet_id')) throw new HttpError(409, 'This order sheet has already been billed');
    if (/UNIQUE.*(invoices|orders|payments|deliveries)\.number/.test(m)) throw new HttpError(409, 'That number is already used. Change the next number in Settings.');
    if (m.includes('settings.value')) throw new HttpError(409, 'Someone else changed this at the same moment. Open it again to see the latest.');
    if (/CHECK.*back_pcs/.test(m)) throw new HttpError(409, 'Some of these came back at the same moment. Open the page again to see the latest.');
    if (m.includes('UNIQUE')) throw new HttpError(409, 'This is already saved');
    if (m.includes('FOREIGN KEY')) throw new HttpError(400, 'Something this refers to no longer exists. Refresh and try again.');
    throw e;
  }
}
/** Goes right after an UPDATE: if that changed nothing (someone else saved first), the whole save is undone. */
export const mustHaveChanged = (env: AppEnv) => stmt(env, `INSERT INTO settings (key, value) SELECT '_conflict', NULL WHERE changes() = 0`);
export const nextNumber = `(SELECT prefix || printf('%04d', next) FROM counters WHERE key = ?)`;
export const bump = (env: AppEnv, key: string) => stmt(env, 'UPDATE counters SET next = next + 1 WHERE key = ?', key);

export const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const random = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
export const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
export function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
