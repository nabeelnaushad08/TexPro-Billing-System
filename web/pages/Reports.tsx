import { useState } from 'react';
import { addDays, formatMoney, formatQty, niceDate, today } from '../../shared/calc';
import type { Payment } from '../../shared/types';
import { methodName } from '../docs';
import { A, Loading, useLoad, useStore } from '../store';
import { F, Tabs, Text } from '../ui';
import { ProfitReport, Table } from './Profit';

export function Reports() {
  const now = today(), first = now.slice(0, 8) + '01', lastEnd = addDays(first, -1), [r, setR] = useState([first, now]), { can } = useStore(), owner = can('costs.view'), [tab, setTab] = useState<'profit' | 'sales'>(owner ? 'profit' : 'sales'), l = useLoad<any>(tab === 'sales' && r[0] && r[1] ? `reports?from=${r[0]}&to=${r[1]}` : null);
  const pre: [string, string, string][] = [['Today', now, now], ['Last 7 days', addDays(now, -6), now], ['This month', first, now], ['Last month', lastEnd.slice(0, 8) + '01', lastEnd], ['This year', now.slice(0, 4) + '-01-01', now]];
  return <><div className="head"><h1 className="grow">Reports</h1></div>
    <div className="panel row" style={{ alignItems: 'end' }}><F label="From"><Text type="date" v={r[0]} set={(v) => setR([v, r[1]])} /></F><F label="To"><Text type="date" v={r[1]} set={(v) => setR([r[0], v])} /></F><div className="chips">{pre.map(([t, a, b]) => <button key={t} className={'chip' + (r[0] === a && r[1] === b ? ' on' : '')} onClick={() => setR([a, b])}>{t}</button>)}</div></div>
    {owner && <Tabs v={tab} set={setTab} opts={[['profit', 'Cost and profit'], ['sales', 'Sales and payments']]} />}
    {tab === 'profit' ? <ProfitReport from={r[0]} to={r[1]} /> : <Loading of={l}>{() => {
      const d = l.data, got = d.pays.filter((p: any) => p.method !== 'return').reduce((a: number, p: any) => a + p.cents, 0), spent = d.expenses.reduce((a: number, p: any) => a + p.cents, 0), name = `${r[0]} to ${r[1]}`;
      return <>
        <div className="figs"><div><span>Billed</span><b>{formatMoney(d.totals.total)}</b><span>{d.totals.n} {d.totals.n === 1 ? 'bill' : 'bills'}</span></div><div><span>Discounts given</span><b>{formatMoney(d.totals.discount)}</b></div><div><span>Received</span><b>{formatMoney(got)}</b><span>{d.pays.map((p: any) => `${methodName(p.method as Payment['method'])} ${formatMoney(p.cents)}`).join(', ')}</span></div><div><span>Supplier bills</span><b>{formatMoney(d.purchases)}</b><span>You owe {formatMoney(d.weOwe)} now</span></div><div><span>Expenses</span><b>{formatMoney(spent)}</b></div></div>
        <Table title="By product" name={`Products ${name}`} head={['Item', 'Dozens', 'Rs.']} rows={d.byProduct.map((p: any) => [p.description, formatQty(p.pcs, 12), p.cents])} money={[2]} />
        <Table title="By customer" name={`Customers ${name}`} head={['Customer', 'Bills', 'Rs.']} rows={d.byCustomer.map((c: any) => [`${c.name}${c.town ? ', ' + c.town : ''}`, String(c.n), c.cents])} money={[2]} />
        <Table title="By day" name={`Days ${name}`} head={['Date', 'Bills', 'Rs.']} rows={d.days.map((x: any) => [niceDate(x.date), String(x.n), x.cents])} money={[2]} />
        <Table title="Asked for but not available" name={`Short ${name}`} head={['Item', 'Dozens short']} rows={d.shortages.map((s: any) => [`${s.title} ${s.row} ${s.col}`, formatQty(s.pcs, 12)])} money={[]} />
        <Table title="Expenses" name={`Expenses ${name}`} head={['For', 'Rs.']} rows={d.expenses.map((e: any) => [e.category, e.cents])} money={[1]} />
        <p className="muted">For who owes what, see <A to="/customers">Customers</A>. For cheques, see <A to="/cheques">Cheques</A>.</p>
      </>;
    }}</Loading>}</>;
}
