// Places on the map: reading a pasted location, and the links that open Google Maps for directions.
export interface Point { lat: number; lng: number }

const ok = (lat: number, lng: number): Point | null =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0) ? { lat: round(lat), lng: round(lng) } : null;
/** Six decimals is about 10 cm, more than any phone knows. */
export const round = (n: number) => Math.round(n * 1e6) / 1e6;

const N = '(-?\\d{1,3}(?:\\.\\d+)?)';
/** Finds the place in "6.93, 79.85" or in a full Google Maps or WhatsApp location link. The pin comes before the middle of the screen. */
export function readPlace(text: string): Point | null {
  let t = text.trim();
  try { t = decodeURIComponent(t); } catch { /* keep it as typed */ }
  const plain = new RegExp(`^\\(?\\s*${N}\\s*[, ]\\s*${N}\\s*\\)?$`).exec(t);
  if (plain) return ok(+plain[1], +plain[2]);
  if (!/^https?:\/\//i.test(t)) return null;
  const pins = [...t.matchAll(new RegExp(`!3d${N}!4d${N}`, 'g'))], pin = pins[pins.length - 1];
  const m = pin ?? new RegExp(`[?&](?:q|query|destination|daddr|ll)=(?:loc:)?${N},[\\s+]*${N}`).exec(t) ?? new RegExp(`/(?:search|place|dir)/(?:.*/)?${N},[\\s+]*${N}(?:[/?]|$)`).exec(t) ?? new RegExp(`@${N},${N}`).exec(t);
  return m ? ok(+m[1], +m[2]) : null;
}
/** Short links hide the place, so the server has to open them first. */
export const isShortLink = (t: string) => /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\/[\w-]+/i.test(t.trim());

export interface Where { lat: number | null; lng: number | null; address: string; place?: string }
const target = (w: Where) => (w.lat !== null && w.lng !== null ? `${w.lat},${w.lng}` : [w.place, w.address.replace(/\s*\n\s*/g, ', ')].filter(Boolean).join(', '));
export const directionsUrl = (w: Where) => `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(target(w))}`;
export const viewUrl = (w: Where) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target(w))}`;
export const canFind = (w: Where) => (w.lat !== null && w.lng !== null) || !!w.address.trim();
/** Google's own map inside the page. Free, but needs a key from the owner's Google account. */
export const embedUrl = (key: string, w: Where) => `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(key)}&q=${encodeURIComponent(target(w))}`;

export const LIVE = ['new', 'assigned', 'accepted', 'on_way', 'arrived'] as const;
export type DeliveryStatus = (typeof LIVE)[number] | 'done' | 'failed' | 'cancelled';
export const isLive = (s: string) => (LIVE as readonly string[]).includes(s);
export type Step = 'accepted' | 'declined' | 'on_way' | 'arrived' | 'done' | 'failed' | 'cancelled' | 'reopened';
/** Which steps make sense next. The person delivering may jump ahead (straight to done) but never backwards. */
export function stepsFrom(s: DeliveryStatus, office: boolean): Step[] {
  const at = LIVE.indexOf(s as any);
  if (at < 0) return office ? ['reopened'] : [];
  const own: Step[] = at === 0 ? [] : [...(s === 'assigned' ? ['accepted', 'declined'] as Step[] : []), ...(at < 3 ? ['on_way'] as Step[] : []), ...(at < 4 ? ['arrived'] as Step[] : []), 'done', 'failed'];
  return office ? [...own, 'cancelled'] : own;
}
/** Date and time in Sri Lanka, as 2026-12-31T14:05. */
export const localNow = (at = Date.now()) => new Date(at + 5.5 * 36e5).toISOString().slice(0, 16);
export const isLate = (d: { status: string; due_date: string | null; due_time: string | null }, now = localNow()) => isLive(d.status) && !!d.due_date && `${d.due_date}T${d.due_time ?? '23:59'}` < now;
export const niceTime = (t: string | null | undefined) => { if (!t) return ''; const h = +t.slice(0, 2); return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`; };

export interface DeliveryItem {
  id: string; kind: 'cheque' | 'cash' | 'return' | 'other'; amount_cents: number | null; cheque_no: string; bank: string; cheque_date: string | null;
  notes: string; by_name: string; at: string; received_at: string | null; received_by: string | null; payment_id: string | null;
}
export interface DeliveryEvent { id: number; at: string; by_name: string; what: string; note: string; lat: number | null; lng: number | null }
export interface Delivery {
  id: string; number: string; kind: 'deliver' | 'collect'; order_id: string | null; order_number?: string | null; customer_id: string | null; supplier_id: string | null;
  place: string; address: string; lat: number | null; lng: number | null; contact: string; phone: string; phone2: string;
  due_date: string | null; due_time: string | null; parcels: string; notes: string; to_collect_cents: number | null;
  works_for: 'company' | 'third' | 'tied'; assignee_id: string | null; carrier_name: string; carrier_phone: string;
  status: DeliveryStatus; received_by: string; result_note: string; done_at: string | null; version: number;
  events?: DeliveryEvent[]; items?: DeliveryItem[]; goods?: string[]; waiting_items?: number;
}
