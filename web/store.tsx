import { createContext, useCallback, useContext, useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from 'react';
import type { BillType, Company, Customer, Prefs, Product, Supplier, Unit, User } from '../shared/types';
import type { Perm } from '../shared/access';
import { get, saved } from './api';

export interface Boot {
  user: User; company: Company; units: Unit[]; prefs: Prefs; maps?: { key: string }; billTypes: BillType[]; counters: { key: string; prefix: string; next: number }[];
  products: Product[]; customers: Customer[]; suppliers: Supplier[];
}
interface Store { boot: Boot; reload: () => Promise<void>; toast: (text: string, bad?: boolean) => void; owner: boolean; /** Has at least one of these permissions. The server checks again; this only decides what to show. */ can: (...any: Perm[]) => boolean }
export const StoreContext = createContext<Store>(null!);
export const useStore = () => useContext(StoreContext);

/** Set while a form has changes that are not saved, so leaving asks first. */
export const unsaved = { on: false };
window.addEventListener('beforeunload', (e) => { if (unsaved.on) e.preventDefault(); });
export function useUnsaved(on: boolean) {
  useEffect(() => { unsaved.on = on; return () => { unsaved.on = false; }; }, [on]);
}

const here = () => location.pathname + location.search;
export function nav(to: string, replace = false) {
  if (unsaved.on && !confirm('You have changes that are not saved. Leave without saving?')) return;
  unsaved.on = false;
  history[replace ? 'replaceState' : 'pushState'](null, '', to);
  window.dispatchEvent(new Event('route'));
}
export function useRoute() {
  const [p, set] = useState(here);
  useEffect(() => {
    let last = here();
    const f = () => { last = here(); set(last); window.scrollTo(0, 0); };
    const back = () => {
      if (unsaved.on && !confirm('You have changes that are not saved. Leave without saving?')) { history.pushState(null, '', last); return; }
      unsaved.on = false; f();
    };
    window.addEventListener('route', f); window.addEventListener('popstate', back);
    return () => { window.removeEventListener('route', f); window.removeEventListener('popstate', back); };
  }, []);
  const u = new URL(p, location.origin);
  return { path: u.pathname, q: u.searchParams, key: p };
}
export function A({ to, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a href={to} {...rest} onClick={(e) => { rest.onClick?.(e); if (e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return; e.preventDefault(); nav(to); }} />;
}

// Lists that were open before show at once while the newest are fetched. Only pages that show and never edit what they load belong here.
const KEEP = /^(dashboard|orders\?|invoices(\?|$)|payments(\?|$)|expenses$|customers\/balances$|suppliers\/balances$)/;
const kept = new Map<string, { data: unknown; at: number }>();
window.addEventListener('signed-out', () => kept.clear());
const old = (path: string | null) => { const k = path !== null && kept.get(path); return k && k.at > saved.at && Date.now() - k.at < 30 * 60e3 ? k.data : undefined; };

export function useLoad<T = any>(path: string | null) {
  const [s, set] = useState<{ data?: T; error?: string; path?: string }>(() => { const data = old(path) as T | undefined; return data === undefined ? {} : { data, path: path! }; });
  const load = useCallback(async () => {
    if (path === null) return;
    const at = Date.now(), had = old(path) as T | undefined;
    if (had !== undefined) set((x) => (x.path === path ? x : { data: had, path }));
    try { const data = await get<T>(path); if (KEEP.test(path)) kept.set(path, { data, at }); set({ data, path }); } catch (e) { set({ error: (e as Error).message, path }); }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { data: s.path === path ? s.data : undefined, error: s.path === path ? s.error : undefined, reload: load, set: (data: T) => set({ data, path: path ?? undefined }) };
}
/** A list that opens with the newest records and fetches the older ones only when somebody looks for them. */
export function useList<T = any>(path: string, older: boolean, first = 300) {
  const [more, setMore] = useState(false); if (older && !more) setMore(true);
  const base = useLoad<T[]>(path), full = useLoad<T[]>(more ? path + (path.includes('?') ? '&' : '?') + 'all=1' : null), l = more && full.data ? full : base;
  return { ...l, error: l.error ?? (more ? full.error : undefined), older: !more && (base.data?.length ?? 0) >= first ? <p style={{ padding: 14 }}><button className="btn" onClick={() => setMore(true)}>Show older ones</button></p> : more && !full.data && !full.error ? <p className="muted" style={{ padding: 14 }}>Loading older ones</p> : null };
}
export function Loading({ of, children }: { of: { data?: unknown; error?: string; reload: () => void }; children: () => ReactNode }) {
  if (of.error) return <div className="empty"><p>{of.error}</p><button className="btn" onClick={of.reload}>Try again</button></div>;
  if (of.data === undefined) return <div className="empty muted">Loading</div>;
  return <>{children()}</>;
}
