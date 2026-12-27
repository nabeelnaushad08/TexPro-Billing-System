// The weekly backup. It runs as a Workflow: many small steps, each retried by itself, so a slow moment or a
// large database cannot stop it. The copy is kept in KV (outside the database) and sent to Google Drive.
//
// The file is gzip. Inside, every line is JSON: a header with the table definitions, then {"t":"name"} followed by
// one line per row, then {"end":true,"rows":{...}}. scripts/restore.mjs turns it back into a database.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { type AppEnv, type Ctx, HttpError, all, audit, id, joined, one, ownerOnly, stmt } from './lib';
import { type Account, accounts, chunkUpload, finishUpload, openUpload } from './gdrive';
import { today } from '../shared/calc';

// Sign-ins and phone addresses are of no use in a restored copy, and the ready-made totals are worked out again from the records. New tables are picked up without any change here.
const NO_ROWS = new Set(['sessions', 'login_attempts', 'push_subs', 'backups', 'customer_sums', 'stock_levels', 'kept']);
const NO_COLS: Record<string, string[]> = { users: ['salt', 'hash'] };
const PART = 250_000, KEEP = 8, CHUNK = 4 * 262_144;
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
const key = (bid: string, n: number) => `backup/${bid}/${String(n).padStart(5, '0')}`;

interface Table { name: string; sql: string; cols: string[]; omit: string[]; rows: boolean }
interface Part { size: number; lines: number }
interface Row { id: string; started_at: string; finished_at: string | null; status: string; made_by: string; rows: number; parts: string; drive: string; error: string }

export async function plan(env: AppEnv): Promise<{ tables: Table[]; other: string[] }> {
  const list = await all<{ type: string; name: string; sql: string }>(env, `SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY rowid`);
  const found = list.filter((x) => x.type === 'table');
  const cols = await env.DB.batch<{ name: string }>(found.map((t) => env.DB.prepare(`SELECT name FROM pragma_table_info(?) ORDER BY cid`).bind(t.name)));
  return {
    tables: found.map((t, i) => {
      const omit = NO_COLS[t.name] ?? [];
      return { name: t.name, sql: t.sql, cols: cols[i].results.map((c) => c.name).filter((c) => !omit.includes(c)), omit, rows: !NO_ROWS.has(t.name) };
    }),
    other: list.filter((x) => x.type !== 'table').map((x) => x.sql),
  };
}

/** One value as JSON. Pictures and other files become {"b":"hex"}. */
const asJson = (c: string) => `CASE typeof(${c}) WHEN 'blob' THEN '{"b":"' || hex(${c}) || '"}' ELSE json_quote(${c}) END`;
/**
 * The next rows of a table as ready-made text. The database writes the JSON, so this server hardly works.
 * Every row looked at counts towards Cloudflare's daily limit, so rows are normally taken straight away, `take` at a time.
 * Only a table with pictures first chooses its rows by their size, so that a few are taken at a time.
 */
export async function readRows(env: AppEnv, t: Table, after: number, room: number, take: number): Promise<{ last: number | null; n: number; text: string | null; done: boolean }> {
  const secret = t.name === 'settings' ? ` AND key NOT LIKE '\\_%' ESCAPE '\\'` : '', c = t.cols.map((x) => 't.' + q(x));
  type Got = { last: number | null; n: number; text: string | null };
  if (!/\bBLOB\b/i.test(t.sql)) {
    for (let k = take; ; k = Math.ceil(k / 5)) {
      try {
        const x = (await one<Got>(env, `SELECT max(r) last, count(*) n, group_concat(j, char(10)) text FROM (SELECT t.rowid r, '[' || ${joined(c.map(asJson), " || ',' || ")} || ']' j FROM ${q(t.name)} t WHERE t.rowid > ?1${secret} ORDER BY t.rowid LIMIT ?2)`, after, k))!;
        return { ...x, done: x.n < k };
      } catch (e) { if (k === 1) throw e; } // very long rows: fewer at a time
    }
  }
  const x = (await one<Got>(env, `
    WITH sized AS (SELECT t.rowid r, ${joined(c.map((x) => `coalesce(length(${x}) * CASE typeof(${x}) WHEN 'blob' THEN 2 ELSE 1 END, 0) + 5`), ' + ')} size FROM ${q(t.name)} t WHERE t.rowid > ?1${secret} ORDER BY t.rowid LIMIT 40),
      chosen AS (SELECT r FROM (SELECT r, sum(size) OVER (ORDER BY r) - size before FROM sized) WHERE before < ?2)
    SELECT max(r) last, count(*) n, group_concat(j, char(10)) text FROM (SELECT p.r, '[' || ${joined(c.map(asJson), " || ',' || ")} || ']' j FROM chosen p CROSS JOIN ${q(t.name)} t ON t.rowid = p.r ORDER BY p.r)`, after, room))!;
  return { ...x, done: !x.n };
}

const gzip = async (text: string) => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
const gunzip = (b: ArrayBuffer) => new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
const lastChange = async (env: AppEnv) => (await one<{ n: number }>(env, 'SELECT coalesce(max(id), 0) n FROM audit'))!.n;

export class BackupJob extends WorkflowEntrypoint<AppEnv, { id: string }> {
  async run(event: Readonly<WorkflowEvent<{ id: string }>>, step: WorkflowStep) {
    const env = this.env, bid = event.payload.id;
    const often = { retries: { limit: 5, delay: '10 seconds' as const, backoff: 'exponential' as const }, timeout: '5 minutes' as const };
    const drive = { ...often, retries: { ...often.retries, limit: 3, delay: env.GOOGLE_TEST ? '1 second' as const : '20 seconds' as const } };
    const go = <T extends Rpc.Serializable<T>>(name: string, f: () => Promise<T>) => step.do(name, name.startsWith('drive ') ? drive : often, f);
    try {
      let parts: Part[] = [], rows: Record<string, number> = {};
      for (let attempt = 1; ; attempt++) {
        const { mark, tables, other } = await go(`plan ${attempt}`, async () => ({ mark: await lastChange(env), ...(await plan(env)) }));
        parts = []; rows = {};
        const write = async (lines: string[]) => {
          const n = parts.length;
          const text = lines.join('\n') + '\n', z = await gzip(text);
          await env.BACKUPS.put(key(bid, n), z);
          return { size: z.length, lines: text.split('\n').length - 1 };
        };
        parts.push(await go(`${attempt} header`, () => write([JSON.stringify({ format: 1, made: new Date().toISOString(), tables, other })])));
        const todo = tables.filter((t) => t.rows);
        for (let t = 0, after = -1; t < todo.length;) {
          const from = { t, after };
          const r = await go(`${attempt} part ${parts.length}`, async () => {
            const out: string[] = [], got: Record<string, number> = {};
            let { t, after } = from, room = PART, take = 200;
            while (t < todo.length && room > 0) {
              const x = await readRows(env, todo[t], after, room, take);
              if (after < 0) out.push(JSON.stringify({ t: todo[t].name }));
              if (x.n) { out.push(x.text!); got[todo[t].name] = (got[todo[t].name] ?? 0) + x.n; room -= x.text!.length; after = x.last!; take = Math.max(20, Math.min(2000, Math.ceil(Math.max(room, 0) / (x.text!.length / x.n)))); }
              if (x.done) { t++; after = -1; take = 200; }
            }
            return { ...(await write(out)), t, after, got };
          });
          parts.push({ size: r.size, lines: r.lines });
          for (const [k, n] of Object.entries(r.got)) rows[k] = (rows[k] ?? 0) + n;
          t = r.t; after = r.after;
        }
        parts.push(await go(`${attempt} end`, () => write([JSON.stringify({ end: true, rows })])));
        // Somebody saved something while it was being copied: start again, so the copy is of one moment.
        if (attempt >= 3 || (await go(`${attempt} unchanged`, () => lastChange(env))) === mark) break;
      }
      // Read the copy back before trusting it.
      for (const [n, p] of parts.entries()) await go(`check ${n}`, async () => {
        const b = await env.BACKUPS.get(key(bid, n), 'arrayBuffer');
        if (!b || b.byteLength !== p.size || (await gunzip(b)).split('\n').length - 1 !== p.lines) throw new Error('The copy could not be read back');
        return true;
      });
      const total = Object.values(rows).reduce((a, b) => a + b, 0), size = parts.reduce((a, p) => a + p.size, 0);
      await go('saved', async () => { await stmt(env, 'UPDATE backups SET rows = ?, parts = ? WHERE id = ?', total, JSON.stringify(parts.map((p) => p.size)), bid).run(); return true; });

      const sent: { email: string; ok: boolean; link?: string; error?: string }[] = [];
      for (const a of await go('drives', async () => (await accounts(env)).map((x) => ({ id: x.id, email: x.email })))) {
        try {
          const url = await go(`drive ${a.id} open`, () => openUpload(env, a.id, fileName(bid), size));
          let done: { id: string; link: string } | null = null;
          for (let at = 0; at < size; at += CHUNK) done = await go(`drive ${a.id} from ${at}`, async () => chunkUpload(url, await slice(env, bid, parts.map((p) => p.size), at, Math.min(size, at + CHUNK)), at, size));
          if (!done) throw new Error('Google Drive did not confirm the file');
          await go(`drive ${a.id} tidy`, async () => { await finishUpload(env, a.id); return true; });
          sent.push({ email: a.email, ok: true, link: done.link });
        } catch (e) { sent.push({ email: a.email, ok: false, error: String((e as Error).message ?? e).slice(0, 300) }); }
      }
      await go('finish', async () => {
        await stmt(env, `UPDATE backups SET status = ?, finished_at = ?, drive = ? WHERE id = ?`, sent.some((x) => !x.ok) ? 'partial' : 'ok', new Date().toISOString(), JSON.stringify(sent), bid).run();
        return true;
      });
      await go('tidy', async () => {
        const old = await all<Row>(env, `SELECT id, parts FROM backups WHERE status IN ('ok','partial') AND parts <> '[]' ORDER BY started_at DESC LIMIT 20 OFFSET ${KEEP}`);
        for (const o of old) {
          await Promise.all((JSON.parse(o.parts) as number[]).map((_, n) => env.BACKUPS.delete(key(o.id, n))));
          await stmt(env, `UPDATE backups SET parts = '[]' WHERE id = ?`, o.id).run();
        }
        return old.length;
      });
    } catch (e) {
      console.error('Backup failed', e);
      await go('failed', async () => { await stmt(env, `UPDATE backups SET status = 'failed', finished_at = ?, error = ? WHERE id = ?`, new Date().toISOString(), String((e as Error).message ?? e).slice(0, 300), bid).run(); return true; });
    }
  }
}

const fileName = (bid: string) => `TexPro backup ${bid.slice(0, 10)} ${bid.slice(11, 15)}.json.gz`;
/** Bytes from..to of the finished file, which is stored in parts. */
async function slice(env: AppEnv, bid: string, sizes: number[], from: number, to: number): Promise<Uint8Array> {
  const out = new Uint8Array(to - from);
  for (let n = 0, at = 0; n < sizes.length; at += sizes[n++]) {
    if (at >= to || at + sizes[n] <= from) continue;
    const b = await env.BACKUPS.get(key(bid, n), 'arrayBuffer');
    if (b?.byteLength !== sizes[n]) throw new Error('Part of the copy is missing');
    const a = Math.max(from, at), z = Math.min(to, at + sizes[n]);
    out.set(new Uint8Array(b, a - at, z - a), a - from);
  }
  return out;
}

export async function startBackup(env: AppEnv, by: string, note?: D1PreparedStatement): Promise<string> {
  const now = new Date(), bid = `${today()}-${new Date(now.getTime() + 5.5 * 36e5).toISOString().slice(11, 16).replace(':', '')}-${crypto.randomUUID().slice(0, 6)}`;
  // A run that has not finished in an hour is dead; it must not block the next one.
  await stmt(env, `UPDATE backups SET status = 'failed', error = 'Stopped before it finished' WHERE status = 'running' AND started_at < ?`, new Date(now.getTime() - 36e5).toISOString()).run();
  const r = await stmt(env, `INSERT INTO backups (id, started_at, status, made_by) SELECT ?, ?, 'running', ? WHERE NOT EXISTS (SELECT 1 FROM backups WHERE status = 'running')`, bid, now.toISOString(), by).run();
  if (!r.meta.changes) throw new HttpError(409, 'A backup is already being made. It will be ready in a minute.');
  // Noted in the history before the copying starts, so the note itself does not count as a change during it.
  if (note) await note.run();
  try { await env.BACKUP_JOB.create({ id: bid, params: { id: bid } }); } catch (e) {
    await stmt(env, `UPDATE backups SET status = 'failed', error = 'Could not start' WHERE id = ?`, bid).run();
    throw e;
  }
  return bid;
}
const lastGood = (env: AppEnv) => one<{ started_at: string }>(env, `SELECT started_at FROM backups WHERE status IN ('ok','partial') ORDER BY started_at DESC LIMIT 1`);
/** Each morning: if the weekly backup was missed or failed, make it now. */
export async function catchUp(env: AppEnv) {
  const last = await lastGood(env);
  if (!last || Date.now() - Date.parse(last.started_at) > 7.5 * 864e5) await startBackup(env, 'Automatic').catch((e) => { if (!(e instanceof HttpError)) throw e; });
}
/** Something to tell the owner, or null when all is well. */
export async function backupTrouble(env: AppEnv): Promise<string | null> {
  const [last, newest] = await Promise.all([lastGood(env), one<{ status: string; drive: string }>(env, `SELECT status, drive FROM backups WHERE status <> 'running' ORDER BY started_at DESC LIMIT 1`)]);
  if (!newest) return null;
  if (!last || Date.now() - Date.parse(last.started_at) > 9 * 864e5) return 'No backup has worked in the last 9 days';
  if (newest.status === 'partial') return `The last backup did not reach Google Drive (${(JSON.parse(newest.drive) as { ok: boolean; email: string }[]).filter((x) => !x.ok).map((x) => x.email).join(', ')})`;
  return null;
}

export async function listBackups(c: Ctx) {
  ownerOnly(c);
  const [list, drives] = await Promise.all([all<Row>(c.env, 'SELECT * FROM backups ORDER BY started_at DESC LIMIT 15'), accounts(c.env)]);
  return {
    list: list.map((b) => { const p = JSON.parse(b.parts) as number[]; return { ...b, parts: undefined, size: p.reduce((a, x) => a + x, 0), file: p.length > 0 && b.status !== 'running', drive: JSON.parse(b.drive) }; }),
    drives: drives.map((d: Account) => ({ id: d.id, email: d.email })),
  };
}
export async function makeBackup(c: Ctx) {
  ownerOnly(c);
  return { id: await startBackup(c.env, c.user.name, audit(c, 'Made a backup', '')) };
}
export async function downloadBackup(c: Ctx) {
  ownerOnly(c);
  const bid = id(c.params[0]), b = await one<Row>(c.env, `SELECT * FROM backups WHERE id = ? AND status <> 'running'`, bid), sizes: number[] = b ? JSON.parse(b.parts) : [];
  if (!sizes.length) throw new HttpError(404, 'That backup is no longer kept here');
  await audit(c, 'Downloaded a backup', bid).run();
  let n = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(ctl) {
      const x = await c.env.BACKUPS.get(key(bid, n), 'arrayBuffer');
      if (!x) return ctl.error(new Error('Part of the copy is missing'));
      ctl.enqueue(new Uint8Array(x));
      if (++n >= sizes.length) ctl.close();
    },
  });
  return new Response(body, { headers: { 'content-type': 'application/gzip', 'content-disposition': `attachment; filename="${fileName(bid)}"` } });
}
