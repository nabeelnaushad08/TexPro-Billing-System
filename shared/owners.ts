// Business reminders to the owners' own WhatsApp: the rules and the wording, used by both the browser and the server.
import type { Alert } from './types';
import { formatMoney } from './calc';

export type Group = 'cheques' | 'pay' | 'collect' | 'orders' | 'stock' | 'other';
/** now = straight away and in the list, list = only in the list, off = never. */
export type How = 'now' | 'list' | 'off';
/** At least one of phone and email is there. */
export interface Owner { name: string; phone: string; email: string }
export interface OwnerAlerts { on: boolean; people: Owner[]; how: Record<Group, How>; times: string[]; /** When the day's work is sent. Empty = not at all. */ day: string; from: string; to: string }
export const GROUPS: [Group, string, string][] = [
  ['cheques', 'Cheques to bank', 'Cheques from customers that are due, and any that were returned'],
  ['pay', 'Your own cheques', 'Cheques you gave to suppliers that are about to be cashed'],
  ['collect', 'Money to collect', 'Customers with bills past the due date'],
  ['orders', 'Orders and deliveries', 'Orders to check, bill and deliver on time, and late or failed deliveries'],
  ['stock', 'Stock', 'Items running low or finished, and goods to take in'],
  ['other', 'The system itself', 'A backup, campaign or connection that needs you'],
];
export const noOwners: OwnerAlerts = { on: false, people: [], how: { cheques: 'now', pay: 'now', collect: 'now', orders: 'now', stock: 'now', other: 'now' }, times: ['08:00'], day: '19:00', from: '08:00', to: '20:00' };
/**
 * Meta gives each business number 1,000 free answers a month. An answer is a message within 24 hours after the person wrote.
 * The system stops well before that, so a month counted in another time zone can never tip it over.
 */
export const FREE_MONTH = 900, WINDOW = 24 * 36e5;
export const windowOpen = (wrote: number | null | undefined, now: number) => !!wrote && wrote <= now + 6e4 && now - wrote < WINDOW - 10 * 6e4;

export const groupOf = (a: Pick<Alert, 'kind'>): Group => (a.kind === 'cheque' ? 'cheques' : a.kind === 'cheque_out' ? 'pay' : a.kind === 'overdue' ? 'collect' : a.kind === 'stock' ? 'stock' : a.kind === 'check' || a.kind === 'bill' || a.kind === 'delivery' ? 'orders' : 'other');
/** The same reminder always has the same key, however its wording counts the days. It is a new one when it turns urgent. */
export const keyOf = (a: Alert) => `${a.key ?? `${a.kind}|${a.link}|${a.text}`}|${a.level}`;

/** The owners see every reminder of the office. What is only for a delivery person is shown once, as the delivery itself. */
export function forOwners(list: Alert[]): Alert[] {
  const office = new Set(list.filter((a) => !a.user).map((a) => a.link));
  return list.filter((a) => !a.user || (a.kind !== 'labeling' && !office.has(a.link))).map((a) => (a.user ? { ...a, text: a.text.replace(/^New: /, '') } : a));
}
/** What is worth a message this minute: urgent things, and stock or money that has only now become a matter. */
export const straightAway = (a: Alert, how: OwnerAlerts['how']) => !a.user && how[groupOf(a)] === 'now' && (a.level === 'now' || ['stock', 'collect'].includes(groupOf(a)));

/** WhatsApp refuses line breaks, tabs and long gaps inside the changing parts, and refuses empty ones. */
export const clean = (s: string, max = 1000) => { const t = s.replace(/\s+/g, ' ').trim() || '-'; return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t; };
const rs = (c: number) => 'Rs ' + formatMoney(c).replace(/\.00$/, '');
export const line = (a: Alert) => clean([a.text, a.amount !== undefined ? rs(a.amount) : '', a.detail].filter(Boolean).join(', '), 220);

/** "3, Rs 90,000 in all: first • second and 1 more", never longer than `room`. */
function part(list: Alert[], room: number): string {
  if (!list.length) return 'Nothing now';
  const cents = list.reduce((s, a) => s + (a.amount ?? 0), 0), head = `${list.length}${cents && list.length > 1 ? `, ${rs(cents)} in all` : ''}: `;
  let t = head;
  for (const [i, a] of list.entries()) {
    const l = line(a), left = list.length - i - 1, tail = left ? ` and ${left} more` : '';
    if ((t + (i ? ' • ' : '') + l + tail).length > room) return i ? `${t} and ${list.length - i} more` : clean(t + l, room - (left ? 14 : 0)) + tail;
    t += (i ? ' • ' : '') + l;
  }
  return t;
}
const PARTS: [string, Group[]][] = [['cheques', ['cheques', 'pay']], ['collect', ['collect']], ['orders', ['orders']], ['stock', ['stock']], ['other', ['other']]];
/** The five parts of the list. Short ones leave their room to the long ones, so the whole message stays inside WhatsApp's 1,024 letters. */
export function listParams(day: string, list: Alert[], room = 700): Record<string, string> {
  const by = PARTS.map(([k, g]) => ({ k, list: list.filter((a) => g.includes(groupOf(a))) })), out: Record<string, string> = { day };
  for (const [i, x] of by.map((x) => ({ ...x, need: part(x.list, 1e6).length })).sort((a, b) => a.need - b.need).entries()) { const t = part(x.list, Math.floor(room / (by.length - i))); out[x.k] = t; room -= t.length; }
  return out;
}

const WHY = 'You get this because the owner chose this number for business reminders from the TexPro system.';
/** The fixed wording Meta approves once. Only the parts in brackets change. */
export const WORDING = {
  one: { body: `Business reminder: {{what}}.\n\nDetails: {{detail}}.\n\n${WHY}`, sample: { what: 'Bank the cheque from Sample Stores, Rs 45,000', detail: 'Cheque 100200, dated 28/12/2026 (today)' } },
  list: { body: `Your business reminders for {{day}}.\n\nCheques: {{cheques}}\n\nMoney to collect: {{collect}}\n\nOrders and deliveries: {{orders}}\n\nStock: {{stock}}\n\nOther: {{other}}\n\n${WHY}`, sample: { day: '28/12/2026', cheques: '1: Bank the cheque from Sample Stores, Rs 45,000', collect: '1: Collect from Sample Shop, Rs 12,000, 1 bill past the due date', orders: '1: Deliver to Sample Shop, order 0012, needed today', stock: '1: Sample item is running low, 2 sizes at or under the low level', other: 'Nothing now' } },
  day: { body: `The work done on {{day}}.\n\nBills made: {{bills}}\n\nMoney received: {{received}}\n\nNew orders: {{orders}}\n\nDeliveries finished: {{deliveries}}\n\nMoney paid out: {{paid}}\n\n${WHY}`, sample: { day: '28/12/2026', bills: '4, Rs 120,000', received: 'Rs 60,000', orders: '3', deliveries: '2', paid: 'Rs 5,000' } },
  test: { body: `This is a test for {{name}} from the TexPro system.\n\nBusiness reminders will come to this number. ${WHY}`, sample: { name: 'Kamal' } },
} as const satisfies Record<string, { body: string; sample: Record<string, string> }>;
export type Kind = keyof typeof WORDING;
export const fill = (kind: Kind, p: Record<string, string>) => WORDING[kind].body.replace(/\{\{(\w+)\}\}/g, (_, k) => p[k] ?? '-');
/** One reminder as a message. The fixed wording already ends both parts with a full stop. */
export const oneParams = (a: Alert) => { const end = (s: string) => s.replace(/[.\s]+$/, ''); return { what: end(clean([a.text, a.amount !== undefined ? rs(a.amount) : ''].filter(Boolean).join(', '), 200)) || '-', detail: end(clean(a.detail, 300)) || '-' }; };
export { rs };

const mins = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
/** Which of today's times has come. One missed by more than two hours is left out: old news helps nobody. */
export const due = (times: string[], hm: string) => times.filter((t) => { const n = mins(hm) - mins(t); return n >= 0 && n < 120; });
export const inHours = (s: Pick<OwnerAlerts, 'from' | 'to'>, hm: string) => hm >= s.from && hm < s.to;
