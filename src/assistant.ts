// The voice assistant's server half. It only turns a sentence into a command and finds record numbers.
// The browser then carries the command out through the same addresses as the screens, so a person can never
// do more by voice than their own sign-in allows. No business records are sent to the AI, only the sentence.
import Anthropic from '@anthropic-ai/sdk';
import { type AppEnv, type Ctx, HttpError, all, audit, can, id, need, one, oneOf, ownerOnly, stmt, str } from './lib';
import { type Action, PROMPT, SCHEMA, cleanAction, quickParse } from '../shared/assistant';
import { today } from '../shared/calc';

const claudeKey = async (env: AppEnv) => (await one<{ value: string }>(env, `SELECT value FROM settings WHERE key = '_claude'`))?.value ?? '';
const firstJson = (t: string) => { try { return JSON.parse(/\{[^{}]*\}/.exec(t)?.[0] ?? ''); } catch { return null; } };

async function askClaude(env: AppEnv, apiKey: string, text: string): Promise<Action> {
  const ai = new Anthropic({ apiKey, baseURL: env.CLAUDE_TEST, timeout: 8000, maxRetries: 1 });
  const r = await ai.messages.create({
    model: 'claude-haiku-5-5', max_tokens: 1500, system: PROMPT(today()), messages: [{ role: 'user', content: text }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
  });
  if (r.stop_reason !== 'end_turn') throw new Error('Claude stopped: ' + r.stop_reason);
  return cleanAction(firstJson(r.content.map((b) => (b.type === 'text' ? b.text : '')).join('')));
}
// Free models that run at Cloudflare. The second is asked only when the first does not answer.
const MODELS = ['@cf/zai-org/glm-4.7-flash', '@cf/meta/llama-3.3-70b-instruct-fp8-fast'];
async function askFree(env: AppEnv, text: string): Promise<Action> {
  let last: unknown;
  for (const model of MODELS) {
    try {
      const run = env.AI.run(model as any, { messages: [{ role: 'system', content: PROMPT(today()) }, { role: 'user', content: text }], max_tokens: 400, temperature: 0, chat_template_kwargs: { enable_thinking: false } } as any) as Promise<any>;
      const r = await Promise.race([run, new Promise<never>((_, no) => setTimeout(() => no(new Error('Too slow')), 7000))]);
      const out = r?.choices?.[0]?.message?.content ?? r?.response, v = typeof out === 'string' ? firstJson(out) : out;
      if (v) return cleanAction(v);
      last = new Error('No command in the answer');
    } catch (e) { last = e; }
  }
  throw last;
}

export async function understand(c: Ctx) {
  const text = str(c.body.text, 'What you said', 300, true), quick = quickParse(text);
  if (quick) return quick;
  const apiKey = await claudeKey(c.env);
  if (apiKey) try { return await askClaude(c.env, apiKey, text); } catch (e) {
    console.error('Claude did not answer', e instanceof Anthropic.APIError ? e.status : String(e));
  }
  try { return await askFree(c.env, text); } catch (e) {
    console.error('AI did not answer', String(e));
    throw new HttpError(503, 'I could not work that out just now. Try simple words, like "open bills" or "check order 12".');
  }
}

/** For browsers that cannot turn speech into text themselves. */
export async function hear(c: Ctx) {
  const audio = str(c.body.audio, 'Recording', 1_500_000, true);
  try {
    const r = (await c.env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio, language: 'en', initial_prompt: 'TexPro. Open bills. Check order 12. Cheque. Senorita. Apsara.' } as any)) as { text?: string };
    return { text: (r.text ?? '').trim() };
  } catch (e) { console.error('Listening failed', String(e)); throw new HttpError(503, 'I could not hear that just now. Type it instead, or try again.'); }
}

/** Finds an order, bill or cheque from a spoken number ("12" is ORD-0012), or the latest one. */
export async function find(c: Ctx) {
  const p = c.url.searchParams, kind = oneOf(p.get('kind'), ['order', 'bill', 'cheque'] as const, 'Kind'), ref = str(p.get('ref'), 'Number', 40, true);
  const party = p.get('party') ? id(p.get('party'), 'Customer') : null, latest = ref === 'latest', n = ref.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (!latest && !n) throw new HttpError(400, 'Number is not valid');
  if (kind === 'order') need(c, 'orders.view', 'buying.view'); else if (kind === 'bill') need(c, 'bills.view'); else need(c, 'payments.view', 'suppliers.money');
  // Someone who may see only one side (customers or suppliers) finds only that side.
  const side = (col: string, a: string, seesA: boolean, seesB: boolean) => (seesA && seesB ? '1=1' : `${col} ${seesA ? '=' : '<>'} '${a}'`);
  const orders = side('o.kind', 'customer', can(c, 'orders.view'), can(c, 'buying.view')), cheques = side('o.direction', 'in', can(c, 'payments.view'), can(c, 'suppliers.money'));
  const part = kind === 'order'
    ? { from: `orders o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN suppliers s ON s.id = o.supplier_id`, cols: `o.id, o.number, coalesce(c.name, s.name) name, o.date, o.kind`, no: 'o.number', who: 'o.customer_id', only: `${orders} AND ` + (latest ? `o.status <> 'cancelled' AND o.kind = '${can(c, 'orders.view') ? 'customer' : 'supplier'}'` : '1=1') }
    : kind === 'bill'
      ? { from: 'invoices o JOIN customers c ON c.id = o.customer_id', cols: 'o.id, o.number, c.name, o.date', no: 'o.number', who: 'o.customer_id', only: latest ? 'o.void = 0' : '1=1' }
      : { from: 'payments o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN suppliers s ON s.id = o.supplier_id', cols: `o.id, o.cheque_no number, coalesce(c.name, s.name) name, o.cheque_date date, o.cheque_status status, o.amount_cents, o.direction`, no: 'o.cheque_no', who: 'coalesce(o.customer_id, o.supplier_id)', only: `o.method = 'cheque' AND o.void = 0 AND ${cheques}` };
  const rows = await all(c.env, `SELECT ${part.cols} FROM ${part.from} WHERE ${part.only} AND (?1 IS NULL OR ${part.who} = ?1) ${latest ? '' : `AND ${part.no} LIKE '%' || ?2`} ORDER BY o.created_at DESC LIMIT ${latest ? 1 : 200}`, ...(latest ? [party] : [party, n]));
  if (latest) return rows;
  // "12" means number 12, not 112. For a cheque the last digits are enough.
  const same = rows.filter((r) => /(\d+)\D*$/.exec(r.number)?.[1].replace(/^0+(?=\d)/, '') === n);
  return (same.length || kind !== 'cheque' ? same : n.length >= 3 ? rows : []).slice(0, 5);
}

export async function setupInfo(c: Ctx) { ownerOnly(c); return { claude: !!(await claudeKey(c.env)) }; }
export async function saveSetup(c: Ctx) {
  ownerOnly(c);
  const k = str(c.body.key, 'Key', 300);
  if (!k) { await c.env.DB.batch([stmt(c.env, `DELETE FROM settings WHERE key = '_claude'`), audit(c, 'Removed the Claude key', '')]); return { claude: false }; }
  if (!/^sk-ant-[\w-]{20,}$/.test(k)) throw new HttpError(400, 'That does not look like a Claude API key. It starts with sk-ant-');
  try { await new Anthropic({ apiKey: k, baseURL: c.env.CLAUDE_TEST, timeout: 10000, maxRetries: 0 }).messages.create({ model: 'claude-haiku-5-5', max_tokens: 500, output_config: { effort: 'low' }, messages: [{ role: 'user', content: 'Say OK' }] }); } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new HttpError(400, 'Claude does not accept that key. Copy it again.');
    throw new HttpError(400, e instanceof Anthropic.APIError && /credit/i.test(e.message) ? 'The key works, but the Claude account has no credit yet. Add credit, then save again.' : 'Claude did not answer. Try again in a minute.');
  }
  await c.env.DB.batch([stmt(c.env, `INSERT INTO settings (key, value) VALUES ('_claude', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, k), audit(c, 'Saved a Claude key', '')]);
  return { claude: true };
}
