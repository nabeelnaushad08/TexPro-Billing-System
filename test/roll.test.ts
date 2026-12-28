import { describe, expect, it } from 'vitest';
import { dots, escpos, toBits, type Bits } from '../web/roll';
import { isSize, shape, usualDots } from '../web/size';
import { decode } from './printer.mjs';

/** A made-up receipt: some black at pseudo-random places, white gaps, and strips of every width. */
const sample = (across: number, rows: number): Bits => {
  const data = new Uint8Array(across * rows); let x = 7;
  for (let y = 0; y < rows; y++) if (y % 90 > 25) for (let i = 0; i < (y % 7 ? across : 3); i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; if (x % 3) data[y * across + i] = x >> 8; }
  return { across, rows, data };
};
const join = (l: Uint8Array[]) => Uint8Array.from(l.flatMap((x) => [...x]));

describe('a receipt in the language of thermal printers', () => {
  it('comes out dot for dot, with the cut and the feed after each copy', () => {
    for (const across of [40, 48, 72, 104]) {
      const b = sample(across, 700), [one, ...more] = escpos(b, 2, true); expect(more).toEqual([]);
      const p = decode(one, across); expect(p.cuts).toBe(2); expect(p.feeds).toBe(2); expect(p.copies.length).toBe(2);
      for (const c of p.copies) { expect(c.length).toBe(700 * across); expect(Buffer.compare(Buffer.from(c), Buffer.from(b.data))).toBe(0); }
    }
    expect(decode(escpos(sample(48, 50), 1, false)[0], 48).cuts).toBe(0);
  });
  it('splits only when too long, and loses nothing at the joins', () => {
    const b = sample(72, 3000), parts = escpos(b, 3, true, 100_000); expect(parts.length).toBeGreaterThan(3);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(100_000);
    const p = decode(join(parts), 72); expect(p.cuts).toBe(3); for (const c of p.copies) expect(Buffer.compare(Buffer.from(c), Buffer.from(b.data))).toBe(0);
    const short = sample(72, 300); for (const p2 of escpos(short, 5, true, 50_000)) expect(decode(p2, 72).copies.every((c: number[]) => c.length === 300 * 72)).toBe(true); // whole copies stay together
  });
  it('turns dark into black and leaves see-through white', () => {
    const b = toBits({ width: 9, height: 1, data: [0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0, 6, 30, 69, 255, ...Array(16).fill(255), 200, 200, 200, 255] });
    expect([...b.data]).toEqual([0b10010000, 0]);
  });
  it('prints grey as part black, and leaves pure black and white alone', () => {
    const ink = (v: number) => { const p = dots({ width: 16, height: 16, data: new Uint8ClampedArray(1024).map((_, i) => (i % 4 === 3 ? 255 : v)) }); return p.data.filter((x, i) => i % 4 === 0 && x === 0).length / 256; };
    expect([ink(0), ink(255)]).toEqual([1, 0]); expect(ink(165)).toBeGreaterThan(0.25); expect(ink(165)).toBeLessThan(0.45);
  });
});
describe('paper of any size', () => {
  it('knows usual and made-up sizes and refuses nonsense', () => {
    expect(shape('80')).toMatchObject({ w: 80, h: 0, roll: true, dots: 576, pt: 9.5, pdf: 9 }); expect(shape('58')).toMatchObject({ dots: 384, pt: 8, pdf: 7.5 });
    expect(shape('A4')).toMatchObject({ w: 210, h: 297, edge: 13, pt: 10.5, pdf: 10, slim: false }); expect(shape('A5')).toMatchObject({ edge: 9, pt: 8.5, pdf: 8, slim: false });
    expect(shape('roll-110@832')).toMatchObject({ roll: true, dots: 832 }); expect(shape('page-105x148')).toMatchObject({ slim: true, roll: false, edge: 5 });
    expect([usualDots(58), usualDots(80), usualDots(110)]).toEqual([384, 576, 816]);
    for (const x of ['', 'B9', 'roll-10@400', 'roll-80@99', 'page-10x900', 'page-1x', null, 'roll-80@576;x']) expect(isSize(x), String(x)).toBe(false);
  });
});
