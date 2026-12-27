// Makes a real backup of a throwaway system, sends it to a stand-in for Google Drive, restores it and compares every row.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { read, toCommands, toSql } from '../scripts/restore.mjs';
const base = process.argv[2], K = 'a'.repeat(64), dir = '.wrangler/test-backup';
const files = new Map(), log = []; let failUploads = false, n = 0;
const google = http.createServer((q, r) => {
  const chunks = []; q.on('data', (d) => chunks.push(d)).on('end', () => {
    const body = Buffer.concat(chunks), u = new URL(q.url, 'http://x'), json = (v, s = 200, h = {}) => { r.writeHead(s, { 'content-type': 'application/json', ...h }); r.end(JSON.stringify(v)); };
    log.push(`${q.method} ${u.pathname}`);
    if (u.pathname === '/token') { const f = new URLSearchParams(body.toString()); return f.get('client_secret') !== 'test-secret' ? json({ error: 'invalid_client' }, 401) : json({ access_token: 'at', ...(f.get('code') ? { refresh_token: 'rt-' + f.get('code') } : {}) }); }
    if (u.pathname === '/revoke') return json({});
    if (u.pathname.startsWith('/put/')) {
      if (failUploads) return json({}, 403);
      const f = files.get(u.pathname.slice(5)), [, a, z, all] = /bytes (\d+)-(\d+)\/(\d+)/.exec(q.headers['content-range']).map(Number);
      assert.equal(f.data.length, a); assert.equal(body.length, z - a + 1); if (z + 1 < all) assert.equal(body.length % 262144, 0);
      f.data = Buffer.concat([f.data, body]); if (z + 1 < all) { r.writeHead(308); return r.end(); } return json({ id: f.id, size: String(f.data.length), webViewLink: 'https://drive.google.com/x' });
    }
    assert.equal(q.headers.authorization, 'Bearer at');
    if (u.pathname === '/drive/v3/about') return json({ user: { emailAddress: 'sample@example.com', permissionId: 'p1' } });
    if (u.pathname === '/upload/drive/v3/files') { const id = 'f' + ++n, m = JSON.parse(body); files.set(id, { id, ...m, data: Buffer.alloc(0) }); return json({}, 200, { location: `http://${q.headers.host}/put/${id}` }); }
    if (u.pathname === '/drive/v3/files' && q.method === 'POST') return json({ id: 'folder' + ++n });
    if (u.pathname === '/drive/v3/files') return json({ files: [...files.values()].map((f) => ({ id: f.id })) });
    return json({ id: 'x', trashed: false });
  });
}).listen(Number(new URL(process.argv[2]).port) + 4000);
let cookie = '';
const go = async (method, p, body) => { const r = await fetch(base + '/api/' + p, { method, redirect: 'manual', headers: { cookie, ...(method === 'GET' ? {} : { origin: base, 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }); const s = r.headers.get('set-cookie'); if (s) cookie = s.split(';')[0]; return r; };
const ok = async (...a) => { const r = await go(...a); const t = await r.text(); assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${t}`); return JSON.parse(t); };
let k = 0; const step = (t) => console.log(`ok ${++k} ${t}`);
const finished = async (id) => { for (let i = 0; i < 400; i++) { const b = (await ok('GET', 'backups')).list.find((x) => x.id === id); if (b.status !== 'running') return b; await new Promise((r) => setTimeout(r, 250)); } throw new Error('The backup did not finish'); };
try {
  await ok('POST', 'setup', { code: 'test-code', username: 'boss', name: 'Boss', key: K });
  const note = `Quote ' double " line\nbreak, සිංහල தமிழ் 😀`;
  await ok('PUT', 'customers/odd', { name: "O'Neil & Sons", contact: '', town: '', phone: '', whatsapp: '', email: '', address: note, discount_bp: 0, discount_show: 'full', bill_type: 'company', credit_days: 0, credit_limit_cents: 0, opening_cents: -5, notes: note, active: 1 });
  // Product pictures of the largest size that is allowed, added the way the system does it.
  const jpg = (n) => { const x = Buffer.from(crypto.getRandomValues(new Uint8Array(65000))), y = Buffer.concat(Array(7).fill(x)).subarray(0, n); y.set([0xff, 0xd8, 0xff]); y.set([0xff, 0xd9], n - 2); return Buffer.from(y); }, small = jpg(39_999), large = jpg(399_999);
  const { picture } = await ok('PUT', 'products/senorita/picture', { small: small.toString('base64'), large: large.toString('base64') });
  let b = await finished((await ok('POST', 'backups')).id);
  assert.equal(b.status, 'ok', JSON.stringify(b)); assert(b.rows > 1000); assert.deepEqual(b.drive, []);
  // Two asked for at once: they never run together. (The local stand-in for Workflows may simply make the second one wait.)
  for (const x of await Promise.all([go('POST', 'backups'), go('POST', 'backups')])) if (x.status === 409) await x.text(); else { assert.equal(x.status, 200); assert.equal((await finished((await x.json()).id)).status, 'ok'); }
  const runs = (await ok('GET', 'backups')).list.reverse(); assert(runs.length >= 2); runs.forEach((x, i) => i && assert(x.started_at >= runs[i - 1].finished_at, 'Two backups ran together'));
  step(`backup made and read back: ${b.rows} rows, ${Math.round(b.size / 1024)} KB`);

  const r = await go('GET', `backups/${b.id}/file`), f = path.join(dir, 'back.json.gz'); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  const back = read(f), text = JSON.stringify(back.rows);
  const d1 = path.join(dir, 'v3/d1/miniflare-D1DatabaseObject'), src = new DatabaseSync(path.join(d1, fs.readdirSync(d1).find((x) => x.endsWith('.sqlite') && x !== 'metadata.sqlite')), { readOnly: true }), dst = new DatabaseSync(':memory:');
  const hash = src.prepare('SELECT hash, salt FROM users').get(); assert(!text.includes(hash.hash) && !text.includes(hash.salt)); assert.equal(back.rows.sessions.length, 0); assert.equal(back.rows.users.length, 1);
  assert(toCommands(back).every((x) => Buffer.byteLength(x) < 100_000), 'Cloudflare refuses a command over 100 KB');
  dst.exec('BEGIN;' + toSql(back) + 'COMMIT;'); assert.deepEqual(dst.prepare('PRAGMA foreign_key_check').all(), []);
  let compared = 0;
  for (const t of back.head.tables) {
    if (['sessions', 'login_attempts', 'push_subs', 'backups', 'audit', 'customer_sums', 'kept'].includes(t.name)) continue;
    const sql = `SELECT ${t.cols.map((c) => `"${c}"`).join(',')} FROM "${t.name}" ${t.name === 'settings' ? "WHERE key NOT LIKE '\\_%' ESCAPE '\\'" : ''} ORDER BY ${t.name === 'stock_levels' ? 'product_id, row_id, col_id' : 'rowid'}`, x = src.prepare(sql).all(), y = dst.prepare(sql).all();
    assert.deepEqual(y, x, t.name); compared += x.length;
  }
  assert.deepEqual(dst.prepare(`SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite%' ORDER BY name`).all(), src.prepare(`SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite%' AND name NOT LIKE '\\_cf%' ESCAPE '\\' ORDER BY name`).all()); src.close();
  step(`restored into an empty database: all ${compared} rows and every table are the same; no passwords in the file`);

  // A second system started from the restored copy: the owner makes a new password with the set-up code and finds everything there.
  const dir2 = dir + '-restored', sqlFile = path.join(dir, 'back.sql'), wr = 'node_modules/wrangler/bin/wrangler.js', port2 = Number(new URL(base).port) + 5000, base2 = 'http://localhost:' + port2;
  fs.rmSync(dir2, { recursive: true, force: true }); fs.writeFileSync(sqlFile, toSql(back));
  execFileSync(process.execPath, [wr, 'd1', 'execute', 'DB', '--local', '--persist-to', dir2, '--file', sqlFile, '--yes'], { stdio: 'ignore', env: { ...process.env, CI: '1' } });
  const sys2 = spawn(process.execPath, [wr, 'dev', '--port', port2, '--inspector-port', port2 + 1000, '--persist-to', dir2, '--var', 'SETUP_CODE:TEST-CODE', '--show-interactive-dev-session=false'], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 150; i++) { try { if ((await fetch(base2 + '/api/health')).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 200)); }
    assert.equal((await (await fetch(base2 + '/api/me')).json()).setup, true);
    const send = (p, body) => fetch(base2 + '/api/' + p, { method: 'POST', headers: { origin: base2, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await send('login', { username: 'boss', key: K })).status, 401); assert.equal((await send('setup', { code: 'wrong', username: 'boss', name: 'Boss', key: K })).status, 403);
    const r2 = await send('setup', { code: 'test-code', username: 'boss', name: 'Boss', key: K }), c2 = r2.headers.get('set-cookie').split(';')[0]; assert.equal(r2.status, 200);
    assert.equal((await send('setup', { code: 'test-code', username: 'thief', name: 'X', key: K })).status, 409);
    for (const p of ['customers/odd', 'orders/so100', 'invoices/si100', 'customers/balances', 'payments']) assert.deepEqual(await (await fetch(base2 + '/api/' + p, { headers: { cookie: c2 } })).json(), await ok('GET', p), p);
    for (const [size, want] of [['small', small], ['large', large]]) { const x = await fetch(`${base2}/api/pictures/senorita/${size}/${picture}`, { headers: { cookie: c2 } }); assert.equal(x.status, 200); assert(Buffer.from(await x.arrayBuffer()).equals(want), `the ${size} picture changed`); }
  } finally { if (process.platform === 'win32') execFileSync('taskkill', ['/T', '/F', '/PID', String(sys2.pid)], { stdio: 'ignore' }); else sys2.kill(); }
  step('a second system runs on the restored copy, and shows the same customers, orders, bills, payments and product pictures');

  assert.equal((await go('PUT', 'drive', { client: 'nope', secret: 'x' })).status, 400);
  await ok('PUT', 'drive', { client: 'test.apps.googleusercontent.com', secret: 'test-secret' });
  const { url } = await ok('POST', 'drive/connect'), u = new URL(url); assert.equal(u.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file'); assert.equal(u.searchParams.get('redirect_uri'), base + '/api/drive/callback');
  assert.match((await go('GET', 'drive/callback?code=1&state=wrong')).headers.get('location'), /too\+long/);
  const state = new URL((await ok('POST', 'drive/connect')).url).searchParams.get('state');
  assert.match((await go('GET', `drive/callback?code=1&state=${state}`)).headers.get('location'), /Connected\+sample/); assert.match((await go('GET', `drive/callback?code=1&state=${state}`)).headers.get('location'), /too\+long/);
  const seen = await (await go('GET', 'backups')).text() + await (await go('GET', 'drive')).text(); assert(!seen.includes('rt-1') && !seen.includes('test-secret'));
  await finished((await ok('GET', 'backups')).list[0].id);
  b = await finished((await ok('POST', 'backups')).id); assert.equal(b.status, 'ok', JSON.stringify(b)); assert.equal(b.drive[0].ok, true);
  const sent = [...files.values()].at(-1); assert.deepEqual(sent.data, Buffer.from(await (await go('GET', `backups/${b.id}/file`)).arrayBuffer())); fs.writeFileSync(f, sent.data); read(f);
  assert(!JSON.stringify(read(f).rows).includes('test-secret'));
  step('the same file reaches Google Drive, complete; its keys stay out of the backup');

  failUploads = true; b = await finished((await ok('POST', 'backups')).id); assert.equal(b.status, 'partial'); assert.equal(b.drive[0].ok, false); assert(b.file);
  assert((await ok('GET', 'alerts')).some((a) => a.kind === 'backup'));
  await ok('POST', 'drive/p1/remove'); assert.equal((await ok('GET', 'backups')).drives.length, 0);
  step('when Google Drive refuses, the copy is still kept here and the owner is told');
  console.log('ALL PASSED');
} catch (e) { console.log(e.stack.slice(0, 1500), log.slice(-8)); process.exitCode = 1; } finally { google.close(); google.closeAllConnections(); }
