import { describe, expect, it } from 'vitest';
import { calcInvoice, formatMoney, formatQty, isDate, netCost, parseMoney, parseQty, settle, summarise, usualDiscount } from '../shared/calc';
import type { Cell, Layout } from '../shared/types';

const line = (doz: number, rate: number, discountable = 1) => ({ pcs: parseQty(String(doz), 12)!, rate_cents: rate * 100, discountable });
const sample = [line(2, 158), line(1, 155), line(1, 153), line(1, 178), line(1, 188), line(7, 225)];

describe('quantities', () => {
  it('reads dozens, half dozens and loose pieces', () => {
    expect(parseQty('6', 12)).toBe(72);
    expect(parseQty('5.5', 12)).toBe(66);
    expect(parseQty('5½', 12)).toBe(66);
    expect(parseQty('.25', 12)).toBe(3);
    expect(parseQty('5+5', 12)).toBe(65);
    expect(parseQty('02', 12)).toBe(24);
    expect(parseQty('7', 1)).toBe(7);
    expect(parseQty(' ', 12)).toBeNull();
  });
  it('refuses part pieces and nonsense', () => {
    for (const t of ['5.3', 'abc', '-2', '.', '1.2.3', '5+']) expect(parseQty(t, 12)).toBeNaN();
    expect(parseQty('1.5', 1)).toBeNaN();
  });
  it('writes back every quantity so it reads the same', () => {
    for (const u of [1, 2, 3, 7, 10, 12, 144]) for (let p = 0; p <= 600; p++) expect(parseQty(formatQty(p, u), u)).toBe(p);
  });
});

describe('real cost', () => {
  it('takes the supplier discount off, to the nearest cent', () => {
    expect(netCost(20000, 1000)).toBe(18000);
    expect(netCost(15550, 725)).toBe(14423); // 14422.625
    expect(netCost(20000, 0)).toBe(20000);
    expect(netCost(20000, 10000)).toBe(0);
    expect(netCost(null, 1000)).toBeNull();
  });
});

describe('money', () => {
  it('reads and writes rupees', () => {
    expect(parseMoney('30,780')).toBe(3078000);
    expect(parseMoney('158/-')).toBe(15800);
    expect(parseMoney('142.2')).toBe(14220);
    expect(parseMoney('1.234')).toBeNaN();
    expect(formatMoney(3078000)).toBe('30,780');
    expect(formatMoney(384750)).toBe('3,847.50');
    expect(formatMoney(-123456705)).toBe('-1,234,567.05');
  });
});

describe('bill', () => {
  it('matches the handwritten On Approval bill', () => {
    const b = calcInvoice(sample, { mode: 'percent', value: 0, show: 'full' });
    expect(b.lines.map((l) => l.amount / 100)).toEqual([3792, 1860, 1836, 2136, 2256, 18900]);
    expect(b.total).toBe(3078000);
    expect(formatQty(sample.reduce((a, l) => a + l.pcs, 0), 12)).toBe('13');
  });
  it('takes a shown discount off the total', () => {
    const b = calcInvoice(sample, { mode: 'percent', value: 1250, show: 'full' });
    expect([b.discount, b.total]).toEqual([384750, 2693250]);
  });
  it('discounts only the lines that allow it', () => {
    const b = calcInvoice([line(1, 100), line(1, 100, 0)], { mode: 'percent', value: 1000, show: 'full' });
    expect([b.base, b.discount, b.total]).toEqual([120000, 12000, 228000]);
    expect(b.lines.map((l) => l.net)).toEqual([108000, 120000]);
  });
  it('builds a hidden discount into the rates so the print adds up', () => {
    const b = calcInvoice(sample, { mode: 'percent', value: 1250, show: 'hidden' });
    expect(b.lines.reduce((a, l, i) => a + l.netRate * sample[i].pcs, 0)).toBe(b.total);
    expect(b.gross - b.discount).toBe(b.total);
  });
  it('always adds up for any mix of rates and discounts', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 3000; i++) {
      const lines = Array.from({ length: 1 + rnd(9) }, () => ({ pcs: 1 + rnd(500), rate_cents: rnd(90000), discountable: rnd(4) ? 1 : 0 }));
      for (const show of ['full', 'hidden'] as const) {
        const b = calcInvoice(lines, { mode: 'percent', value: rnd(10001), show });
        expect(b.lines.reduce((a, l) => a + l.net, 0)).toBe(b.total);
        expect(b.gross - b.discount).toBe(b.total);
        expect(b.total).toBeGreaterThanOrEqual(0);
        expect(b.lines.every((l) => l.net >= 0)).toBe(true);
      }
    }
  });
  it('takes a different discount off single lines', () => {
    const lines = [line(1, 100), { ...line(1, 200), discount_bp: 500 }, { ...line(1, 50), discount_bp: 0 }, line(1, 10, 0)];
    const b = calcInvoice(lines, { mode: 'percent', value: 1000, show: 'full' });
    expect(b.parts).toEqual([{ bp: 1000, base: 120000, discount: 12000 }, { bp: 500, base: 240000, discount: 12000 }]);
    expect([b.gross, b.discount, b.total]).toEqual([432000, 24000, 408000]);
    expect(b.lines.map((l) => l.net)).toEqual([108000, 228000, 60000, 12000]);
    const h = calcInvoice(lines, { mode: 'percent', value: 0, show: 'hidden' });
    expect(h.lines.map((l) => l.netRate)).toEqual([10000, 19000, 5000, 1000]);
    expect(calcInvoice(lines, { mode: 'amount', value: 1000, show: 'full' }).discount).toBe(1000);
  });
  it('always adds up when lines have their own discounts', () => {
    let seed = 11;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 3000; i++) {
      const lines = Array.from({ length: 1 + rnd(9) }, () => ({ pcs: 1 + rnd(500), rate_cents: rnd(90000), discountable: rnd(4) ? 1 : 0, discount_bp: rnd(2) ? null : rnd(4) * 500 }));
      for (const show of ['full', 'amount', 'hidden'] as const) {
        const b = calcInvoice(lines, { mode: 'percent', value: rnd(10001), show });
        expect(b.lines.reduce((a, l) => a + l.net, 0)).toBe(b.total);
        expect(b.parts.reduce((a, p) => a + p.discount, 0)).toBe(b.discount);
        expect(b.gross - b.discount).toBe(b.total);
        expect(b.lines.every((l) => l.net >= 0 && l.net <= l.amount)).toBe(true);
      }
    }
  });
  it('knows what a shop usually gets, and never takes a discount off twice', () => {
    const c = { discounts: { b: 500, c: 0, socks: 300 } }, p = (id: string, discountable = 1) => ({ id, discountable });
    expect(usualDiscount(c, p('a'))).toEqual({ discountable: 1, discount_bp: null });
    expect(usualDiscount(c, p('b'))).toEqual({ discountable: 1, discount_bp: 500 });
    expect(usualDiscount(c, p('c'))).toEqual({ discountable: 0, discount_bp: null });
    expect(usualDiscount(c, p('socks', 0))).toEqual({ discountable: 1, discount_bp: 300 });
    expect(usualDiscount(c, p('other', 0))).toEqual({ discountable: 0, discount_bp: null });
    expect(usualDiscount(c, p('b'), { plus_discount: 0 })).toEqual({ discountable: 0, discount_bp: null });
    expect(usualDiscount(c, p('b'), { plus_discount: 1 })).toEqual({ discountable: 1, discount_bp: 500 });
  });
  it('refuses a discount bigger than the bill', () => {
    expect(() => calcInvoice([line(1, 10)], { mode: 'amount', value: 12001, show: 'full' })).toThrow();
  });
});

describe('sheet summary', () => {
  const layout: Layout = {
    rows: [{ id: 'w1', label: 'White H/L', group: 'w' }, { id: 'w2', label: 'White S/L', group: 'w' }, { id: 'b', label: 'Black', group: 'c' }],
    cols: [{ id: '30', label: '30', group: 'a' }, { id: '32', label: '32', group: 'a' }, { id: '40', label: '40', group: 'b' }],
    rowGroups: [{ id: 'w', label: 'White' }, { id: 'c', label: 'Colour' }], colGroups: [{ id: 'a', label: '30/32' }, { id: 'b', label: '40' }],
  };
  it('adds boxes by price group, using what was found', () => {
    const cells: Cell[] = [{ r: 'w1', c: '32', o: 72, s: 66 }, { r: 'w2', c: '30', o: 12, s: null }, { r: 'b', c: '40', o: 24, s: 0 }];
    const s = summarise(layout, cells);
    expect([s.get('w', 'a'), s.get('c', 'b'), s.total]).toEqual([78, 0, 78]);
    expect(summarise(layout, cells, (c) => c.o).total).toBe(108);
  });
});

describe('customer balance', () => {
  const bills = [{ id: 'b', date: '2026-02-01', due_date: null, total: 500 }, { id: 'a', date: '2026-01-01', due_date: null, total: 1000 }];
  it('pays the opening balance, then the oldest bill', () => {
    const l = settle(200, bills, [{ invoice_id: null, amount: 700, pending: false }]);
    expect([l.openingLeft, l.paid.get('a'), l.paid.get('b'), l.balance]).toEqual([0, 500, 0, 1000]);
  });
  it('pays a named bill first and keeps any extra as credit', () => {
    const l = settle(0, bills, [{ invoice_id: 'b', amount: 600, pending: true }]);
    expect([l.paid.get('b'), l.paid.get('a'), l.balance, l.pending]).toEqual([500, 100, 900, 600]);
    expect(settle(0, bills, [{ invoice_id: null, amount: 2000, pending: false }]).balance).toBe(-500);
  });
});

it('checks dates', () => {
  expect(isDate('2026-02-29')).toBe(false);
  expect(isDate('2028-02-29')).toBe(true);
  expect(isDate('x')).toBe(false);
});
