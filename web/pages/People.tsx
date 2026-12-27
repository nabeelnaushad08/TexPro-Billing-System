import { useState } from 'react';
import { ALL, changesFrom, type Job, JOBS, type Perm, PERMS, permsFor, type Role, roleTitle, toggle, WORKS_FOR, type WorksFor } from '../../shared/access';
import type { User } from '../../shared/types';
import { newId, passwordKey, put } from '../api';
import { Loading, useLoad, useStore } from '../store';
import { Badge, Check, Do, F, Icon, Modal, Text } from '../ui';

type Row = User & { last: string | null };
type Edit = User & { password: string; isNew?: boolean };
const groups = [...new Set(ALL.map((p) => PERMS[p][0]))];
const JOB_LIST = Object.keys(JOBS) as Job[];
const blank = (): Edit => ({ id: newId(), username: '', name: '', role: 'orders', perms: permsFor('orders'), phone: '', works_for: 'company', active: 1, password: '', isNew: true });

/** The owner's page for making logins and choosing what each person may do. */
export function People() {
  const l = useLoad<Row[]>('users'), [e, set] = useState<Edit | null>(null);
  return <section className="panel stack">
    <div className="row"><p className="muted" style={{ flex: 1, minWidth: 220 }}>Give each person their own login. Choose their work and the usual permissions are set for you. You can then allow or stop anything.</p><button className="btn main-btn" onClick={() => set(blank())}><Icon n="plus" />Add a person</button></div>
    <Loading of={l}>{() => <div className="people">{l.data!.map((u) => {
      const n = u.role === 'owner' ? 0 : Object.keys(changesFrom(u.role, u.perms)).length;
      return <button key={u.id} className={'person' + (u.active ? '' : ' off')} onClick={() => set({ ...u, password: '' })}>
        <span className={'face ' + u.role} aria-hidden="true">{u.name.slice(0, 1).toUpperCase()}</span>
        <span><b>{u.name}</b><br /><span className="muted small">{roleTitle(u.role)}{u.role === 'delivery' && `, ${WORKS_FOR[u.works_for].toLowerCase()}`}</span><br /><span className="muted small">{u.username}{u.phone && `, ${u.phone}`}</span></span>
        <span>{!u.active ? <Badge c="red">Cannot sign in</Badge> : n > 0 && <Badge c="blue">{n} changed</Badge>}</span>
      </button>;
    })}</div>}</Loading>
    {e && <PersonForm start={e} close={() => set(null)} done={() => { set(null); l.reload(); }} />}
  </section>;
}

function PersonForm({ start, close, done }: { start: Edit; close: () => void; done: () => void }) {
  const { boot } = useStore(), [e, set] = useState(start), me = e.id === boot.user.id, up = (c: Partial<Edit>) => set({ ...e, ...c });
  const job = (role: Role) => up({ role, perms: permsFor(role) }), std = e.role === 'owner' ? [] : JOBS[e.role].perms, changed = e.role === 'owner' ? 0 : Object.keys(changesFrom(e.role, e.perms)).length;
  const save = async () => {
    if (!e.name.trim()) throw new Error('Type the name of the person');
    if ((e.isNew || e.password) && e.password.length < 10) throw new Error('Use at least 10 characters for the password');
    await put('users/' + e.id, { name: e.name, username: e.username, phone: e.phone, role: e.role, works_for: e.works_for, changes: e.role === 'owner' ? {} : changesFrom(e.role, e.perms), active: e.active, key: e.password ? await passwordKey(e.username, e.password) : undefined });
    done();
  };
  return <Modal title={e.isNew ? 'Add a person' : e.name} close={close} wide><form className="stack" onSubmit={(x) => x.preventDefault()}>
    <div className="cols"><F label="Name"><Text v={e.name} set={(name) => up({ name })} /></F><F label="Phone"><Text v={e.phone} set={(phone) => up({ phone })} inputMode="tel" /></F></div>
    <div className="cols"><F label="Username" hint="They type this to sign in. It cannot be changed later."><Text v={e.username} set={(username) => up({ username })} disabled={!e.isNew} autoComplete="off" autoCapitalize="none" /></F>
      <F label={e.isNew ? 'Password' : 'New password'} hint={e.isNew ? 'At least 10 characters. Tell it to them yourself.' : 'Leave empty to keep the current one'}><Text v={e.password} set={(password) => up({ password })} type="password" autoComplete="new-password" /></F></div>
    <div><h3 style={{ marginBottom: 8 }}>Their work</h3><div className="jobs" role="radiogroup" aria-label="Their work">
      {[...JOB_LIST, 'owner' as const].map((k) => <button type="button" role="radio" aria-checked={e.role === k} key={k} className={'job' + (e.role === k ? ' on' : '')} disabled={me} onClick={() => job(k)}><b>{roleTitle(k)}</b><span>{k === 'owner' ? 'Can do everything, including making logins.' : JOBS[k].about}</span></button>)}
    </div></div>
    {e.role === 'delivery' && <F label="Who do they work for?"><select className="in" value={e.works_for} onChange={(x) => up({ works_for: x.target.value as WorksFor })}>{Object.entries(WORKS_FOR).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></F>}
    {e.role !== 'owner' && <div><div className="row" style={{ marginBottom: 8 }}><h3 style={{ flex: 1 }}>What they may do</h3>{changed > 0 && <button type="button" className="link" onClick={() => up({ perms: permsFor(e.role) })}>Back to the standard</button>}</div>
      <div className="perms">{groups.map((g) => <fieldset key={g}><legend>{g}</legend>{ALL.filter((p) => PERMS[p][0] === g).map((p: Perm) => {
        const on = e.perms.includes(p), diff = on !== std.includes(p);
        return <Check key={p} on={on} set={(v) => up({ perms: toggle(e.perms, p, v) })}><span>{PERMS[p][1]}{diff && <span className={'small strong ' + (on ? 'good' : 'bad')}> {on ? 'allowed by you' : 'stopped by you'}</span>}</span></Check>;
      })}</fieldset>)}</div></div>}
    {!e.isNew && !me && <Check on={!!e.active} set={(v) => up({ active: v ? 1 : 0 })}>Can sign in</Check>}
    <div className="row end"><button type="button" className="btn" onClick={close}>Close</button><Do className="btn main-btn" done="Login saved" act={save}>{e.isNew ? 'Create login' : 'Save'}</Do></div>
  </form></Modal>;
}
