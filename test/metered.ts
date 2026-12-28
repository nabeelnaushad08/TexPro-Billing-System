// The real server with a meter on its database, for test/usage.mjs. Every answer says how many rows it read and wrote,
// counted by the database itself in the same way as Cloudflare counts them for the daily limit. Never deployed.
import worker from '../src/index';
import { BackupJob as Job } from '../src/index';

function metered(env: any) {
  const used = { read: 0, written: 0, by: {} as Record<string, number[]> };
  const count = (sql: string, m: any) => { used.read += m.rows_read ?? 0; used.written += m.rows_written ?? 0; const x = (used.by[sql.replace(/\s+/g, ' ').slice(0, 110)] ??= [0, 0]); x[0] += m.rows_read ?? 0; x[1] += m.rows_written ?? 0; };
  const wrap = (sql: string, st: any): any => ({
    st, sql, bind: (...a: any[]) => wrap(sql, st.bind(...a)),
    all: async () => { const r = await st.all(); count(sql, r.meta); return r; },
    run: async () => { const r = await st.run(); count(sql, r.meta); return r; },
    first: async () => { const r = await st.all(); count(sql, r.meta); return r.results[0] ?? null; },
  });
  const DB = { prepare: (sql: string) => wrap(sql, env.DB.prepare(sql)), batch: async (l: any[]) => { const r = await env.DB.batch(l.map((x) => x.st)); r.forEach((x: any, i: number) => count(l[i].sql, x.meta)); return r; } };
  return { env: { ...env, DB }, used };
}
export { PrintRelay } from '../src/index';
/** The weekly backup, counted in the same way. What it used is left beside the copy. */
export class BackupJob extends Job {
  meter: { read: number; written: number };
  constructor(ctx: any, env: any) { const m = metered(env); super(ctx, m.env); this.meter = m.used; }
  async run(e: any, s: any) { await super.run(e, s); await this.env.BACKUPS.put('meter', JSON.stringify([this.meter.read, this.meter.written])); }
}
export default {
  async fetch(req: Request, env: any, ctx: any) {
    const m = metered(env), q = new URL(req.url).searchParams, cron = q.get('cron');
    if (q.has('meter')) return new Response(await env.BACKUPS.get('meter'));
    let r: Response;
    if (cron) { const wait: Promise<unknown>[] = []; await (worker as any).scheduled({ cron, scheduledTime: Number(q.get('at') ?? 60e3) }, m.env, { waitUntil: (p: Promise<unknown>) => wait.push(p) }); await Promise.all(wait); r = new Response('ok'); } else { r = await (worker as any).fetch(req, m.env, ctx); }
    const body = [204, 304].includes(r.status) ? null : await r.arrayBuffer(); // waits until everything is counted
    r = new Response(body, r);
    r.headers.set('x-rows', JSON.stringify([m.used.read, m.used.written]));
    if (req.headers.has('x-why')) r.headers.set('x-by', encodeURIComponent(JSON.stringify(Object.entries(m.used.by).sort((a, b) => b[1][0] + b[1][1] * 50 - a[1][0] - a[1][1] * 50).slice(0, 5))));
    return r;
  },
};
