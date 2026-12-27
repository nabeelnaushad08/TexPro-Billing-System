// Google Drive, for keeping backups. The system asks only for "drive.file": it can see and change the files it made
// itself and nothing else in the person's Drive. The keys stay in the live database and are left out of backups.
import { type AppEnv, type Ctx, HttpError, audit, id, one, ownerOnly, random, sameText, stmt, str } from './lib';

export interface Account { id: string; email: string; refresh: string; folder: string }
interface Saved { client: string; secret: string; accounts: Account[] }
const KEEP = 52, FOLDER = 'TexPro backups';
// The tests point these at a stand-in on the same computer.
const host = (env: AppEnv, real: string) => env.GOOGLE_TEST ?? real;

async function saved(env: AppEnv): Promise<Saved> {
  const r = await one<{ value: string }>(env, `SELECT value FROM settings WHERE key = '_gdrive'`);
  return r ? JSON.parse(r.value) : { client: '', secret: '', accounts: [] };
}
const keep = (env: AppEnv, s: Saved) => stmt(env, `INSERT INTO settings (key, value) VALUES ('_gdrive', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(s));
export const accounts = async (env: AppEnv) => (await saved(env)).accounts;

async function token(env: AppEnv, s: Saved, form: Record<string, string>) {
  const r = await fetch(host(env, 'https://oauth2.googleapis.com') + '/token', { method: 'POST', body: new URLSearchParams({ client_id: s.client, client_secret: s.secret, ...form }) });
  const d = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; error?: string };
  if (d.error === 'invalid_grant') throw new HttpError(400, 'Google has ended this connection. Connect the account again in Settings.');
  if (d.error === 'invalid_client') throw new HttpError(400, 'Google does not accept the client ID and secret. Check both in Settings.');
  if (!r.ok || !d.access_token) throw new HttpError(502, `Google did not answer as expected (${d.error ?? r.status})`);
  return d;
}
async function drive(env: AppEnv, access: string, path: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(host(env, 'https://www.googleapis.com') + path, { ...init, headers: { authorization: `Bearer ${access}`, ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers } });
  if (r.ok) return r;
  const why = ((await r.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? String(r.status);
  throw new HttpError(502, `Google Drive said: ${why.slice(0, 200)}`);
}
async function use(env: AppEnv, aid: string) {
  const s = await saved(env), a = s.accounts.find((x) => x.id === aid);
  if (!a) throw new HttpError(404, 'That Google account is no longer connected');
  return { s, a, access: (await token(env, s, { grant_type: 'refresh_token', refresh_token: a.refresh })).access_token! };
}

async function folder(env: AppEnv, access: string, have: string): Promise<string> {
  if (have) {
    const f = await drive(env, access, `/drive/v3/files/${have}?fields=id,trashed`).then((r) => r.json() as Promise<{ trashed: boolean }>, () => null);
    if (f && !f.trashed) return have;
  }
  return ((await (await drive(env, access, '/drive/v3/files?fields=id', { method: 'POST', body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }) })).json()) as { id: string }).id;
}

/** Starts an upload and gives the address to send the pieces to. */
export async function openUpload(env: AppEnv, aid: string, name: string, size: number): Promise<string> {
  const { a, access } = await use(env, aid), f = await folder(env, access, a.folder);
  if (f !== a.folder) {
    const now = await saved(env); // read again: another account may have been added meanwhile
    await keep(env, { ...now, accounts: now.accounts.map((x) => (x.id === aid ? { ...x, folder: f } : x)) }).run();
  }
  const r = await drive(env, access, '/upload/drive/v3/files?uploadType=resumable&fields=id,size,webViewLink', {
    method: 'POST', body: JSON.stringify({ name, parents: [f] }), headers: { 'X-Upload-Content-Type': 'application/gzip', 'X-Upload-Content-Length': String(size) },
  });
  const url = r.headers.get('location');
  if (!url) throw new Error('Google Drive did not start the upload');
  return url;
}
export async function chunkUpload(url: string, bytes: Uint8Array, at: number, size: number): Promise<{ id: string; link: string } | null> {
  const r = await fetch(url, { method: 'PUT', body: bytes, headers: { 'content-range': `bytes ${at}-${at + bytes.length - 1}/${size}` }, redirect: 'manual' });
  if (r.status === 308) return null;
  if (!r.ok) throw new Error(`Google Drive refused part of the file (${r.status})`);
  const d = (await r.json()) as { id: string; size: string; webViewLink?: string };
  if (Number(d.size) !== size) throw new Error('The file in Google Drive is not complete');
  return { id: d.id, link: d.webViewLink ?? '' };
}
/** Moves copies older than a year of weeks to the Drive bin. Only files this system made can be seen here. */
export async function finishUpload(env: AppEnv, aid: string) {
  const { a, access } = await use(env, aid);
  const list = (await (await drive(env, access, `/drive/v3/files?${new URLSearchParams({ q: `'${a.folder}' in parents and trashed = false and name contains 'TexPro backup'`, orderBy: 'createdTime desc', pageSize: '100', fields: 'files(id)' })}`)).json()) as { files: { id: string }[] };
  for (const f of list.files.slice(KEEP)) await drive(env, access, `/drive/v3/files/${f.id}`, { method: 'PATCH', body: JSON.stringify({ trashed: true }) });
}

const back = (c: Ctx) => `${c.url.origin}/api/drive/callback`;
export async function driveSetup(c: Ctx) {
  ownerOnly(c);
  const s = await saved(c.env);
  return { ready: !!s.client, client: s.client, redirect: back(c) };
}
export async function saveDriveClient(c: Ctx) {
  ownerOnly(c);
  const client = str(c.body.client, 'Client ID', 200, true), secret = str(c.body.secret, 'Client secret', 200, true);
  if (!client.endsWith('.apps.googleusercontent.com')) throw new HttpError(400, 'The client ID should end with .apps.googleusercontent.com');
  const s = await saved(c.env);
  // Connections belong to the client they were made with.
  await c.env.DB.batch([keep(c.env, { client, secret, accounts: s.client === client ? s.accounts : [] }), audit(c, 'Set up Google Drive', '')]);
  return { ok: true };
}
export async function connectDrive(c: Ctx) {
  ownerOnly(c);
  const s = await saved(c.env), state = random(24);
  if (!s.client) throw new HttpError(400, 'Save the client ID and secret first');
  await stmt(c.env, `INSERT INTO settings (key, value) VALUES ('_gdrive_state', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify({ state, user: c.user.id, until: Date.now() + 15 * 60e3 })).run();
  return { url: `${host(c.env, 'https://accounts.google.com')}/o/oauth2/v2/auth?${new URLSearchParams({ client_id: s.client, redirect_uri: back(c), response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.file', access_type: 'offline', prompt: 'consent select_account', state })}` };
}
/** Google sends the owner back here after they agree. */
export async function driveCallback(c: Ctx): Promise<Response> {
  const home = (msg: string) => new Response(null, { status: 302, headers: { location: `/settings?${new URLSearchParams({ tab: 'data', drive: msg })}` } });
  try {
    ownerOnly(c);
    const p = c.url.searchParams, w = await one<{ value: string }>(c.env, `DELETE FROM settings WHERE key = '_gdrive_state' RETURNING value`), want = w && (JSON.parse(w.value) as { state: string; user: string; until: number });
    if (p.get('error')) return home('Google Drive was not connected');
    if (!want || want.user !== c.user.id || want.until < Date.now() || !sameText(want.state, p.get('state') ?? '')) return home('That took too long. Press Connect again.');
    const s = await saved(c.env), t = await token(c.env, s, { grant_type: 'authorization_code', code: p.get('code') ?? '', redirect_uri: back(c) });
    if (!t.refresh_token) return home('Google did not give lasting access. Press Connect again.');
    const about = (await (await drive(c.env, t.access_token!, '/drive/v3/about?fields=user(emailAddress,permissionId)')).json()) as { user: { emailAddress: string; permissionId: string } };
    const aid = id(about.user.permissionId, 'Account'), old = s.accounts.find((x) => x.id === aid);
    const a: Account = { id: aid, email: about.user.emailAddress, refresh: t.refresh_token, folder: old?.folder ?? '' };
    await c.env.DB.batch([keep(c.env, { ...s, accounts: [...s.accounts.filter((x) => x.id !== aid), a] }), audit(c, 'Connected Google Drive', a.email)]);
    return home(`Connected ${a.email}`);
  } catch (e) {
    if (!(e instanceof HttpError)) console.error('Request failed drive/callback', e);
    return home(e instanceof HttpError ? e.message : 'Google Drive was not connected. Try again.');
  }
}
export async function removeDrive(c: Ctx) {
  ownerOnly(c);
  const s = await saved(c.env), a = s.accounts.find((x) => x.id === c.params[0]);
  if (!a) throw new HttpError(404, 'That Google account is not connected');
  await c.env.DB.batch([keep(c.env, { ...s, accounts: s.accounts.filter((x) => x !== a) }), audit(c, 'Disconnected Google Drive', a.email)]);
  await fetch(host(c.env, 'https://oauth2.googleapis.com') + '/revoke', { method: 'POST', body: new URLSearchParams({ token: a.refresh }) }).catch(() => {});
  return { ok: true };
}
