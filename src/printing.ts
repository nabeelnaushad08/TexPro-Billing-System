// Printing from any phone or tablet through a computer that has the system open. A computer that offers to print keeps one
// quiet connection here, and a print goes straight through it. Nothing is stored and nothing is asked again and again:
// the connection sleeps for free between prints, and the database is read only to see who is signed in.
import { DurableObject } from 'cloudflare:workers';
import { type AppEnv, type Ctx, HttpError, id, int, one, random, sha256, str } from './lib';

interface Station { id: string; name: string; session: string; at: number }
const seen = (ws: WebSocket) => ws.deserializeAttachment() as Station;

export class PrintRelay extends DurableObject<AppEnv> {
  private waiting = new Map<string, () => void>();
  constructor(ctx: DurableObjectState, env: AppEnv) { super(ctx, env); ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); }
  async fetch(req: Request): Promise<Response> {
    const s = JSON.parse(decodeURIComponent(req.headers.get('x-station')!)) as Station;
    // The same computer in a second window must not print everything twice.
    for (const old of this.ctx.getWebSockets(s.id)) old.close(4001, 'Opened again');
    const { 0: theirs, 1: ours } = new WebSocketPair();
    this.ctx.acceptWebSocket(ours, [s.id]); ours.serializeAttachment(s);
    return new Response(null, { status: 101, webSocket: theirs });
  }
  /** A computer that was switched off without saying so stops answering, and is left out after three minutes. */
  private live(tag?: string) { return this.ctx.getWebSockets(tag).filter((w) => w.readyState === WebSocket.OPEN && Date.now() - Math.max(seen(w).at, this.ctx.getWebSocketAutoResponseTimestamp(w)?.getTime() ?? 0) < 180_000); }
  async stations() { return this.live().map((w) => ({ id: seen(w).id, name: seen(w).name })); }
  async session(to: string) { const w = this.live(to)[0]; return w ? seen(w).session : null; }
  async drop(to: string) { for (const w of this.ctx.getWebSockets(to)) w.close(4003, 'Signed out'); }
  /** Waits for the computer to say it has the print. */
  async send(to: string, job: { key: string }): Promise<'ok' | 'gone' | 'silent'> {
    const w = this.live(to)[0]; if (!w) return 'gone';
    return new Promise((done) => {
      const t = setTimeout(() => { this.waiting.delete(job.key); done('silent'); }, 12_000);
      this.waiting.set(job.key, () => { clearTimeout(t); this.waiting.delete(job.key); done('ok'); });
      try { w.send(JSON.stringify(job)); } catch { clearTimeout(t); this.waiting.delete(job.key); done('gone'); }
    });
  }
  async webSocketMessage(_: WebSocket, m: string | ArrayBuffer) { if (typeof m === 'string') this.waiting.get(m)?.(); }
  async webSocketClose(w: WebSocket, code: number) { try { w.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* closed already */ } }
}
const relay = (env: AppEnv) => env.PRINT_RELAY.get(env.PRINT_RELAY.idFromName('company'));

export async function openStation(c: Ctx): Promise<Response> {
  if (c.req.headers.get('upgrade') !== 'websocket' || c.req.headers.get('origin') !== c.url.origin) throw new HttpError(403, 'Request refused');
  const token = /[0-9a-f]{64}/.exec(c.req.headers.get('cookie') ?? '')![0];
  const s: Station = { id: id(c.url.searchParams.get('id')), name: str(c.url.searchParams.get('name'), 'Name', 40, true), session: await sha256(token), at: Date.now() };
  return relay(c.env).fetch('https://relay/', { headers: { upgrade: 'websocket', 'x-station': encodeURIComponent(JSON.stringify(s)) } });
}
export const stations = (c: Ctx) => relay(c.env).stations();
export async function sendPrint(c: Ctx) {
  const to = id(c.body.to), html = str(c.body.html, 'Print', 900_000, true), size = str(c.body.size, 'Paper', 30, true), title = str(c.body.title, 'Name', 200);
  const r = relay(c.env), session = await r.session(to), away = () => new HttpError(409, 'That computer is not ready to print. Open TexPro on it, then print again.');
  if (!session) throw away();
  // Someone who was signed out since must not go on receiving bills.
  if (!(await one(c.env, 'SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1', session, Date.now()))) { await r.drop(to); throw away(); }
  const got = await r.send(to, { key: random(8), html, size, title, copies: int(c.body.copies, 'Copies', 1, 5), from: c.user.name } as { key: string });
  if (got === 'gone') throw away();
  if (got === 'silent') throw new HttpError(504, 'That computer did not answer. Look whether it printed before you press Print again.');
  return { ok: true };
}
