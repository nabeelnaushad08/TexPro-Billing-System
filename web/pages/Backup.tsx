import { useEffect, useState } from 'react';
import { niceDate } from '../../shared/calc';
import { post, put } from '../api';
import { Loading, nav, useLoad, useRoute } from '../store';
import { Badge, Do, F, Text } from '../ui';

interface Copy { id: string; started_at: string; status: 'running' | 'ok' | 'partial' | 'failed'; made_by: string; rows: number; size: number; file: boolean; error: string; drive: { email: string; ok: boolean; link?: string; error?: string }[] }
const STATE: Record<Copy['status'], [string, string]> = { running: ['Being made', 'blue'], ok: ['Good', 'green'], partial: ['Not in Google Drive', 'amber'], failed: ['Failed', 'red'] };
const when = (at: string) => { const d = new Date(Date.parse(at) + 5.5 * 36e5).toISOString(); return `${niceDate(d.slice(0, 10))}, ${d.slice(11, 16)}`; };
const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);

export function BackupPanel() {
  const l = useLoad<{ list: Copy[]; drives: { id: string; email: string }[] }>('backups'), { q } = useRoute(), said = q.get('drive');
  const busy = l.data?.list.some((x) => x.status === 'running');
  useEffect(() => { if (!busy) return; const t = setInterval(l.reload, 3000); return () => clearInterval(t); }, [busy, l.reload]);
  return <><section className="panel stack"><h2>Backup</h2>
    <p>The whole system is copied by itself every Sunday at 2 in the morning. Nobody has to do anything. The last 8 copies are kept here, apart from the live system, and a year of copies in each connected Google Drive. If a backup fails, you get a reminder.</p>
    {said && <p className="note" role="status">{said} <button className="btn small" onClick={() => nav('/settings?tab=data', true)}>OK</button></p>}
    <div><Do className="btn main-btn" disabled={busy} act={async () => { await post('backups'); await l.reload(); }}>{busy ? 'Making a backup' : 'Back up now'}</Do></div>
    <Loading of={l}>{() => !l.data!.list.length ? <p className="muted">No backup has been made yet.</p> : <div className="scroll"><table className="table"><thead><tr><th>Made</th><th>By</th><th>State</th><th>Size</th><th>Google Drive</th><th /></tr></thead>
      <tbody>{l.data!.list.map((b) => <tr key={b.id}><td className="nowrap">{when(b.started_at)}</td><td>{b.made_by}</td><td><Badge c={STATE[b.status][1]}>{STATE[b.status][0]}</Badge>{b.error && <div className="small muted">{b.error}</div>}</td><td className="nowrap">{b.size ? size(b.size) : ''}</td>
        <td>{b.drive.map((d) => <div key={d.email} className="small">{d.ok && d.link ? <a href={d.link} target="_blank" rel="noreferrer">{d.email}</a> : `${d.email}: ${d.error}`}</div>)}</td>
        <td>{b.file && <a className="btn" href={`/api/backups/${b.id}/file`} download>Download</a>}</td></tr>)}</tbody></table></div>}</Loading>
    <p className="muted small">A backup holds private business details, so keep downloaded copies somewhere safe. Passwords are never in it.</p>
  </section>{l.data && <DrivePanel drives={l.data.drives} reload={l.reload} />}</>;
}

function DrivePanel({ drives, reload }: { drives: { id: string; email: string }[]; reload: () => void }) {
  const l = useLoad<{ ready: boolean; client: string; redirect: string }>('drive'), [f, set] = useState({ client: '', secret: '' }), [edit, setEdit] = useState(false);
  return <section className="panel stack"><h2>Google Drive</h2><Loading of={l}>{() => <>
    {drives.length ? <>{drives.map((d) => <div className="row" key={d.id}><span className="strong">{d.email}</span><Badge c="green">Connected</Badge><Do ask={`Stop sending backups to ${d.email}? Copies already there stay.`} done="Disconnected" act={async () => { await post(`drive/${d.id}/remove`); reload(); }}>Disconnect</Do></div>)}</>
      : <p>{l.data!.ready ? 'No Google account is connected yet.' : 'Connect Google Drive once, and every backup is also saved there. This system can only see the backup files it makes itself, nothing else in the Drive.'}</p>}
    {l.data!.ready && <div className="row"><Do className={drives.length ? 'btn' : 'btn main-btn'} act={async () => { location.href = (await post('drive/connect')).url; }}>{drives.length ? 'Connect another Google account' : 'Connect Google Drive'}</Do><button className="btn" onClick={() => setEdit(!edit)}>Change the Google keys</button></div>}
    {(!l.data!.ready || edit) && <form className="stack" onSubmit={(e) => e.preventDefault()}>
      <p className="muted">Google needs two keys first. They come from console.cloud.google.com, for a "Web application" with this redirect address:</p>
      <input className="in" readOnly value={l.data!.redirect} onFocus={(e) => e.target.select()} aria-label="Redirect address" />
      <div className="cols"><F label="Client ID"><Text v={f.client} set={(client) => set({ ...f, client: client.trim() })} autoComplete="off" /></F><F label="Client secret"><Text v={f.secret} set={(secret) => set({ ...f, secret: secret.trim() })} type="password" autoComplete="off" /></F></div>
      <div><Do className="btn main-btn" done="Google keys saved. Now press Connect Google Drive." act={async () => { await put('drive', f); set({ client: '', secret: '' }); setEdit(false); await l.reload(); reload(); }}>Save the keys</Do></div></form>}
  </>}</Loading></section>;
}
