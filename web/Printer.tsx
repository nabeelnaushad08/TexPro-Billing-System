import { type ReactNode, useEffect, useState } from 'react';
import { get, newId } from './api';
import { type How, isAndroid, isApple, type Job, print, RAWBT, useDevice } from './device';
import { type Doc, printHtml } from './print';
import { PaperPick, useCopies, usePaper } from './Share';
import { isSize, MORE, shape, type Size, sizeName, usualDots } from './size';
import { useStore } from './store';
import { Check, Do, F, isBad, Modal, Text, WholeIn } from './ui';

/** Sits at the top of the system and appears only when printing needs one more press. */
export function PrintJob() {
  const [job, set] = useState<Job | null>(null);
  useEffect(() => { const f = (e: Event) => set((e as CustomEvent<Job>).detail); window.addEventListener('print-job', f); return () => window.removeEventListener('print-job', f); }, []);
  if (!job) return null;
  const n = job.parts.length, press = async (i: number) => { await job.parts[i](); set(n > 1 && i < n - 1 ? { ...job, sent: i + 1 } : null); };
  return <Modal title="Printing" close={() => set(null)}><div className="stack">
    {job.how === 'share' ? <p>The print is ready. Press the button and choose your printer app.</p>
      : n > 1 ? <p>This print is long, so it goes in {n} parts. {job.sent ? `Part ${job.sent} was sent. When it has come out, send part ${job.sent + 1}.` : 'Send them one after the other.'}</p>
        : <><p>Did it print? If the printing app did not open, press Try again.</p><p className="muted">If you do not have the app yet, get RawBT from the Play Store and choose your printer inside it once.</p></>}
    <div className="row">{<Do className="btn main-btn" act={() => press(Math.min(job.sent, n - 1))}>{job.how === 'share' ? 'Send to the printer app' : n > 1 ? `Send part ${Math.min(job.sent, n - 1) + 1} of ${n}` : 'Try again'}</Do>}
      {job.how === 'app' && !job.sent && <a className="btn" href={RAWBT} target="_blank" rel="noopener">Get RawBT</a>}
      <button type="button" className="btn" onClick={() => set(null)}>{n > 1 ? 'Stop' : 'It printed'}</button></div>
  </div></Modal>;
}

/** Whether this computer is ready to print for others, for Settings to show. */
let link: 'off' | 'joining' | 'ready' | 'elsewhere' = 'off';
const say = (x: typeof link) => { link = x; window.dispatchEvent(new Event('station')); };
function useLink() { const [v, set] = useState(link); useEffect(() => { const f = () => set(link); f(); window.addEventListener('station', f); return () => window.removeEventListener('station', f); }, []); return v; }

/** Keeps the quiet connection open while this computer prints for other devices, and prints what comes in, one after the other. */
export function Station() {
  const { toast } = useStore(), [d] = useDevice(), id = d.station?.id, name = d.station?.name;
  useEffect(() => {
    if (!id || !name) return say('off');
    let ws: WebSocket | null = null, again = 0, tries = 0, over = false, queue: Promise<unknown> = Promise.resolve();
    const join = () => {
      clearTimeout(again); if (over || (ws && ws.readyState < 2)) return;
      say('joining');
      const w = (ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/print/station?id=${id}&name=${encodeURIComponent(name)}`));
      const beat = window.setInterval(() => { if (w.readyState === 1) w.send('ping'); }, 60_000);
      w.onopen = () => { tries = 0; say('ready'); };
      w.onmessage = (e) => {
        if (e.data === 'pong') return;
        const j = JSON.parse(e.data) as { key: string; html: string; size: Size; title: string; from: string };
        if (!isSize(j.size)) return;
        w.send(j.key); toast(`Printing ${j.title} for ${j.from}`);
        queue = queue.then(() => printHtml(j.html, j.size, true)).then(() => new Promise((r) => setTimeout(r, 1500))).catch((x) => toast((x as Error).message, true));
      };
      w.onclose = (e) => {
        clearInterval(beat); if (over) return;
        if (e.code === 4001) { over = true; return say('elsewhere'); }
        // Waits longer each time, up to five minutes, so a computer without internet does not keep asking.
        say('joining'); again = window.setTimeout(join, Math.min(300_000, 3000 * 2 ** tries++));
      };
    };
    const back = () => { if (document.visibilityState === 'visible' && navigator.onLine) join(); };
    join(); window.addEventListener('online', back); document.addEventListener('visibilitychange', back);
    return () => { over = true; clearTimeout(again); ws?.close(1000); window.removeEventListener('online', back); document.removeEventListener('visibilitychange', back); };
  }, [id, name]);
  return null;
}

const WAYS: [How, string, string][] = [
  ['window', 'Normal print window', 'Every printer this device finds by itself: laser, ink or thermal, by Wi-Fi, cable or Bluetooth. This includes AirPrint printers with an iPhone or iPad.'],
  ['app', 'Straight to a thermal printer (Android)', 'For a Wi-Fi, Bluetooth or USB thermal printer that understands ESC/POS, with an Android phone or tablet. Needs the RawBT app.'],
  ['share', 'Send to a printer app', 'For any phone or tablet when the printer works only with its own app, or an iPhone or iPad with a thermal printer that has no AirPrint. You choose the app each time.'],
  ['station', 'Through a computer', 'For any phone or tablet and any printer the computer can print to. TexPro must be open on that computer. This device can be anywhere with internet.'],
];
const Steps = ({ of }: { of: ReactNode[] }) => <ol style={{ margin: 0, paddingLeft: 22 }}>{of.map((x, i) => <li key={i} style={{ marginBottom: 4 }}>{x}</li>)}</ol>;

function PickStation() {
  const [d, up] = useDevice(), [list, set] = useState<{ id: string; name: string }[] | null>(null), look = async () => set(await get('print/stations'));
  useEffect(() => { look().catch(() => set([])); }, []);
  const all = [...(list ?? []), ...(d.to && !list?.some((x) => x.id === d.to!.id) ? [d.to] : [])];
  return <div className="row" style={{ alignItems: 'end' }}><F label="Computer that prints"><select className="in" value={d.to?.id ?? ''} onChange={(e) => up({ to: all.find((x) => x.id === e.target.value) ?? null })}><option value="">{list && !all.length ? 'No computer is ready' : 'Choose'}</option>{all.map((x) => <option key={x.id} value={x.id}>{x.name}{list && !list.some((y) => y.id === x.id) ? ' (not ready now)' : ''}</option>)}</select></F><Do act={look}>Look again</Do>
    {list && !list.length && <p className="note">On the computer, open Settings, Printing, and switch on "This computer prints for other devices".</p>}</div>;
}

function AddSize() {
  const [d, up] = useDevice(), [kind, setKind] = useState(''), [w, setW] = useState<number | null>(null), [h, setH] = useState<number | null>(null), [dots, setDots] = useState<number | null>(null);
  const add = (s: Size) => { shape(s); up({ sizes: [...new Set([...d.sizes, s])] }); setKind(''); setW(null); setH(null); setDots(null); };
  return <div className="stack"><div className="row" style={{ alignItems: 'end' }}><F label="Add another paper size"><select className="in" value={kind} onChange={(e) => (isSize(e.target.value) ? add(e.target.value) : setKind(e.target.value))}><option value="">Choose</option>{MORE.filter(([k]) => !d.sizes.includes(k)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="roll">Another roll width</option><option value="page">Another page size</option></select></F>
    {kind && <><div style={{ width: 120 }}><F label="Width in mm"><WholeIn v={w} set={setW} /></F></div>{kind === 'page' ? <div style={{ width: 120 }}><F label="Height in mm"><WholeIn v={h} set={setH} /></F></div> : <div style={{ width: 150 }}><F label="Dots across"><WholeIn v={dots} set={setDots} placeholder={w && !isBad(w) && w >= 30 ? String(usualDots(w)) : 'Usual'} /></F></div>}
      <Do act={async () => { if (!w || isBad(w, h, dots) || (kind === 'page' && !h)) throw new Error('Type the size in whole mm'); add(kind === 'page' ? `page-${w}x${h!}` : `roll-${w}@${dots ?? usualDots(w)}`); }}>Add size</Do></>}</div>
    {kind === 'roll' && <p className="muted small">The dots are in the printer's booklet, sometimes as "dots per line". Leave it empty if you do not know.</p>}
    {d.sizes.length > 0 && <div className="row">{d.sizes.map((s) => <span key={s} className="badge">{sizeName(s)} <button type="button" className="x" aria-label={`Remove ${sizeName(s)}`} onClick={() => up({ sizes: d.sizes.filter((x) => x !== s) })}>×</button></span>)}</div>}</div>;
}

export function ThisDevice({ test }: { test: () => Doc }) {
  const { toast, can } = useStore(), [d, up] = useDevice(), [bill, setBill] = usePaper('bill'), [sheet, setSheet] = usePaper('sheet'), copies = useCopies(), state = useLink(), [name, setName] = useState(d.station?.name ?? 'Office computer');
  const pick = (how: How) => { up({ how }); if (how === 'app') { const roll = shape(bill).roll ? bill : '80'; setBill(roll); setSheet(roll); } };
  const small = isAndroid() || isApple();
  return <><section className="panel stack"><h2>Printer for this device</h2><p>Each phone, tablet and computer keeps its own choice, so each can have its own printer. Changes are kept straight away.</p>
    <div className="stack" role="radiogroup" aria-label="How this device prints">{WAYS.map(([k, title, about]) => <label key={k} className="check" style={{ alignItems: 'flex-start' }}><input type="radio" name="how" style={{ flex: 'none' }} checked={d.how === k} disabled={k === 'app' && !isAndroid() && d.how !== k} onChange={() => pick(k)} /><span><b>{title}</b><br /><span className="muted small">{about}{k === 'app' && !isAndroid() && ' Open this page on the Android device to choose it.'}</span></span></label>)}</div>
    {d.how === 'station' && <PickStation />}
    <div className="cols"><F label="Paper for bills and receipts here"><PaperPick v={bill} set={setBill} /></F><F label="Paper for order and labeling sheets here"><PaperPick v={sheet} set={setSheet} /></F>
      <F label="Copies here"><select className="in" value={d.copies ?? ''} onChange={(e) => up({ copies: e.target.value ? Number(e.target.value) : null })}><option value="">Same as everyone</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 1 ? '1 copy' : `${n} copies`}</option>)}</select></F></div>
    <AddSize />
    {d.how === 'app' && <Check on={d.cut} set={(cut) => up({ cut })}>Cut the paper after each copy, if the printer has a cutter</Check>}
    {d.how === 'app' && !(shape(bill).roll && shape(sheet).roll) && <p className="note">Pages do not go straight to a thermal printer, so they still open the normal print window. Choose a roll to print them on it.</p>}
    {d.how === 'share' && !shape(bill).roll && <p className="note">Pages go to the app as a PDF with one copy. Choose the number of copies in the app.</p>}
    <div><Do className="btn main-btn" act={async () => { const said = await print(test(), bill, copies); if (said) toast(said); }}>Print a test here</Do></div></section>
    {!small && can('bills.view', 'orders.view') && <section className="panel stack"><h2>Let phones and tablets print here</h2><p>While TexPro is open on this computer, other devices of the company can print on its printer. They choose "Through a computer". Everything they print comes out here, so use it only on a computer you trust.</p>
      <Check on={!!d.station} set={(on) => up({ station: on ? { id: newId(), name: name.trim() || 'Office computer' } : null })}>This computer prints for other devices</Check>
      <div style={{ maxWidth: 320 }}><F label="Name of this computer"><Text v={name} set={setName} maxLength={40} onBlur={() => { if (d.station && name.trim()) up({ station: { ...d.station, name: name.trim() } }); }} /></F></div>
      {d.station && <p role="status">{state === 'ready' ? '✓ Ready. Keep this window open and the computer awake.' : state === 'elsewhere' ? 'TexPro is open in another window on this computer, and that one prints.' : 'Connecting…'}</p>}
      <p className="muted small">To print without anyone pressing a button on this computer, open TexPro with the shortcut described at the bottom of this page.</p></section>}</>;
}

export function PrinterHelp() {
  const [w, set] = useState<'android' | 'apple' | 'pc'>(isAndroid() ? 'android' : isApple() ? 'apple' : 'pc');
  return <section className="panel stack"><h2>Set up a printer</h2><p>First join the printer to the same Wi-Fi as the device, with the printer's own booklet or app. Then follow the steps for the device.</p>
    <div><div className="seg" role="group" aria-label="Kind of device">{([['android', 'Android'], ['apple', 'iPhone or iPad'], ['pc', 'Computer']] as const).map(([k, l]) => <button type="button" key={k} className={k === w ? 'on' : ''} aria-pressed={k === w} onClick={() => set(k)}>{l}</button>)}</div></div>
    {w === 'android' && <><h3>Laser or ink printer</h3><p>Keep "Normal print window" and press Print. If the printer is not in the list, install the print service of its maker (HP, Canon, Epson, Brother) from the Play Store.</p><h3>Thermal printer</h3><Steps of={[
      <>Print the printer's own test slip and note the IP address, such as 192.168.1.50.</>,
      <>Install <a href={RAWBT} target="_blank" rel="noopener">RawBT from the Play Store</a>. You do not have to pay for it, but the free one may add a short line of its own to the print.</>,
      <>In RawBT, add the printer: choose Wi-Fi or network, and type the IP address and port 9100. For Bluetooth, pair the printer in the phone's settings first, then choose it in RawBT.</>,
      <>Open this page in Chrome on that device, choose "Straight to a thermal printer", choose the paper, and press Print a test here.</>]} /></>}
    {w === 'apple' && <><h3>Printer with AirPrint</h3><p>Most Wi-Fi laser and ink printers have it, and some thermal ones. Keep "Normal print window", press Print and choose the printer.</p><h3>Thermal printer without AirPrint</h3><Steps of={[
      <>Install the app of the printer's maker, or another App Store app that takes pictures from Share and prints ESC/POS, and connect the printer in it.</>,
      <>Choose "Send to a printer app" and the paper. Press Print, then choose the app.</>,
      <>If no app suits your printer, choose "Through a computer".</>]} /></>}
    {w === 'pc' && <Steps of={[
      <>Add the printer in the computer's own settings. For a Wi-Fi thermal printer, install the maker's driver and use the printer's IP address.</>,
      <>Keep "Normal print window", choose the paper, press Print and choose the printer.</>]} />}
    <h3>Away from the office</h3><p>There are two ways when there is no Wi-Fi:</p>
    <Steps of={[<>Bluetooth, if the printer has it. It is the simplest.</>, <>Turn on the phone's own hotspot and join the printer to it. The phone keeps its mobile internet, which TexPro needs. The printer may get a different IP address than at the office.</>]} />
    <h3>What cannot work</h3><ul style={{ margin: 0, paddingLeft: 22 }}><li>A printer with only a USB cable cannot take Wi-Fi prints by itself. Connect it to a computer and use "Through a computer".</li><li>A printer that understands only its maker's own language does not print through RawBT. Use the maker's app with "Send to a printer app", or a computer with its driver.</li></ul>
    <h3>Before you buy a printer</h3><p>For bills, look for: ESC/POS, 80 mm, Wi-Fi and Bluetooth, and a battery if you carry it. If you print from an iPhone or iPad, AirPrint makes it simplest.</p></section>;
}
