// Goods given out for labeling and packing. The office gives, checks and pays; the person sees only their own sheet.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { formatMoney, formatQty, niceDate, today } from '../../shared/calc';
import { DOZEN, type Due, type LabelBatch, type LabelLine, type LabelOverview, type LabelPayment, type LabelSheet, type Material, addMonths, doz, dueOf, monthEnd, monthName, outOf, readyOf } from '../../shared/labeling';
import type { Cell } from '../../shared/types';
import { get, newId, post, put } from '../api';
import { unitOf } from '../Boxes';
import { labelDoc } from '../docs';
import { Pic } from '../Picture';
import { usePaper } from '../Share';
import { print } from '../device';
import { toPdf } from '../print';
import { SheetGrid } from '../SheetGrid';
import { A, Loading, nav, useLoad, useStore, useUnsaved } from '../store';
import { Badge, Combo, Do, F, Icon, isBad, Modal, MoneyIn, QtyIn, Rs, save as saveFile, Seg, Text, WholeIn } from '../ui';

const thisMonth = () => today().slice(0, 7);
const sumOf = (l: { pcs: number }[]) => l.reduce((a, x) => a + x.pcs, 0);
const Empty = ({ children }: { children: ReactNode }) => <p className="empty muted">{children}</p>;
const Month = ({ v, set }: { v: string; set: (m: string) => void }) => <div className="month"><button className="btn sm" aria-label="Month before" onClick={() => set(addMonths(v, -1))}>‹</button><b>{monthName(v)}</b><button className="btn sm" aria-label="Month after" disabled={v >= thisMonth()} onClick={() => set(addMonths(v, 1))}>›</button></div>;

/* ---------- the office ---------- */
export function Labeling() {
  const { can } = useStore();
  return can('labeling.manage') ? <Office /> : <><div className="head"><h1>Your labeling work</h1></div><MyLabeling /></>;
}
function Office() {
  const { can, owner } = useStore(), l = useLoad<LabelOverview>('labeling'), [edit, setEdit] = useState(false);
  return <><div className="head"><h1 className="grow">Labeling</h1>{can('labeling.pay') && l.data && <button className="btn" onClick={() => setEdit(true)}>Pay for a dozen: Rs {formatMoney(l.data.rate_cents!)}</button>}</div>
    <Loading of={l}>{() => l.data!.workers.length ? <section className="panel flush scroll"><h2>People who label and pack</h2><table className="table cards"><thead><tr><th>Name</th><th className="num">With them</th><th className="num">Ready to collect</th>{can('labeling.pay') && <th className="num">To pay</th>}<th /></tr></thead><tbody>{l.data!.workers.map((w) => <tr key={w.id} className="go" onClick={() => nav('/labeling/' + w.id)}>
      <td className="strong"><A to={'/labeling/' + w.id} onClick={(e) => e.stopPropagation()}>{w.name}</A>{!w.active && <span className="muted small"> no longer does this work</span>}</td><td className="num" data-l="With them">{doz(w.out)}</td><td className="num" data-l="Ready to collect">{w.ready > 0 ? <Badge c="green">{doz(w.ready)}</Badge> : doz(0)}</td>{can('labeling.pay') && <td className="num strong" data-l="To pay"><Rs v={w.due!.total_cents} /></td>}
      <td className="num">{!!w.active && <A className="btn sm" to={`/labeling/${w.id}/give`} onClick={(e) => e.stopPropagation()}>Give goods</A>}</td></tr>)}</tbody></table></section>
      : <div className="panel empty"><p>Nobody does labeling yet. Add each person under Settings, People, and choose "Labeling and packing" as their work.</p>{owner && <A className="btn main-btn" to="/settings?tab=users">Add a person</A>}</div>}</Loading>
    {edit && <Rules start={l.data!} close={() => setEdit(false)} done={() => { setEdit(false); l.reload(); }} />}</>;
}
function Rules({ start, close, done }: { start: LabelOverview; close: () => void; done: () => void }) {
  const [rate, setRate] = useState<number | null>(start.rate_cents), [m, setM] = useState([...start.materials, '']);
  return <Modal title="Pay and materials" close={close}><div className="stack">
    <F label="Pay for one dozen (Rs)" hint="Used for everything not paid yet. Payments already made keep their own rate."><MoneyIn v={rate} set={setRate} aria-label="Pay for one dozen" /></F>
    <div><b>Materials you usually give</b><div className="stack" style={{ gap: 8, marginTop: 8 }}>{m.map((x, i) => <Text key={i} v={x} set={(v) => setM([...m.map((y, k) => (k === i ? v : y)), ...(i === m.length - 1 && v ? [''] : [])])} placeholder="Add another" aria-label={`Material ${i + 1}`} maxLength={40} />)}</div></div>
    <div className="row end"><Do className="btn main-btn" done="Saved" act={async () => { if (!rate || isBad(rate)) throw new Error('Type the pay for a dozen'); await put('labeling/settings', { rate_cents: rate, materials: m.map((x) => x.trim()).filter(Boolean) }); done(); }}>Save</Do></div></div></Modal>;
}

type Ask = 'back' | 'fare' | 'pay' | null;
export function LabelingPerson({ id }: { id: string }) {
  const { can } = useStore(), [month, setMonth] = useState(thisMonth), l = useLoad<LabelSheet>(`labeling/workers/${id}?month=${month}`), [ask, setAsk] = useState<Ask>(null), [show, setShow] = useState<string | null>(null);
  const done = () => { setAsk(null); setShow(null); l.reload(); };
  return <><Loading of={l}>{() => {
    const s = l.data!, open = s.batches.flatMap((b) => b.lines).filter((x) => outOf(x) > 0), here = (x: { date: string }) => x.date.slice(0, 7) === month, back = s.receipts.filter(here), fares = s.fares.filter(here), older = s.receipts.some((r) => !r.payment_id && r.date < month + '-01') || s.fares.some((f) => !f.payment_id && f.paid_by === 'worker' && f.date < month + '-01');
    return <>
      <div className="head"><h1 className="grow">{s.worker.name}</h1><Month v={month} set={setMonth} /><PrintSheet s={s} /></div>
      <div className="row" style={{ marginBottom: 18 }}><A className="btn main-btn" to={`/labeling/${id}/give`}><Icon n="plus" />Give goods</A><button className="btn" disabled={!open.length} onClick={() => setAsk('back')}>Goods came back</button><button className="btn" onClick={() => setAsk('fare')}>Add transport</button>{can('labeling.pay') && <button className="btn" disabled={!s.due!.total_cents} onClick={() => setAsk('pay')}>Pay</button>}</div>
      <div className="figs"><div><span>With them now</span><b>{doz(open.reduce((a, x) => a + outOf(x), 0))}</b></div><div><span>They say it is finished</span><b>{doz(open.reduce((a, x) => a + readyOf(x), 0))}</b><span>ready to collect</span></div><div><span>Received in {monthName(month)}</span><b>{doz(sumOf(back))}</b></div>{s.due && <div><span>To pay now</span><b>{formatMoney(s.due.total_cents)}</b><DueLine d={s.due} rate={s.rate_cents!} />{older && <span> Includes earlier months</span>}</div>}</div>
      <Batches s={s} month={month} edit />
      <Received s={s} rows={back} remove={async (rid) => { await post(`labeling/receipts/${rid}/remove`); l.reload(); }} />
      <Fares rows={fares} name={s.worker.name} remove={async (fid) => { await post(`labeling/fares/${fid}/remove`); l.reload(); }} />
      {can('labeling.pay') && <Payments s={s} open={setShow} />}
      {ask === 'back' && <Back s={s} close={() => setAsk(null)} done={done} />}{ask === 'fare' && <FareForm s={s} close={() => setAsk(null)} done={done} />}{ask === 'pay' && <Pay s={s} close={() => setAsk(null)} done={done} />}
    </>;
  }}</Loading>{show && <PaymentView id={show} close={() => setShow(null)} done={done} />}</>;
}
const DueLine = ({ d, rate }: { d: Due; rate: number }) => <span>{doz(d.pcs)} at {formatMoney(rate)}{d.fares_cents > 0 && `, transport ${formatMoney(d.fares_cents)}`}</span>;
const signatureOf = async (s: LabelSheet) => { const p = s.payments.find((x) => x.month === s.month && x.signed_at); return p ? ((await get<LabelPayment>('labeling/payments/' + p.id)).signature ?? null) : null; };
function PrintSheet({ s }: { s: LabelSheet }) {
  const { boot, toast } = useStore(), [paper] = usePaper('sheet'), doc = async () => labelDoc(s, boot.company, await signatureOf(s));
  return <div className="row"><Do act={async () => { const said = await print(await doc(), paper); if (said) toast(said); }}>Print</Do><Do act={async () => { const f = await toPdf(await doc(), paper); saveFile(f, f.name); }}>Save PDF</Do></div>;
}
const state = (l: LabelLine): [string, string] => (!outOf(l) ? ['All back', 'green'] : l.back_pcs + l.lost_pcs ? ['Part back', 'amber'] : ['Issued', 'blue']);
const Materials = ({ m }: { m: Material[] }) => (m.length ? <p style={{ padding: '10px 18px' }}><span className="muted">With it: </span>{m.map((x) => `${x.name} ${x.qty}`).join(', ')}</p> : null);

function Batches({ s, month, edit }: { s: LabelSheet; month: string; edit?: boolean }) {
  if (!s.batches.length) return <section className="panel flush"><h2>Given out</h2><Empty>Nothing was given in {monthName(month)}, and nothing older is still out.</Empty></section>;
  return <>{s.batches.map((b) => <section key={b.id} className="panel flush"><div className="row" style={{ padding: '14px 18px' }}><h2 className="grow" style={{ flex: 1 }}>{niceDate(b.date)}, {b.number}</h2>{b.date < month + '-01' && <Badge c="amber">Earlier month</Badge>}{edit && <A className="btn sm" to={`/labeling/${s.worker.id}/give?batch=${b.id}`}>Change</A>}</div>
    {b.lines.length > 0 && <table className="table cards lab"><thead><tr><th>Item</th><th className="num">Given</th><th className="num">Finished</th><th className="num">Back</th><th className="num">Still out</th><th /></tr></thead><tbody>{b.lines.map((l) => <tr key={l.id}><td className="strong wide">{l.description}</td><td className="num" data-l="Given">{doz(l.pcs)}</td><td className="num" data-l="Finished">{l.done_pcs ? doz(l.done_pcs) : ''}</td><td className="num" data-l="Back">{l.back_pcs ? doz(l.back_pcs) : ''}</td><td className="num strong" data-l="Still out">{outOf(l) ? doz(outOf(l)) : ''}</td><td><Badge c={state(l)[1]}>{state(l)[0]}</Badge>{l.lost_pcs > 0 && <> <Badge c="red">{doz(l.lost_pcs)} lost</Badge></>}</td></tr>)}</tbody></table>}
    <Materials m={b.materials} />{b.notes && <p className="muted" style={{ padding: '0 18px 12px' }}>{b.notes}</p>}</section>)}</>;
}
function Received({ s, rows, remove }: { s: LabelSheet; rows: LabelSheet['receipts']; remove?: (id: string) => Promise<void> }) {
  return <section className="panel flush"><h2>Received and checked in {monthName(s.month)}</h2>{rows.length ? <table className="table cards lab"><thead><tr><th>Date</th><th>Items</th><th className="num">Dozens</th><th /></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td className="nowrap">{niceDate(r.date)}</td>
    <td className="wide">{r.lines.map((x) => <div key={x.line_id}>{x.description}: <b>{doz(x.pcs)}</b>{x.lost_pcs > 0 && <span className="bad"> {doz(x.lost_pcs)} lost or damaged</span>} <span className="muted small">{x.number}</span></div>)}{r.notes && <span className="muted small">{r.notes}</span>}</td><td className="num strong">{formatQty(r.pcs, DOZEN)}</td>
    <td className="num">{r.payment_id ? <Badge c="green">Paid</Badge> : <>{s.due && <Badge>Not paid yet</Badge>} {remove && <Do className="link" ask="Take this off? The goods will show as still with the person." done="Taken off" act={() => remove(r.id)}>Remove</Do>}</>}</td></tr>)}</tbody></table> : <Empty>Nothing yet.</Empty>}</section>;
}
function Fares({ rows, name, remove }: { rows: LabelSheet['fares']; name: string; remove?: (id: string) => Promise<void> }) {
  if (!rows.length) return null;
  return <section className="panel flush"><h2>Transport</h2><table className="table cards"><thead><tr><th>Date</th><th>Paid by</th><th className="num">Rs.</th><th /></tr></thead><tbody>{rows.map((f) => <tr key={f.id}><td>{niceDate(f.date)}</td><td>{f.paid_by === 'company' ? 'Company' : name}{(f.number || f.notes) && <span className="muted small"> {[f.number, f.notes].filter(Boolean).join(', ')}</span>}</td><td className="num strong">{formatMoney(f.amount_cents)}</td>
    <td className="num">{f.paid_by === 'company' || f.payment_id ? <Badge c="green">✓ Paid</Badge> : <Badge c="amber">To give back</Badge>} {remove && !f.payment_id && <Do className="link" ask="Remove this transport cost?" done="Removed" act={() => remove(f.id)}>Remove</Do>}</td></tr>)}</tbody></table></section>;
}
function Payments({ s, open }: { s: LabelSheet; open: (id: string) => void }) {
  return <section className="panel flush"><h2>Payments</h2>{s.payments.length ? <table className="table cards"><thead><tr><th>Month</th><th>Paid on</th><th>For</th><th className="num">Rs.</th><th /></tr></thead><tbody>{s.payments.map((p) => <tr key={p.id} className="go" onClick={() => open(p.id)}><td className="strong"><button className="link" onClick={(e) => { e.stopPropagation(); open(p.id); }}>{monthName(p.month)}</button></td><td>{niceDate(p.date)}</td><td><DueLine d={{ ...p, total_cents: p.amount_cents }} rate={p.rate_cents} /></td><td className="num strong">{formatMoney(p.amount_cents)}</td><td>{p.signed_at ? <Badge c="green">✓ Paid and signed</Badge> : <Badge c="amber">Not signed yet</Badge>}</td></tr>)}</tbody></table> : <Empty>No payments yet.</Empty>}</section>;
}

function Back({ s, close, done }: { s: LabelSheet; close: () => void; done: () => void }) {
  const rows = [...s.batches].reverse().flatMap((b) => b.lines.filter((l) => outOf(l) > 0).map((l) => ({ ...l, b }))), [id] = useState(newId), [day, setDay] = useState(today), [got, setGot] = useState<Record<string, number | null>>({}), [lost, setLost] = useState<Record<string, number | null>>({}), [some, setSome] = useState(false), [notes, setNotes] = useState(''), [fare, setFare] = useState<number | null>(null), [by, setBy] = useState<'company' | 'worker'>('worker'), [fid] = useState(newId);
  const n = (v?: number | null) => (v && !isBad(v) ? v : 0), over = rows.find((l) => n(got[l.id]) + n(lost[l.id]) > outOf(l)), bad = isBad(...Object.values(got), ...Object.values(lost), fare), total = rows.reduce((a, l) => a + n(got[l.id]), 0), gone = rows.reduce((a, l) => a + n(lost[l.id]), 0);
  return <Modal title={`Goods back from ${s.worker.name}`} close={close} wide><div className="stack"><p>Type what you received and checked, in dozens. Leave the rest empty: it stays on the list for another day. Half a dozen is 5.5, dozens and pieces 5+3.</p>
    <div style={{ width: 190 }}><F label="Date"><input className="in" type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} /></F></div>
    <table className="table cards lab"><thead><tr><th>Item</th><th>Given</th><th className="num">Still out</th><th className="num">Received</th>{some && <th className="num">Lost or damaged</th>}</tr></thead><tbody>{rows.map((l) => <tr key={l.id}><td className="strong wide">{l.description}</td><td className="muted small">{niceDate(l.b.date)}, {l.b.number}</td><td className="num">{doz(outOf(l))}{readyOf(l) > 0 && <span className="good small"><br />{doz(readyOf(l))} finished</span>}</td>
      <td className="wide" data-l="Received"><div className="doing"><QtyIn unit={DOZEN} v={got[l.id] ?? null} set={(v) => setGot({ ...got, [l.id]: v })} aria-label={`Received ${l.description} ${l.b.number}`} /><button type="button" className="btn sm" onClick={() => setGot({ ...got, [l.id]: outOf(l) - n(lost[l.id]) })}>All</button></div></td>{some && <td className="wide" data-l="Lost or damaged"><div className="doing"><QtyIn unit={DOZEN} v={lost[l.id] ?? null} set={(v) => setLost({ ...lost, [l.id]: v })} aria-label={`Lost ${l.description} ${l.b.number}`} /></div></td>}</tr>)}</tbody></table>
    {!some && <div><button className="link" onClick={() => setSome(true)}>Some will never come back (lost or damaged)</button></div>}
    {some && <p className="muted small">Lost and damaged pieces are not paid for, and they are taken out of the stock.</p>}
    {over && <p className="note red">Only {doz(outOf(over))} of {over.description} are still out.</p>}
    <F label={gone ? 'What happened to the lost or damaged pieces?' : 'Note'}><Text v={notes} set={setNotes} maxLength={300} aria-label="Note" /></F>
    <FareIn v={fare} set={setFare} by={by} setBy={setBy} name={s.worker.name} />
    <div className="row end"><b style={{ flex: 1 }}>{doz(total)} received</b><Do className="btn main-btn" disabled={bad || !!over || !(total + gone) || (gone > 0 && !notes.trim())} done="Received goods saved" act={async () => { await put('labeling/receipts/' + id, { worker_id: s.worker.id, date: day, notes, lines: rows.map((l) => ({ line_id: l.id, pcs: n(got[l.id]), lost: n(lost[l.id]) })).filter((x) => x.pcs + x.lost), ...(fare ? { fare: { id: fid, amount_cents: fare, paid_by: by } } : {}) }); done(); }}>Save</Do></div></div></Modal>;
}
const FareIn = ({ v, set, by, setBy, name }: { v: number | null; set: (v: number | null) => void; by: 'company' | 'worker'; setBy: (v: 'company' | 'worker') => void; name: string }) => <div className="row" style={{ alignItems: 'end' }}><div style={{ width: 170 }}><F label="Transport (Rs)"><MoneyIn v={v} set={set} aria-label="Transport" placeholder="None" /></F></div>{!!v && !isBad(v) && <Seg label="Who paid the transport" v={by} set={setBy} opts={[['company', 'We paid it'], ['worker', `${name.split(' ')[0]} paid it`]]} />}{!!v && by === 'worker' && <span className="muted small">Given back with the next payment.</span>}</div>;
function FareForm({ s, close, done }: { s: LabelSheet; close: () => void; done: () => void }) {
  const [id] = useState(newId), [day, setDay] = useState(today), [v, set] = useState<number | null>(null), [by, setBy] = useState<'company' | 'worker'>('worker'), [notes, setNotes] = useState('');
  return <Modal title="Transport" close={close}><div className="stack"><div style={{ width: 190 }}><F label="Date"><input className="in" type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} /></F></div><FareIn v={v} set={set} by={by} setBy={setBy} name={s.worker.name} /><F label="Note"><Text v={notes} set={setNotes} maxLength={200} /></F>
    <div className="row end"><Do className="btn main-btn" disabled={!v || isBad(v)} done="Transport saved" act={async () => { await put('labeling/fares/' + id, { worker_id: s.worker.id, date: day, amount_cents: v, paid_by: by, notes }); done(); }}>Save</Do></div></div></Modal>;
}

/** A box to sign in with a finger, a pen or the mouse. Gives a small picture, or null while it is empty. */
function SignPad({ set }: { set: (v: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null), last = useRef<[number, number] | null>(null), [any, setAny] = useState(false);
  const at = (e: React.PointerEvent): [number, number] => { const r = ref.current!.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 600, ((e.clientY - r.top) / r.height) * 200]; };
  const line = (a: [number, number], b: [number, number]) => { const g = ref.current!.getContext('2d')!; g.lineWidth = 3; g.lineCap = 'round'; g.strokeStyle = '#111827'; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); };
  const end = () => { if (!last.current) return; last.current = null; setAny(true); set(ref.current!.toDataURL('image/png')); };
  return <div><canvas ref={ref} width={600} height={200} className="signpad" role="img" aria-label="Sign here" onPointerDown={(e) => { ref.current!.setPointerCapture(e.pointerId); last.current = at(e); line(last.current, last.current); }} onPointerMove={(e) => { if (last.current) { const p = at(e); line(last.current, p); last.current = p; } }} onPointerUp={end} onPointerCancel={end} />
    {any && <button type="button" className="link" style={{ marginTop: 6 }} onClick={() => { ref.current!.getContext('2d')!.clearRect(0, 0, 600, 200); setAny(false); set(null); }}>Clear and sign again</button>}</div>;
}
function Pay({ s, close, done }: { s: LabelSheet; close: () => void; done: () => void }) {
  const [id] = useState(newId), [upto, setUpto] = useState(s.month < thisMonth() ? monthEnd(s.month) : today()), [day, setDay] = useState(today), [rate, setRate] = useState<number | null>(s.rate_cents), [notes, setNotes] = useState(''), [sig, setSig] = useState<string | null>(null);
  const ok = !!rate && !isBad(rate) && !!upto && !!day, d = dueOf(s.receipts, s.fares, ok ? rate : 0, upto || '0'), left = s.batches.flatMap((b) => b.lines).reduce((a, l) => a + outOf(l), 0);
  return <Modal title={`Pay ${s.worker.name}`} close={close}><div className="stack">
    <div className="cols"><F label="For everything received up to"><input className="in" type="date" value={upto} onChange={(e) => setUpto(e.target.value)} /></F><F label="Paid on"><input className="in" type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} /></F><F label="Pay for one dozen (Rs)"><MoneyIn v={rate} set={setRate} aria-label="Pay for one dozen" /></F></div>
    <div className="totals" style={{ width: '100%' }}><div><span>{doz(d.pcs)} at {ok && formatMoney(rate)}</span><b>{formatMoney(d.work_cents)}</b></div>{d.fares_cents > 0 && <div><span>Transport they paid</span><b>{formatMoney(d.fares_cents)}</b></div>}<div className="big"><span>To pay</span><Rs v={d.total_cents} /></div></div>
    {left > 0 && <p className="note">{doz(left)} are still with {s.worker.name}. They are paid for after they come back.</p>}
    <F label="Note"><Text v={notes} set={setNotes} maxLength={300} /></F>
    <div><b>Signature of {s.worker.name}</b><p className="muted small" style={{ marginBottom: 6 }}>Sign here with a finger or the mouse. If they are not with you, leave it empty: they can sign from their own login.</p><SignPad set={setSig} /></div>
    <div className="row end"><Do className="btn main-btn" disabled={!ok || !d.total_cents} done="Payment saved" act={async () => { await put('labeling/payments/' + id, { worker_id: s.worker.id, upto, date: day, rate_cents: rate, notes, expect_total: d.total_cents, signature: sig }); done(); }}>Mark as paid</Do></div></div></Modal>;
}
function PaymentView({ id, close, done }: { id: string; close: () => void; done: () => void }) {
  const { can } = useStore(), l = useLoad<LabelPayment & { name: string }>('labeling/payments/' + id), [sig, setSig] = useState<string | null>(null);
  return <Modal title="Labeling payment" close={close}><Loading of={l}>{() => { const p = l.data!; return <div className="stack">
    <p><b>{p.name}</b>, {monthName(p.month)}. Paid on {niceDate(p.date)}.</p>
    <div className="totals" style={{ width: '100%' }}><div><span>{doz(p.pcs)} at {formatMoney(p.rate_cents)}</span><b>{formatMoney(p.work_cents)}</b></div>{p.fares_cents > 0 && <div><span>Transport</span><b>{formatMoney(p.fares_cents)}</b></div>}<div className="big"><span>Paid</span><Rs v={p.amount_cents} /></div></div>{p.notes && <p>{p.notes}</p>}
    {p.signature ? <div><img className="signed" src={p.signature} alt={`Signature of ${p.signed_name}`} /><span className="muted small">{p.signed_name}, {niceDate(new Date(Date.parse(p.signed_at!) + 5.5 * 36e5).toISOString())}</span></div>
      : <div><b>Sign here to say the money was received</b><div style={{ marginTop: 6 }}><SignPad set={setSig} /></div><div className="row end" style={{ marginTop: 10 }}><Do className="btn main-btn" disabled={!sig} done="Signed" act={async () => { await post(`labeling/payments/${id}/sign`, { signature: sig }); done(); }}>Save signature</Do></div></div>}
    {can('labeling.pay') && can('payments.remove') && <div><Do className="link bad" ask="Remove this payment? The work goes back to not paid." done="Payment removed" act={async () => { await post(`labeling/payments/${id}/remove`); done(); }}>Remove this payment</Do></div>}</div>; }}</Loading></Modal>;
}

/* ---------- giving goods out ---------- */
export function GiveOut({ person, batch }: { person: string; batch: string | null }) {
  const l = useLoad<LabelSheet>('labeling/workers/' + person), o = useLoad<LabelOverview>('labeling'), all = { data: l.data && o.data, error: l.error ?? o.error, reload: () => { l.reload(); o.reload(); } };
  // A batch of an earlier month that is all back is not on this month's sheet; the link then carries its month.
  return <Loading of={all}>{() => { const b = batch ? l.data!.batches.find((x) => x.id === batch) : undefined; return batch && !b ? <Older person={person} batch={batch} o={o.data!} /> : <GiveForm s={l.data!} o={o.data!} old={b} />; }}</Loading>;
}
function Older({ person, batch, o }: { person: string; batch: string; o: LabelOverview }) {
  const [back, setBack] = useState(1), l = useLoad<LabelSheet>(`labeling/workers/${person}?month=${addMonths(thisMonth(), -back)}`), b = l.data?.batches.find((x) => x.id === batch);
  useEffect(() => { if (l.data && !b && back < 24) setBack(back + 1); }, [l.data]);
  return b ? <GiveForm s={l.data!} o={o} old={b} /> : <div className="empty muted">{back < 24 ? 'Loading' : 'This batch was not found'}</div>;
}
function GiveForm({ s, o, old }: { s: LabelSheet; o: LabelOverview; old?: LabelBatch }) {
  const { boot, can } = useStore(), prods = boot.products.filter((p) => p.active || old?.lines.some((x) => x.product_id === p.id)).sort((a, b) => Number(/sock/i.test(b.name + b.category)) - Number(/sock/i.test(a.name + a.category)));
  const [id] = useState(() => old?.id ?? newId()), [fid] = useState(newId), [who, setWho] = useState(s.worker.id), [day, setDay] = useState(old?.date ?? today()), [notes, setNotes] = useState(old?.notes ?? ''), [at, setAt] = useState(old?.lines[0]?.product_id ?? prods[0]?.id ?? ''), [touched, setTouched] = useState(false);
  const [grids, setGrids] = useState<Record<string, Cell[]>>(() => { const g: Record<string, Cell[]> = {}; for (const x of old?.lines ?? []) (g[x.product_id] ??= []).push({ r: x.r, c: x.c, o: 0, s: x.pcs }); return g; });
  const [mats, setMats] = useState<{ name: string; qty: number | null }[]>(() => [...(old?.materials ?? []), ...o.materials.filter((n) => !old?.materials.some((m) => m.name.toLowerCase() === n.toLowerCase())).map((name) => ({ name, qty: null }))]), [other, setOther] = useState('');
  const [fare, setFare] = useState<number | null>(null), [by, setBy] = useState<'company' | 'worker'>('company'), [stock, setStock] = useState<any[]>([]), [out, setOut] = useState<any[]>([]);
  useEffect(() => { if (can('stock.view')) Promise.all([get('stock'), get('stock/open')]).then(([a, b]) => { setStock(a); setOut(b.out); }, () => {}); }, []);
  useUnsaved(touched);
  const p = prods.find((x) => x.id === at), of = (l: any[], r: string, c: string) => l.find((x) => x.product_id === at && x.r === r && x.c === c), cells = Object.values(grids).flat(), bad = cells.some((c) => isBad(c.s)) || isBad(...mats.map((m) => m.qty), fare), n = (g?: Cell[]) => (g ?? []).reduce((a, c) => a + (isBad(c.s) ? 0 : c.s ?? 0), 0), total = n(cells), name = o.workers.find((w) => w.id === who)?.name ?? s.worker.name;
  const change = <T,>(f: (v: T) => void) => (v: T) => { setTouched(true); f(v); };
  const save = async () => {
    const lines = Object.entries(grids).flatMap(([product_id, g]) => g.filter((c) => c.s).map((c) => ({ product_id, r: c.r, c: c.c, pcs: c.s! })));
    await put('labeling/batches/' + id, { worker_id: who, date: day, notes, lines, materials: mats.filter((m) => m.qty), ...(old ? { version: old.version } : {}), ...(!old && fare ? { fare: { id: fid, amount_cents: fare, paid_by: by } } : {}) });
    setTouched(false); setTimeout(() => nav('/labeling/' + who));
  };
  return <><div className="head"><h1 className="grow">{old ? `Change ${old.number}` : 'Give goods for labeling'}</h1><A className="btn" to={'/labeling/' + s.worker.id}>Back</A></div>
    <section className="panel"><div className="cols"><F label="Given to"><select className="in" value={who} onChange={(e) => change(setWho)(e.target.value)}>{!o.workers.some((w) => w.id === s.worker.id && w.active) && <option value={s.worker.id}>{s.worker.name}</option>}{o.workers.filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></F><F label="Date"><input className="in" type="date" value={day} max={today()} onChange={(e) => change(setDay)(e.target.value)} /></F><F label="Note"><Text v={notes} set={change(setNotes)} maxLength={500} /></F></div></section>
    <section className="panel stack"><h2>Goods</h2><div className="chips">{prods.map((x) => { const k = n(grids[x.id]), u = unitOf(x, boot.units); return <button type="button" key={x.id} className={'chip' + (x.id === at ? ' on' : '') + (k ? ' has' : '') + (x.picture ? ' withpic' : '')} onClick={() => setAt(x.id)}>{x.picture && <Pic p={x} side={32} />}{x.name}{k > 0 && <small>{formatQty(k, u.pcs)} {u.label}</small>}</button>; })}</div>
      {p && <><p className="muted small">In {unitOf(p, boot.units).label}. Half dozen: 5.5. Dozens and pieces: 5+3.</p><SheetGrid key={p.id} title={p.name} layout={{ ...p.layout, rows: p.layout.rows.filter((r) => !r.blank) }} cells={grids[p.id] ?? []} unit={unitOf(p, boot.units).pcs} mode="count" set={(c) => change(setGrids)({ ...grids, [p.id]: c })}
        hint={(r, c) => { const x = of(stock, r, c); if (!x?.counted_at) return null; const was = old?.lines.find((l) => l.product_id === p.id && l.r === r && l.c === c), free = x.pcs - (of(out, r, c)?.pcs ?? 0) + (was ? outOf(was) : 0), typed = (grids[p.id] ?? []).find((y) => y.r === r && y.c === c)?.s ?? 0; return { text: `${formatQty(free, unitOf(p, boot.units).pcs)} in`, bad: typed - (was ? was.pcs - outOf(was) : 0) > free }; }} /></>}</section>
    <section className="panel stack"><h2>Tags, packages and other things</h2><div className="cols">{mats.map((m, i) => <F key={m.name} label={m.name}><WholeIn v={m.qty} set={(qty) => change(setMats)(mats.map((x, k) => (k === i ? { ...x, qty } : x)))} aria-label={m.name} placeholder="How many" /></F>)}</div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const t = other.trim(); if (t && !mats.some((m) => m.name.toLowerCase() === t.toLowerCase())) change(setMats)([...mats, { name: t, qty: null }]); setOther(''); }}><div style={{ width: 240 }}><Text v={other} set={setOther} placeholder="Something else, for example Pins" aria-label="Something else" maxLength={40} /></div><button className="btn" disabled={!other.trim()}>Add it</button></form></section>
    {!old && <section className="panel"><FareIn v={fare} set={change(setFare)} by={by} setBy={setBy} name={name} /></section>}
    <div className="bar"><b className="grow">{doz(total)}{mats.some((m) => m.qty) && <span className="muted small"> &nbsp;{mats.filter((m) => m.qty && !isBad(m.qty)).map((m) => `${m.name} ${m.qty}`).join(', ')}</span>}</b>{old && <Do className="btn danger" ask="Cancel this batch? Do this only if the goods were never given." done="Batch cancelled" act={async () => { await post(`labeling/batches/${id}/cancel`); setTouched(false); setTimeout(() => nav('/labeling/' + s.worker.id)); }}>Cancel batch</Do>}<Do className="btn main-btn" disabled={bad || !day || !(total || mats.some((m) => m.qty))} done={old ? 'Batch changed' : 'Marked as issued'} act={save}>{old ? 'Save changes' : 'Issue goods'}</Do></div></>;
}

/* ---------- the labeling person ---------- */
export function MyLabeling({ changed }: { changed?: () => void }) {
  const [month, setMonth] = useState(thisMonth), l = useLoad<LabelSheet>('labeling/mine?month=' + month), [show, setShow] = useState<string | null>(null), [note, setNote] = useState<Record<string, number | null>>({});
  useEffect(() => { const f = () => { if (!document.hidden) l.reload(); }, t = setInterval(f, 60e3); document.addEventListener('visibilitychange', f); return () => { clearInterval(t); document.removeEventListener('visibilitychange', f); }; }, [l.reload]);
  const send = async (lines: { id: string; pcs: number }[]) => { await post('labeling/done', { lines }); setNote((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !lines.some((y) => y.id === k)))); await l.reload(); changed?.(); };
  return <Loading of={l}>{() => {
    const s = l.data!, open = s.batches.map((b) => ({ ...b, lines: b.lines.filter((x) => outOf(x) > 0) })).filter((b) => b.lines.length || (b.materials.length && !s.batches.find((x) => x.id === b.id)!.lines.length)), lines = open.flatMap((b) => b.lines), back = s.receipts.filter((r) => r.date.slice(0, 7) === month), unsigned = s.payments.filter((p) => !p.signed_at);
    return <>
      {unsigned.map((p) => <div key={p.id} className="note row" style={{ marginBottom: 14 }}><span style={{ flex: 1 }}>You were paid <b>Rs {formatMoney(p.amount_cents)}</b> for {monthName(p.month)}. Did you get it?</span><button className="btn main-btn" onClick={() => setShow(p.id)}>Check and sign</button></div>)}
      <div className="figs"><div><span>With you now</span><b>{doz(lines.reduce((a, x) => a + outOf(x), 0))}</b></div><div><span>Finished, ready to send</span><b>{doz(lines.reduce((a, x) => a + readyOf(x), 0))}</b></div><div><span>You will be paid</span><b>{formatMoney(s.due!.total_cents)}</b><DueLine d={s.due!} rate={s.rate_cents!} /></div></div>
      <h2 style={{ margin: '4px 0 10px' }}>With you now</h2>
      {open.length ? open.map((b) => <section key={b.id} className="panel flush"><h2>Given {niceDate(b.date)}, {b.number}</h2>{b.lines.length > 0 && <table className="table cards lab"><thead><tr><th>Item</th><th className="num">Given</th><th className="num">Sent back</th><th className="num">Finished so far (dozens)</th></tr></thead><tbody>{b.lines.map((x) => { const v = x.id in note ? note[x.id] : x.done_pcs || null, dirty = x.id in note && (note[x.id] ?? 0) !== x.done_pcs; return <tr key={x.id}><td className="strong wide">{x.description}</td><td className="num" data-l="Given">{doz(x.pcs)}</td><td className="num" data-l="Sent back">{x.back_pcs ? doz(x.back_pcs) : ''}</td>
        <td className="wide" data-l="Finished so far (dozens)"><div className="doing"><QtyIn unit={DOZEN} v={v} set={(n) => setNote({ ...note, [x.id]: n })} aria-label={`Finished ${x.description} ${b.number}`} />{dirty ? <Do className="btn sm main-btn" disabled={isBad(v)} done="Saved" act={() => send([{ id: x.id, pcs: v ?? 0 }])}>Save</Do> : x.done_pcs === x.pcs ? <Badge c="green">✓ All finished</Badge> : <Do className="btn sm" done="Saved" act={() => send([{ id: x.id, pcs: x.pcs }])}>All finished</Do>}</div></td></tr>; })}</tbody></table>}<Materials m={b.materials} />{b.notes && <p className="muted" style={{ padding: '0 18px 12px' }}>{b.notes}</p>}</section>) : <div className="panel empty"><p>Nothing is with you now. New goods appear here by themselves.</p></div>}
      {lines.length > 0 && <p className="muted small" style={{ marginBottom: 18 }}>Marking work as finished tells the office what to collect. It is counted for your pay after the office receives and checks it.</p>}
      <div className="row" style={{ margin: '4px 0 12px' }}><h2 style={{ flex: 1 }}>Your month</h2><Month v={month} set={setMonth} /></div>
      <Given s={s} month={month} /><Received s={s} rows={back} /><Fares rows={s.fares.filter((f) => f.date.slice(0, 7) === month)} name="You" /><Payments s={s} open={setShow} />
      {show && <PaymentView id={show} close={() => setShow(null)} done={() => { setShow(null); l.reload(); changed?.(); }} />}</>;
  }}</Loading>;
}
/** Everything given in the month, finished or not, so it can be compared with their own book. */
function Given({ s, month }: { s: LabelSheet; month: string }) {
  const rows = s.batches.filter((b) => b.date.slice(0, 7) === month);
  return <section className="panel flush"><h2>Given to you in {monthName(month)}</h2>{rows.length ? <table className="table cards lab"><thead><tr><th>Date</th><th>Items</th><th>With it</th></tr></thead><tbody>{rows.map((b) => <tr key={b.id}><td className="nowrap">{niceDate(b.date)} <span className="muted small">{b.number}</span></td><td className="wide">{b.lines.map((l) => <div key={l.id}>{l.description}: <b>{doz(l.pcs)}</b> <Badge c={state(l)[1]}>{state(l)[0]}</Badge></div>)}</td><td className="wide">{b.materials.map((m) => `${m.name} ${m.qty}`).join(', ')}</td></tr>)}</tbody></table> : <Empty>Nothing yet.</Empty>}</section>;
}
