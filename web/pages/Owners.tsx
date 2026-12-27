import { useEffect, useState } from 'react';
import { cleanPhone, niceTime } from '../../shared/campaign';
import { GROUPS, type How, type OwnerAlerts } from '../../shared/owners';
import { post, put } from '../api';
import { A, Loading, useLoad, useStore, useUnsaved } from '../store';
import { Badge, Check, Do, F, Seg, Text } from '../ui';

interface Sent { id: string; kind: 'one' | 'list' | 'day' | 'test'; name: string; phone: string; email: string; via: string; text: string; status: string; error: string; created: number }
interface Data { set: OwnerAlerts; connected: { shown: string; test: boolean } | null; mail: boolean; free: { used: number; of: number }; /** Until when each number can be answered for free. */ open: Record<string, number>; wording: 'new' | 'pending' | 'approved' | 'rejected'; reason: string; sends: Sent[]; trouble: string | null; preview: string; waiting: number }
const STATE: Record<string, [string, string]> = { queued: ['Waiting', 'amber'], sending: ['Sending', 'blue'], sent: ['Sent', 'blue'], delivered: ['Arrived', 'green'], read: ['Read', 'green'], failed: ['Not sent', 'red'], skipped: ['Left out', ''] };
const KIND = { one: 'Reminder', list: 'List', day: 'Day\'s work', test: 'Test' };

export function OwnersTab() {
  const l = useLoad<Data>('owner-alerts');
  return <Loading of={l}>{() => <Panel d={l.data!} set={l.set} />}</Loading>;
}
function Panel({ d, set }: { d: Data; set: (d: Data) => void }) {
  const { boot } = useStore(), cc = boot.prefs.countryCode || '94', start = (x: OwnerAlerts) => ({ ...x, people: x.people.length ? x.people.map((p) => ({ ...p, phone: p.phone && '+' + p.phone })) : [{ name: '', phone: '', email: '' }] });
  const [f, setF] = useState(() => start(d.set)), [dirty, setDirty] = useState(false), up = (x: Partial<OwnerAlerts>) => { setF({ ...f, ...x }); setDirty(true); };
  useUnsaved(dirty);
  useEffect(() => { if (!dirty) setF(start(d.set)); }, [d]);
  const person = (i: number, x: object) => up({ people: f.people.map((p, k) => (k === i ? { ...p, ...x } : p)) }), wa = d.connected, mine = wa?.shown.match(/\+[\d\s()-]+$/)?.[0].replace(/\D/g, '');
  const save = async (on: boolean) => { set(await put('owner-alerts', { ...f, on, people: f.people.filter((p) => p.name.trim() || p.phone.trim() || p.email.trim()) })); setF((x) => ({ ...x, on })); setDirty(false); };
  const [state, colour] = !d.set.on ? ['Off', ''] : !wa && !d.mail ? ['Connect WhatsApp or email', 'amber'] : wa?.test && ['new', 'pending'].includes(d.wording) ? ['Meta is checking the wording', 'amber'] : d.trouble ? ['Needs you', 'red'] : ['On', 'green'];
  return <><section className="panel stack"><div className="row"><h2 style={{ flex: 1 }}>Reminders to the owners</h2><Badge c={colour}>{state}</Badge></div>
    <p>The system sends the business reminders to these people by itself, even when nobody is signed in. Nobody else gets them.</p>
    <p><b>It never costs anything.</b> A message that Meta would charge for is not sent. It goes by email instead, or waits.</p>
    {(!wa || !d.mail) && <div className="note stack"><b>{!wa && !d.mail ? 'Connect one of these first' : 'Another free way'}</b>{!d.mail && <p><b>Email:</b> free with Gmail, about five minutes, and nothing to do each day.</p>}{!wa && <p><b>WhatsApp:</b> free with Meta's own test number, for up to 5 people.</p>}<p>Both are under <A to="/campaigns?tab=connect">Campaigns, Connections</A>. Phone notifications also work: turn them on under <A to="/settings?tab=reminders">Reminders</A> on each phone.</p></div>}
    {wa && !wa.test && <div className="note blue stack"><b>To get them on WhatsApp for free, write to the business number once a day</b><p>Any word will do. For 24 hours after that, WhatsApp lets the system answer you for free. Waiting reminders come as soon as you write.</p>{mine && <div><a className="btn" href={`https://wa.me/${mine}?text=${encodeURIComponent('Good morning')}`} target="_blank" rel="noopener">Write to {wa.shown}</a></div>}</div>}
    {d.set.on && d.trouble && (wa || d.mail) && <div className="note red row"><span style={{ flex: 1 }}>{d.trouble}</span>{d.wording === 'rejected' && <Do act={async () => set(await post('owner-alerts/wording'))}>Ask Meta again</Do>}</div>}
    {wa?.test && d.set.on && ['new', 'pending'].includes(d.wording) && <p className="note blue">Meta checks the wording once before the first reminder. It often takes minutes and can take up to 24 hours. Then the reminders begin by themselves.</p>}
    <h3>Who gets them</h3>
    {f.people.map((p, i) => { const n = cleanPhone(p.phone, cc); return <div className="row" key={i}><div style={{ width: 170 }}><Text v={p.name} set={(name) => person(i, { name })} aria-label={`Name ${i + 1}`} placeholder="Name" maxLength={60} /></div><div style={{ width: 210 }}><Text v={p.phone} set={(phone) => person(i, { phone })} aria-label={`WhatsApp number ${i + 1}`} placeholder="WhatsApp number" inputMode="tel" maxLength={40} /></div><div style={{ width: 230 }}><Text v={p.email} set={(email) => person(i, { email })} aria-label={`Email ${i + 1}`} placeholder="Email" inputMode="email" maxLength={120} /></div>
      {n ? <span className="muted small">Goes to +{n}{wa && !wa.test && (d.open[n] ? `. Open until ${niceTime(d.open[n]).split(', ')[1]}` : '. Waiting for them to write')}</span> : p.phone && <span className="bad small">Not a full number</span>}
      {d.set.on && !dirty && (wa || d.mail) && d.set.people[i] && <Do className="btn sm" done="Test sent" act={async () => set(await post('owner-alerts/test', { i, to: d.set.people[i].phone || d.set.people[i].email }))}>Send a test</Do>}
      <button type="button" className="x" aria-label={`Remove person ${i + 1}`} onClick={() => up({ people: f.people.filter((_, k) => k !== i) })}>×</button></div>; })}
    <div><button type="button" className="btn" disabled={f.people.length >= 10} onClick={() => up({ people: [...f.people, { name: '', phone: '', email: '' }] })}>+ Add another person</button></div>
    <p className="muted small">Check each number and email twice. The email is used when WhatsApp has no free way open. The messages have customer names and amounts in them.</p>
    <h3>What they get</h3>
    {GROUPS.map(([k, label, hint]) => <div className="row" key={k}><div style={{ flex: '1 1 260px' }}><b>{label}</b><br /><span className="muted small">{hint}</span></div><Seg<How> label={label} v={f.how[k]} set={(v) => up({ how: { ...f.how, [k]: v } })} opts={[['now', 'Straight away'], ['list', 'Only in the list'], ['off', 'Off']]} /></div>)}
    <h3>When</h3>
    <div className="row"><span>List of everything waiting, at</span>{f.times.map((t, i) => <span key={i} className="nowrap"><input className="in" style={{ width: 'auto' }} type="time" required aria-label={`Time of the list ${i + 1}`} value={t} onChange={(e) => up({ times: f.times.map((x, k) => (k === i ? e.target.value : x)) })} /><button type="button" className="x" aria-label={`Remove time ${i + 1}`} onClick={() => up({ times: f.times.filter((_, k) => k !== i) })}>×</button></span>)}{f.times.length < 4 && <button type="button" className="btn sm" onClick={() => up({ times: [...f.times, '14:00'] })}>+ Add a time</button>}</div>
    <div className="row"><Check on={!!f.day} set={(v) => up({ day: v ? '19:00' : '' })}>The day's work: bills, money received, orders and deliveries</Check>{f.day && <input className="in" style={{ width: 'auto' }} type="time" required aria-label="Time of the day's work" value={f.day} onChange={(e) => up({ day: e.target.value })} />}</div>
    <div className="row"><span>"Straight away" only between</span><input className="in" style={{ width: 'auto' }} type="time" required aria-label="From" value={f.from} onChange={(e) => up({ from: e.target.value })} /><span>and</span><input className="in" style={{ width: 'auto' }} type="time" required aria-label="Until" value={f.to} onChange={(e) => up({ to: e.target.value })} /></div>
    <p className="muted small">Sri Lanka time. A reminder comes straight away once, then stays in the daily list until the work is done. Several at the same moment come as one message. When there is nothing to say, nothing is sent.</p>
    {wa && !wa.test && <p className="muted small">Meta gives 1,000 free answers a month. Used this month: {d.free.used}. The system stops at {d.free.of} and uses email after that.</p>}
    <div className="row end">{d.set.on && <Do className="btn danger" ask="Turn off the reminders to the owners?" done="Reminders to the owners are off" act={() => save(false)}>Turn off</Do>}<Do className="btn main-btn" done="Reminders saved" act={() => save(true)}>{d.set.on ? 'Save' : 'Save and turn on'}</Do></div></section>
    <section className="panel stack"><h2>What the list says now</h2><div className="note" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{d.preview}</div>{d.set.on && (wa || d.mail) && d.waiting > 0 && <div><Do ask={`Send this list now to ${d.set.people.map((p) => p.name).join(', ')}?`} done="List sent" act={async () => set(await post('owner-alerts/list'))}>Send this list now</Do></div>}</section>
    {d.sends.length > 0 && <section className="panel flush"><h2>What was sent</h2><div className="scroll"><table className="table cards"><thead><tr><th>When</th><th>To</th><th>Message</th><th>State</th></tr></thead><tbody>{d.sends.map((x) => { const [t, c] = STATE[x.status] ?? [x.status, '']; return <tr key={x.id}><td className="nowrap">{niceTime(x.created)}</td><td>{x.name}{x.via && <div className="muted small">{x.via === 'email' ? 'Email' : 'WhatsApp'}</div>}</td><td style={{ overflowWrap: 'anywhere' }}><details><summary>{KIND[x.kind]}{x.kind === 'one' && `: ${x.text.split('\n')[0].replace(/^Business reminder: /, '')}`}</summary><div className="small" style={{ whiteSpace: 'pre-wrap' }}>{x.text}</div></details></td><td><Badge c={c}>{t}</Badge>{x.error && <div className="small muted">{x.error}</div>}</td></tr>; })}</tbody></table></div></section>}</>;
}
