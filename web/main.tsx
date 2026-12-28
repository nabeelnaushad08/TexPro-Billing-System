import { Fragment, Suspense, lazy, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import type { Alert } from '../shared/types';
import { formatMoney } from '../shared/calc';
import { type Perm, roleTitle } from '../shared/access';
import { ApiError, get, passwordKey, post, prime, saved } from './api';
import { A, StoreContext, nav, useRoute, type Boot } from './store';
import { PrintJob, Station } from './Printer';
import { F, Icon, Text } from './ui';
import { Home } from './pages/Home';
import { OrderList, OrderPage } from './pages/Orders';
import { BillEdit, BillList, BillPage } from './pages/Bills';
import { CustomerList, CustomerPage, SupplierList, SupplierPage } from './pages/Parties';
import { Cheques, Expenses, Payments } from './pages/Money';
import { ProductList, ProductPage } from './pages/Products';
import { Stock } from './pages/Stock';
import { Reports } from './pages/Reports';
import { Settings } from './pages/Settings';
import { CampaignEdit, CampaignPage, Campaigns } from './pages/Campaigns';
import { GiveOut, Labeling, LabelingPerson } from './pages/Labeling';
import { Collected, DeliveryList, DeliveryPage, NewDelivery } from './pages/Deliveries';

// A page left open while an update went live asks for a file that is gone. It must stay usable, so that nothing being typed is lost.
const Assistant = lazy(() => import('./Assistant').catch((e) => ({ default: ({ close }: { close: () => void; refresh: () => void }) => <section className="assistant" role="dialog" aria-label="Assistant">
  <div className="ah"><b className="grow">Assistant</b><button className="x" onClick={close} aria-label="Close">×</button></div>
  <div className="ab"><p className="say">{navigator.onLine ? 'TexPro was updated. Save what you are doing, then open the page again.' : 'The assistant needs the internet. Check the connection, then open the page again.'}</p>
    <div className="row"><button className="btn main-btn" onClick={async () => { const u = /https?:\S+\.js/.exec(String(e))?.[0]; if (u) await fetch(u, { cache: 'reload' }).catch(() => {}); location.reload(); }}>Open the page again</button></div></div>
</section> })));

/** Address, name, picture, and who sees it: people with one of these permissions. The first four a person may see are also the phone's bottom bar. */
const MENU: [string, string, string, Perm[]][] = [
  ['/', 'Home', 'home', []], ['/orders', 'Orders', 'orders', ['orders.view']], ['/deliveries', 'Deliveries', 'truck', ['deliveries.do', 'deliveries.assign', 'payments.edit']], ['/bills', 'Bills', 'bills', ['bills.view']], ['/customers', 'Customers', 'people', ['customers.view']], ['/cheques', 'Cheques', 'cheque', ['payments.view', 'suppliers.money']], ['/payments', 'Payments', 'pay', ['payments.view', 'suppliers.money']],
  ['/stock', 'Stock', 'stock', ['stock.view']], ['/labeling', 'Labeling', 'tag', ['labeling.manage', 'labeling.do']], ['/buying', 'Buying orders', 'orders', ['buying.view']], ['/suppliers', 'Suppliers', 'factory', ['suppliers.view']], ['/products', 'Products, prices', 'products', ['prices.view']], ['/expenses', 'Expenses', 'expense', ['expenses.edit']], ['/campaigns', 'Campaigns', 'send', ['campaigns.send']], ['/reports', 'Reports', 'report', ['reports.view']], ['/settings', 'Settings', 'settings', []],
];

function page(path: string, q: URLSearchParams) {
  const [, a, b, c] = path.split('/');
  switch (a) {
    case '': return <Home />;
    case 'orders': return b ? <OrderPage key={path} id={b} kind="customer" customer={q.get('customer')} /> : <OrderList key={q.get('show')} kind="customer" />;
    case 'buying': return b ? <OrderPage key={path} id={b} kind="supplier" customer={q.get('supplier')} /> : <OrderList kind="supplier" />;
    case 'bills': return b === 'new' ? <BillEdit key={path + q} order={q.get('order')} sheets={q.get('sheets')} customer={q.get('customer')} /> : b ? (c === 'edit' ? <BillEdit key={path} id={b} /> : <BillPage key={path} id={b} />) : <BillList />;
    case 'customers': return b ? <CustomerPage key={b} id={b} /> : <CustomerList />;
    case 'suppliers': return b ? <SupplierPage key={b} id={b} /> : <SupplierList />;
    case 'deliveries': return b === 'new' ? <NewDelivery key={path + q} q={q} /> : b === 'collected' ? <Collected /> : b ? <DeliveryPage key={path} id={b} /> : <DeliveryList />;
    case 'cheques': return <Cheques />;
    case 'payments': return <Payments />;
    case 'expenses': return <Expenses />;
    case 'products': return b ? <ProductPage key={path + q} id={b} copy={q.get('copy')} /> : <ProductList />;
    case 'stock': return <Stock key={q.get('p')} start={q.get('p')} />;
    case 'labeling': return b ? (c === 'give' ? <GiveOut key={path + q} person={b} batch={q.get('batch')} /> : <LabelingPerson key={b} id={b} />) : <Labeling />;
    case 'campaigns': return b === 'new' ? <CampaignEdit key={path + q} copy={q.get('copy')} /> : b ? (c === 'edit' ? <CampaignEdit key={path} id={b} /> : <CampaignPage key={path} id={b} />) : <Campaigns key={path + q} tab={q.get('tab')} />;
    case 'reports': return <Reports />;
    case 'settings': return <Settings />;
  }
  return <div className="empty"><h1>This page does not exist</h1><A className="btn" to="/">Go to Home</A></div>;
}

/** What a person sees when they open an address they are not allowed to use, for example from an old bookmark. */
const NoEntry = () => <div className="empty"><h1>This page is not open to you</h1><p className="muted">Ask the owner if you need it for your work.</p><A className="btn" to="/">Go to Home</A></div>;

function Search() {
  const [t, setT] = useState(''), [r, setR] = useState<{ kind: string; id: string; title: string; detail: string }[] | null>(null);
  useEffect(() => {
    if (t.trim().length < 2) return setR(null);
    let live = true;
    const h = setTimeout(() => get('search?q=' + encodeURIComponent(t.trim())).then((x) => live && setR(x), () => {}), 350);
    return () => { live = false; clearTimeout(h); };
  }, [t]);
  const to = (x: { kind: string; id: string }) => (x.kind.startsWith('cheque') ? '/cheques' : x.kind === 'buying' ? `/buying/${x.id}` : `/${x.kind}s/${x.id}`);
  return <div className="search" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setR(null); }}>
    <input className="in" type="search" placeholder="Find a customer, bill, order or cheque" aria-label="Find a customer, bill, order or cheque" value={t} onChange={(e) => setT(e.target.value)} />
    {r && <div className="drop">{r.length ? r.map((x) => <A key={x.kind + x.id} to={to(x)} onClick={() => { setT(''); setR(null); }}><b>{x.title}</b> <span className="muted small">&nbsp;{x.detail}</span></A>) : <p className="empty muted">Nothing found</p>}</div>}
  </div>;
}

function Bell({ alerts }: { alerts: Alert[] }) {
  const [open, setOpen] = useState(false), now = alerts.filter((a) => a.level === 'now').length;
  return <div className="bell" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
    <button className="btn" aria-label={`Reminders, ${alerts.length}`} onClick={() => setOpen(!open)}><Icon n="bell" /></button>{alerts.length > 0 && <span className="count" style={now ? {} : { background: '#5d636e' }}>{alerts.length}</span>}
    {open && <div className="drop">{alerts.length ? alerts.map((a, i) => <A key={i} to={a.link} onClick={() => setOpen(false)}><b className={a.level === 'now' ? 'bad' : ''}>{a.text}</b>{a.amount !== undefined && <span className="nowrap"> &nbsp;Rs {formatMoney(a.amount)}</span>}<br /><span className="muted small">{a.detail}</span></A>) : <p className="empty muted">No reminders now</p>}</div>}
  </div>;
}

function Login({ setup, done }: { setup: boolean; done: () => void }) {
  const [f, set] = useState({ code: '', name: '', username: '', password: '', again: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const up = (k: keyof typeof f) => (v: string) => set({ ...f, [k]: v });
  const go = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    if (setup && f.password.length < 10) return setErr('Use at least 10 characters for the password');
    if (setup && f.password !== f.again) return setErr('The two passwords are not the same');
    setBusy(true);
    try { const key = await passwordKey(f.username, f.password); await post(setup ? 'setup' : 'login', { ...f, password: undefined, again: undefined, key }); done(); } catch (x) { setErr((x as Error).message); }
    setBusy(false);
  };
  return <main className="login"><form onSubmit={go}>
    <img src="/logo.png" alt="TexPro Marketing" />
    <h1>{setup ? 'Set up your system' : 'Sign in'}</h1>
    {setup && <><p className="muted">Make the owner sign-in. This can be done only once.</p><F label="Set-up code"><Text v={f.code} set={up('code')} required autoComplete="off" /></F><F label="Your name"><Text v={f.name} set={up('name')} required autoComplete="name" /></F></>}
    <F label="Username"><Text v={f.username} set={up('username')} required autoComplete="username" autoCapitalize="none" /></F>
    <F label="Password" hint={setup ? 'At least 10 characters' : undefined}><Text v={f.password} set={up('password')} type="password" required autoComplete={setup ? 'new-password' : 'current-password'} /></F>
    {setup && <F label="Password again"><Text v={f.again} set={up('again')} type="password" required autoComplete="new-password" /></F>}
    {err && <p className="note red" role="alert">{err}</p>}
    <button className="btn main-btn big" disabled={busy}>{setup ? 'Create owner sign-in' : 'Sign in'}</button>
  </form></main>;
}

// The first answers are asked for before anything is drawn, so the page does not wait for one after the other.
// Only on a device that was signed in last time; elsewhere the sign-in page comes first.
const was = { get in() { return localStorage.getItem('in') === '1'; }, set in(v: boolean) { if (v) localStorage.setItem('in', '1'); else localStorage.removeItem('in'); } };
if (was.in) { prime('bootstrap'); if (location.pathname === '/') prime('dashboard'); }

function App() {
  const [state, setState] = useState<'load' | 'setup' | 'login' | 'in' | 'down'>('load'), [boot, setBoot] = useState<Boot | null>(null), [alerts, setAlerts] = useState<Alert[]>([]);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null), timer = useRef(0), [menu, setMenu] = useState(false), [talk, setTalk] = useState(false), [again, setAgain] = useState(0), { path, q, key } = useRoute();
  const toast = useCallback((text: string, bad?: boolean) => { setMsg({ text, bad }); clearTimeout(timer.current); timer.current = window.setTimeout(() => setMsg(null), bad ? 7000 : 3500); }, []);
  const reload = useCallback(async () => { setBoot(await get<Boot>('bootstrap')); }, []);
  const begin = useCallback(async (): Promise<void> => {
    try {
      if (!was.in) { const me = await get('me'); if (!me.user) return setState(me.setup ? 'setup' : 'login'); }
      await reload(); was.in = true; setState('in');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { was.in = false; return begin(); }
      setState((s) => (s === 'in' ? s : 'down'));
    }
  }, [reload]);
  useEffect(() => { begin(); const out = () => { was.in = false; setState('login'); }; window.addEventListener('signed-out', out); if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {}); return () => window.removeEventListener('signed-out', out); }, [begin]);
  /** After the assistant changed something: draw the page again with the newest records. */
  const refresh = useCallback(() => { setAgain((n) => n + 1); reload().catch(() => {}); }, [reload]);
  // Looks for reminders on a page change (if something was saved, or the last look was over a minute ago) and every 2 minutes. New urgent work is announced at once; old urgent work again every 30 minutes.
  const known = useRef<{ keys: Set<string>; at: number } | null>(null);
  const looked = useRef(0);
  const check = useCallback(() => { looked.current = Date.now(); return get<Alert[]>('alerts').then((list) => {
    setAlerts(list);
    const urgent = list.filter((a) => a.level === 'now'), fresh = urgent.filter((a) => !known.current?.keys.has(a.link + a.text)), first = !known.current, again = Date.now() - (known.current?.at ?? 0) > 30 * 60e3;
    if (!first && fresh.length) toast(`Urgent: ${fresh[0].text}${fresh.length > 1 ? `, and ${fresh.length - 1} more` : ''}`, true);
    else if (!first && again && urgent.length) toast(`${urgent.length} urgent ${urgent.length === 1 ? 'job is' : 'jobs are'} still waiting. See the bell.`, true);
    known.current = { keys: new Set(urgent.map((a) => a.link + a.text)), at: first || again || fresh.length ? Date.now() : known.current!.at };
  }, () => {}); }, [toast]);
  useEffect(() => { setMenu(false); if (state !== 'in') known.current = null; else if (!known.current || saved.at > looked.current || Date.now() - looked.current > 60e3) check(); }, [state, key, check]);
  useEffect(() => { const t = setInterval(() => { if (state === 'in' && !document.hidden) check(); }, 2 * 60e3); return () => clearInterval(t); }, [state, check]);

  if (state === 'load') return <div className="empty muted">Loading</div>;
  if (state === 'down') return <div className="empty"><p>The system could not be reached. Check your internet connection.</p><button className="btn" onClick={begin}>Try again</button></div>;
  if (state !== 'in' || !boot) return <Login setup={state === 'setup'} done={begin} />;
  const on = (to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(to + '/'));
  const can = (...any: Perm[]) => any.some((p) => boot.user.perms.includes(p)), menuFor = MENU.filter(([, , , need]) => !need.length || can(...need));
  const allowed = !MENU.some(([to, , , need]) => to !== '/' && on(to) && need.length && !can(...need));
  return <StoreContext.Provider value={{ boot, reload, toast, owner: boot.user.role === 'owner', can }}>
    <div className="app">
      <nav className={'side' + (menu ? ' open' : '')} aria-label="Main">
        <A to="/" className="logo"><img src="/logo.png" alt="TexPro Marketing" /></A>
        {menuFor.map(([to, l, i]) => <A key={to} to={to} className={'item' + (on(to) ? ' on' : '')} onClick={() => setMenu(false)}><Icon n={i} />{l}</A>)}
        <div className="who">{boot.user.name}<br />{roleTitle(boot.user.role)}<br /><button onClick={async () => { await post('logout').catch(() => {}); was.in = false; location.href = '/'; }}>Sign out</button></div>
      </nav>
      <main className="main"><div className="top">{can('customers.view', 'orders.view', 'bills.view') && <Search />}<button className="btn mic" aria-label="Speak to the assistant" title="Speak to the assistant" onClick={() => setTalk(!talk)}><Icon n="mic" /></button><Bell alerts={alerts} /></div><Fragment key={again}>{allowed ? page(path, q) : <NoEntry />}</Fragment></main>
      {talk && <Suspense fallback={null}><Assistant close={() => setTalk(false)} refresh={refresh} /></Suspense>}
      <nav className="tabbar" aria-label="Quick">
        {menuFor.slice(0, 4).map(([to, l, i]) => <A key={to} to={to} className={on(to) ? 'on' : ''}><Icon n={i} />{l}</A>)}
        <button onClick={() => setMenu(!menu)} aria-expanded={menu}><Icon n="menu" />More</button>
      </nav>
    </div>
    <PrintJob /><Station />
    {msg && <div className={'toast' + (msg.bad ? ' bad' : '')} role={msg.bad ? 'alert' : 'status'} onClick={() => setMsg(null)}>{msg.text}</div>}
  </StoreContext.Provider>;
}
createRoot(document.getElementById('root')!).render(<App />);
export { nav };
