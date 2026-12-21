import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { imageUrl } from '../lib/api';

/** Shared display parts, as the old console drew them (server/console/console.js, removed at the switchover). */
export type Tone = 'alert' | 'pending' | 'active' | 'inactive' | 'issued' | 'code1';
export const Pill = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`pill ${tone}`}>{children}</span>;
export const Plate = ({ plate }: { plate?: string | null }) => <span className="plate">{plate || '—'}</span>;

const pad = (n: number) => String(n).padStart(2, '0');
/** dd/mm/yyyy hh:mm:ss in the browser's time, as the current console shows it. */
export const stamp = (v: number | string | null | undefined) => {
  if (v === null || v === undefined) return '—';
  const d = new Date(v);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
export const clock = (v: number | string) => { const d = new Date(v); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
export const elapsed = (since: number, now = Date.now()) => { const s = Math.max(0, Math.floor((now - since) / 1000)); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };
/** An infringement number in its printed groups. */
export const fmtIN = (n: string) => (n && n.length === 20 ? `${n.slice(0, 5)} ${n.slice(5, 11)} ${n.slice(11, 14)} ${n.slice(14, 18)} ${n.slice(18)}` : n);

export type Fix = { lat: number; lng: number; accuracyM?: number | null; at?: number };
export const Where = ({ l }: { l?: Fix | null }) =>
  l ? <span className="font-mono">{l.lat.toFixed(5)}, {l.lng.toFixed(5)}{l.accuracyM ? ` ±${Math.round(l.accuracyM)} m` : ''}</span> : <>no GPS fix</>;
/** An OpenStreetMap link to a fix. `inherit`: in the colour around it (the alert banners). */
export const MapLink = ({ l, inherit = false }: { l?: Fix | null; inherit?: boolean }) =>
  l ? <a className={`font-semibold underline ${inherit ? '' : 'text-civic-secondary'}`} target="_blank" rel="noopener noreferrer" href={`https://www.openstreetmap.org/?mlat=${l.lat}&mlon=${l.lng}#map=19/${l.lat}/${l.lng}`}>Map</a> : null;

export function Card({ title, children, className = '', testId }: { title?: ReactNode; children: ReactNode; className?: string; testId?: string }) {
  return (
    <section className={`rounded-lg border border-civic-neutral-200 bg-civic-surface p-4 shadow-sm ${className}`} data-testid={testId}>
      {title ? <h2 className="mb-2.5 text-base font-bold">{title}</h2> : null}
      {children}
    </section>
  );
}
export const Muted = ({ children, small = false }: { children: ReactNode; small?: boolean }) => <p className={`text-civic-neutral-600 ${small ? 'text-[13px]' : ''}`}>{children}</p>;

/** A table of rows; "Nothing yet." when empty. */
export function Table({ heads, rows, empty = 'Nothing yet.' }: { heads: ReactNode[]; rows: ReactNode[][]; empty?: string }) {
  if (!rows.length) return <Muted>{empty}</Muted>;
  return (
    <div className="overflow-x-auto">
      <table className="data">
        <thead><tr>{heads.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** An authenticated image (evidence): fetched with the sign-in, shown when it arrives. */
export function AuthImage({ path, caption }: { path: string; caption: string }) {
  const [src, setSrc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let url: string | null = null, off = false;
    void imageUrl(path).then((u) => { url = u; if (!off) setSrc(u); });
    return () => { off = true; if (url) URL.revokeObjectURL(url); };
  }, [path]);
  return (
    <figure>
      {src === undefined ? <div className="text-[13px] text-civic-neutral-600">Loading…</div> : src ? <img src={src} alt={caption} /> : <div className="text-[13px] text-civic-neutral-600">Not uploaded yet</div>}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

/** One short message at a time, bottom right, for four seconds. */
const ToastContext = createContext<(msg: string) => void>(() => undefined);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; id: number } | null>(null);
  const show = useCallback((text: string) => setMsg({ text, id: Date.now() }), []);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 4000); return () => clearTimeout(t); }, [msg]);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {msg ? <div role="status" data-testid="toast" className="pointer-events-none fixed left-1/2 top-16 z-30 w-max max-w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 rounded-lg shadow-lg bg-civic-neutral-900 px-3.5 py-2.5 text-civic-neutral-50">{msg.text}</div> : null}
    </ToastContext.Provider>
  );
}
export const useToast = () => useContext(ToastContext);
