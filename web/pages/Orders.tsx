import { useEffect, useMemo, useState } from 'react';
import { formatQty, found, niceDate, summarise, today } from '../../shared/calc';
import type { Cell, Order, PriceRow, Product, Sheet } from '../../shared/types';
import { get, newId, post, put } from '../api';
import { orderDoc, unitTotals } from '../docs';
import { Pic, PicZoom, ProductPick } from '../Picture';
import { Share } from '../Share';
import { OrderDeliveries } from './Deliveries';
import { cellOf, type Mode, SheetGrid, SheetSummary } from '../SheetGrid';
import { A, Loading, nav, unsaved, useList, useLoad, useRoute, useStore, useUnsaved } from '../store';
import { blankCustomer, Check, CustomerPick, Do, F, Icon, Modal, OrderBadge, Seg, Text } from '../ui';

export function OrderList({ kind }: { kind: 'customer' | 'supplier' }) {
  const { q } = useRoute(), [find, setFind] = useState(''), [show, setShow] = useState(q.get('show') ?? 'active'), { can } = useStore(), unfinished = ['active', 'open', 'checked', 'billed', 'sent'].includes(show),
    l = useList(`orders?kind=${kind}${unfinished ? '&open=1' : ''}`, find.trim().length > 1 || show === 'cancelled', unfinished ? Infinity : 100);
  const base = kind === 'customer' ? '/orders' : '/buying', now = today(), buy = kind === 'supplier';
  const active = buy ? ['open', 'sent'] : ['open', 'checked', 'billed'];
  const rows = (l.data ?? []).filter((o) => (show === 'all' || (show === 'active' ? active.includes(o.status) : o.status === show)) && `${o.number} ${o.party_name} ${o.town}`.toLowerCase().includes(find.toLowerCase()));
  return <>
    <div className="head"><h1 className="grow">{buy ? 'Buying orders' : 'Orders'}</h1>{can(buy ? 'buying.edit' : 'orders.edit') && <A to={base + '/new'} className="btn main-btn"><Icon n="plus" />{buy ? 'New buying order' : 'New order'}</A>}</div>
    <div className="row" style={{ marginBottom: 14 }}><div style={{ width: 260 }}><Text v={find} set={setFind} placeholder={buy ? 'Find supplier or number' : 'Find shop or number'} aria-label="Find" /></div>
      <select className="in" style={{ width: 'auto' }} aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}><option value="active">Not finished</option>{buy ? <><option value="open">Not sent</option><option value="sent">Sent</option><option value="received">Received</option></> : <><option value="open">To check</option><option value="checked">To bill</option><option value="billed">To deliver</option><option value="delivered">Delivered</option></>}<option value="cancelled">Cancelled</option><option value="all">All</option></select></div>
    <Loading of={l}>{() => rows.length ? <div className="panel flush scroll"><table className="table cards"><thead><tr><th>Order</th><th>{buy ? 'Supplier' : 'Customer'}</th><th>Sheets</th><th className="num">Dozens</th><th>Date</th><th>Needed by</th><th>Stage</th></tr></thead>
      <tbody>{rows.map((o) => <tr key={o.id} className="go" onClick={() => nav(`${base}/${o.id}`)}><td><A to={`${base}/${o.id}`} onClick={(e) => e.stopPropagation()}>{o.number}</A></td><td className="strong">{o.party_name}{o.town && <span className="muted small"> {o.town}</span>}</td><td>{o.sheets}</td><td className="num">{formatQty(o.pcs, 12)}</td><td className="nowrap">{niceDate(o.date)}</td><td className={'nowrap' + (o.due_date && o.due_date <= now && active.includes(o.status) ? ' bad strong' : '')}>{niceDate(o.due_date)}</td><td><OrderBadge s={o.status} kind={kind} /></td></tr>)}</tbody></table>{l.older}</div>
      : <div className="panel empty"><p>{l.data!.length ? 'No orders match.' : buy ? 'No buying orders yet. Make one with the same sheet and send it to the factory on WhatsApp.' : 'No orders yet. Take the first one on the order sheet.'}</p>{!l.data!.length && can(buy ? 'buying.edit' : 'orders.edit') && <A to={base + '/new'} className="btn main-btn">{buy ? 'New buying order' : 'New order'}</A>}</div>}</Loading>
  </>;
}

const DRAFT = 'order-draft-';
export function OrderPage({ id, kind, customer }: { id: string; kind: 'customer' | 'supplier'; customer: string | null }) {
  const l = useLoad<Order>(id === 'new' ? null : 'orders/' + id);
  const [fresh] = useState<Order | null>(() => {
    if (id !== 'new') return null;
    const blank: Order = { id: newId(), number: '', kind, customer_id: kind === 'customer' ? customer : null, supplier_id: kind === 'supplier' ? customer : null, party_name: '', date: today(), due_date: null, status: 'open', notes: '', version: 0, sheets: [] };
    try { const d = JSON.parse(localStorage.getItem(DRAFT + kind) ?? ''); if (!customer && d.sheets.length) return { ...d, restored: true }; } catch { /* no draft kept */ }
    return blank;
  });
  if (fresh) return <Editor start={fresh} isNew />;
  return <Loading of={l}>{() => <Editor key={l.data!.version} start={l.data!} replace={l.set} />}</Loading>;
}

const priceOf = (rows: PriceRow[] | undefined, rg: string, cg: string) => rows?.find((p) => p.rg === rg && p.cg === cg)?.price ?? null;

function Editor({ start, isNew, replace }: { start: Order; isNew?: boolean; replace?: (o: Order) => void }) {
  const { boot, toast, can } = useStore(), [o, setO] = useState(start), [dirty, setDirty] = useState(false), buy = o.kind === 'supplier', base = buy ? '/buying/' : '/orders/';
  const [at, setAt] = useState(o.sheets[0]?.id ?? ''), [adding, setAdding] = useState(false), [skip, setSkip] = useState<string[]>([]), [special, setSpecial] = useState<any[]>([]), [stock, setStock] = useState<any[]>([]);
  const may = { edit: can(buy ? 'buying.edit' : 'orders.edit'), check: can(buy ? 'buying.edit' : 'orders.check') };
  const closed = ['delivered', 'cancelled'].includes(o.status) || (!may.edit && !may.check), canCheck = !isNew && !closed && may.check && (buy ? o.status !== 'open' : true);
  const [mode, setMode] = useState<Mode>(closed || (o.status === 'billed') ? 'view' : isNew || !may.check || (buy && o.status === 'open') ? 'order' : 'check');
  useUnsaved(dirty);
  useEffect(() => { if (can('stock.view')) get('stock').then(setStock, () => {}); }, []);
  useEffect(() => { if (o.customer_id && can('prices.view')) get(`customers/${o.customer_id}/prices`).then(setSpecial, () => {}); else setSpecial([]); }, [o.customer_id]);
  const change = (c: Partial<Order>) => { const n = { ...o, ...c }; setO(n); setDirty(true); if (isNew) localStorage.setItem(DRAFT + o.kind, JSON.stringify(n)); };
  const setSheet = (sid: string, c: Partial<Sheet>) => change({ sheets: o.sheets.map((s) => (s.id === sid ? { ...s, ...c } : s)) });
  const sheet = o.sheets.find((s) => s.id === at) ?? o.sheets[0], product = boot.products.find((p) => p.id === sheet?.product_id), pictured = o.sheets.map((s) => boot.products.find((p) => p.id === s.product_id)), anyPic = pictured.some((p) => p?.picture);
  const add = (p: Product) => {
    const u = boot.units.find((x) => x.key === p.unit_key) ?? boot.units[0], had = o.sheets.find((s) => s.product_id === p.id && !s.invoice_id);
    if (had) { setAt(had.id); setAdding(false); return; }
    const s: Sheet = { id: newId(), product_id: p.id, title: p.name, layout: p.layout, unit_label: u.label, unit_pcs: u.pcs, cells: [] };
    change({ sheets: [...o.sheets, s] }); setAt(s.id); setAdding(false); if (mode !== 'order') setMode('order');
  };
  // Stores staff do not see the customer list, only the name on the order.
  const party = buy ? boot.suppliers.find((s) => s.id === o.supplier_id) : boot.customers.find((c) => c.id === o.customer_id) ?? (o.customer_id && !can('customers.view') ? { ...blankCustomer(o.party_name), id: o.customer_id } : undefined);
  const bad = o.sheets.some((s) => s.cells.some((c) => Number.isNaN(c.o) || Number.isNaN(c.s as number)));
  // Changing what was ordered after checking means it has to be checked again.
  const save = async (status = !buy && mode === 'order' && o.status === 'checked' ? 'open' : o.status, then?: (o: Order) => void) => {
    if (!party) throw new Error(buy ? 'Choose the supplier first' : 'Choose the customer first');
    if (bad) throw new Error('A box marked red is not a whole number of pieces. Correct it first.');
    const r = await put<Order>('orders/' + o.id, { ...o, version: isNew ? undefined : o.version, status });
    setDirty(false); unsaved.on = false;
    if (isNew) localStorage.removeItem(DRAFT + o.kind);
    if (then) return then(r);
    if (isNew) nav(base + r.id, true); else replace!(r);
  };
  const step = async (status: string) => replace!(await post<Order>(`orders/${o.id}/status`, { status }));
  const stockOf = (s: Sheet) => { const p = boot.products.find((x) => x.id === s.product_id); return p?.track_stock ? (r: string, c: string) => stock.find((x) => x.product_id === s.product_id && x.r === r && x.c === c)?.pcs ?? 0 : null; };
  const inStock = sheet && !sheet.invoice_id && mode !== 'view' ? stockOf(sheet) : null;
  const fill = async () => {
    const w = await get<any[]>('orders/waiting'), mine = boot.products.filter((p) => p.active && (p.supplier_id === o.supplier_id || !p.supplier_id)), sheets = [...o.sheets];
    for (const p of mine) {
      const u = boot.units.find((x) => x.key === p.unit_key) ?? boot.units[0], have = (r: string, c: string) => (p.track_stock ? Math.max(0, stock.find((x) => x.product_id === p.id && x.r === r && x.c === c)?.pcs ?? 0) : 0);
      const cells: Cell[] = w.filter((x) => x.product_id === p.id && p.layout.rows.some((r) => r.id === x.r) && p.layout.cols.some((c) => c.id === x.c)).map((x) => ({ r: x.r, c: x.c, o: Math.max(0, x.pcs - have(x.r, x.c)), s: null })).filter((x) => x.o > 0);
      if (!cells.length) continue;
      const i = sheets.findIndex((s) => s.product_id === p.id);
      if (i >= 0) sheets[i] = { ...sheets[i], cells: [...sheets[i].cells.filter((c) => !cells.some((x) => x.r === c.r && x.c === c.c)), ...cells] };
      else sheets.push({ id: newId(), product_id: p.id, title: p.name, layout: p.layout, unit_label: u.label, unit_pcs: u.pcs, cells });
    }
    if (sheets.length === o.sheets.length && !sheets.some((s, i) => s !== o.sheets[i])) return toast('Nothing is waiting that you do not already have');
    change({ sheets }); setAt(sheets[0].id);
  };
  const missing = o.sheets.flatMap((s) => s.cells.filter((c) => c.s !== null && c.s < c.o).map((c) => ({ s, c })));
  const backorder = () => {
    const sheets = o.sheets.map((s) => ({ id: newId(), product_id: s.product_id, title: s.title, layout: s.layout, unit_label: s.unit_label, unit_pcs: s.unit_pcs, cells: s.cells.filter((c) => c.s !== null && c.s < c.o).map((c) => ({ r: c.r, c: c.c, o: c.o - c.s!, s: null })) })).filter((s) => s.cells.length);
    localStorage.setItem(DRAFT + 'customer', JSON.stringify({ ...o, id: newId(), number: '', date: today(), due_date: null, status: 'open', version: 0, notes: `Balance of ${o.number}`, sheets }));
    nav('/orders/new');
  };
  const stillToCome = () => {
    const sheets = o.sheets.map((s) => ({ ...s, id: newId(), cells: s.cells.filter((c) => c.s !== null && c.s < c.o).map((c) => ({ r: c.r, c: c.c, o: c.o - c.s!, s: null })) })).filter((s) => s.cells.length);
    localStorage.setItem(DRAFT + 'supplier', JSON.stringify({ ...o, id: newId(), number: '', date: today(), due_date: null, status: 'open', version: 0, notes: `Balance of ${o.number}`, sheets }));
    nav('/buying/new');
  };
  const toBill = o.sheets.filter((s) => !s.invoice_id && s.cells.some((c) => found(c) > 0)), pick = toBill.filter((s) => !skip.includes(s.id));
  const goBill = (r: Order) => nav(`/bills/new?order=${r.id}&sheets=${pick.map((s) => s.id).join(',')}`);
  const unchecked = o.sheets.reduce((a, s) => a + s.cells.filter((c) => c.o > 0 && c.s === null).length, 0);
  const total = useMemo(() => unitTotals(o.sheets.flatMap((s) => s.cells.filter((c) => !Number.isNaN(c.o) && !Number.isNaN(c.s as number)).map((c) => ({ unit_label: s.unit_label, unit_pcs: s.unit_pcs, pcs: mode === 'order' ? c.o : found(c) })))), [o.sheets, mode]);
  const stages: [string, string][] = buy ? [['open', 'Fill the sheet'], ['sent', 'Send to supplier'], ['received', 'Receive goods']] : [['open', 'Take order'], ['checked', 'Check items'], ['billed', 'Make bill'], ['delivered', 'Deliver']];
  const n = o.status === 'cancelled' ? -1 : isNew ? 0 : buy ? ['open', 'sent', 'received'].indexOf(o.status) + 1 : ['open', 'checked', 'billed', 'delivered'].indexOf(o.status) + 1;
  const locked = !!sheet?.invoice_id;

  return <>
    <div className="head"><h1 className="grow">{isNew ? (buy ? 'New buying order' : 'New order') : <>{o.number} <OrderBadge s={o.status} kind={o.kind} /></>}</h1>
      {!isNew && !['delivered', 'cancelled', 'received'].includes(o.status) && !o.sheets.some((s) => s.invoice_id) && can(buy ? 'buying.edit' : 'orders.cancel') && <Do className="btn danger" ask={`Cancel ${o.number}?`} act={() => step('cancelled')}>Cancel order</Do>}
      {o.status === 'cancelled' && can(buy ? 'buying.edit' : 'orders.cancel') && <Do act={() => step('open')}>Reopen order</Do>}
    </div>
    {n >= 0 && <ol className="steps">{stages.map(([k, t], i) => <li key={k} className={i < n ? 'done' : i === n ? 'now' : ''} aria-current={i === n ? 'step' : undefined}><i>{i < n ? '✓' : i + 1}</i>{t}</li>)}</ol>}
    {isNew && (start as any).restored && !dirty && <p className="note blue row" style={{ marginBottom: 16 }}><span style={{ flex: 1 }}>This is the order you had not saved yet.</span><button className="link" onClick={() => { localStorage.removeItem(DRAFT + o.kind); location.reload(); }}>Start an empty one</button></p>}
    <div className="panel cols">
      <F label={buy ? 'Supplier' : 'Dealer name'}>{buy ? <select className="in" value={o.supplier_id ?? ''} disabled={closed} onChange={(e) => change({ supplier_id: e.target.value || null })}><option value="">Choose</option>{boot.suppliers.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select> : !can('customers.view') ? <div className="in" style={{ background: 'var(--soft)' }}>{o.party_name}</div> : <CustomerPick id={o.customer_id} set={(customer_id) => change({ customer_id })} disabled={closed || !may.edit || o.sheets.some((s) => s.invoice_id)} />}</F>
      <F label="Date"><Text type="date" v={o.date} set={(date) => change({ date })} disabled={closed || !may.edit} /></F>
      <F label="Needed by"><Text type="date" v={o.due_date ?? ''} set={(d) => change({ due_date: d || null })} disabled={closed || !may.edit} /></F>
      <F label="Notes"><Text v={o.notes} set={(notes) => change({ notes })} disabled={closed || !may.edit} /></F>
    </div>
    {buy && !boot.suppliers.length && <p className="note" style={{ marginBottom: 16 }}>Add the supplier first. <A to="/suppliers">Go to Suppliers</A></p>}

    <div className="row" style={{ marginBottom: 14 }}>
      <div className="chips" style={{ flex: 1 }}>
        {o.sheets.map((s, i) => { const t = summarise(s.layout, s.cells.filter((c) => !Number.isNaN(c.o) && !Number.isNaN(c.s as number)), mode === 'order' ? (c) => c.o : found).total; return <button key={s.id} className={'chip' + (s.id === sheet?.id ? ' on' : '') + (t ? ' has' : '') + (anyPic ? ' withpic' : '')} onClick={() => setAt(s.id)}>{anyPic && <Pic p={pictured[i]} side={34} />}{s.title}{t > 0 && <small>{formatQty(t, s.unit_pcs)} {s.unit_label}</small>}{s.invoice_id && ' ✓'}</button>; })}
        {!closed && may.edit && o.status !== 'received' && (o.sheets.length ? <button className="chip" onClick={() => setAdding(true)}>+ Add sheet</button> : <ProductPick list={boot.products.filter((p) => p.active)} pick={add} />)}
      </div>
      {canCheck && may.edit && o.status !== 'billed' && <Seg label="Sheet view" v={mode} set={setMode} opts={[['order', buy ? 'Ordered' : 'Order'], ['check', buy ? 'Received' : 'Check items']]} />}
    </div>
    {!o.sheets.length && <p className="note blue">Choose a sheet above to start{buy ? <>, or <Do className="link" act={fill}>fill it from customer orders that are waiting</Do></> : ''}.</p>}
    {adding && <Modal title="Add a sheet" close={() => setAdding(false)}><ProductPick list={boot.products.filter((p) => p.active)} pick={add} /></Modal>}

    {sheet && <section className="panel">
      <div className="row" style={{ marginBottom: 14 }}>
        <PicZoom key={sheet.product_id} p={product} side={72} />
        {locked ? <p style={{ flex: 1 }}>Billed on {can('bills.view') ? <A to={'/bills/' + sheet.invoice_id}>{sheet.invoice_number}</A> : sheet.invoice_number}</p> : <>
          {mode !== 'view' && may.edit && <Seg label="Count in" v={sheet.unit_label} set={(k) => { const u = boot.units.find((x) => x.label === k)!; setSheet(sheet.id, { unit_label: u.label, unit_pcs: u.pcs }); }} opts={[...new Map([...boot.units.map((u) => [u.label, u.label] as [string, string]), [sheet.unit_label, sheet.unit_label] as [string, string]])]} />}
          {mode === 'check' && <><button className="btn" onClick={() => setSheet(sheet.id, { cells: sheet.cells.map((c) => (c.o > 0 && c.s === null ? { ...c, s: c.o } : c)) })}>{sheet.cells.some((c) => c.s !== null) ? 'All the rest are here' : 'All are here'}</button><span className="muted small">Tap a number when it is all there, or type how many you have.</span></>}
          {mode === 'order' && <span className="muted small">Half dozen: 5.5. Dozens and pieces: 5+3.</span>}
          {mode === 'order' && !closed && <button className="link" style={{ marginLeft: 'auto' }} onClick={() => { if (!sheet.cells.length || confirm(`Remove the ${sheet.title} sheet from this order?`)) { change({ sheets: o.sheets.filter((s) => s !== sheet) }); setAt(''); } }}>Remove sheet</button>}
        </>}
      </div>
      <SheetGrid key={sheet.id + mode + sheet.unit_label} title={sheet.title} layout={sheet.layout} cells={sheet.cells} unit={sheet.unit_pcs} mode={locked || closed ? 'view' : mode} set={(cells) => setSheet(sheet.id, { cells })} setLayout={(layout) => setSheet(sheet.id, { layout })}
        hint={inStock ? (r, c) => { if (sheet.layout.rows.find((x) => x.id === r)?.blank) return null; const have = inStock(r, c), want = cellOf(sheet.cells, r, c)?.o ?? 0; return have || want ? { text: `${formatQty(have, sheet.unit_pcs)} in`, bad: !buy && want > have } : null; } : undefined} />
      <SheetSummary title={sheet.title} layout={sheet.layout} cells={mode === 'order' && !locked ? sheet.cells.map((c) => ({ ...c, s: null })) : sheet.cells} unit={sheet.unit_pcs} unitLabel={sheet.unit_label}
        rate={buy || !can('prices.view') ? undefined : (rg, cg) => special.find((p) => p.product_id === sheet.product_id && p.rg === rg && p.cg === cg)?.price ?? priceOf(product?.prices, rg, cg)} />
    </section>}

    {missing.length > 0 && !buy && <section className="panel"><h2>Not available</h2><p>{missing.map(({ s, c }) => `${s.title} ${s.layout.rows.find((r) => r.id === c.r)?.label} ${s.layout.cols.find((r) => r.id === c.c)?.label}: ${formatQty(c.o - c.s!, s.unit_pcs)} ${s.unit_label}`).join('; ')}</p>{!dirty && may.edit && <p style={{ marginTop: 10 }}><button className="btn sm" onClick={backorder}>Make a new order for these</button></p>}</section>}
    {missing.length > 0 && buy && o.status === 'received' && <section className="panel"><h2>Did not arrive</h2><p>{missing.map(({ s, c }) => `${s.title} ${s.layout.rows.find((r) => r.id === c.r)?.label} ${s.layout.cols.find((r) => r.id === c.c)?.label}: ${formatQty(c.o - c.s!, s.unit_pcs)} ${s.unit_label}`).join('; ')}. Only what really came was added to the stock.</p>{!dirty && may.edit && <p style={{ marginTop: 10 }}><button className="btn sm" onClick={stillToCome}>Make a new buying order for these</button></p>}</section>}
    {!!sheet && !!product?.track_stock && !closed && sheet.cells.some((c) => (c.o > 0 || !!c.s) && sheet.layout.rows.find((r) => r.id === c.r)?.blank) && <p className="note" style={{ marginBottom: 16 }}>The row you wrote in by hand is not in the stock count. To count it, add it as a row on the {sheet.title} sheet in Products.</p>}
    {!isNew && !dirty && party && <section className="panel"><h2>{buy ? 'Send this order sheet' : 'Print or send this order sheet'}</h2><Share kind="sheet" doc={() => orderDoc(o, boot.company, party)} phone={party.whatsapp || party.phone} email={party.email} message={buy ? `Order ${o.number} from ${boot.company.name}, ${total}.` : `Your order ${o.number} with ${boot.company.name}, ${total}.`} />
      {buy && may.edit && o.status === 'open' && <p style={{ marginTop: 12 }}><Do act={() => step('sent')}>I have sent it</Do></p>}</section>}
    {!buy && !dirty && !isNew && toBill.length > 1 && o.status === 'checked' && can('bills.edit') && <section className="panel"><h2>Sheets to put on this bill</h2><p className="muted" style={{ marginBottom: 6 }}>Untick a sheet to bill it separately.</p>{toBill.map((s) => <Check key={s.id} on={!skip.includes(s.id)} set={(v) => setSkip(v ? skip.filter((x) => x !== s.id) : [...skip, s.id])}>{s.title}</Check>)}</section>}

    {!isNew && !dirty && <OrderDeliveries order={o} />}
    {(!closed || (!buy && !['delivered', 'cancelled'].includes(o.status) && can('bills.edit', 'deliveries.assign'))) && <div className="bar"><b>{total || 'Nothing filled in yet'}</b><span className="grow" />
      {dirty && <span className="muted small">Not saved</span>}
      {(dirty || isNew) && <Do className={'btn' + (isNew || mode === 'order' ? ' main-btn' : '')} disabled={closed} done="Order saved" act={() => save()}>Save order</Do>}
      {!buy && !isNew && mode === 'check' && o.status === 'open' && <Do className="btn main-btn" ask={unchecked ? `${unchecked} ${unchecked === 1 ? 'box is' : 'boxes are'} not checked. They will be billed as ordered. Continue?` : undefined} act={() => save('checked')}>Checking finished</Do>}
      {!buy && o.status === 'checked' && toBill.length > 0 && can('bills.edit') && <Do className="btn main-btn" disabled={!pick.length} act={async () => (dirty ? save('checked', goBill) : goBill(o))}>Make bill</Do>}
      {!buy && !dirty && o.status === 'billed' && can('deliveries.assign') && <Do className="btn main-btn" done="Marked as delivered" act={() => step('delivered')}>Delivered</Do>}
      {buy && isNew && o.sheets.length > 0 && <Do act={fill}>Fill from waiting orders</Do>}
      {buy && !isNew && mode === 'check' && o.status !== 'open' && <Do className="btn main-btn" done="Goods received" ask={unchecked ? `${unchecked} ${unchecked === 1 ? 'box is' : 'boxes are'} not checked. They will be received as ordered. Continue?` : undefined} act={() => save('received')}>{o.status === 'received' ? 'Save received goods' : 'Goods received'}</Do>}
    </div>}
    {buy && o.status === 'received' && can('suppliers.money') && <p><A to={`/suppliers/${o.supplier_id}`}>Enter the supplier's bill for these goods</A></p>}
  </>;
}
