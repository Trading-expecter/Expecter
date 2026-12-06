// Administrador de dibujos. SOLO visualiza lo que calcula el backend: ocultar o mostrar nunca afecta a los cálculos.
import { TF_LABEL, dt, fp } from './format.js';

export const CATS = [
  { id: 'structure', label: 'Estructura', kinds: [['SWINGS', 'Swings HH/HL/LH/LL'], ['BOS', 'BOS'], ['CHOCH', 'CHoCH'], ['MSS', 'MSS'], ['WICK_BREAK', 'Rupturas por mecha'], ['RANGE', 'Rangos']] },
  { id: 'liquidity', label: 'Liquidez', kinds: [['LEVELS', 'BSL / SSL / EQH / EQL'], ['SWEEP', 'Sweeps'], ['INDUCEMENT', 'Inducement']] },
  { id: 'smc', label: 'SMC', kinds: [['OB', 'Order Blocks'], ['FVG', 'FVG / Imbalances'], ['BREAKER', 'Breakers'], ['PD', 'Premium / Discount / EQ'], ['OTE', 'OTE']] },
  { id: 'signals', label: 'Señales (entrada / SL / TP)', kinds: [] },
  { id: 'manual', label: 'Manuales', kinds: [] },
];
const DEFAULT = { cats: { structure: true, liquidity: true, smc: true, signals: true, manual: true }, kinds: {}, provisional: true, htf: true, history: false, labels: true, ctxTfs: ['1h', '4h'] };
const KEY = 'qi.draw';
export function loadPrefs() { try { return { ...DEFAULT, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { return { ...DEFAULT }; } }
export function savePrefs(p) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* sin almacenamiento */ } }

const SWING = new Set(['SH', 'SL', 'HH', 'HL', 'LH', 'LL', 'EQH', 'EQL']);
const HIST = new Set(['invalidated', 'filled', 'taken', 'swept', 'failed_break', 'mitigated']);
export const KIND_ES = { OB: 'Order Block', FVG: 'Fair Value Gap (imbalance)', BREAKER: 'Breaker Block', BSL: 'Liquidez compradora (BSL)', SSL: 'Liquidez vendedora (SSL)',
  EQH: 'Máximos iguales (EQH)', EQL: 'Mínimos iguales (EQL)', BOS: 'Ruptura de estructura (BOS)', CHOCH: 'Cambio de carácter (CHoCH)', MSS: 'Cambio de estructura (MSS)',
  SWEEP_BSL: 'Barrido de liquidez compradora', SWEEP_SSL: 'Barrido de liquidez vendedora', INDUCEMENT: 'Inducement', PREMIUM: 'Zona Premium', DISCOUNT: 'Zona Discount',
  EQ: 'Equilibrio (50 %)', OTE: 'Zona OTE (62–79 %)', RANGE: 'Rango', WICK_BREAK: 'Ruptura solo por mecha', HH: 'Máximo más alto (HH)', HL: 'Mínimo más alto (HL)',
  LH: 'Máximo más bajo (LH)', LL: 'Mínimo más bajo (LL)', SH: 'Swing alto', SL: 'Swing bajo', PLAN_ENTRY: 'Entrada', PLAN_SL: 'Stop Loss', PLAN_TP: 'Take Profit',
  M_HLINE: 'Línea horizontal', M_TREND: 'Línea de tendencia', M_RECT: 'Rectángulo', M_FIB: 'Fibonacci' };
export const STATE_ES = { fresh: 'sin tocar', tested: 'testeada', filled: 'rellena', invalidated: 'invalidada', swept: 'barrida', resting: 'vigente', taken: 'superada',
  failed_break: 'ruptura fallida', testing: 'en prueba', confirmed: 'confirmada', provisional: 'PROVISIONAL' };

export function groupOf(o) {
  if (o.origin === 'manual') return ['manual', 'manual'];
  if (o.kind.startsWith('PLAN_')) return ['signals', 'plan'];
  if (o.engine === 'estructura') return ['structure', SWING.has(o.kind) ? 'SWINGS' : o.kind];
  if (o.engine === 'liquidez') return ['liquidity', ['BSL', 'SSL', 'EQH', 'EQL'].includes(o.kind) ? 'LEVELS' : o.kind.startsWith('SWEEP') ? 'SWEEP' : o.kind];
  if (o.engine === 'smc') return ['smc', ['PREMIUM', 'DISCOUNT', 'EQ'].includes(o.kind) ? 'PD' : o.kind];
  return ['other', o.kind];
}
/** Filtra por preferencias y elimina duplicados visuales (mismo tipo, mismo sitio; se prefiere la escala externa). */
export function prepare(objs, prefs) {
  const seen = new Map();
  for (const o of objs) {
    const [cat, grp] = groupOf(o);
    if (prefs.cats[cat] === false || prefs.kinds[grp] === false) continue;
    if (!prefs.provisional && o.state === 'provisional') continue;
    if (!prefs.history && HIST.has(o.state) && !o.kind.startsWith('SWEEP') && o.kind !== 'INDUCEMENT') continue;
    const key = [o.kind, o.t0, o.t1, o._htf || '', (+o.p_hi).toFixed(6), (+o.p_lo).toFixed(6)].join('|');
    const prev = seen.get(key);
    if (!prev || (o.meta && o.meta.scale === 'external')) seen.set(key, o);
  }
  return [...seen.values()];
}

const C = { bull: [37, 198, 133], bear: [240, 72, 95], neu: [122, 138, 166], info: [74, 163, 255], warn: [245, 185, 66] };
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const colorOf = (o) => (o.direction > 0 ? C.bull : o.direction < 0 ? C.bear : C.neu);

/** Dibuja y devuelve las cajas de colisión (para el tooltip). H = {x,y,L,R,T,B,firstT,lastT,labels} */
export function render(ctx, objs, H) {
  const hits = [];
  const X = (t) => { if (t == null) return null; if (t < H.firstT) return H.L; if (t > H.lastT + H.barSec * 2) return null; return H.x(t); };
  ctx.font = '10.5px "IBM Plex Mono", ui-monospace, monospace'; ctx.textBaseline = 'middle';
  const text = (s, x, y, col, align = 'left') => { ctx.fillStyle = col; ctx.textAlign = align; ctx.fillText(s, x, y); };
  const order = { RANGE: 0, PREMIUM: 1, DISCOUNT: 1, OTE: 2, FVG: 3, OB: 4, BREAKER: 4 };
  for (const o of [...objs].sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9))) {
    const col = colorOf(o); const prov = o.state === 'provisional'; const htf = !!o._htf; const k = o.kind;
    const y1 = H.y(o.p_hi), y2 = H.y(o.p_lo); if (y1 == null || y2 == null) continue;
    let x0 = X(o.t0); if (x0 == null) continue; x0 = Math.max(x0, H.L);
    let x1 = o.t1 ? X(o.t1) : H.R; if (x1 == null) x1 = H.R;
    if (x1 < H.L || x0 > H.R) continue;
    const tag = (htf ? `${TF_LABEL[o.tf] || o.tf} ` : '') + (o.label || k) + (prov ? ' (prov.)' : '');
    ctx.setLineDash(prov ? [5, 4] : htf ? [2, 3] : []); ctx.lineWidth = 1;
    if (['OB', 'FVG', 'BREAKER', 'PREMIUM', 'DISCOUNT', 'OTE', 'RANGE'].includes(k)) {
      const top = Math.min(y1, y2), hgt = Math.max(Math.abs(y2 - y1), 1.5);
      const a = { OB: 0.2, FVG: 0.13, BREAKER: 0.14, PREMIUM: 0.05, DISCOUNT: 0.05, OTE: 0.13, RANGE: 0.05 }[k];
      const c = k === 'OTE' ? C.warn : k === 'RANGE' ? C.neu : col;
      ctx.fillStyle = rgba(c, a * (htf ? 0.7 : 1)); ctx.fillRect(x0, top, x1 - x0, hgt);
      if (!['PREMIUM', 'DISCOUNT'].includes(k)) { ctx.strokeStyle = rgba(c, k === 'OB' ? 0.9 : 0.55); ctx.strokeRect(x0 + 0.5, top + 0.5, x1 - x0, hgt); }
      if (H.labels && hgt > 9) text(tag + (k === 'FVG' && o.meta && o.meta.fill ? ` ${Math.round(o.meta.fill * 100)}%` : ''), x0 + 4, top + 8, rgba(c, 0.95));
      hits.push({ o, x0, y0: top, x1, y1: top + hgt });
    } else if (['BSL', 'SSL', 'EQH', 'EQL', 'EQ', 'PLAN_ENTRY', 'PLAN_SL', 'PLAN_TP', 'M_HLINE'].includes(k)) {
      const c = k === 'PLAN_ENTRY' || k === 'M_HLINE' ? C.info : k === 'PLAN_SL' ? C.bear : k === 'PLAN_TP' ? C.bull : k === 'EQ' ? C.neu : (k === 'BSL' || k === 'EQH') ? C.bear : C.bull;
      ctx.strokeStyle = rgba(c, k.startsWith('PLAN') ? 0.95 : 0.7); ctx.lineWidth = k.startsWith('PLAN') ? 1.5 : 1;
      ctx.setLineDash(k === 'EQ' ? [2, 4] : prov || k.startsWith('PLAN') && o.state === 'provisional' ? [5, 4] : k.startsWith('PLAN') ? [] : [7, 4]);
      const xs = k === 'M_HLINE' ? H.L : x0, xe = o.t1 && !k.startsWith('PLAN') ? x1 : H.R;
      ctx.beginPath(); ctx.moveTo(xs, y1); ctx.lineTo(xe, y1); ctx.stroke();
      if (H.labels) text(`${tag} ${fp(o.p_hi, H.symbol)}`, Math.min(xe, H.R) - 4, y1 - 7, rgba(c, 0.95), 'right');
      if (k.startsWith('PLAN') && o._box != null) { const yb = H.y(o._box); if (yb != null) { ctx.fillStyle = rgba(c, 0.08); ctx.fillRect(xs, Math.min(y1, yb), xe - xs, Math.abs(yb - y1)); } }
      hits.push({ o, x0: xs, y0: y1 - 5, x1: xe, y1: y1 + 5 });
    } else if (k === 'BOS' || k === 'CHOCH' || k === 'MSS') {
      ctx.strokeStyle = rgba(col, k === 'MSS' ? 1 : 0.85); ctx.lineWidth = k === 'MSS' ? 2 : 1.2; ctx.setLineDash(k === 'BOS' ? [6, 3] : prov ? [4, 3] : []);
      ctx.beginPath(); ctx.moveTo(x0, y1); ctx.lineTo(x1, y1); ctx.stroke();
      if (H.labels) text(tag, (x0 + x1) / 2, y1 + (o.direction > 0 ? -8 : 9), rgba(col, 0.95), 'center');
      hits.push({ o, x0, y0: y1 - 6, x1, y1: y1 + 6 });
    } else if (k.startsWith('SWEEP') || k === 'INDUCEMENT') {
      const xe = X(o.t1); if (xe == null) continue;
      ctx.setLineDash([]); ctx.fillStyle = rgba(col, 0.95); ctx.beginPath(); ctx.arc(xe, y1, 3.2, 0, Math.PI * 2); ctx.fill();
      if (H.labels) text(k === 'INDUCEMENT' ? 'IDM' : 'Sweep', xe, y1 + (o.direction > 0 ? 12 : -12), rgba(col, 0.9), 'center');
      hits.push({ o, x0: xe - 8, y0: y1 - 8, x1: xe + 8, y1: y1 + 8 });
    } else if (SWING.has(k)) {
      const high = ['HH', 'LH', 'EQH', 'SH'].includes(k);
      if (H.labels) text(k === 'SH' || k === 'SL' ? '•' : k, x0, y1 + (high ? -9 : 10), rgba(col, 0.9), 'center');
      hits.push({ o, x0: x0 - 10, y0: y1 - 14, x1: x0 + 10, y1: y1 + 14 });
    } else if (k === 'WICK_BREAK') {
      const xe = X(o.t1); if (xe == null) continue;
      ctx.setLineDash([]); ctx.strokeStyle = rgba(C.neu, 0.8); ctx.beginPath(); ctx.moveTo(xe - 3, y1 - 3); ctx.lineTo(xe + 3, y1 + 3); ctx.moveTo(xe + 3, y1 - 3); ctx.lineTo(xe - 3, y1 + 3); ctx.stroke();
      hits.push({ o, x0: xe - 6, y0: y1 - 6, x1: xe + 6, y1: y1 + 6 });
    } else if (k === 'M_TREND' || k === 'M_RECT' || k === 'M_FIB') {
      const [a, b] = o.meta.points; const ax = X(a.t) ?? H.L, bx = X(b.t) ?? H.R, ay = H.y(a.p), by = H.y(b.p); if (ay == null || by == null) continue;
      ctx.setLineDash([]); ctx.strokeStyle = rgba(C.info, 0.95); ctx.lineWidth = 1.4;
      if (k === 'M_TREND') { ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); }
      else if (k === 'M_RECT') { ctx.fillStyle = rgba(C.info, 0.1); ctx.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)); ctx.strokeRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)); }
      else {
        const lo = Math.min(a.p, b.p), hi = Math.max(a.p, b.p), xs = Math.min(ax, bx);
        for (const lv of [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]) {
          const price = b.p >= a.p ? hi - (hi - lo) * lv : lo + (hi - lo) * lv; const yy = H.y(price); if (yy == null) continue;
          ctx.strokeStyle = rgba(C.info, lv === 0.5 || lv === 0.618 ? 0.9 : 0.5); ctx.beginPath(); ctx.moveTo(xs, yy); ctx.lineTo(H.R, yy); ctx.stroke();
          text(`${(lv * 100).toFixed(1)}%  ${fp(price, H.symbol)}`, H.R - 4, yy - 6, rgba(C.info, 0.9), 'right');
        }
      }
      hits.push({ o, x0: Math.min(ax, bx) - 4, y0: Math.min(ay, by) - 4, x1: Math.max(ax, bx) + 4, y1: Math.max(ay, by) + 4 });
    }
  }
  ctx.setLineDash([]);
  return hits;
}

export function hitTest(hits, mx, my) {
  const out = hits.filter((h) => mx >= h.x0 && mx <= h.x1 && my >= h.y0 && my <= h.y1);
  return out.slice(-3).map((h) => h.o);
}
export function describe(o, symbol) {
  const rows = [['Motor', o.engine || (o.origin === 'manual' ? 'dibujo manual' : '—')], ['Estado', STATE_ES[o.state] || o.state]];
  if (o.origin !== 'manual' && !o.kind.startsWith('PLAN_')) {
    rows.push(['Temporalidad de origen', TF_LABEL[o.tf] || o.tf], ['Precio', o.p_hi === o.p_lo ? fp(o.p_hi, symbol) : `${fp(o.p_lo, symbol)} – ${fp(o.p_hi, symbol)}`],
      ['Desde', dt(o.t0)], ['Confirmado', o.confirmed_at ? dt(o.confirmed_at) : 'no (provisional)']);
    if (o.rule) rows.push(['Regla', o.rule]);
    if (o.invalidation) rows.push(['Invalidación', o.invalidation]);
    if (o.meta) { const m = Object.entries(o.meta).filter(([k, v]) => !['points', 'idx'].includes(k) && v !== null && typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join(' · '); if (m) rows.push(['Datos', m]); }
  } else if (o.kind.startsWith('PLAN_')) rows.push(['Precio', fp(o.p_hi, symbol)], ['Origen', 'señal activa']);
  return { title: KIND_ES[o.kind] || o.kind, rows };
}

// --- dibujos manuales: se guardan por instrumento en el navegador; con deshacer / rehacer ------------------------------
export class ManualStore {
  constructor(symbol) { this.symbol = symbol; this.key = `qi.manual.${symbol}`; this.undo = []; this.redo = []; this.items = this.load(); }
  load() { try { return JSON.parse(localStorage.getItem(this.key)) || []; } catch { return []; } }
  save() { try { localStorage.setItem(this.key, JSON.stringify(this.items)); } catch { /* sin almacenamiento */ } }
  add(type, points) {
    this.undo.push(JSON.stringify(this.items)); this.redo = [];
    this.items.push({ id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, type, points }); this.save();
  }
  undoLast() { if (!this.undo.length) return false; this.redo.push(JSON.stringify(this.items)); this.items = JSON.parse(this.undo.pop()); this.save(); return true; }
  redoLast() { if (!this.redo.length) return false; this.undo.push(JSON.stringify(this.items)); this.items = JSON.parse(this.redo.pop()); this.save(); return true; }
  clearAll() { if (!this.items.length) return; this.undo.push(JSON.stringify(this.items)); this.redo = []; this.items = []; this.save(); }
  objects(tf) {
    return this.items.map((m) => {
      const p = m.points; const kind = { hline: 'M_HLINE', trend: 'M_TREND', rect: 'M_RECT', fib: 'M_FIB' }[m.type];
      return { id: m.id, kind, engine: 'manual', origin: 'manual', symbol: this.symbol, tf, direction: 0, t0: p[0].t, t1: null, p_hi: p[0].p, p_lo: p[0].p,
        state: 'confirmed', rule: 'dibujo manual', confirmed_at: null, label: '', meta: { points: p.length > 1 ? p : [p[0], p[0]] } };
    });
  }
}
