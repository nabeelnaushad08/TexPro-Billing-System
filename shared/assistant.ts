// What the voice assistant can do, and the quick rules that understand everyday sentences without any AI.
// Sentences these rules do not know go to an AI model, which answers with the same kind of Action.
import { addDays, isDate, today } from './calc';

export const PAGES = ['home', 'orders', 'bills', 'customers', 'cheques', 'payments', 'stock', 'buying', 'suppliers', 'products', 'expenses', 'reports', 'settings'] as const;
export const KINDS = ['order', 'bill', 'customer', 'supplier', 'cheque', 'product'] as const;
export const ACTIONS = ['open_page', 'back', 'reminders', 'today', 'sales', 'who_owes', 'list_orders', 'check', 'search', 'new_order', 'new_bill', 'order_status', 'cheque_status', 'receive_payment', 'add_expense', 'yes', 'no', 'help', 'unknown'] as const;
export type Page = (typeof PAGES)[number];
export type Kind = (typeof KINDS)[number];
export interface Action {
  action: (typeof ACTIONS)[number];
  page?: Page; kind?: Kind;
  /** A number as spoken ("12"), "latest", or "this" for what is on the screen. */
  ref?: string;
  name?: string; status?: string; amount?: number; method?: 'cash' | 'bank' | 'cheque'; from?: string; to?: string; text?: string;
}
const STATUS: Record<string, string[]> = { list_orders: ['open', 'checked', 'billed'], order_status: ['delivered', 'cancelled', 'open'], cheque_status: ['in_hand', 'deposited', 'cleared', 'bounced'] };

/** Keeps only what is allowed, whatever an AI model answered. */
export function cleanAction(v: any): Action {
  const no: Action = { action: 'unknown' };
  if (!v || typeof v !== 'object' || !ACTIONS.includes(v.action)) return no;
  const a: Action = { action: v.action }, text = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 120) : undefined);
  if (PAGES.includes(v.page)) a.page = v.page;
  if (KINDS.includes(v.kind)) a.kind = v.kind;
  const ref = typeof v.ref === 'number' ? String(v.ref) : text(v.ref);
  if (ref) { const d = /(\d+)\s*$/.exec(ref)?.[1]; a.ref = d ?? (/^(this|latest)$/i.test(ref) ? ref.toLowerCase() : /last|newest|recent/i.test(ref) ? 'latest' : undefined); if (!a.ref) delete a.ref; }
  for (const k of ['name', 'text'] as const) { const t = text(v[k]); if (t) a[k] = t; }
  if (typeof v.amount === 'number' && v.amount > 0 && v.amount < 1e9) a.amount = Math.round(v.amount * 100) / 100;
  if (['cash', 'bank', 'cheque'].includes(v.method)) a.method = v.method;
  if (isDate(v.from)) a.from = v.from;
  if (isDate(v.to)) a.to = v.to;
  const st = text(v.status)?.toLowerCase();
  if (st && STATUS[a.action]?.includes(st)) a.status = st;
  if (a.action === 'open_page' && !a.page) return no;
  if (a.action === 'check' && !a.ref && !a.name) return no;
  if (a.action === 'check' && !a.kind) a.kind = 'customer';
  if ((a.action === 'order_status' || a.action === 'cheque_status') && !a.status) return no;
  if (a.action === 'search' && !a.text) { if (a.name) a.text = a.name; else return no; }
  return a;
}

const WAKE = /^(?:(?:hey|hi|hello|ok|okay|ay|a)\s+)?(?:tex|text|tax|techs|tech|texts|take|deck|x)\s?(?:pro|pros|prow|bro|probe)\b\s*/;
export const plain = (t: string) => t.toLowerCase().replace(/[’']s\b/g, ' s').replace(/[’']/g, '').replace(/(\d),(?=\d{3})/g, '$1').replace(/[^\p{L}\p{N}.&]+/gu, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
/** In hands-free listening only sentences that begin with the name count. Null means it was not for us. */
export function afterWake(t: string): string | null { const p = plain(t); return WAKE.test(p) ? p.replace(WAKE, '') : null; }

const PAGE_WORDS: [Page, RegExp][] = [
  ['home', /^(home|home page|dashboard|main page|main screen|front page)$/], ['buying', /^(buying|buying orders?|supplier orders?|purchase orders?|purchases)$/], ['orders', /^(customer )?orders?$/], ['bills', /^(bills?|invoices?|billing)$/],
  ['customers', /^(customers?|shops?|clients?)$/], ['cheques', /^(cheques?|checks|check book|cheque book)$/], ['payments', /^(payments?|receipts?|money received)$/], ['stock', /^(stocks?|inventory|stores?)$/],
  ['suppliers', /^(suppliers?|factories|factory)$/], ['products', /^(products?|prices?|price list|products prices|items?)$/], ['expenses', /^(expenses?|costs?)$/], ['reports', /^(reports?)$/], ['settings', /^(settings?|setup)$/],
];
const pageOf = (t: string) => PAGE_WORDS.find(([, r]) => r.test(t.replace(/ (page|screen|list|tab|section)$/, '')) || r.test(t))?.[0];
const KIND: Record<string, Kind> = { order: 'order', bill: 'bill', invoice: 'bill', cheque: 'cheque', check: 'cheque' };
const WORDS: Record<string, number> = { one: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const num = (t: string) => (/^[\d ]+$/.test(t) ? t.replace(/ /g, '') : WORDS[t] ? String(WORDS[t]) : undefined);
const REF = '(?:(this|the last|last|the latest|latest|the newest|newest) )?(order|bill|invoice|cheque|check)(?: (?:number|no\\.?|num|ord|inv|app))*(?: ([\\d ]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))?';
function refOf(which: string | undefined, kind: string, n: string | undefined): Pick<Action, 'kind' | 'ref'> | null {
  const ref = n ? num(n.trim()) : which ? (which === 'this' ? 'this' : 'latest') : undefined;
  return ref ? { kind: KIND[kind], ref } : null;
}

/** Everyday sentences. Returns null when it is not sure, so that nothing is guessed here. */
export function quickParse(spoken: string, now = today()): Action | null {
  let t = plain(spoken).replace(WAKE, '');
  t = t.replace(/^(?:(?:please|now|so|and|um|uh|ok so|just|can you|could you|will you|would you|i want to|i want you to|i need to|i would like to|id like to|let s|lets|kindly) )+/, '').replace(/ (?:please|for me|now|right now|thank you|thanks)$/g, '').trim();
  let m: RegExpExecArray | null;
  if (/^(yes|yeah|yep|yes yes|ok|okay|confirm|confirmed|yes confirm|do it|yes do it|sure|go ahead|yes go ahead|correct|yes correct|save it|yes save it|yes save)$/.test(t)) return { action: 'yes' };
  if (/^(no|nope|no no|cancel|cancel it|cancel that|no cancel|stop|dont|dont do it|do not|do not do it|never mind|nevermind|leave it|wrong|no wrong|no dont|no stop)$/.test(t)) return { action: 'no' };
  if (/^(go )?back( to the last page)?$/.test(t)) return { action: 'back' };
  if (/^(help|what can you do|what can i say|what can i ask)$/.test(t)) return { action: 'help' };
  if (/^(?:(?:check|read|read out|show|show me|open|tell me|see|give me|what are|any|are there any|do i have any) )?(?:me )?(?:this |the |my |all |all the |any |todays |today s )*(?:new )?(?:notifications?|reminders?|alerts?|to do list|pending work|pending tasks)$/.test(t) || /^what (do i have to do|is pending|should i do)( today)?$/.test(t)) return { action: 'reminders' };
  if (/^(how is|how was|hows|how s) (today|business|business today|the day)( going)?$/.test(t) || /^(what (is|are|was|were) )?(today s|todays) (sales?|total|summary|figures|business)$/.test(t)) return { action: 'today' };
  if ((m = /^(?:how much (?:did|have) (?:we|i) (?:sell|sold|bill|billed)|(?:what (?:is|are|was|were) )?(?:the |our |my )?(?:total )?sales?)(?: for| in| of)? (today|yesterday|this week|this month|last month|this year)$/.exec(t))) return m[1] === 'today' ? { action: 'today' } : { action: 'sales', ...range(m[1], now) };
  if (/^(who owes|who owe|who has to pay|who should pay)( me| us)?( the most)?( money)?( the most)?$/.test(t)) return { action: 'who_owes' };
  if ((m = /^(?:show|show me|open|check|which|what|list|are there)?(?: ?(?:the|my|all|any))* ?orders? (?:are |is |that are |waiting |still )*(?:to |to be |need to be |not yet |not )?(check|checked|bill|billed|deliver|delivered)$/.exec(t)) && !/\b(are|is) (checked|billed|delivered)$/.test(t)) return { action: 'list_orders', status: m[1].startsWith('check') ? 'open' : m[1].startsWith('bill') ? 'checked' : 'billed' };
  if ((m = /^(?:new|make|create|start|take|add|open)(?: (?:me|a|an|the))*(?: new)? (order|bill|invoice)(?: (?:for|from|to) (.+))?$/.exec(t)) && !(t.startsWith('open') && !/\bnew\b/.test(t))) return { action: m[1] === 'order' ? 'new_order' : 'new_bill', ...(m[2] ? { name: m[2] } : {}) };
  if ((m = new RegExp(`^(?:mark|set|change|make|put) (?:the )?${REF} (?:as |to |is |to be )*(delivered|cancelled|canceled|open|deposited|banked|cleared|passed|bounced|returned)$`).exec(t)) || (m = new RegExp(`^(?:the )?${REF} (?:is |was |has been |has |got )+(delivered|deposited|banked|cleared|passed|bounced|returned)$`).exec(t))) {
    const r = refOf(m[1]?.replace('the ', ''), m[2], m[3]), s = m[4];
    if (r?.kind === 'order') { const st = s === 'canceled' ? 'cancelled' : s; if (STATUS.order_status.includes(st)) return { action: 'order_status', ref: r.ref, status: st }; }
    if (r?.kind === 'cheque') { const st = ({ banked: 'deposited', passed: 'cleared', returned: 'bounced' } as Record<string, string>)[s] ?? s; if (STATUS.cheque_status.includes(st)) return { action: 'cheque_status', ref: r.ref, status: st }; }
    return null;
  }
  if ((m = new RegExp(`^(cancel|deliver|reopen) (?:the )?${REF}$`).exec(t))) { const r = refOf(m[2]?.replace('the ', ''), m[3], m[4]); return r?.kind === 'order' ? { action: 'order_status', ref: r.ref, status: { cancel: 'cancelled', deliver: 'delivered', reopen: 'open' }[m[1]] } : null; }
  if ((m = /^(?:(?:i |we )?(?:received|receive|got|get|collected|add (?:a )?payment(?: of)?)) (?:rs |rupees )?(\d+(?:\.\d{1,2})?)(?: rupees| rs)?(?: (?:in |by |as )?(cash|cheque|check|bank|bank transfer))?(?: payment)? from (.+?)(?: (?:in |by |as )(cash|cheque|check|bank|bank transfer))?$/.exec(t))) {
    const how = m[2] ?? m[4] ?? 'cash'; return { action: 'receive_payment', amount: Number(m[1]), method: how.startsWith('bank') ? 'bank' : how.startsWith('ch') ? 'cheque' : 'cash', name: m[3] };
  }
  if ((m = /^(?:add|put|save|record)(?: an?)? expenses?(?: of)? (?:rs |rupees )?(\d+(?:\.\d{1,2})?)(?: rupees| rs)? (?:for|on) (.+)$/.exec(t))) return { action: 'add_expense', amount: Number(m[1]), text: m[2] };
  if ((m = /^(?:search|find|look for|look up)(?: for)? (.+)$/.exec(t)) && !new RegExp(`^(?:the )?${REF}$`).test(m[1])) return { action: 'search', text: m[1] };
  if ((m = /^how much (?:does|do|is|did) (.+?) (?:owe|owes|have to pay|due)(?: me| us)?$/.exec(t)) || (m = /^(?:what is |check |show )?(?:the )?balance (?:of|for) (.+)$/.exec(t)) || (m = /^(?:check|open|show|show me|see) (?:the )?(?:customer|shop) (.+)$/.exec(t))) return { action: 'check', kind: 'customer', name: m[1] };
  if ((m = /^(?:check|open|show|show me|see) (?:the )?(?:supplier|factory) (.+)$/.exec(t))) return { action: 'check', kind: 'supplier', name: m[1] };
  if ((m = /^(?:check |show |show me |what is |how much )?(?:the )?stock (?:of|for) (.+)$/.exec(t)) || (m = /^how (?:much|many) (.+?) (?:do we have|are left|is left|in stock|are in stock|is in stock)(?: in stock)?$/.exec(t))) return { action: 'check', kind: 'product', name: m[1] };
  if ((m = new RegExp(`^(?:the )?(?:last|latest|newest) (order|bill|invoice) (?:of|for|from) (.+)$`).exec(t.replace(/^(check|open|show|show me|see|read|find) /, '')))) return { action: 'check', kind: KIND[m[1]], ref: 'latest', name: m[2] };
  const rest = t.replace(/^(?:open up|open|go to|go in to|go into|show me|show|check|see|take me to|display|read|find|what is|tell me about|what about)(?: |$)/, '').replace(/^(?:the|my|all|all the) /, '');
  if ((m = new RegExp(`^${REF}$`).exec(rest))) { const r = refOf(m[1], m[2], m[3]); if (r) return { action: 'check', ...r }; }
  const p = pageOf(rest);
  if (p && !(rest === 'check' && t === 'check')) return { action: 'open_page', page: p };
  if (/^(?:check |open |read |show )?this(?: one)?$/.test(t)) return { action: 'check', ref: 'this', kind: 'order' };
  return null;
}

function range(w: string, now: string): { from: string; to: string } {
  const first = now.slice(0, 8) + '01';
  if (w === 'yesterday') return { from: addDays(now, -1), to: addDays(now, -1) };
  if (w === 'this week') return { from: addDays(now, -((new Date(now).getUTCDay() + 6) % 7)), to: now };
  if (w === 'last month') { const end = addDays(first, -1); return { from: end.slice(0, 8) + '01', to: end }; }
  if (w === 'this year') return { from: now.slice(0, 5) + '01-01', to: now };
  return { from: first, to: now };
}

const pairs = (t: string) => { const s = ` ${t} `, out: string[] = []; for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2)); return out; };
/** How alike two names sound on paper, from 0 to 1. */
export function alike(a: string, b: string): number {
  a = plain(a); b = plain(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const x = pairs(a), y = pairs(b), left = [...y]; let same = 0;
  for (const p of x) { const i = left.indexOf(p); if (i >= 0) { same++; left.splice(i, 1); } }
  const dice = (2 * same) / (x.length + y.length);
  // "Sample" for "Sample Textiles": every word that was said is in the name.
  const words = b.split(' '), all = a.split(' ').every((w) => w.length > 1 && words.some((z) => z === w || (w.length > 3 && z.startsWith(w))));
  return Math.max(dice, all ? 0.85 : 0);
}
/** The one that was meant, or the few it could be. */
export function match<T extends { name: string }>(said: string, list: T[]): { one?: T; some: T[] } {
  const s = list.map((x) => ({ x, n: alike(said, x.name) })).filter((r) => r.n >= 0.5).sort((a, b) => b.n - a.n).slice(0, 4);
  if (!s.length) return { some: [] };
  if (s.length === 1 || s[0].n === 1 && s[1].n < 1 || s[0].n - s[1].n > 0.12) return { one: s[0].x, some: [s[0].x] };
  return { some: s.filter((r) => s[0].n - r.n <= 0.2).map((r) => r.x) };
}

export const PROMPT = (now: string) => `You turn one spoken sentence into one command for a wholesale clothing business system in Sri Lanka. The sentence comes from speech recognition, so words may be misheard. Answer with one JSON object only.
Today is ${now}. "action" is one of:
- open_page: page = ${PAGES.join(', ')} (buying = orders sent to suppliers, products = products and their prices, stock = goods in the store or warehouse)
- back: go to the previous page
- reminders: read what is waiting to be done, notifications, alerts
- today: how today is going
- sales: total sold or billed over any other days. from, to = YYYY-MM-DD
- who_owes: which customers owe the most
- list_orders: status = open (still to check), checked (to bill), billed (to deliver)
- check: open and read out one record. kind = ${KINDS.join(', ')}. ref = its number, or "latest", or "this" for the one on the screen. name = the shop, supplier or product name. How much a shop owes is kind customer. How much stock is kind product.
- search: text = what to look for
- new_order, new_bill: name = the shop, if said
- order_status: ref, status = delivered, cancelled or open
- cheque_status: ref, status = in_hand, deposited, cleared or bounced
- receive_payment: a shop paid. name, amount in rupees, method = cash, bank or cheque
- add_expense: amount in rupees, text = what it was for
- yes, no, help
- unknown: anything else, or when you are not sure. Never guess a number, name or amount that was not said.
Include only the fields the action needs. Write names as they were said, without words such as shop or customer in front.
Examples: "has Kamal Stores settled everything" -> {"action":"check","kind":"customer","name":"Kamal Stores"}
"the cheque ending 456 came back from the bank" -> {"action":"cheque_status","ref":"456","status":"bounced"}
"spent two thousand five hundred on petrol" -> {"action":"add_expense","amount":2500,"text":"petrol"}`;
export const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['action'],
  properties: {
    action: { type: 'string', enum: [...ACTIONS] }, page: { type: 'string', enum: [...PAGES] }, kind: { type: 'string', enum: [...KINDS] }, ref: { type: 'string' }, name: { type: 'string' },
    status: { type: 'string', enum: ['open', 'checked', 'billed', 'delivered', 'cancelled', 'in_hand', 'deposited', 'cleared', 'bounced'] }, amount: { type: 'number' }, method: { type: 'string', enum: ['cash', 'bank', 'cheque'] }, from: { type: 'string' }, to: { type: 'string' }, text: { type: 'string' },
  },
};
