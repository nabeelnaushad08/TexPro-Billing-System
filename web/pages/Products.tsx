import { useState } from 'react';
import { formatMoney, formatQty } from '../../shared/calc';
import type { Cell, Col, Group, Layout, Product, Row } from '../../shared/types';
import { newId, post, put } from '../api';
import { blankSheetDoc } from '../docs';
import { Pic, PicChoose, PictureEdit, sendPicture, type Shrunk } from '../Picture';
import { Share } from '../Share';
import { SheetGrid, SheetSummary } from '../SheetGrid';
import { A, Loading, nav, unsaved, useLoad, useStore, useUnsaved } from '../store';
import { Badge, Check, Do, F, Icon, isBad, MoneyIn, PercentIn, QtyIn, Tabs, Text } from '../ui';
import { Margins } from './Profit';

export function PriceGrid({ layout: l, get, set, hint }: { layout: Layout; get: (r: string, c: string) => number | null; set: (r: string, c: string, v: number | null) => void; hint?: (r: string, c: string) => number | null }) {
  return <div className="scroll"><table className="pg"><thead><tr><th />{l.colGroups.map((c) => <th key={c.id} scope="col">{c.label || 'Price'}</th>)}</tr></thead><tbody>{l.rowGroups.map((r) => <tr key={r.id}><th scope="row">{r.label || 'Price'}</th>{l.colGroups.map((c) => { const h = hint?.(r.id, c.id); return <td key={c.id}><MoneyIn v={get(r.id, c.id)} set={(v) => set(r.id, c.id, v)} aria-label={`${r.label} ${c.label}`} placeholder={h === null || h === undefined ? '' : formatMoney(h)} /></td>; })}</tr>)}</tbody></table></div>;
}

export function ProductList() {
  const { boot, can } = useStore(), cats = [...new Set(boot.products.map((p) => p.category))], pics = can('products.edit') || boot.products.some((p) => p.picture);
  return <><div className="head"><h1 className="grow">Products and prices</h1>{can('products.edit') && <A className="btn main-btn" to="/products/new"><Icon n="plus" />New sheet</A>}</div>
    {cats.map((k) => <section key={k} className="panel flush scroll"><h2>{k || 'Other'}</h2><table className="table cards"><tbody>{boot.products.filter((p) => p.category === k).map((p) => { const all = p.layout.rowGroups.length * p.layout.colGroups.length, n = p.prices.filter((x) => x.price !== null).length, noCost = all - p.prices.filter((x) => x.cost !== null).length, v = p.prices.flatMap((x) => (x.price === null ? [] : [x.price])); return <tr key={p.id} className={'go' + (p.active ? '' : ' off')} onClick={() => nav('/products/' + p.id)}><td className="strong"><span className="named">{pics && <RowPic p={p} />}<A to={'/products/' + p.id} onClick={(e) => e.stopPropagation()}>{p.name}</A></span></td><td className="muted">{p.layout.rows.length} rows, {p.layout.cols.length} {p.layout.cols.length === 1 ? 'column' : 'columns'}</td><td>{n ? `Rs ${formatMoney(Math.min(...v))}${Math.max(...v) !== Math.min(...v) ? ` to ${formatMoney(Math.max(...v))}` : ''}` : ''}</td><td>{n < all && <Badge c="amber">{n ? `${all - n} ${all - n === 1 ? 'price' : 'prices'} missing` : 'No prices yet'}</Badge>}{can('costs.view') && noCost > 0 && <> <Badge c="amber">{noCost < all ? `${noCost} ${noCost === 1 ? 'cost' : 'costs'} missing` : 'No costs yet'}</Badge></>}</td></tr>; })}</tbody></table></section>)}</>;
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24) || 'x';
const fresh = (s: string, used: { id: string }[]) => { let k = key(s), n = 2; while (used.some((u) => u.id === k)) k = key(s) + n++; return k; };
const START: Layout = { rows: [{ id: 'white', label: 'White', group: 'white' }, { id: 'black', label: 'Black', group: 'colour' }, { id: 'beige', label: 'Beige', group: 'colour' }], cols: ['S', 'M', 'L', 'XL'].map((x) => ({ id: x.toLowerCase(), label: x, group: 'all' })), rowGroups: [{ id: 'white', label: 'White' }, { id: 'colour', label: 'Colour' }], colGroups: [{ id: 'all', label: 'S/M/L/XL' }] };
const LIST: Layout = { rows: [{ id: 'item1', label: 'Item 1', group: 'item1' }], cols: [{ id: 'qty', label: 'Qty', group: 'all' }], rowGroups: [{ id: 'item1', label: 'Item 1' }], colGroups: [{ id: 'all', label: '' }] };

/** The list of rows or columns. Each has a name and belongs to a price group. */
function Lines<T extends Row | Col>({ what, list, groups, set, example }: { what: string; list: T[]; groups: Group[]; set: (l: T[], g: Group[]) => void; example: string }) {
  const [t, setT] = useState('');
  const used = (l: T[], g: Group[]) => g.filter((x) => l.some((r) => r.group === x.id));
  const rename = (r: T, label: string) => { const own = list.filter((x) => x.group === r.group).length === 1 && groups.find((g) => g.id === r.group)?.label === r.label; set(list.map((x) => (x === r ? { ...x, label } : x)), own ? groups.map((g) => (g.id === r.group ? { ...g, label } : g)) : groups); };
  const move = (i: number, d: number) => { const l = [...list]; [l[i], l[i + d]] = [l[i + d], l[i]]; set(l, groups); };
  const add = () => {
    const names = t.split(/[,\n]/).map((x) => x.trim()).filter(Boolean), l = [...list], g = [...groups], own = groups.length === list.length;
    for (const n of names) { let group = g[g.length - 1]?.id; if (own || !group) { group = fresh(n, g); g.push({ id: group, label: n }); } l.push({ id: fresh(n, l), label: n, group } as T); }
    set(l, g); setT('');
  };
  return <section className="panel"><h2>{what}</h2>
    <table className="lines" style={{ width: '100%' }}><tbody>{list.map((r, i) => <tr key={r.id}><td>{'blank' in r && r.blank ? <div style={{ padding: 8 }} className="muted">Empty row to write in</div> : <Text v={r.label} set={(v) => rename(r, v)} aria-label="Name" />}</td>
      <td><select className="in" aria-label={`Price group of ${r.label}`} value={r.group} onChange={(e) => { let g = groups, id = e.target.value; if (id === '+') { id = fresh(r.label || 'other', groups); g = [...groups, { id, label: r.label || 'Other' }]; } const l = list.map((x) => (x === r ? { ...x, group: id } : x)); set(l, used(l, g)); }}>{groups.map((g) => <option key={g.id} value={g.id}>{g.label || 'One price'}</option>)}<option value="+">+ New price group</option></select></td>
      <td className="nowrap"><button className="x" disabled={!i} aria-label="Move up" onClick={() => move(i, -1)}>↑</button><button className="x" disabled={i === list.length - 1} aria-label="Move down" onClick={() => move(i, 1)}>↓</button><button className="x" disabled={list.length === 1} aria-label={`Remove ${r.label}`} onClick={() => { const l = list.filter((x) => x !== r); set(l, used(l, groups)); }}>×</button></td></tr>)}</tbody></table>
    <form className="row" style={{ marginTop: 10, flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); add(); }}><Text v={t} set={setT} placeholder={example} aria-label={`Add to ${what}`} /><button className="btn" disabled={!t.trim()}>Add</button></form>
    {what === 'Rows' && !list.some((r) => 'blank' in r && r.blank) && <button className="link" style={{ marginTop: 10 }} onClick={() => set([...list, { id: 'blank1', label: '', group: groups[groups.length - 1].id, blank: true } as T], groups)}>Add an empty row to write in</button>}
    <h3 style={{ margin: '18px 0 8px' }}>Names of the price groups</h3><p className="muted small" style={{ marginBottom: 8 }}>These appear on the bill.</p><div className="stack" style={{ gap: 8 }}>{groups.map((g) => <Text key={g.id} v={g.label} set={(label) => set(list, groups.map((x) => (x.id === g.id ? { ...x, label } : x)))} aria-label="Price group name" placeholder="No name" />)}</div>
  </section>;
}

/** On the list: the picture, or a quick way to add one without opening the product. */
function RowPic({ p }: { p: Product }) {
  const { reload, can, toast } = useStore();
  return p.picture || !can('products.edit') ? <Pic p={p} side={44} /> : <PicChoose className="addpic" label={`Add a picture of ${p.name}`} got={async (s) => { await sendPicture(p.id, s); await reload(); toast('Picture saved'); }}><Icon n="camera" /></PicChoose>;
}

export function ProductPage({ id, copy }: { id: string; copy: string | null }) {
  const { boot, reload, can, toast } = useStore(), isNew = id === 'new', from = boot.products.find((p) => p.id === (copy ?? id));
  const [p, setP] = useState<Product>(() => (from ? (copy ? { ...from, id: newId(), name: '', picture: null, active: 1, track_stock: 0, sort: boot.products.length + 1 } : from) : { id: newId(), name: '', category: boot.prefs.categories[0] ?? '', supplier_id: null, unit_key: boot.units[0].key, layout: START, discountable: 1, buy_discount_bp: 0, track_stock: 0, low_pcs: 0, sort: boot.products.length + 1, active: 1, picture: null, prices: [] })), [waiting, setWaiting] = useState<Shrunk | null>(null);
  const [dirty, setDirty] = useState(false), [tab, setTab] = useState<'prices' | 'cost' | 'sheet'>(isNew ? 'sheet' : 'prices'), [each, setEach] = useState(false);
  useUnsaved(dirty);
  if (!isNew && !from) return <div className="empty">Product not found</div>;
  const up = (c: Partial<Product>) => { setP({ ...p, ...c }); setDirty(true); }, unit = boot.units.find((u) => u.key === p.unit_key) ?? boot.units[0];
  const val = (k: 'price' | 'list') => (r: string, c: string) => p.prices.find((x) => x.rg === r && x.cg === c)?.[k] ?? null;
  const setVal = (k: 'price' | 'list') => (rg: string, cg: string, v: number | null) => { const old = p.prices.find((x) => x.rg === rg && x.cg === cg) ?? { rg, cg, price: null, list: null, cost: null }; up({ prices: [...p.prices.filter((x) => x !== old && !(x.rg === rg && x.cg === cg)), { ...old, [k]: v }] }); };
  if (!can('products.edit')) return <><div className="head"><h1>{p.name}</h1></div><div className="panel"><SheetSummary title={p.name} layout={p.layout} cells={[]} unit={unit.pcs} unitLabel={unit.label} rate={val('price')} /></div></>;
  return <>
    <div className="head"><h1 className="grow">{isNew ? 'New sheet' : p.name}</h1>{!isNew && <A className="btn" to={'/products/new?copy=' + p.id}>Copy to a new sheet</A>}</div>
    {isNew && !dirty && !copy && <div className="panel"><h2>Start from</h2><div className="chips"><button className={'chip' + (p.layout === START ? ' on' : '')} onClick={() => setP({ ...p, layout: START })}>Colours and sizes</button><button className={'chip' + (p.layout === LIST ? ' on' : '')} onClick={() => setP({ ...p, layout: LIST })}>Simple list of items</button>{boot.products.filter((x) => x.active).map((x) => <button key={x.id} className="chip" onClick={() => nav('/products/new?copy=' + x.id)}>Copy of {x.name}</button>)}</div></div>}
    <div className="panel"><PictureEdit p={{ ...p, picture: from?.picture ?? null }} isNew={isNew} waiting={waiting} setWaiting={(s) => { setWaiting(s); setDirty(true); }} /><div className="cols"><F label="Product name"><Text v={p.name} set={(name) => up({ name })} /></F><F label="Category"><input className="in" list="pcat" value={p.category} onChange={(e) => up({ category: e.target.value })} /><datalist id="pcat">{[...new Set([...boot.prefs.categories, ...boot.products.map((x) => x.category)])].map((c) => <option key={c} value={c} />)}</datalist></F>
      <F label="Bought from"><select className="in" value={p.supplier_id ?? ''} onChange={(e) => up({ supplier_id: e.target.value || null })}><option value="">Not set</option>{boot.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></F><F label="Usually counted in"><select className="in" value={p.unit_key} onChange={(e) => up({ unit_key: e.target.value })}>{boot.units.map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}</select></F>
      <F label={`Low stock level (${unit.label})`} hint="Reminds you when a size drops to this"><QtyIn unit={unit.pcs} v={p.low_pcs === 0 ? null : p.low_pcs} set={(v) => up({ low_pcs: v ?? 0 })} /></F></div>
      <div className="row" style={{ marginTop: 12, gap: 22 }}><Check on={!!p.discountable} set={(v) => up({ discountable: v ? 1 : 0 })}>Customer discounts apply to this</Check><Check on={!!p.active} set={(v) => up({ active: v ? 1 : 0 })}>In use</Check></div></div>
    <Tabs v={tab} set={setTab} opts={([['prices', 'Standard prices'], ['cost', 'What it costs you'], ['sheet', 'Sheet design']] as ['prices' | 'cost' | 'sheet', string][]).filter(([k]) => k !== 'cost' || can('costs.view'))} />
    {tab !== 'sheet' && <div className="panel stack"><p className="muted">{tab === 'prices' ? 'Price for one piece, in rupees. Bills multiply it by the pieces, so 2 dozen at 158 is 24 x 158 = 3,792.' : "The supplier's price for one piece, before their discount. For your own products, type what one piece costs you to make. Only people allowed to see costs see this."}</p>
      {tab === 'cost' && <div style={{ maxWidth: 260 }}><F label="Discount the supplier gives you (%)" hint="Leave empty if the prices below are already what you pay"><PercentIn v={p.buy_discount_bp || null} set={(v) => up({ buy_discount_bp: v ?? 0 })} /></F></div>}
      <PriceGrid key={tab} layout={p.layout} get={val(tab === 'prices' ? 'price' : 'list')} set={setVal(tab === 'prices' ? 'price' : 'list')} /><Margins layout={p.layout} prices={p.prices} discount={p.buy_discount_bp} /></div>}
    {tab === 'sheet' && <><div className="cols" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))' }}><Lines what="Rows" example="Pink, Navy H/L, Navy S/L" list={p.layout.rows} groups={p.layout.rowGroups} set={(rows, rowGroups) => up({ layout: { ...p.layout, rows, rowGroups } })} /><Lines what="Columns" example="44, 46" list={p.layout.cols} groups={p.layout.colGroups} set={(cols, colGroups) => up({ layout: { ...p.layout, cols, colGroups } })} /></div>
      <section className="panel"><h2>How the sheet looks</h2><SheetGrid title={p.name || 'Product'} layout={p.layout} cells={[]} unit={unit.pcs} mode="view" /><SheetSummary title={p.name || 'Product'} layout={p.layout} cells={[]} unit={unit.pcs} unitLabel={unit.label} rate={val('price')} /></section></>}
    {!isNew && !dirty && <section className="panel"><h2>Empty sheet for writing by hand</h2>{each ? <Share kind="sheet" doc={() => blankSheetDoc(p, unit.label)} message={`${p.name} order sheet`} /> : <button className="btn" onClick={() => setEach(true)}>Print or send an empty sheet</button>}</section>}
    {(dirty || isNew) && <div className="bar"><span className="grow muted">Old orders and bills keep the prices and costs they were made with.</span><Do className="btn main-btn" act={async () => { if (isBad(p.low_pcs, p.buy_discount_bp, ...p.prices.flatMap((x) => [x.price, x.list]))) throw new Error('Correct the box marked red'); await put('products/' + p.id, p); if (waiting) { await sendPicture(p.id, waiting); setWaiting(null); } unsaved.on = false; setDirty(false); await reload(); toast('Product saved'); if (isNew) nav('/products/' + p.id, true); }}>Save product</Do></div>}
  </>;
}

export function Stock({ start }: { start: string | null }) {
  const { boot, reload, can } = useStore(), l = useLoad<{ product_id: string; r: string; c: string; pcs: number }[]>('stock'), prods = boot.products.filter((p) => p.active), [at, setAt] = useState(start ?? prods[0]?.id), [count, setCount] = useState<Cell[] | null>(null), p = prods.find((x) => x.id === at);
  useUnsaved(!!count?.length);
  if (!p) return <div className="empty">Add a product first</div>;
  const u = boot.units.find((x) => x.key === p.unit_key) ?? boot.units[0], price = (r: string, c: string) => { const a = p.layout.rows.find((x) => x.id === r), b = p.layout.cols.find((x) => x.id === c); return p.prices.find((x) => x.rg === a?.group && x.cg === b?.group)?.price ?? 0; };
  return <><div className="head"><h1 className="grow">Stock</h1></div><div className="chips" style={{ marginBottom: 16 }}>{prods.map((x) => <button key={x.id} className={'chip' + (x.id === at ? ' on' : '')} onClick={() => { if (count?.length && !confirm('Leave this count without saving?')) return; setCount(null); setAt(x.id); }}>{x.name}</button>)}</div>
    <Loading of={l}>{() => { const mine = l.data!.filter((x) => x.product_id === p.id && x.pcs !== 0 && p.layout.rows.some((r) => r.id === x.r) && p.layout.cols.some((c) => c.id === x.c)), total = mine.reduce((a, x) => a + x.pcs, 0); return <section className="panel stack">
      {!p.track_stock && !count && <p className="note blue">Stock is not counted for {p.name} yet. Count it once, and from then on bills take stock out and received goods add to it.</p>}
      {count ? <><p>Type what is on the shelf now, in {u.label}. Boxes you leave empty stay as they are. Type 0 if there is none.</p><SheetGrid key="c" title={p.name} layout={p.layout} cells={count} unit={u.pcs} mode="count" set={setCount} hint={(r, c) => { const n = mine.find((x) => x.r === r && x.c === c)?.pcs; return n ? { text: `was ${formatQty(n, u.pcs)}`, bad: false } : null; }} />
        <div className="row"><Do className="btn main-btn" done="Stock count saved" disabled={!count.length} act={async () => { if (isBad(...count.map((c) => c.s))) throw new Error('Correct the box marked red'); await post(`stock/${p.id}/count`, { cells: count.filter((c) => c.s !== null).map((c) => ({ r: c.r, c: c.c, pcs: c.s })) }); setCount(null); await reload(); await l.reload(); }}>Save count</Do><button className="btn" onClick={() => setCount(null)}>Stop counting</button></div></>
        : <>{!!p.track_stock && <><SheetGrid title={p.name} layout={p.layout} cells={mine.map((x) => ({ r: x.r, c: x.c, o: x.pcs, s: x.pcs < 0 || (p.low_pcs > 0 && x.pcs <= p.low_pcs) ? x.pcs : null }))} unit={u.pcs} mode="view" hint={(r, c) => { const n = mine.find((x) => x.r === r && x.c === c)?.pcs ?? 0; return n < 0 ? { text: 'count again', bad: true } : p.low_pcs > 0 && n <= p.low_pcs ? { text: 'low', bad: true } : null; }} />
          <p><b>{formatQty(total, u.pcs)} {u.label}</b> in stock{can('prices.view') && <>, worth Rs {formatMoney(mine.reduce((a, x) => a + Math.max(0, x.pcs) * price(x.r, x.c), 0))} at standard prices</>}.</p></>}{can('stock.count') && <div><button className="btn main-btn" onClick={() => setCount([])}>Count {p.name}</button></div>}</>}
    </section>; }}</Loading></>;
}
