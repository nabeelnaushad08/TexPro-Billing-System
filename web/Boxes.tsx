// Choosing exact sizes: for a line written straight on a bill, and for goods that came back.
import { useEffect, useState } from 'react';
import { calcReturnValue, formatQty, groupLabel, lineRate, summarise, usualDiscount } from '../shared/calc';
import type { Box, Cell, Invoice, Layout, Product } from '../shared/types';
import { get } from './api';
import { SheetGrid } from './SheetGrid';
import { useStore } from './store';
import { Check, F, isBad, Modal, MoneyIn, Seg } from './ui';

export const unitOf = (p: Product, units: { key: string; label: string; pcs: number }[]) => units.find((x) => x.key === p.unit_key) ?? units[0];
const toCells = (b: Box[]): Cell[] => b.map((x) => ({ r: x.r, c: x.c, o: 0, s: x.pcs }));
const toBoxes = (c: Cell[]): Box[] => c.filter((x) => x.s).map((x) => ({ r: x.r, c: x.c, pcs: x.s! }));
export const boxLabel = (l: Layout, r: string, c: string) => [l.rows.find((x) => x.id === r)?.label ?? r, l.cols.find((x) => x.id === c)?.label ?? c].filter(Boolean).join(' ');
/** Only the real sizes; the empty row for writing by hand is not an item in the store. */
const real = (l: Layout, rg?: string | null, cg?: string | null): Layout => ({ ...l, rows: l.rows.filter((r) => !r.blank && (!rg || r.group === rg)), cols: l.cols.filter((c) => !cg || c.group === cg) });
/** With one size in the price group there is nothing to choose. */
export const oneSize = (l: Layout, rg: string | null, cg: string | null) => { const x = real(l, rg, cg); return x.rows.length * x.cols.length === 1; };

export function SizesPicker({ p, rg, cg, unit, unitLabel, start, want, close, done }: { p: Product; rg: string; cg: string; unit: number; unitLabel: string; start: Box[]; want: number | null; close: () => void; done: (b: Box[], pcs: number) => void }) {
  const { can } = useStore(), [cells, setCells] = useState(() => toCells(start)), [stock, setStock] = useState<any[]>([]), l = real(p.layout, rg, cg), bad = cells.some((c) => isBad(c.s)), n = bad ? 0 : cells.reduce((a, c) => a + (c.s ?? 0), 0);
  useEffect(() => { if (can('stock.view')) get('stock').then(setStock, () => {}); }, []);
  return <Modal title={`Sizes of ${p.name} ${groupLabel(p.layout, rg, cg)}`} close={close} wide><div className="stack"><p className="muted small">In {unitLabel}. Half dozen: 5.5. Dozens and pieces: 5+3. The stock of exactly these sizes goes down when you save the bill.</p>
    <SheetGrid title={p.name} layout={l} cells={cells} unit={unit} mode="count" set={setCells} hint={(r, c) => { const x = stock.find((y) => y.product_id === p.id && y.r === r && y.c === c); return x?.counted_at ? { text: `${formatQty(x.pcs, unit)} in`, bad: (cells.find((y) => y.r === r && y.c === c)?.s ?? 0) > x.pcs } : null; }} />
    <div className="row end"><b style={{ flex: 1 }}>{formatQty(n, unit)} {unitLabel}{!!want && !isBad(want) && n !== want && <span className="muted small"> &nbsp;The bill says {formatQty(want, unit)} now and will change to this.</span>}</b><button className="btn main-btn" disabled={bad || !n} onClick={() => done(toBoxes(cells), n)}>Use these sizes</button></div></div></Modal>;
}

export interface ReturnItem { product_id: string; row_group: string; col_group: string; damaged: number; boxes: Box[]; value_cents: number | null }
/** What came back, box by box, with the value of each price group. set(null) = not finished, [] = no goods at all. */
export function ReturnedGoods({ inn, party, invoice, set, fixed }: { inn: boolean; party: string; invoice?: string | null; set: (items: ReturnItem[] | null, total: number) => void; fixed?: number }) {
  const { boot, can } = useStore(), [bill, setBill] = useState<Invoice | null>(null), [special, setSpecial] = useState<any[]>([]), [damaged, setDamaged] = useState<'no' | 'yes'>('no'), [at, setAt] = useState(''), [none, setNone] = useState(false), [waiting, setWaiting] = useState(!!invoice && can('bills.view'));
  const [grids, setGrids] = useState<Record<string, Cell[]>>({}), [values, setValues] = useState<Record<string, number | null>>({});
  useEffect(() => { if (invoice && can('bills.view')) get<Invoice>('invoices/' + invoice).then(setBill, () => {}).finally(() => setWaiting(false)); }, [invoice]);
  useEffect(() => { if (inn && party && can('prices.view')) get<any[]>(`customers/${party}/prices`).then(setSpecial, () => {}); }, [party]);
  const prods = boot.products.filter((p) => (bill ? bill.lines.some((l) => l.product_id === p.id) : p.active)), p = prods.find((x) => x.id === at), key = `${at}|${damaged}`;
  const worth = (x: Product, rg: string, cg: string, pcs: number): number | null => {
    const on = bill?.lines.filter((l) => l.product_id === x.id && l.row_group === rg && l.col_group === cg) ?? [];
    if (on.length) return calcReturnValue(on.reduce((a, l) => a + l.net_cents!, 0), pcs, on.reduce((a, l) => a + l.pcs, 0));
    if (!inn) { const cost = x.prices.find((y) => y.rg === rg && y.cg === cg)?.cost ?? null; return cost === null ? null : cost * pcs; }
    const own = special.find((y) => y.product_id === x.id && y.rg === rg && y.cg === cg), rate = own?.price ?? x.prices.find((y) => y.rg === rg && y.cg === cg)?.price ?? null, shop = boot.customers.find((c) => c.id === party), off = lineRate(usualDiscount(shop, x, own), shop?.discount_bp ?? 0);
    return rate === null ? null : calcReturnValue(rate * pcs, 10000 - off, 10000);
  };
  const rows = Object.entries(grids).flatMap(([k, cells]) => {
    const [pid, d] = k.split('|'), x = boot.products.find((y) => y.id === pid)!;
    if (cells.some((c) => isBad(c.s))) return [];
    return summarise(x.layout, cells).rows.filter((r) => r.pcs).map((r) => {
      const g = real(x.layout, r.rg, r.cg), boxes = toBoxes(cells).filter((b) => g.rows.some((y) => y.id === b.r) && g.cols.some((y) => y.id === b.c)), id = `${k}|${r.rg}|${r.cg}`;
      return { id, x, pcs: r.pcs, name: `${x.name} ${groupLabel(x.layout, r.rg, r.cg)}`.trim(), item: { product_id: pid, row_group: r.rg, col_group: r.cg, damaged: d === 'yes' ? 1 : 0, boxes, value_cents: id in values ? values[id] : worth(x, r.rg, r.cg, r.pcs) } as ReturnItem };
    });
  });
  const bad = Object.values(grids).some((g) => g.some((c) => isBad(c.s))), ready = !bad && rows.length > 0 && rows.every((r) => r.item.value_cents !== null && !isBad(r.item.value_cents)), sum = rows.reduce((a, r) => a + (isBad(r.item.value_cents) ? 0 : r.item.value_cents ?? 0), 0);
  useEffect(() => set(none ? [] : ready ? rows.map((r) => r.item) : null, none ? 0 : sum), [JSON.stringify(rows.map((r) => r.item)), none, ready, sum]);
  if (waiting) return <p className="muted">Loading</p>;
  return <div className="stack">
    <Check on={none} set={setNone}>No goods to record, only the amount</Check>
    {!none && <><b>{inn ? 'What came back?' : 'What are you sending back?'}</b>
      <div className="chips">{prods.map((x) => { const n = rows.filter((r) => r.x === x).reduce((a, r) => a + r.pcs, 0), u = unitOf(x, boot.units); return <button type="button" key={x.id} className={'chip' + (x.id === at ? ' on' : '')} onClick={() => setAt(x.id)}>{x.name}{n > 0 && <small>{formatQty(n, u.pcs)} {u.label}</small>}</button>; })}</div>
      {p && <>{inn && <Seg label="Condition" v={damaged} set={setDamaged} opts={[['no', 'Good, back on the shelf'], ['yes', 'Damaged, not for sale']]} />}
        <p className="muted small">In {unitOf(p, boot.units).label}. Half dozen: 5.5. Pieces only: 0+3.</p>
        <SheetGrid key={key} title={p.name} layout={real(p.layout)} cells={grids[key] ?? []} unit={unitOf(p, boot.units).pcs} mode="count" set={(c) => setGrids({ ...grids, [key]: c })} /></>}
      {rows.map((r) => <div key={r.id} className="row"><span style={{ flex: 1 }}>{r.name}: <b>{formatQty(r.pcs, unitOf(r.x, boot.units).pcs)} {unitOf(r.x, boot.units).label}</b>{r.item.damaged ? <span className="muted small"> damaged</span> : ''}</span><span className="muted small">Rs</span><MoneyIn style={{ width: 130 }} v={r.item.value_cents} set={(v) => setValues({ ...values, [r.id]: v })} aria-label={`Value of ${r.name}`} /></div>)}
      {fixed !== undefined && rows.length > 0 && sum !== fixed && <p className="note">These values must come to the amount of the return.</p>}</>}
  </div>;
}
