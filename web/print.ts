// One description of a document, drawn two ways: as a page for any printer, and as a PDF file.
import { companyLines } from '../shared/calc';
import type { Company, Layout } from '../shared/types';
import { shape, type Size } from './size';

export type Block =
  | { t: 'table'; cols: { label: string; right?: boolean; w: number }[]; rows: string[][]; foot?: string[]; slim: { main: string; sub?: string; right: string }[] }
  | { t: 'totals'; rows: { label: string; value: string; strong?: boolean }[] }
  | { t: 'grid'; title: string; layout: Layout; value: (r: string, c: string) => string; sum?: (rg: string, cg: string) => string; total: string; unitLabel: string }
  | { t: 'text'; text: string };
export interface Doc { file: string; heading: string; company: Company | null; meta: [string, string][]; to: { label: string; lines: string[] } | null; blocks: Block[]; signs?: string[]; /** A signature drawn on the screen, shown over the last line. */ signed?: string | null; footer?: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const colGap = (l: Layout, i: number) => i > 0 && l.cols[i].group !== l.cols[i - 1].group;
const hasSum = (l: Layout) => l.rowGroups.length < l.rows.length || l.colGroups.length < l.cols.length;
export const slimRows = (b: Extract<Block, { t: 'grid' }>) => b.layout.rows.map((r) => ({ label: r.label || 'Other', items: b.layout.cols.map((c) => [c.label, b.value(r.id, c.id)]).filter((x) => x[1]) })).filter((r) => r.items.length);

/* ---------- printing ---------- */
const CSS = `*{box-sizing:border-box}body{margin:0;color:#000;font-family:'Libre Franklin Variable','Segoe UI',Arial,sans-serif;line-height:1.35;font-variant-numeric:tabular-nums;-webkit-print-color-adjust:exact;print-color-adjust:exact}
p,h1,h2{margin:0}.top{display:flex;justify-content:space-between;gap:8mm;align-items:flex-start}.logo{height:15mm;display:block;margin-bottom:2mm}h1{font-size:1.75em;letter-spacing:.03em;text-align:right}.meta{margin-left:auto;border-collapse:collapse}.meta td{padding:.4mm 0 .4mm 5mm;text-align:right}.meta td:last-child{font-weight:700}
.to{margin:6mm 0 5mm}.to b{font-size:1.15em}.g{color:#444}table.t{width:100%;border-collapse:collapse}.t th{background:#061e45;color:#fff;text-align:left;padding:1.8mm 2mm;font-size:.92em}.t td{padding:1.7mm 2mm;border-bottom:.2mm solid #bbb;vertical-align:top}.t .r{text-align:right;white-space:nowrap}.t tfoot td{font-weight:700;border-bottom:0;border-top:.4mm solid #000}tr{break-inside:avoid}
.tot{margin:3mm 0 0 auto;width:46%;border-collapse:collapse}.tot td{padding:1.2mm 2mm;text-align:right}.tot td:first-child{text-align:left}.tot .s td{font-weight:700;font-size:1.25em;border-top:.5mm solid #000}.x{margin-top:4mm;white-space:pre-line}
.signs{display:flex;gap:16mm;margin-top:18mm;break-inside:avoid}.signs div{flex:1;border-top:.3mm solid #000;padding-top:1.5mm;text-align:center;position:relative}.signs img{position:absolute;bottom:100%;left:50%;transform:translateX(-50%);height:16mm;max-width:100%}.foot{margin-top:7mm;text-align:center;white-space:pre-line;color:#333}
.gr{border-collapse:separate;border-spacing:0;margin:0 0 4mm;font-weight:700;width:100%}.gr th,.gr td{border:.2mm solid #000;height:7.4mm;text-align:center;padding:0 1.5mm}.gr .n{background:#111;color:#fff;text-transform:uppercase}.gr .l{text-align:right;text-transform:uppercase;white-space:nowrap;width:1%;font-size:.93em}.gr .gap{border:0;width:2mm;padding:0}.gr .sp td{border:0;height:2mm}
.sm{border-collapse:collapse;font-weight:700;width:100%;margin-bottom:4mm}.sm td,.sm th{border:.4mm solid #000;text-align:center;height:7.4mm;padding:0 2mm;text-transform:uppercase}.gt{display:flex;justify-content:flex-end;font-weight:700;margin-bottom:6mm}.gt span{border:.4mm solid #000;padding:1.8mm 4mm;text-transform:uppercase}.gt span+span{border-left:0;min-width:24mm;text-align:center}.sheetb{break-inside:avoid}
.slim h1{text-align:center;font-size:1.35em;margin:1.5mm 0}.slim .c{text-align:center}.slim .logo{margin:0 auto 1mm;height:11mm}.slim hr{border:0;border-top:.3mm dashed #000;margin:1.6mm 0}.lr{display:flex;justify-content:space-between;gap:2mm}.lr span:last-child{white-space:nowrap}.big{font-size:1.25em;font-weight:700}.slim .x,.slim .foot{margin-top:2mm;color:#000}.copy+.copy{break-before:page}`;

/** Several copies are pages of one print job, so they come out of any printer with one press. */
export function toHtml(d: Doc, paper: Size, copies = 1): string {
  const { w, h: tall, roll, slim, edge, pt } = shape(paper), c = d.company;
  const logo = c && !c.hide.includes('logo') ? `<img class="logo" src="${location.origin}/logo.png" alt="">` : '';
  const comp = c ? companyLines(c) : [];
  let h = '';
  if (slim) {
    const lr = (a: string, b: string, k = '') => `<div class="lr ${k}"><span>${esc(a)}</span><span>${esc(b)}</span></div>`;
    h += `<div class="c">${logo}${comp.map((x, i) => (i ? `<p>${esc(x)}</p>` : `<p><b>${esc(x)}</b></p>`)).join('')}</div><h1>${esc(d.heading)}</h1>${d.meta.map(([a, b]) => lr(a, b)).join('')}`;
    if (d.to) h += `<p><b>${esc(d.to.lines[0] ?? '')}</b>${d.to.lines.slice(1).map((x) => `<br>${esc(x)}`).join('')}</p>`;
    for (const b of d.blocks) {
      h += '<hr>';
      if (b.t === 'table') h += b.slim.map((r) => `<div style="break-inside:avoid;margin-bottom:1mm"><div>${esc(r.main)}</div>${lr(r.sub ?? '', r.right)}</div>`).join('');
      if (b.t === 'totals') h += b.rows.map((r) => lr(r.label, r.value, r.strong ? 'big' : '')).join('');
      if (b.t === 'text') h += `<p class="x">${esc(b.text)}</p>`;
      if (b.t === 'grid') h += `<p><b>${esc(b.title)}</b></p>${slimRows(b).map((r) => `<p>${esc(r.label)}: ${r.items.map(([s, v]) => `${esc(s)} <b>= ${esc(v)}</b>`).join(', ')}</p>`).join('')}${lr(`Total ${b.unitLabel}`, b.total, 'big')}`;
    }
  } else {
    h += `<div class="top"><div>${logo}${comp.map((x, i) => (i ? `<p>${esc(x)}</p>` : `<p><b>${esc(x)}</b></p>`)).join('')}</div><div><h1>${esc(d.heading)}</h1><table class="meta">${d.meta.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table></div></div>`;
    h += d.to ? `<div class="to"><p class="g">${esc(d.to.label)}</p>${d.to.lines.map((x, i) => (i ? `<p>${esc(x)}</p>` : `<p><b>${esc(x)}</b></p>`)).join('')}</div>` : '<div class="to"></div>';
    for (const b of d.blocks) {
      if (b.t === 'table') {
        const r = (i: number) => (b.cols[i].right ? ' class="r"' : '');
        h += `<table class="t"><thead><tr>${b.cols.map((k, i) => `<th${r(i)} style="width:${k.w}%">${esc(k.label)}</th>`).join('')}</tr></thead><tbody>${b.rows.map((x) => `<tr>${x.map((v, i) => `<td${r(i)}>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody>${b.foot ? `<tfoot><tr>${b.foot.map((v, i) => `<td${r(i)}>${esc(v)}</td>`).join('')}</tr></tfoot>` : ''}</table>`;
      }
      if (b.t === 'totals') h += `<table class="tot">${b.rows.map((r) => `<tr${r.strong ? ' class="s"' : ''}><td>${esc(r.label)}</td><td>${esc(r.value)}</td></tr>`).join('')}</table>`;
      if (b.t === 'text') h += `<p class="x">${esc(b.text)}</p>`;
      if (b.t === 'grid') {
        const l = b.layout, g = (i: number) => (colGap(l, i) ? '<td class="gap"></td>' : '');
        h += `<div class="sheetb"><table class="gr"><tr><th class="n">${esc(b.title)}</th><td class="gap"></td>${l.cols.map((k, i) => `${g(i)}<th>${esc(k.label)}</th>`).join('')}</tr><tr class="sp"><td></td></tr>${l.rows.map((r) => `<tr><th class="l">${esc(r.label) || '&nbsp;'}</th><td class="gap"></td>${l.cols.map((k, i) => `${g(i)}<td>${esc(b.value(r.id, k.id))}</td>`).join('')}</tr>`).join('')}</table>`;
        if (b.sum && hasSum(l)) h += `<table class="sm"><tr><th></th>${l.colGroups.map((k) => `<th>${esc(k.label || 'Total')}</th>`).join('')}</tr>${l.rowGroups.map((r) => `<tr><th>${esc(r.label || b.title)}</th>${l.colGroups.map((k) => `<td>${esc(b.sum!(r.id, k.id))}</td>`).join('')}</tr>`).join('')}</table>`;
        h += `<div class="gt"><span>${esc(b.title)} total ${esc(b.unitLabel)}</span><span>${esc(b.total) || '&nbsp;'}</span></div></div>`;
      }
    }
    if (d.signs) h += `<div class="signs">${d.signs.map((s, i) => `<div>${d.signed && i === d.signs!.length - 1 ? `<img src="${esc(d.signed)}" alt="">` : ''}${esc(s)}</div>`).join('')}</div>`;
  }
  if (slim && d.signed) h += `<div class="c"><img src="${esc(d.signed)}" alt="" style="height:15mm;max-width:100%;margin-top:3mm"><p>${esc(d.signs?.at(-1) ?? 'Signature')}</p></div>`;
  if (d.footer) h += `<p class="foot">${esc(d.footer)}</p>`;
  const pad = w >= 70 ? '3mm 4mm 6mm' : '2mm 3mm 6mm', page = roll ? '' : `@page{size:${w}mm ${tall}mm;margin:${edge}mm}`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.file)}</title><style>${page}${CSS}body{font-size:${pt}pt}${roll ? `body{width:${w}mm}.copy{padding:${pad}}` : `@media screen{body{padding:${edge}mm;width:${w}mm}}`}</style></head><body class="${slim ? 'slim' : ''}">${`<div class="copy">${h}</div>`.repeat(copies)}</body></html>`;
}

export const paperWidth = (p: Size) => shape(p).w;

/** Opens the print window of the device straight away. Buttons call print() in device.ts, which comes here unless the device is set to another way. The page is already the right size, including the length of a receipt roll. */
export const printWindow = (d: Doc, paper: Size, copies = 1) => printHtml(toHtml(d, paper, copies), paper);
/** `from` says the page came from another device. Then nothing in it may run, only be printed. */
export function printHtml(html: string, paper: Size, from = false): Promise<void> {
  const { w, roll } = shape(paper);
  return new Promise((done, fail) => {
    document.getElementById('printer')?.remove();
    const f = document.createElement('iframe');
    f.id = 'printer';
    if (from) f.setAttribute('sandbox', 'allow-same-origin allow-modals');
    f.style.cssText = `position:fixed;left:-9999px;top:0;width:${w}mm;height:400mm;border:0`;
    f.srcdoc = html;
    f.onload = async () => {
      try {
        const doc = f.contentDocument!, win = f.contentWindow!;
        await Promise.all([...doc.images].map((i) => i.decode().catch(() => {})));
        if (roll) {
          const s = doc.createElement('style'), mm = Math.ceil((doc.querySelector('.copy')!.getBoundingClientRect().height * 25.4) / 96) + 2;
          s.textContent = `@page{size:${w}mm ${Math.max(mm, w + 1)}mm;margin:0}`;
          doc.head.append(s);
        }
        win.focus(); win.print(); done();
      } catch (e) { fail(e); }
    };
    document.body.append(f);
  });
}

/* ---------- PDF ---------- */
let logoData: Promise<string> | null = null;
const logo = () => (logoData ??= fetch('/logo.png').then((r) => r.blob()).then((b) => new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.readAsDataURL(b); })));

export async function toPdf(d: Doc, paper: Size): Promise<File> {
  const { jsPDF } = await import('jspdf');
  const { w: W, h: H, roll, slim, edge, pdf: base } = shape(paper), big = W >= 200, img = d.company && !d.company.hide.includes('logo') ? await logo() : '';
  const draw = (height: number) => {
    const pdf = new jsPDF({ unit: 'mm', format: [W, height], orientation: W > height ? 'landscape' : 'portrait', compress: true });
    const M = roll ? (W >= 70 ? 4 : 3) : edge, R = W - M, bottom = height - M;
    let y = M;
    const lh = (s = 1) => base * s * 0.3528 * 1.3;
    const room = (h: number) => { if (!roll && y + h > bottom) { pdf.addPage([W, height]); y = M; return true; } return false; };
    const font = (s: number, b?: boolean) => { pdf.setFont('helvetica', b ? 'bold' : 'normal'); pdf.setFontSize(base * s); };
    /** The PDF's own fonts only know Latin letters. Sinhala, Tamil and others are drawn as a picture instead. */
    const put = (t: string, x: number, top: number, s: number, b: boolean, align: 'left' | 'right' | 'center') => {
      if (!t) return;
      if (/^[\x20-\x7e\xa0-\xff]*$/.test(t)) { font(s, b); pdf.text(t, x, top + lh(s) * 0.76, { align }); return; }
      const cv = document.createElement('canvas'), k = 12, g = cv.getContext('2d')!, f = `${b ? 'bold ' : ''}${base * s * 0.3528 * k}px 'Segoe UI','Nirmala UI','Iskoola Pota',sans-serif`;
      g.font = f;
      const w = Math.ceil(g.measureText(t).width) + 4, h = Math.ceil(lh(s) * k);
      cv.width = w; cv.height = h; g.font = f; g.textBaseline = 'middle'; g.fillStyle = '#000'; g.fillText(t, 2, h / 2);
      pdf.addImage(cv.toDataURL('image/png'), 'PNG', align === 'right' ? x - w / k : align === 'center' ? x - w / k / 2 : x, top, w / k, h / k);
    };
    const wrap = (t: string, w: number, s = 1, b = false): string[] => { font(s, b); return t.split('\n').flatMap((p) => (p ? (pdf.splitTextToSize(p, w) as string[]) : [''])); };
    const para = (t: string, x: number, w: number, s = 1, b = false, align: 'left' | 'right' | 'center' = 'left') => { for (const l of wrap(t, w, s, b)) { room(lh(s)); put(l, x, y, s, b, align); y += lh(s); } };
    const lr = (a: string, v: string, s = 1, b = false) => { font(s, b); const vw = v ? pdf.getTextWidth(v) + 2 : 0; const ls = wrap(a, W - 2 * M - vw, s, b); ls.forEach((l, i) => { room(lh(s)); put(l, M, y, s, b, 'left'); if (i === ls.length - 1) put(v, R, y, s, b, 'right'); y += lh(s); }); };
    const rule = (dash: boolean, w = 0.3) => { pdf.setDrawColor(0); pdf.setLineWidth(w); pdf.setLineDashPattern(dash ? [1, 1] : [], 0); pdf.line(M, y, R, y); pdf.setLineDashPattern([], 0); };
    const box = (x: number, top: number, w: number, h: number, lw: number, fill?: [number, number, number]) => { pdf.setDrawColor(0); pdf.setLineWidth(lw); if (fill) { pdf.setFillColor(...fill); pdf.rect(x, top, w, h, 'FD'); } else pdf.rect(x, top, w, h); };
    const mid = (t: string, x: number, top: number, w: number, h: number, s: number, b = true, align: 'center' | 'right' = 'center') => {
      font(s, b); let k = s; const need = pdf.getTextWidth(t); if (need > w - 1) k = (s * (w - 1)) / need;
      put(t, align === 'center' ? x + w / 2 : x + w - 1.5, top + (h - lh(k)) / 2, k, b, align);
    };
    const comp = d.company ? companyLines(d.company) : [];
    const LW = slim ? Math.min(27, W * 0.6) : big ? 37 : 29, LH = (LW * 368) / 900;

    if (slim) {
      if (img) { pdf.addImage(img, 'PNG', (W - LW) / 2, y, LW, LH, 'logo'); y += LH + 1; }
      comp.forEach((c, i) => para(c, W / 2, W - 2 * M, 1, !i, 'center'));
      y += 1; para(d.heading, W / 2, W - 2 * M, 1.35, true, 'center'); y += 1;
      d.meta.forEach(([a, b]) => lr(a, b));
      d.to?.lines.forEach((l, i) => para(l, M, W - 2 * M, 1, !i));
    } else {
      const y0 = y;
      if (img) { pdf.addImage(img, 'PNG', M, y, LW, LH, 'logo'); y += LH + 2; }
      comp.forEach((c, i) => para(c, M, W * 0.45, 1, !i));
      const yl = y; y = y0;
      para(d.heading, R, W * 0.42, 1.75, true, 'right'); y += 1;
      for (const [a, b] of d.meta) { put(b, R, y, 1, true, 'right'); font(1, true); put(a, R - Math.max(28, pdf.getTextWidth(b) + 4), y, 1, false, 'right'); y += lh(1.1); }
      y = Math.max(y, yl) + 5;
      if (d.to) { pdf.setTextColor(70); put(d.to.label, M, y, 1, false, 'left'); pdf.setTextColor(0); y += lh(); d.to.lines.forEach((l, i) => para(l, M, W * 0.6, i ? 1 : 1.15, !i)); y += 4; }
    }

    for (const b of d.blocks) {
      if (slim) { y += 1.2; rule(true); y += 1.2; }
      if (b.t === 'text') { if (!slim) y += 3; para(b.text, M, W - 2 * M); }
      if (b.t === 'totals') {
        if (slim) b.rows.forEach((r) => lr(r.label, r.value, r.strong ? 1.25 : 1, r.strong));
        else {
          const x = M + (W - 2 * M) * 0.54; y += 3; room(b.rows.length * lh(1.8));
          for (const r of b.rows) { const s = r.strong ? 1.25 : 1; if (r.strong) { pdf.setLineWidth(0.5); pdf.setDrawColor(0); pdf.line(x, y, R, y); y += 1.2; } put(r.label, x + 2, y, s, !!r.strong, 'left'); put(r.value, R - 2, y, s, !!r.strong, 'right'); y += lh(s) + 1.4; }
        }
      }
      if (b.t === 'table') {
        if (slim) b.slim.forEach((r) => { room(lh() * 2.2); para(r.main, M, W - 2 * M); lr(r.sub ?? '', r.right); y += 0.8; });
        else {
          const ws = b.cols.map((c) => ((W - 2 * M) * c.w) / 100), xs = ws.map((_, i) => M + ws.slice(0, i).reduce((p, q) => p + q, 0)), hh = lh() + 3;
          const headRow = () => { pdf.setFillColor(6, 30, 69); pdf.rect(M, y, W - 2 * M, hh, 'F'); pdf.setTextColor(255); b.cols.forEach((c, i) => put(c.label, c.right ? xs[i] + ws[i] - 2 : xs[i] + 2, y + 1.5, 0.92, true, c.right ? 'right' : 'left')); pdf.setTextColor(0); y += hh; };
          const row = (r: string[], bold: boolean) => {
            const parts = r.map((v, i) => wrap(v, ws[i] - 3.5, 1, bold)), h = Math.max(...parts.map((p) => p.length)) * lh() + 3;
            if (room(h)) headRow();
            parts.forEach((p, i) => p.forEach((l, k) => put(l, b.cols[i].right ? xs[i] + ws[i] - 2 : xs[i] + 2, y + 1.5 + k * lh(), 1, bold, b.cols[i].right ? 'right' : 'left')));
            y += h; pdf.setDrawColor(185); pdf.setLineWidth(0.2); if (!bold) pdf.line(M, y, R, y);
          };
          room(hh * 2); headRow(); b.rows.forEach((r) => row(r, false));
          if (b.foot) { pdf.setDrawColor(0); pdf.setLineWidth(0.4); pdf.line(M, y, R, y); row(b.foot, true); }
        }
      }
      if (b.t === 'grid') {
        const l = b.layout;
        if (slim) {
          para(b.title, M, W - 2 * M, 1.1, true);
          slimRows(b).forEach((r) => para(`${r.label}: ${r.items.map(([s, v]) => `${s} = ${v}`).join(',  ')}`, M, W - 2 * M));
          lr(`Total ${b.unitLabel}`, b.total, 1.25, true);
        } else {
          const gaps = l.cols.filter((_, i) => colGap(l, i)).length + 1, sum = b.sum && hasSum(l);
          const extra = (sum ? l.rowGroups.length + 1 : 0) + 1.2, fit = (height - 2 * M - 12) / (l.rows.length + 1 + extra);
          const ch = Math.min(big ? 7.4 : 5.8, fit), nameW = Math.min((W - 2 * M) * 0.3, big ? 44 : 32), cw = (W - 2 * M - nameW - gaps * 2) / l.cols.length;
          room(ch * (l.rows.length + 1 + extra) + 11);
          const xs: number[] = []; let x = M + nameW + 2; l.cols.forEach((_, i) => { if (colGap(l, i)) x += 2; xs.push(x); x += cw; });
          box(M, y, nameW, ch, 0.4, [17, 17, 17]); pdf.setTextColor(255); mid(b.title.toUpperCase(), M, y, nameW, ch, 1.05); pdf.setTextColor(0);
          l.cols.forEach((c, i) => { box(xs[i], y, cw, ch, 0.4); mid(c.label, xs[i], y, cw, ch, 1); });
          y += ch + 2;
          for (const r of l.rows) { box(M, y, nameW, ch, 0.25); mid(r.label.toUpperCase(), M, y, nameW, ch, 0.92, true, 'right'); l.cols.forEach((c, i) => { box(xs[i], y, cw, ch, 0.25); mid(b.value(r.id, c.id), xs[i], y, cw, ch, 1.1); }); y += ch; }
          y += 3;
          if (sum) {
            const sw = (W - 2 * M - nameW) / l.colGroups.length;
            box(M, y, nameW, ch, 0.4); l.colGroups.forEach((c, i) => { box(M + nameW + i * sw, y, sw, ch, 0.4); mid(c.label || 'Total', M + nameW + i * sw, y, sw, ch, 1); }); y += ch;
            for (const r of l.rowGroups) { box(M, y, nameW, ch, 0.4); mid((r.label || b.title).toUpperCase(), M, y, nameW, ch, 1); l.colGroups.forEach((c, i) => { box(M + nameW + i * sw, y, sw, ch, 0.4); mid(b.sum!(r.id, c.id), M + nameW + i * sw, y, sw, ch, 1.1); }); y += ch; }
            y += 3;
          }
          const tw = 24, lw = (W - 2 * M) * 0.5; box(R - tw - lw, y, lw, ch, 0.4); mid(`${b.title} total ${b.unitLabel}`.toUpperCase(), R - tw - lw, y, lw, ch, 1); box(R - tw, y, tw, ch, 0.4); mid(b.total, R - tw, y, tw, ch, 1.1);
          y += ch + 5;
        }
      }
    }
    if (d.signs && !slim) { room(24); y += 18; const w = (W - 2 * M - 16 * (d.signs.length - 1)) / d.signs.length; d.signs.forEach((s, i) => { const x = M + i * (w + 16); pdf.setLineWidth(0.3); pdf.setDrawColor(0); if (d.signed && i === d.signs!.length - 1) pdf.addImage(d.signed, 'PNG', x + w / 2 - 24, y - 16, 48, 16); pdf.line(x, y, x + w, y); put(s, x + w / 2, y + 1.2, 1, false, 'center'); }); y += lh() + 2; }
    if (d.signed && slim) { room(22); y += 3; if (W < 50) pdf.addImage(d.signed, 'PNG', M, y, W - 2 * M, (W - 2 * M) / 3); else pdf.addImage(d.signed, 'PNG', W / 2 - 22, y, 44, 14.7); y += 15.5; para(d.signs?.at(-1) ?? 'Signature', W / 2, W - 2 * M, 1, false, 'center'); }
    if (d.footer) { y += slim ? 2 : 6; para(d.footer, W / 2, W - 2 * M, 1, false, 'center'); }
    return { pdf, y: y + M };
  };
  const out = roll ? draw(Math.max(W + 1, draw(3000).y)) : draw(H);
  return new File([out.pdf.output('blob')], d.file.replace(/[\\/:*?"<>|]+/g, '-') + '.pdf', { type: 'application/pdf' });
}
