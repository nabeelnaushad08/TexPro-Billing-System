import { useEffect, useMemo, useRef, useState } from 'react';
import { print, useDevice } from './device';
import { type Doc, paperWidth, toHtml, toPdf } from './print';
import { isSize, PAPERS, type Size, sizeName } from './size';
import { useStore } from './store';
import { Do, save } from './ui';

/** The paper last used on this device for this kind of document, so a shop counter and an office can differ. */
export function usePaper(kind: 'bill' | 'sheet'): [Size, (p: Size) => void] {
  const { boot } = useStore(), key = 'paper-' + kind;
  const read = (): Size => { const k = localStorage.getItem(key); return isSize(k) ? k : kind === 'bill' ? boot.prefs.billPaper : 'A4'; };
  const [p, set] = useState<Size>(read);
  useEffect(() => { const f = () => set(read()); window.addEventListener('paper', f); return () => window.removeEventListener('paper', f); }, []);
  return [p, (v) => { localStorage.setItem(key, v); window.dispatchEvent(new Event('paper')); }];
}

/** The usual papers and the ones added on this device. */
export function PaperPick({ v, set, label }: { v: Size; set: (p: Size) => void; label?: string }) {
  const [d] = useDevice(), all = [...new Set([...PAPERS.map(([k]) => k), ...d.sizes, v])];
  return <select className="in" style={label ? { width: 'auto' } : undefined} aria-label={label} value={v} onChange={(e) => set(e.target.value as Size)}>{all.map((k) => <option key={k} value={k}>{sizeName(k)}</option>)}</select>;
}

export function whatsappNumber(raw: string, country: string): string {
  const d = raw.split(/[,/]/)[0].replace(/[^\d+]/g, '');
  return d.startsWith('+') ? d.slice(1) : d.startsWith('00') ? d.slice(2) : d.startsWith('0') ? country + d.slice(1) : d;
}

/** How many of the same bill come out when Print is pressed: this device's own number, or the one set for everyone. */
export const useCopies = () => { const { prefs } = useStore().boot, [d] = useDevice(); return d.copies ?? (prefs.copiesOn ? prefs.copies ?? 2 : 1); };

export function Share({ doc, kind, copies: usual = 1, phone, email, message }: { doc: () => Doc; kind: 'bill' | 'sheet'; copies?: number; phone?: string; email?: string; message: string }) {
  const { boot, toast } = useStore(), [paper, setPaper] = usePaper(kind), [copies, setCopies] = useState(usual);
  useEffect(() => setCopies(usual), [usual]);
  const pdf = () => toPdf(doc(), paper);
  /** Phones hand the PDF straight to the app. Computers save it and open the chat, because a website may not attach files there. */
  const send = async (open: string) => {
    const file = await pdf();
    if (/Android|iPhone|iPad/i.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], text: message }); } catch (e) { if ((e as Error).name !== 'AbortError') throw e; }
      return;
    }
    save(file, file.name);
    window.open(open, '_blank', 'noopener');
    toast('The PDF is in your Downloads. Attach it to the message that just opened.');
  };
  return <div className="row">
    <PaperPick label="Paper" v={paper} set={setPaper} />
    <select className="in" style={{ width: 'auto' }} aria-label="Copies" value={copies} onChange={(e) => setCopies(Number(e.target.value))}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 1 ? '1 copy' : `${n} copies`}</option>)}</select>
    <Do className="btn main-btn" act={async () => { const said = await print(doc(), paper, copies); if (said) toast(said); }}>Print</Do>
    <Do act={async () => { const f = await pdf(); save(f, f.name); }}>Save PDF</Do>
    <Do act={() => send(`https://wa.me/${whatsappNumber(phone ?? '', boot.prefs.countryCode)}?text=${encodeURIComponent(message)}`)}>WhatsApp</Do>
    <Do act={() => send(`mailto:${encodeURIComponent(email ?? '')}?subject=${encodeURIComponent(doc().file)}&body=${encodeURIComponent(message)}`)}>Email</Do>
  </div>;
}

/** Shows exactly what will be printed. */
export function Preview({ doc, kind }: { doc: Doc; kind: 'bill' | 'sheet' }) {
  const ref = useRef<HTMLIFrameElement>(null), outer = useRef<HTMLDivElement>(null), [h, setH] = useState(400), [room, setRoom] = useState(800), [paper] = usePaper(kind);
  const html = useMemo(() => toHtml(doc, paper), [doc, paper]), w = (paperWidth(paper) * 96) / 25.4, k = Math.min(1, room / w);
  useEffect(() => { const o = new ResizeObserver(([e]) => setRoom(e.contentRect.width)); o.observe(outer.current!); return () => o.disconnect(); }, []);
  return <div className="preview"><div ref={outer} style={{ height: h * k, overflow: 'hidden' }}><iframe ref={ref} title="Preview" srcDoc={html} scrolling="no" style={{ width: w, height: h, transform: `scale(${k})`, transformOrigin: '0 0', marginLeft: Math.max(0, (room - w * k) / 2) }} onLoad={() => setH(Math.ceil(ref.current?.contentDocument?.body.getBoundingClientRect().height ?? 400) + 2)} /></div></div>;
}
