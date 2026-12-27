import { useEffect, useMemo, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { formatMoney, formatPercent, formatQty, parseMoney, parsePercent, parseQty } from '../shared/calc';
import type { Customer } from '../shared/types';
import { newId, put } from './api';
import { useStore } from './store';

const PATHS: Record<string, string> = {
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3', home: 'M3 11 12 4l9 7v9h-6v-6H9v6H3z', orders: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h4', bills: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6', people: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-7 7-7s7 3 7 7M17 4a4 4 0 0 1 0 7M19 15c2 1 3 3 3 6',
  cheque: 'M2 6h20v12H2zM6 14h6M6 10h12', products: 'M3 4h18v16H3zM3 10h18M9 10v10M15 10v10', stock: 'M3 8 12 3l9 5v9l-9 4-9-4zM3 8l9 5 9-5M12 13v8', factory: 'M3 21V9l6 4V9l6 4V4h6v17z', expense: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM10 8h4M10 12h4', pay: 'M2 7h20v11H2zM12 15a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM5 4h14',
  send: 'M3 11 21 3l-7 18-3-7zM11 14 21 3', report: 'M4 20V10M10 20V4M16 20v-8M22 20H2', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M10 14v6', bell: 'M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4', alarm: 'M12 9v4M12 17h.01M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', menu: 'M3 6h18M3 12h18M3 18h18', plus: 'M12 5v14M5 12h14', truck: 'M2 6h12v11H2zM14 10h4l4 4v3h-8zM6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', pin: 'M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', route: 'M3 11 21 3l-8 18-2-8z', phone: 'M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z',
  tag: 'M3 12V3h9l9 9-9 9zM7.5 7.5h.01',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
};
export const Icon = ({ n }: { n: string }) => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[n]} /></svg>;

export const F = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <label className="f"><span>{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>;
export const Check = ({ on, set, children, disabled }: { on: boolean; set: (v: boolean) => void; children: ReactNode; disabled?: boolean }) => <label className="check"><input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} />{children}</label>;
export const Text = ({ v, set, ...p }: { v: string; set: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) => <input className="in" value={v} onChange={(e) => set(e.target.value)} {...p} />;
export const Badge = ({ c = '', children }: { c?: string; children: ReactNode }) => <span className={'badge ' + c}>{children}</span>;
export const Rs = ({ v }: { v: number }) => <span className="nowrap">Rs {formatMoney(v)}</span>;
export function Seg<T extends string>({ v, set, opts, label }: { v: T; set: (v: T) => void; opts: [T, string][]; label: string }) {
  return <div className="seg" role="group" aria-label={label}>{opts.map(([k, l]) => <button type="button" key={k} className={k === v ? 'on' : ''} aria-pressed={k === v} onClick={() => set(k)}>{l}</button>)}</div>;
}
export function Tabs<T extends string>({ v, set, opts }: { v: T; set: (v: T) => void; opts: [T, string][] }) {
  return <div className="tabs" role="tablist">{opts.map(([k, l]) => <button key={k} role="tab" aria-selected={k === v} className={k === v ? 'on' : ''} onClick={() => set(k)}>{l}</button>)}</div>;
}

/** A box for a number that is typed as text. The value is null when empty and NaN while it cannot be read. */
export function NumIn({ v, set, parse, format, className = 'in num', ...p }: { v: number | null; set: (v: number | null) => void; parse: (t: string) => number | null; format: (n: number) => string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const show = (n: number | null) => (n === null || Number.isNaN(n) ? '' : format(n));
  const [t, setT] = useState(() => show(v));
  useEffect(() => { if (!Object.is(parse(t), v)) setT(show(v)); }, [v, parse]);
  const bad = Number.isNaN(parse(t) ?? 0);
  return <input {...p} className={className + (bad ? ' err' : '')} aria-invalid={bad} inputMode="decimal" autoComplete="off" value={t}
    onChange={(e) => { setT(e.target.value); set(parse(e.target.value)); }} onFocus={(e) => { e.target.select(); p.onFocus?.(e); }} onBlur={(e) => { if (!bad) setT(show(parse(t))); p.onBlur?.(e); }} />;
}
type NumProps = { v: number | null; set: (v: number | null) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>;
export const MoneyIn = (p: NumProps) => <NumIn parse={parseMoney} format={formatMoney} {...p} />;
export const PercentIn = (p: NumProps) => <NumIn parse={parsePercent} format={formatPercent} {...p} />;
const whole = (t: string) => (t.trim() === '' ? null : /^\d{1,7}$/.test(t.trim()) ? Number(t) : NaN);
export const WholeIn = (p: NumProps) => <NumIn parse={whole} format={String} {...p} />;
export function QtyIn({ unit, ...p }: NumProps & { unit: number }) {
  const parse = useMemo(() => (t: string) => parseQty(t, unit), [unit]);
  return <NumIn parse={parse} format={(n) => formatQty(n, unit)} {...p} />;
}
export const isBad = (...v: (number | null | undefined)[]) => v.some((x) => Number.isNaN(x as number));

export function Modal({ title, close, children, wide }: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title} onCancel={(e) => { e.preventDefault(); close(); }}><div className="dh"><h2>{title}</h2><button className="x" type="button" onClick={close} aria-label="Close">×</button></div><div className="db">{children}</div></dialog>;
}

/** A button that waits for the work to finish, so a double tap can never save twice. */
export function Do({ act, children, className = 'btn', ask, done, disabled }: { act: () => Promise<unknown>; children: ReactNode; className?: string; ask?: string; done?: string; disabled?: boolean }) {
  const { toast } = useStore(), [busy, setBusy] = useState(false);
  return <button type="button" className={className} disabled={busy || disabled} onClick={async (e) => {
    e.stopPropagation();
    if (ask && !confirm(ask)) return;
    setBusy(true);
    try { await act(); if (done) toast(done); } catch (err) { toast((err as Error).message, true); } finally { setBusy(false); }
  }}>{children}</button>;
}

export interface Opt { id: string; label: string; detail?: string }
export function Combo({ opts, v, pick, placeholder, onNew, newLabel, free, autoFocus }: { opts: Opt[]; v: string; pick: (o: Opt) => void; placeholder: string; onNew?: (text: string) => void; newLabel?: string; free?: (text: string) => void; autoFocus?: boolean }) {
  const [t, setT] = useState(v), [open, setOpen] = useState(false), [at, setAt] = useState(0);
  useEffect(() => setT(v), [v]);
  const words = t.toLowerCase().split(/\s+/).filter(Boolean);
  const list = (t === v && !free ? opts : opts.filter((o) => words.every((w) => `${o.label} ${o.detail ?? ''}`.toLowerCase().includes(w)))).slice(0, 60);
  const choose = (o: Opt) => { setT(o.label); setOpen(false); pick(o); };
  return <div className="combo" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) { setOpen(false); if (!free) setT(v); } }}>
    <input className="in" role="combobox" aria-expanded={open} aria-label={placeholder} placeholder={placeholder} value={t} autoFocus={autoFocus} autoComplete="off"
      onFocus={(e) => { e.target.select(); setOpen(true); setAt(0); }} onChange={(e) => { setT(e.target.value); setOpen(true); setAt(0); free?.(e.target.value); }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(at + 1, list.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(at - 1, 0)); }
        else if (e.key === 'Enter' && open) { e.preventDefault(); if (list[at]) choose(list[at]); else setOpen(false); } else if (e.key === 'Escape') setOpen(false);
      }} />
    {open && (list.length > 0 || onNew) && <div className="drop">
      {list.map((o, i) => <button type="button" key={o.id} className={'opt' + (i === at ? ' on' : '')} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(o)}>{o.label}{o.detail && <span className="muted small"> &nbsp;{o.detail}</span>}</button>)}
      {onNew && <button type="button" className="opt strong" onMouseDown={(e) => e.preventDefault()} onClick={() => { setOpen(false); onNew(t === v ? '' : t); }}>+ {newLabel}{t && t !== v ? ` "${t}"` : ''}</button>}
    </div>}
  </div>;
}

export const blankCustomer = (name = ''): Customer => ({ id: newId(), name, contact: '', town: '', phone: '', whatsapp: '', email: '', address: '', phone2: '', lat: null, lng: null, discount_bp: 0, discount_show: 'full', discounts: {}, details: [], bill_type: null, credit_days: 0, credit_limit_cents: 0, opening_cents: 0, notes: '', active: 1 });
export function CustomerPick({ id, set, disabled }: { id: string | null; set: (id: string) => void; disabled?: boolean }) {
  const { boot, reload, can } = useStore(), [adding, setAdding] = useState<Customer | null>(null);
  const cur = boot.customers.find((c) => c.id === id);
  if (disabled) return <div className="in" style={{ background: 'var(--soft)' }}>{cur?.name}</div>;
  return <>
    <Combo v={cur?.name ?? ''} placeholder="Type the shop name" opts={boot.customers.filter((c) => c.active).map((c) => ({ id: c.id, label: c.name, detail: c.town }))} pick={(o) => set(o.id)} newLabel="Add new customer" onNew={can('customers.edit') ? (t) => setAdding(blankCustomer(t)) : undefined} />
    {adding && <Modal title="New customer" close={() => setAdding(null)}><div className="stack">
      <F label="Shop or customer name"><Text v={adding.name} set={(name) => setAdding({ ...adding, name })} autoFocus /></F>
      <div className="cols"><F label="Town"><Text v={adding.town} set={(town) => setAdding({ ...adding, town })} /></F><F label="Phone"><Text v={adding.phone} set={(phone) => setAdding({ ...adding, phone })} inputMode="tel" /></F></div>
      <div className="row end"><Do className="btn main-btn" act={async () => { await put('customers/' + adding.id, adding); await reload(); set(adding.id); setAdding(null); }}>Add customer</Do></div>
    </div></Modal>}
  </>;
}
export const ORDER_STATUS: Record<string, [string, string]> = { open: ['To check', 'amber'], checked: ['To bill', 'blue'], billed: ['To deliver', 'blue'], delivered: ['Delivered', 'green'], cancelled: ['Cancelled', 'red'], sent: ['Sent', 'blue'], received: ['Received', 'green'] };
export const OrderBadge = ({ s, kind }: { s: string; kind?: string }) => <Badge c={ORDER_STATUS[s]?.[1]}>{kind === 'supplier' && s === 'open' ? 'Not sent' : ORDER_STATUS[s]?.[0]}</Badge>;
export function billState(i: { total_cents: number; paid_cents?: number; void: number; due_date: string | null }, now: string): [string, string] {
  if (i.void) return ['Cancelled', 'red'];
  const left = i.total_cents - (i.paid_cents ?? 0);
  if (left <= 0) return ['Paid', 'green'];
  if (i.due_date && i.due_date < now) return ['Overdue', 'red'];
  return i.paid_cents ? ['Part paid', 'amber'] : ['Not paid', 'amber'];
}
export function csv(name: string, rows: (string | number)[][]) {
  // A leading = + - @ would run as a formula in Excel, so text that starts with one gets a quote mark.
  const cell = (x: string | number) => (typeof x === 'number' ? String(x) : `"${(/^[=+\-@\t]/.test(x) ? "'" + x : x).replace(/"/g, '""')}"`);
  save(new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }), name + '.csv');
}
export function save(b: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
