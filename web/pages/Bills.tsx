import { useEffect, useMemo, useState } from 'react';
import { addDays, calcInvoice, formatMoney, formatPercent, formatQty, found, groupLabel, lineRate, niceDate, summarise, today, usualDiscount } from '../../shared/calc';
import type { Cell, Customer, DiscountShow, Invoice, InvoiceVersion, Line, Order, OwnPrice, Sheet } from '../../shared/types';
import { get, newId, post, put } from '../api';
import { billDoc, methodName, unitTotals } from '../docs';
import { print } from '../device';
import { SheetGrid } from '../SheetGrid';
import { boxLabel, oneSize, SizesPicker } from '../Boxes';
import { Preview, Share, useCopies, usePaper } from '../Share';
import { A, Loading, nav, unsaved, useList, useLoad, useStore, useUnsaved } from '../store';
import { Badge, billState, Check, Combo, CustomerPick, Do, F, Icon, isBad, Modal, MoneyIn, PercentIn, QtyIn, Seg, Text } from '../ui';
import { ChequeBadge, History, PaymentForm } from './Money';
import { CustomerForm } from './Parties';
import { BillProfit } from './Profit';

export function BillList() {
  const [find, setFind] = useState(''), [show, setShow] = useState('all'), l = useList('invoices', find.trim().length > 1 || show === 'void'), now = today(), { can } = useStore();
  const rows = (l.data ?? []).filter((i) => `${i.number} ${i.customer_name} ${i.town}`.toLowerCase().includes(find.toLowerCase()) && (show === 'all' ? true : show === 'void' ? i.void : show === 'owed' ? !i.void && i.paid_cents < i.total_cents : !i.void && i.paid_cents < i.total_cents && i.due_date && i.due_date < now));
  const live = rows.filter((i) => !i.void);
  return <>
    <div className="head"><h1 className="grow">Bills</h1>{can('bills.edit') && <A to="/bills/new" className="btn main-btn"><Icon n="plus" />New bill</A>}</div>
    <div className="row" style={{ marginBottom: 14 }}><div style={{ width: 260 }}><Text v={find} set={setFind} placeholder="Find shop or number" aria-label="Find" /></div><select className="in" style={{ width: 'auto' }} aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}><option value="all">All bills</option><option value="owed">Not fully paid</option><option value="late">Overdue</option><option value="void">Cancelled</option></select></div>
    <Loading of={l}>{() => rows.length ? <div className="panel flush scroll"><table className="table cards"><thead><tr><th>Bill</th><th>Customer</th><th>Date</th><th className="num">Total</th><th className="num">Left to pay</th><th>Status</th></tr></thead>
      <tbody>{rows.map((i) => { const [t, c] = billState(i, now); return <tr key={i.id} className={'go' + (i.void ? ' off' : '')} onClick={() => nav('/bills/' + i.id)}><td><A to={'/bills/' + i.id} onClick={(e) => e.stopPropagation()}>{i.number}</A> <span className="muted small">{i.title}</span></td><td className="strong">{i.customer_name}{i.town && <span className="muted small"> {i.town}</span>}</td><td className="nowrap">{niceDate(i.date)}</td><td className="num">{formatMoney(i.total_cents)}</td><td className="num" data-l="Left">{i.void ? '' : formatMoney(i.total_cents - i.paid_cents)}</td><td><Badge c={c}>{t}</Badge></td></tr>; })}</tbody>
      <tfoot><tr><td colSpan={3}>{live.length} {live.length === 1 ? 'bill' : 'bills'}</td><td className="num">{formatMoney(live.reduce((a, i) => a + i.total_cents, 0))}</td><td className="num" data-l="Left">{formatMoney(live.reduce((a, i) => a + i.total_cents - i.paid_cents, 0))}</td><td /></tr></tfoot></table>{l.older}</div>
      : <div className="panel empty"><p>{l.data!.length ? 'No bills match.' : 'No bills yet. Take an order first and turn it into a bill, or write a bill directly.'}</p></div>}</Loading>
  </>;
}

export function BillPage({ id }: { id: string }) {
  const l = useLoad<BillData>('invoices/' + id);
  return <Loading of={l}>{() => <BillView key={l.data!.version} i={l.data!} l={l} />}</Loading>;
}
type BillData = Invoice & { customer_balance: number | null; order_number: string | null; paid_cents: number };
function BillView({ i, l }: { i: BillData; l: { reload: () => void; set: (d: BillData) => void } }) {
  const { boot, can } = useStore(), id = i.id, [pay, setPay] = useState<false | 'cash' | 'return'>(false), log = useLoad<any[]>(`activity?ref=${id}`), copies = useCopies();
  const olds = useLoad<InvoiceVersion[]>(i.version > 1 ? `invoices/${id}/versions` : null), [seen, setSeen] = useState<InvoiceVersion | null>(null);
  const c = boot.customers.find((x) => x.id === i.customer_id)!, [t, col] = billState(i, today()), left = i.total_cents - i.paid_cents;
  const doc = useMemo(() => billDoc(i, boot.company, c), [i, c]);
  return <>
    <div className="head"><h1 className="grow">{i.number} <Badge c={col}>{t}</Badge></h1>
      {!i.void && <>{can('bills.edit') && <A className="btn" to={`/bills/${id}/edit`}>Edit bill</A>}{left > 0 && can('payments.edit') && <button className="btn" onClick={() => setPay('cash')}>Receive payment</button>}{can('payments.edit') && <button className="btn" onClick={() => setPay('return')}>Goods returned</button>}</>}
      {!i.void && can('bills.cancel') && <Do className="btn danger" done="Bill cancelled" ask={`Cancel bill ${i.number}? It stays in the records marked as cancelled${i.order_id ? ', and its order can be billed again' : ''}.`} act={async () => l.set(await post(`invoices/${id}/void`, { reason: '' }))}>Cancel bill</Do>}
    </div>
    <div className="panel"><Share kind="bill" copies={copies} doc={() => doc} phone={c.whatsapp || c.phone} email={c.email} message={`${i.number}, ${niceDate(i.date)}. Total Rs ${formatMoney(i.total_cents)}.`} /></div>
    {!!i.unplaced?.length && <p className="note" style={{ marginBottom: 16 }}>The stock did not go down for {i.unplaced.join(', ')}, because the sizes are not chosen. {can('bills.edit') && <A to={`/bills/${id}/edit`}>Choose the sizes</A>}</p>}
    <div className="two"><Preview doc={doc} kind="bill" />
      <div><section className="panel"><h2><A to={'/customers/' + c.id}>{c.name}</A></h2><div className="stack">
        <div className="row"><span style={{ flex: 1 }}>This bill</span><b>{formatMoney(i.total_cents)}</b></div><div className="row"><span style={{ flex: 1 }}>Paid</span><b>{formatMoney(i.paid_cents)}</b></div>{i.payments!.map((p) => <div key={p.id} className="row small muted"><span style={{ flex: 1 }}>{p.number}, {niceDate(p.date)}, {methodName(p.method).toLowerCase()} {p.cheque_no} <ChequeBadge p={p as any} /></span><span>{formatMoney(p.amount_cents)}</span></div>)}<div className="row"><span style={{ flex: 1 }}>Left on this bill</span><b>{formatMoney(i.void ? 0 : left)}</b></div>
        {i.customer_balance !== null && <div className="row" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}><span style={{ flex: 1 }}>{i.customer_balance < 0 ? 'Customer has paid ahead' : 'Customer owes in all'}</span><b>{formatMoney(Math.abs(i.customer_balance))}</b></div>}
        {i.discount_cents > 0 && <p className="small muted">Discount given: Rs {formatMoney(i.discount_cents)}{i.discount_show === 'hidden' && '. Not shown on the bill: the printed rates are already reduced.'}</p>}
        {i.order_id && can('orders.view') && <A to={'/orders/' + i.order_id}>Order {i.order_number}</A>}</div></section>
        {!i.void && <BillProfit id={id} />}
        {!!log.data?.length && <section className="panel"><h2>History</h2><History rows={log.data} /></section>}
        {!!olds.data?.length && <section className="panel"><h2>Before it was changed</h2><p className="small muted" style={{ marginBottom: 10 }}>Every earlier version of this bill is kept.</p><div className="stack small">{olds.data.map((v) => <div key={v.version} className="row"><span style={{ flex: 1 }}>{v.number}, {v.data.customer.name}, Rs {formatMoney(v.data.total_cents)}<br /><span className="muted">until {new Date(v.at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}, changed by {v.user_name}</span></span><button className="btn sm" onClick={() => setSeen(v)}>See it</button></div>)}</div></section>}</div></div>
    {seen && <OldVersion v={seen} close={() => setSeen(null)} />}
    {pay && <Modal title={pay === 'return' ? 'Goods returned' : 'Receive payment'} wide={pay === 'return'} close={() => setPay(false)}><PaymentForm method={pay} direction="in" party={c.id} invoice={{ id: i.id, number: i.number, left }} done={() => { setPay(false); l.reload(); }} /></Modal>}
  </>;
}

function OldVersion({ v, close }: { v: InvoiceVersion; close: () => void }) {
  const { boot } = useStore(), doc = useMemo(() => billDoc(v.data, boot.company, v.data.customer), [v]);
  return <Modal title={`${v.number} as it was`} close={close} wide><div className="stack"><p className="note">This is an earlier version. The bill was changed after this.</p><Share kind="bill" doc={() => doc} phone={v.data.customer.phone} email={v.data.customer.email} message={v.number} /><Preview doc={doc} kind="bill" /></div></Modal>;
}

type Draft = Line & { key: string; std: number | null; keep: string; mine: boolean; /** The discount box was emptied, which is not the same as typing 0. */ blank?: boolean };
interface Head { number: string; fresh: boolean; type_key: string; title: string; show_company: boolean; customer_id: string | null; date: string; due_date: string; mode: 'percent' | 'amount'; value: number | null; show: DiscountShow; notes: string }

export function BillEdit({ id, order, sheets, customer }: { id?: string; order?: string | null; sheets?: string | null; customer?: string | null }) {
  const { can } = useStore(), o = useLoad<Order>(order ? 'orders/' + order : null), i = useLoad<Invoice>(id ? 'invoices/' + id : null), from = useLoad<Order>(i.data?.order_id && can('orders.view') ? 'orders/' + i.data.order_id : null);
  if (id) return <Loading of={i}>{() => i.data!.void ? <div className="empty"><p>This bill is cancelled, so it cannot be edited.</p><A className="btn" to={'/bills/' + id}>Back to the bill</A></div> : i.data!.order_id && can('orders.view') ? <Loading of={from}>{() => <Editor old={i.data} from={from.data} customer={i.data!.customer_id} />}</Loading> : <Editor old={i.data} customer={i.data!.customer_id} />}</Loading>;
  if (order) return <Loading of={o}>{() => <Editor order={o.data} sheetIds={(sheets ?? '').split(',').filter(Boolean)} customer={o.data!.customer_id} />}</Loading>;
  return <Editor customer={customer ?? null} />;
}

/** The pieces on a bill for each box of a sheet. */
const billed = (s: Sheet): Cell[] => s.cells.filter((c) => found(c) > 0).map((c) => ({ r: c.r, c: c.c, o: 0, s: found(c) }));

/** old = the bill being edited and from = the order it was made of. order = the order a new bill is made from. */
function Editor({ old, from, order, sheetIds = [], customer }: { old?: Invoice; from?: Order; order?: Order; sheetIds?: string[]; customer: string | null }) {
  const [grids, setGrids] = useState<Record<string, Cell[]>>(() => Object.fromEntries((from?.sheets ?? []).filter((s) => s.invoice_id === old?.id).map((s) => [s.id, billed(s)])));
  const [sizing, setSizing] = useState<string | null>(null), [open, setOpen] = useState<Sheet | null>(null), [movePay, setMovePay] = useState(true), [shop, setShop] = useState<Customer | null>(null), copies = useCopies(), [paper] = usePaper('bill');
  const { boot, toast, can, reload } = useStore(), [iid] = useState(() => old?.id ?? newId()), [dirty, setDirty] = useState(!!order);
  const types = boot.billTypes.filter((t) => t.active || t.key === old?.type_key);
  const terms = (cid: string | null): Partial<Head> => {
    const c = boot.customers.find((x) => x.id === cid), t = types.find((x) => x.key === c?.bill_type) ?? types[0];
    return { type_key: t.key, title: t.title, show_company: !!t.show_company, mode: 'percent', value: c?.discount_bp || null, show: c?.discount_show ?? 'full', due_date: c?.credit_days ? addDays(today(), c.credit_days) : '' };
  };
  const [h, setH] = useState<Head>(() => old ? { number: old.number, fresh: false, type_key: old.type_key, title: old.title, show_company: !!old.show_company, customer_id: old.customer_id, date: old.date, due_date: old.due_date ?? '', mode: old.discount_mode, value: old.discount_value || null, show: old.discount_show, notes: old.notes }
    : ({ number: '', fresh: false, customer_id: customer, date: today(), notes: '', ...terms(customer) } as Head));
  // auto = the shop's usual discounts go onto the lines by themselves, until someone takes the discount off this bill.
  const [auto, setAuto] = useState(() => !old || (old.discount_mode === 'percent' && old.discount_cents > 0)), [ratesOf, setRatesOf] = useState<string | null | undefined>();
  const [special, setSpecial] = useState<OwnPrice[] | null>(null), [lines, setLines] = useState<Draft[] | null>(null);
  useUnsaved(dirty);
  const up = (c: Partial<Head>) => { setH((x) => ({ ...x, ...c })); setDirty(true); };
  const shopNow = boot.customers.find((x) => x.id === h.customer_id);
  const ownPrice = (sp: OwnPrice[], p: string | null, rg: string | null, cg: string | null) => sp.find((x) => x.product_id === p && x.rg === rg && x.cg === cg);
  /** What the shop usually gets off one item. A rate typed by hand is not the shop's special price. */
  const usual = (sp: OwnPrice[], l: Pick<Draft, 'product_id' | 'row_group' | 'col_group'> & { rate_cents?: number | null }) => {
    const own = ownPrice(sp, l.product_id, l.row_group, l.col_group), p = boot.products.find((x) => x.id === l.product_id);
    return usualDiscount(shopNow, p, own && (l.rate_cents == null || l.rate_cents === own.price) ? own : undefined);
  };
  const fresh = (sp: OwnPrice[], l: Pick<Draft, 'product_id' | 'row_group' | 'col_group'>) => (auto ? usual(sp, l) : { discountable: boot.products.find((x) => x.id === l.product_id)?.discountable ?? 1, discount_bp: null });
  const rateOf = (sp: OwnPrice[], p: string | null, rg: string | null, cg: string | null): number | null => ownPrice(sp, p, rg, cg)?.price ?? boot.products.find((x) => x.id === p)?.prices.find((x) => x.rg === rg && x.cg === cg)?.price ?? null;

  useEffect(() => {
    let live = true;
    (h.customer_id ? get(`customers/${h.customer_id}/prices`) : Promise.resolve([])).then((sp: OwnPrice[]) => {
      if (!live) return;
      setSpecial(sp); setRatesOf(h.customer_id);
      setLines((cur) => {
        if (cur) return cur.map((l) => { const std = rateOf(sp, l.product_id, l.row_group, l.col_group); const rate_cents = l.mine || std === null ? l.rate_cents : std; return { ...l, std, rate_cents, ...(!old && l.product_id && usual(sp, { ...l, rate_cents })) }; });
        if (old) return old.lines.map((l) => ({ ...l, key: newId(), std: rateOf(sp, l.product_id, l.row_group, l.col_group), keep: '', mine: true }));
        if (order) return order.sheets.filter((s) => sheetIds.includes(s.id)).flatMap((s) => sheetLines(s, s.cells, sp));
        return [empty()];
      });
    }, (e) => toast(e.message, true));
    return () => { live = false; };
  }, [h.customer_id]);
  const sheetLines = (s: Sheet, cells: Cell[], sp: OwnPrice[]): Draft[] => {
          return summarise(s.layout, cells).rows.filter((r) => r.pcs > 0).map((r) => { const std = rateOf(sp, s.product_id, r.rg, r.cg); return { key: newId(), sheet_id: s.id, product_id: s.product_id, row_group: r.rg, col_group: r.cg, description: `${s.title} ${groupLabel(s.layout, r.rg, r.cg)}`.trim(), unit_label: s.unit_label, unit_pcs: s.unit_pcs, pcs: r.pcs, rate_cents: std as number, ...fresh(sp, { product_id: s.product_id, row_group: r.rg, col_group: r.cg }), std, keep: '', mine: false }; });
  };
  /** Puts a sheet's new quantities on the bill. Lines already there keep their rate and wording. null takes the sheet off. */
  const putSheet = (s: Sheet, cells: Cell[] | null) => {
    const cur = lines!, at = cur.findIndex((l) => l.sheet_id === s.id), rest = cur.filter((l) => l.sheet_id !== s.id);
    const now = cells ? sheetLines(s, cells, special!).map((n) => { const was = cur.find((l) => l.sheet_id === s.id && l.row_group === n.row_group && l.col_group === n.col_group); return was ? { ...was, pcs: n.pcs } : n; }) : [];
    rest.splice(at < 0 ? rest.length : at, 0, ...now);
    setLines(rest); setDirty(true); setOpen(null);
    setGrids((g) => { const { [s.id]: _, ...o } = g; return cells ? { ...o, [s.id]: cells } : o; });
  };
  const empty = (): Draft => ({ key: newId(), sheet_id: null, product_id: null, row_group: null, col_group: null, description: '', unit_label: boot.units[0].label, unit_pcs: boot.units[0].pcs, pcs: null as any, rate_cents: null as any, discountable: 1, discount_bp: null, std: null, keep: '', mine: false });
  const opts = useMemo(() => boot.products.filter((p) => p.active).flatMap((p) => p.layout.rowGroups.flatMap((r) => p.layout.colGroups.map((c) => ({ id: `${p.id}|${r.id}|${c.id}`, label: `${p.name} ${groupLabel(p.layout, r.id, c.id)}`.trim() })))), [boot.products]);
  if (!lines || !special) return <div className="empty muted">Loading</div>;

  const set = (k: string, c: Partial<Draft>) => { setLines(lines.map((l) => (l.key === k ? { ...l, ...c } : l))); setDirty(true); };
  const used = lines.filter((l) => l.description || l.pcs !== null || l.sheet_id), ready = used.length > 0 && !used.some((l) => !l.description.trim() || !l.pcs || l.rate_cents === null || isBad(l.pcs, l.rate_cents, l.discount_bp)) && !isBad(h.value) && ratesOf === h.customer_id;
  const show = h.mode === 'amount' && h.show === 'hidden' ? 'amount' : h.show;
  let sum: ReturnType<typeof calcInvoice> | null = null, err = '';
  const ok = used.map((l) => ({ ...l, pcs: l.pcs && !isBad(l.pcs) ? l.pcs : 0, rate_cents: l.rate_cents && !isBad(l.rate_cents) ? l.rate_cents : 0, discount_bp: isBad(l.discount_bp) ? 0 : l.discount_bp }));
  try { sum = calcInvoice(ok, { mode: h.mode, value: h.value && !isBad(h.value) ? h.value : 0, show }); } catch (e) { err = (e as Error).message; }
  const c = shopNow, bill = h.value && !isBad(h.value) ? h.value : 0;
  // How the bill compares with what this shop usually gets.
  const gets = !!c && (c.discount_bp > 0 || Object.values(c.discounts).some((x) => x > 0));
  const asUsual = !!c && h.mode === 'percent' && bill === c.discount_bp && ok.every((l) => !l.product_id || lineRate(l, bill) === lineRate(usual(special, l), c.discount_bp));
  const noDiscount = () => { setAuto(false); up({ mode: 'percent', value: null }); setLines(lines.map((l) => ({ ...l, discount_bp: null, blank: false }))); };
  const useUsual = () => { setAuto(true); up({ mode: 'percent', value: c!.discount_bp || null, show: c!.discount_show }); setLines(lines.map((l) => ({ ...l, blank: false, ...(l.product_id ? usual(special, l) : { discount_bp: null }) }))); };
  const moved = !!old && h.customer_id !== old.customer_id, newKind = !!old && h.type_key !== old.type_key, paid = old?.payments ?? [], paidN = old?.payments_n ?? 0;
  const boxes = () => Object.entries(grids).flatMap(([sid, cells]) => {
    const was = billed(from!.sheets.find((s) => s.id === sid)!), at = (l: Cell[], x: Cell) => l.find((y) => y.r === x.r && y.c === x.c)?.s ?? 0;
    return [...cells, ...was.filter((x) => !cells.some((y) => y.r === x.r && y.c === x.c))].filter((x) => at(cells, x) !== at(was, x)).map((x) => ({ sheet_id: sid, r: x.r, c: x.c, s: at(cells, x) }));
  });
  const save = async (andPrint = false) => {
    if (!h.customer_id) throw new Error('Choose the customer first');
    if (!ready || !sum) throw new Error(err || 'Every line needs a quantity, a description and a rate');
    const r = await put<Invoice>('invoices/' + iid, { type_key: h.type_key, title: h.title, show_company: h.show_company, customer_id: h.customer_id, order_id: old ? old.order_id : order?.id ?? null, sheet_ids: !old ? sheetIds : from ? Object.keys(grids) : undefined, ...(old && { number: newKind && h.fresh ? null : h.number, cells: boxes(), ...(moved && paidN > 0 && { move_payments: movePay }) }), date: h.date, due_date: h.due_date || null, discount_mode: h.mode, discount_value: h.value ?? 0, discount_show: show, notes: h.notes, lines: used.map(({ key, std, mine, blank, ...l }) => l), expect_total: sum.total, version: old?.version });
    unsaved.on = false; setDirty(false);
    if (used.some((l) => l.keep === 'standard')) await reload();
    nav('/bills/' + r.id, true);
    if (andPrint) { const said = await print(billDoc(r, boot.company, c!), paper, copies); if (said) toast(said); }
  };

  /** Which sizes a line takes from the stock. Order sheets already say it box by box. */
  const sizesOf = (l: Draft) => {
    const p = l.sheet_id ? undefined : boot.products.find((x) => x.id === l.product_id);
    if (!p?.track_stock || oneSize(p.layout, l.row_group, l.col_group)) return null;
    return <button type="button" className="link small" style={{ textAlign: 'left', marginTop: 4 }} aria-label={'Sizes of ' + l.description} onClick={() => setSizing(l.key)}>{l.boxes?.length ? `Sizes: ${l.boxes.map((b) => `${boxLabel(p.layout, b.r, b.c)}: ${formatQty(b.pcs, l.unit_pcs)}`).join(', ')}` : 'Choose the sizes, so the stock goes down'}</button>;
  };
  const sized = lines.find((l) => l.key === sizing), sizedProduct = boot.products.find((x) => x.id === sized?.product_id);
  return <>
    <div className="head"><h1 className="grow">{old ? `Edit bill ${old.number}` : order ? `Bill for order ${order.number}` : 'New bill'}</h1>{order && <A className="btn" to={'/orders/' + order.id}>Back to order</A>}</div>
    <div className="panel cols">
      <F label="Customer"><CustomerPick id={h.customer_id} disabled={!!order} set={(customer_id) => up(old ? { customer_id } : { customer_id, ...terms(customer_id) })} />{c && !order && can('customers.edit') && <button type="button" className="link small" style={{ justifySelf: 'start', textAlign: 'left' }} onClick={(e) => { e.preventDefault(); setShop(c); }}>Correct this customer's name or details</button>}</F>
      <F label="Kind of bill"><select className="in" value={h.type_key} onChange={(e) => { const t = types.find((x) => x.key === e.target.value)!; up({ fresh: !!old && t.key !== old.type_key, type_key: t.key, title: t.title, show_company: !!t.show_company }); }}>{types.map((t) => <option key={t.key} value={t.key}>{t.title}{t.show_company ? ' (company details)' : ' (no company details)'}</option>)}</select></F>
      <F label="Name printed on top"><Text v={h.title} set={(title) => up({ title })} maxLength={60} /></F>
      {old && <div><F label="Bill number"><Text v={newKind && h.fresh ? 'Next new number' : h.number} disabled={newKind && h.fresh} set={(number) => up({ number })} maxLength={30} /></F>{newKind && <Check on={h.fresh} set={(fresh) => up({ fresh })}>Give it the next {types.find((t) => t.key === h.type_key)?.title} number</Check>}</div>}
      <F label="Date"><Text type="date" v={h.date} set={(date) => up({ date })} /></F><F label="Pay before"><Text type="date" v={h.due_date} set={(due_date) => up({ due_date })} /></F>
      <div style={{ alignSelf: 'end' }}><Check on={h.show_company} set={(show_company) => up({ show_company })}>Print company details</Check></div>
    </div>
    {moved && c && <section className="panel stack"><p>This bill moves from <b>{boot.customers.find((x) => x.id === old.customer_id)?.name}</b> to <b>{c.name}</b>, and what each of them owes changes with it.{from && Object.keys(grids).length > 0 && (from.sheets.some((s) => s.invoice_id && s.invoice_id !== old.id) ? ` Order ${from.number} is on another bill too, so it follows only when all its bills have the same customer.` : ` Order ${from.number} moves too.`)} The rates and discount stay as they are, unless you change them below.</p>
      {paidN > 0 && <><p>{paid.length ? 'Received for this bill: ' : `${paidN} ${paidN === 1 ? 'payment was' : 'payments were'} received for this bill`}{paid.map((p) => `${p.number}, Rs ${formatMoney(p.amount_cents)} ${methodName(p.method).toLowerCase()}${p.cheque_no ? ' ' + p.cheque_no : ''}`).join('; ')}.</p><Seg label="Payments for this bill" v={movePay ? 'move' : 'keep'} set={(v) => setMovePay(v === 'move')} opts={[['move', 'Move the payments too'], ['keep', 'Leave them with the first customer']]} /></>}</section>}
    <section className="panel"><div><table className="table lines"><thead><tr><th style={{ width: '32%' }}>Description</th><th style={{ width: 170 }}>Quantity</th><th style={{ width: 200 }} className="num">Rate for one</th><th className="num">Rs.</th><th>Discount</th><th /></tr></thead><tbody>
      {lines.map((l) => {
        const k = used.indexOf(l), changed = l.product_id && l.rate_cents !== null && !isBad(l.rate_cents) && l.rate_cents !== l.std;
        return <tr key={l.key}>
          <td>{l.sheet_id ? <Text v={l.description} set={(description) => set(l.key, { description })} aria-label="Description" /> : <Combo v={l.description} placeholder="Choose or type an item" opts={opts} free={(description) => set(l.key, { description, product_id: null, row_group: null, col_group: null, std: null, boxes: null, ...(l.product_id && { discountable: 1, discount_bp: null }) })} pick={(p) => { const [pid, rg, cg] = p.id.split('|'), pr = boot.products.find((x) => x.id === pid)!, u = boot.units.find((x) => x.key === pr.unit_key) ?? boot.units[0], std = rateOf(special, pid, rg, cg); set(l.key, { description: p.label, product_id: pid, row_group: rg, col_group: cg, std, rate_cents: std as number, unit_label: u.label, unit_pcs: u.pcs, ...fresh(special, { product_id: pid, row_group: rg, col_group: cg }), mine: false, boxes: null }); }} />}{sizesOf(l)}</td>
          <td>{l.sheet_id ? <div style={{ padding: '8px 0' }}><b>{formatQty(l.pcs, l.unit_pcs)}</b> {l.unit_label}{from && <> <button type="button" className="link small" aria-label={'Change quantity of ' + l.description} onClick={() => setOpen(from.sheets.find((s) => s.id === l.sheet_id)!)}>Change</button></>}</div> : <div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}><QtyIn unit={l.unit_pcs} v={l.pcs} set={(pcs) => set(l.key, { pcs: pcs as number, ...(pcs !== l.pcs && { boxes: null }) })} aria-label="Quantity" /><select className="in" style={{ width: 82 }} aria-label="Unit" value={l.unit_label} onChange={(e) => { const u = boot.units.find((x) => x.label === e.target.value)!; set(l.key, { unit_label: u.label, unit_pcs: u.pcs }); }}>{[...new Set([...boot.units.map((u) => u.label), l.unit_label])].map((u) => <option key={u}>{u}</option>)}</select></div>}</td>
          <td><MoneyIn v={l.rate_cents} set={(v) => set(l.key, { rate_cents: v as number, mine: true })} aria-label={'Rate for ' + l.description} placeholder="Rate" />
            {changed && can('prices.special', 'products.edit') && <select className="in small" style={{ marginTop: 5, minHeight: 34, padding: 4 }} aria-label="Keep this rate" value={l.keep} onChange={(e) => set(l.key, { keep: e.target.value })}><option value="">This bill only</option>{can('prices.special') && <option value="customer">Always for this shop</option>}{can('products.edit') && <option value="standard">New standard price</option>}</select>}</td>
          <td className="num strong" style={{ paddingTop: 15 }}>{k >= 0 && sum ? formatMoney(sum.lines[k].amount) : ''}</td>
          <td><div className="row off"><Check on={!!l.discountable} set={(v) => set(l.key, { discountable: v ? 1 : 0 })}><span className="small">Yes</span></Check>{h.mode === 'percent' && !!l.discountable && <><PercentIn v={l.blank ? null : l.discount_bp ?? h.value} set={(v) => set(l.key, { blank: v === null, discount_bp: v === null ? 0 : v === h.value ? null : v })} aria-label={'Discount percent for ' + (l.description || 'this line')} /><span className="small">%</span></>}</div></td>
          <td>{!l.sheet_id && <button className="x" aria-label="Remove line" onClick={() => { setLines(lines.filter((x) => x !== l)); setDirty(true); }}>×</button>}</td></tr>;
      })}</tbody></table></div>
      <div className="row" style={{ margin: '12px 0' }}><button className="btn" onClick={() => setLines([...lines, empty()])}>+ Add line</button>{from?.sheets.filter((s) => (!s.invoice_id || s.invoice_id === old!.id) && !lines.some((l) => l.sheet_id === s.id)).map((s) => <button key={s.id} className="btn" onClick={() => setOpen(s)}>+ {s.title} from {from.number}</button>)}{used.length > 0 && <span className="muted">Total quantity: {unitTotals(ok.filter((l) => l.pcs))}</span>}</div>
      <div className="totals">
        <div><span>Total</span><b>{formatMoney(sum?.gross ?? ok.reduce((a, l) => a + l.pcs * l.rate_cents, 0))}</b></div>
        <div><span>Discount on the bill</span><span className="row" style={{ flexWrap: 'nowrap' }}><Seg label="Discount type" v={h.mode} set={(mode) => up({ mode, value: null })} opts={[['percent', '%'], ['amount', 'Rs']]} />{h.mode === 'percent' ? <PercentIn v={h.value} set={(value) => up({ value })} style={{ width: 90 }} aria-label="Discount percent" /> : <MoneyIn v={h.value} set={(value) => up({ value })} style={{ width: 110 }} aria-label="Discount amount" />}</span></div>
        {(!!h.value || !!sum?.discount) && <><div><span>On the printed bill</span><select className="in" style={{ width: 'auto' }} aria-label="Show discount" value={show} onChange={(e) => up({ show: e.target.value as DiscountShow })}>{h.mode === 'percent' && <option value="full">Show % and amount</option>}<option value="amount">Show amount only</option>{h.mode === 'percent' && <option value="hidden">Do not show it</option>}</select></div>
          {show === 'hidden' && <p className="small muted">The customer sees reduced rates and no discount line.</p>}
          {h.mode === 'amount' && sum && <div><span>Discount{sum.base !== sum.gross ? ` on ${formatMoney(sum.base)}` : ''}</span><b>- {formatMoney(sum.discount)}</b></div>}</>}
        {sum?.parts.map((p) => <div key={p.bp}><span>Discount {formatPercent(p.bp)}%{p.base !== sum!.gross ? ` on ${formatMoney(p.base)}` : ''}</span><b>- {formatMoney(p.discount)}</b></div>)}
        {(gets || !!sum?.discount) && <div className="row"><span className="small muted">{gets && asUsual ? `The usual discount of ${c!.name}` : sum?.discount ? 'Set for this bill only' : 'No discount on this bill'}</span><span className="row">{gets && !asUsual && <button type="button" className="link small" onClick={useUsual}>Use the usual discount</button>}{!!sum?.discount && <button type="button" className="link small" onClick={noDiscount}>No discount on this bill</button>}</span></div>}
        <div className="big"><span>To pay</span><span>Rs {formatMoney(sum?.total ?? 0)}</span></div>{err && <p className="note red">{err}</p>}
      </div></section>
    <div className="panel"><F label="Note printed on the bill"><textarea className="in" value={h.notes} onChange={(e) => up({ notes: e.target.value })} /></F></div>
    {can('customers.money') && !!c?.credit_limit_cents && (!old || moved) && sum && <CreditCheck cid={c.id} limit={c.credit_limit_cents} add={sum.total} />}
    <div className="bar"><b style={{ fontSize: '1.15rem' }}>Rs {formatMoney(sum?.total ?? 0)}</b><span className="grow" />{!ready && used.length > 0 && <span className="muted small">Fill in every quantity and rate</span>}<Do className="btn big" disabled={!ready} act={() => save(true)}>Save and print</Do><Do className="btn main-btn big" disabled={!ready} act={() => save()}>{old ? 'Save changes' : 'Save bill'}</Do></div>
    {sized && sizedProduct && <SizesPicker p={sizedProduct} rg={sized.row_group!} cg={sized.col_group!} unit={sized.unit_pcs} unitLabel={sized.unit_label} start={sized.boxes ?? []} want={sized.pcs} close={() => setSizing(null)} done={(boxes, pcs) => { set(sized.key, { boxes, pcs }); setSizing(null); }} />}
    {open && <SheetBox s={open} start={grids[open.id] ?? billed(open)} on={!!grids[open.id]} close={() => setOpen(null)} put={(cells) => putSheet(open, cells)} />}
    {shop && <Modal title="Customer details" wide close={() => setShop(null)}><CustomerForm start={shop} done={() => setShop(null)} /></Modal>}
  </>;
}

/** Corrects what was supplied, box by box, so the order and the stock change together with the bill. */
function SheetBox({ s, start, on, close, put }: { s: Sheet; start: Cell[]; on: boolean; close: () => void; put: (cells: Cell[] | null) => void }) {
  const [cells, setCells] = useState(start), bad = cells.some((c) => isBad(c.s));
  return <Modal title={`${s.title} on this bill`} close={close} wide><div className="stack"><p className="muted small">In {s.unit_label}. Half dozen: 5.5. Dozens and pieces: 5+3. The order and the stock are corrected too when you save the bill.</p>
    <SheetGrid title={s.title} layout={s.layout} cells={cells} unit={s.unit_pcs} mode="count" set={setCells} />
    <div className="row end">{on && <button className="btn danger" onClick={() => put(null)}>Take this sheet off the bill</button>}<button className="btn main-btn" disabled={bad} onClick={() => put(cells.filter((c) => c.s))}>{on ? 'Use these quantities' : 'Put on the bill'}</button></div></div></Modal>;
}

function CreditCheck({ cid, limit, add }: { cid: string; limit: number; add: number }) {
  const l = useLoad<any>('customers/' + cid);
  return l.data && l.data.balance + add > limit ? <p className="note" style={{ marginBottom: 16 }}>With this bill the customer will owe Rs {formatMoney(l.data.balance + add)}, over their limit of Rs {formatMoney(limit)}.</p> : null;
}
