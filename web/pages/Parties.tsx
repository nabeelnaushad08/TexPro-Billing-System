import { useCallback, useMemo, useState } from 'react';
import { formatMoney, formatPercent, formatQty, niceDate, parseMoney, today } from '../../shared/calc';
import type { Customer, Detail, DiscountShow, OwnPrice, Party, Supplier } from '../../shared/types';
import { newId, post, put } from '../api';
import { statementDoc, statementRows } from '../docs';
import { Share, whatsappNumber } from '../Share';
import { A, Loading, nav, useLoad, useStore, useUnsaved } from '../store';
import { Badge, billState, blankCustomer, Check, csv, Do, F, Icon, isBad, Modal, MoneyIn, NumIn, OrderBadge, PercentIn, Tabs, Text, WholeIn } from '../ui';
import { PaymentForm, PaymentTable } from './Money';
import { PriceGrid } from './Products';
import { Directions, PlacePicker } from '../MapPin';
import { canFind } from '../../shared/place';

const signed = (t: string) => { const neg = t.trim().startsWith('-'), v = parseMoney(neg ? t.trim().slice(1) : t); return v === null ? null : neg ? -v : v; };
function PartyFields({ p, up }: { p: Party; up: (c: any) => void }) {
  return <>
    <div className="cols"><F label="Contact person"><Text v={p.contact} set={(contact) => up({ contact })} /></F><F label="Phone"><Text v={p.phone} set={(phone) => up({ phone })} inputMode="tel" /></F><F label="Second phone"><Text v={p.phone2} set={(phone2) => up({ phone2 })} inputMode="tel" /></F><F label="WhatsApp" hint="Leave empty if it is the same as the phone"><Text v={p.whatsapp} set={(whatsapp) => up({ whatsapp })} inputMode="tel" /></F><F label="Email"><Text v={p.email} set={(email) => up({ email })} type="email" /></F></div>
    <F label="Address"><textarea className="in" value={p.address} onChange={(e) => up({ address: e.target.value })} /></F>
    <div className="f" role="group" aria-label="Exact place"><b className="small">Exact place on the map</b><PlacePicker v={p.lat === null || p.lng === null ? null : { lat: p.lat, lng: p.lng }} set={(x) => up({ lat: x?.lat ?? null, lng: x?.lng ?? null })} address={p.address} place={p.name} /></div>
  </>;
}
/** Things worth knowing about most shops. Empty ones are not saved, and people add names of their own. */
const USUAL_DETAILS = ["Owner's name", 'Business registration number', 'VAT number', 'Route or area', 'Closed on', 'Best time to deliver', 'Bank they write cheques on'];
function DetailsForm({ v, set }: { v: Detail[]; set: (v: Detail[]) => void }) {
  const { boot } = useStore(), [own, setOwn] = useState<string[]>([]), [name, setName] = useState('');
  // A name used for one shop is offered for every shop.
  const names = useMemo(() => [...new Map([...USUAL_DETAILS, ...v.map((x) => x.label), ...boot.customers.flatMap((c) => c.details.map((x) => x.label)), ...own].map((x) => [x.toLowerCase(), x])).values()], [boot.customers, own, v.length]);
  const at = (l: string) => v.find((x) => x.label.toLowerCase() === l.toLowerCase());
  const put = (label: string, value: string) => set(at(label) ? v.map((x) => (x === at(label) ? { ...x, value } : x)) : [...v, { label, value }]);
  const add = () => { const t = name.trim(); if (t) { setOwn([...own, t]); setName(''); } };
  return <><h3>Other details</h3><div className="cols">{names.map((l) => <F key={l} label={l}><Text v={at(l)?.value ?? ''} set={(x) => put(l, x)} maxLength={500} /></F>)}</div>
    <div className="row" style={{ alignItems: 'start' }}><div style={{ flex: '0 1 300px' }}><F label="Add a detail of your own" hint="For example: Birthday, Shop size, Who introduced them"><Text v={name} set={setName} maxLength={60} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} /></F></div><button type="button" className="btn" disabled={!name.trim()} onClick={add} style={{ marginTop: 27 }}>+ Add</button></div></>;
}
export function CustomerForm({ start, done }: { start: Customer; done: () => void }) {
  const { boot, reload, can } = useStore(), [c, set] = useState(start), up = (x: Partial<Customer>) => set({ ...c, ...x });
  return <div className="stack">
    <div className="cols"><F label="Shop or customer name"><Text v={c.name} set={(name) => up({ name })} autoFocus /></F><F label="Town"><Text v={c.town} set={(town) => up({ town })} /></F></div><PartyFields p={c} up={up} />
    {can('customers.money') && <><h3>Usual terms for this shop</h3>
    <div className="cols">
      <F label="Discount %" hint="For different discounts on some products, open the shop's Discounts tab"><PercentIn v={c.discount_bp || null} set={(v) => up({ discount_bp: v ?? 0 })} /></F>
      <F label="Discount on the bill"><select className="in" value={c.discount_show} onChange={(e) => up({ discount_show: e.target.value as DiscountShow })}><option value="full">Show % and amount</option><option value="amount">Show amount only</option><option value="hidden">Do not show it</option></select></F>
      <F label="Kind of bill"><select className="in" value={c.bill_type ?? ''} onChange={(e) => up({ bill_type: e.target.value || null })}><option value="">Standard ({boot.billTypes.find((t) => t.active)?.title})</option>{boot.billTypes.filter((t) => t.active).map((t) => <option key={t.key} value={t.key}>{t.title}</option>)}</select></F>
      <F label="Days to pay" hint="Sets the pay-before date"><WholeIn v={c.credit_days || null} set={(v) => up({ credit_days: v ?? 0 })} /></F>
      <F label="Credit limit (Rs)" hint="Warns you while billing"><MoneyIn v={c.credit_limit_cents || null} set={(v) => up({ credit_limit_cents: v ?? 0 })} /></F>
      <F label="Already owes (Rs)" hint="Balance from before this system"><NumIn parse={signed} format={formatMoney} v={c.opening_cents || null} set={(v) => up({ opening_cents: v ?? 0 })} /></F>
    </div></>}
    <DetailsForm v={c.details} set={(details) => up({ details })} />
    <F label="Private notes"><textarea className="in" value={c.notes} onChange={(e) => up({ notes: e.target.value })} /></F><Check on={!!c.active} set={(v) => up({ active: v ? 1 : 0 })}>Show in lists</Check>
    <div className="row end"><Do className="btn main-btn" done="Customer saved" act={async () => { if (isBad(c.discount_bp, c.credit_days, c.credit_limit_cents, c.opening_cents)) throw new Error('Correct the box marked red'); const { discounts: _tab, ...rest } = c; await put('customers/' + c.id, { ...rest, details: c.details.filter((x) => x.value.trim()) }); await reload(); done(); }}>Save customer</Do></div>
  </div>;
}

export function CustomerList() {
  const { boot, can } = useStore(), money = can('customers.money'), none = useCallback(() => {}, []), bl = useLoad<any[]>(money ? 'customers/balances' : null), l = money ? bl : { data: [] as any[], error: undefined, reload: none }, [find, setFind] = useState(''), [show, setShow] = useState('active'), [add, setAdd] = useState<Customer | null>(null);
  const bal = new Map((l.data ?? []).map((x) => [x.id, x]));
  const rows = boot.customers.filter((c) => (show === 'hidden' ? !c.active : c.active || (show === 'owe' && bal.get(c.id)?.balance > 0)) && (show !== 'owe' || bal.get(c.id)?.balance > 0) && `${c.name} ${c.town} ${c.phone} ${c.phone2} ${c.contact} ${c.details.map((x) => x.value).join(' ')}`.toLowerCase().includes(find.toLowerCase()));
  const sum = (k: string) => rows.reduce((a, c) => a + (bal.get(c.id)?.[k] ?? 0), 0);
  return <>
    <div className="head"><h1 className="grow">Customers</h1>{money && <button className="btn" onClick={() => csv('Customer balances', [['Customer', 'Town', 'Phone', 'Owes', 'Overdue', 'In cheques'], ...rows.map((c) => { const b = bal.get(c.id); return [c.name, c.town, c.phone, (b?.balance ?? 0) / 100, (b?.overdue ?? 0) / 100, (b?.pending ?? 0) / 100]; })])}>Save for Excel</button>}{can('customers.edit') && <button className="btn main-btn" onClick={() => setAdd(blankCustomer())}><Icon n="plus" />New customer</button>}</div>
    <div className="row" style={{ marginBottom: 14 }}><div style={{ width: 260 }}><Text v={find} set={setFind} placeholder="Find name, town, phone or detail" aria-label="Find" /></div><select className="in" style={{ width: 'auto' }} aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}><option value="active">All customers</option>{money && <option value="owe">Those who owe</option>}<option value="hidden">Hidden</option></select></div>
    <Loading of={l}>{() => rows.length ? <div className="panel flush scroll"><table className="table cards"><thead><tr><th>Customer</th><th>Phone</th>{money && <><th>Last bill</th><th className="num">Overdue</th><th className="num">Owes</th></>}</tr></thead><tbody>{rows.map((c) => { const b = bal.get(c.id); return <tr key={c.id} className="go" onClick={() => nav('/customers/' + c.id)}><td className="strong"><A to={'/customers/' + c.id} onClick={(e) => e.stopPropagation()}>{c.name}</A> <span className="muted small">{c.town}</span></td><td>{c.phone}</td>{money && <><td className="nowrap">{niceDate(b?.last)}</td><td className="num bad" data-l="Overdue">{b?.overdue ? formatMoney(b.overdue) : ''}</td><td className="num strong">{formatMoney(b?.balance ?? 0)}</td></>}</tr>; })}</tbody><tfoot><tr><td colSpan={money ? 3 : 2}>{rows.length} {rows.length === 1 ? 'customer' : 'customers'}</td>{money && <><td className="num">{formatMoney(sum('overdue'))}</td><td className="num">{formatMoney(sum('balance'))}</td></>}</tr></tfoot></table></div>
      : <div className="panel empty"><p>{boot.customers.length ? 'No customers match.' : 'No customers yet. Add your first shop, with what it already owes you.'}</p></div>}</Loading>
    {add && <Modal title="New customer" wide close={() => setAdd(null)}><CustomerForm start={add} done={() => { setAdd(null); l.reload(); }} /></Modal>}
  </>;
}

export function CustomerPage({ id }: { id: string }) {
  const { boot, can } = useStore(), c = boot.customers.find((x) => x.id === id), l = useLoad<any>('customers/' + id), [tab, setTab] = useState<'bills' | 'orders' | 'payments' | 'statement' | 'prices' | 'discounts'>(can('bills.view') ? 'bills' : 'orders'), [edit, setEdit] = useState(false), [pay, setPay] = useState(false);
  if (!c) return <div className="empty">Customer not found</div>;
  const now = today(), wa = whatsappNumber(c.whatsapp || c.phone, boot.prefs.countryCode);
  return <>
    <div className="head"><h1 className="grow">{c.name} <span className="muted" style={{ fontWeight: 500, fontSize: '1rem' }}>{c.town}</span></h1>{can('customers.edit') && <button className="btn" onClick={() => setEdit(true)}>Edit details</button>}{can('payments.edit') && <button className="btn" onClick={() => setPay(true)}>Receive payment</button>}{can('bills.edit') && <A className="btn" to={'/bills/new?customer=' + id}>New bill</A>}{can('orders.edit') && <A className="btn main-btn" to={'/orders/new?customer=' + id}>New order</A>}</div>
    <p className="row muted" style={{ marginBottom: 16 }}>{c.phone && <a href={'tel:' + c.phone.replace(/[^\d+]/g, '')}>{c.phone}</a>}{wa && <a href={'https://wa.me/' + wa} target="_blank" rel="noopener">WhatsApp</a>}{c.contact && <span>{c.contact}</span>}{c.phone2 && <a href={'tel:' + c.phone2.replace(/[^\d+]/g, '')}>{c.phone2}</a>}{c.address && <span>{c.address}</span>}{canFind({ ...c, place: c.name }) && <Directions w={{ ...c, place: c.name }} />}{c.discount_bp > 0 && <Badge>{formatPercent(c.discount_bp)}% discount</Badge>}{Object.entries(c.discounts).map(([p, v]) => [boot.products.find((x) => x.id === p)?.name, v] as const).filter(([n, v]) => n && (v > 0 || c.discount_bp > 0)).map(([n, v]) => <Badge key={n}>{n}: {v ? formatPercent(v) + '%' : 'no discount'}</Badge>)}</p>
    {c.details.length > 0 && <dl className="panel details">{c.details.map((x) => <div key={x.label}><dt>{x.label}</dt><dd>{x.value}</dd></div>)}</dl>}
    {c.notes && <p className="note" style={{ marginBottom: 16 }}>{c.notes}</p>}
    <Loading of={l}>{() => {
      const d = l.data, live = (d.invoices ?? []).filter((i: any) => !i.void), late = live.filter((i: any) => i.due_date && i.due_date < now).reduce((a: number, i: any) => a + i.total_cents - i.paid_cents, 0);
      return <>
        {d.balance !== null && <div className="figs"><div><span>{d.balance < 0 ? 'Has paid ahead' : 'Owes you now'}</span><b className={d.balance > 0 ? 'bad' : ''}>{formatMoney(Math.abs(d.balance))}</b>{late > 0 && <span className="bad">{formatMoney(late)} overdue</span>}</div><div><span>Cheques not passed yet</span><b>{formatMoney(d.pending)}</b></div><div><span>Billed in all</span><b>{formatMoney(d.billed)}</b><span>{live.length} {live.length === 1 ? 'bill' : 'bills'}</span></div><div><span>Paid in all</span><b>{formatMoney(d.received)}</b></div></div>}
        {d.top.length > 0 && <p className="muted" style={{ marginBottom: 14 }}>Buys: {d.top.slice(0, 6).map((t: any) => `${t.name} (${formatQty(t.pcs, 12)} doz)`).join(', ')}</p>}
        <Tabs v={tab} set={setTab} opts={([['bills', 'Bills', d.invoices], ['orders', 'Orders', d.orders], ['payments', 'Payments', d.payments], ['statement', 'Statement', d.balance !== null && d.invoices && d.payments], ['discounts', 'Discounts', can('customers.money')], ['prices', 'Special prices', can('prices.special')]] as ['bills', string, unknown][]).filter(([, , ok]) => ok).map(([k, t]) => [k, t])} />
        {tab === 'bills' && d.invoices && (d.invoices.length ? <div className="panel flush scroll"><table className="table cards"><thead><tr><th>Bill</th><th>Date</th><th>Pay before</th><th className="num">Total</th><th className="num">Left</th><th>Status</th></tr></thead><tbody>{d.openingLeft > 0 && <tr><td>From before this system</td><td /><td /><td /><td className="num strong">{formatMoney(d.openingLeft)}</td><td /></tr>}{d.invoices.map((i: any) => { const [t, k] = billState(i, now); return <tr key={i.id} className={'go' + (i.void ? ' off' : '')} onClick={() => nav('/bills/' + i.id)}><td><A to={'/bills/' + i.id} onClick={(e) => e.stopPropagation()}>{i.number}</A></td><td>{niceDate(i.date)}</td><td>{niceDate(i.due_date)}</td><td className="num">{formatMoney(i.total_cents)}</td><td className="num strong">{i.void ? '' : formatMoney(i.total_cents - i.paid_cents)}</td><td><Badge c={k}>{t}</Badge></td></tr>; })}</tbody></table></div> : <div className="panel empty"><p>No bills yet.</p></div>)}
        {tab === 'orders' && d.orders && <OrderRows rows={d.orders} base="/orders/" />}
        {tab === 'payments' && d.payments && (d.payments.length ? <div className="panel flush scroll"><PaymentTable rows={d.payments} party={false} done={l.reload} /></div> : <div className="panel empty"><p>No payments yet.</p></div>)}
        {tab === 'statement' && <Statement c={c} d={d} />}
        {tab === 'discounts' && <Discounts key={JSON.stringify([c.discount_bp, c.discount_show, c.discounts])} c={c} prices={d.prices ?? []} />}
        {tab === 'prices' && <Special c={c} prices={d.prices} done={l.reload} />}
      </>;
    }}</Loading>
    {edit && <Modal title="Customer details" wide close={() => setEdit(false)}><CustomerForm start={c} done={() => { setEdit(false); l.reload(); }} /></Modal>}
    {pay && <Modal title="Receive payment" close={() => setPay(false)}><PaymentForm direction="in" party={id} done={() => { setPay(false); l.reload(); }} /></Modal>}
  </>;
}
const OrderRows = ({ rows, base }: { rows: any[]; base: string }) => rows.length ? <div className="panel flush scroll"><table className="table cards"><thead><tr><th>Order</th><th>Date</th><th>Needed by</th><th>Stage</th></tr></thead><tbody>{rows.map((o) => <tr key={o.id} className="go" onClick={() => nav(base + o.id)}><td><A to={base + o.id} onClick={(e) => e.stopPropagation()}>{o.number}</A></td><td>{niceDate(o.date)}</td><td>{niceDate(o.due_date)}</td><td><OrderBadge s={o.status} kind={base === '/buying/' ? 'supplier' : ''} /></td></tr>)}</tbody></table></div> : <div className="panel empty"><p>No orders yet.</p></div>;

function Statement({ c, d }: { c: Customer; d: any }) {
  const { boot } = useStore(), [from, setFrom] = useState(''), s = statementRows(c.opening_cents, d.invoices, d.payments, from);
  let bal = s.start;
  return <div className="panel"><div className="row" style={{ marginBottom: 14, alignItems: 'end' }}><F label="From"><Text type="date" v={from} set={setFrom} /></F><Share kind="bill" doc={() => statementDoc(c, boot.company, s.start, s.rows, today())} phone={c.whatsapp || c.phone} email={c.email} message={`Statement from ${boot.company.name}. Balance to pay: Rs ${formatMoney(d.balance)}.`} /></div>
    <div className="scroll"><table className="table"><thead><tr><th>Date</th><th>Details</th><th className="num">Billed</th><th className="num">Paid</th><th className="num">Balance</th></tr></thead><tbody><tr><td /><td>Balance brought forward</td><td /><td /><td className="num">{formatMoney(s.start)}</td></tr>{s.rows.map((r, i) => { bal += r.debit - r.credit; return <tr key={i}><td>{niceDate(r.date)}</td><td>{r.text}</td><td className="num">{r.debit ? formatMoney(r.debit) : ''}</td><td className="num">{r.credit ? formatMoney(r.credit) : ''}</td><td className="num strong">{formatMoney(bal)}</td></tr>; })}</tbody></table></div></div>;
}
/** What this shop usually gets off each product. A new bill for the shop starts with exactly this. */
function Discounts({ c, prices }: { c: Customer; prices: OwnPrice[] }) {
  const { boot, reload } = useStore(), [bp, setBp] = useState<number | null>(c.discount_bp || null), [show, setShow] = useState(c.discount_show), [own, setOwn] = useState<Record<string, number | null>>(c.discounts), [typed, setTyped] = useState<string[]>([]), [dirty, setDirty] = useState(false);
  useUnsaved(dirty);
  const prods = boot.products.filter((p) => p.active || p.id in own), touch = (f: () => void) => { f(); setDirty(true); };
  const kind = (id: string) => (!(id in own) ? 'usual' : own[id] === 0 && !typed.includes(id) ? 'none' : 'own');
  return <div className="panel stack"><p className="muted">A new bill for {c.name} starts with these discounts by itself. You can still change or remove them on that bill. Bills already made do not change.</p>
    <div className="cols"><F label="Usual discount %" hint="For every product, except the ones set below"><PercentIn v={bp} set={(v) => touch(() => setBp(v))} /></F>
      <F label="On the printed bill"><select className="in" value={show} onChange={(e) => touch(() => setShow(e.target.value as DiscountShow))}><option value="full">Show % and amount</option><option value="amount">Show amount only</option><option value="hidden">Do not show it</option></select></F></div>
    <table className="table cards perproduct"><thead><tr><th>Product</th><th>Discount for this shop</th><th className="num">Comes off</th></tr></thead><tbody>{prods.map((p) => {
      const k = kind(p.id), n = prices.filter((x) => x.product_id === p.id && !x.plus_discount).length, off = k === 'usual' ? (p.discountable ? bp : 0) : own[p.id];
      return <tr key={p.id}><td className="strong">{p.name}{n > 0 && <span className="muted small"> {n} special {n === 1 ? 'price' : 'prices'}, with nothing more off</span>}</td>
        <td><div className="row"><select className="in" style={{ width: 'auto' }} aria-label={'Discount for ' + p.name} value={k} onChange={(e) => touch(() => { const { [p.id]: _, ...rest } = own; setTyped(e.target.value === 'own' ? [...typed, p.id] : typed.filter((x) => x !== p.id)); setOwn(e.target.value === 'usual' ? rest : { ...rest, [p.id]: e.target.value === 'none' ? 0 : null }); })}><option value="usual">{p.discountable ? 'Usual discount' : 'Usual: no discount'}</option><option value="own">Its own discount</option><option value="none">No discount</option></select>
          {k === 'own' && <><PercentIn style={{ width: 90 }} v={own[p.id]} set={(v) => touch(() => setOwn({ ...own, [p.id]: v }))} aria-label={'Percent for ' + p.name} />%</>}</div></td>
        <td className="num strong" data-l="Comes off">{off && !isBad(off) ? formatPercent(off) + '%' : 'Nothing'}</td></tr>; })}</tbody></table>
    <div className="row end"><Do className="btn main-btn" disabled={!dirty} done="Discounts saved" act={async () => {
      const gap = prods.find((p) => p.id in own && own[p.id] === null);
      if (isBad(bp, ...Object.values(own))) throw new Error('Correct the box marked red');
      if (gap) throw new Error(`Type the discount for ${gap.name}`);
      await put(`customers/${c.id}/discounts`, { discount_bp: bp ?? 0, discount_show: show, discounts: own }); setDirty(false); await reload();
    }}>Save discounts</Do></div></div>;
}
function Special({ c, prices, done }: { c: Customer; prices: OwnPrice[]; done: () => void }) {
  const { boot } = useStore(), [v, set] = useState<Map<string, number | null>>(() => new Map(prices.map((p) => [`${p.product_id}|${p.rg}|${p.cg}`, p.price]))), prods = boot.products.filter((p) => p.active || prices.some((x) => x.product_id === p.id)), [at, setAt] = useState(prods[0]?.id), p = prods.find((x) => x.id === at);
  // Per price, because a rate kept from a bill remembers whether a discount came off it there.
  const [plus, setPlus] = useState<Record<string, boolean>>(() => Object.fromEntries(prices.map((x) => [`${x.product_id}|${x.rg}|${x.cg}`, !!x.plus_discount])));
  if (!p) return null;
  const keys = p.layout.rowGroups.flatMap((r) => p.layout.colGroups.map((k) => `${p.id}|${r.id}|${k.id}`)), filled = keys.filter((k) => (v.get(k) ?? null) !== null), with_ = filled.filter((k) => plus[k]).length;
  return <div className="panel stack"><p className="muted">Type a price only where this shop pays something different. Empty boxes use the standard price, shown in grey.</p><div className="chips">{prods.map((x) => { const n = [...v].filter(([k, n]) => k.startsWith(x.id + '|') && n !== null).length; return <button key={x.id} className={'chip' + (x.id === at ? ' on' : '')} onClick={() => setAt(x.id)}>{x.name}{n > 0 && <small>{n}</small>}</button>; })}</div>
    <PriceGrid key={p.id} layout={p.layout} get={(r, k) => v.get(`${p.id}|${r}|${k}`) ?? null} set={(r, k, n) => set(new Map(v).set(`${p.id}|${r}|${k}`, n))} hint={(r, k) => p.prices.find((x) => x.rg === r && x.cg === k)?.price ?? null} />
    {filled.length > 0 && <div><Check on={with_ === filled.length} set={(on) => setPlus({ ...plus, ...Object.fromEntries(keys.map((k) => [k, on])) })}>Take the shop's discount off these prices too</Check><p className="small muted">{with_ === 0 ? 'These are the prices the shop pays. No discount comes off them on a bill.' : with_ === filled.length ? 'On a bill, the discount comes off these prices.' : `The discount comes off ${with_} of these ${filled.length} prices, as on the bills they were kept from. Tick this for all of them.`}</p></div>}
    <div className="row end"><Do className="btn main-btn" done="Special prices saved" act={async () => { if (isBad(...v.values())) throw new Error('Correct the box marked red'); await put(`customers/${c.id}/prices`, { prices: [...v].filter(([, n]) => n !== null).map(([k, price]) => { const [product_id, rg, cg] = k.split('|'); return { product_id, rg, cg, price, plus_discount: plus[k] ? 1 : 0 }; }) }); done(); }}>Save special prices</Do></div></div>;
}

const blankSupplier = (): Supplier => ({ id: newId(), name: '', contact: '', phone: '', whatsapp: '', email: '', address: '', phone2: '', lat: null, lng: null, opening_cents: 0, notes: '', active: 1 });
function SupplierForm({ start, done }: { start: Supplier; done: () => void }) {
  const { reload, can } = useStore(), [s, set] = useState(start), up = (x: Partial<Supplier>) => set({ ...s, ...x });
  return <div className="stack"><F label="Company name"><Text v={s.name} set={(name) => up({ name })} autoFocus /></F><PartyFields p={s} up={up} />{can('suppliers.money') && <F label="You already owe (Rs)" hint="Balance from before this system"><NumIn parse={signed} format={formatMoney} v={s.opening_cents || null} set={(v) => up({ opening_cents: v ?? 0 })} /></F>}<F label="Notes"><textarea className="in" value={s.notes} onChange={(e) => up({ notes: e.target.value })} /></F><Check on={!!s.active} set={(v) => up({ active: v ? 1 : 0 })}>Show in lists</Check>
    <div className="row end"><Do className="btn main-btn" done="Supplier saved" act={async () => { if (isBad(s.opening_cents)) throw new Error('Correct the box marked red'); await put('suppliers/' + s.id, s); await reload(); done(); }}>Save supplier</Do></div></div>;
}
export function SupplierList() {
  const { boot, can } = useStore(), money = can('suppliers.money'), none = useCallback(() => {}, []), bl = useLoad<any[]>(money ? 'suppliers/balances' : null), l = money ? bl : { data: [] as any[], error: undefined, reload: none }, [add, setAdd] = useState<Supplier | null>(null);
  return <><div className="head"><h1 className="grow">Suppliers</h1>{can('suppliers.edit') && <button className="btn main-btn" onClick={() => setAdd(blankSupplier())}><Icon n="plus" />New supplier</button>}</div>
    <Loading of={l}>{() => boot.suppliers.length ? <div className="panel flush scroll"><table className="table cards"><thead><tr><th>Supplier</th><th>Phone</th>{money && <th className="num">You owe</th>}</tr></thead><tbody>{boot.suppliers.map((s) => <tr key={s.id} className={'go' + (s.active ? '' : ' off')} onClick={() => nav('/suppliers/' + s.id)}><td className="strong"><A to={'/suppliers/' + s.id} onClick={(e) => e.stopPropagation()}>{s.name}</A></td><td>{s.phone}</td>{money && <td className="num strong">{formatMoney(l.data!.find((x) => x.id === s.id)?.balance ?? 0)}</td>}</tr>)}</tbody></table></div> : <div className="panel empty"><p>No suppliers yet. Add the companies you buy from, then send them order sheets.</p></div>}</Loading>
    {add && <Modal title="New supplier" wide close={() => setAdd(null)}><SupplierForm start={add} done={() => { setAdd(null); l.reload(); }} /></Modal>}</>;
}
export function SupplierPage({ id }: { id: string }) {
  const { boot, can } = useStore(), s = boot.suppliers.find((x) => x.id === id), l = useLoad<any>('suppliers/' + id), [open, setOpen] = useState<'' | 'edit' | 'pay' | 'bill'>(''), [tab, setTab] = useState<'orders' | 'bills' | 'payments'>('orders'), [b, setB] = useState({ id: newId(), bill_no: '', date: today(), amount: null as number | null, notes: '', order_id: '' });
  if (!s) return <div className="empty">Supplier not found</div>;
  return <><div className="head"><h1 className="grow">{s.name}</h1>{can('suppliers.edit') && <button className="btn" onClick={() => setOpen('edit')}>Edit details</button>}{can('suppliers.money') && <><button className="btn" onClick={() => setOpen('bill')}>Enter their bill</button><button className="btn" onClick={() => setOpen('pay')}>Pay supplier</button></>}{can('buying.edit') && <A className="btn main-btn" to={'/buying/new?supplier=' + id}>New buying order</A>}</div>
    <div className="row muted" style={{ marginBottom: 16 }}>{[s.phone, s.phone2].filter(Boolean).map((p) => <a key={p} href={'tel:' + p.replace(/[^\d+]/g, '')}>{p}</a>)}{s.contact && <span>{s.contact}</span>}{s.address && <span>{s.address}</span>}<Directions w={{ ...s, place: s.name }} />{can('deliveries.assign') && <A to={'/deliveries/new?supplier=' + id}>Send someone to collect</A>}</div>
    <Loading of={l}>{() => { const d = l.data; return <>
      {d.balance !== null && <div className="figs"><div><span>You owe now</span><b>{formatMoney(d.balance)}</b></div><div><span>Your cheques not passed yet</span><b>{formatMoney(d.pending)}</b></div><div><span>Bought in all</span><b>{formatMoney(d.billed)}</b></div><div><span>Paid in all</span><b>{formatMoney(d.received)}</b></div></div>}
      <Tabs v={tab} set={setTab} opts={([['orders', 'Orders', d.orders], ['bills', 'Their bills', d.bills], ['payments', 'Payments', d.payments]] as ['orders', string, unknown][]).filter(([, , ok]) => ok).map(([k, t]) => [k, t])} />
      {tab === 'orders' && d.orders && <OrderRows rows={d.orders} base="/buying/" />}
      {tab === 'bills' && d.bills && (d.bills.length ? <div className="panel flush scroll"><table className="table cards"><thead><tr><th>Bill no</th><th>Date</th><th>For order</th><th>Note</th><th className="num">Rs.</th><th /></tr></thead><tbody>{d.bills.map((x: any) => <tr key={x.id} className={x.void ? 'off' : ''}><td>{x.bill_no || 'No number'}</td><td>{niceDate(x.date)}</td><td>{d.orders.find((o: any) => o.id === x.order_id)?.number}</td><td>{x.notes}</td><td className="num strong">{formatMoney(x.amount_cents)}</td><td className="num">{can('payments.remove') && !x.void && <Do className="btn sm danger" ask="Remove this supplier bill?" act={async () => { await post(`supplier-bills/${x.id}/void`, {}); l.reload(); }}>Remove</Do>}</td></tr>)}</tbody></table></div> : <div className="panel empty"><p>No bills from this supplier yet.</p></div>)}
      {tab === 'payments' && d.payments && (d.payments.length ? <div className="panel flush scroll"><PaymentTable rows={d.payments} party={false} done={l.reload} /></div> : <div className="panel empty"><p>No payments yet.</p></div>)}
      {open === 'bill' && <Modal title="Bill from supplier" close={() => setOpen('')}><div className="stack"><div className="cols"><F label="Their bill number"><Text v={b.bill_no} set={(bill_no) => setB({ ...b, bill_no })} /></F><F label="Date"><Text type="date" v={b.date} set={(date) => setB({ ...b, date })} /></F><F label="Amount (Rs)"><MoneyIn v={b.amount} set={(amount) => setB({ ...b, amount })} /></F><F label="For order"><select className="in" value={b.order_id} onChange={(e) => setB({ ...b, order_id: e.target.value })}><option value="">None</option>{d.orders.map((o: any) => <option key={o.id} value={o.id}>{o.number}</option>)}</select></F></div><F label="Note"><Text v={b.notes} set={(notes) => setB({ ...b, notes })} /></F>
        <div className="row end"><Do className="btn main-btn" done="Supplier bill saved" act={async () => { if (!b.amount || isBad(b.amount)) throw new Error('Type the amount'); await put('supplier-bills/' + b.id, { supplier_id: id, bill_no: b.bill_no, date: b.date, amount_cents: b.amount, notes: b.notes, order_id: b.order_id || null }); setB({ id: newId(), bill_no: '', date: today(), amount: null, notes: '', order_id: '' }); setOpen(''); setTab('bills'); l.reload(); }}>Save bill</Do></div></div></Modal>}
    </>; }}</Loading>
    {open === 'edit' && <Modal title="Supplier details" wide close={() => setOpen('')}><SupplierForm start={s} done={() => { setOpen(''); l.reload(); }} /></Modal>}
    {open === 'pay' && <Modal title="Pay supplier" close={() => setOpen('')}><PaymentForm direction="out" party={id} done={() => { setOpen(''); l.reload(); }} /></Modal>}</>;
}
