import { useEffect, useMemo, useRef, useState } from 'react';
import { formatMoney } from '../../shared/calc';
import { type Audience, type Campaign, type Contact, type PriceKind, type Repeat, cleanEmail, cleanPhone, fromLocal, niceTime, noAudience, personal, priceTables, readContacts, templateProblem, toLocal } from '../../shared/campaign';
import { get, newId, post, put } from '../api';
import { A, Loading, nav, useLoad, useStore, useUnsaved } from '../store';
import { Badge, Check, Do, F, Icon, isBad, Modal, Seg, Tabs, Text, WholeIn } from '../ui';

interface ListRow { id: string; name: string; n: number }
interface Overview { campaigns: any[]; lists: ListRow[]; stops: { address: string; how: string; at: string }[]; mail: any; wa: any; hook: string }
const REPEAT: [Repeat, string][] = [['none', 'Once'], ['weekly', 'Every week'], ['monthly', 'Every month']];
/** What Meta charges for one marketing message to Sri Lanka, from its rate card of 1 October 2026. */
const WA_USD = 0.0732;
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

function state(c: any): [string, string] {
  if (c.status === 'draft') return ['Draft', ''];
  if (c.status === 'stopped') return ['Stopped', 'red'];
  if (c.wa_state === 'rejected' && !c.by_hand) return ['Wording not approved', 'red'];
  if (c.problem || c.run_problem) return ['Needs you', 'red'];
  if (c.counts?.hand) return ['Ready to send by you', 'amber'];
  if (c.counts?.queued || c.counts?.sending) return ['Sending', 'blue'];
  if (c.status === 'scheduled') return [c.repeat === 'none' ? 'Set to send' : 'Repeating', 'blue'];
  return ['Sent', 'green'];
}
const reached = (n: Record<string, number> = {}) => (n.sent ?? 0) + (n.delivered ?? 0) + (n.read ?? 0);

export function Campaigns({ tab: start }: { tab: string | null }) {
  const { owner } = useStore(), l = useLoad<Overview>('campaigns'), [tab, set] = useState<'all' | 'lists' | 'stops' | 'connect'>((start as any) || 'all');
  return <><div className="head"><h1 className="grow">Campaigns</h1><A className="btn main-btn" to="/campaigns/new"><Icon n="plus" />New campaign</A></div>
    <Tabs v={tab} set={set} opts={[['all', 'Campaigns'], ['lists', 'Contact lists'], ['stops', 'Asked to stop'], ...(owner ? [['connect', 'Connections'] as ['connect', string]] : [])]} />
    <Loading of={l}>{() => { const d = l.data!; return <>
      {tab === 'all' && (d.campaigns.length ? <div className="panel flush scroll"><table className="table cards"><thead><tr><th>Campaign</th><th>By</th><th>Next or last time</th><th className="num">Sent</th><th className="num">Failed</th><th>Status</th></tr></thead><tbody>{d.campaigns.map((c) => { const [t, k] = state(c), at = c.status === 'scheduled' ? c.send_at : c.last_at; return <tr key={c.id} className="go" onClick={() => nav('/campaigns/' + c.id)}><td className="strong"><A to={'/campaigns/' + c.id} onClick={(e) => e.stopPropagation()}>{c.name}</A>{c.prices === 'cost' && <> <Badge c="red">Cost prices</Badge></>}</td><td>{[c.whatsapp && 'WhatsApp', c.email && 'Email'].filter(Boolean).join(', ')}</td><td className="nowrap">{at ? niceTime(at) : ''}</td><td className="num" data-l="Sent">{reached(c.counts) || ''}</td><td className="num bad" data-l="Failed">{c.counts.failed || ''}</td><td><Badge c={k}>{t}</Badge></td></tr>; })}</tbody></table></div>
        : <div className="panel empty"><p>Send an offer, a flyer or your price list to all your customers at once. Choose who, what and when, and it goes out by itself.</p><A className="btn main-btn" to="/campaigns/new">Make the first campaign</A></div>)}
      {tab === 'lists' && <Lists d={d} done={l.reload} />}
      {tab === 'stops' && <Stops d={d} done={l.reload} />}
      {tab === 'connect' && owner && <><MailConnect d={d} done={l.reload} /><WaConnect d={d} done={l.reload} /></>}
    </>; }}</Loading></>;
}

/* ---------- contact lists ---------- */
function Lists({ d, done }: { d: Overview; done: () => void }) {
  const [open, setOpen] = useState<ListRow | null>(null);
  return <><p className="muted" style={{ marginBottom: 12 }}>People who are not in your customer list yet. Your customers are already there when you make a campaign, so do not add them here.</p>
    {d.lists.length > 0 && <div className="panel flush"><table className="table"><tbody>{d.lists.map((x) => <tr key={x.id} className="go" onClick={() => setOpen(x)}><td className="strong"><button className="link">{x.name}</button></td><td className="num">{people(x.n)}</td></tr>)}</tbody></table></div>}
    <button className="btn main-btn" onClick={() => setOpen({ id: newId(), name: '', n: 0 })}>+ New contact list</button>
    {open && <ListModal start={open} close={() => { setOpen(null); done(); }} />}</>;
}
export function ListModal({ start, close }: { start: ListRow; close: () => void }) {
  const { boot, toast } = useStore(), cc = boot.prefs.countryCode, l = useLoad<(Contact & { id: string })[]>('contact-lists/' + start.id), [name, setName] = useState(start.name), [add, setAdd] = useState<Contact[]>([]), [paste, setPaste] = useState(''), [ok, setOk] = useState(false);
  const file = useRef<HTMLInputElement>(null), phone = (navigator as any).contacts as undefined | { select: (p: string[], o: object) => Promise<{ name?: string[]; tel?: string[]; email?: string[] }[]> };
  const take = (r: { good: Contact[]; bad: number }) => {
    const have = new Set([...add, ...(l.data ?? [])].map((x) => x.phone + '|' + x.email)), fresh = r.good.filter((x) => !have.has(x.phone + '|' + x.email));
    setAdd([...add, ...fresh]);
    toast(`${people(fresh.length)} ready to add${r.good.length > fresh.length ? `, ${r.good.length - fresh.length} already here` : ''}${r.bad ? `, ${r.bad} without a usable number or email` : ''}`, !fresh.length);
  };
  return <Modal title={start.name || 'New contact list'} wide close={close}><div className="stack">
    <F label="Name of the list"><Text v={name} set={setName} placeholder="New shops in Kandy" autoFocus /></F>
    <h3>Add people</h3>
    <div className="row">
      {phone && <Do act={async () => { const r = await phone.select(['name', 'tel', 'email'], { multiple: true }).catch(() => []); if (r.length) { const all = r.map((x) => ({ name: x.name?.[0] ?? '', phone: cleanPhone(x.tel?.[0] ?? '', cc), email: cleanEmail(x.email?.[0] ?? '') })), good = all.filter((x) => x.phone || x.email); take({ good, bad: all.length - good.length }); } }}>Choose from this phone's contacts</Do>}
      <button className="btn" onClick={() => file.current?.click()}>Open a contacts file</button>
      <input ref={file} type="file" accept=".vcf,.csv,.txt,text/vcard,text/csv" hidden aria-label="Contacts file" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; if (f.size > 20e6) return toast('That file is too big', true); if (/\.xlsx?$/i.test(f.name)) return toast('In Excel, choose Save As and pick CSV, then open that file here', true); take(readContacts(await f.text(), cc)); }} />
    </div>
    <details><summary className="link">How to get my phone or WhatsApp contacts</summary><div className="stack small" style={{ marginTop: 8 }}><p><b>Android phone:</b> open this page in Chrome on the phone and use "Choose from this phone's contacts". Or open the Contacts app, then Fix and manage, then Export to file.</p><p><b>iPhone:</b> open Contacts, tap Lists, hold a list, tap Export, and save the file. Then open it here.</p><p><b>WhatsApp:</b> it does not let any website read its contact list. The people in it are saved in your phone's contacts, so the ways above bring them too.</p></div></details>
    <F label="Or type or paste them" hint="One on each line: name, phone, email. The name and either of the others can be left out."><textarea className="in" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'Kamal Stores, 077 123 4567\nNimal, 071 000 0000, nimal@example.com'} /></F>
    {paste.trim() && <div><button className="btn" onClick={() => { take(readContacts(paste, cc)); setPaste(''); }}>Add these lines</button></div>}
    {add.length > 0 && <div className="note blue stack"><b>{people(add.length)} to add</b><div style={{ maxHeight: 160, overflow: 'auto' }}>{add.slice(0, 300).map((x, i) => <div key={i} className="row small"><span style={{ flex: 1 }}>{[x.name, x.phone && '+' + x.phone, x.email].filter(Boolean).join(', ')}</span><button className="x" aria-label="Leave out" onClick={() => setAdd(add.filter((y) => y !== x))}>×</button></div>)}</div>
      <Check on={ok} set={setOk}>These people agreed to get messages from {boot.company.name}</Check><p className="small">WhatsApp and email services require this. If people report your messages as unwanted, they can block your number or email.</p></div>}
    <div className="row end">{start.name && <Do className="btn danger" ask={`Delete the list "${start.name}"? The people in it are removed from the system.`} act={async () => { await post(`contact-lists/${start.id}/delete`); close(); }}>Delete list</Do>}<Do className="btn main-btn" done="List saved" act={async () => { await put('contact-lists/' + start.id, { name, contacts: add, agreed: ok }); close(); }}>Save list</Do></div>
    {l.data && l.data.length > 0 && <div className="scroll" style={{ maxHeight: 300, overflow: 'auto' }}><table className="table"><tbody>{l.data.map((x) => <tr key={x.id}><td className="strong">{x.name}</td><td>{x.phone && '+' + x.phone}</td><td>{x.email}</td><td className="num"><Do className="x" act={async () => { await post(`contacts/${x.id}/delete`); l.reload(); }}><span aria-label="Remove">×</span></Do></td></tr>)}</tbody></table></div>}
  </div></Modal>;
}
function Stops({ d, done }: { d: Overview; done: () => void }) {
  const [t, set] = useState('');
  return <div className="panel stack"><p>These people never get campaigns, even if they are a customer or on a list. Every message has a Stop button that adds them here. Bills and statements you send are not affected.</p>
    <div className="row"><div style={{ width: 280 }}><Text v={t} set={set} placeholder="Phone number or email" aria-label="Phone number or email" /></div><Do act={async () => { await post('opt-outs', { address: t }); set(''); done(); }}>Stop messages to this one</Do></div>
    {d.stops.length > 0 && <table className="table"><tbody>{d.stops.map((s) => <tr key={s.address}><td className="strong">{/^\d+$/.test(s.address) ? '+' + s.address : s.address}</td><td className="muted">{s.how === 'person' ? 'They asked to stop' : 'Added by you'}</td><td className="num">{s.how === 'owner' && <Do className="btn sm" act={async () => { await post('opt-outs', { address: /^\d+$/.test(s.address) ? '+' + s.address : s.address, on: false }); done(); }}>Allow again</Do>}</td></tr>)}</tbody></table>}</div>;
}

/* ---------- connections ---------- */
function MailConnect({ d, done }: { d: Overview; done: () => void }) {
  const { boot } = useStore(), [f, set] = useState({ user: d.mail?.user ?? '', pass: '', name: d.mail?.name ?? boot.company.name, host: d.mail?.host ?? 'smtp.gmail.com', daily: (d.mail?.daily ?? 400) as number | null }), [other, setOther] = useState(!!d.mail && d.mail.host !== 'smtp.gmail.com'), up = (x: Partial<typeof f>) => set({ ...f, ...x });
  return <section className="panel stack"><div className="row"><h2 style={{ flex: 1 }}>Email</h2>{d.mail ? <Badge c="green">Connected: {d.mail.user}</Badge> : <Badge>Not connected</Badge>}</div>
    <p>Free with a Gmail account. Google allows 500 emails a day, so the system stops at the number below and carries on the next day.</p>
    {!other && <ol style={{ margin: 0, paddingLeft: 22 }}><li>Turn on <a href="https://myaccount.google.com/signinoptions/twosv" target="_blank" rel="noopener">2-Step Verification</a> for the Gmail account.</li><li>Open <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">App passwords</a>, type TexPro as the name and press Create.</li><li>Copy the 16 letters Google shows and paste them here. Do not use your normal password.</li></ol>}
    <form className="stack" onSubmit={(e) => e.preventDefault()}><div className="cols"><F label="Gmail or email address"><Text v={f.user} set={(user) => up({ user })} type="email" autoComplete="off" /></F><F label="App password"><Text v={f.pass} set={(pass) => up({ pass })} type="password" autoComplete="new-password" /></F><F label="Name people see"><Text v={f.name} set={(name) => up({ name })} /></F><F label="Most emails in a day"><WholeIn v={f.daily} set={(daily) => up({ daily })} /></F>{other && <F label="Mail server" hint="It must offer SMTP on port 465"><Text v={f.host} set={(host) => up({ host })} /></F>}</div>
      <div className="row"><Do className="btn main-btn" done="Email connected" act={async () => { if (!f.daily || isBad(f.daily)) throw new Error('Type the most emails in a day'); await put('connections/mail', { ...f, host: other ? f.host : '' }); up({ pass: '' }); done(); }}>{d.mail ? 'Connect again' : 'Connect email'}</Do>{!other && <button className="link" type="button" onClick={() => setOther(true)}>Use another mail service</button>}{d.mail && <Do className="btn danger" ask="Disconnect the email? Campaigns by email will wait until it is connected again." act={async () => { await post('connections/mail/off'); done(); }}>Disconnect</Do>}</div></form></section>;
}
function WaConnect({ d, done }: { d: Overview; done: () => void }) {
  const { toast } = useStore(), [f, set] = useState({ phoneId: d.wa?.phoneId ?? '', wabaId: d.wa?.wabaId ?? '', appId: d.wa?.appId ?? '', token: '', secret: '', daily: (d.wa?.daily ?? 250) as number | null }), up = (x: Partial<typeof f>) => set({ ...f, ...x });
  const copy = (t: string) => <Do className="btn sm" act={async () => { await navigator.clipboard.writeText(t); toast('Copied'); }}>Copy</Do>;
  return <section className="panel stack"><div className="row"><h2 style={{ flex: 1 }}>WhatsApp Business</h2>{d.wa ? <Badge c="green">Connected: {d.wa.shown}{d.wa.test && ', free test number'}</Badge> : <Badge>Not connected</Badge>}</div>
    <p>This sends the business reminders to the owners by themselves, for free. Campaigns to customers work without it: the system prepares each message and you press Send in your own WhatsApp, also for free.</p>
    <ol style={{ margin: 0, paddingLeft: 22 }}><li>At <a href="https://developers.facebook.com/apps" target="_blank" rel="noopener">developers.facebook.com/apps</a> press Create App, choose "Connect with customers through WhatsApp", and pick or make your business. Meta then gives you a free test number.</li><li>Under API Setup, choose that test number in "From". In "To", press Manage phone number list and add each owner's WhatsApp number, up to 5. Each gets a code to type in.</li><li>On the same page, copy the phone number ID and the business account ID. Under App settings, Basic, copy the App ID and the App secret.</li><li>In <a href="https://business.facebook.com/settings/" target="_blank" rel="noopener">Business settings</a>, add a system user, give it the app and the WhatsApp account, and generate a token with whatsapp_business_messaging and whatsapp_business_management. If it asks how long the token lasts, choose the longest. The system reminds you 10 days before it ends.</li></ol>
    <p className="note"><b>Do not add a bank card or any payment method at Meta.</b> The test number does not need one, and without one there is nothing Meta can charge.</p>
    <form className="stack" onSubmit={(e) => e.preventDefault()}><div className="cols"><F label="Phone number ID"><Text v={f.phoneId} set={(phoneId) => up({ phoneId })} inputMode="numeric" /></F><F label="Business account ID"><Text v={f.wabaId} set={(wabaId) => up({ wabaId })} inputMode="numeric" /></F><F label="App ID"><Text v={f.appId} set={(appId) => up({ appId })} inputMode="numeric" /></F><F label="App secret"><Text v={f.secret} set={(secret) => up({ secret })} type="password" autoComplete="new-password" /></F><F label="Access token"><Text v={f.token} set={(token) => up({ token })} type="password" autoComplete="new-password" /></F><F label="Most people in a day"><WholeIn v={f.daily} set={(daily) => up({ daily })} /></F></div>
      <div className="row"><Do className="btn main-btn" done="WhatsApp Business connected" act={async () => { if (!f.daily || isBad(f.daily)) throw new Error('Type the most people in a day'); await put('connections/whatsapp', f); up({ token: '', secret: '' }); done(); }}>{d.wa ? 'Connect again' : 'Connect WhatsApp Business'}</Do>{d.wa && <Do className="btn danger" ask="Disconnect WhatsApp Business? Campaigns by WhatsApp will wait until it is connected again." act={async () => { await post('connections/whatsapp/off'); done(); }}>Disconnect</Do>}</div></form>
    {d.wa && <div className="note blue stack"><b>Last step, so you can see who got each message and replies of STOP are obeyed</b><p>In the Meta app, open WhatsApp, Configuration. Paste these two, press Verify and save, then subscribe to "messages".</p><div className="row"><span>Callback URL: <code>{d.hook}</code></span>{copy(d.hook)}</div><div className="row"><span>Verify token: <code>{d.wa.verify}</code></span>{copy(d.wa.verify)}</div></div>}
    {d.wa && !d.wa.test && <div className="stack"><Check on={!!d.wa.paid} set={async (on) => { if (on && !confirm(`Meta charges about US$${WA_USD} for each campaign message to each customer. Allow it?`)) return; await post('connections/whatsapp/paid', { on }); done(); }}>Let campaigns go to customers by themselves. Meta charges about US${WA_USD.toFixed(3)} for each message.</Check><p className="muted small">Off means nothing that Meta charges for is ever sent.</p></div>}</section>;
}

/* ---------- making a campaign ---------- */
const blank = (): Campaign => ({ id: newId(), name: '', status: 'draft', audience: noAudience, whatsapp: 1, email: 0, by_hand: 0, subject: '', message: '', media_id: null, prices: 'none', products: [], send_at: null, repeat: 'none', version: 1 });
/** Any picture becomes a JPEG small enough to load fast on a phone. */
async function shrink(f: File): Promise<string> {
  const img = await createImageBitmap(f).catch(() => { throw new Error('That picture could not be opened. Use a JPG or PNG.'); });
  for (const [side, q] of [[1400, 0.85], [1200, 0.75], [1000, 0.6]] as const) {
    const k = Math.min(1, side / Math.max(img.width, img.height)), cv = document.createElement('canvas');
    cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    const g = cv.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
    const d = cv.toDataURL('image/jpeg', q).split(',')[1]; if (d.length < 900_000) return d;
  }
  throw new Error('That picture is too big. Use a smaller one.');
}
const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

export function CampaignEdit({ id, copy }: { id?: string; copy?: string | null }) {
  const o = useLoad<Overview>('campaigns'), old = useLoad<any>(id || copy ? 'campaigns/' + (id || copy) : null);
  if (id || copy) return <Loading of={old}>{() => <Loading of={o}>{() => <Editor o={o.data!} reloadLists={o.reload} isNew={!id} start={id ? old.data : { ...old.data, id: newId(), name: old.data.name + ' (copy)', status: 'draft', send_at: null, version: 1 }} />}</Loading>}</Loading>;
  return <Loading of={o}>{() => <Editor o={o.data!} reloadLists={o.reload} isNew start={blank()} />}</Loading>;
}
function Editor({ start, o, isNew, reloadLists }: { start: Campaign; o: Overview; isNew: boolean; reloadLists: () => void }) {
  const { boot, toast, owner, can } = useStore(), [first] = useState(start), [c, set] = useState(first), up = (x: Partial<Campaign>) => set((y) => ({ ...y, ...x })), a = c.audience, upA = (x: Partial<Audience>) => up({ audience: { ...a, ...x } });
  const [when, setWhen] = useState<'now' | 'later'>(first.send_at ? 'later' : 'now'), [at, setAt] = useState(toLocal(first.send_at && first.send_at > Date.now() ? first.send_at : Math.ceil((Date.now() + 36e5) / 36e5) * 36e5)), [hand, setHand] = useState(!!first.by_hand), [costOk, setCostOk] = useState(false);
  const [who, setWho] = useState<any>(null), [show, setShow] = useState(false), [newList, setNewList] = useState<ListRow | null>(null), [find, setFind] = useState(''), [saved, setSaved] = useState(false), file = useRef<HTMLInputElement>(null);
  useUnsaved(!saved && c !== first);
  const key = JSON.stringify(a);
  useEffect(() => { let live = true; setWho(null); const h = setTimeout(() => post('campaigns/audience', { audience: a }).then((x) => live && setWho(x), (e) => live && toast(e.message, true)), 350); return () => { live = false; clearTimeout(h); }; }, [key, o.lists]);
  const towns = useMemo(() => [...new Set(boot.customers.filter((x) => x.active && x.town).map((x) => x.town))].sort(), [boot]);
  const tables = useMemo(() => priceTables(boot.products, c.prices, c.products), [boot, c.prices, c.products]);
  const auto = !!c.whatsapp && !!o.wa?.paid && !hand, wording = auto ? templateProblem(c.message) : '', nWa = c.whatsapp ? who?.phones ?? 0 : 0, nMail = c.email ? who?.emails ?? 0 : 0;
  const go = (action: 'draft' | 'schedule' | 'now') => async () => {
    const send_at = when === 'later' || c.repeat !== 'none' ? fromLocal(at) : null;
    if (action === 'schedule' && !send_at) throw new Error('Choose the day and time');
    const r = await put('campaigns/' + c.id, { ...c, by_hand: hand, action, send_at, cost_ok: costOk });
    setSaved(true);
    toast(action === 'draft' ? 'Draft saved' : r.by_hand && c.whatsapp ? 'Set. You will be told when the WhatsApp messages are ready to send.' : action === 'now' ? 'Going out now. This takes a minute or more.' : `Set. It goes out by itself on ${niceTime(send_at!)}.`);
    setTimeout(() => nav('/campaigns/' + c.id, true), 0);
  };
  const setPrices = (prices: PriceKind) => { setCostOk(false); up({ prices, ...(prices === 'cost' ? { repeat: 'none' as Repeat } : {}) }); };
  const later = when === 'later' || c.repeat !== 'none';
  const reach = [nWa ? `${nWa} by WhatsApp` : '', nMail ? `${nMail} by email` : ''].filter(Boolean).join(', ');
  return <><div className="head"><h1 className="grow">{isNew ? 'New campaign' : 'Change campaign'}</h1></div>
    <section className="panel"><F label="Name of this campaign" hint="Only you see this"><Text v={c.name} set={(name) => up({ name })} placeholder="New Year offer" autoFocus={isNew} /></F></section>

    <section className="panel stack"><h2>1. Who gets it</h2>
      <F label="Customers"><select className="in" value={a.customers} onChange={(e) => upA({ customers: e.target.value as Audience['customers'] })}><option value="all">All my customers</option><option value="filter">Some customers, by town or what they buy</option><option value="pick">Customers I tick</option><option value="none">No customers, only the lists below</option></select></F>
      {a.customers === 'filter' && <div className="stack">
        {towns.length > 0 && <div><p className="small strong">Towns {a.towns.length === 0 && <span className="muted">(any)</span>}</p><div className="chips">{towns.map((t) => <button key={t} className={'chip' + (a.towns.includes(t) ? ' on' : '')} aria-pressed={a.towns.includes(t)} onClick={() => upA({ towns: toggle(a.towns, t) })}>{t}</button>)}</div></div>}
        <div><p className="small strong">Have bought {a.products.length === 0 && <span className="muted">(anything)</span>}</p><div className="chips">{boot.products.filter((p) => p.active).map((p) => <button key={p.id} className={'chip' + (a.products.includes(p.id) ? ' on' : '')} aria-pressed={a.products.includes(p.id)} onClick={() => upA({ products: toggle(a.products, p.id) })}>{p.name}</button>)}</div></div>
        <div className="row"><select className="in" style={{ width: 'auto' }} aria-label="Buying lately" value={a.activity} onChange={(e) => upA({ activity: e.target.value as Audience['activity'] })}><option value="">Whether they bought lately or not</option><option value="recent">Bought in the last</option><option value="quiet">Have not bought in the last</option></select>{a.activity && <><div style={{ width: 80 }}><WholeIn v={a.days} set={(v) => { if (v && !isBad(v)) upA({ days: v }); }} aria-label="Days" /></div>days</>}</div></div>}
      {a.customers === 'pick' && <div className="stack"><div style={{ maxWidth: 320 }}><Text v={find} set={setFind} placeholder="Find name or town" aria-label="Find" /></div><div style={{ maxHeight: 280, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 12px' }}>{boot.customers.filter((x) => x.active && `${x.name} ${x.town}`.toLowerCase().includes(find.toLowerCase())).map((x) => <Check key={x.id} on={a.ids.includes(x.id)} set={() => upA({ ids: toggle(a.ids, x.id) })}>{x.name} <span className="muted small">{x.town}</span></Check>)}</div></div>}
      <div><p className="small strong">And these contact lists</p><div className="chips">{o.lists.map((l) => <button key={l.id} className={'chip' + (a.lists.includes(l.id) ? ' on' : '')} aria-pressed={a.lists.includes(l.id)} onClick={() => upA({ lists: toggle(a.lists, l.id) })}>{l.name}<small>{l.n}</small></button>)}<button className="chip" onClick={() => setNewList({ id: newId(), name: '', n: 0 })}>+ Add new people</button></div></div>
      <p className="note blue" role="status">{who ? <>{people(who.total)}: {who.phones} with a phone number, {who.emails} with an email.{who.stopped ? ` ${who.stopped} asked to stop and are left out.` : ''} {who.total > 0 && <button className="link" onClick={() => setShow(true)}>See who</button>}</> : 'Counting'}</p></section>

    <section className="panel stack"><h2>2. How to send it</h2>
      <Check on={!!c.whatsapp} set={(v) => up({ whatsapp: v ? 1 : 0 })}>WhatsApp</Check>
      {!!c.whatsapp && (o.wa?.paid ? <><Check on={hand} set={setHand}>I will send these from my own WhatsApp, one by one</Check>{auto && <p className="muted small">Meta checks the wording first. That can take up to 24 hours, so set the campaign a day early. Meta's charge is about US${(nWa * WA_USD).toFixed(2)} for {people(nWa)}.</p>}</> : <p className="note">This is free. The system prepares each message and tells you when it is time. You then press Send for each person in your own WhatsApp.</p>)}
      <Check on={!!c.email} set={(v) => up({ email: v ? 1 : 0 })}>Email</Check>
      {!!c.email && !o.mail && <p className="note">Email is not connected yet. {owner ? <>It is free with Gmail and takes about five minutes under <A to="/campaigns?tab=connect">Connections</A>.</> : 'The owner can connect it under Connections.'} Until then you can save this as a draft.</p>}</section>

    <section className="panel stack"><h2>3. What to send</h2>
      {!!c.email && <F label="Email subject"><Text v={c.subject} set={(subject) => up({ subject })} maxLength={150} /></F>}
      <F label="Message" hint="Write {name} where the person's own name should go. Sinhala and Tamil work too."><textarea className="in" style={{ minHeight: 130 }} value={c.message} maxLength={4000} onChange={(e) => up({ message: e.target.value })} placeholder={'Hello {name}, our new stock has arrived.'} /></F>
      {c.message && wording && <p className="note">{wording}</p>}
      <div><p className="small strong">Flyer or picture</p>{c.media_id && <img src={'/m/' + c.media_id} alt="Flyer" style={{ maxWidth: 220, maxHeight: 260, display: 'block', borderRadius: 6, border: '1px solid var(--line)', margin: '6px 0' }} />}
        <div className="row"><button className="btn" onClick={() => file.current?.click()}>{c.media_id ? 'Change picture' : 'Add a picture'}</button>{c.media_id && <button className="btn danger" onClick={() => up({ media_id: null })}>Remove</button>}<input ref={file} type="file" accept="image/*" hidden aria-label="Picture" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { up({ media_id: (await post('campaign-media', { data: await shrink(f) })).id }); } catch (x) { toast((x as Error).message, true); } }} /></div></div>
      {can('prices.view') && <div className="stack"><p className="small strong">Price list</p><div><Seg<PriceKind> label="Price list" v={c.prices} set={setPrices} opts={[['none', 'None'], ['selling', 'Selling prices'], ...(can('costs.view') ? [['cost', 'My cost prices'] as [PriceKind, string]] : [])]} /></div>
        {c.prices !== 'none' && <><div className="chips"><button className={'chip' + (c.products.length ? '' : ' on')} onClick={() => up({ products: [] })}>Every product</button>{boot.products.filter((p) => p.active).map((p) => <button key={p.id} className={'chip' + (c.products.includes(p.id) ? ' on' : '')} aria-pressed={c.products.includes(p.id)} onClick={() => up({ products: toggle(c.products, p.id) })}>{p.name}</button>)}</div>
          {c.prices === 'cost' && <div className="note red stack"><b>These are the prices you pay your suppliers.</b><p>Anyone who gets this can work out your profit. They are sent as a private link that closes after 14 days, once only.</p><Check on={costOk} set={setCostOk}>Yes, let these people see my cost prices</Check></div>}
          {tables.length ? <p className="muted small">Uses the {c.prices === 'cost' ? 'cost' : 'standard selling'} prices in the system at the moment it goes out. Special prices of a shop are not used.</p> : <p className="note">No {c.prices} prices are entered for these products yet. <A to="/products">Add them under Products, prices</A>.</p>}</>}</div>}</section>

    <section className="panel stack"><h2>4. When</h2>
      <div className="row"><Seg label="When" v={when} set={(v) => { setWhen(v); if (v === 'now') up({ repeat: 'none' }); }} opts={[['now', 'Send now'], ['later', 'Choose a time']]} />{later && <input className="in" style={{ width: 'auto' }} type="datetime-local" aria-label="Day and time" value={at} min={toLocal(Date.now())} onChange={(e) => setAt(e.target.value)} />}</div>
      {later && <div className="row"><Seg<Repeat> label="Repeat" v={c.repeat} set={(repeat) => { if (c.prices === 'cost' && repeat !== 'none') return toast('Cost prices can only be sent once', true); up({ repeat }); }} opts={REPEAT} />{c.repeat !== 'none' && <span className="muted small">Each time it uses the latest prices and includes new customers.</span>}</div>}</section>

    <section className="panel stack"><h2>How it looks</h2><Preview c={c} name={who?.list?.[0]?.name ?? ''} tables={tables} /></section>
    <div className="bar"><span className="grow strong">{reach || (who ? 'Nobody to send to yet' : '')}</span><Do act={go('draft')}>Save draft</Do><Do className="btn main-btn" disabled={!who || !reach || (c.prices === 'cost' && !costOk)} ask={c.prices === 'cost' ? `Your COST prices will go to ${reach}. Continue?` : later ? undefined : `Send this now to ${reach}?`} act={go(later ? 'schedule' : 'now')}>{later ? 'Set and send by itself' : 'Send now'}</Do></div>
    {show && who && <Modal title={people(who.total)} close={() => setShow(false)}><div style={{ maxHeight: '60vh', overflow: 'auto' }}><table className="table"><tbody>{who.list.map((x: any, i: number) => <tr key={i}><td className="strong">{x.name}</td><td>{x.phone && '+' + x.phone}</td><td>{x.email}</td></tr>)}</tbody></table></div></Modal>}
    {newList && <ListModal start={newList} close={() => { const nid = newList.id; setNewList(null); reloadLists(); get<unknown[]>('contact-lists/' + nid).then((x) => { if (x.length) upA({ lists: [...a.lists, nid] }); }, () => {}); }} />}
  </>;
}
function Preview({ c, name, tables }: { c: Pick<Campaign, 'message' | 'media_id' | 'prices'>; name: string; tables: ReturnType<typeof priceTables> }) {
  const { boot } = useStore();
  if (!c.message && !c.media_id && !tables.length) return <p className="muted">Add a message, a picture or a price list to see it here.</p>;
  return <div style={{ maxWidth: 460, border: '1px solid var(--line)', borderRadius: 8, padding: 16, overflow: 'hidden' }}>{c.media_id && <img src={'/m/' + c.media_id} alt="" style={{ width: '100%', borderRadius: 6, marginBottom: 12 }} />}<p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{personal(c.message, name)}</p>
    {tables.map((t, i) => <div key={i} className="scroll" style={{ marginTop: 12 }}><b>{t.name}</b><table className="pg"><thead><tr><th />{t.cols.map((x, k) => <th key={k}>{x}</th>)}</tr></thead><tbody>{t.rows.map((r, k) => <tr key={k}><th>{r.label}</th>{r.cents.map((v, j) => <td key={j} className="num">{v === null ? '-' : formatMoney(v)}</td>)}</tr>)}</tbody></table></div>)}
    {tables.length > 0 && <p className="muted small" style={{ marginTop: 8 }}>Rs. for one piece</p>}<p className="muted small" style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 8 }}>{boot.company.name}. Every message has a link to stop them.</p></div>;
}

/* ---------- one campaign ---------- */
const SEND: Record<string, [string, string]> = { queued: ['Waiting', ''], hand: ['For you to send', 'amber'], sending: ['Sending', 'blue'], sent: ['Sent', 'green'], delivered: ['Delivered', 'green'], read: ['Read', 'green'], failed: ['Failed', 'red'], skipped: ['Left out', ''] };
export function CampaignPage({ id }: { id: string }) {
  const { boot, toast } = useStore(), [run, setRun] = useState(''), l = useLoad<any>(`campaigns/${id}${run ? '?run=' + run : ''}`), [test, setTest] = useState<string | null>(null), d = l.data;
  const busy = d && ((d.status === 'scheduled' && d.send_at <= Date.now() + 90e3) || d.sends.some((s: any) => s.status === 'queued' || s.status === 'sending'));
  useEffect(() => { if (!busy) return; const t = setInterval(() => { if (!document.hidden) l.reload(); }, 10000); return () => clearInterval(t); }, [busy, l.reload]);
  return <Loading of={l}>{() => {
    const counts: Record<string, number> = {}; for (const s of d.sends) counts[s.status] = (counts[s.status] ?? 0) + 1;
    const cur = d.runs.find((r: any) => r.id === d.run), [t, k] = state({ ...d, counts, run_problem: cur?.status === 'sending' ? cur.problem : '' }), waiting = d.sends.filter((s: any) => s.status === 'hand'), live = d.status === 'scheduled' || d.runs.some((r: any) => r.status === 'sending');
    const text = (s: any) => { const link = `${location.origin}/c/${s.id}`; return `${personal(d.message, s.name)}${d.message ? '\n\n' : ''}${d.prices !== 'none' ? 'Price list: ' : d.media_id ? 'See more: ' : 'To stop these messages: '}${link}`; };
    const markSent = async (s: any, status: string) => { await post('campaign-sends/' + s.id, { status }); l.reload(); };
    const problem = d.wa_state === 'rejected' && !d.by_hand ? d.wa_reason : d.problem || (cur?.status === 'sending' ? cur.problem : '');
    return <><div className="head"><h1 className="grow">{d.name} <Badge c={k}>{t}</Badge></h1>
      {d.status !== 'done' && <A className="btn" to={`/campaigns/${id}/edit`}>Change</A>}<A className="btn" to={`/campaigns/new?copy=${id}`}>Copy to a new one</A>{!!d.email && <button className="btn" onClick={() => setTest(boot.company.email)}>Send a test email</button>}{live && <Do className="btn danger" ask="Stop this campaign? Messages already sent cannot be taken back." done="Stopped" act={async () => { await post(`campaigns/${id}/stop`); l.reload(); }}>Stop</Do>}</div>
      {problem && <div className="note red stack" style={{ marginBottom: 16 }}><p>{problem}</p>{!!d.whatsapp && !d.by_hand && live && <div><Do ask="Send the WhatsApp messages from your own phone instead?" act={async () => { await post(`campaigns/${id}/hand`); l.reload(); }}>Send them by hand instead</Do></div>}</div>}
      {d.status === 'scheduled' && <p className="note blue" style={{ marginBottom: 16 }}>{d.send_at <= Date.now() ? 'Starting within a minute.' : `Goes out on ${niceTime(d.send_at)}${d.repeat === 'weekly' ? ', then every week' : d.repeat === 'monthly' ? ', then every month' : ''}.`}{['new', 'pending'].includes(d.wa_state) && !d.by_hand ? ' Meta is still checking the WhatsApp wording. It goes out as soon as that is approved.' : ''}{d.by_hand && d.whatsapp ? ' You will be told when the WhatsApp messages are ready for you to send.' : ''}</p>}
      {waiting.length > 0 && <section className="panel stack"><h2>{waiting.length} WhatsApp {waiting.length === 1 ? 'message' : 'messages'} for you to send</h2><p>Press the button, then press Send in WhatsApp and come back for the next one.</p><div className="row"><a className="btn main-btn big" href={`https://wa.me/${waiting[0].address}?text=${encodeURIComponent(text(waiting[0]))}`} target="_blank" rel="noopener" onClick={() => { markSent(waiting[0], 'sent').catch((e) => toast(e.message, true)); }}>Open WhatsApp for {waiting[0].name || '+' + waiting[0].address}</a><Do act={() => markSent(waiting[0], 'skipped')}>Leave this one out</Do></div></section>}
      {d.runs.length > 0 && <div className="figs"><div><span>Sent</span><b>{reached(counts)}</b></div>{(counts.delivered || counts.read) ? <div><span>Seen as delivered</span><b>{(counts.delivered ?? 0) + (counts.read ?? 0)}</b></div> : null}<div><span>Still to go</span><b>{(counts.queued ?? 0) + (counts.sending ?? 0) + (counts.hand ?? 0)}</b></div><div><span>Failed</span><b className={counts.failed ? 'bad' : ''}>{counts.failed ?? 0}</b></div><div><span>Left out</span><b>{counts.skipped ?? 0}</b></div></div>}
      <div className="two"><div>{d.runs.length > 1 && <F label="Which time"><select className="in" value={d.run} onChange={(e) => setRun(e.target.value)}>{d.runs.map((r: any) => <option key={r.id} value={r.id}>{niceTime(r.at)}</option>)}</select></F>}
        {d.sends.length > 0 ? <div className="panel flush scroll" style={{ marginTop: 12 }}><table className="table cards"><thead><tr><th>Person</th><th>Sent to</th><th>Status</th><th /></tr></thead><tbody>{d.sends.map((s: any) => <tr key={s.id}><td className="strong">{s.name}</td><td>{s.channel === 'whatsapp' ? '+' + s.address : s.address}</td><td><Badge c={SEND[s.status][1]}>{SEND[s.status][0]}</Badge>{s.error && <div className="small muted">{s.error}</div>}</td><td className="num">{!!d.by_hand && s.channel === 'whatsapp' && s.status === 'sent' && <Do className="btn sm" act={() => markSent(s, 'hand')}>Not sent</Do>}</td></tr>)}</tbody></table></div> : <div className="panel empty"><p>Nothing has gone out yet.</p></div>}</div>
        <section className="panel"><h2>The message</h2>{d.subject && <p className="strong" style={{ marginBottom: 8 }}>{d.subject}</p>}<Preview c={d} name="" tables={priceTables(boot.products, d.prices, d.products)} />{d.prices !== 'none' && <p className="muted small" style={{ marginTop: 8 }}>Shown with today's prices. Each person sees the prices of the day it was sent.</p>}</section></div>
      {test !== null && <Modal title="Send a test email" close={() => setTest(null)}><div className="stack"><F label="Send it to"><Text v={test} set={setTest} type="email" autoFocus /></F><div className="row end"><Do className="btn main-btn" done="Test sent. Check that inbox." act={async () => { await post(`campaigns/${id}/test`, { to: test }); setTest(null); }}>Send the test</Do></div></div></Modal>}
    </>;
  }}</Loading>;
}
