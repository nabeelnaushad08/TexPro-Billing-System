/** When this person last saved something here. Lists kept from before that are read again. */
export const saved = { at: 0 };
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

export async function api<T = any>(method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch('/api/' + path, method === 'GET' ? {} : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  } catch {
    throw new ApiError(0, 'No internet connection. Nothing was lost: check the connection and try again.');
  }
  if (method !== 'GET' && !/^(assistant|push|login)/.test(path)) saved.at = Date.now();
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && path !== 'login' && path !== 'bootstrap') window.dispatchEvent(new Event('signed-out'));
    throw new ApiError(r.status, data?.error ?? 'Something went wrong. Please try again.');
  }
  return data as T;
}
/** Asked for as early as possible, while the page is still starting. Used once, and only if it worked. */
const early = new Map<string, Promise<unknown>>();
export const prime = (path: string) => { early.set(path, fetch('/api/' + path).then((r) => (r.ok ? r.json() : null), () => null)); setTimeout(() => early.delete(path), 10_000); };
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
