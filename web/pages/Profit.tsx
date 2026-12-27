import { useState } from 'react';
import { formatMoney, formatPercent, formatQty, netCost } from '../../shared/calc';
import type { Layout, PriceRow } from '../../shared/types';
import { post } from '../api';
import { A, Loading, useLoad, useStore } from '../store';
import { Badge, csv, Do, isBad, Modal, MoneyIn } from '../ui';

export function Table({ title, name, head, rows, money, hint }: { title: string; name: string; head: string[]; rows: (string | number)[][]; money: number[]; hint?: string }) {
  if (!rows.length) return null;
  return <section className="panel flush"><h2 className="row"><span style={{ flex: 1 }}>{title}</span><button className="btn sm" onClick={() => csv(name, [head, ...rows.map((r) => r.map((v, i) => (money.includes(i) && typeof v === 'number' ? v / 100 : v)))])}>Save for Excel</button></h2>{hint && <p className="muted small" style={{ padding: '10px 18px 0' }}>{hint}</p>}<div className="scroll"><table className="table"><thead><tr>{head.map((h, i) => <th key={h} className={i ? 'num' : ''}>{h}</th>)}</tr></thead><tbody>{rows.map((r, k) => <tr key={k}>{r.map((v, i) => <td key={i} className={i ? 'num' + (typeof v === 'number' && v < 0 ? ' bad' : '') : ''}>{typeof v === 'number' ? formatMoney(v) : v}</td>)}</tr>)}</tbody></table></div></section>;
}

/** Profit as a share of the sales it came from. */
const share = (profit: number, sales: number) => (sales > 0 ? `${Math.round((profit / sales) * 1000) / 10}%` : '');
const monthName = (m: string) => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
interface Sums { sales: number; unknown: number; cost: number }
interface Missing { product_id: string | null; row_group: string | null; col_group: string | null; description: string; pcs: number; sales: number; bills: number; now_cost: number | null; back?: boolean }
interface Back { returned: number; back: number; out: number }
interface Report extends Sums, Back {
  bills: number; gross: number; discount: number; damaged: number; unsaid: number; returnBills: { id: string; number: string }[]; missingBack: Missing[]; goods: number; spent: number; profit: number; bought: number;
  expenses: { category: string; cents: number }[]; byProduct: (Sums & Back & { description: string; pcs: number; vs_standard: number | null })[]; byCustomer: (Sums & Back & { id: string; name: string; town: string })[];
  missing: Missing[]; months: (Sums & Back & { month: string; spent: number; profit: number })[];
}
/** Sales, cost, profit and margin, with "no cost yet" in place of a figure that is not known. */
const cells = (x: Sums & Back): (string | number)[] => {
  const kept = x.sales - x.unknown - x.returned, profit = kept - x.cost + x.back;
  return x.sales > 0 && x.unknown === x.sales && !x.returned ? [x.sales, x.out || '', 'No cost yet', '', '', ''] : [x.sales, x.returned + x.out || '', x.cost - x.back, profit, share(profit, kept), x.unknown || ''];
};
const HEAD = ['Sales', 'Returned', 'Real cost', 'Profit', 'Margin', 'Sales with no cost'];

export function ProfitReport({ from, to }: { from: string; to: string }) {
  const l = useLoad<Report>(from && to ? `reports/profit?from=${from}&to=${to}` : null), name = `${from} to ${to}`;
  return <Loading of={l}>{() => {
    const d = l.data!, counted = d.sales - d.unknown, noCost = d.sales > 0 && counted === 0;
    const row = (label: string, v: number, minus = false, c = '') => <tr className={c}><td>{label}</td><td className="num">{minus && v ? '- ' : ''}{formatMoney(v)}</td></tr>;
    return <>
      {d.missing.length + d.missingBack.length > 0 && <MissingCosts key={`${name} ${d.missing.length} ${d.missingBack.length}`} rows={[...d.missing, ...d.missingBack.map((x) => ({ ...x, back: true }))]} from={from} to={to} total={d.unknown} done={l.reload} />}
      <div className="figs"><div><span>Sales</span><b>{formatMoney(d.sales)}</b><span>{d.bills} {d.bills === 1 ? 'bill' : 'bills'}</span></div><div><span>Real cost of those goods</span><b>{noCost ? 'Not known' : formatMoney(d.cost - d.back)}</b>{d.back > 0 && <span>After Rs {formatMoney(d.back)} of returned goods</span>}</div><div><span>Expenses</span><b>{formatMoney(d.spent)}</b></div>
        <div><span>Real profit</span><b className={noCost ? '' : d.profit < 0 ? 'bad' : 'good'}>{noCost ? 'Not known' : formatMoney(d.profit)}</b><span>{noCost ? 'Costs are missing' : d.unknown > 0 ? `Leaves out Rs ${formatMoney(d.unknown)} of sales with no cost` : share(d.profit, d.sales) && `${share(d.profit, d.sales)} of sales`}</span></div></div>
      <section className="panel flush"><h2>How the profit is worked out</h2><div className="scroll"><table className="table"><tbody>
        {row('Goods billed, before discounts', d.gross)}{row('Discounts given to customers', d.discount, true)}{row('Sales', d.sales, false, 'strong')}
        {d.unknown > 0 && row('Sales left out because the cost is missing', d.unknown, true)}{d.returned > 0 && row('Goods returned by customers', d.returned, true)}{row('Real cost of the goods sold', d.cost, true)}{d.back > 0 && row('Real cost of returned goods you can sell again', d.back)}
        {row('Profit on goods', d.goods, false, 'strong')}{d.expenses.map((e) => <tr key={e.category}><td>{e.category}</td><td className="num">- {formatMoney(e.cents)}</td></tr>)}
      </tbody><tfoot><tr><td>{d.profit < 0 ? 'Real loss' : 'Real profit'}{d.unknown > 0 && ' so far'}</td><td className={'num ' + (d.profit < 0 ? 'bad' : 'good')}>{formatMoney(Math.abs(d.profit))}</td></tr></tfoot></table></div>
        <div className="small muted stack" style={{ padding: '12px 18px', gap: 6 }}>
          <p>Supplier bills in these dates came to Rs {formatMoney(d.bought)}. Goods you bought and have not sold yet are stock, so they are not taken off the profit until they are sold.</p>
          <p>Put goods you buy under <A to="/suppliers">Suppliers</A>, not under Expenses, or they are counted twice.</p>
          {d.damaged > 0 && <p>Damaged goods that came back had cost you Rs {formatMoney(d.damaged)}. You cannot sell them again, so that cost stays a loss.</p>}
          {d.unsaid > 0 && <p>Rs {formatMoney(d.unsaid)} of the returns do not say which goods came back, so they are taken off at their full value.</p>}
          {d.out > 0 && <p>Rs {formatMoney(d.out)} of returned goods is left out, because the bill they were sold on has no cost for them and that sale is left out too. Fill in the cost on {d.returnBills.map((b, i) => <span key={b.id}>{i > 0 && ', '}<A to={'/bills/' + b.id}>{b.number}</A></span>)}.</p>}</div></section>
      {d.months.length > 1 && <Table title="By month" name={`Profit by month ${name}`} head={['Month', 'Sales', 'Real cost', 'Returned', 'Expenses', 'Real profit', 'Sales with no cost']} rows={d.months.map((m) => [monthName(m.month), m.sales, m.cost - m.back, m.returned, m.spent, m.profit, m.unknown || ''])} money={[1, 2, 3, 4, 5, 6]} />}
      <Table title="Profit by product" name={`Profit by product ${name}`} hint="Against standard is how much more or less you billed than your standard prices, after discounts, before returned goods." head={['Item', 'Dozens', ...HEAD, 'Against standard']} rows={d.byProduct.map((p) => [p.description, formatQty(p.pcs, 12), ...cells(p), p.vs_standard ?? ''])} money={[2, 3, 4, 5, 7, 8]} />
      <Table title="Profit by customer" name={`Profit by customer ${name}`} hint="Before expenses." head={['Customer', ...HEAD]} rows={d.byCustomer.map((c) => [`${c.name}${c.town ? ', ' + c.town : ''}`, ...cells(c)])} money={[1, 2, 3, 4, 6]} />
    </>;
  }}</Loading>;
}

const id = (m: Missing) => (m.back ? 'back|' : '') + (m.product_id ? `${m.product_id}|${m.row_group}|${m.col_group}` : `typed|${m.description}`);
function MissingCosts({ rows, from, to, total, done }: { rows: Missing[]; from: string; to: string; total: number; done: () => Promise<void> }) {
  const [open, setOpen] = useState(false), [v, set] = useState<Record<string, number | null>>(() => Object.fromEntries(rows.map((m) => [id(m), m.now_cost]))), typed = rows.filter((m) => v[id(m)] !== null);
  return <section className="panel stack" style={{ borderColor: 'var(--amber)' }}>
    <div className="row"><div style={{ flex: 1, minWidth: 220 }}><h2>Costs are missing for {rows.length} {rows.length === 1 ? 'item' : 'items'}</h2>{total > 0 && <p>Rs {formatMoney(total)} of sales is left out of the profit, because the system does not know what those goods cost you.</p>}{rows.some((m) => m.back) && <p>Some goods that came back have no cost either. Until you give it, the profit shows less than you really made.</p>}</div>{!open && <button className="btn main-btn" onClick={() => setOpen(true)}>Fill in the costs</button>}</div>
    {open && <><p className="muted">Type what one piece really cost you, after the supplier's discount. This fills in only the bills and returns of these dates that have no cost. Where a product already has a cost it is filled in here for you to check.</p>
      <div className="scroll"><table className="table lines"><thead><tr><th>Item</th><th className="num">Dozens</th><th className="num">Sales</th><th className="num" style={{ width: 150 }}>Cost of one piece</th></tr></thead><tbody>{rows.map((m) => <tr key={id(m)}><td>{m.product_id ? <A to={'/products/' + m.product_id}>{m.description}</A> : m.description} <span className="muted small">{m.back ? 'came back' : `${m.bills} ${m.bills === 1 ? 'bill' : 'bills'}`}</span></td><td className="num">{formatQty(m.pcs, 12)}</td><td className="num">{formatMoney(m.sales)}</td><td><MoneyIn v={v[id(m)]} set={(x) => set({ ...v, [id(m)]: x })} aria-label={(m.back ? 'Cost of returned ' : 'Cost of ') + m.description} placeholder="Cost of one" /></td></tr>)}</tbody></table></div>
      <div className="row"><Do className="btn main-btn" disabled={!typed.length} done="Costs saved" act={async () => { if (isBad(...typed.map((m) => v[id(m)]))) throw new Error('Correct the box marked red'); await post('reports/costs', { from, to, items: typed.map((m) => ({ product_id: m.product_id, row_group: m.row_group, col_group: m.col_group, description: m.description, cost: v[id(m)], back: m.back })) }); await done(); }}>Save costs</Do><button className="btn" onClick={() => setOpen(false)}>Not now</button><span className="muted small">For new bills, set the cost on the product.</span></div></>}
  </section>;
}

interface CostLine { id: string; description: string; unit_label: string; unit_pcs: number; pcs: number; net_cents: number; cost_cents: number | null; std_cents: number | null }
/** What one bill earned. Only people allowed to see costs see it, and it is never printed. */
export function BillProfit({ id: iid }: { id: string }) {
  const { can } = useStore(), owner = can('costs.view'), l = useLoad<CostLine[]>(owner ? `invoices/${iid}/costs` : null), [edit, setEdit] = useState<CostLine[] | null>(null);
  if (!owner || !l.data) return null;
  const known = l.data.filter((x) => x.cost_cents !== null), none = l.data.length - known.length, sales = known.reduce((a, x) => a + x.net_cents, 0), cost = known.reduce((a, x) => a + x.pcs * x.cost_cents!, 0), line = (t: string, v: string, c = '') => <div className="row"><span style={{ flex: 1 }}>{t}</span><b className={c}>{v}</b></div>;
  return <section className="panel"><h2>Profit on this bill</h2><div className="stack">
    {known.length > 0 && <>{line(none ? 'Sales with a known cost' : 'Sales', formatMoney(sales))}{line('Real cost', formatMoney(cost))}{line('Profit', `${formatMoney(sales - cost)}${share(sales - cost, sales) && `  (${share(sales - cost, sales)})`}`, sales < cost ? 'bad' : 'good')}</>}
    {none > 0 && <p><Badge c="amber">{none} {none === 1 ? 'line has' : 'lines have'} no cost</Badge></p>}
    <button className="btn" onClick={() => setEdit(l.data!)}>{none ? 'Fill in the costs' : 'See or correct the costs'}</button><p className="small muted">Before expenses and returned goods. Only you see this. It is not printed.</p></div>
    {edit && <Modal title="Costs on this bill" close={() => setEdit(null)} wide><div className="stack"><p className="muted">The cost of one piece when this bill was made. Changing a product's cost later does not change it.</p>
      <div className="scroll"><table className="table lines"><thead><tr><th>Item</th><th className="num">Quantity</th><th className="num">Standard price</th><th className="num">Sold for</th><th className="num" style={{ width: 140 }}>Cost of one</th><th className="num">Profit</th></tr></thead><tbody>{edit.map((x) => <tr key={x.id}><td>{x.description}</td><td className="num">{formatQty(x.pcs, x.unit_pcs)} {x.unit_label}</td><td className="num">{x.std_cents === null ? '' : formatMoney(x.std_cents)}</td><td className="num">{formatMoney(Math.round(x.net_cents / x.pcs))}</td><td><MoneyIn v={x.cost_cents} set={(cost_cents) => setEdit(edit.map((y) => (y === x ? { ...y, cost_cents } : y)))} aria-label={'Cost of ' + x.description} placeholder="Cost of one" /></td><td className="num strong">{x.cost_cents === null || isBad(x.cost_cents) ? '' : formatMoney(x.net_cents - x.pcs * x.cost_cents)}</td></tr>)}</tbody></table></div>
      <div className="row end"><Do className="btn main-btn" done="Costs saved" act={async () => { if (isBad(...edit.map((x) => x.cost_cents))) throw new Error('Correct the box marked red'); await post(`invoices/${iid}/costs`, { lines: edit.map((x) => ({ id: x.id, cost: x.cost_cents })) }); setEdit(null); await l.reload(); }}>Save costs</Do></div></div></Modal>}
  </section>;
}

/** Buying price, real cost, standard price and what is left, for each price of a product. */
export function Margins({ layout: l, prices, discount }: { layout: Layout; prices: PriceRow[]; discount: number }) {
  const rows = l.rowGroups.flatMap((r) => l.colGroups.map((c) => { const p = prices.find((x) => x.rg === r.id && x.cg === c.id); return { k: r.id + '|' + c.id, name: [r.label, c.label].filter(Boolean).join(' ') || 'Price', list: p?.list ?? null, price: p?.price ?? null }; })).filter((x) => x.list !== null || x.price !== null);
  if (!rows.length || isBad(discount, ...rows.flatMap((x) => [x.list, x.price]))) return null;
  return <div><h2 style={{ marginBottom: 8 }}>What you make on one piece</h2><div className="scroll"><table className="table"><thead><tr><th>Price group</th><th className="num">Supplier's price</th><th className="num">Real cost</th><th className="num">Standard price</th><th className="num">Profit</th><th className="num">Margin</th></tr></thead><tbody>{rows.map((x) => { const cost = netCost(x.list, discount), left = cost === null || x.price === null ? null : x.price - cost; return <tr key={x.k}><td>{x.name}</td><td className="num">{x.list === null ? '' : formatMoney(x.list)}</td><td className="num strong">{cost === null ? <Badge c="amber">No cost yet</Badge> : formatMoney(cost)}</td><td className="num">{x.price === null ? <Badge c="amber">No price yet</Badge> : formatMoney(x.price)}</td><td className={'num strong' + (left !== null && left < 0 ? ' bad' : '')}>{left === null ? '' : formatMoney(left)}</td><td className="num">{left === null ? '' : share(left, x.price!)}</td></tr>; })}</tbody></table></div>{discount > 0 && <p className="small muted">Real cost is the supplier's price less {formatPercent(discount)}%.</p>}</div>;
}
