// Who may do what. The server checks every request against this list; the screens use the same list to hide what is not allowed.
// To add a permission: add it to PERMS, add it to the jobs that normally have it, then use it in the routes of src/index.ts.

export const PERMS = {
  'orders.view': ['Orders', 'See customer orders'],
  'orders.edit': ['Orders', 'Take and change orders'],
  'orders.check': ['Orders', 'Pick and check items in the stores'],
  'orders.cancel': ['Orders', 'Cancel and reopen orders'],
  'customers.view': ['Customers', 'See customers and their phone numbers'],
  'customers.edit': ['Customers', 'Add and change customers'],
  'customers.money': ['Customers', 'See what customers owe, and set discounts and credit'],
  'prices.special': ['Customers', 'Set special prices for one shop'],
  'bills.view': ['Bills', 'See bills'],
  'bills.edit': ['Bills', 'Make and change bills'],
  'bills.cancel': ['Bills', 'Cancel bills'],
  'payments.view': ['Money', 'See payments and cheques'],
  'payments.edit': ['Money', 'Receive payments and update cheques'],
  'payments.remove': ['Money', 'Remove payments, expenses and supplier bills'],
  'expenses.edit': ['Money', 'See and add expenses'],
  'deliveries.do': ['Delivery', 'Do the deliveries given to them'],
  'deliveries.assign': ['Delivery', 'See all deliveries and choose who does them'],
  'stock.view': ['Stock and buying', 'See stock'],
  'stock.count': ['Stock and buying', 'Count stock'],
  'buying.view': ['Stock and buying', 'See buying orders'],
  'buying.edit': ['Stock and buying', 'Make buying orders and receive goods'],
  'suppliers.view': ['Stock and buying', 'See suppliers and their phone numbers'],
  'suppliers.edit': ['Stock and buying', 'Add and change suppliers'],
  'suppliers.money': ['Stock and buying', 'See what you owe suppliers, enter their bills and pay them'],
  'labeling.do': ['Labeling', 'Label and pack the goods given to them, and see their own pay'],
  'labeling.manage': ['Labeling', 'Give out goods for labeling and check them when they come back'],
  'labeling.pay': ['Labeling', 'See and make the labeling payments'],
  'prices.view': ['Products and prices', 'See selling prices'],
  'products.edit': ['Products and prices', 'Change products and standard prices'],
  'costs.view': ['Products and prices', 'See cost prices and profit'],
  'reports.view': ['Office', 'See reports'],
  'campaigns.send': ['Office', 'Send messages and price lists to customers'],
  'activity.view': ['Office', 'See the history of what everyone did'],
  'settings.edit': ['Office', 'Change company, bill and reminder settings'],
} as const;
export type Perm = keyof typeof PERMS;
export const ALL = Object.keys(PERMS) as Perm[];

/** Some things make no sense without others: making bills needs seeing bills, prices and customers. */
export const NEEDS: Partial<Record<Perm, Perm[]>> = {
  'orders.edit': ['orders.view', 'customers.view'], 'orders.check': ['orders.view'], 'orders.cancel': ['orders.view'],
  'customers.edit': ['customers.view'], 'customers.money': ['customers.view'], 'prices.special': ['customers.view', 'prices.view'],
  'bills.view': ['customers.view'], 'bills.edit': ['bills.view', 'prices.view'], 'bills.cancel': ['bills.view'],
  'payments.view': ['customers.view'], 'payments.edit': ['payments.view'], 'deliveries.assign': ['orders.view', 'customers.view'],
  'stock.count': ['stock.view'], 'buying.view': ['suppliers.view'], 'buying.edit': ['buying.view'],
  'suppliers.edit': ['suppliers.view'], 'suppliers.money': ['suppliers.view'], 'products.edit': ['prices.view'], 'costs.view': ['prices.view'],
  'campaigns.send': ['customers.view'], 'labeling.pay': ['labeling.manage'],
};

export type Job = 'manager' | 'orders' | 'stores' | 'accounts' | 'delivery' | 'labeling';
export type Role = 'owner' | Job;
export type WorksFor = 'company' | 'third' | 'tied';
export const WORKS_FOR: Record<WorksFor, string> = { company: 'Company staff', third: 'Third party', tied: 'Tied to the company' };

export const JOBS: Record<Job, { title: string; about: string; perms: Perm[] }> = {
  manager: {
    title: 'Manager', about: 'Runs the daily work. Sees everything except cost prices and settings.',
    perms: ALL.filter((p) => !['costs.view', 'settings.edit', 'payments.remove', 'products.edit', 'deliveries.do', 'labeling.do'].includes(p)),
  },
  orders: { title: 'Order taker', about: 'Takes orders from shops and follows them.', perms: ['orders.view', 'orders.edit', 'customers.view', 'customers.edit', 'prices.view', 'stock.view'] },
  stores: { title: 'Stores', about: 'Picks the items, checks them against the order, and counts stock.', perms: ['orders.view', 'orders.check', 'stock.view', 'stock.count'] },
  accounts: {
    title: 'Accounts and billing', about: 'Makes bills, receives payments and looks after cheques.',
    perms: ['orders.view', 'customers.view', 'customers.edit', 'customers.money', 'prices.view', 'prices.special', 'bills.view', 'bills.edit', 'payments.view', 'payments.edit', 'expenses.edit', 'suppliers.view', 'suppliers.money', 'reports.view'],
  },
  delivery: { title: 'Delivery', about: 'Sees only the deliveries given to them.', perms: ['deliveries.do'] },
  labeling: { title: 'Labeling and packing', about: 'Sees only the goods given to them to label and pack, and their own pay.', perms: ['labeling.do'] },
};
export const roleTitle = (r: Role) => (r === 'owner' ? 'Owner' : JOBS[r].title);

export type Changes = Partial<Record<Perm, 0 | 1>>;
/** What a person may do: the standard for the job, plus and minus the owner's changes. Owners may do everything. */
export function permsFor(role: Role, changes: Changes = {}): Perm[] {
  if (role === 'owner') return ALL;
  const want = new Set(ALL.filter((p) => changes[p] === 1 || (changes[p] !== 0 && JOBS[role].perms.includes(p))));
  // Drop anything whose own needs are missing, until nothing more falls away.
  for (let n = -1; n !== want.size;) { n = want.size; for (const p of want) if (NEEDS[p]?.some((x) => !want.has(x))) want.delete(p); }
  return ALL.filter((p) => want.has(p));
}
/** Ticks or unticks one permission and whatever has to follow it. */
export function toggle(have: Perm[], p: Perm, on: boolean): Perm[] {
  const s = new Set(have);
  const add = (x: Perm) => { s.add(x); NEEDS[x]?.forEach(add); };
  const drop = (x: Perm) => { s.delete(x); for (const y of [...s]) if (NEEDS[y]?.includes(x)) drop(y); };
  (on ? add : drop)(p);
  return ALL.filter((x) => s.has(x));
}
export function changesFrom(job: Job, have: Perm[]): Changes {
  const std = JOBS[job].perms, c: Changes = {};
  for (const p of ALL) if (have.includes(p) !== std.includes(p)) c[p] = have.includes(p) ? 1 : 0;
  return c;
}
