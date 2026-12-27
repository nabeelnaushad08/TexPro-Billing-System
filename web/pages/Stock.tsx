import { useState } from 'react';
import { formatMoney, formatQty, niceDate } from '../../shared/calc';
import type { Cell, Product } from '../../shared/types';
import { newId, post } from '../api';
import { boxLabel, ReturnedGoods, type ReturnItem, unitOf } from '../Boxes';
import { Pic, PicZoom } from '../Picture';
import { SheetGrid } from '../SheetGrid';
import { A, Loading, nav, useLoad, useStore, useUnsaved } from '../store';
import { Badge, csv, Do, F, Icon, isBad, Modal, QtyIn, Text } from '../ui';

interface Line { product_id: string; r: string; c: string; pcs: number; counted_at: string | null }
interface Open { bills: { id: string; number: string; date: string; description: string; pcs: number; unit_label: string; unit_pcs: number }[]; returns: { id: string; number: string; date: string; direction: 'in' | 'out'; amount_cents: number; party: string }[]; pickups: { id: string; number: string; place: string; parcels: string; at: string; order_id: string | null; order_number: string | null }[]; brought: { id: string; number: string; place: string; notes: string; at: string; customer_id: string }[]; packed: { product_id: string; r: string; c: string; pcs: number }[]; out: { product_id: string; r: string; c: string; pcs: number }[] }
type State = 'ok' | 'low' | 'none' | 'wrong' | 'new';
const BADGE: Record<State, [string, string]> = { ok: ['In stock', 'green'], low: ['Low', 'amber'], none: ['Finished', 'red'], wrong: ['Count again', 'red'], new: ['Not counted', ''] };
const stateOf = (p: Product, x?: Line): State => (!x?.counted_at ? 'new' : x.pcs < 0 ? 'wrong' : x.pcs === 0 ? 'none' : p.low_pcs > 0 && x.pcs <= p.low_pcs ? 'low' : 'ok');
const onSheet = (p: Product, x: { r: string; c: string }) => p.layout.rows.some((r) => r.id === x.r && !r.blank) && p.layout.cols.some((c) => c.id === x.c);
export const every = (p: Product, l: Line[]) => {
  const mine = l.filter((x) => x.product_id === p.id), sheet = p.layout.rows.filter((r) => !r.blank).flatMap((r) => p.layout.cols.map((c) => ({ r: r.id, c: c.id, x: mine.find((y) => y.r === r.id && y.c === c.id) })));
  // Sizes taken off the sheet before that was refused, if any pieces are left on them.
  return [...sheet, ...mine.filter((x) => !onSheet(p, x) && x.pcs !== 0).map((x) => ({ r: x.r, c: x.c, x }))].map((b) => ({ ...b, pcs: b.x?.pcs ?? 0, state: stateOf(p, b.x) }));
};

export function Stock({ start }: { start: string | null }) {
  const { boot } = useStore(), l = useLoad<Line[]>('stock'), o = useLoad<Open>('stock/open'), p = boot.products.find((x) => x.id === start);
  return <Loading of={l}>{() => p ? <Item key={p.id} p={p} lines={l.data!} open={o.data} reload={async () => { await Promise.all([l.reload(), o.reload()]); }} /> : <Overview lines={l.data!} open={o.data} reload={o.reload} />}</Loading>;
}

function Overview({ lines, open, reload }: { lines: Line[]; open?: Open; reload: () => void }) {
  const { boot, can } = useStore(), [find, setFind] = useState(''), [show, setShow] = useState('need'), [fix, setFix] = useState<Open['returns'][number] | null>(null);
  const all = boot.products.map((p) => ({ p, u: unitOf(p, boot.units), boxes: every(p, lines) })).filter((x) => x.p.active || x.boxes.some((b) => b.pcs !== 0));
  if (!all.length) return <div className="empty">Add a product first</div>;
  const sizes = all.filter((x) => x.p.track_stock).flatMap((x) => x.boxes.map((b) => ({ ...b, p: x.p, u: x.u, name: `${x.p.name} ${boxLabel(x.p.layout, b.r, b.c)}` })));
  const order: State[] = ['wrong', 'none', 'low', 'new', 'ok'], words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const list = sizes.filter((b) => words.every((w) => b.name.toLowerCase().includes(w)) && (show === 'all' || (show === 'need' ? ['wrong', 'none', 'low'].includes(b.state) : b.state === show)));
  if (show !== 'all') list.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.pcs - b.pcs);
  const count = (s: State[]) => sizes.filter((b) => s.includes(b.state)).length, noLevel = all.filter((x) => x.p.active && x.p.track_stock && !x.p.low_pcs);
  return <>
    <div className="head"><h1 className="grow">Stock</h1>{sizes.length > 0 && <button className="btn" onClick={() => csv('Stock', [['Item', 'Row', 'Size', 'Quantity', 'Unit', 'Pieces', 'Status', 'Last counted'], ...sizes.map((b) => [b.p.name, b.p.layout.rows.find((x) => x.id === b.r)?.label ?? b.r, b.p.layout.cols.find((x) => x.id === b.c)?.label ?? b.c, formatQty(b.pcs, b.u.pcs), b.u.label, b.pcs, BADGE[b.state][0], b.x?.counted_at?.slice(0, 10) ?? ''])])}>Save for Excel</button>}</div>
    {!!open && open.bills.length + open.returns.length > 0 && <section className="panel flush"><h2>Not in the count yet</h2><p className="muted" style={{ padding: '0 18px 10px' }}>Goods moved, but nobody said which sizes. Choose the sizes, or count those items again.</p><div className="tasks">
      {open.bills.map((b, i) => <A key={i} className="alert" to={can('bills.edit') ? `/bills/${b.id}/edit` : `/bills/${b.id}`}><div><b>{b.description}, {formatQty(b.pcs, b.unit_pcs)} {b.unit_label}</b><br /><span className="muted small">Sold on bill {b.number}, {niceDate(b.date)}</span></div><Badge c="amber">Choose sizes</Badge></A>)}
      {open.returns.map((r) => <button key={r.id} className="alert" style={{ font: 'inherit', textAlign: 'left', width: '100%', border: 0, background: 'none', cursor: 'pointer' }} disabled={!can(r.direction === 'in' ? 'payments.edit' : 'suppliers.money')} onClick={() => setFix(r)}><div><b>Goods returned {r.direction === 'in' ? 'by' : 'to'} {r.party}, Rs {formatMoney(r.amount_cents)}</b><br /><span className="muted small">{r.number}, {niceDate(r.date)}</span></div><Badge c="amber">Say what came back</Badge></button>)}</div></section>}
    {!!open && open.pickups.length + open.brought.length > 0 && <section className="panel flush"><h2>Collected, not in stock yet</h2><p className="muted" style={{ padding: '0 18px 10px' }}>Your delivery people brought these. Stock changes when the office takes them in.</p><div className="tasks">
      {open.pickups.map((d) => <A key={d.id} className="alert" to={d.order_id ? `/buying/${d.order_id}` : '/buying'}><div><b>From {d.place}{d.order_number && `, ${d.order_number}`}</b><br /><span className="muted small">{[d.number, niceDate(d.at.slice(0, 10)), d.parcels].filter(Boolean).join(', ')}</span></div><Badge c="amber">{d.order_id ? 'Receive the goods' : 'Enter a buying order'}</Badge></A>)}
      {open.brought.map((r) => <A key={r.id} className="alert" to={`/customers/${r.customer_id}`}><div><b>Returned by {r.place}</b><br /><span className="muted small">{[r.number, niceDate(r.at.slice(0, 10)), r.notes].join(', ')}</span></div><Badge c="amber">Record the return</Badge></A>)}</div></section>}
    {!!open && open.out.length > 0 && <section className="panel flush"><h2>Out for labeling</h2><p className="muted" style={{ padding: '0 18px 10px' }}>Still yours and still in the figures below, but not on the shelf.</p><p style={{ padding: '0 18px 14px' }}>{open.out.map((x) => { const p = boot.products.find((y) => y.id === x.product_id), u = p && unitOf(p, boot.units); return p && u && <span key={x.product_id + x.r + '|' + x.c}><Badge>{p.name} {boxLabel(p.layout, x.r, x.c)}: {formatQty(x.pcs, u.pcs)} {u.label}</Badge> </span>; })}</p></section>}
    <section className="panel flush scroll"><h2>All items</h2><table className="table cards"><thead><tr><th>Item</th><th className="num">In stock</th><th className="num">Pieces</th><th>Status</th></tr></thead><tbody>{all.map(({ p, u, boxes }) => { const n = boxes.reduce((a, b) => a + b.pcs, 0), k = (s: State) => boxes.filter((b) => b.state === s).length; return <tr key={p.id} className="go" onClick={() => nav('/stock?p=' + p.id)}><td className="strong">{all.some((x) => x.p.picture) && <span style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: 10 }}><Pic p={p} side={40} /></span>}<A to={'/stock?p=' + p.id} onClick={(e) => e.stopPropagation()}>{p.name}</A>{!p.active && <span className="muted small"> no longer sold</span>}</td>
      {p.track_stock ? <><td className="num strong nowrap">{formatQty(n, u.pcs)} {u.label}</td><td className="num" data-l="Pieces">{n}</td><td>{(['wrong', 'none', 'low', 'new'] as State[]).filter((s) => k(s)).map((s) => <span key={s}><Badge c={BADGE[s][1]}>{BADGE[s][0]}: {k(s)} {k(s) === 1 ? 'size' : 'sizes'}</Badge> </span>)}{!k('wrong') && !k('none') && !k('low') && !k('new') && <Badge c="green">All sizes in stock</Badge>}</td></> : <><td /><td /><td><Badge>Not counted yet</Badge></td></>}</tr>; })}</tbody></table></section>
    {sizes.length > 0 && <section className="panel flush scroll"><div className="row" style={{ padding: '14px 18px' }}><h2 className="grow" style={{ padding: 0, border: 0 }}>Every size</h2><div style={{ width: 220 }}><Text v={find} set={(v) => { setFind(v); if (v && show === 'need') setShow('all'); }} placeholder="Find, for example black 34" aria-label="Find size" /></div><select className="in" style={{ width: 'auto' }} aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}><option value="need">Low and finished ({count(['wrong', 'none', 'low'])})</option><option value="all">All sizes ({sizes.length})</option><option value="wrong">Count again ({count(['wrong'])})</option><option value="new">Not counted ({count(['new'])})</option></select></div>
      {list.length ? <table className="table cards"><thead><tr><th>Size</th><th className="num">In stock</th><th className="num">Pieces</th><th>Status</th></tr></thead><tbody>{list.slice(0, 400).map((b) => <tr key={b.p.id + b.r + '|' + b.c} className="go" onClick={() => nav(`/stock?p=${b.p.id}`)}><td className="strong">{b.name}</td><td className="num strong nowrap">{b.state === 'new' ? '' : `${formatQty(b.pcs, b.u.pcs)} ${b.u.label}`}</td><td className="num" data-l="Pieces">{b.state === 'new' ? '' : b.pcs}</td><td><Badge c={BADGE[b.state][1]}>{BADGE[b.state][0]}</Badge></td></tr>)}</tbody></table> : <p className="empty muted">{show === 'need' && !find ? 'Nothing is low or finished.' : 'No sizes match.'}</p>}
      {noLevel.length > 0 && <p className="muted small" style={{ padding: '12px 18px' }}>No low level is set for {noLevel.map((x) => x.p.name).join(', ')}, so only finished sizes are shown for {noLevel.length === 1 ? 'it' : 'them'}.{can('products.edit') && ' Open the item to set one.'}</p>}</section>}
    {fix && <FixReturn r={fix} close={() => setFix(null)} done={() => { setFix(null); reload(); }} />}
  </>;
}

function FixReturn({ r, close, done }: { r: Open['returns'][number]; close: () => void; done: () => void }) {
  const y = useLoad<any[]>('payments?all=1'), [items, setItems] = useState<ReturnItem[] | null>(null), pay = y.data?.find((x) => x.id === r.id);
  return <Modal title={`${r.number}: Rs ${formatMoney(r.amount_cents)}`} close={close} wide><Loading of={y}>{() => <div className="stack">
    {pay && <ReturnedGoods inn={r.direction === 'in'} party={pay.customer_id ?? pay.supplier_id} invoice={pay.invoice_id} fixed={r.amount_cents} set={setItems} />}
    <div className="row end"><Do className="btn main-btn" disabled={!items || !pay} done="Saved" act={async () => { await post(`payments/${r.id}/goods`, items!.length ? { items } : { none: true }); done(); }}>Save</Do></div></div>}</Loading></Modal>;
}

const WHY = ['Counted wrong before', 'Damaged', 'Lost or stolen', 'Given as a sample', 'Found more'];
function Item({ p, lines, open, reload }: { p: Product; lines: Line[]; open?: Open; reload: () => Promise<void> }) {
  const { boot, reload: boots, can } = useStore(), u = unitOf(p, boot.units), [count, setCount] = useState<Cell[] | null>(null), [was, setWas] = useState<Line[]>(lines), [ask, setAsk] = useState(false), [box, setBox] = useState<{ r: string; c: string } | null>(null), [batch, setBatch] = useState(newId), [log, setLog] = useState(0);
  useUnsaved(!!count?.length);
  const boxes = every(p, lines), at = (r: string, c: string) => boxes.find((b) => b.r === r && b.c === c), before = (r: string, c: string) => was.find((x) => x.product_id === p.id && x.r === r && x.c === c), packed = (open?.packed ?? []).filter((x) => x.product_id === p.id && onSheet(p, x));
  const total = boxes.reduce((a, b) => a + b.pcs, 0), price = (r: string, c: string) => { const a = p.layout.rows.find((x) => x.id === r), b = p.layout.cols.find((x) => x.id === c); return p.prices.find((x) => x.rg === a?.group && x.cg === b?.group)?.price ?? null; };
  // Goods out for labeling are in the figure but not on the shelf, so they are added to what is counted there.
  const away = (r: string, c: string) => open?.out.find((x) => x.product_id === p.id && x.r === r && x.c === c)?.pcs ?? 0, atLabeling = (open?.out ?? []).filter((x) => x.product_id === p.id);
  const typed = (count ?? []).filter((x) => x.s !== null).map((x) => ({ ...x, s: x.s! + away(x.r, x.c) })), diff = typed.filter((x) => !isBad(x.s) && x.s !== (before(x.r, x.c)?.pcs ?? 0)), needWhy = diff.some((x) => before(x.r, x.c)?.counted_at), gone = boxes.filter((b) => !onSheet(p, b));
  const begin = () => { setWas(lines); setBatch(newId()); setCount([]); };
  const save = async (cells: Cell[], reason: string, from: Line[], key: string) => {
    try { await post(`stock/${p.id}/count`, { id: key, reason, cells: cells.map((x) => ({ r: x.r, c: x.c, pcs: x.s, out: away(x.r, x.c), was: from.find((y) => y.product_id === p.id && y.r === x.r && y.c === x.c)?.pcs ?? 0 })) }); } catch (e) { setAsk(false); await reload(); throw e; }
    setCount(null); setAsk(false); setBox(null); setLog(log + 1); await boots(); await reload();
  };
  // Someone sold or received goods during the count: those boxes must be looked at again.
  const moved = count ? typed.filter((x) => (at(x.r, x.c)?.pcs ?? 0) !== (before(x.r, x.c)?.pcs ?? 0)) : [];
  return <>
    <div className="head"><PicZoom p={p} side={48} /><h1 className="grow">{p.name}</h1>{can('products.edit') && <A className="btn" to={'/products/' + p.id}>{p.low_pcs ? `Low level: ${formatQty(p.low_pcs, u.pcs)} ${u.label}` : 'Set a low level'}</A>}<A className="btn" to="/stock">All stock</A></div>
    <section className="panel stack">
      {!p.track_stock && !count && <p className="note blue">Stock is not counted for {p.name} yet. Count what is in the store once. From then on bills take stock out and received goods add to it.</p>}
      {count ? <>
        <p>Type what is on the shelf now, in {u.label}. Half dozen: 5.5. Dozens and pieces: 5+3. Boxes you leave empty stay as they are. Type 0 if there is none.</p>
        {packed.length > 0 && <p className="note">Do not count goods that are billed and packed for delivery. They are already taken out: {packed.map((x) => `${boxLabel(p.layout, x.r, x.c)}: ${formatQty(x.pcs, u.pcs)}`).join('; ')} {u.label}.</p>}
        {atLabeling.length > 0 && <p className="note blue">Count only what is on the shelf. These are out for labeling, and the system adds them by itself: {atLabeling.map((x) => `${boxLabel(p.layout, x.r, x.c)}: ${formatQty(x.pcs, u.pcs)}`).join('; ')} {u.label}.</p>}
        {moved.length > 0 && <div className="note red row"><span style={{ flex: 1 }}>Stock moved while you were counting: {moved.map((x) => `${boxLabel(p.layout, x.r, x.c)} is now ${formatQty(at(x.r, x.c)?.pcs ?? 0, u.pcs)}`).join('; ')}. Look at those again and correct them if needed.</span><button className="btn sm" onClick={() => { setWas(lines); setBatch(newId()); }}>I have checked them</button></div>}
        <SheetGrid key="c" title={p.name} layout={{ ...p.layout, rows: p.layout.rows.filter((r) => !r.blank) }} cells={count} unit={u.pcs} mode="count" set={setCount} hint={(r, c) => { const x = before(r, c); return x?.counted_at ? { text: `was ${formatQty(x.pcs - away(r, c), u.pcs)}`, bad: false } : { text: 'not counted', bad: false }; }} />
        <div className="row"><button className="btn main-btn" disabled={!typed.length || typed.some((x) => isBad(x.s)) || moved.length > 0} onClick={() => setAsk(true)}>Save count</button><button className="btn" onClick={() => setCount([...count, ...boxes.filter((b) => onSheet(p, b) && !count.some((x) => x.r === b.r && x.c === b.c)).map((b) => ({ r: b.r, c: b.c, o: 0, s: 0 }))])}>All the empty boxes are 0</button><button className="btn" onClick={() => setCount(null)}>Stop counting</button></div></>
        : <>{!!p.track_stock && <><SheetGrid title={p.name} layout={{ ...p.layout, rows: p.layout.rows.filter((r) => !r.blank) }} cells={boxes.filter((b) => b.state !== 'new' || b.pcs !== 0).map((b) => ({ r: b.r, c: b.c, o: b.pcs, s: null }))} unit={u.pcs} mode="view" onBox={(r, c) => setBox({ r, c })}
            tone={(r, c) => { const s = at(r, c)?.state; return s === 'none' || s === 'wrong' ? ' out' : s === 'low' ? ' low' : ''; }} hint={(r, c) => { const s = at(r, c)?.state; return s === 'wrong' ? { text: 'count again', bad: true } : s === 'none' ? { text: 'finished', bad: true } : s === 'low' ? { text: 'low', bad: true } : s === 'new' ? { text: 'not counted', bad: false } : away(r, c) ? { text: `${formatQty(away(r, c), u.pcs)} at labeling`, bad: false } : null; }} />
          <p><b>{formatQty(total, u.pcs)} {u.label}</b> in stock, {total} pieces{atLabeling.length > 0 && `, of which ${formatQty(atLabeling.reduce((a, x) => a + x.pcs, 0), u.pcs)} ${u.label} are out for labeling`}{can('prices.view') && <>, worth Rs {formatMoney(boxes.reduce((a, b) => a + Math.max(0, b.pcs) * (price(b.r, b.c) ?? 0), 0))} at standard prices{boxes.some((b) => b.pcs > 0 && price(b.r, b.c) === null) && ' (some have no price)'}</>}. Press a size to see everything that happened to it.</p></>}
          {gone.length > 0 && <p className="note">No longer on the sheet but still in the count: {gone.map((b) => <button key={b.r + b.c} className="link" onClick={() => setBox(b)}>{boxLabel(p.layout, b.r, b.c)}, {formatQty(b.pcs, u.pcs)} {u.label}</button>)}</p>}
          {can('stock.count') && <div><button className="btn main-btn" disabled={!open} onClick={begin}>Count {p.name}</button></div>}</>}
    </section>
    {!count && !!p.track_stock && <section className="panel"><h2>What happened lately</h2><Log key={log} p={p} unit={u} /></section>}
    {ask && <Confirm rows={diff.map((x) => ({ name: boxLabel(p.layout, x.r, x.c), was: before(x.r, x.c)?.counted_at ? before(x.r, x.c)!.pcs : null, now: x.s! }))} away={typed.some((x) => away(x.r, x.c) > 0)} same={typed.length - diff.length} unit={u} why={needWhy} close={() => setAsk(false)} save={(why) => save(typed, why, was, batch)} />}
    {box && <BoxView p={p} unit={u} b={box} away={away(box.r, box.c)} ready={!!open} now={at(box.r, box.c)} close={() => setBox(null)} save={(pcs, why, key) => save([{ ...box, o: 0, s: pcs }], why, lines, key)} />}
  </>;
}

function Why({ v, set }: { v: string; set: (v: string) => void }) {
  const [other, setOther] = useState(false);
  return <F label="Why is it different?"><select className="in" value={other ? '+' : v} onChange={(e) => { setOther(e.target.value === '+'); set(e.target.value === '+' ? '' : e.target.value); }}><option value="">Choose</option>{WHY.map((w) => <option key={w}>{w}</option>)}<option value="+">Something else</option></select>{other && <Text v={v} set={set} placeholder="Write the reason" aria-label="Reason" maxLength={200} autoFocus />}</F>;
}
type U = { label: string; pcs: number };
const signed = (n: number, u: U) => (n > 0 ? '+' : '') + formatQty(n, u.pcs);
function Confirm({ rows, away, same, unit, why: need, close, save }: { rows: { name: string; was: number | null; now: number }[]; away: boolean; same: number; unit: U; why: boolean; close: () => void; save: (why: string) => Promise<void> }) {
  const [why, setWhy] = useState('');
  return <Modal title="Check the count" close={close}><div className="stack">
    {rows.length > 0 && <div className="scroll"><table className="table"><thead><tr><th>Size</th><th className="num">System</th><th className="num">Counted</th><th className="num">Change</th></tr></thead><tbody>{rows.map((r) => <tr key={r.name}><td className="strong">{r.name}</td><td className="num">{r.was === null ? 'not counted' : formatQty(r.was, unit.pcs)}</td><td className="num strong">{formatQty(r.now, unit.pcs)}</td><td className={'num' + (r.was !== null && r.now < r.was ? ' bad' : '')}>{r.was === null ? '' : signed(r.now - r.was, unit)}</td></tr>)}</tbody></table></div>}
    {away && <p className="muted small">The figures include what is out for labeling.</p>}
    {same > 0 && <p>{same} {same === 1 ? 'size is' : 'sizes are'} exactly as the system says.</p>}
    {need && <Why v={why} set={setWhy} />}
    <div className="row end"><button className="btn" onClick={close}>Go back</button><Do className="btn main-btn" disabled={need && !why.trim()} done="Stock count saved" act={() => save(why)}>Save</Do></div></div></Modal>;
}

interface Event { r: string; c: string; pcs: number; reason: string; note: string; at: string; was: number | null; counted: number | null; user_name: string | null; number: string | null; party: string | null; link: string | null }
const what = (x: Event) => (x.note === 'First count' ? x.note : x.note.startsWith('Lost at labeling') ? 'Lost at labeling' : x.reason === 'count' ? (x.counted !== null && x.was === x.counted ? 'Counted, correct' : 'Counted') : x.note === 'Bill cancelled' || x.note === 'Return removed' ? x.note : x.reason === 'sale' ? (x.pcs < 0 ? 'Sold' : 'Back from bill') : x.reason === 'purchase' ? (x.pcs < 0 ? 'Received less' : 'Received') : x.pcs < 0 ? 'Sent back' : 'Returned');
function Log({ p, unit, b, now }: { p: Product; unit: U; b?: { r: string; c: string }; now?: number }) {
  const l = useLoad<Event[]>(`stock/${p.id}/history${b ? `?r=${b.r}&c=${b.c}` : ''}`), [more, setMore] = useState(false);
  return <Loading of={l}>{() => { let left = now ?? 0; const rows = l.data!.map((x) => { const y = { ...x, left }; left -= x.pcs; return y; }), show = b || more ? rows : rows.slice(0, 12); return rows.length ? <><div className="scroll"><table className="table cards"><thead><tr><th>When</th>{!b && <th>Size</th>}<th>What</th><th className="num">Change</th>{b && <th className="num">Left</th>}<th>Who</th></tr></thead><tbody>{show.map((x, i) => <tr key={i}><td className="nowrap">{new Date(x.at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Colombo' })}</td>{!b && <td className="strong">{boxLabel(p.layout, x.r, x.c)}</td>}<td>{what(x)} {x.link ? <A to={x.link}>{x.number}</A> : x.number}{x.party && <span className="muted small"> {x.party}</span>}{x.note && x.note !== what(x) && <span className="muted small"> {x.note}</span>}</td><td className={'num strong' + (x.pcs < 0 ? ' bad' : '')}>{x.pcs ? signed(x.pcs, unit) : ''}</td>{b && <td className="num" data-l="Left">{formatQty(x.left, unit.pcs)}</td>}<td>{x.user_name}</td></tr>)}</tbody></table></div>{show.length < rows.length && <button className="link" style={{ marginTop: 10 }} onClick={() => setMore(true)}>Show more</button>}</> : <p className="muted">Nothing yet.</p>; }}</Loading>;
}
function BoxView({ p, unit, b, now, away, ready, close, save }: { away: number; ready: boolean; p: Product; unit: U; b: { r: string; c: string }; now?: { pcs: number; state: State }; close: () => void; save: (pcs: number, why: string, key: string) => Promise<void> }) {
  const { can } = useStore(), [n, setN] = useState<number | null>(null), [why, setWhy] = useState(''), [key] = useState(newId), have = now?.pcs ?? 0, first = !now || now.state === 'new', differs = n !== null && !isBad(n) && n + away !== have;
  return <Modal title={`${p.name} ${boxLabel(p.layout, b.r, b.c)}`} close={close} wide><div className="stack">
    <p>{first ? 'Nobody has counted this size yet.' : <><b style={{ fontSize: '1.3rem' }}>{formatQty(have, unit.pcs)} {unit.label}</b> in stock, {have} pieces. {away > 0 && `${formatQty(away, unit.pcs)} ${unit.label} of them are out for labeling, so ${formatQty(have - away, unit.pcs)} should be on the shelf. `}{now!.state !== 'ok' && <Badge c={BADGE[now!.state][1]}>{BADGE[now!.state][0]}</Badge>}</>}</p>
    {can('stock.count') && <div className="cols" style={{ alignItems: 'end' }}><F label={`Really on the shelf (${unit.label})`}><QtyIn unit={unit.pcs} v={n} set={setN} aria-label="Really on the shelf" /></F>{differs && !first && <Why v={why} set={setWhy} />}<div><Do className="btn main-btn" disabled={!ready || n === null || isBad(n) || (differs && !first && !why.trim())} done="Stock count saved" act={() => save(n! + away, why, key)}>Save count</Do></div></div>}
    <Log p={p} unit={unit} b={b} now={have} /></div></Modal>;
}
