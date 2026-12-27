import { useEffect, useState } from 'react';
import { cleanPhone, niceTime } from '../../shared/campaign';
import { GROUPS, MARKETING_USD, UTILITY_USD, type How, type OwnerAlerts } from '../../shared/owners';
import { post, put } from '../api';
import { A, Loading, useLoad, useStore, useUnsaved } from '../store';
import { Badge, Check, Do, F, Seg, Text } from '../ui';

interface Sent { id: string; kind: 'one' | 'list' | 'day' | 'test'; name: string; phone: string; text: string; status: string; error: string; created: number }
interface Data { set: OwnerAlerts; connected: string | null; wording: 'new' | 'pending' | 'approved' | 'rejected'; reason: string; marketing: boolean; sends: Sent[]; month: number; trouble: string | null; preview: string; waiting: number }
const STATE: Record<string, [string, string]> = { queued: ['Waiting', 'amber'], sending: ['Sending', 'blue'], sent: ['Sent', 'blue'], delivered: ['Arrived', 'green'], read: ['Read', 'green'], failed: ['Not sent', 'red'], skipped: ['Left out', ''] };
const KIND = { one: 'Reminder', list: 'List', day: 'Day\'s work', test: 'Test' };

export function OwnersTab() {
  const l = useLoad<Data>('owner-alerts');
  return <Loading of={l}>{() => <Panel d={l.data!} set={l.set} />}</Loading>;
}
function Panel({ d, set }: { d: Data; set: (d: Data) => void }) {
  const { boot } = useStore(), cc = boot.prefs.countryCode || '94', start = (x: OwnerAlerts) => ({ ...x, people: x.people.length ? x.people.map((p) => ({ ...p, phone: '+' + p.phone })) : [{ name: '', phone: '' }] });
  const [f, setF] = useState(() => start(d.set)), [dirty, setDirty] = useState(false), up = (x: Partial<OwnerAlerts>) => { setF({ ...f, ...x }); setDirty(true); };
  useUnsaved(dirty);
  useEffect(() => { if (!dirty) setF(start(d.set)); }, [d]);
  const person = (i: number, x: object) => up({ people: f.people.map((p, k) => (k === i ? { ...p, ...x } : p)) }), price = d.marketing ? MARKETING_USD : UTILITY_USD;
  const save = async (on: boolean) => { set(await put('owner-alerts', { ...f, on, people: f.people.filter((p) => p.name.trim() || p.phone.trim()) })); setF((x) => ({ ...x, on })); setDirty(false); };
  const [state, colour] = !d.set.on ? ['Off', ''] : !d.connected ? ['Waiting for WhatsApp Business', 'amber'] : d.wording === 'rejected' ? ['Wording not approved', 'red'] : d.wording !== 'approved' ? ['Meta is checking the wording', 'amber'] : d.trouble ? ['Needs you', 'red'] : ['On', 'green'];
  return <><section className="panel stack"><div className="row"><h2 style={{ flex: 1 }}>Reminders to the owners' WhatsApp</h2><Badge c={colour}>{state}</Badge></div>
    <p>The system sends the business reminders to these numbers by itself, day and night, with nobody signed in. Nobody else gets them.</p>
    {!d.connected && <div className="note stack"><b>One thing is needed first: WhatsApp Business</b><p>WhatsApp lets a system send by itself only through Meta's official service. Connect it once under <A to="/campaigns?tab=connect">Campaigns, Connections</A>. You can fill in and save this page now, and the reminders begin by themselves after that.</p></div>}
    {d.connected && d.trouble && <div className="note red row"><span style={{ flex: 1 }}>{d.trouble}</span>{d.wording === 'rejected' && <Do act={async () => set(await post('owner-alerts/wording'))}>Ask Meta again</Do>}</div>}
    {d.connected && d.set.on && ['new', 'pending'].includes(d.wording) && <p className="note blue">Meta checks the wording once before the first reminder. It often takes minutes and can take up to 24 hours. Then the reminders begin by themselves.</p>}
    <h3>Who gets them</h3>
    {f.people.map((p, i) => { const n = cleanPhone(p.phone, cc); return <div className="row" key={i}><div style={{ width: 170 }}><Text v={p.name} set={(name) => person(i, { name })} aria-label={`Name ${i + 1}`} placeholder="Name" maxLength={60} /></div><div style={{ width: 210 }}><Text v={p.phone} set={(phone) => person(i, { phone })} aria-label={`WhatsApp number ${i + 1}`} placeholder="WhatsApp number" inputMode="tel" maxLength={40} /></div>
      {n ? <span className="muted small">Goes to +{n}</span> : p.phone && <span className="bad small">Not a full number</span>}
      {d.set.on && d.connected && d.set.people.some((x) => x.phone === n) && <Do className="btn sm" done="Test sent" act={async () => set(await post('owner-alerts/test', { phone: n }))}>Send a test</Do>}
      <button type="button" className="x" aria-label={`Remove number ${i + 1}`} onClick={() => up({ people: f.people.filter((_, k) => k !== i) })}>×</button></div>; })}
    <div><button type="button" className="btn" disabled={f.people.length >= 10} onClick={() => up({ people: [...f.people, { name: '', phone: '' }] })}>+ Add another number</button></div>
    <p className="muted small">Check each number twice. The messages have customer names and amounts in them.</p>
    <h3>What they get</h3>
    {GROUPS.map(([k, label, hint]) => <div className="row" key={k}><div style={{ flex: '1 1 260px' }}><b>{label}</b><br /><span className="muted small">{hint}</span></div><Seg<How> label={label} v={f.how[k]} set={(v) => up({ how: { ...f.how, [k]: v } })} opts={[['now', 'Straight away'], ['list', 'Only in the list'], ['off', 'Off']]} /></div>)}
    <h3>When</h3>
    <div className="row"><span>List of everything waiting, at</span>{f.times.map((t, i) => <span key={i} className="nowrap"><input className="in" style={{ width: 'auto' }} type="time" required aria-label={`Time of the list ${i + 1}`} value={t} onChange={(e) => up({ times: f.times.map((x, k) => (k === i ? e.target.value : x)) })} /><button type="button" className="x" aria-label={`Remove time ${i + 1}`} onClick={() => up({ times: f.times.filter((_, k) => k !== i) })}>×</button></span>)}{f.times.length < 4 && <button type="button" className="btn sm" onClick={() => up({ times: [...f.times, '14:00'] })}>+ Add a time</button>}</div>
    <div className="row"><Check on={!!f.day} set={(v) => up({ day: v ? '19:00' : '' })}>The day's work: bills, money received, orders and deliveries</Check>{f.day && <input className="in" style={{ width: 'auto' }} type="time" required aria-label="Time of the day's work" value={f.day} onChange={(e) => up({ day: e.target.value })} />}</div>
    <div className="row"><span>"Straight away" only between</span><input className="in" style={{ width: 'auto' }} type="time" required aria-label="From" value={f.from} onChange={(e) => up({ from: e.target.value })} /><span>and</span><input className="in" style={{ width: 'auto' }} type="time" required aria-label="Until" value={f.to} onChange={(e) => up({ to: e.target.value })} /></div>
    <p className="muted small">Sri Lanka time. A reminder comes straight away once, then stays in the daily list until the work is done. Several at the same moment come as one message. When there is nothing to say, nothing is sent.</p>
    <p className="muted small">Meta charges about US${price} for each message to each number. {d.month > 0 && `This month: ${d.month} ${d.month === 1 ? 'message' : 'messages'}, about US$${(d.month * price).toFixed(2)}.`}{d.marketing && ' Meta has counted this wording as marketing, which costs more. You can ask Meta to look again in WhatsApp Manager.'}</p>
    <div className="row end">{d.set.on && <Do className="btn danger" ask="Turn off the reminders to WhatsApp?" done="Reminders to WhatsApp are off" act={() => save(false)}>Turn off</Do>}<Do className="btn main-btn" done="WhatsApp reminders saved" act={() => save(true)}>{d.set.on ? 'Save' : 'Save and turn on'}</Do></div></section>
    <section className="panel stack"><h2>What the list says now</h2><div className="note" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{d.preview}</div>{d.set.on && d.connected && d.waiting > 0 && <div><Do ask={`Send this list now to ${d.set.people.map((p) => p.name).join(', ')}?`} done="List sent" act={async () => set(await post('owner-alerts/list'))}>Send this list now</Do></div>}</section>
    {d.sends.length > 0 && <section className="panel flush"><h2>What was sent</h2><div className="scroll"><table className="table cards"><thead><tr><th>When</th><th>To</th><th>Message</th><th>State</th></tr></thead><tbody>{d.sends.map((x) => { const [t, c] = STATE[x.status] ?? [x.status, '']; return <tr key={x.id}><td className="nowrap">{niceTime(x.created)}</td><td>{x.name}</td><td style={{ overflowWrap: 'anywhere' }}><details><summary>{KIND[x.kind]}{x.kind === 'one' && `: ${x.text.split('\n')[0].replace(/^Business reminder: /, '')}`}</summary><div className="small" style={{ whiteSpace: 'pre-wrap' }}>{x.text}</div></details></td><td><Badge c={c}>{t}</Badge>{x.error && <div className="small muted">{x.error}</div>}</td></tr>; })}</tbody></table></div></section>}</>;
}
