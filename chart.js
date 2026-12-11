// chart.js — velas en canvas con arrastre, pellizco (Android), rueda (PC), retícula y capas.
import { fmt } from './util.js';
import { ema } from './engine.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const hexA = (hex, a) => {
  const h = String(hex).trim().replace('#', ''), n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const niceStep = (range, target) => {
  const raw = range / Math.max(1, target), mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * mag;
};
const lt = ms => new Date(ms).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', hour12: false });
const ld = ms => new Date(ms).toLocaleDateString('es', { day: '2-digit', month: '2-digit' });
export function indexOfTime(bars, t) {
  let lo = 0, hi = bars.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (bars[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

export class Chart {
  constructor(canvas, { onHover } = {}) {
    this.cv = canvas; this.c = canvas.getContext('2d'); this.onHover = onHover ?? (() => {});
    this.scene = { bars: [], zones: [], lines: [], plan: null, price: null, ema: null };
    this.vis = 90; this.off = 0; this.autoVis = true; this.cross = null; this.hoverIdx = -2;
    this.pointers = new Map(); this.pinch = null; this.dirty = true; this.raf = 0; this.geo = null; this.theme = {};
    this.readTheme(); this.bind();
    this.ro = new ResizeObserver(() => this.invalidate());
    this.ro.observe(canvas.parentElement ?? canvas);
  }

  readTheme() {
    const s = getComputedStyle(document.documentElement), v = (n, d) => s.getPropertyValue(n).trim() || d;
    this.theme = {
      grid: v('--line-soft', '#1b2a31'), text: v('--text', '#e8eef0'), muted: v('--muted', '#8da1ab'), bg: v('--bg', '#0b1418'),
      bull: v('--bull', '#35d6a4'), bear: v('--bear', '#ff6f61'), info: v('--info', '#6ab0ff'), ai: v('--ai', '#e8b64c'),
      ema1: v('--info', '#6ab0ff'), ema2: v('--violet', '#b79cff'),
    };
    this.invalidate();
  }
  setScene(scene) { Object.assign(this.scene, scene); this.invalidate(); }
  reset() { this.off = 0; this.autoVis = true; this.cross = null; this.invalidate(); }
  invalidate() { this.dirty = true; if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; if (this.dirty) this.draw(); }); }
  destroy() { this.ro.disconnect(); cancelAnimationFrame(this.raf); }

  bind() {
    const cv = this.cv, at = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    cv.style.touchAction = 'none';
    cv.addEventListener('pointerdown', e => {
      cv.setPointerCapture?.(e.pointerId);
      const q = at(e); this.pointers.set(e.pointerId, { ...q, x0: q.x, y0: q.y, moved: false });
      if (this.pointers.size === 2) { const [a, b] = [...this.pointers.values()]; this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, vis: this.vis }; this.cross = null; }
    });
    cv.addEventListener('pointermove', e => {
      const p = this.pointers.get(e.pointerId), q = at(e);
      if (!p) { if (e.pointerType === 'mouse') { this.cross = q; this.invalidate(); } return; }
      const dx = q.x - p.x; p.x = q.x; p.y = q.y;
      if (this.pointers.size === 2 && this.pinch) {
        const [a, b] = [...this.pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        this.autoVis = false; this.vis = clamp(Math.round((this.pinch.vis * this.pinch.d) / d), 20, 300);
      } else if (this.pointers.size === 1) {
        if (!p.moved && Math.hypot(q.x - p.x0, q.y - p.y0) < 5) return;
        p.moved = true; this.cross = null; this.off += dx / (this.geo?.bw || 6);
      }
      this.invalidate();
    });
    const end = e => {
      const p = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      if (p && !p.moved && e.type === 'pointerup' && e.pointerType !== 'mouse') {
        const q = at(e); this.cross = this.cross && Math.abs(this.cross.x - q.x) < 14 ? null : q; this.invalidate();
      }
    };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !this.pointers.size) { this.cross = null; this.invalidate(); } });
    cv.addEventListener('wheel', e => {
      e.preventDefault();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.off += e.deltaX / (this.geo?.bw || 6);
      else { this.autoVis = false; this.vis = clamp(Math.round(this.vis * (e.deltaY > 0 ? 1.12 : 0.89)), 20, 300); }
      this.invalidate();
    }, { passive: false });
    cv.addEventListener('dblclick', () => this.reset());
  }

  draw() {
    this.dirty = false;
    const cv = this.cv, dpr = Math.min(globalThis.devicePixelRatio || 1, 3), W = Math.max(60, cv.clientWidth), H = Math.max(60, cv.clientHeight);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const c = this.c, T = this.theme, { bars, zones, lines, plan, price } = this.scene, n = bars.length;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const axisW = W < 520 ? 54 : 62, axisH = 22, top = 8, plotW = W - axisW, plotH = H - axisH - top;
    c.font = '500 11px Barlow, system-ui, sans-serif'; c.textBaseline = 'middle';
    if (n < 2) { c.fillStyle = T.muted; c.textAlign = 'center'; c.fillText('Cargando velas…', plotW / 2, H / 2); return; }

    if (this.autoVis) this.vis = clamp(Math.round(plotW / 6.5), 30, 160);
    const slots = this.vis, pad = 6;
    this.off = clamp(this.off, 0, Math.max(0, n - 20));
    const end = n - 1 - this.off, first = end + pad - slots + 1, bw = plotW / slots;
    const lo = Math.max(0, Math.floor(first)), hi = Math.min(n - 1, end), X = i => (i - first + 0.5) * bw;
    let pmin = Infinity, pmax = -Infinity;
    for (let i = lo; i <= hi; i++) { pmin = Math.min(pmin, bars[i].l); pmax = Math.max(pmax, bars[i].h); }
    if (!Number.isFinite(pmin)) return;
    const span = pmax - pmin || 1;
    if (plan && plan.status !== 'CLOSED') for (const v of [plan.entry, plan.sl, plan.tp]) if (Number.isFinite(v) && v > pmin - span * 1.5 && v < pmax + span * 1.5) { pmin = Math.min(pmin, v); pmax = Math.max(pmax, v); }
    const padP = (pmax - pmin) * 0.07 || 0.5; pmin -= padP; pmax += padP;
    const Y = p => top + ((pmax - p) / (pmax - pmin)) * plotH;
    this.geo = { W, H, axisW, axisH, top, plotW, plotH, bw, first, lo, hi, X, Y, pmin, pmax };

    // cuadrícula + eje de precios
    const step = niceStep(pmax - pmin, plotH / 48), dec = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
    c.lineWidth = 1; c.textAlign = 'left';
    for (let k = Math.ceil(pmin / step); k * step <= pmax; k++) {
      const p = k * step, y = Math.round(Y(p)) + 0.5;
      c.strokeStyle = T.grid; c.beginPath(); c.moveTo(0, y); c.lineTo(plotW, y); c.stroke();
      c.fillStyle = T.muted; c.fillText(fmt(p, dec), plotW + 6, y);
    }
    // eje de tiempo
    const every = [1, 2, 3, 4, 6, 8, 12, 16, 24, 36, 48, 72, 96].find(v => v >= 78 / bw) ?? 96;
    c.textAlign = 'center';
    for (let i = lo; i <= hi; i++) {
      if (i % every) continue;
      const x = Math.round(X(i)) + 0.5, newDay = i > 0 && ld(bars[i].t) !== ld(bars[i - 1].t);
      c.strokeStyle = T.grid; c.beginPath(); c.moveTo(x, top); c.lineTo(x, top + plotH); c.stroke();
      c.fillStyle = newDay ? T.text : T.muted; c.fillText(newDay ? ld(bars[i].t) : lt(bars[i].t), x, H - axisH / 2);
    }

    c.save(); c.beginPath(); c.rect(0, 0, plotW, top + plotH); c.clip();
    // zonas (FVG / OB / dibujos de la IA)
    for (const z of zones) {
      if (z.top < pmin || z.bottom > pmax) continue;
      const col = T[z.tone] ?? T.ai, i0 = z.t ? indexOfTime(bars, z.t) : -1, x0 = i0 < 0 || i0 < first ? 0 : X(i0) - bw / 2;
      const y1 = Y(Math.min(z.top, pmax)), y2 = Y(Math.max(z.bottom, pmin));
      c.fillStyle = hexA(col, z.kind === 'ai' ? 0.15 : 0.1); c.fillRect(x0, y1, plotW - x0, y2 - y1);
      c.strokeStyle = hexA(col, z.kind === 'ai' ? 0.8 : 0.5); c.setLineDash([]);
      c.beginPath(); c.moveTo(x0, y1 + 0.5); c.lineTo(plotW, y1 + 0.5); c.moveTo(x0, y2 - 0.5); c.lineTo(plotW, y2 - 0.5); c.stroke();
      if (z.label && y2 - y1 > 11) { c.fillStyle = hexA(col, 0.95); c.textAlign = 'right'; c.fillText(z.label, plotW - 8, y1 + 8); }
    }
    // líneas de nivel
    const usedY = [];
    for (const l of [...lines].sort((a, b) => (a.kind === 'ai' ? 0 : 1) - (b.kind === 'ai' ? 0 : 1))) {
      if (l.price < pmin || l.price > pmax) continue;
      const y = Math.round(Y(l.price)) + 0.5, col = T[l.tone] ?? T.ai;
      c.strokeStyle = hexA(col, l.kind === 'ai' ? 0.9 : 0.5); c.lineWidth = l.kind === 'ai' ? 1.4 : 1; c.setLineDash(l.dash ? [5, 4] : []);
      c.beginPath(); c.moveTo(0, y); c.lineTo(plotW, y); c.stroke(); c.setLineDash([]); c.lineWidth = 1;
      if (l.label && !usedY.some(u => Math.abs(u - y) < 12)) { usedY.push(y); c.fillStyle = hexA(col, 0.95); c.textAlign = 'left'; c.fillText(`${l.label} ${fmt(l.price, 2)}`, 5, y - 7); }
    }
    // EMAs
    if (this.scene.ema) {
      const closes = bars.map(b => b.c);
      for (const [k, col] of [['fast', T.ema1], ['slow', T.ema2]]) {
        const s = ema(closes, this.scene.ema[k]);
        c.strokeStyle = hexA(col, 0.9); c.lineWidth = 1.3; c.beginPath();
        let started = false;
        for (let i = lo; i <= hi; i++) { if (s[i] === null) continue; if (started) c.lineTo(X(i), Y(s[i])); else { c.moveTo(X(i), Y(s[i])); started = true; } }
        c.stroke(); c.lineWidth = 1;
      }
    }
    // velas
    const bodyW = Math.max(1, Math.min(bw * 0.7, 14));
    for (let i = lo; i <= hi; i++) {
      const b = bars[i], x = X(i), col = b.c >= b.o ? T.bull : T.bear;
      c.fillStyle = col; c.fillRect(Math.round(x) - 0.5, Y(b.h), 1, Math.max(1, Y(b.l) - Y(b.h)));
      const yt = Y(Math.max(b.o, b.c)), yb = Y(Math.min(b.o, b.c));
      c.fillRect(Math.round(x - bodyW / 2), yt, Math.round(bodyW), Math.max(1, yb - yt));
    }
    // plan (entrada / SL / TP)
    const tags = [];
    if (plan && plan.status !== 'CLOSED') {
      const since = indexOfTime(bars, plan.since ?? bars[n - 1].t), x0 = since < 0 || since < first ? 0 : Math.max(0, X(since));
      const ye = Y(plan.entry), ys = Y(plan.sl), yt = Y(plan.tp);
      c.fillStyle = hexA(T.bull, 0.08); c.fillRect(x0, Math.min(ye, yt), plotW - x0, Math.abs(yt - ye));
      c.fillStyle = hexA(T.bear, 0.08); c.fillRect(x0, Math.min(ye, ys), plotW - x0, Math.abs(ys - ye));
      for (const [p, col, name, dash] of [[plan.tp, T.bull, 'TP', false], [plan.sl, T.bear, 'SL', false], [plan.entry, T.text, plan.status === 'PENDING' ? 'Orden' : 'Entrada', true]]) {
        const y = Math.round(Y(p)) + 0.5;
        c.strokeStyle = hexA(col, 0.9); c.setLineDash(dash ? [6, 4] : []); c.beginPath(); c.moveTo(x0, y); c.lineTo(plotW, y); c.stroke(); c.setLineDash([]);
        tags.push({ y, col, name, p });
      }
    }
    c.restore();

    // etiquetas de plan sobre el borde derecho del área de velas
    for (const t of tags) {
      const label = `${t.name} ${fmt(t.p, 2)}`, w = c.measureText(label).width + 10;
      c.fillStyle = hexA(T.bg, 0.92); c.fillRect(plotW - w - 3, t.y - 8, w, 16);
      c.strokeStyle = hexA(t.col, 0.9); c.strokeRect(plotW - w - 2.5, t.y - 7.5, w - 1, 15);
      c.fillStyle = t.col; c.textAlign = 'left'; c.fillText(label, plotW - w + 2, t.y);
    }

    // último precio
    if (Number.isFinite(price) && price >= pmin && price <= pmax) {
      const y = Math.round(Y(price)) + 0.5, up = bars[n - 1].c >= bars[n - 1].o, col = up ? T.bull : T.bear;
      c.strokeStyle = hexA(col, 0.7); c.setLineDash([2, 3]); c.beginPath(); c.moveTo(0, y); c.lineTo(plotW, y); c.stroke(); c.setLineDash([]);
      c.fillStyle = col; c.fillRect(plotW, y - 8, axisW - 1, 16);
      c.fillStyle = T.bg; c.textAlign = 'left'; c.fillText(fmt(price, 2), plotW + 4, y);
    }

    // retícula
    let hover = null;
    if (this.cross && this.cross.x >= 0 && this.cross.x <= plotW && this.cross.y >= top && this.cross.y <= top + plotH) {
      const idx = clamp(Math.round(this.cross.x / bw + first - 0.5), lo, hi), x = Math.round(X(idx)) + 0.5, y = Math.round(this.cross.y) + 0.5, p = pmax - ((this.cross.y - top) / plotH) * (pmax - pmin);
      hover = bars[idx];
      c.strokeStyle = hexA(T.text, 0.45); c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(x, top); c.lineTo(x, top + plotH); c.moveTo(0, y); c.lineTo(plotW, y); c.stroke(); c.setLineDash([]);
      c.fillStyle = T.text; c.fillRect(plotW, y - 8, axisW - 1, 16); c.fillStyle = T.bg; c.textAlign = 'left'; c.fillText(fmt(p, 2), plotW + 4, y);
      const tl = `${ld(hover.t)} ${lt(hover.t)}`, tw = c.measureText(tl).width + 12, tx = clamp(x - tw / 2, 0, plotW - tw);
      c.fillStyle = T.text; c.fillRect(tx, top + plotH + 3, tw, 16); c.fillStyle = T.bg; c.textAlign = 'center'; c.fillText(tl, tx + tw / 2, top + plotH + 11);
    }
    const key = hover ? hover.t : -1;
    if (key !== this.hoverIdx) { this.hoverIdx = key; this.onHover(hover); }
  }
}
