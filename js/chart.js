// Panel de gráfico: TradingView Lightweight Charts + capa de dibujo propia (canvas) alimentada por los motores del backend.
// El gráfico es PURA visualización: ocultar dibujos o cerrar el panel nunca altera el análisis.
import { api } from './api.js';
import { h, TF_SEC, TF_LABEL, SYMBOLS, fp, digits, clear } from './format.js';
import { prepare, render, hitTest, describe, ManualStore } from './drawings.js';

const LC = () => window.LightweightCharts;
const COL = { bull: '#25c685', bear: '#f0485f', bg: '#0e1522', grid: '#14203a', text: '#7a8aa6', info: '#4aa3ff' };
const ALIGNED = new Set(['1m', '5m', '15m', '30m', '1h']);      // 4h/1d dependen del servidor del bróker: las abre REST
const HTF_KINDS = new Set(['OB', 'FVG', 'BSL', 'SSL', 'EQH', 'EQL']);
const HIST = new Set(['invalidated', 'filled', 'taken', 'swept', 'failed_break']);

export function heikin(data) {
  const out = []; let po = null, pc = null;
  for (const d of data) {
    const c = (d.o + d.h + d.l + d.c) / 4; const o = po == null ? (d.o + d.c) / 2 : (po + pc) / 2;
    out.push({ t: d.t, o, h: Math.max(d.h, o, c), l: Math.min(d.l, o, c), c }); po = o; pc = c;
  }
  return out;
}

export class ChartPane {
  constructor(host, o) {
    this.o = o; this.symbol = o.symbol; this.tf = o.tf; this.type = o.type || 'candles'; this.prefs = o.prefs;
    this.manual = new ManualStore(this.symbol); this.tool = null; this.pending = null;
    this.data = []; this.forming = null; this.autoObjs = []; this.hits = []; this.alive = true; this.dirty = true; this.sig = ''; this._syncing = false; this.unsubs = [];
    this.root = h('div', { class: 'chartpane' }); this.chartEl = h('div', { class: 'chart', style: 'position:absolute;inset:0' });
    this.canvas = h('canvas', { class: 'ov' }); this.tip = h('div', { class: 'tip', hidden: true }); this.statusEl = h('span', { class: 'muted' }, '');
    this.tfSel = h('select', { 'aria-label': 'Temporalidad', onchange: (e) => this.setTf(e.target.value) },
      (o.tfs || Object.keys(TF_SEC)).map((t) => h('option', { value: t, selected: t === this.tf }, TF_LABEL[t])));
    this.head = h('div', { class: 'panehead' }, h('b', { class: 'mono' }, this.symbol), this.tfSel, this.statusEl);
    this.root.append(this.chartEl, this.canvas, this.tip, this.head); host.append(this.root);
    if (!LC()) { this.statusEl.textContent = ''; this.chartEl.append(h('div', { class: 'empty', style: 'margin:60px 14px' }, 'No se pudo cargar la librería de gráficos (CDN). Compruebe su conexión y recargue.')); this.chart = null; return; }
    this.chart = LC().createChart(this.chartEl, {
      autoSize: true,
      layout: { background: { type: 'solid', color: COL.bg }, textColor: COL.text, fontFamily: '"IBM Plex Mono", ui-monospace, monospace', fontSize: 11 },
      grid: { vertLines: { color: COL.grid }, horzLines: { color: COL.grid } },
      crosshair: { mode: (LC().CrosshairMode && LC().CrosshairMode.Normal) || 0 },
      rightPriceScale: { borderColor: '#1c2a42', scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: '#1c2a42', timeVisible: true, secondsVisible: false, rightOffset: 6 },
    });
    this.buildSeries();
    this.chart.timeScale().subscribeVisibleTimeRangeChange((r) => { this.dirty = true; if (!this._syncing && r && this.o.onRange) this.o.onRange(this, r); });
    this.chart.subscribeCrosshairMove((p) => this.onCrosshair(p));
    this.chart.subscribeClick((p) => this.onClick(p));
    this.unsubs.push(api.on('tick', (m) => this.onTick(m)), api.on('bar', (m) => this.onBar(m)));
    this.loop();
    this.load();
    this.timer = setInterval(() => this.refreshObjects(), 5000);
  }

  // ---- series ---------------------------------------------------------------------------------------------------------
  buildSeries() {
    if (!this.chart) return;
    if (this.series) { try { this.chart.removeSeries(this.series); } catch { /* ya eliminada */ } }
    const L = LC(); const d = digits(this.symbol);
    const pf = { priceFormat: { type: 'price', precision: d, minMove: 1 / 10 ** d } };
    if (this.type === 'line') this.series = this.chart.addSeries(L.LineSeries, { color: COL.info, lineWidth: 2, ...pf });
    else if (this.type === 'area') this.series = this.chart.addSeries(L.AreaSeries, { lineColor: COL.info, topColor: 'rgba(74,163,255,.28)', bottomColor: 'rgba(74,163,255,0)', lineWidth: 2, ...pf });
    else if (this.type === 'bars') this.series = this.chart.addSeries(L.BarSeries, { upColor: COL.bull, downColor: COL.bear, ...pf });
    else this.series = this.chart.addSeries(L.CandlestickSeries, { upColor: COL.bull, downColor: COL.bear, wickUpColor: COL.bull, wickDownColor: COL.bear, borderVisible: false, ...pf });
    this.series.setData(this.seriesData());
    this.dirty = true;
  }
  pt(c, provisional) {
    if (this.type === 'line' || this.type === 'area') return { time: c.t, value: c.c };
    const p = { time: c.t, open: c.o, high: c.h, low: c.l, close: c.c };
    if (provisional) {                                         // vela abierta = provisional: se dibuja translúcida
      const up = c.c >= c.o; const rgba = up ? 'rgba(37,198,133,.5)' : 'rgba(240,72,95,.5)';
      if (this.type === 'bars') p.color = rgba; else { p.color = rgba; p.wickColor = rgba; p.borderColor = rgba; }
    }
    return p;
  }
  seriesData() {
    let rows = this.data.map((c) => ({ ...c }));
    if (this.forming) rows.push({ ...this.forming, _f: true });
    if (this.type === 'ha') { const ha = heikin(rows); rows = ha.map((x, i) => ({ ...x, _f: rows[i]._f })); }
    return rows.map((c) => this.pt(c, c._f));
  }
  async load() {
    this.status('cargando…');
    try {
      const r = await api.get('/api/candles', { symbol: this.symbol, tf: this.tf, limit: 600 });
      this.data = r.candles.map((c) => ({ t: c.t, o: c.o, h: c.h, l: c.l, c: c.c }));
      this.forming = r.forming ? { t: r.forming.t, o: r.forming.o, h: r.forming.h, l: r.forming.l, c: r.forming.c } : null;
      this.series.setData(this.seriesData());
      const n = this.data.length + (this.forming ? 1 : 0);
      this.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 130), to: n + 6 });
      this.status(this.data.length ? 'precio medio BiQuote · vela abierta provisional' : 'sin velas todavía');
    } catch (e) { this.status(e.message, true); }
    api.subscribe(this.symbol, this.tf); this.subscribed = [this.symbol, this.tf];
    await this.refreshObjects();
  }
  status(t, bad) { this.statusEl.textContent = t; this.statusEl.className = bad ? 'down' : 'muted'; }

  // ---- tiempo real ------------------------------------------------------------------------------------------------------
  onTick(m) {
    if (!this.chart || m.symbol !== this.symbol) return;
    const tfs = TF_SEC[this.tf]; const lastClosed = this.data.length ? this.data[this.data.length - 1].t : 0;
    const t0 = ALIGNED.has(this.tf) ? Math.floor(m.ts / tfs) * tfs : (this.forming ? this.forming.t : 0);
    if (!t0 || t0 <= lastClosed) return;
    const f = this.forming;
    if (!f || t0 > f.t) this.forming = { t: t0, o: m.mid, h: m.mid, l: m.mid, c: m.mid };
    else if (t0 === f.t) { f.h = Math.max(f.h, m.mid); f.l = Math.min(f.l, m.mid); f.c = m.mid; } else return;
    if (this.type === 'ha') this.series.setData(this.seriesData()); else this.series.update(this.pt(this.forming, true));
  }
  onBar(m) {
    if (!this.chart || m.symbol !== this.symbol || m.tf !== this.tf) return;
    const c = m.candle; const last = this.data[this.data.length - 1]; const row = { t: c.t, o: c.o, h: c.h, l: c.l, c: c.c };
    if (last && last.t === c.t) this.data[this.data.length - 1] = row; else if (!last || c.t > last.t) this.data.push(row); else return;
    this.forming = null;
    if (this.type === 'ha') this.series.setData(this.seriesData()); else this.series.update(this.pt(row, false));
    this.refreshObjects();
  }

  // ---- objetos de los motores ---------------------------------------------------------------------------------------
  async refreshObjects() {
    if (!this.alive || !this.chart) return;
    try {
      const r = await api.get('/api/objects', { symbol: this.symbol, tf: this.tf });
      const objs = [...r.objects, ...r.provisional];
      if (this.prefs.htf) {
        for (const ctf of this.prefs.ctxTfs || []) {
          if (!(TF_SEC[ctf] > TF_SEC[this.tf])) continue;
          const q = await api.get('/api/objects', { symbol: this.symbol, tf: ctf });
          objs.push(...q.objects.filter((o) => HTF_KINDS.has(o.kind) && !HIST.has(o.state)).map((o) => ({ ...o, _htf: true, tf: ctf })));
        }
      }
      this.autoObjs = objs; this.dirty = true;
    } catch { /* el estado de conexión ya se muestra en la cabecera */ }
  }
  signalObjs() {
    const out = []; const tfs = TF_SEC[this.tf]; const last = this.data.length ? this.data[this.data.length - 1].t : 0; if (!last) return out;
    for (const s of (this.o.getSignals ? this.o.getSignals() : []).filter((x) => x.symbol === this.symbol)) {
      const entry = s.entry_exec ?? s.ref_exec; if (entry == null) continue;
      const st = s.state === 'pre' ? 'provisional' : 'confirmed'; const base = { symbol: this.symbol, tf: this.tf, engine: 'señales', direction: s.direction, t0: last - 3 * tfs, t1: null, state: st, rule: 'plan de la señal activa', label: '', confirmed_at: null, meta: {} };
      out.push({ ...base, id: `pe${s.id}`, kind: 'PLAN_ENTRY', p_hi: entry, p_lo: entry, label: s.direction > 0 ? 'Compra' : 'Venta' },
        { ...base, id: `ps${s.id}`, kind: 'PLAN_SL', p_hi: s.sl, p_lo: s.sl, _box: entry, label: 'SL' },
        { ...base, id: `pt${s.id}`, kind: 'PLAN_TP', p_hi: s.tp, p_lo: s.tp, _box: entry, label: 'TP' });
    }
    return out;
  }

  // ---- dibujo -------------------------------------------------------------------------------------------------------------
  loop() {
    if (!this.alive) return;
    if (this.chart && !document.hidden) {
      const s = this.signature();
      if (s !== this.sig || this.dirty) { this.sig = s; this.dirty = false; this.draw(); }
    }
    this.raf = requestAnimationFrame(() => this.loop());
  }
  signature() {
    const last = this.data.length ? this.data[this.data.length - 1] : null; if (!last) return `${this.chartEl.clientWidth}x${this.chartEl.clientHeight}`;
    return [this.chart.timeScale().timeToCoordinate(last.t), this.series.priceToCoordinate(last.c), this.series.priceToCoordinate(last.c * 1.01), this.chartEl.clientWidth, this.chartEl.clientHeight].join('|');
  }
  draw() {
    const W = this.chartEl.clientWidth, Ht = this.chartEl.clientHeight; if (!W || !Ht) return;
    const dpr = window.devicePixelRatio || 1;
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(Ht * dpr)) { this.canvas.width = Math.round(W * dpr); this.canvas.height = Math.round(Ht * dpr); }
    const ctx = this.canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, Ht);
    if (!this.data.length) return;
    const ts = this.chart.timeScale(); const ps = this.chart.priceScale('right');
    const psw = (ps && typeof ps.width === 'function' ? ps.width() : 0) || 56; const tsh = (typeof ts.height === 'function' ? ts.height() : 0) || 26;
    const lastT = (this.forming || this.data[this.data.length - 1]).t;
    const H = { x: (t) => ts.timeToCoordinate(t), y: (p) => this.series.priceToCoordinate(p), L: 0, R: W - psw, T: 0, B: Ht - tsh, firstT: this.data[0].t, lastT, barSec: TF_SEC[this.tf], labels: this.prefs.labels, symbol: this.symbol };
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, H.R, H.B); ctx.clip();
    const objs = prepare([...this.autoObjs, ...this.signalObjs(), ...this.manual.objects(this.tf)], this.prefs);
    this.hits = render(ctx, objs, H);
    ctx.restore();
  }
  onCrosshair(p) {
    if (this._syncing) return;
    if (!p || !p.point) { this.tip.hidden = true; if (this.o.onCursor) this.o.onCursor(this, null); return; }
    const objs = hitTest(this.hits, p.point.x, p.point.y);
    if (!objs.length) this.tip.hidden = true;
    else {
      clear(this.tip);
      for (const ob of objs) { const d = describe(ob, this.symbol); this.tip.append(h('b', {}, d.title), h('div', { class: 'muted', style: 'margin-bottom:6px' }, d.rows.map(([k, v]) => h('div', {}, `${k}: `, h('span', { style: 'color:var(--text)' }, v))))); }
      this.tip.hidden = false;
      const w = this.root.clientWidth; this.tip.style.left = `${Math.min(p.point.x + 14, w - 300)}px`; this.tip.style.top = `${Math.max(34, p.point.y + 14)}px`;
    }
    if (this.o.onCursor) this.o.onCursor(this, p.time ?? null, this.series.coordinateToPrice(p.point.y));
    this.dirty = true;
  }
  onClick(p) {
    if (!this.tool || !p || !p.point) return;
    const price = this.series.coordinateToPrice(p.point.y); const t = typeof p.time === 'number' ? p.time : (this.data.length ? this.data[this.data.length - 1].t : null);
    if (price == null || t == null) return;
    const pt = { t, p: price };
    if (this.tool === 'hline') { this.manual.add('hline', [pt]); this.o.onTool && this.o.onTool(null); this.setTool(null); }
    else if (!this.pending) { this.pending = pt; this.status('marca el segundo punto'); }
    else { this.manual.add(this.tool, [this.pending, pt]); this.pending = null; this.status(''); this.setTool(null); this.o.onTool && this.o.onTool(null); }
    this.dirty = true;
  }

  // ---- API pública para la barra de herramientas y la sincronización --------------------------------------------------
  setTool(t) { this.tool = t; this.pending = null; if (this.chartEl) this.chartEl.style.cursor = t ? 'crosshair' : ''; if (t) this.status(t === 'hline' ? 'clic para colocar la línea' : 'marca el primer punto'); else this.status(''); }
  undo() { if (this.manual.undoLast()) this.dirty = true; }
  redo() { if (this.manual.redoLast()) this.dirty = true; }
  clearManual() { this.manual.clearAll(); this.dirty = true; }
  setType(t) { this.type = t; this.buildSeries(); }
  async setTf(tf) { if (this.subscribed) api.unsubscribe(...this.subscribed); this.tf = tf; this.tfSel.value = tf; this.autoObjs = []; this.forming = null; await this.load(); if (this.o.onTf) this.o.onTf(this, tf); }
  async setSymbol(sym) { if (this.subscribed) api.unsubscribe(...this.subscribed); this.symbol = sym; this.manual = new ManualStore(sym); this.head.firstChild.textContent = sym; this.autoObjs = []; this.forming = null; this.buildSeries(); await this.load(); }
  setCrosshair(time, price) { if (!this.chart || time == null || price == null) return; this._syncing = true; try { this.chart.setCrosshairPosition(price, time, this.series); } catch { /* fuera de rango */ } finally { this._syncing = false; } }
  clearCrosshair() { if (!this.chart) return; this._syncing = true; try { this.chart.clearCrosshairPosition(); } catch { /* ignorado */ } finally { this._syncing = false; } }
  setRange(r) { if (!this.chart || !r) return; this._syncing = true; try { this.chart.timeScale().setVisibleRange(r); } catch { /* sin datos en ese rango */ } finally { setTimeout(() => { this._syncing = false; }, 0); } }
  invalidate() { this.dirty = true; }
  dispose() {
    this.alive = false; cancelAnimationFrame(this.raf); clearInterval(this.timer); this.unsubs.forEach((u) => u());
    if (this.subscribed) api.unsubscribe(...this.subscribed);
    if (this.chart) { try { this.chart.remove(); } catch { /* ya eliminado */ } }
    this.root.remove();
  }
}
