// A receipt drawn as a picture in printer dots, and that picture written in ESC/POS, the language of thermal printers.
// It is a picture so that Sinhala, Tamil and the logo print the same on every printer, whatever letters the printer knows.
import { companyLines } from '../shared/calc';
import { type Doc, slimRows } from './print';
import { shape, type Size } from './size';

const picture = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('A picture on the receipt could not be loaded. Check the internet, then print again.')); i.src = src; });
/** Grey becomes fine dots, because the paper knows only black and white. The grey half of the logo would vanish otherwise. */
const GRAIN = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
export function dots(px: { width: number; height: number; data: Uint8ClampedArray }) {
  for (let y = 0; y < px.height; y++) for (let x = 0; x < px.width; x++) {
    const i = (y * px.width + x) * 4, a = px.data[i + 3] / 255, grey = (px.data[i] * 0.299 + px.data[i + 1] * 0.587 + px.data[i + 2] * 0.114) * a + 255 * (1 - a), light = ((grey - 80) * 255) / 155; // dark stays solid black, near white stays white
    px.data.fill(light > (GRAIN[(y & 3) * 4 + (x & 3)] + 0.5) * 16 ? 255 : 0, i, i + 3); px.data[i + 3] = 255;
  }
  return px;
}
const letters = (w: string) => ('Segmenter' in Intl ? [...new Intl.Segmenter().segment(w)].map((x) => x.segment) : [...w]);

export async function drawRoll(d: Doc, paper: Size): Promise<HTMLCanvasElement> {
  const { w: mm, dots: W, pdf } = shape(paper), fine = W / Math.max(20, mm - (mm <= 60 ? 10 : 8)) > 9.5 ? 1.5 : 1, M = 4, base = Math.round(pdf * 2.9 * fine), cv = document.createElement('canvas'), g = cv.getContext('2d', { willReadFrequently: true })!;
  const face = (s: number, b: boolean) => `${b ? 700 : 500} ${Math.round(base * s)}px 'Libre Franklin Variable','Segoe UI','Nirmala UI','Noto Sans Sinhala','Noto Sans Tamil',Arial,sans-serif`;
  await Promise.all([document.fonts.load(face(1, false)), document.fonts.load(face(1, true))]).catch(() => {});
  const logo = d.company && !d.company.hide.includes('logo') ? await picture('/logo.png') : null, sign = d.signed ? await picture(d.signed) : null;
  // Everything is measured first, because a picture must know its height before it is drawn.
  const todo: (() => void)[] = []; let y = 4;
  const lh = (s: number) => Math.round(base * s * 1.32);
  const width = (t: string, s: number, b: boolean) => { g.font = face(s, b); return g.measureText(t).width; };
  const wrap = (t: string, w: number, s: number, b: boolean) => t.split('\n').flatMap((p) => {
    const out: string[] = []; let line = '';
    for (const word of p.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (width(next, s, b) <= w) { line = next; continue; }
      if (line) out.push(line);
      line = '';
      for (const c of letters(word)) { if (line && width(line + c, s, b) > w) { out.push(line); line = c; } else line += c; }
    }
    return [...out, line];
  });
  const put = (t: string, x: number, s: number, b: boolean, align: CanvasTextAlign) => { const top = y + lh(s) / 2; todo.push(() => { g.font = face(s, b); g.textAlign = align; g.fillText(t, x, top); }); };
  const para = (t: string, s = 1, b = false, align: 'left' | 'center' | 'right' = 'left') => { for (const l of wrap(t, W - 2 * M, s, b)) { put(l, align === 'left' ? M : align === 'center' ? W / 2 : W - M, s, b, align); y += lh(s); } };
  const lr = (a: string, v: string, s = 1, b = false) => {
    const vw = v ? width(v, s, b) + 12 : 0;
    if (vw > W * 0.65) { if (a) para(a, s, b); para(v, s, b, 'right'); return; }
    wrap(a, W - 2 * M - vw, s, b).forEach((l, i, all) => { put(l, M, s, b, 'left'); if (i === all.length - 1) put(v, W - M, s, b, 'right'); y += lh(s); });
  };
  const rule = () => { y += 8; const at = y; todo.push(() => { for (let x = M; x < W - M; x += 12) g.fillRect(x, at, 7, 2 * fine); }); y += 10; };
  const image = (i: HTMLImageElement, w: number, h: number) => { const at = y; todo.push(() => { const x = Math.round((W - w) / 2); g.drawImage(i, x, at, w, h); g.putImageData(dots(g.getImageData(x, at, w, h)) as ImageData, x, at); }); y += h + 6; };

  if (logo) { const w = Math.round(W * 0.42); image(logo, w, Math.round((w * logo.naturalHeight) / logo.naturalWidth)); }
  if (d.company) companyLines(d.company).forEach((x, i) => para(x, 1, !i, 'center'));
  y += 6; para(d.heading, 1.35, true, 'center'); y += 6;
  d.meta.forEach(([a, b]) => lr(a, b));
  d.to?.lines.forEach((x, i) => para(x, 1, !i));
  for (const b of d.blocks) {
    rule();
    if (b.t === 'text') para(b.text);
    if (b.t === 'totals') b.rows.forEach((r) => lr(r.label, r.value, r.strong ? 1.25 : 1, !!r.strong));
    if (b.t === 'table') b.slim.forEach((r) => { para(r.main); lr(r.sub ?? '', r.right); y += 6; });
    if (b.t === 'grid') { para(b.title, 1.1, true); slimRows(b).forEach((r) => para(`${r.label}: ${r.items.map(([s, v]) => `${s} = ${v}`).join(', ')}`)); lr(`Total ${b.unitLabel}`, b.total, 1.25, true); }
  }
  if (sign) { y += 10; const w = Math.min(Math.round(W * 0.6), Math.round((120 * fine * sign.naturalWidth) / sign.naturalHeight)); image(sign, w, Math.round((w * sign.naturalHeight) / sign.naturalWidth)); para(d.signs?.at(-1) ?? 'Signature', 1, false, 'center'); }
  if (d.footer) { y += 10; para(d.footer, 1, false, 'center'); }

  cv.width = W; cv.height = y + 8;
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#000'; g.textBaseline = 'middle';
  todo.forEach((f) => f());
  return cv;
}

/** One bit for each dot, eight to a byte, 1 for black. */
export interface Bits { across: number; rows: number; data: Uint8Array }
export function toBits(px: { width: number; height: number; data: ArrayLike<number> }): Bits {
  const across = Math.ceil(px.width / 8), data = new Uint8Array(across * px.height);
  for (let y = 0; y < px.height; y++) for (let x = 0; x < px.width; x++) {
    const i = (y * px.width + x) * 4;
    if (px.data[i + 3] > 127 && px.data[i] * 0.299 + px.data[i + 1] * 0.587 + px.data[i + 2] * 0.114 < 150) data[y * across + (x >> 3)] |= 128 >> (x & 7);
  }
  return { across, rows: px.height, data };
}

/** Rows in one picture command. Small printers have little memory. */
const BAND = 64;
/** The picture as GS v 0 commands, without the white at the right of each strip, which makes a receipt about half the size. */
export function strips(b: Bits): { blank: boolean; bytes: Uint8Array }[] {
  const ends = Array.from({ length: b.rows }, (_, y) => { let e = b.across; while (e && !b.data[y * b.across + e - 1]) e--; return e; });
  const out: { blank: boolean; bytes: Uint8Array }[] = [];
  for (let y = 0; y < b.rows;) {
    const blank = !ends[y]; let n = 1;
    while (n < BAND && y + n < b.rows && !ends[y + n] === blank) n++;
    const w = Math.max(1, ...ends.slice(y, y + n)), bytes = new Uint8Array(8 + w * n);
    bytes.set([0x1d, 0x76, 0x30, 0, w & 255, w >> 8, n & 255, n >> 8]);
    for (let r = 0; r < n; r++) bytes.set(b.data.subarray((y + r) * b.across, (y + r) * b.across + w), 8 + r * w);
    out.push({ blank, bytes }); y += n;
  }
  return out;
}

const START = [0x1b, 0x40, 0x1b, 0x61, 0], FEED = [0x1b, 0x64, 4], CUT = [0x1d, 0x56, 66, 0];
/** The whole print job. It is more than one part only when it is too long to hand to another app at once, and then a part ends where the paper is white if it can. */
export function escpos(b: Bits, copies: number, cut: boolean, max = 220_000): Uint8Array[] {
  const one = [...strips(b), { blank: true, bytes: Uint8Array.from([...FEED, ...(cut ? CUT : [])]) }], parts: Uint8Array[] = [];
  let now: typeof one = [];
  const size = (l: typeof one) => l.reduce((n, x) => n + x.bytes.length, START.length);
  const close = (l: typeof one) => { const p = new Uint8Array(size(l)); p.set(START); let at = START.length; for (const x of l) { p.set(x.bytes, at); at += x.bytes.length; } parts.push(p); };
  for (let c = 0; c < copies; c++) {
    if (now.length && size(now) + size(one) > max) { close(now); now = []; }
    for (const s of one) {
      if (now.length && size(now) + s.bytes.length > max) { const w = now.map((x) => x.blank).lastIndexOf(true), at = w > 0 ? w + 1 : now.length; close(now.slice(0, at)); now = now.slice(at); }
      now.push(s);
    }
  }
  close(now);
  return parts;
}
