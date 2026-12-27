// Settings, products (order sheets), prices, customers and suppliers.
import { type AppEnv, type Ctx, HttpError, all, arr, audit, can, changes, flag, id, int, need, one, oneOf, optId, save, stmt, str } from './lib';
import type { CompanyPart, Detail, Layout, OwnPrice, Product } from '../shared/types';
import type { Perm } from '../shared/access';
import { customerLedgers, customerSums, supplierLedgers } from './ledger';
import { companyOf, formatMoney, formatPercent, today } from '../shared/calc';
import { SEES_PRODUCTS } from './pictures';
import { withCost } from './profit';
import { point } from './deliveries';
import { round } from '../shared/place';

export async function products(env: AppEnv): Promise<Product[]> {
  const [ps, prices] = await Promise.all([
    all(env, 'SELECT * FROM products ORDER BY active DESC, sort, name'),
    all(env, 'SELECT product_id, row_group rg, col_group cg, price_cents price, list_cents list, cost_cents cost FROM prices'),
  ]);
  const by = new Map<string, any[]>();
  for (const { product_id, ...p } of prices) (by.get(product_id) ?? by.set(product_id, []).get(product_id)!).push(p);
  return ps.map((p) => ({ ...p, layout: JSON.parse(p.layout), prices: by.get(p.id) ?? [] }));
}

/** What a customer owes and the terms they get. People without customers.money neither see nor change these. */
const TERMS = { discount_bp: 0, discounts: '{}', discount_show: 'full', bill_type: null, credit_days: 0, credit_limit_cents: 0 };

export async function bootstrap(c: Ctx) {
  const [settings, billTypes, counters, prods, customers, suppliers] = await Promise.all([
    all(c.env, `SELECT key, value FROM settings WHERE key IN ('company','units','prefs','maps')`),
    all(c.env, 'SELECT * FROM bill_types ORDER BY sort, key'),
    all(c.env, 'SELECT * FROM counters'),
    can(c, ...SEES_PRODUCTS) ? products(c.env) : [],
    can(c, 'customers.view') ? all(c.env, 'SELECT * FROM customers ORDER BY name COLLATE NOCASE') : [],
    can(c, 'suppliers.view') ? all(c.env, 'SELECT * FROM suppliers ORDER BY name COLLATE NOCASE') : [],
  ]);
  const s = Object.fromEntries(settings.map((x) => [x.key, JSON.parse(x.value)]));
  s.company = companyOf(s.company);
  if (!can(c, 'prices.view')) for (const p of prods) p.prices = [];
  if (!can(c, 'costs.view')) for (const p of prods) { p.buy_discount_bp = 0; for (const x of p.prices) x.cost = x.list = null; }
  if (!can(c, 'customers.money')) for (const x of customers) Object.assign(x, { opening_cents: 0 }, can(c, 'bills.edit') ? {} : TERMS);
  for (const x of customers) { x.discounts = JSON.parse(x.discounts); x.details = JSON.parse(x.details); }
  if (!can(c, 'suppliers.money')) for (const x of suppliers) x.opening_cents = 0;
  // Bill numbers tell how much is sold, which is nothing for people from outside the office.
  if (c.user.role === 'labeling' && !can(c, 'bills.view', 'orders.view')) { billTypes.length = 0; counters.length = 0; }
  return { user: c.user, ...s, billTypes, counters, products: prods, customers, suppliers };
}

export async function saveSettings(c: Ctx) {
  const b = c.body as any, list = [];
  const put = (k: string, v: unknown) => list.push(stmt(c.env, 'INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v)));
  if (b.company) {
    const o: Record<string, unknown> = {
      phones: arr(b.company.phones, 'Phone numbers', 10).map((p) => ({ name: str(p.name, 'Whose number', 40), number: str(p.number, 'Phone number', 40, true), show: !!p.show })),
      hide: arr(b.company.hide, 'What to print', 10).map((x) => oneOf(x, ['logo', 'address', 'email', 'reg', 'bank', 'footer'] as const satisfies readonly CompanyPart[], 'What to print')),
    };
    for (const k of ['name', 'address', 'email', 'reg', 'bank', 'footer']) o[k] = str(b.company[k], k, 500);
    put('company', o);
  }
  if (b.units) {
    const units = arr(b.units, 'Units', 20).map((u) => ({ key: id(u.key), label: str(u.label, 'Unit name', 12, true), pcs: int(u.pcs, 'Pieces in the unit', 1, 100000) }));
    if (!units.length) throw new HttpError(400, 'Keep at least one unit');
    put('units', units);
  }
  if (b.prefs) {
    put('prefs', {
      chequeDays: int(b.prefs.chequeDays, 'Reminder days', 0, 60), countryCode: str(b.prefs.countryCode, 'Country code', 4).replace(/\D/g, ''),
      billPaper: oneOf(b.prefs.billPaper, ['A4', 'A5', '80', '58'] as const, 'Paper'),
      copiesOn: !!b.prefs.copiesOn, copies: int(b.prefs.copies ?? 2, 'Copies', 2, 5),
      categories: arr(b.prefs.categories, 'Categories', 50).map((x) => str(x, 'Category', 60, true)),
    });
  }
  if (b.maps) {
    const key = str(b.maps.key, 'Google Maps key', 100);
    if (key && !/^AIza[\w-]{30,60}$/.test(key)) throw new HttpError(400, 'That is not a Google Maps key. It starts with AIza.');
    put('maps', { key });
  }
  if (b.billTypes) {
    arr(b.billTypes, 'Bill types', 20).forEach((t, i) => list.push(stmt(c.env,
      `INSERT INTO bill_types (key, title, show_company, prefix, next, sort, active) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT (key) DO UPDATE SET title = excluded.title, show_company = excluded.show_company, prefix = excluded.prefix, next = excluded.next, sort = excluded.sort, active = excluded.active`,
      id(t.key), str(t.title, 'Bill name', 60, true), flag(t.show_company), str(t.prefix, 'Prefix', 12), int(t.next, 'Next number', 1, 1e9), i, flag(t.active))));
  }
  if (b.counters) {
    for (const t of arr(b.counters, 'Numbers', 10)) list.push(stmt(c.env, 'UPDATE counters SET prefix = ?, next = ? WHERE key = ?', str(t.prefix, 'Prefix', 12), int(t.next, 'Next number', 1, 1e9), id(t.key)));
  }
  list.push(audit(c, 'Changed settings', Object.keys(b).join(', ')));
  await save(c.env, list);
  return { ok: true };
}

export function checkLayout(v: any): Layout {
  if (!v || typeof v !== 'object') throw new HttpError(400, 'The sheet is not valid');
  const groups = (x: unknown, what: string) => {
    const g = arr(x, what, 60).map((r) => ({ id: id(r.id, what), label: str(r.label, what, 60) }));
    if (!g.length || new Set(g.map((r) => r.id)).size !== g.length) throw new HttpError(400, `${what}: add at least one, each different`);
    return g;
  };
  const rowGroups = groups(v.rowGroups, 'Row price groups'), colGroups = groups(v.colGroups, 'Column price groups');
  const lines = (x: unknown, what: string, gs: { id: string }[]) => {
    const out = arr(x, what, 120).map((r) => {
      if (!gs.some((g) => g.id === r.group)) throw new HttpError(400, `${what}: every one needs a price group`);
      return { id: id(r.id, what), label: str(r.label, what, 60), group: r.group as string, ...(r.blank ? { blank: true } : {}) };
    });
    if (!out.length || new Set(out.map((r) => r.id)).size !== out.length) throw new HttpError(400, `${what}: add at least one, each different`);
    return out;
  };
  return { rows: lines(v.rows, 'Rows', rowGroups), cols: lines(v.cols, 'Columns', colGroups), rowGroups, colGroups };
}

const optMoney = (v: unknown, name: string) => (v === null || v === undefined ? null : int(v, name));

export async function saveProduct(c: Ctx) {
  const b = c.body, pid = id(c.params[0]), layout = checkLayout(b.layout), name = str(b.name, 'Name', 80, true);
  // Someone who is not shown the costs cannot change them: what is already there stays.
  const hidden = !can(c, 'costs.view'), known = hidden ? await all(c.env, 'SELECT row_group rg, col_group cg, list_cents list FROM prices WHERE product_id = ? AND list_cents IS NOT NULL', pid) : [];
  const buyDiscount = hidden ? (await one(c.env, 'SELECT buy_discount_bp n FROM products WHERE id = ?', pid))?.n ?? 0 : int(b.buy_discount_bp ?? 0, 'Supplier discount', 0, 10000);
  const sent: any[] = arr(b.prices, 'Prices', 4000);
  if (hidden) sent.push(...known.filter((o) => !sent.some((x) => x.rg === o.rg && x.cg === o.cg)).map((o) => ({ ...o, price: null })));
  const listOf = (p: any) => (hidden ? known.find((o) => o.rg === p.rg && o.cg === p.cg)?.list ?? null : p.list === undefined ? p.cost : p.list);
  const prices = withCost(sent.map((p) => ({ rg: id(p.rg), cg: id(p.cg), price: optMoney(p.price, 'Price'), list: optMoney(listOf(p), 'Buying price') })), buyDiscount)
    .filter((p) => (p.price !== null || p.list !== null) && layout.rowGroups.some((g) => g.id === p.rg) && layout.colGroups.some((g) => g.id === p.cg));
  const before = new Map((await all(c.env, 'SELECT row_group rg, col_group cg, cost_cents cost FROM prices WHERE product_id = ?', pid)).map((x) => [`${x.rg}|${x.cg}`, x.cost]));
  const moved = prices.filter((p) => (before.get(`${p.rg}|${p.cg}`) ?? null) !== p.cost).length;
  // A size that still has stock cannot be taken off the sheet, or those pieces would drop out of sight.
  const left = (await all(c.env, 'SELECT row_id r, col_id c FROM stock_levels WHERE product_id = ? AND pcs <> 0', pid)).filter((x) => !layout.rows.some((r) => r.id === x.r) || !layout.cols.some((k) => k.id === x.c));
  if (left.length) {
    const was: Layout = JSON.parse((await one(c.env, 'SELECT layout FROM products WHERE id = ?', pid)).layout), gone = left.filter((x) => was.rows.some((r) => r.id === x.r) && was.cols.some((k) => k.id === x.c));
    if (gone.length) throw new HttpError(409, `${was.rows.find((r) => r.id === gone[0].r)!.label} ${was.cols.find((k) => k.id === gone[0].c)!.label} still has stock. Count it as 0 on the Stock page before taking it off the sheet.`);
  }
  await save(c.env, [
    stmt(c.env, `INSERT INTO products (id, name, category, supplier_id, unit_key, layout, discountable, low_pcs, sort, active, buy_discount_bp) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, category = excluded.category, supplier_id = excluded.supplier_id, unit_key = excluded.unit_key,
      layout = excluded.layout, discountable = excluded.discountable, low_pcs = excluded.low_pcs, sort = excluded.sort, active = excluded.active, buy_discount_bp = excluded.buy_discount_bp`,
      pid, name, str(b.category, 'Category', 60), optId(b.supplier_id, 'Supplier'), id(b.unit_key, 'Unit'), JSON.stringify(layout), flag(b.discountable),
      int(b.low_pcs, 'Low stock level'), int(b.sort, 'Position'), flag(b.active), buyDiscount),
    stmt(c.env, 'DELETE FROM prices WHERE product_id = ?', pid),
    stmt(c.env, `INSERT INTO prices (product_id, row_group, col_group, price_cents, list_cents, cost_cents) SELECT ?1, json_extract(value,'$.rg'), json_extract(value,'$.cg'), json_extract(value,'$.price'), json_extract(value,'$.list'), json_extract(value,'$.cost') FROM json_each(?2)`, pid, JSON.stringify(prices)),
    audit(c, 'Saved product', name + (moved ? `, ${moved} buying ${moved === 1 ? 'cost' : 'costs'} changed` : ''), pid),
  ]);
  return { ok: true };
}

const party = (b: any) => [
  str(b.name, 'Name', 120, true), str(b.contact, 'Contact person', 120), str(b.phone, 'Phone', 60), str(b.whatsapp, 'WhatsApp', 60),
  str(b.email, 'Email', 120), str(b.address, 'Address', 400), int(b.opening_cents, 'Opening balance', -1e12), str(b.notes, 'Notes', 2000), flag(b.active),
];
const PARTY = ['name', 'contact', 'phone', 'whatsapp', 'email', 'address', 'opening_cents', 'notes', 'active'];
/** The exact place and second phone. A page opened before these existed does not send them, and then they stay as they are. */
function placeCols(b: any): { cols: string[]; vals: unknown[] } {
  return 'lat' in b ? { cols: ['lat', 'lng', 'phone2'], vals: [...point(b), str(b.phone2, 'Second phone', 60)] } : { cols: [], vals: [] };
}
const upsert = (table: string, cols: string[]) =>
  `INSERT INTO ${table} (id, ${cols.join(', ')}) VALUES (?${',?'.repeat(cols.length)}) ON CONFLICT (id) DO UPDATE SET ${cols.map((x) => `${x} = excluded.${x}`).join(', ')}`;

const PARTS = { name: ['Name'], contact: ['Contact person'], phone: ['Phone'], whatsapp: ['WhatsApp'], email: ['Email'], address: ['Address'], opening_cents: ['Already owed', formatMoney], notes: ['Notes'] } as Record<string, [string, ((v: any) => string)?]>;
/** Adds the exact place and second phone, unless the page that saved did not send them. */
function withPlace(old: any, now: any, parts: typeof PARTS): [any, any, typeof PARTS] {
  if (!('lat' in now)) return [old, now, parts];
  const spot = (x: any) => ({ ...x, spot: typeof x.lat === 'number' ? `${round(x.lat)}, ${round(x.lng)}` : '' });
  return [spot(old), spot(now), { ...parts, phone2: ['Second phone'], spot: ['Place on the map'] }];
}
/** What to write in the history when someone's details are saved. */
const partyAudit = (c: Ctx, what: string, old: any, now: any, ref: string, parts = PARTS) =>
  audit(c, `${old ? 'Changed' : 'Added'} ${what}`, old ? [now.name, changes(...withPlace(old, now, parts))].filter(Boolean).join(': ').slice(0, 1000) : String(now.name), ref);

const discountRow = (b: any): [bp: number, show: string] => [int(b.discount_bp, 'Discount', 0, 10000), oneOf(b.discount_show, ['full', 'amount', 'hidden'] as const, 'Discount display')];
const checkDetails = (v: unknown): Detail[] => {
  const list = arr(v, 'Other details', 40).map((x) => ({ label: str(x?.label, 'The name of a detail', 60), value: str(x?.value, 'Detail', 500) })).filter((x) => x.value);
  if (list.some((x) => !x.label)) throw new HttpError(400, 'Give every detail a name');
  if (new Set(list.map((x) => x.label.toLowerCase())).size !== list.length) throw new HttpError(400, 'Two details have the same name');
  return list;
};
const detailText = (json: string) => (JSON.parse(json) as Detail[]).map((x) => `${x.label}: ${x.value}`).join(', ');

export async function saveCustomer(c: Ctx) {
  const b = { ...c.body } as Record<string, unknown>, cid = id(c.params[0]), old = await one(c.env, 'SELECT * FROM customers WHERE id = ?', cid);
  if (!can(c, 'customers.money')) for (const [k, none] of Object.entries({ ...TERMS, opening_cents: 0 }).filter(([k]) => k !== 'discounts')) b[k] = old ? old[k] : none;
  const extra = placeCols(b);
  // A page opened before these existed does not send them, and then they stay as they are.
  if (b.details !== undefined) { b.details = JSON.stringify(checkDetails(b.details)); extra.cols.push('details'); extra.vals.push(b.details); } else b.details = old?.details ?? '[]';
  await save(c.env, [
    stmt(c.env, upsert('customers', [...PARTY, ...extra.cols, 'town', 'discount_bp', 'discount_show', 'bill_type', 'credit_days', 'credit_limit_cents']), cid, ...party(b), ...extra.vals,
      str(b.town, 'Town', 80), ...discountRow(b),
      optId(b.bill_type, 'Bill type'), int(b.credit_days, 'Credit days', 0, 3650), int(b.credit_limit_cents, 'Credit limit')),
    partyAudit(c, 'customer', old, b, cid, { ...PARTS, town: ['Town'], discount_bp: ['Discount', (v) => formatPercent(v) + '%'], credit_days: ['Days to pay'], credit_limit_cents: ['Credit limit', formatMoney], details: ['Other details', (v) => detailText(v) || 'nothing'] }),
  ]);
  return { ok: true };
}
/** The usual discount, and the products that have one of their own. Bills already made keep the discount they were made with. */
export async function saveCustomerDiscounts(c: Ctx) {
  const cid = id(c.params[0]), b = c.body, old = await one(c.env, 'SELECT * FROM customers WHERE id = ?', cid), names = new Map((await all(c.env, 'SELECT id, name FROM products')).map((p) => [p.id, p.name]));
  if (!old) throw new HttpError(404, 'Customer not found');
  if (!b.discounts || typeof b.discounts !== 'object' || Array.isArray(b.discounts)) throw new HttpError(400, 'Discounts are not valid');
  const own = Object.fromEntries(Object.entries(b.discounts).map(([p, v]) => { if (!names.has(p)) throw new HttpError(400, 'Product is not valid'); return [p, int(v, 'Discount', 0, 10000)]; }));
  const [bp, show] = discountRow(b), text = (json: string) => Object.entries(JSON.parse(json) as Record<string, number>).map(([p, v]) => `${names.get(p) ?? p} ${v ? formatPercent(v) + '%' : 'none'}`).sort().join(', ') || 'none';
  const said = changes({ ...old, discounts: text(old.discounts) }, { discount_bp: bp, discount_show: show, discounts: text(JSON.stringify(own)) },
    { discount_bp: ['Discount', (v) => formatPercent(v) + '%'], discounts: ['Products with their own discount'], discount_show: ['On the printed bill', (v) => ({ full: '% and amount', amount: 'amount only', hidden: 'not shown' })[v as 'full']] });
  if (said) await save(c.env, [
    stmt(c.env, 'UPDATE customers SET discount_bp = ?, discount_show = ?, discounts = ? WHERE id = ?', bp, show, JSON.stringify(own), cid),
    audit(c, 'Changed discounts', `${old.name}: ${said}`.slice(0, 1000), cid),
  ]);
  return { ok: true };
}
export async function saveSupplier(c: Ctx) {
  const sid = id(c.params[0]), b = { ...c.body } as Record<string, unknown>, old = await one(c.env, 'SELECT * FROM suppliers WHERE id = ?', sid);
  if (!can(c, 'suppliers.money')) b.opening_cents = old?.opening_cents ?? 0;
  const extra = placeCols(b);
  await save(c.env, [stmt(c.env, upsert('suppliers', [...PARTY, ...extra.cols]), sid, ...party(b), ...extra.vals), partyAudit(c, 'supplier', old, b, sid)]);
  return { ok: true };
}
export async function saveCustomerPrices(c: Ctx) {
  const cid = id(c.params[0]), had = await customerPrices(c);
  const list = arr(c.body.prices, 'Prices', 4000).map((p) => ({ p: id(p.product_id), rg: id(p.rg), cg: id(p.cg), v: int(p.price, 'Price'), plus: flag(p.plus_discount ?? had.find((x) => x.product_id === p.product_id && x.rg === p.rg && x.cg === p.cg)?.plus_discount) }));
  await save(c.env, [
    stmt(c.env, 'DELETE FROM customer_prices WHERE customer_id = ?', cid),
    stmt(c.env, `INSERT INTO customer_prices (customer_id, product_id, row_group, col_group, price_cents, plus_discount) SELECT ?1, json_extract(value,'$.p'), json_extract(value,'$.rg'), json_extract(value,'$.cg'), json_extract(value,'$.v'), json_extract(value,'$.plus') FROM json_each(?2)`, cid, JSON.stringify(list)),
    audit(c, 'Changed special prices', `${list.length} prices`, cid),
  ]);
  return { ok: true };
}
export const customerPrices = (c: Ctx) =>
  all<OwnPrice>(c.env, 'SELECT product_id, row_group rg, col_group cg, price_cents price, plus_discount FROM customer_prices WHERE customer_id = ?', id(c.params[0]));

export async function customerBalances(c: Ctx) {
  return (await customerSums(c.env, today())).map(({ name, late, dues, ...x }) => x);
}
export async function supplierBalances(c: Ctx) {
  return [...(await supplierLedgers(c.env))].map(([sid, x]) => ({ id: sid, balance: x.balance, pending: x.pending, billed: x.billed }));
}

export async function customerDetail(c: Ctx) {
  const cid = id(c.params[0]);
  const x = (await customerLedgers(c.env, cid)).get(cid);
  if (!x) throw new HttpError(404, 'Customer not found');
  const [orders, invoices, payments, prices, top] = await Promise.all([
    all(c.env, 'SELECT id, number, date, due_date, status FROM orders WHERE customer_id = ? ORDER BY date DESC, number DESC', cid),
    all(c.env, 'SELECT id, number, title, date, due_date, total_cents, void FROM invoices WHERE customer_id = ? ORDER BY date DESC, number DESC', cid),
    all(c.env, 'SELECT p.*, i.number invoice_number FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id WHERE p.customer_id = ? ORDER BY p.date DESC, p.number DESC', cid),
    customerPrices(c),
    all(c.env, `SELECT p.name, sum(l.pcs) pcs, sum(l.net_cents) cents FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id JOIN products p ON p.id = l.product_id
      WHERE i.customer_id = ? AND i.void = 0 GROUP BY p.id ORDER BY cents DESC`, cid),
  ]);
  // null means "you may not see this", which is different from an empty list.
  return {
    ...(can(c, 'customers.money') ? { balance: x.balance, pending: x.pending, billed: x.billed, received: x.received, openingLeft: x.openingLeft } : { balance: null }),
    orders: can(c, 'orders.view') ? orders : null, payments: can(c, 'payments.view') ? payments : null, prices: can(c, 'prices.view') ? prices : null,
    top: can(c, 'bills.view') ? top : top.map((t) => ({ ...t, cents: null })),
    invoices: can(c, 'bills.view') ? invoices.map((i) => ({ ...i, paid_cents: x.paid.get(i.id) ?? 0 })) : null,
  };
}
export async function supplierDetail(c: Ctx) {
  const sid = id(c.params[0]);
  const x = (await supplierLedgers(c.env, sid)).get(sid);
  if (!x) throw new HttpError(404, 'Supplier not found');
  const [orders, bills, payments] = await Promise.all([
    all(c.env, 'SELECT id, number, date, due_date, status FROM orders WHERE supplier_id = ? ORDER BY date DESC, number DESC', sid),
    all(c.env, 'SELECT * FROM supplier_bills WHERE supplier_id = ? ORDER BY date DESC', sid),
    all(c.env, 'SELECT * FROM payments WHERE supplier_id = ? ORDER BY date DESC, number DESC', sid),
  ]);
  if (!can(c, 'suppliers.money')) return { balance: null, orders: can(c, 'buying.view') ? orders : null, bills: null, payments: null };
  return { balance: x.balance, pending: x.pending, billed: x.billed, received: x.received, orders: can(c, 'buying.view') ? orders : null, bills, payments };
}
export async function activity(c: Ctx) {
  const ref = c.url.searchParams.get('ref');
  if (ref) {
    // People who may not see the whole history may still see what was done to a bill or payment that they are allowed to open.
    if (!can(c, 'activity.view')) {
      const pay = await one(c.env, 'SELECT direction FROM payments WHERE id = ?', ref);
      const open = pay ? can(c, pay.direction === 'in' ? 'payments.view' : 'suppliers.money') : can(c, 'bills.view') && !!(await one(c.env, 'SELECT 1 FROM invoices WHERE id = ?', ref));
      if (!open) need(c, 'activity.view');
    }
    return all(c.env, 'SELECT * FROM audit WHERE ref_id = ? ORDER BY id DESC LIMIT 50', ref);
  }
  need(c, 'activity.view');
  const q = `%${str(c.url.searchParams.get('q'), 'Search', 60).replace(/[\\%_]/g, '\\$&')}%`, before = Number(c.url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
  return all(c.env, `SELECT * FROM audit WHERE id < ?1 AND (user_name || ' ' || action || ' ' || detail) LIKE ?2 ESCAPE '\\' ORDER BY id DESC LIMIT 200`, before, q);
}
export async function search(c: Ctx) {
  const q = str(c.url.searchParams.get('q'), 'Search', 60);
  if (q.length < 2) return [];
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`, up = q.toUpperCase(), n = /^\d{1,9}$/.test(q) ? Number(q) : -1;
  /**
   * Bills, orders and cheques to look through. First the newest 200, and any older one whose number starts with what was typed
   * or is that number ("12" finds S-0012): these are found through the index. Only when nothing at all is found is every record read.
   */
  const from = (table: string, col: string, every: boolean) => (every ? table : `(SELECT * FROM ${table} WHERE rowid IN (SELECT rowid FROM (SELECT rowid FROM ${table} ORDER BY rowid DESC LIMIT 200)
    UNION SELECT rowid FROM (SELECT rowid FROM ${table} WHERE ${col} >= ?2 AND ${col} < ?2 || char(65535) LIMIT 50)
    UNION SELECT rowid FROM ${table} WHERE ${col} IN (SELECT prefix || printf('%04d', ?3) FROM bill_types UNION SELECT prefix || printf('%04d', ?3) FROM counters)))`);
  const look = (every: boolean, names = false) => all(c.env, `
    SELECT * FROM (SELECT 'customer' kind, id, name title, town || CASE WHEN phone <> '' THEN '  ' || phone ELSE '' END detail FROM customers WHERE name LIKE ?1 ESCAPE '\\' OR phone LIKE ?1 ESCAPE '\\' OR town LIKE ?1 ESCAPE '\\' LIMIT 6)
    ${names ? '' : `UNION ALL SELECT * FROM (SELECT 'bill', i.id, i.number, c.name || CASE WHEN i.void THEN '  cancelled' ELSE '' END || CASE WHEN i.number NOT LIKE ?1 ESCAPE '\\' THEN '  had this number before' ELSE '' END FROM (
        SELECT id, number, customer_id, void, date FROM ${from('invoices', 'number', every)} WHERE number LIKE ?1 ESCAPE '\\'
        UNION SELECT id, number, customer_id, void, date FROM invoices WHERE id IN (SELECT invoice_id FROM invoice_versions WHERE number LIKE ?1 ESCAPE '\\')) i JOIN customers c ON c.id = i.customer_id ORDER BY i.date DESC LIMIT 6)
    UNION ALL SELECT * FROM (SELECT CASE WHEN o.kind = 'supplier' THEN 'buying' ELSE 'order' END, o.id, o.number, coalesce(c.name, s.name) FROM ${from('orders', 'number', every)} o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN suppliers s ON s.id = o.supplier_id WHERE o.number LIKE ?1 ESCAPE '\\' ORDER BY o.date DESC LIMIT 6)
    UNION ALL SELECT * FROM (SELECT CASE WHEN p.direction = 'in' THEN 'cheque' ELSE 'cheque_out' END, p.id, 'Cheque ' || p.cheque_no, coalesce(c.name, s.name) FROM ${from('payments', 'cheque_no', every)} p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.cheque_no LIKE ?1 ESCAPE '\\' AND p.void = 0 LIMIT 6)`}
    UNION ALL SELECT * FROM (SELECT 'supplier', id, name, phone FROM suppliers WHERE name LIKE ?1 ESCAPE '\\' LIMIT 4)`, like, ...(every || names ? [] : [up, n]));
  // Bills, orders and cheques all have a digit in their number, so words without one are looked up among the names first.
  let rows = /\d/.test(q) ? [] : await look(false, true);
  if (!rows.length) rows = await look(false);
  if (!rows.length && q.length >= 3 && /\d/.test(q)) rows = await look(true);
  const see: Record<string, Perm> = { customer: 'customers.view', bill: 'bills.view', order: 'orders.view', buying: 'buying.view', cheque: 'payments.view', cheque_out: 'suppliers.money', supplier: 'suppliers.view' };
  return rows.filter((r) => can(c, see[r.kind]));
}
