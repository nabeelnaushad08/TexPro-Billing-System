import { useEffect, useState } from 'react';
import { formatMoney, niceDate, today } from '../../shared/calc';
import { type Delivery, type DeliveryItem, type Step, isLate, isLive, niceTime, stepsFrom } from '../../shared/place';
import { WORKS_FOR, type WorksFor } from '../../shared/access';
import { get, newId, post, put } from '../api';
import { Directions, PlaceMap, PlacePicker, StopsMap, here } from '../MapPin';
import { whatsappNumber } from '../Share';
import { A, Loading, nav, useLoad, useStore, useUnsaved, unsaved } from '../store';
import { Badge, Check, CustomerPick, Do, F, Icon, isBad, Modal, MoneyIn, Rs, Tabs, Text } from '../ui';

const STATUS: Record<Delivery['status'], [string, string]> = { new: ['Not given to anyone', 'amber'], assigned: ['Waiting for a yes', 'amber'], accepted: ['Accepted', 'blue'], on_way: ['On the way', 'blue'], arrived: ['At the place', 'blue'], done: ['Finished', 'green'], failed: ['Not finished', 'red'], cancelled: ['Cancelled', 'red'] };
export const DeliveryBadge = ({ d }: { d: Delivery }) => <><Badge c={STATUS[d.status][1]}>{d.status === 'done' ? (d.kind === 'deliver' ? 'Delivered' : 'Collected') : STATUS[d.status][0]}</Badge>{isLate(d) && <> <Badge c="red">Late</Badge></>}</>;
const due = (d: Pick<Delivery, 'due_date' | 'due_time'>) => (d.due_date ? `${d.due_date === today() ? 'Today' : niceDate(d.due_date)} ${niceTime(d.due_time)}`.trim() : 'No date set');
const clock = (at: string) => new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Colombo', day: '2-digit', month: '2-digit', hour: 'numeric', minute: '2-digit', hour12: true });
const tel = (p: string) => 'tel:' + p.replace(/[^\d+]/g, '');
const color = (d: Delivery) => (isLate(d) ? 'var(--red)' : d.status === 'new' || d.status === 'assigned' ? 'var(--amber)' : 'var(--navy-2)');
const stops = (l: Delivery[]) => l.filter((d) => d.lat !== null).map((d) => ({ lat: d.lat!, lng: d.lng!, label: `${d.place}, ${due(d)}`, color: color(d), onClick: () => nav('/deliveries/' + d.id) }));

function Phones({ d }: { d: Pick<Delivery, 'phone' | 'phone2'> }) {
  const { boot } = useStore(), list = [...new Set([d.phone, d.phone2].filter(Boolean))];
  return <>{list.map((p) => <span key={p} className="row" style={{ gap: 6 }}><a className="btn" href={tel(p)}><Icon n="phone" />{p}</a><a className="btn" href={'https://wa.me/' + whatsappNumber(p, boot.prefs.countryCode)} target="_blank" rel="noopener" aria-label={'WhatsApp ' + p}>WhatsApp</a></span>)}</>;
}

/** The delivery person's own list: the next stop first, then the rest. Used on their page and on their dashboard. "quiet" shows nothing when the list is empty. */
export function MyDeliveries({ quiet, changed }: { quiet?: boolean; changed?: () => void }) {
  const l = useLoad<Delivery[]>('deliveries?mine=1'), [tab, setTab] = useState<'live' | 'done'>('live'), old = useLoad<Delivery[]>(tab === 'done' ? 'deliveries?mine=1&show=done' : null);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) l.reload(); }, 60e3); return () => clearInterval(t); }, [l.reload]);
  return <Loading of={l}>{() => {
    const list = l.data!, now = list.find((d) => d.status === 'arrived') ?? list.find((d) => d.status === 'on_way') ?? list.find((d) => d.status !== 'assigned') ?? list[0], rest = list.filter((d) => d !== now), moved = () => { l.reload(); changed?.(); };
    if (quiet && !list.length) return null;
    return <>
      <Tabs v={tab} set={setTab} opts={[['live', `To do (${list.length})`], ['done', 'Finished']]} />
      {tab === 'live' && (list.length ? <>
        <section className="panel stop"><p className="muted small">{now.status === 'on_way' || now.status === 'arrived' ? 'You are doing this now' : 'Next'}</p><Card key={now.id} d={now} big done={moved} /></section>
        {rest.length > 0 && <><h2 style={{ marginBottom: 10 }}>After that</h2>{rest.map((d) => <section key={d.id} className="panel stop"><Card d={d} done={moved} /></section>)}</>}
        {stops(list).length > 1 && <section className="panel"><h2>All your stops</h2><StopsMap stops={stops(list)} /></section>}
      </> : <div className="panel empty"><p>Nothing to deliver now. New deliveries appear here by themselves.</p></div>)}
      {tab === 'done' && <Loading of={old}>{() => <Table rows={old.data!} />}</Loading>}
    </>;
  }}</Loading>;
}
function Card({ d, big, done }: { d: Delivery; big?: boolean; done: () => void }) {
  return <div className="stack">
    <div><p><b style={{ fontSize: big ? '1.35rem' : '1.1rem' }}><A to={'/deliveries/' + d.id}>{d.place}</A></b> <DeliveryBadge d={d} /></p>
      <p className="strong" style={isLate(d) ? { color: 'var(--red)' } : undefined}>{d.kind === 'deliver' ? 'Deliver' : 'Collect'}: {due(d)}</p>
      {d.address && <p>{d.address}</p>}{d.contact && <p className="muted">Ask for {d.contact}</p>}{d.parcels && <p className="muted">{d.parcels}</p>}{d.to_collect_cents && <p>Collect <Rs v={d.to_collect_cents} /></p>}{d.notes && <p className="note">{d.notes}</p>}</div>
    {big && <PlaceMap w={d} height={220} />}
    <div className="row"><Directions w={d} />{d.phone && <a className="btn sm" href={tel(d.phone)}><Icon n="phone" />Call</a>}<A className="btn sm" to={'/deliveries/' + d.id}>Open</A></div>
    <NextStep d={d} done={done} />
  </div>;
}

const NEXT: Partial<Record<Step, string>> = { accepted: 'Accept', on_way: 'Start the trip', arrived: 'I have arrived' };
/** The one button that comes next, with the less usual ones beside it. */
function NextStep({ d, done }: { d: Delivery; done: (r?: Delivery) => void }) {
  const { can } = useStore(), [ask, setAsk] = useState<'done' | 'failed' | 'declined' | null>(null), [f, set] = useState({ received_by: '', note: '' });
  const steps = stepsFrom(d.status, can('deliveries.assign')), go = async (to: Step) => { const p = ['on_way', 'arrived', 'done', 'failed'].includes(to) ? await here() : null; const r = await post(`deliveries/${d.id}/step`, { to, version: d.version, ...f, ...p }); if (to === ask) setAsk(null); if (r.gone && location.pathname.startsWith('/deliveries/')) nav('/deliveries'); else done(r); };
  const main = (['accepted', 'on_way', 'arrived'] as Step[]).find((s) => steps.includes(s)), end = d.kind === 'deliver' ? 'Delivered' : 'Collected';
  if (!steps.length) return null;
  return <>
    <div className="row">
      {main && <Do className="btn main-btn big" act={() => go(main)}>{NEXT[main]}</Do>}
      {steps.includes('done') && d.status !== 'assigned' && <button className={'btn big' + (main ? '' : ' main-btn')} onClick={() => setAsk('done')}>{end}</button>}
      {steps.includes('declined') && <button className="btn" onClick={() => setAsk('declined')}>I cannot take it</button>}
      {steps.includes('failed') && d.status !== 'assigned' && <button className="btn danger" onClick={() => setAsk('failed')}>Could not do it</button>}
      {steps.includes('reopened') && <Do ask="Open this delivery again?" act={() => go('reopened')}>Open it again</Do>}
      {steps.includes('cancelled') && <Do className="btn danger" ask={`Cancel ${d.number}?`} act={() => go('cancelled')}>Cancel delivery</Do>}
    </div>
    {ask && <Modal title={ask === 'done' ? `${end}: ${d.place}` : ask === 'failed' ? 'Could not do it' : 'I cannot take it'} close={() => setAsk(null)}><div className="stack">
      {ask === 'done' && <F label={d.kind === 'deliver' ? 'Who received it' : 'Who gave it'}><Text v={f.received_by} set={(received_by) => set({ ...f, received_by })} placeholder={d.contact} /></F>}
      <F label={ask === 'done' ? 'Anything to tell the office' : 'Why'} hint={ask === 'done' ? 'For example, one box was sent back' : undefined}><textarea className="in" value={f.note} onChange={(e) => set({ ...f, note: e.target.value })} /></F>
      {ask === 'done' && <Items d={d} done={done} />}
      <div className="row end"><Do className="btn main-btn big" done="Saved" act={() => go(ask)}>{ask === 'done' ? `Mark as ${end.toLowerCase()}` : 'Send to the office'}</Do></div>
    </div></Modal>}
  </>;
}

const KIND: Record<DeliveryItem['kind'], string> = { cheque: 'Cheque', cash: 'Cash', return: 'Returned goods', other: 'Something else' };
const itemText = (i: DeliveryItem) => [KIND[i.kind], i.amount_cents ? `Rs ${formatMoney(i.amount_cents)}` : '', i.cheque_no && `no ${i.cheque_no}`, i.bank, i.cheque_date && `dated ${niceDate(i.cheque_date)}`, i.notes].filter(Boolean).join(', ');
function Items({ d, done }: { d: Delivery; done: (r?: Delivery) => void }) {
  const [items, setItems] = useState(d.items ?? null), [add, setAdd] = useState(false), { can } = useStore(), money = !!d.customer_id;
  useEffect(() => { if (d.items) setItems(d.items); else get<Delivery>('deliveries/' + d.id).then((x) => setItems(x.items!), () => {}); }, [d]);
  const blank = () => ({ id: newId(), kind: (money ? 'cheque' : 'other') as DeliveryItem['kind'], amount: null as number | null, cheque_no: '', bank: '', cheque_date: '', notes: '' }), [f, set] = useState(blank), up = (x: Partial<typeof f>) => set({ ...f, ...x });
  const took = (r: Delivery) => { setItems(r.items!); if (d.items) done(r); }, cash = f.kind === 'cash' || f.kind === 'cheque';
  return <section className="stack" style={{ gap: 10 }}><h3>Taken from there</h3>
    {items?.map((i) => <div key={i.id} className="row"><span style={{ flex: 1 }}>{itemText(i)}</span>{i.received_at ? <Badge c="green">At the office</Badge> : <><Badge c="amber">Not handed in yet</Badge>{can(...(['cash', 'cheque'].includes(i.kind) ? ['payments.edit'] as const : ['deliveries.assign', 'payments.edit'] as const)) && <Do className="btn sm" done="Taken in" act={async () => { await post(`delivery-items/${i.id}/receive`); took(await get('deliveries/' + d.id)); }}>I have it</Do>}<Do className="btn sm danger" ask="Remove this entry?" act={async () => took(await post(`deliveries/${d.id}/items/${i.id}/remove`))}>Remove</Do></>}</div>)}
    {!items?.length && !add && <p className="muted">Nothing noted yet.</p>}
    {add ? <div className="panel stack" style={{ margin: 0 }}>
      <div className="chips" role="group" aria-label="What was taken">{((money ? ['cheque', 'cash', 'return', 'other'] : ['return', 'other']) as DeliveryItem['kind'][]).map((k) => <button type="button" key={k} aria-pressed={f.kind === k} className={'chip' + (f.kind === k ? ' on' : '')} onClick={() => up({ kind: k })}>{KIND[k]}</button>)}</div>
      <div className="cols">{cash && <F label="Amount (Rs)"><MoneyIn v={f.amount} set={(amount) => up({ amount })} /></F>}{f.kind === 'cheque' && <><F label="Cheque number"><Text v={f.cheque_no} set={(cheque_no) => up({ cheque_no })} inputMode="numeric" /></F><F label="Date on the cheque"><Text type="date" v={f.cheque_date} set={(cheque_date) => up({ cheque_date })} /></F><F label="Bank"><Text v={f.bank} set={(bank) => up({ bank })} /></F></>}</div>
      <F label={cash ? 'Note' : 'What it is, and how many'}><Text v={f.notes} set={(notes) => up({ notes })} /></F>
      <div className="row end"><button type="button" className="btn" onClick={() => setAdd(false)}>Close</button><Do className="btn main-btn" done="Noted" act={async () => { if (cash && (!f.amount || isBad(f.amount))) throw new Error('Type the amount'); if (f.kind === 'cheque' && (!f.cheque_no || !f.cheque_date)) throw new Error('A cheque needs its number and date'); if (!cash && !f.notes.trim()) throw new Error('Say what it is'); took(await post(`deliveries/${d.id}/items`, { id: f.id, kind: f.kind, amount_cents: f.amount, cheque_no: f.cheque_no, bank: f.bank, cheque_date: f.cheque_date, notes: f.notes })); set(blank()); setAdd(false); }}>Save</Do></div>
    </div> : d.status !== 'cancelled' && <div><button type="button" className="btn" onClick={() => setAdd(true)}><Icon n="plus" />{money ? 'Add a cheque, cash or goods' : 'Add something'}</button></div>}
  </section>;
}

const Table = ({ rows }: { rows: Delivery[] }) => rows.length ? <div className="panel flush scroll"><table className="table cards"><thead><tr><th>Place</th><th>Needed</th><th>Given to</th><th>Progress</th><th>No</th></tr></thead><tbody>{rows.map((d) => <tr key={d.id} className="go" onClick={() => nav('/deliveries/' + d.id)}><td className="strong"><A to={'/deliveries/' + d.id} onClick={(e) => e.stopPropagation()}>{d.place}</A>{d.kind === 'collect' && <span className="muted small"> collect</span>}</td><td className="nowrap">{due(d)}</td><td>{d.carrier_name}{d.carrier_name && d.works_for !== 'company' && <span className="muted small"> {WORKS_FOR[d.works_for].toLowerCase()}</span>}</td><td><DeliveryBadge d={d} />{!!d.waiting_items && <> <Badge>{d.waiting_items} to hand in</Badge></>}</td><td className="muted">{d.number}{d.order_number && `, ${d.order_number}`}</td></tr>)}</tbody></table></div> : <div className="panel empty"><p>No deliveries here.</p></div>;

export function DeliveryList() {
  const { can } = useStore(), office = can('deliveries.assign'), [tab, setTab] = useState<'live' | 'done' | 'mine'>('live'), l = useLoad<Delivery[]>(office && tab !== 'mine' ? `deliveries${tab === 'done' ? '?show=done' : ''}` : null), [who, setWho] = useState('');
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) l.reload(); }, 60e3); return () => clearInterval(t); }, [l.reload]);
  if (!office && !can('deliveries.do')) return <Collected />;
  if (!office) return <><div className="head"><h1>Your deliveries</h1></div><MyDeliveries /></>;
  return <><div className="head"><h1 className="grow">Deliveries</h1>{can('payments.edit') && <A className="btn" to="/deliveries/collected">Collected items</A>}<A className="btn" to="/deliveries/new?kind=collect">Collect from a supplier</A><A className="btn main-btn" to="/deliveries/new"><Icon n="plus" />New delivery</A></div>
    <Tabs v={tab} set={setTab} opts={[['live', 'Not finished'], ['done', 'Finished'], ...(can('deliveries.do') ? [['mine', 'Given to me'] as ['mine', string]] : [])]} />
    {tab === 'mine' ? <MyDeliveries /> : <Loading of={l}>{() => {
      const all = l.data!, names = [...new Set(all.map((d) => d.carrier_name).filter(Boolean))].sort(), rows = who ? all.filter((d) => d.carrier_name === who) : all, n = (f: (d: Delivery) => boolean) => all.filter(f).length, pins = stops(rows);
      return <>
        {tab === 'live' && all.length > 0 && <div className="figs"><div><span>Not given to anyone</span><b className={n((d) => d.status === 'new') ? 'bad' : ''}>{n((d) => d.status === 'new')}</b></div><div><span>Waiting for a yes</span><b>{n((d) => d.status === 'assigned')}</b></div><div><span>On the way</span><b>{n((d) => d.status === 'on_way' || d.status === 'arrived')}</b></div><div><span>Late</span><b className={n((d) => isLate(d)) ? 'bad' : ''}>{n((d) => isLate(d))}</b></div></div>}
        {names.length > 1 && <div className="row" style={{ marginBottom: 14 }}><select className="in" style={{ width: 'auto' }} aria-label="Given to" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Everyone</option>{names.map((x) => <option key={x}>{x}</option>)}</select></div>}
        <Table rows={rows} />
        {tab === 'live' && pins.length > 0 && <section className="panel"><h2>On the map</h2><StopsMap stops={pins} height={340} /></section>}
      </>;
    }}</Loading>}</>;
}

export function DeliveryPage({ id }: { id: string }) {
  const { can, reload, toast } = useStore(), l = useLoad<Delivery>('deliveries/' + id), [edit, setEdit] = useState(false), office = can('deliveries.assign');
  const say: Record<string, string> = { made: 'Made', assigned: 'Given to', unassigned: 'Taken back', changed: 'Details changed', accepted: 'Accepted', declined: 'Said no', on_way: 'Started the trip', arrived: 'Arrived', done: 'Finished', failed: 'Could not do it', cancelled: 'Cancelled', reopened: 'Opened again', collected: 'Took', 'removed item': 'Removed', 'handed in': 'Handed in at the office' };
  return <Loading of={l}>{() => {
    const d = l.data!, took = (r?: Delivery) => (r ? l.set(r) : l.reload()), spot = [...d.events!].reverse().find((e) => e.lat !== null && (e.what === 'done' || e.what === 'arrived'));
    if (edit) return <Form start={d} done={(r) => { setEdit(false); l.set(r); }} close={() => setEdit(false)} />;
    return <>
      <div className="head"><h1 className="grow">{d.kind === 'deliver' ? 'Deliver to' : 'Collect from'} {d.place} <DeliveryBadge d={d} /></h1>{office && isLive(d.status) && <button className="btn" onClick={() => setEdit(true)}>{d.carrier_name ? 'Change details or person' : 'Choose who does it'}</button>}</div>
      <div className="two"><div>
        <section className="panel stack">
          <div><p className="strong" style={{ fontSize: '1.15rem', color: isLate(d) ? 'var(--red)' : undefined }}>{due(d)}</p>{d.address && <p style={{ whiteSpace: 'pre-line' }}>{d.address}</p>}{d.contact && <p>Ask for <b>{d.contact}</b></p>}</div>
          <PlaceMap w={d} height={280} />
          {d.lat === null && <p className="muted small">The exact place is not marked{d.address ? ', so directions use the address' : ''}.</p>}
          <div className="row"><Directions w={d} big /><Phones d={d} /></div>
          {d.to_collect_cents && <p className="note blue">Collect <b><Rs v={d.to_collect_cents} /></b> there.</p>}{d.notes && <p className="note">{d.notes}</p>}
          <NextStep d={d} done={took} />
        </section>
        <section className="panel"><Items d={d} done={took} /></section>
      </div><div>
        <section className="panel stack"><h2 style={{ margin: 0 }}>{d.number}</h2>{d.order_number && <p>For order {can('orders.view') || d.kind === 'collect' && can('buying.view') ? <A to={`/${d.kind === 'deliver' ? 'orders' : 'buying'}/${d.order_id}`}>{d.order_number}</A> : d.order_number}</p>}{d.parcels && <p>{d.parcels}</p>}{!!d.goods?.length && <ul style={{ margin: 0, paddingLeft: 20 }}>{d.goods.map((g, i) => <li key={i}>{g}</li>)}</ul>}
          {d.carrier_name && <p>With <b>{d.carrier_name}</b>, {WORKS_FOR[d.works_for].toLowerCase()} {d.carrier_phone && <a href={tel(d.carrier_phone)}>{d.carrier_phone}</a>}</p>}{d.received_by && <p>{d.kind === 'deliver' ? 'Received by' : 'Given by'} <b>{d.received_by}</b></p>}{d.result_note && <p className="note">{d.result_note}</p>}</section>
        <section className="panel"><h2>Progress</h2><ol className="track">{d.events!.map((e) => <li key={e.id}><b>{say[e.what] ?? e.what}</b>{e.note && ` ${e.note}`}<br /><span className="muted small">{clock(e.at)}, {e.by_name}{e.lat !== null && <> <a href={`https://www.google.com/maps/search/?api=1&query=${e.lat},${e.lng}`} target="_blank" rel="noopener">where</a></>}</span></li>)}</ol>
          {office && spot && d.lat === null && can(d.customer_id ? 'customers.edit' : 'suppliers.edit') && <Do className="btn sm" act={async () => { await post(`deliveries/${d.id}/keep-spot`); await reload(); toast('Saved as the exact place'); l.reload(); }}>Keep where they stopped as the exact place</Do>}</section>
      </div></div>
    </>;
  }}</Loading>;
}

interface Person { id: string; name: string; phone: string; works_for: WorksFor; owner: boolean; live: number }
export function NewDelivery({ q }: { q: URLSearchParams }) {
  const { boot } = useStore(), oid = q.get('order'), o = useLoad<any>(oid ? 'orders/' + oid : null);
  const make = (order?: any): Delivery => {
    const kind = order ? (order.kind === 'supplier' ? 'collect' : 'deliver') : q.get('kind') === 'collect' || q.get('supplier') ? 'collect' : 'deliver';
    const blank: Delivery = { id: newId(), number: '', kind, order_id: order?.id ?? null, order_number: order?.number, customer_id: null, supplier_id: null, place: '', address: '', lat: null, lng: null, contact: '', phone: '', phone2: '', due_date: order?.due_date ?? null, due_time: null, parcels: '', notes: '', to_collect_cents: null, works_for: 'company', assignee_id: null, carrier_name: '', carrier_phone: '', status: 'new', received_by: '', result_note: '', done_at: null, version: 0 };
    const pid = kind === 'deliver' ? order?.customer_id ?? q.get('customer') : order?.supplier_id ?? q.get('supplier'), p = (kind === 'deliver' ? boot.customers : boot.suppliers).find((x) => x.id === pid);
    return p ? { ...blank, ...placeOf(p, kind) } : blank;
  };
  if (!oid) return <Form start={make()} isNew done={(r) => nav('/deliveries/' + r.id, true)} />;
  return <Loading of={o}>{() => <Form start={make(o.data)} isNew done={(r) => nav('/deliveries/' + r.id, true)} />}</Loading>;
}
const placeOf = (p: any, kind: Delivery['kind']): Partial<Delivery> => ({ customer_id: kind === 'deliver' ? p.id : null, supplier_id: kind === 'collect' ? p.id : null, place: p.name, address: p.address || p.town || '', lat: p.lat ?? null, lng: p.lng ?? null, contact: p.contact, phone: p.phone || p.whatsapp, phone2: p.phone2 || (p.whatsapp !== p.phone && p.phone ? p.whatsapp : '') });

function Form({ start, isNew, done, close }: { start: Delivery; isNew?: boolean; done: (d: Delivery) => void; close?: () => void }) {
  const { boot, reload, can } = useStore(), [d, setD] = useState(start), [dirty, setDirty] = useState(false), up = (x: Partial<Delivery>) => { setD({ ...d, ...x }); setDirty(true); }, people = useLoad<Person[]>('delivery-people');
  const [keep, setKeep] = useState(false), [other, setOther] = useState(!start.assignee_id && !!start.carrier_name), party = d.kind === 'deliver' ? boot.customers.find((c) => c.id === d.customer_id) : boot.suppliers.find((s) => s.id === d.supplier_id);
  useUnsaved(dirty);
  const moved = d.lat !== null && !!party && (party.lat !== d.lat || party.lng !== d.lng), mayKeep = can(d.kind === 'deliver' ? 'customers.edit' : 'suppliers.edit');
  const pick = (list: { id: string }[], pid: string) => { const p = list.find((x) => x.id === pid); if (p) up(placeOf(p, d.kind)); };
  return <>
    <div className="head"><h1 className="grow">{isNew ? (d.kind === 'deliver' ? 'New delivery' : 'Collect from a supplier') : d.number}{d.order_number && <span className="muted" style={{ fontWeight: 500, fontSize: '1rem' }}> for {d.order_number}</span>}</h1>{close && <button className="btn" onClick={() => { unsaved.on = false; close(); }}>Back without saving</button>}</div>
    <section className="panel stack"><h2 style={{ margin: 0 }}>Who does it</h2>
      <Loading of={people}>{() => <>
        <div className="people">{people.data!.map((p) => <button type="button" key={p.id} aria-pressed={!other && d.assignee_id === p.id} className={'chip' + (!other && d.assignee_id === p.id ? ' on' : '')} onClick={() => { setOther(false); up({ assignee_id: p.id, carrier_name: p.name, carrier_phone: p.phone, works_for: p.works_for }); }}>{p.name}<small>{p.owner ? 'Owner' : WORKS_FOR[p.works_for]}{p.live > 0 && `, ${p.live} to do`}</small></button>)}
          <button type="button" aria-pressed={other} className={'chip' + (other ? ' on' : '')} onClick={() => { setOther(true); up({ assignee_id: null, carrier_name: '', carrier_phone: '', works_for: 'third' }); }}>Someone without a sign-in</button>
          <button type="button" aria-pressed={!other && !d.assignee_id} className={'chip' + (!other && !d.assignee_id ? ' on' : '')} onClick={() => { setOther(false); up({ assignee_id: null, carrier_name: '', carrier_phone: '', works_for: 'company' }); }}>Decide later</button></div>
        {!people.data!.some((p) => !p.owner) && <p className="muted small">To let a delivery person see their deliveries on their own phone, give them a sign-in in Settings, People.</p>}
        {other && <><div className="cols"><F label="Name of the person or company"><Text v={d.carrier_name} set={(carrier_name) => up({ carrier_name })} /></F><F label="Their phone"><Text v={d.carrier_phone} set={(carrier_phone) => up({ carrier_phone })} inputMode="tel" /></F><F label="Kind of person"><select className="in" value={d.works_for} onChange={(e) => up({ works_for: e.target.value as WorksFor })}>{Object.entries(WORKS_FOR).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></F></div><p className="muted small">They have no screen of their own, so the office marks the progress for them.</p></>}
      </>}</Loading>
    </section>
    <section className="panel stack"><h2 style={{ margin: 0 }}>Where and when</h2>
      {isNew && !d.order_id && <F label={d.kind === 'deliver' ? 'Customer' : 'Supplier'}>{d.kind === 'deliver' ? <CustomerPick id={d.customer_id} set={(x) => pick(boot.customers, x)} /> : <select className="in" value={d.supplier_id ?? ''} onChange={(e) => pick(boot.suppliers, e.target.value)}><option value="">Choose</option>{boot.suppliers.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</F>}
      <div className="cols"><F label="Date"><Text type="date" v={d.due_date ?? ''} set={(x) => up({ due_date: x || null })} /></F><F label="Before what time" hint="Leave empty for any time that day"><Text type="time" v={d.due_time ?? ''} set={(x) => up({ due_time: x || null })} disabled={!d.due_date} /></F><F label="Place name"><Text v={d.place} set={(place) => up({ place })} /></F><F label="Person to ask for"><Text v={d.contact} set={(contact) => up({ contact })} /></F><F label="Phone"><Text v={d.phone} set={(phone) => up({ phone })} inputMode="tel" /></F><F label="Second phone"><Text v={d.phone2} set={(phone2) => up({ phone2 })} inputMode="tel" /></F></div>
      <F label="Address"><textarea className="in" value={d.address} onChange={(e) => up({ address: e.target.value })} /></F>
      <div className="f" role="group" aria-label="Exact place"><b className="small">Exact place</b><PlacePicker key={d.customer_id ?? d.supplier_id ?? ''} v={d.lat === null ? null : { lat: d.lat, lng: d.lng! }} set={(p) => up({ lat: p?.lat ?? null, lng: p?.lng ?? null })} address={d.address} place={d.place} /></div>
      {moved && mayKeep && <Check on={keep} set={setKeep}>Keep this place for {party!.name} from now on</Check>}
    </section>
    <section className="panel cols"><F label="Parcels" hint="For example, 3 boxes"><Text v={d.parcels} set={(parcels) => up({ parcels })} /></F>{d.kind === 'deliver' && <F label="Money to collect there (Rs)"><MoneyIn v={d.to_collect_cents} set={(to_collect_cents) => up({ to_collect_cents })} /></F>}<F label="Message for the delivery person"><Text v={d.notes} set={(notes) => up({ notes })} /></F></section>
    <div className="bar"><span className="grow" /><Do className="btn main-btn" done="Delivery saved" act={async () => {
      if (!d.customer_id && !d.supplier_id) throw new Error(d.kind === 'deliver' ? 'Choose the customer first' : 'Choose the supplier first');
      if (other && !d.carrier_name.trim()) throw new Error('Type the name of who does it');
      if (isBad(d.to_collect_cents)) throw new Error('Correct the box marked red');
      const r = await put<Delivery>('deliveries/' + d.id, { ...d, version: isNew ? undefined : d.version, to_collect_cents: d.to_collect_cents || null, keep_place: keep && moved && mayKeep });
      setDirty(false); unsaved.on = false; if (keep) await reload(); done(r);
    }}>Save delivery</Do></div>
  </>;
}

/** Everything taken on deliveries that the office does not have yet. */
export function Collected() {
  const l = useLoad<(DeliveryItem & { delivery_id: string; delivery_number: string; place: string })[]>('delivery-items/waiting');
  return <><div className="head"><h1>Collected on deliveries</h1></div><p className="muted" style={{ marginBottom: 14 }}>Press "I have it" when it is in your hand. Cash and cheques then count as a payment from the customer.</p>
    <Loading of={l}>{() => l.data!.length ? [...new Set(l.data!.map((i) => i.by_name))].map((who) => { const x = l.data!.filter((i) => i.by_name === who); return <section key={who} className="panel flush scroll"><h2>{who} <span className="muted small">&nbsp;Rs {formatMoney(x.reduce((a, i) => a + (i.amount_cents ?? 0), 0))}</span></h2><table className="table cards"><tbody>{x.map((i) => <tr key={i.id}><td className="strong"><A to={'/deliveries/' + i.delivery_id}>{i.place}</A></td><td>{itemText(i)}</td><td className="nowrap muted">{clock(i.at)}</td><td><Do className="btn sm" done="Taken in" act={async () => { await post(`delivery-items/${i.id}/receive`); await l.reload(); }}>I have it</Do></td></tr>)}</tbody></table></section>; }) : <div className="panel empty"><p>Nothing is waiting to be handed in.</p></div>}</Loading></>;
}

/** On an order: where its delivery has got to, or a button to arrange one. */
export function OrderDeliveries({ order }: { order: { id: string; status: string; kind: string } }) {
  const { can } = useStore(), l = useLoad<Delivery[]>(`orders/${order.id}/deliveries`), closed = ['cancelled', 'delivered', 'received'].includes(order.status);
  if (!l.data || (!l.data.length && (closed || !can('deliveries.assign')))) return null;
  return <section className="panel"><h2>{order.kind === 'supplier' ? 'Collecting the goods' : 'Delivery'}</h2>{l.data.map((d) => <p key={d.id} className="row" style={{ marginBottom: 8 }}>{can('deliveries.assign') ? <A to={'/deliveries/' + d.id}>{d.number}</A> : d.number}<span>{d.carrier_name || 'Nobody yet'}</span><span className="muted">{due(d)}</span><DeliveryBadge d={d} /></p>)}
    {can('deliveries.assign') && !closed && !l.data.some((d) => isLive(d.status)) && <A className="btn" to={'/deliveries/new?order=' + order.id}><Icon n="truck" />{order.kind === 'supplier' ? 'Send someone to collect' : 'Arrange delivery'}</A>}</section>;
}
