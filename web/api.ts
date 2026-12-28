/** When this person last saved something here. Lists kept from before that are read again. */
export const saved = { at: 0 };
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

/** Answers kept in memory with their mark. When nothing was saved since, the server says so instead of sending it all again. */
const marks = new Map<string, { tag: string; text: string }>();
window.addEventListener('signed-out', () => marks.clear());
const ask = (path: string): RequestInit => { const k = marks.get(path); return k ? { headers: { 'x-mark': k.tag } } : {}; };
async function answer(path: string, r: Response): Promise<any> {
  const kept = marks.get(path);
  if (r.status === 204 && kept) { const data = JSON.parse(kept.text), now = Number(r.headers.get('x-now')); if (now && typeof data.now === 'number') data.now = now; return data; }
  const text = await r.text().catch(() => ''), tag = r.headers.get('x-mark');
  if (r.ok && tag) { marks.delete(path); marks.set(path, { tag, text }); if (marks.size > 30) marks.delete(marks.keys().next().value!); }
  try { return JSON.parse(text); } catch { return null; }
}

export async function api<T = any>(method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch('/api/' + path, method === 'GET' ? ask(path) : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  } catch {
    throw new ApiError(0, 'No internet connection. Nothing was lost: check the connection and try again.');
  }
  if (method !== 'GET' && !/^(assistant|push|print|login)/.test(path)) saved.at = Date.now();
  const data = await answer(path, r);
  if (!r.ok) {
    if (r.status === 401 && path !== 'login' && path !== 'bootstrap') window.dispatchEvent(new Event('signed-out'));
    throw new ApiError(r.status, data?.error ?? 'Something went wrong. Please try again.');
  }
  return data as T;
}
/** Asked for as early as possible, while the page is still starting. Used once, and only if it worked. */
const early = new Map<string, Promise<unknown>>();
export const prime = (path: string) => { early.set(path, fetch('/api/' + path).then((r) => (r.ok ? answer(path, r) : null), () => null)); setTimeout(() => early.delete(path), 10_000); };
export async function get<T = any>(path: string): Promise<T> {
  const e = early.get(path); early.delete(path);
  return ((e && (await e)) as T | null) || api<T>('GET', path);
}
export const put = <T = any>(path: string, body?: unknown) => api<T>('PUT', path, body);
export const post = <T = any>(path: string, body?: unknown) => api<T>('POST', path, body);
export const newId = () => crypto.randomUUID();

/** Turns the password into the key that is sent to the server, so the password itself never leaves this device. */
export async function passwordKey(username: string, password: string): Promise<string> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: enc.encode('texpro:' + username.trim().toLowerCase()) }, base, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
