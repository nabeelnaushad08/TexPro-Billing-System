import { useEffect, useMemo, useRef, useState } from 'react';
import type { Paper } from '../shared/types';
import { type Doc, paperWidth, print, toHtml, toPdf } from './print';
import { useStore } from './store';
import { Do, save } from './ui';

const PAPERS: [Paper, string][] = [['A4', 'A4 page'], ['A5', 'A5 page'], ['80', '80 mm thermal roll'], ['58', '58 mm thermal roll']];
/** The paper last used on this device for this kind of document, so a shop counter and an office can differ. */
export function usePaper(kind: 'bill' | 'sheet'): [Paper, (p: Paper) => void] {
  const { boot } = useStore(), key = 'paper-' + kind;
  const read = () => (localStorage.getItem(key) as Paper) || (kind === 'bill' ? boot.prefs.billPaper : 'A4');
  const [p, set] = useState<Paper>(read);
  useEffect(() => { const f = () => set(read()); window.addEventListener('paper', f); return () => window.removeEventListener('paper', f); }, []);
  return [p, (v) => { localStorage.setItem(key, v); window.dispatchEvent(new Event('paper')); }];
}

export function whatsappNumber(raw: string, country: string): string {
  const d = raw.split(/[,/]/)[0].replace(/[^\d+]/g, '');
  return d.startsWith('+') ? d.slice(1) : d.startsWith('00') ? d.slice(2) : d.startsWith('0') ? country + d.slice(1) : d;
}

export function Share({ doc, kind, phone, email, message }: { doc: () => Doc; kind: 'bill' | 'sheet'; phone?: string; email?: string; message: string }) {
  const { boot, toast } = useStore(), [paper, setPaper] = usePaper(kind);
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
    <select className="in" style={{ width: 'auto' }} aria-label="Paper" value={paper} onChange={(e) => setPaper(e.target.value as Paper)}>{PAPERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
    <Do className="btn main-btn" act={() => print(doc(), paper)}>Print</Do>
    <Do act={async () => { const f = await pdf(); save(f, f.name); }}>Save PDF</Do>
    <Do act={() => send(`https://wa.me/${whatsappNumber(phone ?? '', boot.prefs.countryCode)}?text=${encodeURIComponent(message)}`)}>WhatsApp</Do>
    <Do act={() => send(`mailto:${encodeURIComponent(email ?? '')}?subject=${encodeURIComponent(doc().file)}&body=${encodeURIComponent(message)}`)}>Email</Do>
  </div>;
}

/** Shows exactly what will be printed. */
export function Preview({ doc, kind }: { doc: Doc; kind: 'bill' | 'sheet' }) {
  const ref = useRef<HTMLIFrameElement>(null), [h, setH] = useState(400), [paper] = usePaper(kind);
  const html = useMemo(() => toHtml(doc, paper), [doc, paper]);
  return <div className="preview"><iframe ref={ref} title="Preview" srcDoc={html} style={{ width: `${paperWidth(paper)}mm`, height: h }} onLoad={() => setH(Math.max(200, (ref.current?.contentDocument?.documentElement.scrollHeight ?? 400) + 4))} /></div>;
}
