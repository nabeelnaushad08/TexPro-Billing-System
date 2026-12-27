import { addDays, formatMoney, niceDate, today } from '../../shared/calc';
import { A, Loading, useLoad, useStore } from '../store';
import { Badge, Icon, Rs } from '../ui';

export function Home() {
  const { boot, can } = useStore(), d = useLoad('dashboard'), now = today();
  const noPrice = !can('products.edit') ? [] : boot.products.filter((p) => p.active && !p.prices.some((x) => x.price !== null));
  return <>
    <div className="head"><h1 className="grow">Today, {niceDate(now)}</h1>{can('orders.edit') && <A to="/orders/new" className="btn main-btn big"><Icon n="plus" />New order</A>}{can('bills.edit') && <A to="/bills/new" className="btn big">New bill</A>}</div>
    <Loading of={d}>{() => {
      const x: any = d.data, days = Array.from({ length: 14 }, (_, i) => addDays(now, i - 13)), val = (k: string) => (x.days ?? []).find((q: any) => q.date === k)?.cents ?? 0, max = Math.max(1, ...days.map(val));
      return <>
        {(x.sales || x.got || x.owed !== undefined) && <div className="figs">
          {x.sales && <A to="/bills"><span>Billed today</span><b>{formatMoney(x.sales.today)}</b><span>{formatMoney(x.sales.month)} this month</span></A>}
          {x.got && <A to="/payments"><span>Received today</span><b>{formatMoney(x.got.today)}</b><span>{formatMoney(x.got.month)} this month</span></A>}
          {x.owed !== undefined && <A to="/customers"><span>Customers owe you</span><b>{formatMoney(x.owed)}</b><span>{x.owingCount} {x.owingCount === 1 ? 'customer' : 'customers'}</span></A>}
          {x.inHand && <A to="/cheques"><span>Cheques in hand</span><b>{formatMoney(x.inHand.cents)}</b><span>{x.inHand.n} {x.inHand.n === 1 ? 'cheque' : 'cheques'}</span></A>}
        </div>}
        <div className="two">
          <section className="panel flush"><h2>To do</h2>
            {x.alerts.length ? x.alerts.map((a: any, i: number) => <A key={i} to={a.link} className="alert"><div><b>{a.text}</b><br /><span className="muted small">{a.detail}</span></div>{a.amount !== undefined && <span className="strong"><Rs v={a.amount} /></span>}<Badge c={a.level === 'now' ? 'red' : 'amber'}>{a.level === 'now' ? 'Today' : 'Soon'}</Badge></A>) : <p className="empty muted">Nothing is waiting. You are up to date.</p>}
          </section>
          <div>
            {x.orders && <section className="panel"><h2>Orders waiting</h2><div className="stack">
              {([['open', 'To check'], ['checked', 'To bill'], ['billed', 'To deliver']] as const).map(([k, l]) => <A key={k} to={'/orders?show=' + k} className="row"><span style={{ flex: 1 }}>{l}</span><b>{x.orders[k] ?? 0}</b></A>)}
            </div></section>}
            {x.top?.length > 0 && <section className="panel"><h2>Who owes the most</h2><div className="stack">{x.top.map((t: any) => <A key={t.id} to={'/customers/' + t.id} className="row"><span style={{ flex: 1 }}>{boot.customers.find((c) => c.id === t.id)?.name}</span><b>{formatMoney(t.balance)}</b></A>)}</div></section>}
          </div>
        </div>
        {x.days?.length > 0 && <section className="panel"><h2>Billed in the last 14 days</h2><div className="days">{days.map((k) => <div key={k} title={`${niceDate(k)}: Rs ${formatMoney(val(k))}`}><i style={{ height: Math.round((val(k) / max) * 90) }} /><small>{k.slice(8)}</small></div>)}</div></section>}
        {noPrice.length > 0 && <p className="note">No standard prices yet for {noPrice.map((p) => p.name).join(', ')}. <A to="/products">Add prices</A>, or type them while billing and choose to keep them.</p>}
      </>;
    }}</Loading>
  </>;
}
