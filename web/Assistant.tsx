import { useCallback, useEffect, useRef, useState } from 'react';
import { afterWake, match, quickParse } from '../shared/assistant';
import { post } from './api';
import { type Reply, HELP, carryOut } from './commands';
import { A, useStore } from './store';
import { Check, Icon } from './ui';
import { type Ear, canHear, canStayOn, hush, listen, speak } from './voice';

const NTH: [RegExp, number][] = [[/^(the )?(first|number one|one|1)( one)?$/, 0], [/^(the )?(second|number two|two|2)( one)?$/, 1], [/^(the )?(third|number three|three|3)( one)?$/, 2], [/^(the )?(fourth|number four|four|4)( one)?$/, 3]];

/** The panel of the voice assistant. It stays open while pages change underneath. */
export default function Assistant({ close, refresh }: { close: () => void; refresh: () => void }) {
  const { boot, can } = useStore(), [mode, setMode] = useState<'off' | 'once' | 'stay'>('off'), [part, setPart] = useState(''), [said, setSaid] = useState(''), [r, setR] = useState<Reply>({ say: '' }), [busy, setBusy] = useState(false), [t, setT] = useState(''), [quiet, setQuiet] = useState(false);
  const ear = useRef<Ear | null>(null), now = useRef({ r, quiet, busy, until: 0, asked: 0, turn: 0, how: '' as '' | 'once' | 'stay' }); Object.assign(now.current, { r, quiet }); // how: the last thing was typed, or spoken, or spoken hands-free
  const end = useCallback(() => { ear.current?.stop(); ear.current = null; setPart(''); }, []);

  const run = useRef<(text: string) => void>(() => {}), hear = useRef<(m: 'once' | 'stay') => void>(() => {});
  hear.current = (m) => {
    end(); setMode(m); now.current.turn++;
    ear.current = listen({
      stay: m === 'stay', part: setPart,
      heard: (text) => {
        now.current.how = m;
        if (m === 'once') return run.current(text);
        // Hands-free: only sentences that begin with "TexPro" count, or an answer within a few seconds of my last words.
        const mine = afterWake(text), open = Date.now() < now.current.until;
        if (mine === null && !open) return;
        if (mine === '') { now.current.until = Date.now() + 8000; setSaid('TexPro'); return setR({ say: 'Yes?' }); }
        run.current(mine ?? text);
      },
      end: (problem) => { ear.current = null; setPart(''); if (problem) setR({ say: problem }); setMode('off'); },
    });
  };
  const answer = (x: Reply) => {
    setR(x); now.current.r = x; now.current.asked = Date.now();
    const { how } = now.current, turn = ++now.current.turn, next = () => {
      if (turn !== now.current.turn) return; // something newer happened while speaking
      now.current.until = Date.now() + (x.ask || x.pick ? 20_000 : 8000);
      // After a question it listens for the answer. Hands-free listening goes on.
      if (how === 'stay') hear.current('stay'); else if (how === 'once' && (x.ask || x.pick)) hear.current('once'); else if (!ear.current) setMode('off');
    };
    if (now.current.quiet || !how) return next();
    end(); speak(x.say, next); // it must not hear itself
  };
  const work = async (f: () => Promise<Reply>) => {
    if (now.current.busy) return;
    now.current.busy = true; setBusy(true);
    let x: Reply; try { x = await f(); } catch (e) { x = { say: (e as Error).message }; }
    now.current.busy = false; setBusy(false); answer(x);
  };
  run.current = (text) => {
    setSaid(text); const w = now.current.r, quick = quickParse(text), fresh = Date.now() - now.current.asked < 60_000;
    if (w.ask && quick?.action === 'yes') return void (fresh ? work(w.ask.run) : answer({ say: 'That was a while ago. Please ask me again.' }));
    if (w.ask && quick?.action === 'no') return answer({ say: 'All right, nothing was changed.' });
    if (w.pick) {
      const low = text.toLowerCase().replace(/[.!?]/g, '').trim(), n = NTH.find(([x]) => x.test(low))?.[1], one = n !== undefined ? w.pick[n] : match(text, w.pick.map((p) => ({ ...p, name: p.label.split(', ').at(-1)! }))).one;
      if (one) return void work(one.run);
    }
    void work(async () => carryOut(quick ?? (await post('assistant', { text })), { boot, can, refresh }));
  };
  useEffect(() => { if (canHear) hear.current('once'); return () => { now.current.turn++; end(); hush(); }; }, []);
  /** Stops listening and speaking, whatever was going on. */
  const rest = () => { now.current.turn++; now.current.how = ''; hush(); end(); setMode('off'); };
  const mic = () => { if (mode === 'off') { hush(); return hear.current('once'); } if (!canStayOn) return ear.current?.stop(); rest(); };

  return <section className="assistant" role="dialog" aria-label="Assistant">
    <div className="ah"><b className="grow">Assistant</b><button className="x" onClick={close} aria-label="Close">×</button></div>
    <div className="ab" aria-live="polite">
      {(part || said) && <p className="muted">{part || said}</p>}
      <p className="say">{busy ? 'One moment' : r.say || (mode === 'off' ? 'Press the microphone and speak, or type below.' : 'Listening. Say "check order 12", or "help".')}</p>
      {r.ask && !busy && <div className="row"><button className="btn main-btn" onClick={() => { setSaid('Yes'); void work(r.ask!.run); }}>{r.ask.yes}</button><button className="btn" onClick={() => answer({ say: 'All right, nothing was changed.' })}>No</button></div>}
      {r.pick && !busy && <div className="list">{r.pick.map((p, i) => <button key={i} className="btn" onClick={() => void work(p.run)}>{p.label}</button>)}</div>}
      {r.links && !busy && <div className="list">{r.links.map((l, i) => <A key={i} to={l.to}>{l.label}</A>)}</div>}
    </div>
    <form className="af" onSubmit={(e) => { e.preventDefault(); if (t.trim()) { if (mode !== 'stay') now.current.how = ''; run.current(t.trim()); setT(''); } }}>
      {canHear && <button type="button" className={'btn mic' + (mode !== 'off' ? ' on' : '')} onClick={mic} aria-pressed={mode !== 'off'} aria-label={mode === 'off' ? 'Speak' : 'Stop listening'}><Icon n="mic" /></button>}
      <input className="in" value={t} onChange={(e) => setT(e.target.value)} placeholder="Or type here" aria-label="Type to the assistant" maxLength={300} /><button className="btn" disabled={busy}>Go</button>
    </form>
    <div className="row small ao">{canStayOn && <Check on={mode === 'stay'} set={(v) => { if (!v) return rest(); hush(); now.current.how = 'stay'; hear.current('stay'); }}>Keep listening for "TexPro"</Check>}<Check on={quiet} set={(v) => { setQuiet(v); if (v) hush(); }}>Do not speak</Check><button type="button" className="link" onClick={() => setR({ say: HELP })}>What can I say?</button></div>
  </section>;
}
