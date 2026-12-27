// Meta's official WhatsApp Business Platform (Cloud API). Nothing here drives a normal WhatsApp account.
import { type AppEnv, all, one, sameText, hex, sha256, stmt } from './lib';
import type { WaBox } from './vault';
import { templateLang } from '../shared/campaign';
import { charged, wrote } from './owners';

const VERSION = 'v27.0';
export class WaError extends Error { constructor(public code: number, public status: number, message: string) { super(message); } }

export async function graph(env: AppEnv, token: string, path: string, init: { method?: string; json?: unknown; raw?: Uint8Array; headers?: Record<string, string> } = {}): Promise<any> {
  // TEST_GRAPH exists only on test servers, where every message goes to a pretend WhatsApp.
  const r = await fetch(`${env.TEST_GRAPH ?? 'https://graph.facebook.com'}/${VERSION}/${path}`, {
    method: init.method ?? (init.json || init.raw ? 'POST' : 'GET'), headers: { authorization: `Bearer ${token}`, ...(init.json ? { 'content-type': 'application/json' } : {}), ...init.headers },
    body: init.json ? JSON.stringify(init.json) : (init.raw as any), signal: AbortSignal.timeout(20000),
  });
  const d: any = await r.json().catch(() => null);
  if (!r.ok || !d) throw new WaError(d?.error?.code ?? 0, r.status, String(d?.error?.error_user_msg ?? d?.error?.error_data?.details ?? d?.error?.message ?? `WhatsApp answered with an error (${r.status})`).slice(0, 300));
  return d;
}

export interface Spec { body: string; media_id: string | null; origin: string; /** Set for wording that is not a campaign. */ ready?: { category: 'utility'; components: unknown[] } }
/** The same wording always gets the same name, so Meta is asked to approve it only once. */
export async function templateFor(env: AppEnv, message: string, media: string | null, origin: string) {
  const body = message.trim().replace(/\r/g, '').replace(/[ \t]{4,}/g, '   ').replace(/\n{3,}/g, '\n\n').replaceAll('{name}', '{{name}}');
  const name = 'texpro_' + (await sha256(JSON.stringify([body, !!media, origin]))).slice(0, 24), spec: Spec = { body, media_id: media, origin };
  // A refused one gets a fresh look, because the person has pressed Send again.
  return { name, save: stmt(env, `INSERT INTO wa_templates (name, lang, state, spec) VALUES (?,?,'new',?) ON CONFLICT (name) DO UPDATE SET state = 'new', reason = '', checked_at = 0 WHERE state = 'rejected'`, name, templateLang(body), JSON.stringify(spec)) };
}

export async function advanceTemplate(env: AppEnv, box: WaBox, name: string) {
  const t = await one(env, 'SELECT * FROM wa_templates WHERE name = ?', name);
  if (!t || t.state === 'approved' || t.state === 'rejected') return;
  const put = (state: string, reason: string, category = '') => stmt(env, `UPDATE wa_templates SET state = ?, reason = ?, checked_at = ?, category = coalesce(nullif(?, ''), category) WHERE name = ?`, state, reason.slice(0, 300), Date.now(), String(category).toLowerCase(), name).run();
  const from = (s: string): string => (s === 'APPROVED' ? 'approved' : ['REJECTED', 'DISABLED', 'PAUSED', 'DELETED'].includes(s) ? 'rejected' : 'pending');
  try {
    const found = (await graph(env, box.token, `${box.wabaId}/message_templates?name=${name}&fields=name,status,category,rejected_reason`)).data?.find((x: any) => x.name === name);
    if (found) return void (await put(from(found.status), from(found.status) === 'rejected' ? `Meta did not approve this wording${found.rejected_reason && found.rejected_reason !== 'NONE' ? `: ${String(found.rejected_reason).toLowerCase().replace(/_/g, ' ')}` : ''}` : '', found.category));
    if (t.state === 'pending') return void (await put('pending', ''));
    const spec: Spec = JSON.parse(t.spec), components: any[] = [];
    if (spec.ready) {
      const r = await graph(env, box.token, `${box.wabaId}/message_templates`, { json: { name, language: t.lang, category: spec.ready.category, parameter_format: 'named', components: spec.ready.components } });
      return void (await put(from(r.status), from(r.status) === 'rejected' ? 'Meta did not approve this wording' : '', r.category));
    }
    if (spec.media_id) {
      const m = await one(env, 'SELECT mime, data FROM media WHERE id = ?', spec.media_id), bytes = bytesOf(m.data);
      const up = await graph(env, box.token, `${box.appId}/uploads?file_name=sample.jpg&file_length=${bytes.length}&file_type=${encodeURIComponent(m.mime)}`, { method: 'POST' });
      const h = await graph(env, box.token, up.id, { raw: bytes, headers: { authorization: `OAuth ${box.token}`, file_offset: '0' } });
      components.push({ type: 'header', format: 'image', example: { header_handle: [h.h] } });
    }
    components.push({ type: 'body', text: spec.body, ...(spec.body.includes('{{name}}') ? { example: { body_text_named_params: [{ param_name: 'name', example: 'Kamal' }] } } : {}) });
    components.push({ type: 'footer', text: 'To stop these messages, open the link and tap Stop' });
    components.push({ type: 'buttons', buttons: [{ type: 'url', text: 'See more', url: `${spec.origin}/c/{{1}}`, example: [`${spec.origin}/c/sample`] }] });
    const r = await graph(env, box.token, `${box.wabaId}/message_templates`, { json: { name, language: t.lang, category: 'marketing', parameter_format: 'named', components } });
    await put(from(r.status), from(r.status) === 'rejected' ? 'Meta did not approve this wording' : '');
  } catch (e) {
    const w = e instanceof WaError ? e : new WaError(0, 0, 'WhatsApp could not be reached');
    // A plain refusal of the wording will not get better by itself. Anything else is tried again.
    await put(w.status === 400 && w.code === 100 ? 'rejected' : t.state, w.message);
  }
}

export async function sendTemplate(env: AppEnv, box: WaBox, t: { name: string; lang: string; spec: string }, to: string, person: string, id: string, image: string | null): Promise<string> {
  const components: any[] = [];
  if (image) components.push({ type: 'header', parameters: [{ type: 'image', image: { link: image } }] });
  if (t.spec.includes('{{name}}')) components.push({ type: 'body', parameters: [{ type: 'text', parameter_name: 'name', text: (person.replace(/\s+/g, ' ').trim() || 'Customer').slice(0, 60) }] });
  components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: id }] });
  const r = await graph(env, box.token, `${box.phoneId}/messages`, { json: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template', template: { name: t.name, language: { code: t.lang }, components } } });
  return String(r.messages?.[0]?.id ?? '');
}
export function bytesOf(b64: string): Uint8Array {
  const f = (Uint8Array as any).fromBase64; if (f) return f.call(Uint8Array, b64);
  const s = atob(b64), o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i); return o;
}

/** Meta calls this address with delivery news and replies. Only messages signed with the app's own secret are believed. */
export async function hook(env: AppEnv, req: Request, url: URL, open: () => Promise<WaBox | null>): Promise<Response> {
  const box = await open();
  if (!box) return new Response('Not set up', { status: 404 });
  if (req.method === 'GET') return url.searchParams.get('hub.mode') === 'subscribe' && sameText(url.searchParams.get('hub.verify_token') ?? '', box.verify) ? new Response(url.searchParams.get('hub.challenge') ?? '') : new Response('No', { status: 403 });
  const body = await req.arrayBuffer();
  if (body.byteLength > 1_000_000) return new Response('Too large', { status: 413 });
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(box.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  if (!box.secret || !sameText(req.headers.get('x-hub-signature-256') ?? '', 'sha256=' + hex(await crypto.subtle.sign('HMAC', k, body)))) return new Response('No', { status: 403 });
  let data: any; try { data = JSON.parse(new TextDecoder().decode(body)); } catch { return new Response('No', { status: 400 }); }
  const list: D1PreparedStatement[] = [];
  for (const v of (data.entry ?? []).flatMap((e: any) => e.changes ?? []).map((c: any) => c.value ?? {})) {
    for (const s of v.statuses ?? []) {
      if (s.pricing?.billable === true || s.pricing?.type === 'regular') list.push(charged(env, String(s.id)));
      const before = { sent: "'sending'", delivered: "'sending','sent'", read: "'sending','sent','delivered'", failed: "'sending','sent'" }[s.status as string], code = s.errors?.[0]?.code;
      if (!before) continue;
      list.push(stmt(env, `UPDATE campaign_sends SET status = ?, error = ? WHERE provider_id = ? AND status IN (${before})`, s.status, s.status === 'failed' ? String(s.errors?.[0]?.error_data?.details ?? s.errors?.[0]?.title ?? 'Not delivered').slice(0, 300) : '', String(s.id)));
      list.push(stmt(env, `UPDATE alert_sends SET status = ?, error = ? WHERE provider_id = ? AND status IN (${before})`, s.status, s.status === 'failed' ? String(s.errors?.[0]?.error_data?.details ?? s.errors?.[0]?.title ?? 'Not delivered').slice(0, 300) : '', String(s.id)));
      if (code === 131050) list.push(stmt(env, `INSERT INTO opt_outs (address, how) SELECT address, 'person' FROM campaign_sends WHERE provider_id = ? ON CONFLICT DO NOTHING`, String(s.id)));
    }
    for (const m of v.messages ?? []) {
      if (/^\d{9,15}$/.test(String(m.from))) list.push(wrote(env, String(m.from), Number(m.timestamp) * 1000 || Date.now()));
      const t = String(m.text?.body ?? m.button?.text ?? '').trim();
      if (/^(stop|unsubscribe|stop (all|offers|messages)|නවත්වන්න|நிறுத்து)[.!]*$/iu.test(t) && /^\d{9,15}$/.test(String(m.from))) list.push(stmt(env, `INSERT INTO opt_outs (address, how) VALUES (?,'person') ON CONFLICT DO NOTHING`, String(m.from)));
    }
  }
  if (list.length) await env.DB.batch(list.slice(0, 200));
  return new Response('ok');
}
export const pendingTemplates = (env: AppEnv, before: number) => all<{ name: string }>(env, `SELECT DISTINCT t.name FROM wa_templates t WHERE t.state IN ('new','pending') AND t.checked_at < ? AND (EXISTS (SELECT 1 FROM campaigns c WHERE c.wa_template = t.name AND c.status = 'scheduled') OR EXISTS (SELECT 1 FROM campaign_runs r WHERE r.wa_template = t.name AND r.status = 'sending')) LIMIT 2`, before);
