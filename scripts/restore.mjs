// Puts a backup into a NEW, empty database. It never touches the live one.
//   node scripts/restore.mjs "TexPro backup 2026-12-27 0200.json.gz" new-database-name            (at Cloudflare)
//   node scripts/restore.mjs <file> --check                                                        (only reads the file and tries it on this computer)
// To go live with it: put the new database's name and id in wrangler.jsonc, then run npm run deploy.
// Passwords are not in backups. After a restore, open the system and use the set-up code to make the owner's password again.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

export function read(file) {
  const lines = gunzipSync(fs.readFileSync(file)).toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const head = lines[0], end = lines.at(-1);
  if (head?.format !== 1 || !end?.end) throw new Error('This is not a complete TexPro backup');
  const rows = Object.fromEntries(head.tables.map((t) => [t.name, []]));
  let at = '';
  for (const l of lines.slice(1, -1)) if (Array.isArray(l)) rows[at].push(l); else at = l.t;
  for (const [t, n] of Object.entries(end.rows)) if (rows[t]?.length !== n) throw new Error(`Table ${t} should have ${n} rows but has ${rows[t]?.length}`);
  return { head, rows, counts: Object.fromEntries(Object.entries(rows).map(([t, r]) => [t, r.length])) };
}
/** Tables that others point to come first. */
function inOrder(tables) {
  const out = [], names = new Set(tables.map((t) => t.name)), seen = new Set();
  const add = (t) => { if (seen.has(t.name)) return; seen.add(t.name); for (const m of t.sql.matchAll(/REFERENCES\s+["`[]?(\w+)/gi)) if (names.has(m[1])) add(tables.find((x) => x.name === m[1])); out.push(t); };
  tables.forEach(add); return out;
}
export function toSql({ head, rows }) {
  const q = (s) => `"${s.replace(/"/g, '""')}"`, val = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : typeof v === 'object' ? `X'${v.b}'` : `'${String(v).replace(/'/g, "''")}'`);
  const out = ['PRAGMA defer_foreign_keys = true;'];
  for (const t of inOrder(head.tables)) {
    out.push(t.sql + ';');
    const start = `INSERT INTO ${q(t.name)} (${[...t.cols, ...t.omit].map(q).join(', ')}) VALUES\n`; let some = [], size = 0;
    const flush = () => { if (some.length) out.push(start + some.join(',\n') + ';'); some = []; size = 0; };
    for (const row of rows[t.name]) {
      // Cloudflare takes at most 100 KB in one command, so a picture goes in piece by piece.
      const big = []; const r = row.map((x, i) => { if (!x || typeof x !== 'object' || x.b.length <= 60_000) return x; big.push([t.cols[i], x.b.slice(60_000)]); return { b: x.b.slice(0, 60_000) }; });
      const v = `(${[...r, ...t.omit.map(() => '')].map(val).join(',')})`; if (size + Buffer.byteLength(v) > 80_000 || some.length >= 400) flush(); some.push(v); size += Buffer.byteLength(v);
      if (big.length) flush();
      for (const [c, hex] of big) for (let i = 0; i < hex.length; i += 60_000) out.push(`UPDATE ${q(t.name)} SET ${q(c)} = CAST(${q(c)} || X'${hex.slice(i, i + 60_000)}' AS BLOB) WHERE rowid = (SELECT max(rowid) FROM ${q(t.name)});`);
    }
    flush();
  }
  out.push(...head.other.map((s) => s + ';'));
  return out.join('\n') + '\n';
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const [file, name] = process.argv.slice(2);
  if (!file || !name) { console.log('Give the backup file, then the name of a new empty database (or --check)'); process.exit(1); }
  const b = read(file), sql = toSql(b);
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:'); db.exec('BEGIN;' + sql + 'COMMIT;');
  const bad = db.prepare('PRAGMA foreign_key_check').all(); if (bad.length) throw new Error('Some records point to missing ones: ' + JSON.stringify(bad.slice(0, 3)));
  for (const [t, n] of Object.entries(b.counts)) if (db.prepare(`SELECT count(*) n FROM "${t}"`).get().n !== n) throw new Error('Table ' + t + ' did not restore');
  console.log(`Backup made ${b.head.made} is complete: ${Object.values(b.counts).reduce((x, y) => x + y, 0)} rows in ${b.head.tables.length} tables.`);
  if (name === '--check') process.exit(0);
  const wr = (...a) => execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', ...a], { env: { ...process.env, CI: '1' } }).toString();
  const ask = (cmd) => JSON.parse(wr('execute', name, '--remote', '--json', '--command', cmd))[0].results;
  if (ask(`SELECT count(*) n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'`)[0].n > 0) throw new Error(`${name} is not empty. Make a new one: npx wrangler d1 create ${name}-2`);
  const tmp = path.join(os.tmpdir(), `texpro-restore-${process.pid}.sql`);
  try { fs.writeFileSync(tmp, sql); wr('execute', name, '--remote', '--yes', '--file', tmp); } finally { fs.rmSync(tmp, { force: true }); }
  const now = ask('SELECT ' + Object.keys(b.counts).map((t) => `(SELECT count(*) FROM "${t}") "${t}"`).join(', '))[0];
  for (const [t, n] of Object.entries(b.counts)) if (now[t] !== n) throw new Error(`Table ${t}: ${now[t]} rows instead of ${n}`);
  console.log(`Restored into ${name}. Every table has the right number of rows.`);
}
