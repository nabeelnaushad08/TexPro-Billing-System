import { useEffect, useRef, useState } from 'react';
import type { Map as LMap, Marker } from 'leaflet';
import { type Point, type Where, canFind, directionsUrl, embedUrl, isShortLink, readPlace, round, viewUrl } from '../shared/place';
import { post } from './api';
import { useStore } from './store';
import { Do, Icon } from './ui';

const SRI_LANKA: [number, number] = [7.87, 80.77];
export interface Stop extends Point { label: string; color?: string; onClick?: () => void }

/** The map is loaded only when one is on the screen, so it never slows down the other pages. */
function useMap(at: Point | null, height: number) {
  const box = useRef<HTMLDivElement>(null), [m, setM] = useState<{ L: typeof import('leaflet'); map: LMap } | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    let map: LMap | undefined, gone = false;
    Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([mod]) => {
      if (gone || !box.current) return;
      const L = ((mod as any).default ?? mod) as typeof import('leaflet');
      map = L.map(box.current, { scrollWheelZoom: false }).setView(at ? [at.lat, at.lng] : SRI_LANKA, at ? 16 : 7);
      map.attributionControl.setPrefix(false);
      // The map pictures come from OpenStreetMap, which asks to be told which site is using them and to be named on the map.
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin', attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }).addTo(map);
      setM({ L, map });
    }, () => setFailed(true));
    return () => { gone = true; map?.remove(); };
  }, []);
  return { m, view: failed ? <p className="note">The map could not be loaded. Check the internet connection.</p> : <div ref={box} className="map" style={{ height }} /> };
}
const pinIcon = (L: typeof import('leaflet'), color = 'var(--red)', text = '') => {
  const el = document.createElement('div');
  el.className = 'pin'; el.style.background = color;
  const s = document.createElement('span'); s.textContent = text; el.append(s);
  return L.divIcon({ html: el, className: '', iconSize: [30, 30], iconAnchor: [15, 36] });
};

/** Choosing an exact place: paste a location, stand there and press the button, or tap the map. */
export function PlacePicker({ v, set, address, place }: { v: Point | null; set: (p: Point | null) => void; address?: string; place?: string }) {
  const { toast } = useStore(), { m, view } = useMap(v, 260), pin = useRef<Marker | null>(null), [text, setText] = useState(''), put = useRef(set);
  put.current = set;
  const lat = v?.lat, lng = v?.lng;
  useEffect(() => { m?.map.on('click', (e) => put.current({ lat: round(e.latlng.lat), lng: round(e.latlng.wrap().lng) })); }, [m]);
  useEffect(() => {
    if (!m) return;
    if (lat === undefined || lng === undefined) { pin.current?.remove(); pin.current = null; return; }
    if (!pin.current) { pin.current = m.L.marker([lat, lng], { draggable: true, icon: pinIcon(m.L), title: 'Drag to the exact place' }).addTo(m.map); pin.current.on('dragend', () => { const p = pin.current!.getLatLng(); put.current({ lat: round(p.lat), lng: round(p.lng) }); }); }
    else pin.current.setLatLng([lat, lng]);
    if (!m.map.getBounds().contains([lat, lng]) || m.map.getZoom() < 14) m.map.setView([lat, lng], 16);
  }, [m, lat, lng]);
  const use = async (t: string) => {
    const p = readPlace(t) ?? (isShortLink(t) ? await post<Point>('place', { link: t.trim() }) : null);
    if (!p) throw new Error('That is not a location. In Google Maps or WhatsApp, share the place and paste the link here.');
    set(p); setText('');
  };
  return <div className="stack" style={{ gap: 8 }}>
    <div className="row" style={{ flexWrap: 'nowrap' }}>
      <input className="in" aria-label="Paste a location" placeholder="Paste a Google Maps or WhatsApp location" value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); use(text).catch((x) => toast(x.message, true)); } }}
        onPaste={(e) => { const t = e.clipboardData.getData('text'); if (readPlace(t) || isShortLink(t)) { e.preventDefault(); setText(t); use(t).catch((x) => toast(x.message, true)); } }} />
      <Do act={() => use(text)} disabled={!text.trim()}>Find</Do>
    </div>
    {view}
    <div className="row">
      <Do className="btn sm" act={async () => { const p = await here(true); if (p) set(p); }}><Icon n="pin" />I am there now</Do>
      {!v && address?.trim() && <a className="btn sm" href={viewUrl({ lat: null, lng: null, address, place })} target="_blank" rel="noopener">Look for the address in Google Maps</a>}
      {v ? <><span className="muted small">{v.lat}, {v.lng}</span><button type="button" className="link" onClick={() => set(null)}>Remove the place</button></> : <span className="muted small">Or tap the map where the shop is.</span>}
    </div>
  </div>;
}

/** Where this device is. Without "must", a refusal or a slow answer simply gives nothing. */
export const here = (must = false) => new Promise<Point | null>((ok, no) => {
  const fail = () => (must ? no(new Error('This device did not give its location. Allow location for this site, then try again.')) : ok(null));
  if (!navigator.geolocation) return fail();
  navigator.geolocation.getCurrentPosition((p) => ok({ lat: round(p.coords.latitude), lng: round(p.coords.longitude) }), fail, { enableHighAccuracy: true, timeout: must ? 15000 : 5000, maximumAge: must ? 0 : 60000 });
});

/** One place to look at. Uses Google's own map when the owner has added a key, and the free map otherwise. */
export function PlaceMap({ w, height = 240 }: { w: Where; height?: number }) {
  const { boot } = useStore(), key = boot.maps?.key;
  if (key && canFind(w)) return <iframe className="map" style={{ height }} title="Map" loading="lazy" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" src={embedUrl(key, w)} />;
  if (w.lat === null || w.lng === null) return null;
  return <StopsMap key={`${w.lat},${w.lng}`} stops={[{ lat: w.lat, lng: w.lng, label: w.place ?? '' }]} height={height} />;
}
export function StopsMap({ stops, height = 300 }: { stops: Stop[]; height?: number }) {
  const { m, view } = useMap(stops[0] ?? null, height), sig = JSON.stringify(stops);
  useEffect(() => {
    if (!m || !stops.length) return;
    const g = m.L.featureGroup(stops.map((s, i) => { const k = m.L.marker([s.lat, s.lng], { icon: pinIcon(m.L, s.color, stops.length > 1 ? String(i + 1) : ''), title: s.label, alt: s.label }); if (s.onClick) k.on('click', s.onClick); return k; })).addTo(m.map);
    m.map.fitBounds(g.getBounds().pad(0.2), { maxZoom: 16 });
    return () => { g.remove(); };
  }, [m, sig]);
  return view;
}
export const Directions = ({ w, big }: { w: Where; big?: boolean }) => canFind(w) ? <a className={'btn main-btn' + (big ? ' big' : ' sm')} href={directionsUrl(w)} target="_blank" rel="noopener"><Icon n="route" />Directions</a> : null;
