import { useState, type ReactNode } from 'react';
import { daysBetween, formatMoney, formatQty, niceDate, today } from '../../shared/calc';
import type { Box, ChequeStatus, Payment } from '../../shared/types';
import type { Perm } from '../../shared/access';
import { newId, post, put } from '../api';
import { methodName, receiptDoc } from '../docs';
import { boxLabel, ReturnedGoods, type ReturnItem, unitOf } from '../Boxes';
import { Share, useCopies } from '../Share';
import { A, Loading, useList, useLoad, useStore } from '../store';
import { Badge, csv, CustomerPick, Do, F, isBad, Modal, MoneyIn, Rs, Tabs, Text } from '../ui';

export function PaymentForm({ direction, party, invoice, done, method }: { direction: 'in' | 'out'; party?: string; method?: Payment['method']; invoice?: { id: string; number: string; left: number }; done: () => void }) {
  const { boot, toast } = useStore(), [pid] = useState(newId), [f, set] = useState({ party: party ?? '', date: today(), method: method ?? ('cash' as Payment['method']), amount: method === 'return' ? null : invoice?.left ?? (null as number | null), cheque_no: '', bank: '', cheque_date: '', notes: '' });
  const [goods, setGoods] = useState<ReturnItem[] | null>(null), back = f.method === 'return';
  const up = (c: Partial<typeof f>) => set((x) => ({ ...x, ...c })), inn = direction === 'in';
  return <form className="stack" onSubmit={(e) => e.preventDefault()}>
    {!party && <F label={inn ? 'Customer' : 'Supplier'}>{inn ? <CustomerPick id={f.party || null} set={(p) => up({ party: p })} /> : <select className="in" value={f.party} onChange={(e) => up({ party: e.target.value })}><option value="">Choose</option>{boot.suppliers.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</F>}
    <div className="cols"><F label="Amount (Rs)" hint={invoice ? `For bill ${invoice.number}` : inn ? 'Goes to the oldest bills first' : undefined}><MoneyIn v={f.amount} set={(amount) => up({ amount })} disabled={back && !!goods?.length} autoFocus /></F><F label="Date"><Text type="date" v={f.date} set={(date) => up({ date })} /></F></div>
    <F label="How"><select className="in" value={f.method} onChange={(e) => up({ method: e.target.value as Payment['method'] })}><option value="cash">Cash</option><option value="cheque">Cheque</option><option value="bank">Bank transfer</option><option value="return">Goods returned</option></select></F>
    {back && (f.party ? <ReturnedGoods key={f.party} inn={inn} party={f.party} invoice={invoice?.id} set={(items, sum) => { setGoods(items); if (items?.length !== 0) up({ amount: sum || null }); }} /> : <p className="note blue">Choose the {inn ? 'customer' : 'supplier'} first.</p>)}
    {f.method === 'cheque' && <div className="cols"><F label="Cheque number"><Text v={f.cheque_no} set={(cheque_no) => up({ cheque_no })} inputMode="numeric" /></F><F label="Date on the cheque"><Text type="date" v={f.cheque_date} set={(cheque_date) => up({ cheque_date })} /></F></div>}
    {(f.method === 'cheque' || f.method === 'bank') && <F label="Bank"><Text v={f.bank} set={(bank) => up({ bank })} /></F>}
    <F label="Note"><Text v={f.notes} set={(notes) => up({ notes })} /></F>
    <div className="row end"><Do className="btn main-btn" act={async () => {
      if (!f.party) throw new Error(inn ? 'Choose the customer' : 'Choose the supplier');
      if (back && !goods) throw new Error('Type what came back and its value, or tick that there are no goods to record');
      if (!f.amount || isBad(f.amount)) throw new Error('Type the amount');
      if (f.method === 'cheque' && (!f.cheque_no || !f.cheque_date)) throw new Error('A cheque needs its number and date');
      await put('payments/' + pid, { direction, [inn ? 'customer_id' : 'supplier_id']: f.party, invoice_id: invoice?.id ?? null, date: f.date, method: f.method, amount_cents: f.amount, cheque_no: f.cheque_no, bank: f.bank, cheque_date: f.cheque_date, notes: f.notes, ...(back && (goods!.length ? { items: goods } : { no_goods: true })) });
      toast(inn ? 'Payment saved' : 'Payment to supplier saved'); done();
    }}>Save payment</Do></div>
  </form>;
}

const CHEQUE: Record<ChequeStatus, [string, string]> = { in_hand: ['In hand', 'amber'], deposited: ['Banked', 'blue'], cleared: ['Passed', 'green'], bounced: ['Returned', 'red'] };
export const ChequeBadge = ({ p }: { p: Payment }) => (p.cheque_status ? <Badge c={CHEQUE[p.cheque_status][1]}>{p.direction === 'out' && p.cheque_status === 'in_hand' ? 'Given' : CHEQUE[p.cheque_status][0]}</Badge> : null);

/** The next thing that can happen to a cheque. */
export function ChequeActions({ p, done }: { p: Payment; done: () => void }) {
  const { can } = useStore();
  if (!can(p.direction === 'in' ? 'payments.edit' : 'suppliers.money')) return null;
  if (p.void || !p.cheque_status) return null;
  const go = (status: ChequeStatus, l: string, ask?: string) => <Do key={status} className="btn sm" ask={ask} act={async () => { await post(`payments/${p.id}/cheque`, { status }); done(); }}>{l}</Do>;
  const back = `Mark cheque ${p.cheque_no} as returned? Rs ${formatMoney(p.amount_cents)} goes back on the balance.`;
  return <div className="row" style={{ gap: 6 }}>{p.cheque_status === 'in_hand' ? [p.direction === 'in' ? go('deposited', 'Banked it') : go('cleared', 'Passed'), ...(p.direction === 'out' ? [go('bounced', 'Returned', back)] : [])] : p.cheque_status === 'deposited' ? [go('cleared', 'Passed'), go('bounced', 'Returned', back), go('in_hand', 'Undo')] : [go(p.direction === 'in' ? 'deposited' : 'in_hand', p.cheque_status === 'bounced' && p.direction === 'in' ? 'Bank it again' : 'Undo')]}</div>;
}

/** Money from customers and money to suppliers are allowed separately. */
const sides = (can: (...p: Perm[]) => boolean, a: string, b: string): ['in' | 'out', string][] => [...(can('payments.view') ? [['in', a] as ['in', string]] : []), ...(can('suppliers.money') ? [['out', b] as ['out', string]] : [])];

export function Cheques() {
  const l = useLoad<Payment[]>('payments?method=cheque'), { can } = useStore(), [tab, setTab] = useState<'in' | 'out' | 'all'>(can('payments.view') ? 'in' : 'out'), now = today();
  return <>
    <div className="head"><h1 className="grow">Cheques</h1></div><Tabs v={tab} set={setTab} opts={[...sides(can, 'From customers', 'Given to suppliers'), ['all', 'All cheques']]} />
    <Loading of={l}>{() => {
      if (tab === 'all') return <ChequeBook rows={l.data!} />;
      const all = l.data!.filter((p) => p.method === 'cheque' && !p.void && p.direction === tab).sort((a, b) => a.cheque_date!.localeCompare(b.cheque_date!)), hand = all.filter((p) => p.cheque_status === 'in_hand');
      const groups: [string, Payment[]][] = tab === 'in' ? [['Bank these now', hand.filter((p) => p.cheque_date! <= now)], ['Coming up', hand.filter((p) => p.cheque_date! > now)], ['Banked, waiting to pass', all.filter((p) => p.cheque_status === 'deposited')], ['Returned', all.filter((p) => p.cheque_status === 'bounced').reverse()], ['Passed', all.filter((p) => p.cheque_status === 'cleared').reverse().slice(0, 100)]]
        : [['Due now', hand.filter((p) => p.cheque_date! <= now)], ['Coming up', hand.filter((p) => p.cheque_date! > now)], ['Returned', all.filter((p) => p.cheque_status === 'bounced').reverse()], ['Passed', all.filter((p) => p.cheque_status === 'cleared').reverse().slice(0, 100)]];
      const some = groups.filter(([, x]) => x.length);
      return some.length ? some.map(([t, x], gi) => <section key={t} className="panel flush scroll"><h2 className={gi === 0 && t.includes('now') ? 'bad' : ''}>{t} <span className="muted small">&nbsp;{x.length}, Rs {formatMoney(x.reduce((a, p) => a + p.amount_cents, 0))}</span></h2><table className="table cards"><tbody>{x.map((p) => <tr key={p.id}><td className="strong"><A to={p.customer_id ? '/customers/' + p.customer_id : '/suppliers/' + p.supplier_id}>{p.party_name}</A></td><td className="num strong"><Rs v={p.amount_cents} /></td><td>{p.cheque_no}{p.bank && `, ${p.bank}`}</td><td className="nowrap">{niceDate(p.cheque_date)} {p.cheque_status === 'in_hand' && <span className="muted small">{(() => { const n = daysBetween(now, p.cheque_date!); return n === 0 ? 'today' : n > 0 ? `in ${n} ${n === 1 ? 'day' : 'days'}` : `${-n} ${n === -1 ? 'day' : 'days'} ago`; })()}</span>}</td><td><ChequeActions p={p} done={l.reload} /></td></tr>)}</tbody></table></section>)
        : <div className="panel empty"><p>{tab === 'in' ? 'No cheques yet. When you receive a payment by cheque it appears here, and you are reminded before its date.' : 'No cheques given to suppliers yet.'}</p></div>;
    }}</Loading>
  </>;
}

/** Every cheque there has ever been, with what happened to it. */
function ChequeBook({ rows }: { rows: Payment[] }) {
  const [find, setFind] = useState(''), [show, setShow] = useState('all'), [see, setSee] = useState<Payment | null>(null);
  const state = (p: Payment) => (p.void ? 'Removed' : p.direction === 'out' && p.cheque_status === 'in_hand' ? 'Given' : CHEQUE[p.cheque_status!][0]);
  const list = rows.filter((p) => `${p.cheque_no} ${p.bank} ${p.party_name} ${p.number} ${p.invoice_number ?? ''}`.toLowerCase().includes(find.toLowerCase()) && (show === 'all' || (show === 'void' ? p.void : !p.void && p.cheque_status === show)));
  return <><div className="row" style={{ marginBottom: 14 }}><div style={{ width: 260 }}><Text v={find} set={setFind} placeholder="Find number, name or bank" aria-label="Find cheque" /></div><select className="in" style={{ width: 'auto' }} aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}><option value="all">All</option><option value="in_hand">In hand or given</option><option value="deposited">Banked</option><option value="cleared">Passed</option><option value="bounced">Returned</option><option value="void">Removed</option></select>
    <button className="btn" onClick={() => csv('Cheques', [['Cheque', 'Bank', 'Date on cheque', 'Rs', 'From or to', 'Name', 'Received or given', 'Status', 'Status date', 'Payment no', 'For bill', 'Note'], ...list.map((p) => [p.cheque_no ?? '', p.bank ?? '', p.cheque_date ?? '', p.amount_cents / 100, p.direction === 'in' ? 'From' : 'To', p.party_name ?? '', p.date, state(p), p.status_date ?? '', p.number, p.invoice_number ?? '', p.notes])])}>Save for Excel</button></div>
    {list.length ? <div className="panel flush scroll"><table className="table cards"><thead><tr><th>Cheque</th><th>Name</th><th>Date on cheque</th><th className="num">Amount</th><th>Status</th></tr></thead><tbody>{list.slice(0, 500).map((p) => <tr key={p.id} className={p.void ? 'off' : ''}><td><button className="link" onClick={() => setSee(p)}>{p.cheque_no}</button> <span className="muted small">{p.bank}</span></td><td className="strong">{p.direction === 'out' && <span className="muted small">To </span>}{p.party_name}</td><td className="nowrap">{niceDate(p.cheque_date)}</td><td className="num strong">{formatMoney(p.amount_cents)}</td><td className="nowrap">{p.void ? <Badge c="red">Removed</Badge> : <ChequeBadge p={p} />} <span className="muted small">{niceDate(p.status_date)}</span></td></tr>)}</tbody></table>{list.length > 500 && <p className="muted" style={{ padding: 14 }}>Showing 500 of {list.length}. Type in the box above to find others. The Excel file has them all.</p>}</div> : <div className="panel empty"><p>No cheques match.</p></div>}
    {see && <PaymentView p={see} close={() => setSee(null)} />}</>;
}

/** One payment or cheque with everything that was ever done to it. */
export function PaymentView({ p, close }: { p: Payment; close: () => void }) {
  const { boot } = useStore(), copies = useCopies(), log = useLoad<any[]>('activity?ref=' + p.id), who = p.customer_id ? boot.customers.find((c) => c.id === p.customer_id) : boot.suppliers.find((s) => s.id === p.supplier_id);
  if (!who) return null;
  return <Modal title={p.number} close={close} wide><p style={{ marginBottom: 14 }}>{who.name}: Rs {formatMoney(p.amount_cents)}, {methodName(p.method).toLowerCase()}{p.cheque_no && ` ${p.cheque_no}${p.bank ? `, ${p.bank}` : ''}, dated ${niceDate(p.cheque_date)}`}, {p.direction === 'in' ? 'received' : 'given'} {niceDate(p.date)}. {p.notes}</p>
    {p.method === 'return' && <Goods p={p} />}
    {p.void ? <p className="note red">This payment was removed.</p> : <Share kind="bill" copies={copies} doc={() => receiptDoc(p, boot.company, who, null)} phone={who.whatsapp || who.phone} email={who.email} message={`${p.number}: Rs ${formatMoney(p.amount_cents)}, ${niceDate(p.date)}.`} />}
    {!!log.data?.length && <><h3 style={{ margin: '18px 0 8px' }}>History</h3><History rows={log.data} /></>}</Modal>;
}
function Goods({ p }: { p: Payment }) {
  const { boot } = useStore(), l = useLoad<{ goods: string | null; items: { product_id: string; description: string; pcs: number; value_cents: number; damaged: number; boxes: Box[] }[] }>(`payments/${p.id}/goods`);
  if (!l.data) return null;
  return <div className="stack small" style={{ marginBottom: 14 }}>{l.data.items.map((x, i) => { const pr = boot.products.find((y) => y.id === x.product_id), u = pr ? unitOf(pr, boot.units) : boot.units[0]; return <div key={i} className="row"><span style={{ flex: 1 }}><b>{x.description}</b>{x.damaged ? ', damaged' : ''}: {x.boxes.map((b) => `${pr ? boxLabel(pr.layout, b.r, b.c) : ''} ${formatQty(b.pcs, u.pcs)} ${u.label}`).join(', ')}</span><span>{formatMoney(x.value_cents)}</span></div>; })}
    {l.data.goods === 'none' && <p className="muted">No goods were recorded with this.</p>}{!l.data.goods && <p className="muted">Nobody has said what came back.</p>}</div>;
}
export const History = ({ rows, more }: { rows: any[]; more?: (x: any) => ReactNode }) => <div className="stack small">{rows.map((x) => <div key={x.id}>{x.action} <span className="muted">{x.detail && `${x.detail}, `}{x.user_name}, {new Date(x.at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}</span>{more?.(x)}</div>)}</div>;

export function PaymentTable({ rows, done, party = true }: { rows: Payment[]; done: () => void; party?: boolean }) {
  const { can } = useStore(), [see, setSee] = useState<Payment | null>(null);
  return <><table className="table cards"><thead><tr><th>No</th>{party && <th>Name</th>}<th>Date</th><th>How</th><th className="num">Amount</th><th /></tr></thead><tbody>{rows.map((p) => <tr key={p.id} className={p.void ? 'off' : ''}><td><button className="link" onClick={() => setSee(p)}>{p.number}</button></td>{party && <td className="strong">{p.party_name}</td>}<td className="nowrap">{niceDate(p.date)}</td><td>{methodName(p.method)} {p.cheque_no} <ChequeBadge p={p} />{p.invoice_number && <span className="muted small"> for {p.invoice_number}</span>}</td><td className="num strong">{formatMoney(p.amount_cents)}</td><td className="num">{!p.void && can('payments.remove') && <Do className="btn sm danger" ask={`Remove payment ${p.number} of Rs ${formatMoney(p.amount_cents)}? The balance goes up again.`} act={async () => { await post(`payments/${p.id}/void`, {}); done(); }}>Remove</Do>}</td></tr>)}</tbody></table>
    {see && <PaymentView p={see} close={() => setSee(null)} />}</>;
}
export function Payments() {
  const l = useList<Payment>('payments', false), { can } = useStore(), [tab, setTab] = useState<'in' | 'out'>(can('payments.view') ? 'in' : 'out'), [add, setAdd] = useState(false);
  return <>
    <div className="head"><h1 className="grow">Payments</h1>{can(tab === 'in' ? 'payments.edit' : 'suppliers.money') && <button className="btn main-btn" onClick={() => setAdd(true)}>{tab === 'in' ? 'Receive payment' : 'Pay supplier'}</button>}</div>
    <Tabs v={tab} set={setTab} opts={sides(can, 'Received', 'Paid to suppliers')} />
    <Loading of={l}>{() => { const r = l.data!.filter((p) => p.direction === tab); return r.length ? <div className="panel flush scroll"><PaymentTable rows={r} done={l.reload} />{l.older}</div> : <div className="panel empty"><p>No payments yet.</p>{l.older}</div>; }}</Loading>
    {add && <Modal title={tab === 'in' ? 'Receive payment' : 'Pay supplier'} close={() => setAdd(false)}><PaymentForm direction={tab} done={() => { setAdd(false); l.reload(); }} /></Modal>}
  </>;
}
export function Expenses() {
  const { can } = useStore(), l = useLoad<any[]>('expenses'), [f, set] = useState({ id: newId(), date: today(), category: '', amount: null as number | null, notes: '' });
  return <><div className="head"><h1 className="grow">Expenses</h1>{!!l.data?.length && <button className="btn" onClick={() => csv('Expenses', [['Date', 'For', 'Rs', 'Note'], ...l.data!.map((e) => [e.date, e.category, e.amount_cents / 100, e.notes])])}>Save for Excel</button>}</div>
    <div className="panel"><div className="cols"><F label="Date"><Text type="date" v={f.date} set={(date) => set({ ...f, date })} /></F><F label="What for"><input className="in" list="cats" value={f.category} onChange={(e) => set({ ...f, category: e.target.value })} /><datalist id="cats">{[...new Set(['Fuel', 'Salary', 'Transport', 'Rent', 'Phone', ...(l.data ?? []).map((e) => e.category)])].map((c) => <option key={c} value={c} />)}</datalist></F><F label="Amount (Rs)"><MoneyIn v={f.amount} set={(amount) => set({ ...f, amount })} /></F><F label="Note"><Text v={f.notes} set={(notes) => set({ ...f, notes })} /></F></div>
      <div className="row end" style={{ marginTop: 14 }}><Do className="btn main-btn" done="Expense saved" act={async () => { if (!f.amount || isBad(f.amount)) throw new Error('Type the amount'); await put('expenses/' + f.id, { date: f.date, category: f.category, amount_cents: f.amount, notes: f.notes }); set({ ...f, id: newId(), category: '', amount: null, notes: '' }); l.reload(); }}>Add expense</Do></div></div>
    <Loading of={l}>{() => l.data!.length ? <div className="panel flush scroll"><table className="table cards"><thead><tr><th>Date</th><th>For</th><th>Note</th><th className="num">Rs.</th><th /></tr></thead><tbody>{l.data!.map((e) => <tr key={e.id}><td>{niceDate(e.date)}</td><td className="strong">{e.category}</td><td>{e.notes}</td><td className="num strong">{formatMoney(e.amount_cents)}</td><td className="num">{can('payments.remove') && <Do className="btn sm danger" ask="Remove this expense?" act={async () => { await post(`expenses/${e.id}/void`, {}); l.reload(); }}>Remove</Do>}</td></tr>)}</tbody></table></div> : <div className="panel empty"><p>No expenses yet.</p></div>}</Loading></>;
}
