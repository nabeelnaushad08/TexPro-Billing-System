// How this one phone, tablet or computer prints. Kept in its own browser, so each device can have its own printer
// and nothing is asked of the database.
import { useEffect, useState } from 'react';
import { post } from './api';
import { type Doc, printWindow, toHtml, toPdf } from './print';
import { drawRoll, escpos, toBits } from './roll';
import { isSize, shape, type Size } from './size';

/** window: the device's own print window. app: straight to a thermal printer through RawBT on Android. share: hand it to any printer app. station: a computer that has the system open prints it. */
export type How = 'window' | 'app' | 'share' | 'station';
export interface Device { how: How; /** null follows the number set for everyone. */ copies: number | null; cut: boolean; /** Paper sizes added here. */ sizes: Size[]; /** The computer that prints for this device. */ to: { id: string; name: string } | null; /** This computer prints for others, under this name. */ station: { id: string; name: string } | null }
const KEY = 'printer', usual: Device = { how: 'window', copies: null, cut: true, sizes: [], to: null, station: null };
export function device(): Device { try { const d: Device = { ...usual, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; return { ...d, sizes: d.sizes.filter(isSize) }; } catch { return usual; } }
export function useDevice(): [Device, (x: Partial<Device>) => void] {
  const [d, set] = useState(device);
  useEffect(() => { const f = () => set(device()); window.addEventListener('printer', f); return () => window.removeEventListener('printer', f); }, []);
  return [d, (x) => { localStorage.setItem(KEY, JSON.stringify({ ...device(), ...x })); window.dispatchEvent(new Event('printer')); }];
}
export const isAndroid = () => /Android/i.test(navigator.userAgent);
/** An iPad says it is a Mac, but no Mac has a touch screen. */
export const isApple = () => /iPhone|iPad/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const RAWBT = 'https://play.google.com/store/apps/details?id=ru.a402d.rawbtprinter';

/** What is left for the person to press, shown by PrintJob. A phone opens another app only straight after a press. */
export interface Job { how: 'app' | 'share'; sent: number; parts: (() => void | Promise<void>)[] }
const ask = (job: Job) => window.dispatchEvent(new CustomEvent('print-job', { detail: job }));

function base64(b: Uint8Array) { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); }
/** The link RawBT listens to, as its maker's own web example writes it. */
export const rawbtLink = (b: Uint8Array) => `intent:base64,${base64(b)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
const open = (href: string) => { const a = document.createElement('a'); a.href = href; document.body.append(a); a.click(); a.remove(); };

/** Prints the way this device is set to. Every Print button comes through here. The answer, if any, is for the person to read. */
export async function print(d: Doc, paper: Size, copies = 1): Promise<string | void> {
  const { how, cut, to } = device(), { roll } = shape(paper);
  if (how === 'station') {
    if (!to) throw new Error('Choose the computer that prints for this device in Settings, Printing.');
    await post('print', { to: to.id, html: toHtml(d, paper, copies), size: paper, copies, title: d.file });
    return `Sent to ${to.name}`;
  }
  if (how === 'window' || (how === 'app' && !roll)) return printWindow(d, paper, copies);
  if (how === 'share') {
    const file = roll ? await rollPicture(d, paper, copies) : await toPdf(d, paper);
    if (!navigator.canShare?.({ files: [file] })) throw new Error('This browser cannot send to a printer app. Choose the normal print window in Settings, Printing.');
    const send = async () => { try { await navigator.share({ files: [file] }); } catch (e) { if ((e as Error).name !== 'AbortError') throw e; } };
    try { await send(); } catch (e) { if ((e as Error).name !== 'NotAllowedError') throw e; ask({ how, sent: 0, parts: [send] }); }
    return;
  }
  if (!isAndroid()) throw new Error('Printing through RawBT works on Android phones and tablets only. Choose another way in Settings, Printing.');
  const cv = await drawRoll(d, paper), parts = escpos(toBits(cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height)), copies, cut).map((b) => () => open(rawbtLink(b)));
  let left = false; const gone = () => { left = true; };
  window.addEventListener('blur', gone); document.addEventListener('visibilitychange', gone);
  parts[0]();
  // A website is never told whether another app printed. It can only see that nothing opened, and then it offers help.
  setTimeout(() => { window.removeEventListener('blur', gone); document.removeEventListener('visibilitychange', gone); if (!left || parts.length > 1) ask({ how: 'app', sent: left ? 1 : 0, parts }); }, 2500);
}

/** All copies under each other in one picture, because most printer apps take one picture at a time. */
async function rollPicture(d: Doc, paper: Size, copies: number): Promise<File> {
  const one = await drawRoll(d, paper), gap = 60, all = document.createElement('canvas'), g = all.getContext('2d')!;
  all.width = one.width; all.height = one.height * copies + gap * (copies - 1);
  g.fillStyle = '#fff'; g.fillRect(0, 0, all.width, all.height);
  for (let i = 0; i < copies; i++) g.drawImage(one, 0, i * (one.height + gap));
  const blob = await new Promise<Blob | null>((ok) => all.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('This is too long for one picture. Choose fewer copies.');
  return new File([blob], d.file.replace(/[\\/:*?"<>|]/g, '-') + '.png', { type: 'image/png' });
}
