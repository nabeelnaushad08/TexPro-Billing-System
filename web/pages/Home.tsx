import { type ReactNode, useEffect, useState } from 'react';
import { type Perm, type Role, roleTitle } from '../../shared/access';
import { addDays, daysBetween, formatMoney, niceDate, today } from '../../shared/calc';
import type { Alert } from '../../shared/types';
import { quoteOf } from '../quotes';
import { A, Loading, useLoad, useStore } from '../store';
import { Badge, Icon, OrderBadge, Rs } from '../ui';
import { MyDeliveries } from './Deliveries';
import { MyLabeling } from './Labeling';

interface Order { id: string; number: string; date: string; due_date: string | null; status: string; name: string }
interface Dash {
  now: number; alerts: Alert[]; queue: Order[]; following: Order[] | null; orders: Record<string, number> | null;
  news: { id: number; at: string; who: string; did: string; what: string; link: string }[]; done: { today: { label: string; n: number }[]; days: { day: string; n: number }[] };
  team?: { id: string; name: string; role: Role; today: number; week: number; last: string | null }[];
  sales?: { today: number; month: number }; days?: { date: string; cents: number }[]; got?: { today: number; month: number }; inHand?: { n: number; cents: number }; owed?: number; owingCount?: number; top?: { id: string; balance: number }[];
}
const ZONE = { timeZone: 'Asia/Colombo' } as const;
const ago = (at: string, now: number) => { const m = Math.max(0, Math.round((now - Date.parse(at)) / 60e3)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 24 * 60 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`; };
const wait = (o: Order, now: string) => { if (!o.due_date) { const n = daysBetween(o.date, now); return n < 1 ? 'Came today' : `Waiting ${n} ${n === 1 ? 'day' : 'days'}`; } const n = daysBetween(now, o.due_date); return n < 0 ? 'Late' : n === 0 ? 'Needed today' : n === 1 ? 'Needed tomorrow' : `Needed by ${niceDate(o.due_date)}`; };
const NEXT: Record<string, string> = { open: 'Check items', checked: 'Make the bill', billed: 'Deliver' };

/** Sri Lanka time from the server's clock, so a phone or computer with a wrong clock still shows the right time. */
function Clock({ skew }: { skew: number }) {
  const [t, set] = useState(() => new Date(Date.now() + skew));
  useEffect(() => { const f = () => set(new Date(Date.now() + skew)); f(); const h = setInterval(f, 1000); return () => clearInterval(h); }, [skew]);
  return <div className="clock"><time dateTime={t.toISOString()}>{t.toLocaleTimeString('en-GB', { ...ZONE, hour: 'numeric', minute: '2-digit', hour12: true })}<small>{t.toLocaleTimeString('en-GB', { ...ZONE, second: '2-digit' }).padStart(2, '0')}</small></time>
    <span>{t.toLocaleDateString('en-GB', { ...ZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span></div>;
}
function Ring({ done, left }: { done: number; left: number }) {
  const all = done + left, part = all ? done / all : 0, r = 42, len = 2 * Math.PI * r;
  return <div className="ring" role="img" aria-label={`${done} done today, ${left} urgent left`}><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r={r} className="track" />{part > 0 && <circle cx="50" cy="50" r={r} className="fill" strokeDasharray={`${part * len} ${len}`} transform="rotate(-90 50 50)" />}</svg>
    <div><b>{done}</b><span>done today</span></div></div>;
}
function Hero({ d }: { d?: Dash }) {
  const { boot } = useStore(), u = boot.user, [skew, setSkew] = useState(0);
  useEffect(() => { if (d) setSkew(d.now - Date.now()); }, [d]);
  const hour = Number(new Date(Date.now() + skew).toLocaleString('en-GB', { ...ZONE, hour: '2-digit', hour12: false })), hi = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const urgent = d?.alerts.filter((a) => a.level === 'now').length ?? 0, done = d?.done.today.reduce((a, x) => a + x.n, 0) ?? 0;
  const word = !d ? '' : urgent ? `${urgent} ${urgent === 1 ? 'job needs' : 'jobs need'} you now. Start with the top one.` : done ? 'Nothing urgent is left. Great work today.' : 'Nothing urgent is waiting. A good time to get ahead.';
  return <section className={'hero ' + u.role}><div className="hi"><span className="tag">{roleTitle(u.role)}</span><h1>{hi}, {u.name.split(' ')[0]}</h1><p>{word}</p><blockquote>{quoteOf()}</blockquote></div>
    <Clock skew={skew} />{d && <Ring done={done} left={urgent} />}</section>;
}

const Task = ({ to, title, detail, right, red }: { to: string; title: string; detail: string; right: ReactNode; red?: boolean }) => <A to={to} className={'alert' + (red ? ' red' : '')}><div><b>{title}</b><br /><span className="muted small">{detail}</span></div>{right}</A>;

function News({ d }: { d: Dash }) {
  const { boot } = useStore(), key = 'news-seen-' + boot.user.id, [seen] = useState(() => Number(localStorage.getItem(key) ?? 0)), fresh = d.news.filter((n) => n.id > seen).length;
  useEffect(() => { if (d.news[0]) localStorage.setItem(key, String(d.news[0].id)); }, [d.news[0]?.id]);
  return <section className="panel flush news"><h2><Icon n="bell" />Notifications{fresh > 0 && <Badge c="blue">{fresh} new</Badge>}</h2>
    {d.news.length ? <div className="list">{d.news.map((n) => <A key={n.id} to={n.link} className={n.id > seen ? 'new' : ''}><b>{n.who}</b> {n.did}{n.what && <>: {n.what}</>}<br /><span className="muted small">{ago(n.at, d.now)}</span></A>)}</div> : <p className="empty muted small">No news from the others in the last few days.</p>}</section>;
}
function Bars({ rows, label }: { rows: { key: string; v: number; tip: string }[]; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.v));
  return <div className="days" role="img" aria-label={`${label}. ${rows.map((r) => r.tip).join('. ')}`}>{rows.map((r, i) => <div key={r.key} data-tip={r.tip} className={i === rows.length - 1 ? 'last' : ''}><i style={{ height: r.v ? Math.max(4, Math.round((r.v / max) * 84)) : 0 }} /><small>{r.key}</small></div>)}</div>;
}
function MyWork({ d }: { d: Dash }) {
  const week = d.done.days.reduce((a, x) => a + x.n, 0);
  return <section className="panel"><h2>Your work this week</h2>{week ? <><Bars label="Jobs finished each day" rows={d.done.days.map((x) => ({ key: new Date(x.day).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }), v: x.n, tip: `${niceDate(x.day)}: ${x.n} ${x.n === 1 ? 'job' : 'jobs'}` }))} />
    <p style={{ marginTop: 12 }}><b>{week}</b> {week === 1 ? 'job' : 'jobs'} finished in 7 days.</p>{d.done.today.length > 0 && <div className="row small" style={{ marginTop: 8 }}>{d.done.today.map((x) => <Badge key={x.label} c="green">{x.label} today: {x.n}</Badge>)}</div>}</> : <p className="muted">Finish your first job and your week starts to show here.</p>}</section>;
}
/** Big buttons for what each person does most. */
const QUICK: [string, string, string, Perm][] = [['/orders/new', 'New order', 'plus', 'orders.edit'], ['/bills/new', 'New bill', 'bills', 'bills.edit'], ['/orders?show=open', 'Check items', 'orders', 'orders.check'], ['/payments', 'Payments', 'pay', 'payments.edit'], ['/cheques', 'Cheques', 'cheque', 'payments.view'], ['/stock', 'Stock', 'stock', 'stock.view'], ['/customers', 'Customers', 'people', 'customers.view'], ['/reports', 'Reports', 'report', 'reports.view']];

export function Home() {
  const { boot, can } = useStore(), l = useLoad<Dash>('dashboard'), now = today(), role = boot.user.role, office = role === 'owner' || role === 'manager';
  useEffect(() => { const h = setInterval(() => { if (!document.hidden) l.reload(); }, 60e3), f = () => { if (!document.hidden) l.reload(); }; document.addEventListener('visibilitychange', f); return () => { clearInterval(h); document.removeEventListener('visibilitychange', f); }; }, [l.reload]);
  const noPrice = !can('products.edit') ? [] : boot.products.filter((p) => p.active && !p.prices.some((x) => x.price !== null));
  return <><Hero d={l.data} />
    <div className="quick">{QUICK.filter(([, , , p]) => can(p)).slice(0, office ? 4 : 5).map(([to, t, i]) => <A key={to} to={to}><Icon n={i} />{t}</A>)}</div>
    <Loading of={l}>{() => {
      const d = l.data!, list = d.alerts.filter((a) => !a.user), urgent = list.filter((a) => a.level === 'now'), soon = list.filter((a) => a.level === 'soon'), shown = new Set(d.alerts.map((a) => a.link)), queue = d.queue.filter((o) => !shown.has('/orders/' + o.id));
      const days = Array.from({ length: 14 }, (_, i) => addDays(now, i - 13)), val = (k: string) => d.days?.find((x) => x.date === k)?.cents ?? 0, left = (a: Alert) => a.amount !== undefined && <span className="strong"><Rs v={a.amount} /></span>;
      return <>
        {urgent.length > 0 && <section className="panel flush urgent"><h2><Icon n="alarm" />Do these now<span className="count">{urgent.length}</span></h2><div className="tasks">{urgent.map((a, i) => <Task key={i} red to={a.link} title={a.text} detail={a.detail} right={left(a)} />)}</div></section>}
        {(d.sales || d.got || d.owed !== undefined) && <div className="figs">
          {d.sales && <A to="/bills"><span>Billed today</span><b>{formatMoney(d.sales.today)}</b><span>{formatMoney(d.sales.month)} this month</span></A>}
          {d.got && <A to="/payments"><span>Received today</span><b>{formatMoney(d.got.today)}</b><span>{formatMoney(d.got.month)} this month</span></A>}
          {d.owed !== undefined && <A to="/customers"><span>Customers owe us</span><b>{formatMoney(d.owed)}</b><span>{d.owingCount} {d.owingCount === 1 ? 'customer' : 'customers'}</span></A>}
          {d.inHand && <A to="/cheques"><span>Cheques in hand</span><b>{formatMoney(d.inHand.cents)}</b><span>{d.inHand.n} {d.inHand.n === 1 ? 'cheque' : 'cheques'}</span></A>}
        </div>}
        <div className="two"><div>
          {can('deliveries.do') && <MyDeliveries quiet={role !== 'delivery'} changed={l.reload} />}
          {role !== 'owner' && can('labeling.do') && <MyLabeling changed={l.reload} />}
          {role !== 'delivery' && role !== 'labeling' && <section className="panel flush"><h2>{office ? 'Coming up' : 'Waiting for you'}</h2><div className="tasks">
              {soon.map((a, i) => <Task key={'s' + i} to={a.link} title={a.text} detail={a.detail} right={<>{left(a)}<Badge c="amber">Soon</Badge></>} />)}
              {queue.map((o) => <Task key={o.id} to={'/orders/' + o.id} title={`${NEXT[o.status]} for ${o.name}, ${o.number}`} detail={wait(o, now)} right={<Badge>Pending</Badge>} />)}
              {!soon.length && !queue.length && <p className="empty muted">{urgent.length ? 'Nothing else is waiting.' : 'Nothing is waiting. You are up to date.'}</p>}</div></section>}
          {d.following && <section className="panel flush"><h2>Orders you took</h2><div className="tasks">{d.following.length ? d.following.map((o) => <Task key={o.id} to={'/orders/' + o.id} title={`${o.name}, ${o.number}`} detail={`Taken ${niceDate(o.date)}${o.due_date ? `, needed by ${niceDate(o.due_date)}` : ''}`} right={<OrderBadge s={o.status} />} />) : <p className="empty muted">Orders you take show here, with how far each one has come.</p>}</div></section>}
          {d.team && d.team.length > 1 && <section className="panel flush scroll"><h2>Your team</h2><table className="table"><thead><tr><th>Name</th><th className="num">Today</th><th className="num">7 days</th><th>Last active</th></tr></thead><tbody>{d.team.map((t) => <tr key={t.id}><td><b>{t.name}</b><br /><span className="muted small">{roleTitle(t.role)}</span></td><td className="num strong">{t.today}</td><td className="num">{t.week}</td><td className="muted small nowrap">{t.last ? ago(t.last, d.now) : 'Not yet'}</td></tr>)}</tbody></table></section>}
          {!!d.days?.length && <section className="panel"><h2>Billed in the last 14 days</h2><Bars label="Rupees billed each day" rows={days.map((k) => ({ key: k.slice(8), v: val(k), tip: `${niceDate(k)}: Rs ${formatMoney(val(k))}` }))} /></section>}
        </div><div>
          <News d={d} /><MyWork d={d} />
          {office && d.orders && <section className="panel"><h2>Orders waiting</h2><div className="stack">{([['open', 'To check'], ['checked', 'To bill'], ['billed', 'To deliver']] as const).map(([k, t]) => <A key={k} to={'/orders?show=' + k} className="row"><span style={{ flex: 1 }}>{t}</span><b>{d.orders![k] ?? 0}</b></A>)}</div></section>}
          {!!d.top?.length && <section className="panel"><h2>Who owes the most</h2><div className="stack">{d.top.map((t) => <A key={t.id} to={'/customers/' + t.id} className="row"><span style={{ flex: 1 }}>{boot.customers.find((c) => c.id === t.id)?.name}</span><b>{formatMoney(t.balance)}</b></A>)}</div></section>}
        </div></div>
        {noPrice.length > 0 && <p className="note">No standard prices yet for {noPrice.map((p) => p.name).join(', ')}. <A to="/products">Add prices</A>, or type them while billing and choose to keep them.</p>}
      </>;
    }}</Loading>
  </>;
}
