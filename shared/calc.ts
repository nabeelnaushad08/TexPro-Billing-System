// All the arithmetic of the system. Money is whole cents and quantity is whole pieces, so nothing is ever a rounded float.
// The browser uses this to show totals and the server uses the same code to check them before saving.
import type { Cell, Company, DiscountShow, Layout, Line } from './types';

/** a*b/d rounded half up, for non-negative whole numbers. */
function mulDiv(a: number, b: number, d: number): number {
  return Number((BigInt(a) * BigInt(b) * 2n + BigInt(d)) / (2n * BigInt(d)));
}

/** The part of an amount that belongs to n of its pcs pieces. */
export const calcReturnValue = (cents: number, n: number, pcs: number) => mulDiv(cents, n, pcs);

/** What one piece really costs: the supplier's price less the supplier's discount, in hundredths of a percent. */
export const netCost = (list: number | null, discountBp: number) => (list === null ? null : mulDiv(list, 10000 - discountBp, 10000));

/**
 * Reads what a person writes in a box, in the sheet's unit, as pieces. 5.5 dozen = 66, "5+3" = 5 dozen and 3 pieces.
 * Returns null for an empty box and NaN for something that is not a whole number of pieces.
 */
export function parseQty(text: string, unitPcs: number): number | null {
  const t = text.trim().replace(/½/g, '.5').replace(/¼/g, '.25').replace(/¾/g, '.75').replace(/\s*\+\s*/g, '+');
  if (t === '') return null;
  const m = /^(\d{0,6})(?:\.(\d{1,4}))?(?:\+(\d{1,6}))?$/.exec(t);
  if (!m || (!m[1] && !m[2])) return NaN;
  const dec = m[2] ?? '';
  const scale = 10 ** dec.length;
  const scaled = (Number(m[1] || 0) * scale + Number(dec || 0)) * unitPcs;
  if (scaled % scale !== 0) return NaN;
  return scaled / scale + Number(m[3] ?? 0);
}

/** 66 pieces in dozens = "5.5"; 65 pieces = "5+5" (5 dozen and 5 pieces). */
export function formatQty(pcs: number, unitPcs: number): string {
  if (pcs % unitPcs === 0) return String(pcs / unitPcs);
  if ((pcs * 100) % unitPcs === 0) return String((pcs * 100) / unitPcs / 100);
  const whole = Math.floor(Math.abs(pcs) / unitPcs), rest = Math.abs(pcs) % unitPcs;
  return (pcs < 0 ? '-' : '') + (whole ? `${whole}+${rest}` : `0+${rest}`);
}

/** Reads rupees as cents. null = empty, NaN = not a valid amount. */
export function parseMoney(text: string): number | null {
  const t = text.trim().replace(/,/g, '').replace(/^rs\.?\s*/i, '').replace(/\/[-=]?$/, '');
  if (t === '') return null;
  const m = /^(\d{0,10})(?:\.(\d{0,2}))?$/.exec(t);
  if (!m || (!m[1] && !m[2])) return NaN;
  return Number(m[1] || 0) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

/** 378000 = "3,780"; cents appear only when there are any. */
export function formatMoney(cents: number): string {
  const abs = Math.abs(cents), c = abs % 100;
  return (cents < 0 ? '-' : '') + Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (c ? '.' + String(c).padStart(2, '0') : '');
}

/** Reads a percentage as hundredths of a percent. 12.5 = 1250. */
export function parsePercent(text: string): number | null {
  const v = parseMoney(text.replace('%', ''));
  return v === null || v <= 10000 ? v : NaN;
}
export const formatPercent = (bp: number) => String(bp / 100);

export const found = (c: Pick<Cell, 'o' | 's'>) => c.s ?? c.o;

export interface SummaryRow { rg: string; cg: string; pcs: number }
/** The lower table of the paper sheet: pieces for each price group, plus the grand total. */
export function summarise(layout: Layout, cells: Cell[], qty: (c: Cell) => number = found) {
  const rowG = new Map(layout.rows.map((r) => [r.id, r.group]));
  const colG = new Map(layout.cols.map((c) => [c.id, c.group]));
  const sums = new Map<string, number>();
  let total = 0;
  for (const cell of cells) {
    const rg = rowG.get(cell.r), cg = colG.get(cell.c), n = qty(cell);
    if (rg === undefined || cg === undefined) throw new Error('This order has a box that is not on its sheet');
    sums.set(`${rg}|${cg}`, (sums.get(`${rg}|${cg}`) ?? 0) + n);
    total += n;
  }
  const rows: SummaryRow[] = layout.rowGroups.flatMap((rg) =>
    layout.colGroups.map((cg) => ({ rg: rg.id, cg: cg.id, pcs: sums.get(`${rg.id}|${cg.id}`) ?? 0 })));
  return { rows, total, get: (rg: string, cg: string) => sums.get(`${rg}|${cg}`) ?? 0 };
}

export function groupLabel(layout: Layout, rg: string, cg: string): string {
  return [layout.rowGroups.find((g) => g.id === rg)?.label, layout.colGroups.find((g) => g.id === cg)?.label].filter(Boolean).join(' ');
}

export interface Discount { mode: 'percent' | 'amount'; value: number; show: DiscountShow }
type CalcLine = Pick<Line, 'pcs' | 'rate_cents' | 'discountable'>;
export interface Calculated {
  lines: { amount: number; net: number; netRate: number }[];
  gross: number; base: number; discount: number; total: number;
}
/**
 * Works out a bill. A shown discount is taken off the total. A hidden one is taken off each rate instead,
 * so the printed rates, amounts and total still add up exactly for the customer.
 */
export function calcInvoice(lines: CalcLine[], d: Discount): Calculated {
  const amounts = lines.map((l) => l.pcs * l.rate_cents);
  const gross = amounts.reduce((a, b) => a + b, 0);
  const base = amounts.reduce((a, b, i) => a + (lines[i].discountable ? b : 0), 0);
  if (d.show === 'hidden' && d.value > 0) {
    if (d.mode !== 'percent') throw new Error('A hidden discount must be a percentage');
    const out = lines.map((l, i) => {
      const netRate = l.discountable ? mulDiv(l.rate_cents, 10000 - d.value, 10000) : l.rate_cents;
      return { amount: amounts[i], net: netRate * l.pcs, netRate };
    });
    const total = out.reduce((a, l) => a + l.net, 0);
    return { lines: out, gross, base, discount: gross - total, total };
  }
  const discount = d.mode === 'percent' ? mulDiv(base, d.value, 10000) : d.value;
  if (discount > base) throw new Error('The discount is more than the bill');
  // Share the discount over the lines for reports; running totals make the shares add up exactly.
  let seen = 0, given = 0;
  const out = lines.map((l, i) => {
    let share = 0;
    if (l.discountable && base > 0) {
      seen += amounts[i];
      const upTo = mulDiv(seen, discount, base);
      share = upTo - given;
      given = upTo;
    }
    return { amount: amounts[i], net: amounts[i] - share, netRate: l.rate_cents };
  });
  return { lines: out, gross, base, discount, total: gross - discount };
}

export interface LedgerBill { id: string; date: string; due_date: string | null; total: number }
export interface LedgerPayment { invoice_id: string | null; amount: number; pending: boolean }
/**
 * What a customer owes. Money given for a named bill goes to that bill first; everything else
 * settles the opening balance and then the oldest bills.
 */
export function settle(opening: number, bills: LedgerBill[], payments: LedgerPayment[]) {
  const sorted = [...bills].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const paid = new Map(sorted.map((b) => [b.id, 0]));
  let pool = opening < 0 ? -opening : 0, received = 0, pending = 0;
  for (const p of payments) {
    received += p.amount;
    if (p.pending) pending += p.amount;
    const bill = p.invoice_id ? sorted.find((b) => b.id === p.invoice_id) : undefined;
    const take = bill ? Math.min(p.amount, bill.total - paid.get(bill.id)!) : 0;
    if (bill) paid.set(bill.id, paid.get(bill.id)! + take);
    pool += p.amount - take;
  }
  const openingLeft = Math.max(0, Math.max(0, opening) - pool);
  pool = Math.max(0, pool - Math.max(0, opening));
  for (const b of sorted) {
    const take = Math.min(pool, b.total - paid.get(b.id)!);
    paid.set(b.id, paid.get(b.id)! + take);
    pool -= take;
  }
  const billed = sorted.reduce((a, b) => a + b.total, 0);
  return { paid, openingLeft, billed, received, pending, balance: opening + billed - received };
}

export const isDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
export const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
/** Today in Sri Lanka, wherever the server or browser is. */
export const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
export const niceDate = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');

/** Company details as saved. Before there could be several phone numbers there was one, called phone. */
export function companyOf(v: any): Company {
  const { phone, ...c } = v ?? {};
  return { name: '', address: '', email: '', reg: '', bank: '', footer: '', ...c, phones: c.phones ?? (phone ? [{ name: '', number: phone, show: true }] : []), hide: c.hide ?? [] };
}
/** The same details with everything blanked that the owner chose not to print. */
export function printedCompany(c: Company): Company {
  const on = (k: 'address' | 'email' | 'reg' | 'bank' | 'footer') => (c.hide.includes(k) ? '' : c[k]);
  return { ...c, address: on('address'), email: on('email'), reg: on('reg'), bank: on('bank'), footer: on('footer'), phones: c.phones.filter((p) => p.show && p.number) };
}
/** The lines at the top of a printed paper. */
export const companyLines = (c: Company) => [c.name, ...c.address.split('\n'), ...c.phones.map((p) => (p.name ? `${p.name}: ${p.number}` : p.number)), c.email, c.reg].filter(Boolean);
