// Paper of any size. The four usual ones have short names. Any other is written as page-105x148 (mm)
// or roll-76@528 (mm wide, and how many dots the printer has across).
import type { Paper } from '../shared/types';

export type Size = Paper | `page-${string}` | `roll-${string}`;
export interface Shape { w: number; /** 0 on a roll, which is as long as the receipt. */ h: number; roll: boolean; /** Laid out as a receipt, because a wide table would not fit. */ slim: boolean; /** White edge of a page in mm. */ edge: number; /** Letters in the page and in the PDF, in points. */ pt: number; pdf: number; dots: number }
const between = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** Printers leave a few mm unprinted at each side, and most have 8 dots for each mm. */
export const usualDots = (w: number) => (w <= 60 ? Math.floor(((w - 10) * 8) / 8) * 8 : Math.floor(w - 8) * 8);
const roll = (w: number, dots: number): Shape => ({ w, h: 0, roll: true, slim: true, edge: 0, pt: between(8 + ((w - 58) * 1.5) / 22, 6.5, 12), pdf: between(7.5 + ((w - 58) * 1.5) / 22, 6, 11), dots });
const page = (w: number, h: number): Shape => { const s = Math.min(w, h), slim = w < 120; return { w, h, roll: false, slim, edge: s >= 190 ? 13 : s >= 120 ? 9 : 5, pt: slim ? 8.5 : s >= 200 ? 10.5 : between(8.5 + ((s - 148) * 2) / 62, 7.5, 10.5), pdf: slim ? 8 : s >= 200 ? 10 : between(8 + ((s - 148) * 2) / 62, 7, 10), dots: 0 }; };
export function shape(p: Size): Shape {
  if (p === 'A4') return page(210, 297);
  if (p === 'A5') return page(148, 210);
  if (p === '80') return roll(80, 576);
  if (p === '58') return roll(58, 384);
  const r = /^roll-(\d{2,3})@(\d{3,4})$/.exec(p), g = /^page-(\d{2,3})x(\d{2,3})$/.exec(p);
  if (r && +r[1] >= 30 && +r[1] <= 220 && +r[2] >= 160 && +r[2] <= 2600) return roll(+r[1], Math.floor(+r[2] / 8) * 8);
  if (g && [g[1], g[2]].every((x) => +x >= 50 && +x <= 450)) return page(+g[1], +g[2]);
  throw new Error('This paper size cannot be used. A roll is 30 to 220 mm wide, and a page is 50 to 450 mm each way.');
}
export const isSize = (p: unknown): p is Size => { try { shape(p as Size); return true; } catch { return false; } };
export const PAPERS: [Size, string][] = [['A4', 'A4 page'], ['A5', 'A5 page'], ['80', '80 mm thermal roll'], ['58', '58 mm thermal roll']];
/** Offered when adding a size, so most people never type a number. */
export const MORE: [Size, string][] = [['page-216x279', 'Letter page'], ['page-216x356', 'Legal page'], ['page-105x148', 'A6 page'], ['page-297x420', 'A3 page'], ['page-210x148', 'Half A4, sideways'], ['page-100x150', '100 × 150 mm label'], [`roll-110@832`, '110 mm (4 inch) thermal roll'], ['roll-76@528', '76 mm thermal roll'], ['roll-80@512', '80 mm roll, 512 dots'], ['roll-80@832', '80 mm roll, fine print (300 dpi)']];
export function sizeName(p: Size): string {
  const known = [...PAPERS, ...MORE].find(([k]) => k === p); if (known) return known[1];
  const s = shape(p); return s.roll ? `${s.w} mm roll, ${s.dots} dots` : `${s.w} × ${s.h} mm page`;
}
