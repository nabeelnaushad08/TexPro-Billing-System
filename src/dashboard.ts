// The first page of every login: what is urgent, what is waiting for this person, what they have done, and news from the others.
// Each part is sent only to people allowed to see it.
import { type Ctx, all, can, one } from './lib';
import { alerts } from './money';
import { customerSums } from './ledger';
import { addDays, today } from '../shared/calc';
import { LIVE } from '../shared/place';
import { type Perm, type Role } from '../shared/access';

/** Finished pieces of work, by the words written in the history. Add an entry here to make new work count on the dashboards. */
export const WORK: Record<string, string> = {
  'Made order': 'Orders taken', 'Order marked checked': 'Orders checked', 'Made bill': 'Bills made', 'Changed bill': 'Bills changed', 'Received payment': 'Payments received',
  'Cheque marked banked': 'Cheques banked', 'Cheque marked deposited': 'Cheques banked', // the second is how it was written at first
  'Order marked delivered': 'Deliveries done', 'Delivery finished': 'Deliveries done', 'Order marked received': 'Goods received', 'Counted stock': 'Stock counts',
};
/** What others did that this person should hear about, and who hears it. */
const NEWS: Record<string, [string, Perm[]]> = {
  'Made order': ['took an order', ['orders.check', 'orders.cancel']], 'Changed order': ['changed an order', ['orders.check', 'orders.cancel']], 'Order marked checked': ['finished checking', ['bills.edit', 'orders.edit']],
  'Order marked delivered': ['delivered', ['orders.view']], 'Order marked cancelled': ['cancelled an order', ['orders.view']], 'Reopened order': ['reopened an order', ['orders.view']], 'Order marked received': ['received goods', ['stock.view', 'buying.view']],
  'Made bill': ['made a bill', ['bills.view']], 'Changed bill': ['changed a bill', ['bills.view']], 'Cancelled bill': ['cancelled a bill', ['bills.view']],
  'Received payment': ['received a payment', ['payments.view']], 'Cheque marked returned': ['marked a cheque as returned', ['payments.view']], 'Cheque marked bounced': ['marked a cheque as returned', ['payments.view']], 'Removed payment': ['removed a payment', ['payments.view']],
  'Counted stock': ['counted stock', ['stock.view']],
  'Delivery finished': ['finished a delivery', ['deliveries.assign', 'orders.view']], 'Delivery could not be finished': ['could not finish a delivery', ['deliveries.assign']], 'Delivery declined': ['cannot take a delivery', ['deliveries.assign']],
};
const marks = (o: object) => Object.keys(o).map(() => '?').join();

export async function dashboard(c: Ctx) {
  const now = today(), month = now.slice(0, 8) + '01', office = ['owner', 'manager'].includes(c.user.role), team = can(c, 'activity.view');
  // Days start at midnight in Sri Lanka, which is 18:30 the evening before in the database.
  const since = `${addDays(now, -7)}T18:30:00.000Z`, recent = `${addDays(now, -3)}T18:30:00.000Z`;
  const steps = ([['open', 'orders.check'], ['checked', 'bills.edit'], ['billed', 'deliveries.assign']] as const).filter(([, p]) => !office && can(c, p)).map(([s]) => s);
  const money = can(c, 'customers.money'), sums = can(c, 'reports.view'), pays = can(c, 'payments.view');
  const ORDERS = `SELECT o.id, o.number, o.date, o.due_date, o.status, c.name FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.kind = 'customer'`;
  const sumsNow = money ? customerSums(c.env, now) : Promise.resolve([]);
  const [list, done, people, news, queue, following, counts, sales, days, got, inHand, ledgers] = await Promise.all([
    alerts(c.env, c.user, sumsNow),
    all(c.env, `SELECT user_id, date(at, '+330 minutes') day, action, count(DISTINCT coalesce(ref_id, id)) n FROM audit WHERE at >= ? AND user_id IS NOT NULL AND (? OR user_id = ?) AND action IN (${marks(WORK)}) GROUP BY 1,2,3`, since, team ? 1 : 0, c.user.id, ...Object.keys(WORK)),
    team ? all(c.env, `SELECT u.id, u.name, u.role, u.job, (SELECT max(at) FROM audit a WHERE a.user_id = u.id) last FROM users u WHERE u.active = 1 ORDER BY u.name`) : [],
    all(c.env, `SELECT a.id, a.at, a.user_name, a.action, a.ref_id, coalesce(o.number, i.number, p.number, d.number) number, o.kind, p.direction, coalesce(c.name, s.name, pr.name, d.place) party, d.kind trip, d.order_id FROM audit a
      LEFT JOIN orders o ON o.id = a.ref_id LEFT JOIN invoices i ON i.id = a.ref_id LEFT JOIN payments p ON p.id = a.ref_id LEFT JOIN products pr ON pr.id = a.ref_id LEFT JOIN deliveries d ON d.id = a.ref_id
      LEFT JOIN customers c ON c.id = coalesce(o.customer_id, i.customer_id, p.customer_id) LEFT JOIN suppliers s ON s.id = coalesce(o.supplier_id, p.supplier_id)
      WHERE a.at >= ? AND a.user_id IS NOT ? AND a.action IN (${marks(NEWS)}) ORDER BY +a.id DESC LIMIT 200`, recent, c.user.id, ...Object.keys(NEWS)),
    steps.length ? all(c.env, `${ORDERS} AND o.status IN (${steps.map(() => '?').join()}) AND NOT (o.status = 'billed' AND EXISTS (SELECT 1 FROM deliveries d WHERE d.order_id = o.id AND d.status IN (${LIVE.map((x) => `'${x}'`).join()}))) ORDER BY coalesce(o.due_date, '9'), o.date LIMIT 60`, ...steps) : [],
    can(c, 'orders.edit') && !office ? all(c.env, `${ORDERS} AND o.created_by = ? AND (o.status IN ('open','checked','billed') OR (o.status = 'delivered' AND o.date >= ?)) ORDER BY o.date DESC, o.number DESC LIMIT 30`, c.user.id, addDays(now, -7)) : null,
    can(c, 'orders.view') ? all(c.env, `SELECT status, count(*) n FROM orders WHERE kind = 'customer' AND status IN ('open','checked','billed') GROUP BY status`) : null,
    sums ? one(c.env, 'SELECT coalesce(sum(CASE WHEN date = ?1 THEN total_cents END),0) today, coalesce(sum(total_cents),0) month, count(CASE WHEN date = ?1 THEN 1 END) n FROM invoices WHERE void = 0 AND date >= ?2 AND date <= ?1', now, month) : undefined,
    sums ? all(c.env, 'SELECT date, sum(total_cents) cents FROM invoices WHERE void = 0 AND date > ? AND date <= ? GROUP BY date', addDays(now, -14), now) : undefined,
    pays ? one(c.env, `SELECT coalesce(sum(CASE WHEN date = ?1 THEN amount_cents END),0) today, coalesce(sum(amount_cents),0) month FROM payments WHERE void = 0 AND direction = 'in' AND method <> 'return' AND coalesce(cheque_status,'') <> 'bounced' AND date >= ?2 AND date <= ?1`, now, month) : undefined,
    pays ? one(c.env, `SELECT count(*) n, coalesce(sum(amount_cents),0) cents FROM payments WHERE void = 0 AND direction = 'in' AND method = 'cheque' AND cheque_status = 'in_hand'`) : undefined,
    money ? sumsNow : null,
  ]);
  const mine = done.filter((x) => x.user_id === c.user.id), sum = (l: any[]) => l.reduce((a, x) => a + x.n, 0);
  const owing = ledgers && ledgers.filter((l) => l.balance > 0).sort((a, b) => b.balance - a.balance);
  const hears = (n: any) => {
    if (n.trip === 'collect') return can(c, 'deliveries.assign');
    if (n.kind === 'supplier') return can(c, 'buying.view');
    if (n.direction === 'out') return can(c, 'suppliers.money');
    return can(c, ...NEWS[n.action][1]);
  };
  const link = (n: any) => (n.trip ? (can(c, 'deliveries.assign') ? `/deliveries/${n.ref_id}` : n.order_id && `/orders/${n.order_id}`) : n.kind ? (n.kind === 'supplier' ? can(c, 'buying.view') && `/buying/${n.ref_id}` : can(c, 'orders.view') && `/orders/${n.ref_id}`) : n.action.includes('bill') ? `/bills/${n.ref_id}` : n.action === 'Counted stock' ? '/stock?p=' + n.ref_id : '/payments') || '/';
  return {
    now: Date.now(), alerts: list, queue, following, orders: counts && Object.fromEntries(counts.map((x) => [x.status, x.n])),
    news: news.filter(hears).slice(0, 12).map((n) => ({ id: n.id, at: n.at, who: n.user_name, did: NEWS[n.action][0], what: [n.number, n.party].filter(Boolean).join(', '), link: link(n) })),
    done: { today: [...new Set(Object.values(WORK))].map((label) => ({ label, n: sum(mine.filter((x) => x.day === now && WORK[x.action] === label)) })).filter((x) => x.n), days: Array.from({ length: 7 }, (_, i) => addDays(now, i - 6)).map((day) => ({ day, n: sum(mine.filter((x) => x.day === day)) })) },
    team: team ? people.map((u) => { const l = done.filter((x) => x.user_id === u.id); return { id: u.id, name: u.name, role: (u.role === 'owner' ? 'owner' : u.job) as Role, today: sum(l.filter((x) => x.day === now)), week: sum(l), last: u.last }; }) : undefined,
    sales, days, got, inHand,
    ...(owing ? { owed: owing.reduce((a, l) => a + l.balance, 0), owingCount: owing.length, top: owing.slice(0, 5).map((l) => ({ id: l.id, balance: l.balance })) } : {}),
  };
}
