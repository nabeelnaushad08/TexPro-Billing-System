// Campaign rules used by both the browser and the server.
import type { Product } from './types';

export interface Audience {
  customers: 'none' | 'all' | 'filter' | 'pick';
  ids: string[]; towns: string[]; products: string[];
  activity: '' | 'recent' | 'quiet'; days: number;
  lists: string[];
}
export const noAudience: Audience = { customers: 'all', ids: [], towns: [], products: [], activity: '', days: 60, lists: [] };
export type PriceKind = 'none' | 'selling' | 'cost';
export type Repeat = 'none' | 'weekly' | 'monthly';
export interface Campaign {
  id: string; name: string; status: 'draft' | 'scheduled' | 'stopped' | 'done'; audience: Audience; whatsapp: number; email: number; by_hand: number;
  subject: string; message: string; media_id: string | null; prices: PriceKind; products: string[]; send_at: number | null; repeat: Repeat; version: number;
  problem?: string;
}
export interface PriceTable { name: string; category: string; cols: string[]; rows: { label: string; cents: (number | null)[] }[] }
export interface Contact { name: string; phone: string; email: string }

/** "077 123 4567" becomes 94771234567. Empty when it cannot be a phone number. */
export function cleanPhone(raw: string, country: string): string {
  const d = raw.split(/[,/;]/)[0].replace(/[^\d+]/g, '');
  const n = d.startsWith('+') ? d.slice(1) : d.startsWith('00') ? d.slice(2) : d.startsWith('0') ? country + d.slice(1) : d.length === 9 && country === '94' ? country + d : d;
  return /^[1-9]\d{8,14}$/.test(n) ? n : '';
}
export function cleanEmail(raw: string): string {
  const e = raw.trim().toLowerCase();
  return /^[^\s@<>"(),;:\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(e) && e.length <= 120 && /^[\x21-\x7e]+$/.test(e) ? e : '';
}
export const personal = (text: string, name: string) => text.replaceAll('{name}', name.trim() || 'Customer');

const SL = 5.5 * 36e5;
/** Times are typed and shown in Sri Lanka time, wherever the phone or server is. */
export const fromLocal = (t: string) => { const n = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(t) ? Date.parse(t + ':00Z') : NaN; return Number.isNaN(n) ? null : n - SL; };
export const toLocal = (ms: number) => new Date(ms + SL).toISOString().slice(0, 16);
export const niceTime = (ms: number) => { const t = toLocal(ms), h = Number(t.slice(11, 13)); return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}, ${h % 12 || 12}:${t.slice(14, 16)} ${h < 12 ? 'am' : 'pm'}`; };

/** The next time after `now`. A monthly one set for the 31st goes out on the last day of shorter months. */
export function nextTime(at: number, repeat: Repeat, anchor: number, now: number): number | null {
  if (repeat === 'none') return null;
  let t = at;
  do {
    if (repeat === 'weekly') t += 7 * 864e5;
    else {
      const d = new Date(t + SL), y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      t = Date.UTC(y, m, Math.min(anchor, last), d.getUTCHours(), d.getUTCMinutes()) - SL;
    }
  } while (t <= now);
  return t;
}

/** Prices for one piece, straight from the products. Things without a price are left out. */
export function priceTables(products: Product[], kind: PriceKind, only: string[]): PriceTable[] {
  if (kind === 'none') return [];
  return products.filter((p) => p.active && (!only.length || only.includes(p.id))).map((p) => {
    const at = new Map(p.prices.map((x) => [`${x.rg}|${x.cg}`, kind === 'cost' ? x.cost : x.price]));
    const has = (rg: string, cg: string) => (at.get(`${rg}|${cg}`) ?? null) !== null;
    const cols = p.layout.colGroups.filter((c) => p.layout.rowGroups.some((r) => has(r.id, c.id)));
    return { name: p.name, category: p.category, cols: cols.map((c) => c.label || 'Price'), rows: p.layout.rowGroups.filter((r) => cols.some((c) => has(r.id, c.id))).map((r) => ({ label: r.label || p.name, cents: cols.map((c) => at.get(`${r.id}|${c.id}`) ?? null) })) };
  }).filter((t) => t.rows.length);
}

/** What stops this wording from being sent by automatic WhatsApp, or an empty string. */
export function templateProblem(message: string): string {
  const m = message.trim();
  if (!m) return 'Type a message. WhatsApp needs some words with every picture or price list.';
  if (m.length > 1000) return 'WhatsApp allows about 1,000 letters. Make the message shorter.';
  if (m.startsWith('{name}') || m.endsWith('{name}')) return 'WhatsApp does not allow {name} as the very first or last thing. Start with a word, such as "Hello {name}".';
  if (/\{\{|\}\}/.test(m)) return 'Remove the double brackets from the message.';
  return '';
}
export const templateLang = (m: string) => (/[\u0D80-\u0DFF]/.test(m) ? 'si_LK' : /[\u0B80-\u0BFF]/.test(m) ? 'ta' : 'en');

/* ---------- reading contacts from files and pasted text ---------- */
function vcards(text: string): Contact[] {
  const out: Contact[] = [];
  const unfold = text.replace(/=\r?\n/g, '').replace(/\r?\n[ \t]/g, '');
  for (const card of unfold.split(/BEGIN:VCARD/i).slice(1)) {
    const c = { name: '', phones: [] as string[], email: '' };
    for (const line of card.split(/\r?\n/)) {
      const at = line.indexOf(':'); if (at < 0) continue;
      const head = line.slice(0, at).toUpperCase(), key = head.split(';')[0].replace(/^ITEM\d+\./, '');
      let v = line.slice(at + 1).trim();
      if (head.includes('QUOTED-PRINTABLE')) { try { v = decodeURIComponent(v.replace(/%/g, '%25').replace(/=([0-9A-F]{2})/gi, '%$1')); } catch { /* keep as it is */ } }
      v = v.replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ');
      if (key === 'FN') c.name = v; else if (key === 'N' && !c.name) c.name = v.split(';').slice(0, 2).reverse().filter(Boolean).join(' ');
      else if (key === 'TEL') c.phones.push(v.replace(/^tel:/i, '')); else if (key === 'EMAIL' && !c.email) c.email = v;
    }
    out.push({ name: c.name, phone: c.phones[0] ?? '', email: c.email });
  }
  return out;
}
function cells(line: string, sep: string): string[] {
  const out: string[] = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === sep) { out.push(cur); cur = ''; } else cur += ch;
  }
  return [...out, cur].map((x) => x.trim());
}
/** Reads a contacts file (.vcf), a spreadsheet saved as .csv, or lines like "Kamal, 077 123 4567, kamal@shop.lk". */
export function readContacts(text: string, country: string): { good: Contact[]; bad: number } {
  text = text.replace(/^\ufeff/, '');
  let raw: Contact[];
  if (/BEGIN:VCARD/i.test(text)) raw = vcards(text);
  else {
    const lines = text.split(/\r?\n/).filter((l) => l.trim()), sep = lines.some((l) => l.includes('\t')) ? '\t' : (lines[0]?.split(';').length ?? 0) > (lines[0]?.split(',').length ?? 0) ? ';' : ',';
    raw = lines.map((l) => {
      const c = cells(l, sep).filter(Boolean), email = c.find((x) => cleanEmail(x)) ?? '', phone = c.find((x) => x !== email && /^[+\d][\d\s().-]*$/.test(x) && cleanPhone(x, country)) ?? '';
      return { name: c.find((x) => x !== email && x !== phone && /\p{L}/u.test(x)) ?? '', phone, email };
    });
    // The first line of a spreadsheet is usually its headings.
    if (raw.length > 1 && !raw[0].phone && !raw[0].email) raw.shift();
  }
  const seen = new Set<string>(), good: Contact[] = []; let bad = 0;
  for (const r of raw) {
    const c = { name: r.name.slice(0, 120), phone: cleanPhone(r.phone, country), email: cleanEmail(r.email) }, k = c.phone + '|' + c.email;
    if (!c.phone && !c.email) bad++; else if (!seen.has(k)) { seen.add(k); good.push(c); }
  }
  return { good, bad };
}
