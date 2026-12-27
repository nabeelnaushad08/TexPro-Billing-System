import { useRef, useState } from 'react';
import type { Product } from '../shared/types';
import { post, put } from './api';
import { useStore } from './store';
import { Do, Icon, Modal } from './ui';

export interface Shrunk { small: string; large: string }
const SMALL = 240, LARGE = 1000;

/** Makes a photo of any size into two small JPEGs on this device, so a phone photo of 10 MB is sent as about 100 KB. */
export async function shrink(file: File): Promise<Shrunk> {
  const img = new Image(), url = URL.createObjectURL(file);
  try {
    img.src = url;
    // An <img> turns the photo the right way up by itself.
    await img.decode().catch(() => { throw new Error('This device cannot open that picture. Choose a photo saved as JPG or PNG.'); });
    const draw = async (side: number, max: number) => {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas'), g = c.getContext('2d')!;
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
      for (const quality of [0.8, 0.65, 0.5, 0.3, 0.1]) {
        const data = c.toDataURL('image/jpeg', quality).split(',')[1] ?? '';
        if (data && data.length * 0.75 <= max) return data;
      }
      throw new Error('This picture could not be made smaller. Try another one.');
    };
    return { small: await draw(SMALL, 38_000), large: await draw(LARGE, 380_000) };
  } finally { URL.revokeObjectURL(url); }
}

type Pictured = Pick<Product, 'id' | 'name' | 'picture'>;
const src = (p: Pictured, size: 'small' | 'large') => `/api/pictures/${p.id}/${size}/${p.picture}`;

/** The small picture, or a quiet empty box of the same size. The name is always written next to it, so it has no alt text. */
export function Pic({ p, side }: { p: Pictured | undefined; side: number }) {
  const [failed, setFailed] = useState<string | null>(null), show = p?.picture && failed !== p.picture;
  return <span className="pic" style={{ width: side, height: side }}>{show ? <img src={src(p, 'small')} alt="" width={side} height={side} loading="lazy" decoding="async" onError={() => setFailed(p.picture)} /> : <Icon n="products" />}</span>;
}
/** A picture that opens larger when tapped. Shows nothing when the product has none. */
export function PicZoom({ p, side }: { p: Pictured | undefined; side: number }) {
  const [open, setOpen] = useState(false);
  if (!p?.picture) return null;
  return <><button type="button" className="picbtn" aria-label={`See the picture of ${p.name}`} onClick={() => setOpen(true)}><Pic p={p} side={side} /></button>
    {open && <Modal title={p.name} close={() => setOpen(false)}><img className="bigpic" src={src(p, 'large')} alt={`Picture of ${p.name}`} style={{ backgroundImage: `url("${src(p, 'small')}")` }} /></Modal>}</>;
}

/** Buttons to choose a product: with pictures once at least one product has one, and as plain names until then. */
export function ProductPick({ list, pick }: { list: Product[]; pick: (p: Product) => void }) {
  if (!list.some((p) => p.picture)) return <div className="chips">{list.map((p) => <button key={p.id} type="button" className="chip" onClick={() => pick(p)}>{p.name}</button>)}</div>;
  return <div className="tiles">{list.map((p) => <button key={p.id} type="button" className="tile" onClick={() => pick(p)}><Pic p={p} side={104} /><span>{p.name}</span></button>)}</div>;
}

export const sendPicture = (pid: string, s: Shrunk) => put(`products/${pid}/picture`, s);

/** Opens the phone's own choice of camera or gallery, and hands back the picture already made small. */
export function PicChoose({ className, label, children, got }: { className: string; label?: string; children: React.ReactNode; got: (s: Shrunk) => Promise<void> | void }) {
  const { toast } = useStore(), input = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  return <><input ref={input} type="file" accept="image/*" hidden onClick={(e) => e.stopPropagation()} onChange={async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    setBusy(true);
    try { await got(await shrink(f)); } catch (err) { toast((err as Error).message, true); } finally { setBusy(false); }
  }} /><button type="button" className={className} aria-label={label} title={label} disabled={busy} aria-busy={busy} onClick={(e) => { e.stopPropagation(); input.current!.click(); }}>{children}</button></>;
}

/** The picture on the product's own page. A new product keeps it in `waiting` until the product itself is saved. */
export function PictureEdit({ p, isNew, waiting, setWaiting }: { p: Pictured; isNew: boolean; waiting: Shrunk | null; setWaiting: (s: Shrunk | null) => void }) {
  const { reload, toast } = useStore(), has = isNew ? waiting : p.picture;
  return <div className="picedit">
    {isNew && waiting ? <span className="pic" style={{ width: 104, height: 104 }}><img src={'data:image/jpeg;base64,' + waiting.small} alt="" /></span> : has ? <PicZoom p={p} side={104} /> : <Pic p={undefined} side={104} />}
    <div className="stack" style={{ gap: 8 }}><b>Picture</b><span className="muted small">Helps people taking orders know the product. It is never printed or put on a bill.</span>
      <div className="row"><PicChoose className="btn sm" got={async (s) => { if (isNew) return setWaiting(s); await sendPicture(p.id, s); await reload(); toast('Picture saved'); }}>{has ? 'Change picture' : 'Add a picture'}</PicChoose>
        {has && (isNew ? <button type="button" className="btn sm" onClick={() => setWaiting(null)}>Remove picture</button> : <Do className="btn sm" ask={`Remove the picture of ${p.name}?`} done="Picture removed" act={async () => { await post(`products/${p.id}/picture/remove`); await reload(); }}>Remove picture</Do>)}</div></div>
  </div>;
}
