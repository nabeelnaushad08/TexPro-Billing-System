// Turning speech into text and text into speech, with whatever this browser offers.
// Chrome, Edge and Safari have their own speech recognition (Chrome sends the sound to Google to do it).
// Other browsers record a short clip, which this system's server turns into text.
import { post } from './api';

const Rec: any = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
export const canStayOn = !!Rec;
export const canHear = !!Rec || !!(navigator.mediaDevices && window.MediaRecorder);

export interface Ear { stop: () => void }
const WHY: Record<string, string> = {
  'not-allowed': 'The microphone is blocked for this site. Allow it next to the address at the top of the browser, then try again.', 'service-not-allowed': 'This browser does not allow listening. Type it instead.',
  'audio-capture': 'No microphone was found.', network: 'Listening needs the internet. Check the connection.',
};
/** Listens once, or keeps listening until stopped. */
export function listen(o: { stay: boolean; part: (t: string) => void; heard: (t: string) => void; end: (problem?: string) => void }): Ear {
  if (!Rec) return record(o);
  const r = new Rec(); let problem: string | undefined, done = false, quick = 0;
  r.lang = 'en-IN'; r.interimResults = true; r.continuous = o.stay; r.maxAlternatives = 1;
  r.onresult = (e: any) => {
    let part = '';
    for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript.trim(); if (e.results[i].isFinal) { if (t && !done) o.heard(t); } else part += t + ' '; }
    o.part(part.trim());
  };
  r.onerror = (e: any) => { problem = WHY[e.error]; };
  let began = Date.now();
  r.onend = () => {
    // Browsers stop listening by themselves after a silence. Start again, unless it keeps ending at once.
    quick = Date.now() - began < 800 ? quick + 1 : 0;
    if (o.stay && !done && !problem && quick < 5) { began = Date.now(); setTimeout(() => { if (!done) try { r.start(); } catch { /* already on */ } }, 150 + quick * 400); return; }
    if (!done) { done = true; o.end(problem); }
  };
  try { r.start(); } catch { done = true; setTimeout(() => o.end('Listening could not start. Try again.')); }
  return { stop: () => { done = true; try { r.abort(); } catch { /* was off */ } } };
}
function record(o: { heard: (t: string) => void; part: (t: string) => void; end: (problem?: string) => void }): Ear {
  let rec: MediaRecorder | undefined, dropped = false, timer = 0;
  navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => {
    if (dropped) return s.getTracks().forEach((t) => t.stop());
    const bits: Blob[] = []; rec = new MediaRecorder(s); o.part('Speak now, then press the button');
    rec.ondataavailable = (e) => bits.push(e.data);
    rec.onstop = async () => {
      clearTimeout(timer); s.getTracks().forEach((t) => t.stop()); o.part('');
      try {
        const b = new Uint8Array(await new Blob(bits).arrayBuffer()); let t = ''; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192));
        const { text } = await post('assistant/hear', { audio: btoa(t) }); if (text) o.heard(text); o.end(text ? undefined : 'I did not hear anything.');
      } catch (e) { o.end((e as Error).message); }
    };
    rec.start(); timer = window.setTimeout(() => rec?.state === 'recording' && rec.stop(), 8000);
  }, () => o.end(WHY['not-allowed']));
  return { stop: () => { if (rec?.state === 'recording') rec.stop(); else dropped = true; } };
}

/** Says it aloud, and calls back when finished (also when this device cannot speak). */
export function speak(text: string, done: () => void) {
  const s = window.speechSynthesis; let over = false; const end = () => { if (!over) { over = true; clearTimeout(t); done(); } };
  const t = setTimeout(end, 2500 + text.length * 110); // some browsers never say that they have finished
  if (!s || !text) return end();
  s.cancel();
  const u = new SpeechSynthesisUtterance(text), v = s.getVoices(); u.lang = 'en-IN';
  u.voice = v.find((x) => x.lang.replace('_', '-') === 'en-IN') ?? v.find((x) => x.lang.startsWith('en')) ?? null;
  u.onend = end; u.onerror = end; s.speak(u);
}
export const hush = () => window.speechSynthesis?.cancel();
