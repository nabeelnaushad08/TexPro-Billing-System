import { Fragment, type KeyboardEvent } from 'react';
import { formatMoney, formatQty, found, summarise } from '../shared/calc';
import type { Cell, Layout } from '../shared/types';
import { QtyIn } from './ui';

export type Mode = 'order' | 'check' | 'view' | 'count';
export const cellOf = (cells: Cell[], r: string, c: string) => cells.find((x) => x.r === r && x.c === c);
export function setCell(cells: Cell[], r: string, c: string, change: Partial<Cell>): Cell[] {
  const old = cellOf(cells, r, c), next = { r, c, o: 0, s: null, ...old, ...change };
  return [...cells.filter((x) => x !== old), next].filter((x) => x.o !== 0 || x.s !== null);
}
/** On a sheet like socks every box has its own price, so the lower table would only repeat the boxes. */
export const hasSummary = (l: Layout) => l.rowGroups.length < l.rows.length || l.colGroups.length < l.cols.length;

function move(e: KeyboardEvent<HTMLInputElement>) {
  const el = e.currentTarget, all = [...el.closest('table')!.querySelectorAll<HTMLInputElement>('input.cell')];
  const [r, c] = [Number(el.dataset.r), Number(el.dataset.c)];
  const go = (dr: number, dc: number) => { const t = all.find((x) => Number(x.dataset.r) === r + dr && Number(x.dataset.c) === c + dc); if (t) { e.preventDefault(); t.focus(); } };
  if (e.key === 'Enter' || e.key === 'ArrowDown') go(1, 0);
  else if (e.key === 'ArrowUp') go(-1, 0);
  else if (e.key === 'ArrowRight' && el.selectionEnd === el.value.length) go(0, 1);
  else if (e.key === 'ArrowLeft' && (el.selectionStart === 0)) go(0, -1);
}

interface Props {
  title: string; layout: Layout; cells: Cell[]; unit: number; mode: Mode; set?: (cells: Cell[]) => void; setLayout?: (l: Layout) => void;
  hint?: (r: string, c: string) => { text: string; bad: boolean } | null;
  /** Only for looking: what happens when a box is pressed, and an extra class for its colour. */
  onBox?: (r: string, c: string) => void; tone?: (r: string, c: string) => string;
}
export function SheetGrid({ title, layout: l, cells, unit, mode, set, setLayout, hint, onBox, tone }: Props) {
  const colClass = (i: number) => (l.cols[i - 1]?.group !== l.cols[i].group ? ' gl' : '') + (l.cols[i + 1]?.group !== l.cols[i].group ? ' gr' : '');
  const gap = (i: number) => i > 0 && l.cols[i - 1].group !== l.cols[i].group;
  return <div className="sheetwrap"><table className="sheet">
    <thead><tr><th className="name" scope="col">{title}</th><td className="gap" />{l.cols.map((c, i) => <Fragment key={c.id}>{gap(i) && <td className="gap" />}<th scope="col" className={'size' + colClass(i)}>{c.label}</th></Fragment>)}</tr></thead>
    <tbody><tr className="sp"><td /></tr>
      {l.rows.map((r, ri) => <tr key={r.id} className={(ri === 0 || l.rows[ri - 1].group !== r.group ? 'first ' : '') + (ri === l.rows.length - 1 ? 'last' : '')}>
        <th scope="row" className="rl">{r.blank && setLayout ? <input className="blankname" placeholder="Other" aria-label="Name for the empty row" maxLength={40} value={r.label} onChange={(e) => setLayout({ ...l, rows: l.rows.map((x) => (x.id === r.id ? { ...x, label: e.target.value } : x)) })} /> : r.label || '\u00a0'}</th>
        <td className="gap" />
        {l.cols.map((c, ci) => {
          const x = cellOf(cells, r.id, c.id), name = `${title} ${r.label || 'other'} ${c.label}`, nav = { 'data-r': ri, 'data-c': ci, onKeyDown: move };
          const state = mode === 'check' || mode === 'view' ? (x && x.s !== null && !Number.isNaN(x.s) ? (x.s < x.o ? ' short' : ' ok') : '') : '';
          const h = hint?.(r.id, c.id);
          return <Fragment key={c.id}>{gap(ci) && <td className="gap" />}<td className={'bx' + colClass(ci) + state + (tone?.(r.id, c.id) ?? '')}>
            {(mode === 'order' || mode === 'count') && <QtyIn className="cell" unit={unit} aria-label={name} v={x ? (mode === 'count' ? x.s : x.o === 0 ? null : x.o) : null} set={(v) => set!(setCell(cells, r.id, c.id, mode === 'count' ? { s: v } : { o: v ?? 0, s: null }))} {...nav} />}
            {mode === 'check' && <div className="chk">
              {x?.o ? <button type="button" tabIndex={-1} title="Tap when all of these are found" aria-label={`${name}: all ${formatQty(x.o, unit)} found`} onClick={() => set!(setCell(cells, r.id, c.id, { s: x.s === x.o ? null : x.o }))}>{x.s === x.o ? '✓ ' : ''}{formatQty(x.o, unit)}</button> : <span />}
              <QtyIn className="cell" unit={unit} aria-label={`${name} found`} placeholder={x?.o ? '?' : ''} v={x?.s ?? null} set={(v) => set!(setCell(cells, r.id, c.id, { s: v }))} {...nav} />
            </div>}
            {onBox && <button type="button" className="v press" aria-label={`${name}: ${x ? formatQty(found(x), unit) : 'not counted'}`} onClick={() => onBox(r.id, c.id)}>{x && formatQty(found(x), unit)}</button>}
            {mode === 'view' && !onBox && x && <div className="v"><span>{x.s !== null && x.s !== x.o && x.o > 0 && <s>{formatQty(x.o, unit)}</s>}{formatQty(found(x), unit)}</span></div>}
            {h && <span className={'hintb' + (h.bad ? ' bad' : '')}>{h.text}</span>}
          </td></Fragment>;
        })}
      </tr>)}
    </tbody>
  </table></div>;
}

export function SheetSummary({ title, layout: l, cells, unit, unitLabel, rate }: { title: string; layout: Layout; cells: Cell[]; unit: number; unitLabel: string; rate?: (rg: string, cg: string) => number | null }) {
  const clean = cells.filter((c) => !Number.isNaN(c.o) && !Number.isNaN(c.s as number)), s = summarise(l, clean);
  return <div className="scroll">
    {hasSummary(l) && <table className="sum"><thead><tr><th />{l.colGroups.map((g) => <th key={g.id} scope="col">{g.label || 'Total'}</th>)}</tr></thead>
      <tbody>{l.rowGroups.map((g) => <tr key={g.id}><th scope="row">{g.label || title}</th>{l.colGroups.map((c) => { const n = s.get(g.id, c.id), p = rate?.(g.id, c.id); return <td key={c.id}>{n ? formatQty(n, unit) : '\u00a0'}{rate && <span className="rate">{p === null || p === undefined ? 'no price' : `@ ${formatMoney(p)}`}</span>}</td>; })}</tr>)}</tbody></table>}
    <div><div className="grand"><span>{title} total {unitLabel}</span><b>{formatQty(s.total, unit)}</b></div></div>
  </div>;
}
