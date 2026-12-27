import { expect, test } from 'vitest';
import { ALL, changesFrom, type Job, JOBS, NEEDS, permsFor, toggle } from '../shared/access';

test('every standard list is complete: nothing in it is missing what it needs', () => {
  for (const j of Object.keys(JOBS) as Job[]) expect(permsFor(j).slice().sort()).toEqual(JOBS[j].perms.slice().sort());
});
test('only the owner sees cost prices by default', () => {
  for (const j of Object.keys(JOBS) as Job[]) expect(permsFor(j)).not.toContain('costs.view');
  expect(permsFor('owner')).toEqual(ALL);
});
test('stopping one thing also stops what depends on it, and allowing brings what it needs', () => {
  const p = toggle(permsFor('accounts'), 'customers.view', false);
  for (const x of ['bills.view', 'bills.edit', 'payments.edit'] as const) expect(p).not.toContain(x);
  expect(toggle([], 'bills.edit', true)).toEqual(expect.arrayContaining(['bills.view', 'prices.view', 'customers.view']));
  expect(permsFor('accounts', changesFrom('accounts', p))).toEqual(p);
  for (const x of ALL) expect(permsFor('delivery', changesFrom('delivery', toggle(permsFor('delivery'), x, true)))).toEqual(expect.arrayContaining(NEEDS[x] ?? []));
});
