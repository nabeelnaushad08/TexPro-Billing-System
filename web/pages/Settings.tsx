import { useEffect, useMemo, useState } from 'react';
import { today } from '../../shared/calc';
import type { Company, CompanyPart, Paper } from '../../shared/types';
import { get, newId, passwordKey, post, put } from '../api';
import { AssistantTab } from './AssistantTab';
import { BackupPanel } from './Backup';
import { OwnersTab } from './Owners';
import { People } from './People';
import { billDoc } from '../docs';
import { print } from '../device';
import { PrinterHelp, ThisDevice } from '../Printer';
import { Preview } from '../Share';
import { Loading, useLoad, useRoute, useStore } from '../store';
import { blankCustomer, Check, Do, F, isBad, save, Tabs, Text, WholeIn } from '../ui';

type Tab = 'company' | 'bills' | 'print' | 'maps' | 'reminders' | 'whatsapp' | 'users' | 'voice' | 'me' | 'data';
export function Settings() {
  const { owner, can } = useStore(), edit = can('settings.edit'), { q } = useRoute(), [tab, setTab] = useState<Tab>((q.get('tab') as Tab) ?? (edit ? 'company' : 'me'));
  const opts: [Tab, string][] = [['company', 'Company'], ['bills', 'Bills and numbers'], ['print', 'Printing'], ['maps', 'Maps'], ['reminders', 'Reminders'], ['whatsapp', 'Alerts to owners'], ['users', 'People'], ['voice', 'Voice assistant'], ['me', 'My password'], ['data', owner ? 'Backup and history' : 'History']];
  const shown = opts.filter(([k]) => (k === 'company' || k === 'bills' || k === 'maps' ? edit : k === 'users' || k === 'whatsapp' ? owner : k === 'data' ? can('activity.view') : true));
  return <><div className="head"><h1>Settings</h1></div><Tabs v={tab} set={setTab} opts={shown} />
    {tab === 'company' && edit && <CompanyTab />}{tab === 'bills' && edit && <BillsTab />}{tab === 'print' && <PrintTab />}{tab === 'maps' && edit && <MapsTab />}{tab === 'reminders' && <RemindTab />}{tab === 'whatsapp' && owner && <OwnersTab />}{tab === 'users' && owner && <People />}{tab === 'voice' && <AssistantTab />}{tab === 'me' && <MeTab />}{tab === 'data' && can('activity.view') && <DataTab />}</>;
}
const sampleBill = (company: Company) => billDoc({ id: '', number: 'TEST', type_key: '', title: 'TEST PRINT', show_company: 1, customer_id: '', order_id: null, date: today(), due_date: null, discount_mode: 'percent', discount_value: 1000, discount_show: 'full', gross_cents: 0, discount_cents: 0, total_cents: 0, notes: '', void: 0, version: 1, lines: [{ sheet_id: null, product_id: null, row_group: null, col_group: null, description: 'Sample item White 30/32/34', unit_label: 'Doz', unit_pcs: 12, pcs: 66, rate_cents: 10000, discountable: 1 }] }, company, blankCustomer('Test customer'));

function CompanyTab() {
  const { boot, reload } = useStore(), [c, set] = useState(() => ({ ...boot.company, phones: boot.company.phones.length ? boot.company.phones : [{ name: '', number: '', show: true }] })), up = (x: Partial<typeof c>) => set({ ...c, ...x });
  const phone = (i: number, x: Partial<Company['phones'][number]>) => up({ phones: c.phones.map((p, k) => (k === i ? { ...p, ...x } : p)) });
  const show = (k: CompanyPart, what: string) => <Check on={!c.hide.includes(k)} set={(v) => up({ hide: v ? c.hide.filter((x) => x !== k) : [...c.hide, k] })}>Print {what}</Check>;
  const doc = useMemo(() => sampleBill(c), [c]);
  return <div className="panel stack"><p className="muted">Printed on company bills, receipts, statements and order sheets.</p><div className="cols"><F label="Company name"><Text v={c.name} set={(name) => up({ name })} /></F><div style={{ alignSelf: 'end' }}>{show('logo', 'the logo')}</div></div>
    <h3>Phone numbers</h3><p className="muted small">Add as many as you need, such as the owner and the manager. Only the ticked ones are printed.</p>
    {c.phones.map((p, i) => <div className="row" key={i}><div style={{ width: 170 }}><Text v={p.name} set={(name) => phone(i, { name })} aria-label={`Whose number ${i + 1}`} placeholder="Owner, Manager" maxLength={40} /></div><div style={{ width: 210 }}><Text v={p.number} set={(number) => phone(i, { number })} aria-label={`Phone number ${i + 1}`} placeholder="Phone number" inputMode="tel" maxLength={40} /></div><Check on={p.show} set={(v) => phone(i, { show: v })}>Print it</Check><button type="button" className="x" aria-label={`Remove phone number ${i + 1}`} onClick={() => up({ phones: c.phones.filter((_, k) => k !== i) })}>×</button></div>)}
    <div><button type="button" className="btn" onClick={() => up({ phones: [...c.phones, { name: '', number: '', show: true }] })}>+ Add a phone number</button></div>
    <div className="cols"><div><F label="Email"><Text v={c.email} set={(email) => up({ email })} /></F>{show('email', 'the email')}</div><div><F label="Registration number"><Text v={c.reg} set={(reg) => up({ reg })} /></F>{show('reg', 'the registration number')}</div></div>
    <div><F label="Address"><textarea className="in" value={c.address} onChange={(e) => up({ address: e.target.value })} /></F>{show('address', 'the address')}</div><div><F label="Bank details"><textarea className="in" value={c.bank} onChange={(e) => up({ bank: e.target.value })} /></F>{show('bank', 'the bank details')}</div><div><F label="Line at the bottom of the bill"><Text v={c.footer} set={(footer) => up({ footer })} placeholder="Thank you for your business" /></F>{show('footer', 'this line')}</div>
    <div className="row end"><Do className="btn main-btn" done="Company details saved" act={async () => { await put('settings', { company: { ...c, phones: c.phones.filter((p) => p.number.trim()) } }); await reload(); }}>Save company</Do></div>
    <h3>How it will print</h3><Preview doc={doc} kind="bill" /></div>;
}
function BillsTab() {
  const { boot, reload } = useStore(), [t, setT] = useState(boot.billTypes), [n, setN] = useState(boot.counters), [u, setU] = useState(boot.units), upT = (k: string, c: object) => setT(t.map((x) => (x.key === k ? { ...x, ...c } : x)));
  const names: Record<string, string> = { order: 'Customer orders', purchase: 'Buying orders', receipt: 'Receipts', voucher: 'Payments to suppliers', delivery: 'Deliveries', labeling: 'Labeling batches' };
  return <><section className="panel"><h2>Kinds of bill</h2><p className="muted" style={{ marginBottom: 10 }}>The first one in use is the standard. To carry on from a paper book, set the next number.</p><div className="scroll"><table className="pg"><thead><tr><th>Name on the bill</th><th>Company details</th><th>Number starts with</th><th>Next number</th><th>In use</th></tr></thead><tbody>{t.map((x) => <tr key={x.key}><td><Text v={x.title} set={(title) => upT(x.key, { title })} aria-label="Bill name" /></td><td><Check on={!!x.show_company} set={(v) => upT(x.key, { show_company: v ? 1 : 0 })}>Print</Check></td><td><Text v={x.prefix} set={(prefix) => upT(x.key, { prefix })} aria-label="Prefix" maxLength={12} /></td><td><WholeIn v={x.next} set={(next) => upT(x.key, { next })} aria-label="Next number" /></td><td><Check on={!!x.active} set={(v) => upT(x.key, { active: v ? 1 : 0 })}>Yes</Check></td></tr>)}</tbody></table></div>
      <button className="btn" style={{ marginTop: 10 }} onClick={() => setT([...t, { key: 'b' + newId().slice(0, 8), title: '', show_company: 0, prefix: '', next: 1, sort: t.length, active: 1 }])}>+ Add a kind of bill</button></section>
    <section className="panel"><h2>Other numbers</h2><div className="scroll"><table className="pg"><thead><tr><th /><th>Starts with</th><th>Next number</th></tr></thead><tbody>{n.map((x) => <tr key={x.key}><th>{names[x.key]}</th><td><Text v={x.prefix} set={(prefix) => setN(n.map((y) => (y === x ? { ...x, prefix } : y)))} aria-label="Prefix" /></td><td><WholeIn v={x.next} set={(next) => setN(n.map((y) => (y === x ? { ...x, next: next as number } : y)))} aria-label="Next number" /></td></tr>)}</tbody></table></div></section>
    <section className="panel"><h2>Units</h2><div className="scroll"><table className="pg"><thead><tr><th>Name</th><th>Pieces in one</th><th /></tr></thead><tbody>{u.map((x) => <tr key={x.key}><td><Text v={x.label} set={(label) => setU(u.map((y) => (y === x ? { ...x, label } : y)))} aria-label="Unit name" maxLength={12} /></td><td><WholeIn v={x.pcs} set={(pcs) => setU(u.map((y) => (y === x ? { ...x, pcs: pcs as number } : y)))} aria-label="Pieces" /></td><td>{!['doz', 'nos'].includes(x.key) && <button className="x" aria-label="Remove unit" onClick={() => setU(u.filter((y) => y !== x))}>×</button>}</td></tr>)}</tbody></table></div><button className="btn" style={{ marginTop: 10 }} onClick={() => setU([...u, { key: 'u' + newId().slice(0, 8), label: '', pcs: 1 }])}>+ Add a unit</button></section>
    <div className="row end"><Do className="btn main-btn" done="Bills and numbers saved" act={async () => { if (isBad(...t.map((x) => x.next), ...n.map((x) => x.next), ...u.map((x) => x.pcs))) throw new Error('Correct the box marked red'); await put('settings', { billTypes: t, counters: n, units: u }); await reload(); }}>Save bills and numbers</Do></div></>;
}
function MapsTab() {
  const { boot, reload } = useStore(), [key, setKey] = useState(boot.maps?.key ?? '');
  return <div className="panel stack"><p>Maps, exact places and directions already work without a key. A key from your Google account shows Google's own map inside the delivery page.</p>
    <F label="Google Maps key" hint="Limit it to this website and to the Maps Embed API in Google, because everyone who signs in can read it"><Text v={key} set={setKey} placeholder="AIza..." autoComplete="off" /></F>
    <div className="row end"><Do className="btn main-btn" done="Maps saved" act={async () => { await put('settings', { maps: { key: key.trim() } }); await reload(); }}>Save maps</Do></div></div>;
}
function PrintTab() {
  const { boot, reload, can, toast } = useStore(), owner = can('settings.edit'), [p, setP] = useState<Paper>(boot.prefs.billPaper), [on, setOn] = useState(!!boot.prefs.copiesOn), [n, setN] = useState(boot.prefs.copies ?? 2);
  const cmd = `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --user-data-dir="%LOCALAPPDATA%\\TexProPrint" --kiosk-printing --app=${location.origin}`;
  return <><ThisDevice test={() => sampleBill(boot.company)} /><PrinterHelp />
    <section className="panel stack"><h2>Usual paper for everyone</h2><p>Used on every device that has not chosen its own paper above.</p>
    <div className="row"><select className="in" style={{ width: 'auto' }} aria-label="Paper for bills" value={p} onChange={(e) => setP(e.target.value as Paper)}><option value="A4">A4 page</option><option value="A5">A5 page</option><option value="80">80 mm thermal roll</option><option value="58">58 mm thermal roll</option></select><Do act={async () => { const said = await print(sampleBill(boot.company), p, on ? n : 1); if (said) toast(said); }}>Print a test</Do>{owner && <Do className="btn main-btn" done="Saved as the usual paper for bills" act={async () => { await put('settings', { prefs: { ...boot.prefs, billPaper: p } }); await reload(); }}>Use this for bills</Do>}</div></section>
    {owner && <section className="panel stack"><h2>Copies</h2><p>Print more than one of the same bill each time you press Print: one for the customer and one to keep. This works for bills and payment receipts, on pages and on rolls. PDFs are always one copy.</p>
      <div className="row"><Check on={on} set={setOn}>Print extra copies</Check><select className="in" style={{ width: 'auto' }} aria-label="Copies each time" disabled={!on} value={n} onChange={(e) => setN(Number(e.target.value))}>{[2, 3, 4, 5].map((x) => <option key={x} value={x}>{x} copies</option>)}</select><Do className="btn main-btn" done={on ? `Every bill now prints ${n} copies` : 'Every bill now prints one copy'} act={async () => { await put('settings', { prefs: { ...boot.prefs, copiesOn: on, copies: n } }); await reload(); }}>Save copies</Do></div></section>}
    <section className="panel stack"><h2>Print with one click, with no print window</h2><p>Browsers show a print window by default, and a website is not allowed to turn that off. On a Windows computer you can open the system from a special Chrome shortcut that prints straight to the default printer.</p>
      <ol style={{ margin: 0, paddingLeft: 22 }}><li>In Windows Settings, make your bill printer the default printer.</li><li>Right-click the desktop, choose New, then Shortcut.</li><li>Paste the line below as the location, and name it TexPro.</li><li>Open the system from that shortcut and sign in once.</li></ol>
      <textarea className="in" readOnly value={cmd} onFocus={(e) => e.target.select()} aria-label="Shortcut line" /><div><Do act={async () => { await navigator.clipboard.writeText(cmd); toast('Copied'); }}>Copy the line</Do></div></section></>;
}
function RemindTab() {
  const { boot, reload, can, toast } = useStore(), owner = can('settings.edit'), [d, setD] = useState<number | null>(boot.prefs.chequeDays), [cc, setCc] = useState(boot.prefs.countryCode);
  const on = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('This browser cannot show reminders. On an iPhone, first add the system to the Home Screen and open it from there.');
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Reminders are blocked for this site. Allow notifications in the browser settings, then try again.');
    const { key } = await get('push'), reg = await navigator.serviceWorker.ready, raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }));
    const r = await post('push', { endpoint: sub.endpoint });
    if (!r.sent) throw new Error('This device was added, but the test reminder could not be sent'); toast('Reminders are on. A test one is on its way.');
  };
  return <><section className="panel stack"><h2>On this device</h2><p>Get a message at 8 in the morning when a cheque has to be banked or an order is due, even when the system is closed. Turn it on once on each phone or computer.</p><div><Do className="btn main-btn" act={on}>Turn on reminders here</Do></div></section>
    {owner && <section className="panel stack"><h2>For everyone</h2><div className="cols"><F label="Remind this many days before a cheque date"><WholeIn v={d} set={setD} /></F><F label="Country code for WhatsApp" hint="94 is Sri Lanka"><Text v={cc} set={setCc} inputMode="numeric" /></F></div><div className="row end"><Do className="btn main-btn" done="Reminder settings saved" act={async () => { if (d === null || isBad(d)) throw new Error('Type a number of days'); await put('settings', { prefs: { ...boot.prefs, chequeDays: d, countryCode: cc } }); await reload(); }}>Save</Do></div></section>}</>;
}
function MeTab() {
  const { boot } = useStore(), [f, set] = useState({ old: '', a: '', b: '' });
  return <form className="panel stack" style={{ maxWidth: 460 }} onSubmit={(e) => e.preventDefault()}><F label="Current password"><Text v={f.old} set={(old) => set({ ...f, old })} type="password" autoComplete="current-password" /></F><F label="New password" hint="At least 10 characters"><Text v={f.a} set={(a) => set({ ...f, a })} type="password" autoComplete="new-password" /></F><F label="New password again"><Text v={f.b} set={(b) => set({ ...f, b })} type="password" autoComplete="new-password" /></F>
    <div><Do className="btn main-btn" done="Password changed. Other devices are signed out." act={async () => { if (f.a.length < 10) throw new Error('Use at least 10 characters for the password'); if (f.a !== f.b) throw new Error('The two new passwords are not the same'); await post('password', { old: await passwordKey(boot.user.username, f.old), key: await passwordKey(boot.user.username, f.a) }); set({ old: '', a: '', b: '' }); }}>Change password</Do></div></form>;
}
function DataTab() {
  const { owner } = useStore(), [find, setFind] = useState(''), [q, setQ] = useState(''), [more, setMore] = useState<any[]>([]), l = useLoad<any[]>('activity?q=' + encodeURIComponent(q)), rows = [...(l.data ?? []), ...more];
  useEffect(() => { const t = setTimeout(() => { setMore([]); setQ(find.trim()); }, 300); return () => clearTimeout(t); }, [find]);
  return <>{owner && <BackupPanel />}
    <section className="panel flush"><h2>What was done</h2><div style={{ padding: '12px 18px', maxWidth: 340 }}><Text v={find} set={setFind} placeholder="Find a name, number or word" aria-label="Find in history" maxLength={60} /></div><Loading of={l}>{() => <div className="scroll"><table className="table"><tbody>{rows.map((a) => <tr key={a.id}><td className="nowrap muted">{new Date(a.at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}</td><td>{a.user_name}</td><td className="strong">{a.action}</td><td>{a.detail}</td></tr>)}</tbody></table>{rows.length > 0 && rows.length % 200 === 0 && <p style={{ padding: 14 }}><Do act={async () => { const x = await get<any[]>(`activity?q=${encodeURIComponent(q)}&before=${rows[rows.length - 1].id}`); setMore([...more, ...x]); }}>Show older</Do></p>}</div>}</Loading></section></>;
}
