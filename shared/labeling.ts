// Goods given out for labeling and packing: what is still out, what is ready, and what the work comes to.
import { calcReturnValue, formatQty } from './calc';

/** Pay is for a dozen, whatever unit an item is sold in. */
export const DOZEN = 12;
export const doz = (pcs: number) => `${formatQty(pcs, DOZEN)} doz`;
export const workPay = (pcs: number, rateCents: number) => calcReturnValue(rateCents, pcs, DOZEN);

export interface Material { name: string; qty: number }
export interface LabelLine { id: string; batch_id: string; product_id: string; r: string; c: string; description: string; pcs: number; done_pcs: number; done_at: string | null; back_pcs: number; lost_pcs: number }
export interface LabelBatch { id: string; number: string; date: string; notes: string; materials: Material[]; version: number; lines: LabelLine[] }
export interface LabelReceipt { id: string; date: string; pcs: number; notes: string; by_name: string; payment_id: string | null; lines: { line_id: string; description: string; number: string; pcs: number; lost_pcs: number }[] }
export interface LabelFare { id: string; date: string; amount_cents: number; paid_by: 'company' | 'worker'; notes: string; payment_id: string | null; number: string | null }
export interface LabelPayment { id: string; month: string; date: string; pcs: number; rate_cents: number; work_cents: number; fares_cents: number; amount_cents: number; notes: string; signed_at: string | null; signed_name: string; signature?: string | null }
export interface Due { pcs: number; work_cents: number; fares_cents: number; total_cents: number }
/** Everything about one person for one month. Money is null for somebody of the office who may not see it. */
export interface LabelSheet {
  worker: { id: string; name: string; phone: string; active: number }; month: string; rate_cents: number | null;
  batches: LabelBatch[]; receipts: LabelReceipt[]; fares: LabelFare[]; payments: LabelPayment[]; due: Due | null;
}
export interface LabelWorker { id: string; name: string; phone: string; active: number; out: number; ready: number; last: string | null; due: Due | null }
export interface LabelOverview { rate_cents: number | null; materials: string[]; workers: LabelWorker[] }

/** Still with the person. */
export const outOf = (l: Pick<LabelLine, 'pcs' | 'back_pcs' | 'lost_pcs'>) => l.pcs - l.back_pcs - l.lost_pcs;
/** Finished by their own note, and not sent back yet. */
export const readyOf = (l: Pick<LabelLine, 'pcs' | 'back_pcs' | 'lost_pcs' | 'done_pcs'>) => Math.max(0, Math.min(l.done_pcs - l.back_pcs, outOf(l)));

interface Dated { date: string; payment_id: string | null }
/** What is not paid yet, up to and including a day. The screen shows it and the server works it out again before saving. */
export function dueOf(receipts: (Dated & { pcs: number })[], fares: (Dated & { amount_cents: number; paid_by: string })[], rateCents: number, upto = '9'): Due {
  const pcs = receipts.filter((r) => !r.payment_id && r.date <= upto).reduce((a, r) => a + r.pcs, 0), work_cents = workPay(pcs, rateCents);
  const fares_cents = fares.filter((f) => !f.payment_id && f.paid_by === 'worker' && f.date <= upto).reduce((a, f) => a + f.amount_cents, 0);
  return { pcs, work_cents, fares_cents, total_cents: work_cents + fares_cents };
}
export const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
export const monthName = (month: string) => new Date(month + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const addMonths = (month: string, n: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
