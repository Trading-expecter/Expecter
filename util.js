// util.js — helpers sin dependencias (funcionan en navegador y en Node para las pruebas).

export const num = v => {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return Number.isFinite(n) ? n : null;
};
export const pos = v => { const n = num(v); return n !== null && n > 0 ? n : null; };
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const round = (v, d = 2) => { const k = 10 ** d; return Math.round(v * k) / k; };
export const fmt = (v, d = 2) => {
  const n = num(v);
  return n === null ? '—' : n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
};
export const sgn = (v, d = 2) => { const n = num(v); return n === null ? '—' : `${n > 0 ? '+' : ''}${fmt(n, d)}`; };
export const pad2 = n => String(n).padStart(2, '0');
export const hm = ms => { const d = new Date(ms); return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`; };
export const md = ms => { const d = new Date(ms); return `${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; };
export const clock = (ms, secs = true) => new Date(ms).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', ...(secs ? { second: '2-digit' } : {}), hour12: false });
export const stamp = ms => new Date(ms).toLocaleString('es', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
export const ago = ms => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `hace ${s} s`;
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  return `hace ${Math.round(s / 3600)} h`;
};
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const text = (v, max) => typeof v === 'string' ? v.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max) : '';

export const store = {
  get(key, fallback = null) {
    try { const v = globalThis.localStorage?.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { globalThis.localStorage?.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  },
  del(key) { try { globalThis.localStorage?.removeItem(key); } catch { /* sin almacenamiento */ } },
};
