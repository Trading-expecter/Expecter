// Utilidades de formato y DOM. Todo el texto visible está en español.
export const SYMBOLS = {
  XAUUSD: { name: 'Oro', digits: 2, say: 'oro' }, XAGUSD: { name: 'Plata', digits: 3, say: 'plata' },
  EURUSD: { name: 'Euro / Dólar', digits: 5, say: 'euro dólar' }, BTCUSD: { name: 'Bitcoin', digits: 2, say: 'bitcoin' },
};
export const TF_LABEL = { '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '4h': 'H4', '1d': 'D1' };
export const TF_SEC = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 };
export const digits = (sym) => (SYMBOLS[sym] ? SYMBOLS[sym].digits : 2);

/** Crea un elemento. Los hijos de texto se insertan como texto (nunca como HTML). */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };

const ICONS = {
  panel: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  book: '<path d="M4 4h12a3 3 0 013 3v13H7a3 3 0 01-3-3z"/><path d="M8 8h7M8 12h7"/>',
  pulse: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>',
};
export function icon(name) {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  return t.content.firstChild;
}

export const nf = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const fp = (v, sym) => nf(v, digits(sym));
export const pct = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : `${+v >= 0 ? '+' : ''}${(+v).toFixed(d)}%`);
export const pctu = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : `${(+v).toFixed(d).replace('.', ',')}%`);
export const rr = (v) => (v == null || !Number.isFinite(+v) ? '—' : `${+v >= 0 ? '+' : ''}${(+v).toFixed(2)}R`);
const p2 = (n) => String(n).padStart(2, '0');
export function utc(ts) { if (ts == null) return '—'; const d = new Date(ts * 1000); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`; }
export function dt(ts) { if (ts == null) return '—'; const d = new Date(ts * 1000); return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${utc(ts)}`; }
export function mmss(sec) { const s = Math.max(0, Math.ceil(sec)); return s >= 3600 ? `${Math.floor(s / 3600)}h ${p2(Math.floor((s % 3600) / 60))}m` : `${p2(Math.floor(s / 60))}:${p2(s % 60)}`; }
export const dirText = (d) => (d > 0 ? 'COMPRA' : d < 0 ? 'VENTA' : 'NO OPERAR');
export const dirClass = (d) => (d > 0 ? 'up' : d < 0 ? 'down' : 'muted');
export const trendText = (t) => (t > 0 ? 'Alcista' : t < 0 ? 'Bajista' : 'Lateral');
export function badge(action) {
  const a = String(action || '');
  return h('span', { class: `badge ${a === 'COMPRA' ? 'buy' : a === 'VENTA' ? 'sell' : 'none'}` }, a || '—');
}
export const kv = (rows) => h('dl', { class: 'kv' }, rows.filter(Boolean).flatMap(([k, v, cls]) => [h('dt', {}, k), h('dd', { class: cls || '' }, v == null ? '—' : v)]));
export function table(cols, rows, { onRow, empty = 'Sin datos' } = {}) {
  if (!rows.length) return h('div', { class: 'empty' }, empty);
  return h('div', { class: 'scroll' }, h('table', { class: 't' },
    h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.right ? 'r' : '' }, c.label)))),
    h('tbody', {}, rows.map((r) => h('tr', { class: onRow ? 'click' : '', onclick: onRow ? () => onRow(r) : null },
      cols.map((c) => h('td', { class: (c.right ? 'r mono ' : '') + (c.cls ? c.cls(r) : '') }, c.get(r))))))));
}
