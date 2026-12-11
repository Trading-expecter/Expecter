// engine.js — cálculo puro (sin DOM). El motor NO decide: calcula datos, valida que el plan
// de la IA sea geométricamente posible y lo ejecuta / sigue. Las decisiones son de la IA.
import { clamp, round, num, pos, uid, md } from './util.js';

const DAY = 86400000;
const HOUR = 3600000;
export const FRAME_IDS = ['H1', 'M30', 'M15', 'M5'];
export const DEFAULT_PARAMS = Object.freeze({ emaFast: 20, emaSlow: 50, pivot: 3, fvgMinAtr: 0.1, atrPeriod: 14, detail: 'normal' });
const LIMITS = { emaFast: [5, 60], emaSlow: [20, 200], pivot: [2, 8], fvgMinAtr: [0.02, 0.8], atrPeriod: [5, 40] };
export const DETAIL = {
  compact: { H1: 36, M30: 28, M15: 40, M5: 60 },
  normal: { H1: 48, M30: 36, M15: 56, M5: 80 },
  wide: { H1: 72, M30: 56, M15: 80, M5: 120 },
};

/** La IA puede ajustar estos parámetros; el motor los aplica dentro de límites seguros. 0/''/null = sin cambio. */
export function mergeParams(base, patch) {
  const out = { ...base };
  if (!patch || typeof patch !== 'object') return out;
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    const v = pos(patch[k]);
    if (v !== null) out[k] = k === 'fvgMinAtr' ? round(clamp(v, lo, hi), 2) : Math.round(clamp(v, lo, hi));
  }
  if (DETAIL[patch.detail]) out.detail = patch.detail;
  if (out.emaSlow <= out.emaFast) out.emaSlow = Math.min(200, out.emaFast * 2);
  return out;
}

/* ───────────── Indicadores ───────────── */
const lastNum = a => { for (let i = a.length - 1; i >= 0; i--) if (Number.isFinite(a[i])) return a[i]; return null; };
const avg = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (period < 1 || values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = avg(values.slice(0, period));
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) { prev = values[i] * k + prev * (1 - k); out[i] = prev; }
  return out;
}

export function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) { const d = closes[i] - closes[i - 1]; if (d >= 0) gain += d; else loss -= d; }
  gain /= period; loss /= period;
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

const trueRange = (b, prev) => Math.max(b.h - b.l, Math.abs(b.h - prev.c), Math.abs(b.l - prev.c));

export function atrSeries(bars, period = 14) {
  const out = new Array(bars.length).fill(null);
  if (bars.length <= period) return out;
  let a = 0;
  for (let i = 1; i <= period; i++) a += trueRange(bars[i], bars[i - 1]);
  a /= period; out[period] = a;
  for (let i = period + 1; i < bars.length; i++) { a = (a * (period - 1) + trueRange(bars[i], bars[i - 1])) / period; out[i] = a; }
  return out;
}

export function macd(closes, fast = 12, slow = 26, sig = 9) {
  const ef = ema(closes, fast), es = ema(closes, slow);
  const line = closes.map((_, i) => (ef[i] !== null && es[i] !== null ? ef[i] - es[i] : null));
  const idx = []; line.forEach((v, i) => { if (v !== null) idx.push(i); });
  const s = ema(idx.map(i => line[i]), sig);
  const signal = new Array(closes.length).fill(null);
  idx.forEach((i, k) => { signal[i] = s[k]; });
  return { line, signal, hist: line.map((v, i) => (v !== null && signal[i] !== null ? v - signal[i] : null)) };
}

export function bollinger(closes, period = 20, mult = 2) {
  const n = closes.length;
  if (n < period + 5) return null;
  const at = end => {
    const w = closes.slice(end - period, end), mid = avg(w), sd = Math.sqrt(avg(w.map(v => (v - mid) ** 2)));
    return { mid, up: mid + mult * sd, lo: mid - mult * sd, width: mid ? (2 * mult * sd) / mid : 0 };
  };
  const cur = at(n);
  const widths = []; for (let e = Math.max(period, n - 60); e <= n; e++) widths.push(at(e).width);
  const rank = Math.round(100 * widths.filter(w => w <= cur.width).length / widths.length);
  return { ...cur, pctB: cur.up === cur.lo ? 0.5 : (closes[n - 1] - cur.lo) / (cur.up - cur.lo), widthRank: rank };
}

export function adx(bars, period = 14) {
  const n = bars.length;
  if (n < period * 2 + 2) return null;
  const tr = [], pdm = [], mdm = [];
  for (let i = 1; i < n; i++) {
    const up = bars[i].h - bars[i - 1].h, dn = bars[i - 1].l - bars[i].l;
    pdm.push(up > dn && up > 0 ? up : 0);
    mdm.push(dn > up && dn > 0 ? dn : 0);
    tr.push(trueRange(bars[i], bars[i - 1]));
  }
  let str = tr.slice(0, period).reduce((s, v) => s + v, 0);
  let sp = pdm.slice(0, period).reduce((s, v) => s + v, 0);
  let sm = mdm.slice(0, period).reduce((s, v) => s + v, 0);
  const di = () => { const p = str ? (100 * sp) / str : 0, m = str ? (100 * sm) / str : 0; return { p, m, dx: p + m ? (100 * Math.abs(p - m)) / (p + m) : 0 }; };
  let c = di(); const dx = [c.dx];
  for (let i = period; i < tr.length; i++) {
    str = str - str / period + tr[i]; sp = sp - sp / period + pdm[i]; sm = sm - sm / period + mdm[i];
    c = di(); dx.push(c.dx);
  }
  if (dx.length < period) return null;
  let a = avg(dx.slice(0, period));
  for (let i = period; i < dx.length; i++) a = (a * (period - 1) + dx[i]) / period;
  return { adx: a, plus: c.p, minus: c.m };
}

/* ───────────── Estructura de mercado ───────────── */
export function findPivots(bars, left = 3, right = 3) {
  const out = [];
  for (let i = left; i < bars.length - right; i++) {
    let hi = true, lo = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (j < i ? bars[j].h >= bars[i].h : bars[j].h > bars[i].h) hi = false;
      if (j < i ? bars[j].l <= bars[i].l : bars[j].l < bars[i].l) lo = false;
    }
    if (hi) out.push({ i, t: bars[i].t, p: bars[i].h, type: 'H' });
    if (lo) out.push({ i, t: bars[i].t, p: bars[i].l, type: 'L' });
  }
  return out;
}

/** BOS = ruptura a favor de la tendencia; CHOCH = ruptura en contra (posible cambio de carácter). */
export function analyzeStructure(bars, pivots, right = 3) {
  const events = [], swings = [];
  let trend = 'RANGE', lastH = null, lastL = null, pi = 0;
  for (let i = 0; i < bars.length; i++) {
    while (pi < pivots.length && pivots[pi].i <= i - right) {
      const p = { ...pivots[pi++], broken: false };
      swings.push(p);
      if (p.type === 'H') lastH = p; else lastL = p;
    }
    const c = bars[i].c;
    if (lastH && !lastH.broken && c > lastH.p) {
      lastH.broken = true;
      events.push({ type: trend === 'BEAR' ? 'CHOCH' : 'BOS', dir: 'BULL', level: lastH.p, i, t: bars[i].t });
      trend = 'BULL';
    }
    if (lastL && !lastL.broken && c < lastL.p) {
      lastL.broken = true;
      events.push({ type: trend === 'BULL' ? 'CHOCH' : 'BOS', dir: 'BEAR', level: lastL.p, i, t: bars[i].t });
      trend = 'BEAR';
    }
  }
  let ph = null, pl = null;
  for (const s of swings) {
    if (s.type === 'H') { s.label = ph === null ? 'H' : s.p > ph ? 'HH' : s.p < ph ? 'LH' : 'EH'; ph = s.p; }
    else { s.label = pl === null ? 'L' : s.p > pl ? 'HL' : s.p < pl ? 'LL' : 'EL'; pl = s.p; }
  }
  return { trend, events, swings };
}

export function findFvgs(bars, atrV, minAtr = 0.1, keep = 6) {
  const min = Math.max(atrV * minAtr, 0.05), zones = [];
  for (let i = 2; i < bars.length; i++) {
    const a = bars[i - 2], c = bars[i];
    let z = null;
    if (c.l - a.h >= min) z = { dir: 'BULL', top: c.l, bottom: a.h, i, t: bars[i - 1].t };
    else if (a.l - c.h >= min) z = { dir: 'BEAR', top: a.l, bottom: c.h, i, t: bars[i - 1].t };
    if (!z) continue;
    let depth = 0;
    for (let k = i + 1; k < bars.length; k++) depth = Math.max(depth, z.dir === 'BULL' ? z.top - bars[k].l : bars[k].h - z.bottom);
    z.filled = clamp(depth / (z.top - z.bottom), 0, 1);
    if (z.filled < 1) zones.push(z);
  }
  return zones.slice(-keep);
}

export function findOrderBlocks(bars, events, keep = 3) {
  const obs = [];
  for (const ev of events.slice(-5)) {
    for (let k = ev.i - 1; k >= Math.max(0, ev.i - 12); k--) {
      const b = bars[k];
      if (ev.dir === 'BULL' ? b.c < b.o : b.c > b.o) { obs.push({ dir: ev.dir, top: b.h, bottom: b.l, i: k, t: b.t, ev: ev.type }); break; }
    }
  }
  return obs.filter(ob => !bars.slice(ob.i + 1).some(b => (ob.dir === 'BULL' ? b.c < ob.bottom : b.c > ob.top))).slice(-keep);
}

export function findSweeps(bars, pivots, atrV, tolAtr = 0.05, within = 24) {
  const out = [], tol = atrV * tolAtr;
  for (let i = Math.max(1, bars.length - within); i < bars.length; i++) {
    const b = bars[i], prev = pivots.filter(p => p.i < i - 1 && p.i >= i - 60);
    const ph = [...prev].reverse().find(p => p.type === 'H'), pl = [...prev].reverse().find(p => p.type === 'L');
    if (pl && b.l < pl.p - tol && b.c > pl.p) out.push({ dir: 'BULL', level: pl.p, extreme: b.l, i, t: b.t });
    if (ph && b.h > ph.p + tol && b.c < ph.p) out.push({ dir: 'BEAR', level: ph.p, extreme: b.h, i, t: b.t });
  }
  return out;
}

export function candlePatterns(bars, atrV) {
  const out = [];
  for (const ago of [0, 1]) {
    const b = bars[bars.length - 1 - ago], p = bars[bars.length - 2 - ago];
    if (!b || !p) continue;
    const range = b.h - b.l, body = Math.abs(b.c - b.o);
    if (range <= 0) continue;
    const up = b.h - Math.max(b.o, b.c), dn = Math.min(b.o, b.c) - b.l, add = name => out.push({ p: name, ago });
    if (body < range * 0.1) add('doji');
    if (dn >= body * 2 && up <= range * 0.3 && range >= atrV * 0.5) add('martillo (rechazo alcista)');
    if (up >= body * 2 && dn <= range * 0.3 && range >= atrV * 0.5) add('estrella (rechazo bajista)');
    const pb = Math.abs(p.c - p.o);
    if (p.c < p.o && b.c > b.o && b.c >= p.o && b.o <= p.c && body >= pb) add('envolvente alcista');
    if (p.c > p.o && b.c < b.o && b.c <= p.o && b.o >= p.c && body >= pb) add('envolvente bajista');
    if (b.h < p.h && b.l > p.l) add('vela interior');
  }
  return out;
}

/* ───────────── Análisis por temporalidad ───────────── */
export function analyzeFrame(id, bars, params = DEFAULT_PARAMS) {
  const n = bars?.length ?? 0;
  if (n < 30) return { id, ready: false, n };
  const closes = bars.map(b => b.c), px = closes[n - 1];
  const atrS = atrSeries(bars, params.atrPeriod);
  const atrV = lastNum(atrS) ?? avg(bars.slice(-14).map(b => b.h - b.l));
  const hist = atrS.filter(v => v !== null).slice(-100);
  const atrPct = hist.length ? Math.round(100 * hist.filter(v => v <= atrV).length / hist.length) : null;
  const ef = ema(closes, params.emaFast), es = ema(closes, params.emaSlow);
  let cross = null;
  for (let k = n - 1; k >= Math.max(1, n - 10); k--) {
    if ([ef[k], es[k], ef[k - 1], es[k - 1]].some(v => v === null)) break;
    const a = ef[k] - es[k], b = ef[k - 1] - es[k - 1];
    if (a > 0 && b <= 0) { cross = { dir: 'BULL', barsAgo: n - 1 - k }; break; }
    if (a < 0 && b >= 0) { cross = { dir: 'BEAR', barsAgo: n - 1 - k }; break; }
  }
  const m = macd(closes), pv = findPivots(bars, params.pivot, params.pivot);
  const st = analyzeStructure(bars, pv, params.pivot);
  const fast = lastNum(ef), slow = lastNum(es);
  return {
    id, ready: true, n, px, atr: atrV, atrPct, params,
    ema: { fast, slow, slopeAtr: ef[n - 6] != null && fast !== null ? (fast - ef[n - 6]) / atrV : null, cross },
    rsi: lastNum(rsi(closes, 14)), macdHist: lastNum(m.hist), macdPrev: m.hist[n - 2] ?? null,
    adx: adx(bars, 14), boll: bollinger(closes),
    structure: st, pivots: pv,
    fvgs: findFvgs(bars, atrV, params.fvgMinAtr), obs: findOrderBlocks(bars, st.events),
    sweeps: findSweeps(bars, pv, atrV), patterns: candlePatterns(bars, atrV),
    range10: avg(bars.slice(-10).map(b => b.h - b.l)), bars,
  };
}

/** Versión compacta que ve la IA (usa "barsAgo" en vez de horas para ahorrar tokens). */
export function aiFeatures(fr) {
  if (!fr?.ready) return { ready: false, n: fr?.n ?? 0 };
  const n = fr.n, ago = i => n - 1 - i, r = v => (v === null || v === undefined ? null : round(v, 2));
  const e = fr.ema, p = fr.params;
  return {
    atr: r(fr.atr), atrPct: fr.atrPct, range10: r(fr.range10),
    ema: {
      fast: { p: p.emaFast, v: r(e.fast) }, slow: { p: p.emaSlow, v: r(e.slow) }, slopeAtr: r(e.slopeAtr),
      pxVsFastAtr: e.fast !== null ? r((fr.px - e.fast) / fr.atr) : null, pxVsSlowAtr: e.slow !== null ? r((fr.px - e.slow) / fr.atr) : null, cross: e.cross,
    },
    rsi: r(fr.rsi), macdHist: r(fr.macdHist), macdPrev: r(fr.macdPrev),
    adx: fr.adx ? { adx: r(fr.adx.adx), plus: r(fr.adx.plus), minus: r(fr.adx.minus) } : null,
    boll: fr.boll ? { pctB: r(fr.boll.pctB), widthRank: fr.boll.widthRank } : null,
    structure: {
      trend: fr.structure.trend,
      events: fr.structure.events.slice(-3).map(x => ({ type: x.type, dir: x.dir, level: r(x.level), barsAgo: ago(x.i) })),
      swings: fr.structure.swings.slice(-6).map(s => ({ k: s.label, p: r(s.p), barsAgo: ago(s.i) })),
    },
    fvg: fr.fvgs.slice(-4).map(z => ({ dir: z.dir, top: r(z.top), bottom: r(z.bottom), filled: r(z.filled), barsAgo: ago(z.i) })),
    ob: fr.obs.map(z => ({ dir: z.dir, top: r(z.top), bottom: r(z.bottom), barsAgo: ago(z.i) })),
    sweeps: fr.sweeps.slice(-3).map(s => ({ dir: s.dir, level: r(s.level), extreme: r(s.extreme), barsAgo: ago(s.i) })),
    patterns: fr.patterns,
  };
}

/* ───────────── Niveles clave (días / sesiones UTC) ───────────── */
const rangeOf = (bars, t0, t1) => {
  let hi = -Infinity, lo = Infinity, o = null, c = null, n = 0;
  for (const b of bars) if (b.t >= t0 && b.t < t1) { if (o === null) o = b.o; c = b.c; hi = Math.max(hi, b.h); lo = Math.min(lo, b.l); n++; }
  return n ? { high: hi, low: lo, open: o, close: c, n } : null;
};
export const dayStart = ms => Math.floor(ms / DAY) * DAY;
export const weekStart = ms => { const d = dayStart(ms); return d - ((new Date(d).getUTCDay() + 6) % 7) * DAY; };
export const allBars = f => (f ? (f.open ? [...f.bars, f.open] : f.bars) : []);

export function keyLevels(frames, now = Date.now()) {
  const h1 = allBars(frames.H1), m5 = allBars(frames.M5), d0 = dayStart(now), base = m5.length ? m5 : h1, out = {}, r2 = v => round(v, 2);
  const td = rangeOf(base, d0, d0 + DAY);
  if (td) out.today = { o: r2(td.open), h: r2(td.high), l: r2(td.low) };
  for (let k = 1; k <= 5; k++) {
    const r = rangeOf(h1, d0 - k * DAY, d0 - (k - 1) * DAY);
    if (r && r.n >= 10) { out.prevDay = { h: r2(r.high), l: r2(r.low), c: r2(r.close), date: md(d0 - k * DAY) }; break; }
  }
  const wk = rangeOf([...h1, ...m5], weekStart(now), now + DAY);
  if (wk) out.week = { h: r2(wk.high), l: r2(wk.low) };
  const sessions = {};
  for (const [name, a, b] of [['asia', 0, 7], ['london', 7, 12], ['ny', 12, 21]]) {
    const t0 = d0 + a * HOUR, t1 = d0 + b * HOUR;
    if (now < t0) continue;
    const r = rangeOf(base, t0, t1);
    if (r) sessions[name] = { h: r2(r.high), l: r2(r.low), live: now < t1 };
  }
  if (Object.keys(sessions).length) out.sessions = sessions;
  return out;
}

export function roundLevels(price) {
  const up = Math.floor(price / 10) * 10 + 10, dn = Math.ceil(price / 10) * 10 - 10;
  return { up: [up, up + 10, up + 20], down: [dn, dn - 10, dn - 20], major: [Math.floor(price / 50) * 50 + 50, Math.ceil(price / 50) * 50 - 50] };
}

export function supportResistance(frames, price, atrRef) {
  const tol = Math.max(atrRef * 0.5, 0.3), W = { H1: 3, M30: 2, M15: 1.5, M5: 0.7 }, pts = [];
  for (const [id, fr] of Object.entries(frames)) if (fr.ready) for (const p of fr.pivots.slice(-24)) pts.push({ p: p.p, w: W[id] ?? 1, id });
  pts.sort((a, b) => a.p - b.p);
  const clusters = [];
  for (const q of pts) {
    const c = clusters.find(x => Math.abs(q.p - x.sum / x.w) <= tol);
    if (c) { c.sum += q.p * q.w; c.w += q.w; c.n++; c.tfs.add(q.id); }
    else clusters.push({ sum: q.p * q.w, w: q.w, n: 1, tfs: new Set([q.id]) });
  }
  const lv = clusters.filter(c => c.w >= 3).map(c => ({ p: round(c.sum / c.w, 2), n: c.n, tfs: [...c.tfs].join('+') }));
  const up = lv.filter(l => l.p > price).sort((a, b) => a.p - b.p).slice(0, 3).map(l => ({ ...l, k: 'R' })).reverse();
  const dn = lv.filter(l => l.p <= price).sort((a, b) => b.p - a.p).slice(0, 3).map(l => ({ ...l, k: 'S' }));
  return [...up, ...dn];
}

/** Análisis completo de todas las temporalidades + niveles. frames[id] = { bars, open }. */
export function analyzeAll(frames, quote, params = DEFAULT_PARAMS, now = Date.now()) {
  const out = { frames: {}, now };
  for (const id of FRAME_IDS) out.frames[id] = analyzeFrame(id, frames[id]?.bars ?? [], params);
  const price = quote?.mid ?? frames.M5?.open?.c ?? frames.M5?.bars?.at(-1)?.c ?? null;
  out.price = price;
  out.levels = keyLevels(frames, now);
  const atrRef = out.frames.M15.atr ?? out.frames.M5.atr ?? 1;
  out.sr = price ? supportResistance(out.frames, price, atrRef) : [];
  out.round = price ? roundLevels(price) : null;
  return out;
}

/** Zonas y líneas calculadas por el motor para dibujar sobre una temporalidad. */
export function engineOverlays(an, tf) {
  const fr = an?.frames?.[tf], zones = [], lines = [];
  if (!fr?.ready) return { zones, lines };
  for (const z of fr.fvgs) zones.push({ kind: 'fvg', top: z.top, bottom: z.bottom, t: z.t, tone: z.dir === 'BULL' ? 'bull' : 'bear', label: 'FVG' });
  for (const z of fr.obs) zones.push({ kind: 'ob', top: z.top, bottom: z.bottom, t: z.t, tone: z.dir === 'BULL' ? 'bull' : 'bear', label: 'OB' });
  for (const l of an.sr ?? []) lines.push({ kind: 'levels', price: l.p, tone: 'info', label: `${l.k}${l.n}`, dash: true });
  const lv = an.levels ?? {};
  if (lv.prevDay) lines.push({ kind: 'levels', price: lv.prevDay.h, tone: 'info', label: 'PDH' }, { kind: 'levels', price: lv.prevDay.l, tone: 'info', label: 'PDL' });
  if (lv.today) lines.push({ kind: 'levels', price: lv.today.h, tone: 'info', label: 'HOD', dash: true }, { kind: 'levels', price: lv.today.l, tone: 'info', label: 'LOD', dash: true });
  const names = { asia: 'Asia', london: 'Lon', ny: 'NY' };
  for (const [k, s] of Object.entries(lv.sessions ?? {})) lines.push({ kind: 'sessions', price: s.h, tone: 'info', label: `${names[k]} H`, dash: true }, { kind: 'sessions', price: s.l, tone: 'info', label: `${names[k]} L`, dash: true });
  return { zones, lines };
}

/* ───────────── Plan: validación geométrica y ejecución ───────────── */
/** Solo rechaza lo imposible (SL del lado equivocado, órdenes sin sentido). No juzga la estrategia. */
export function validatePlan(raw, quote, atr = {}) {
  const issues = [], notes = [], warnings = [];
  const dir = raw?.dir, long = dir === 'LONG';
  if (dir !== 'LONG' && dir !== 'SHORT') return { ok: false, issues: ['Dirección inválida.'], notes, warnings };
  const { bid, ask, mid } = quote, spread = Math.max(ask - bid, 0);
  let type = raw.type, entry = pos(raw.entry);
  const sl = pos(raw.sl), tp = pos(raw.tp);
  if (!['MARKET', 'LIMIT', 'STOP'].includes(type)) issues.push('Tipo de orden inválido.');
  if (sl === null) issues.push('Falta el stop loss.');
  if (tp === null) issues.push('Falta el take profit.');
  if (type === 'MARKET') entry = long ? ask : bid;
  else if (entry === null) issues.push('Falta el precio de entrada.');
  if (issues.length) return { ok: false, issues, notes, warnings };

  const near = Math.max((atr.M5 ?? 0) * 0.15, spread);
  if (type === 'LIMIT' && (long ? entry >= ask : entry <= bid)) {
    if (Math.abs(entry - (long ? ask : bid)) <= near) { type = 'MARKET'; entry = long ? ask : bid; notes.push('LIMIT al precio actual: se ejecuta a mercado.'); }
    else issues.push(`LIMIT ${dir}: la entrada debe estar ${long ? 'por debajo del ask' : 'por encima del bid'} (${(long ? ask : bid).toFixed(2)}).`);
  }
  if (type === 'STOP' && (long ? entry <= ask : entry >= bid)) {
    if (Math.abs(entry - (long ? ask : bid)) <= near) { type = 'MARKET'; entry = long ? ask : bid; notes.push('STOP al precio actual: se ejecuta a mercado.'); }
    else issues.push(`STOP ${dir}: la entrada debe estar ${long ? 'por encima del ask' : 'por debajo del bid'} (${(long ? ask : bid).toFixed(2)}).`);
  }
  if (!issues.length && (long ? !(sl < entry && entry < tp) : !(tp < entry && entry < sl))) {
    issues.push(long ? 'Geometría inválida: en LONG debe cumplirse SL < entrada < TP.' : 'Geometría inválida: en SHORT debe cumplirse TP < entrada < SL.');
  }
  if (!issues.length) {
    const risk = Math.abs(entry - sl), reward = Math.abs(tp - entry), rr = risk > 0 ? reward / risk : 0;
    if (risk < spread * 2) issues.push('Stop demasiado cerca: menos de 2 veces el spread.');
    if (risk > mid * 0.02) issues.push('Stop demasiado lejos: más del 2% del precio.');
    if (type !== 'MARKET' && Math.abs(entry - mid) > Math.max((atr.M15 ?? 0) * 3, mid * 0.003)) issues.push('Entrada pendiente demasiado lejos del precio actual.');
    if (rr < 1) warnings.push(`R:R bajo (${rr.toFixed(2)}).`);
    if (!issues.length) return { ok: true, issues, notes, warnings, plan: { dir, type, entry: round(entry, 2), sl: round(sl, 2), tp: round(tp, 2), rr: round(rr, 2) } };
  }
  return { ok: false, issues, notes, warnings };
}

export function createPlan(v, meta = {}, now = Date.now()) {
  return {
    id: uid(), dir: v.dir, type: v.type, entry: v.entry, sl: v.sl, sl0: v.sl, tp: v.tp,
    be: pos(meta.be) ?? 0, beDone: false, status: 'PENDING',
    createdAt: now, expiresAt: now + clamp(meta.expiresMin || 90, 5, 720) * 60000, checkedAt: now,
    fillPrice: null, filledAt: null, risk0: null, closedAt: null, closePrice: null, result: null, r: null, pts: null, mfe: 0, mae: 0,
    conf: meta.conf ?? null, headline: meta.headline ?? '', thesis: meta.thesis ?? '', invalidation: meta.invalidation ?? '',
  };
}

function close(p, price, result, now) {
  p.status = 'CLOSED'; p.closedAt = now; p.closePrice = price; p.result = result;
  if (p.fillPrice !== null && price !== null && p.risk0 > 0) {
    const pts = p.dir === 'LONG' ? price - p.fillPrice : p.fillPrice - price;
    p.pts = round(pts, 2); p.r = round(pts / p.risk0, 2);
  }
  return p;
}
const isBe = p => p.beDone && p.fillPrice !== null && p.sl === p.fillPrice;

/** Un paso por cada cotización: rellena órdenes pendientes y vigila SL/TP con bid/ask reales. */
export function stepPlan(plan, quote, now = Date.now()) {
  if (!plan || plan.status === 'CLOSED' || !quote) return { plan, events: [] };
  const p = { ...plan }, events = [], long = p.dir === 'LONG', { bid, ask } = quote;
  if (p.status === 'PENDING') {
    if (now >= p.expiresAt) { close(p, null, 'EXPIRED', now); return { plan: p, events: [{ type: 'EXPIRED' }] }; }
    let fill = null;
    if (p.type === 'MARKET') fill = long ? ask : bid;
    else if (p.type === 'LIMIT') fill = long ? (ask <= p.entry ? Math.min(p.entry, ask) : null) : (bid >= p.entry ? Math.max(p.entry, bid) : null); // al precio o mejor
    else if (p.type === 'STOP') fill = long ? (ask >= p.entry ? Math.max(p.entry, ask) : null) : (bid <= p.entry ? Math.min(p.entry, bid) : null);
    if (fill === null) {
      if (long ? bid <= p.sl : ask >= p.sl) { close(p, null, 'INVALIDATED', now); return { plan: p, events: [{ type: 'INVALIDATED' }] }; }
      p.checkedAt = now;
      return { plan: p, events };
    }
    p.status = 'ACTIVE'; p.fillPrice = round(fill, 2); p.entry = p.fillPrice; p.filledAt = now; p.risk0 = Math.abs(p.fillPrice - p.sl);
    events.push({ type: 'FILLED', price: p.fillPrice });
  }
  const exit = long ? bid : ask, fav = long ? exit - p.fillPrice : p.fillPrice - exit;
  p.mfe = Math.max(p.mfe ?? 0, fav); p.mae = Math.min(p.mae ?? 0, fav);
  if (p.be && !p.beDone && (long ? exit >= p.be : exit <= p.be)) { p.sl = p.fillPrice; p.beDone = true; events.push({ type: 'BE', price: p.sl }); }
  if (long ? exit <= p.sl : exit >= p.sl) { close(p, p.sl, isBe(p) ? 'BE' : 'SL', now); events.push({ type: p.result, price: p.sl }); }
  else if (long ? exit >= p.tp : exit <= p.tp) { close(p, p.tp, 'TP', now); events.push({ type: 'TP', price: p.tp }); }
  p.checkedAt = now;
  return { plan: p, events };
}

/** Red de seguridad: revisa velas cerradas por si el precio tocó SL/TP entre dos cotizaciones. En empate gana el SL. */
export function scanBars(plan, bars, now = Date.now()) {
  if (!plan || plan.status !== 'ACTIVE') return { plan, events: [] };
  const p = { ...plan }, events = [], long = p.dir === 'LONG';
  for (const b of bars) {
    if (b.t < p.checkedAt) continue;
    const hitSl = long ? b.l <= p.sl : b.h >= p.sl, hitTp = long ? b.h >= p.tp : b.l <= p.tp;
    if (hitSl) { close(p, p.sl, isBe(p) ? 'BE' : 'SL', b.t + 1); events.push({ type: p.result, price: p.sl, viaBars: true }); break; }
    if (hitTp) { close(p, p.tp, 'TP', b.t + 1); events.push({ type: 'TP', price: p.tp, viaBars: true }); break; }
    if (p.be && !p.beDone && (long ? b.h >= p.be : b.l <= p.be)) { p.sl = p.fillPrice; p.beDone = true; events.push({ type: 'BE', price: p.sl, viaBars: true }); }
    p.mfe = Math.max(p.mfe ?? 0, long ? b.h - p.fillPrice : p.fillPrice - b.l);
    p.mae = Math.min(p.mae ?? 0, long ? b.l - p.fillPrice : p.fillPrice - b.h);
  }
  if (p.status === 'ACTIVE') p.checkedAt = Math.max(p.checkedAt, now);
  return { plan: p, events };
}

export function manualClose(plan, quote, now = Date.now()) {
  if (!plan || plan.status === 'CLOSED') return plan;
  const p = { ...plan };
  if (p.status === 'PENDING') return close(p, null, 'CANCELLED', now);
  return close(p, round(p.dir === 'LONG' ? quote.bid : quote.ask, 2), 'MANUAL', now);
}

/** La IA mueve SL/TP/BE de un plan en curso. Solo se rechaza lo que se ejecutaría al instante. */
export function adjustPlan(plan, patch, quote) {
  const p = { ...plan }, issues = [], long = plan.dir === 'LONG';
  const sl = pos(patch.sl), tp = pos(patch.tp), be = num(patch.be);
  if (sl !== null) { if (long ? sl >= quote.bid : sl <= quote.ask) issues.push('El nuevo SL queda del lado equivocado del precio.'); else p.sl = round(sl, 2); }
  if (tp !== null) { if (long ? tp <= quote.ask : tp >= quote.bid) issues.push('El nuevo TP ya está superado.'); else p.tp = round(tp, 2); }
  if (be !== null && be >= 0) { p.be = be; if (be === 0) p.beDone = p.beDone && false; }
  return { plan: p, issues };
}

export function planPnL(p, quote) {
  if (!p || p.status !== 'ACTIVE' || !quote) return null;
  const pts = p.dir === 'LONG' ? quote.bid - p.fillPrice : p.fillPrice - quote.ask;
  return { pts, r: p.risk0 > 0 ? pts / p.risk0 : 0 };
}

export function journalStats(list) {
  const done = (list ?? []).filter(j => j.fillPrice !== null && j.fillPrice !== undefined && Number.isFinite(j.r));
  const wins = done.filter(j => j.r > 0.05).length, losses = done.filter(j => j.r < -0.05).length;
  const totalR = done.reduce((s, j) => s + j.r, 0);
  return { n: done.length, wins, losses, be: done.length - wins - losses, winRate: done.length ? Math.round((100 * wins) / done.length) : 0, totalR: round(totalR, 2), avgR: done.length ? round(totalR / done.length, 2) : 0 };
}
