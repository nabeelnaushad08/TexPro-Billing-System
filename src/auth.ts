import { type AppEnv, type Ctx, HttpError, all, audit, id, one, oneOf, random, sameText, save, sha256, stmt, str } from './lib';
import type { User } from '../shared/types';
import { ALL, type Changes, JOBS, type Job, type Role, permsFor } from '../shared/access';

// The browser runs the slow password stretching (PBKDF2, 600,000 rounds) and sends only its result, "key".
// The server salts and hashes that result again. The password itself never leaves the person's device.
const COOKIE = '__Host-texpro';
const DAYS = 30;

function key(v: unknown): string {
  if (typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v)) throw new HttpError(400, 'Password is not valid');
  return v;
}
function username(v: unknown): string {
  const u = str(v, 'Username', 40, true).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(u)) throw new HttpError(400, 'Use at least 3 letters or numbers for the username, with no spaces');
  return u;
}
const secret = async (k: string) => { const salt = random(16); return { salt, hash: await sha256(salt + k) }; };

const changes = (u: any): Changes => JSON.parse(u.perms || '{}');
/** A database row as the rest of the system sees it. Never includes the password hash. */
export function person(u: any): User {
  const role: Role = u.role === 'owner' ? 'owner' : u.job;
  return { id: u.id, username: u.username, name: u.name, role, perms: permsFor(role, changes(u)), phone: u.phone, works_for: u.works_for };
}

export async function currentUser(env: AppEnv, req: Request): Promise<User | null> {
  const token = new RegExp(`${COOKIE}=([0-9a-f]{64})`).exec(req.headers.get('cookie') ?? '')?.[1];
  if (!token) return null;
  const u = await one(env, `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`, await sha256(token), Date.now());
  return u && person(u);
}
const cookie = (value: string, age: number) => `${COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;

async function start(env: AppEnv, user: User): Promise<Response> {
  const token = random();
  await env.DB.batch([
    stmt(env, 'DELETE FROM sessions WHERE expires_at < ?', Date.now()),
    stmt(env, 'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)', await sha256(token), user.id, Date.now() + DAYS * 864e5),
  ]);
  return Response.json({ user }, { headers: { 'set-cookie': cookie(token, DAYS * 86400) } });
}

async function limit(env: AppEnv, keys: string[]) {
  const since = Date.now() - 15 * 60e3;
  await stmt(env, 'DELETE FROM login_attempts WHERE at < ?', since).run();
  for (const k of keys) {
    const n = await one<{ n: number }>(env, 'SELECT count(*) n FROM login_attempts WHERE key = ?', k);
    if (n!.n >= 10) throw new HttpError(429, 'Too many wrong tries. Wait 15 minutes and try again.');
  }
}
const failed = (env: AppEnv, keys: string[]) =>
  env.DB.batch(keys.map((k) => stmt(env, 'INSERT INTO login_attempts (key, at) VALUES (?,?)', k, Date.now())));

/** True on a new system, and on one just restored from a backup: backups never hold passwords, so nobody can sign in yet. */
export const needsSetup = async (env: AppEnv) => !(await one(env, `SELECT 1 FROM users WHERE hash <> '' LIMIT 1`));

export async function setup(env: AppEnv, req: Request, body: any): Promise<Response> {
  const keys = ['setup:' + (req.headers.get('cf-connecting-ip') ?? '')];
  await limit(env, keys);
  if (!env.SETUP_CODE) throw new HttpError(403, 'The set-up code has not been set on the server');
  if (!sameText(await sha256(str(body.code, 'Set-up code').toUpperCase()), await sha256(env.SETUP_CODE.toUpperCase()))) {
    await failed(env, keys);
    throw new HttpError(403, 'That set-up code is not right');
  }
  const uname = username(body.username), old = await one<{ id: string }>(env, 'SELECT id FROM users WHERE username = ?', uname);
  const user: User = { id: old?.id ?? crypto.randomUUID(), username: uname, name: str(body.name, 'Your name', 80, true), role: 'owner', perms: ALL, phone: '', works_for: 'company' };
  const s = await secret(key(body.key));
  const free = `NOT EXISTS (SELECT 1 FROM users WHERE hash <> '')`;
  const r = await (old
    ? stmt(env, `UPDATE users SET name = ?, role = 'owner', active = 1, salt = ?, hash = ? WHERE id = ? AND ${free}`, user.name, s.salt, s.hash, user.id)
    : stmt(env, `INSERT INTO users (id, username, name, role, salt, hash) SELECT ?,?,?,'owner',?,? WHERE ${free}`, user.id, user.username, user.name, s.salt, s.hash)).run();
  if (!r.meta.changes) throw new HttpError(409, 'The system is already set up. Sign in instead.');
  return start(env, user);
}

export async function login(env: AppEnv, req: Request, body: any): Promise<Response> {
  const name = str(body.username, 'Username', 40, true).toLowerCase();
  const keys = ['user:' + name, 'ip:' + (req.headers.get('cf-connecting-ip') ?? '')];
  await limit(env, keys);
  const u = await one(env, 'SELECT * FROM users WHERE username = ? AND active = 1', name);
  const hash = await sha256((u?.salt ?? 'none') + key(body.key));
  if (!u || !sameText(hash, u.hash)) {
    await failed(env, keys);
    throw new HttpError(401, 'Wrong username or password');
  }
  return start(env, person(u));
}

export async function logout(env: AppEnv, req: Request): Promise<Response> {
  const token = new RegExp(`${COOKIE}=([0-9a-f]{64})`).exec(req.headers.get('cookie') ?? '')?.[1];
  if (token) await stmt(env, 'DELETE FROM sessions WHERE token_hash = ?', await sha256(token)).run();
  return Response.json({ ok: true }, { headers: { 'set-cookie': cookie('', 0) } });
}

export async function changePassword(c: Ctx) {
  const keys = ['user:' + c.user.username];
  await limit(c.env, keys);
  const u = await one(c.env, 'SELECT salt, hash FROM users WHERE id = ?', c.user.id);
  if (!sameText(await sha256(u.salt + key(c.body.old)), u.hash)) {
    await failed(c.env, keys);
    throw new HttpError(403, 'Your current password is not right');
  }
  const s = await secret(key(c.body.key));
  await save(c.env, [
    stmt(c.env, 'UPDATE users SET salt = ?, hash = ? WHERE id = ?', s.salt, s.hash, c.user.id),
    stmt(c.env, 'DELETE FROM sessions WHERE user_id = ?', c.user.id),
    audit(c, 'Changed own password', ''),
  ]);
  return start(c.env, c.user);
}

export async function listUsers(c: Ctx) {
  const seen = new Map((await all(c.env, 'SELECT user_id, max(at) at FROM audit WHERE user_id IS NOT NULL GROUP BY user_id')).map((x) => [x.user_id, x.at]));
  return (await all(c.env, 'SELECT * FROM users ORDER BY active DESC, role, name')).map((u) => ({ ...person(u), active: u.active, last: seen.get(u.id) ?? null }));
}
export async function saveUser(c: Ctx) {
  const uid = id(c.params[0]);
  const role = oneOf(c.body.role, ['owner', ...(Object.keys(JOBS) as Job[])] as const, 'Kind of login');
  const phone = str(c.body.phone, 'Phone', 60), works = oneOf(c.body.works_for ?? 'company', ['company', 'third', 'tied'] as const, 'Works for');
  const given = (c.body.changes ?? {}) as Record<string, unknown>;
  if (typeof given !== 'object' || Object.entries(given).some(([k, v]) => !(ALL as string[]).includes(k) || (v !== 0 && v !== 1))) throw new HttpError(400, 'Permissions are not valid');
  const db = role === 'owner' ? ['owner', 'manager', '{}'] : ['staff', role, JSON.stringify(given)];
  const name = str(c.body.name, 'Name', 80, true), active = c.body.active === 0 ? 0 : 1;
  const old = await one(c.env, 'SELECT * FROM users WHERE id = ?', uid);
  if (!old) {
    const s = await secret(key(c.body.key));
    await save(c.env, [
      stmt(c.env, 'INSERT INTO users (id, username, name, phone, works_for, role, job, perms, salt, hash) VALUES (?,?,?,?,?,?,?,?,?,?)', uid, username(c.body.username), name, phone, works, ...db, s.salt, s.hash),
      audit(c, 'Added user', name, uid),
    ]);
  } else {
    if (uid === c.user.id && (role !== 'owner' || !active)) throw new HttpError(400, 'You cannot remove your own owner access');
    const list = [
      stmt(c.env, 'UPDATE users SET name = ?, phone = ?, works_for = ?, role = ?, job = ?, perms = ?, active = ? WHERE id = ?', name, phone, works, ...db, active, uid),
      audit(c, 'Changed user', name, uid),
    ];
    if (c.body.key) {
      const s = await secret(key(c.body.key));
      list.push(stmt(c.env, 'UPDATE users SET salt = ?, hash = ? WHERE id = ?', s.salt, s.hash, uid));
    }
    if (c.body.key || !active) list.push(stmt(c.env, 'DELETE FROM sessions WHERE user_id = ?', uid));
    await save(c.env, list);
  }
  return { ok: true };
}
