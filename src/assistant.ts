// The voice assistant's server half. It only turns a sentence into a command and finds record numbers.
// The browser then carries the command out through the same addresses as the screens, so a person can never
// do more by voice than their own sign-in allows. No business records are sent to the AI, only the sentence.
import { type AppEnv, type Ctx, HttpError, all, can, id, need, oneOf, str } from './lib';
import { type Action, PROMPT, cleanAction, quickParse } from '../shared/assistant';
import { today } from '../shared/calc';

const firstJson = (t: string) => { try { return JSON.parse(/\{[^{}]*\}/.exec(t)?.[0] ?? ''); } catch { return null; } };

/** Cloudflare gives a free amount of AI each day. When it is used up it refuses until midnight UTC, and never charges on the Free plan. */
const usedUp = (e: unknown) => /\b(3036|4006)\b|free allocation/i.test(String(e));
const TOMORROW = 'It works again after 5:30 in the morning.';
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
    } catch (e) { last = e; if (usedUp(e)) break; }
  }
  throw last;
}

export async function understand(c: Ctx) {
  const text = str(c.body.text, 'What you said', 300, true), quick = quickParse(text);
  if (quick) return quick;
  try { return await askFree(c.env, text); } catch (e) {
    console.error('AI did not answer', String(e));
    if (usedUp(e)) throw new HttpError(503, `Today's free AI is used up, so I only understand simple words now, like "open bills", "check order 12" or "received 5000 cash from" and the shop. Say help to hear more. ${TOMORROW}`);
    throw new HttpError(503, 'I could not work that out just now. Try simple words, like "open bills" or "check order 12".');
  }
}

/** For browsers that cannot turn speech into text themselves. */
export async function hear(c: Ctx) {
  const audio = str(c.body.audio, 'Recording', 1_500_000, true);
  try {
    const r = (await c.env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio, language: 'en', initial_prompt: 'TexPro. Open bills. Check order 12. Cheque. Senorita. Apsara.' } as any)) as { text?: string };
    return { text: (r.text ?? '').trim() };
  } catch (e) { console.error('Listening failed', String(e)); if (usedUp(e)) throw new HttpError(503, `Today's free listening is used up. Type it instead, or use Chrome, which listens by itself. ${TOMORROW}`); throw new HttpError(503, 'I could not hear that just now. Type it instead, or try again.'); }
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
