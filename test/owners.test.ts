import { describe, expect, it } from 'vitest';
import { GROUPS, WORDING, due, fill, forOwners, keyOf, listParams, noOwners, oneParams, straightAway } from '../shared/owners';
import type { Alert } from '../shared/types';
const a = (o: Partial<Alert>): Alert => ({ kind: 'overdue', level: 'soon', text: 'Collect from Shop', detail: '1 bill past the due date', link: '/customers/1', need: [], ...o });

describe('owner reminders', () => {
  it('keeps the whole list inside 1,024 letters and every part on one line, and says how many were left out', () => {
    const many = ['cheque', 'overdue', 'check', 'stock', 'backup'].flatMap((kind) => Array.from({ length: 60 }, (_, i) => a({ kind: kind as Alert['kind'], text: `A very long shop name with\nmany words number ${i}`, amount: 1e9, detail: 'Cheque 123456,\tBank of Somewhere, dated 27/12/2026 (in 3 days)' })));
    for (const list of [many, many.slice(0, 60), many.slice(0, 1), []]) {
      const p = listParams('27/12/2026', list), text = fill('list', p);
      expect(text.length).toBeLessThanOrEqual(1024); for (const v of Object.values(p)) expect(v).toMatch(/^\S(?!.*\s{2})[^\n\t]*\S$/);
    }
    expect(listParams('x', many).stock).toMatch(/^60, Rs .* in all: .* and \d+ more$/); expect(listParams('x', []).stock).toBe('Nothing now');
  });
  it('gives the room of empty parts to the full one', () => { const list = Array.from({ length: 40 }, (_, i) => a({ text: `Collect from Shop ${i}` })); expect(listParams('x', list).collect.length).toBeGreaterThan(550); });
  it('puts one reminder into words without double full stops', () => { expect(fill('one', oneParams(a({ amount: 4500000, detail: 'Late.' })))).toMatch(/^Business reminder: Collect from Shop, Rs 45,000\.\n\nDetails: Late\.\n/); });
  it('knows a reminder again when only the days in it changed, and calls it new when it turns urgent', () => {
    const c = (o: Partial<Alert>) => keyOf(a({ kind: 'cheque', key: 'cheque|1', ...o }));
    expect(c({ detail: 'in 2 days' })).toBe(c({ detail: 'tomorrow' })); expect(c({ level: 'now' })).not.toBe(c({}));
  });
  it('shows a delivery once, and never sends what is only for the delivery person', () => {
    const mine = a({ kind: 'delivery', user: 'u1', link: '/deliveries/1', text: 'New: Deliver to X', level: 'now' }), office = a({ kind: 'delivery', link: '/deliveries/1', text: 'Late: Deliver to X', level: 'now' });
    expect(forOwners([mine, office])).toEqual([office]); expect(forOwners([mine])[0].text).toBe('Deliver to X'); expect(straightAway(forOwners([mine])[0], noOwners.how)).toBe(false);
  });
  it('sends each time once it has come, but not when it is long past', () => { expect(due(['08:00', '14:00'], '08:00')).toEqual(['08:00']); expect(due(['08:00'], '07:59')).toEqual([]); expect(due(['08:00'], '10:00')).toEqual([]); });
  it('has wording Meta accepts: nothing changing at either end, a sample for every part', () => {
    for (const w of Object.values(WORDING)) { expect(w.body).not.toMatch(/^\s*\{\{|\}\}\s*$/); expect(w.body.length).toBeLessThan(600); expect([...w.body.matchAll(/\{\{([a-z_]+)\}\}/g)].map((m) => m[1]).sort()).toEqual(Object.keys(w.sample).sort()); }
    expect(GROUPS.length).toBe(Object.keys(noOwners.how).length);
  });
});
