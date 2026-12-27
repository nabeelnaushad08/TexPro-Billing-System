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
  return { head, rows, counts: Object.fromEntries(Object.entries(rows).filter(([t]) => t !== 'stock_levels').map(([t, r]) => [t, r.length])) };
}
/** Tables that others point to come first. */
function inOrder(tables) {
  const out = [], names = new Set(tables.map((t) => t.name)), seen = new Set();
  const add = (t) => { if (seen.has(t.name)) return; seen.add(t.name); for (const m of t.sql.matchAll(/REFERENCES\s+["`[]?(\w+)/gi)) if (names.has(m[1])) add(tables.find((x) => x.name === m[1])); out.push(t); };
  tables.forEach(add); return out;
}
export const toSql = (b) => toCommands(b).join('\n') + '\n';
export function toCommands({ head, rows }) {
  const q = (s) => `"${s.replace(/"/g, '""')}"`, val = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : typeof v === 'object' ? `X'${v.b}'` : `'${String(v).replace(/'/g, "''")}'`);
  const out = ['PRAGMA defer_foreign_keys = true;'];
  for (const t of inOrder(head.tables)) {
    out.push(t.sql + ';');
    const start = `INSERT INTO ${q(t.name)} (${[...t.cols, ...t.omit].map(q).join(', ')}) VALUES\n`; let some = [], size = 0;
    const flush = () => { if (some.length) out.push(start + some.join(',\n') + ';'); some = []; size = 0; };
    for (const row of rows[t.name]) {
      // Cloudflare takes at most 100 KB in one command, so a picture or a very long text goes in piece by piece.
      const big = [], r = row.map((x, i) => {
        const text = typeof x === 'string', all = text ? x : x?.b; if (typeof all !== 'string' || all.length <= 4000) return x;
        const bits = all.match(text ? /[^]{1,20000}(?![\uDC00-\uDFFF])/g : /.{1,60000}/g); big.push([t.cols[i], bits, text]); return text ? '' : { b: '' };
      });
      const v = `(${[...r, ...t.omit.map(() => '')].map(val).join(',')})`; if (size + Buffer.byteLength(v) > 80_000 || some.length >= 400) flush(); some.push(v); size += Buffer.byteLength(v);
      if (big.length) flush();
      for (const [c, bits, text] of big) for (const x of bits) out.push(`UPDATE ${q(t.name)} SET ${q(c)} = ${text ? `${q(c)} || ${val(x)}` : `CAST(${q(c)} || X'${x}' AS BLOB)`} WHERE rowid = (SELECT max(rowid) FROM ${q(t.name)});`);
    }
    flush();
  }
  // The stock levels are not in the backup: they are always the sum of the moves, so they are worked out again.
  if (head.tables.some((t) => t.name === 'stock_levels')) out.push(`INSERT INTO stock_levels (product_id, row_id, col_id, pcs, counted_at) SELECT product_id, r, c, sum(pcs), max(at) FROM (SELECT product_id, row_id r, col_id c, pcs, NULL at FROM stock_moves UNION ALL SELECT product_id, row_id, col_id, 0, at FROM stock_counts) GROUP BY 1, 2, 3;`);
  out.push(...head.other.map((s) => s + ';'));
  return out;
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
  const wr = (...a) => { try { return execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', ...a], { env: { ...process.env, CI: '1' } }).toString(); } catch (e) { throw new Error(`Cloudflare said no: ${e.stdout} ${e.stderr}`.slice(0, 2000)); } };
  const ask = (cmd) => JSON.parse(wr('execute', name, '--remote', '--json', '--command', cmd))[0].results;
  if (ask(`SELECT count(*) n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'`)[0].n > 0) throw new Error(`${name} is not empty. Make a new one: npx wrangler d1 create ${name}-2`);
  const tmp = path.join(os.tmpdir(), `texpro-restore-${process.pid}.sql`);
  // Cloudflare stops a very long import, so it goes in steps of about 5 MB.
  const steps = []; let size = Infinity;
  for (const cmd of toCommands(b)) { if (size > 5e6) { steps.push([]); size = 0; } steps.at(-1).push(cmd); size += cmd.length; }
  try { for (const [i, s] of steps.entries()) { console.log(`Step ${i + 1} of ${steps.length}`); fs.writeFileSync(tmp, 'PRAGMA defer_foreign_keys = true;\n' + s.join('\n') + '\n'); wr('execute', name, '--remote', '--yes', '--file', tmp); } } finally { fs.rmSync(tmp, { force: true }); }
  const now = ask('SELECT ' + Object.keys(b.counts).map((t) => `(SELECT count(*) FROM "${t}") "${t}"`).join(', '))[0];
  for (const [t, n] of Object.entries(b.counts)) if (now[t] !== n) throw new Error(`Table ${t}: ${now[t]} rows instead of ${n}`);
  console.log(`Restored into ${name}. Every table has the right number of rows.`);
}
