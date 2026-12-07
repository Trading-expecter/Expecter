export const TF_SECONDS = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 };

export const DEFAULT_CONFIG = {
  analysis: { window: 500, atr_n: 14, k_internal: 2, k_external: 5, disp_body_atr: 1.0, disp_body_ratio: 0.55, fvg_min_atr: 0.30, eq_tol_atr: 0.15, reclaim_bars: 3, mss_body_atr: 1.0, lookback_break: 20, zone_max_age: 60 },
  decision: { min_grade: "B", grade_b: 0.62, grade_a: 0.78, min_rr: 1.5, default_rr: 2.0, max_rr: 4.0, sl_buffer_atr: 0.15, presignal_margin_atr: 0.10, max_cost_R: 0.25, spread_gate_ratio: 2.5, max_spread_atr: 0.25, block_on_htf_conflict: true, min_edge: 0.10, vol_pct_min: 10, vol_pct_max: 97 },
  risk: { equity: 10000.0, risk_pct: 0.5, max_daily_loss_R: 3.0, max_open_per_symbol: 1, max_correlated_risk_pct: 1.0, commission_per_lot: 0.0 },
  timing: { entry_lead_s: 10, exit_lead_s: 10, hold_bars: 6, entry_window_s: 30 }
};

export const mean = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

export const percentile = (arr, p) => {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
};

export const trueRange = (h, l, c) => {
  const tr = new Float64Array(h.length);
  if (h.length === 0) return tr;
  tr[0] = h[0] - l[0];
  for (let i = 1; i < h.length; i++) {
    tr[i] = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
  }
  return tr;
};

export const calcAtr = (h, l, c, n = 14) => {
  const tr = trueRange(h, l, c);
  const out = new Float64Array(tr.length).fill(NaN);
  if (tr.length < n) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += tr[i];
  out[n - 1] = sum / n;
  for (let i = n; i < tr.length; i++) {
    out[i] = (out[i - 1] * (n - 1) + tr[i]) / n;
  }
  for (let i = 0; i < n - 1; i++) out[i] = out[n - 1];
  return out;
};

export const findSwings = (h, l, k) => {
  const swings = [];
  for (let i = k; i < h.length - k; i++) {
    let isH = true, isL = true;
    for (let j = 1; j <= k; j++) {
      if (h[i] <= h[i - j] || h[i] < h[i + j]) isH = false;
      if (l[i] >= l[i - j] || l[i] > l[i + j]) isL = false;
    }
    if (isH) swings.push({ kind: 'H', idx: i, price: h[i], conf_idx: i + k, label: '', broken_idx: null, wick_idx: null });
    if (isL) swings.push({ kind: 'L', idx: i, price: l[i], conf_idx: i + k, label: '', broken_idx: null, wick_idx: null });
  }
  return swings;
};

export const analyzeStructure = (bars, atr, k, scale, cfg) => {
  const n = bars.h.length;
  const raw = findSwings(bars.h, bars.l, k);
  const byConf = {};
  raw.forEach(s => {
    if (!byConf[s.conf_idx]) byConf[s.conf_idx] = [];
    byConf[s.conf_idx].push(s);
  });
  
  let lastSH = null, lastSL = null, prevH = null, prevL = null, trend = 0;
  const events = [], swings = [];
  
  for (let j = 0; j < n; j++) {
    if (byConf[j]) {
      for (const s of byConf[j]) {
        if (s.kind === 'H') {
          s.label = !prevH ? 'SH' : s.price > prevH.price ? 'HH' : s.price < prevH.price ? 'LH' : 'EQH';
          prevH = lastSH = s;
        } else {
          s.label = !prevL ? 'SL' : s.price > prevL.price ? 'HL' : s.price < prevL.price ? 'LL' : 'EQL';
          prevL = lastSL = s;
        }
        swings.push(s);
      }
    }
    
    const a_prev = j > 0 ? atr[j - 1] : atr[0];
    const body = Math.abs(bars.c[j] - bars.o[j]);
    const rng = bars.h[j] - bars.l[j];
    const up = lastSH && !lastSH.broken_idx && bars.c[j] > lastSH.price;
    const dn = lastSL && !lastSL.broken_idx && bars.c[j] < lastSL.price;
    
    if (up && dn) {
      if (bars.c[j] >= bars.o[j]) { if (dn) lastSL.broken_idx = j; } 
      else { if (up) lastSH.broken_idx = j; }
    } else if (up) {
      let kind = (trend === 0 || trend === 1) ? 'BOS' : 'CHOCH';
      const disp = a_prev > 0 && body >= cfg.mss_body_atr * a_prev && rng > 0 && body / rng >= 0.5;
      if (kind === 'CHOCH' && disp) kind = 'MSS';
      lastSH.broken_idx = j; trend = 1;
      events.push({ kind, dir: 1, idx: j, level: lastSH.price, swing_idx: lastSH.idx, scale, disp });
    } else if (dn) {
      let kind = (trend === 0 || trend === -1) ? 'BOS' : 'CHOCH';
      const disp = a_prev > 0 && body >= cfg.mss_body_atr * a_prev && rng > 0 && body / rng >= 0.5;
      if (kind === 'CHOCH' && disp) kind = 'MSS';
      lastSL.broken_idx = j; trend = -1;
      events.push({ kind, dir: -1, idx: j, level: lastSL.price, swing_idx: lastSL.idx, scale, disp });
    }
  }
  return { trend, swings, events, lastSH, lastSL };
};

export const analyzeLiquidity = (bars, atr, ext) => {
  const levels = [], sweeps = [];
  const tol = 0.15;
  const reclaim = 3;
  
  for (const kind of ['H', 'L']) {
    const side = ext.swings.filter(s => s.kind === kind);
    const clusters = [];
    for (const s of side) {
      const t = tol * (atr[Math.min(s.conf_idx, atr.length - 1)] || 0);
      if (clusters.length) {
        const cl = clusters[clusters.length - 1];
        const lvl = kind === 'H' ? Math.max(...cl.map(x => x.price)) : Math.min(...cl.map(x => x.price));
        const start = cl[cl.length - 1].idx;
        let nothingBeyond = true;
        for (let i = start; i <= s.idx; i++) {
          if (kind === 'H' && bars.h[i] > Math.max(lvl, s.price) + t) nothingBeyond = false;
          if (kind === 'L' && bars.l[i] < Math.min(lvl, s.price) - t) nothingBeyond = false;
        }
        if (Math.abs(s.price - lvl) <= t && nothingBeyond) {
          cl.push(s);
          continue;
        }
      }
      clusters.push([s]);
    }
    
    for (const cl of clusters) {
      const price = kind === 'H' ? Math.max(...cl.map(x => x.price)) : Math.min(...cl.map(x => x.price));
      const conf_idx = cl[cl.length - 1].conf_idx;
      const count = cl.length;
      
      let status = 'resting', idx = null, wick = 0;
      for (let j = conf_idx + 1; j < bars.h.length; j++) {
        const beyond = kind === 'H' ? bars.h[j] > price : bars.l[j] < price;
        if (!beyond) continue;
        const closed_back = kind === 'H' ? bars.c[j] < price : bars.c[j] > price;
        if (closed_back) {
          status = 'swept'; idx = j; wick = kind === 'H' ? bars.h[j] - price : price - bars.l[j];
          break;
        }
        let failed = false;
        for (let q = j + 1; q < Math.min(bars.h.length, j + 1 + reclaim); q++) {
          if (kind === 'H' ? bars.c[q] < price : bars.c[q] > price) {
            status = 'failed_break'; idx = q; failed = true;
            wick = kind === 'H' ? bars.h[j] - price : price - bars.l[j];
            break;
          }
        }
        if (failed) break;
        if (bars.h.length - 1 < j + reclaim) { status = 'testing'; idx = j; break; }
        status = 'taken'; idx = j; break;
      }
      
      levels.push({ kind, price, count, status, idx, wick, conf_idx, scale: 'external' });
      
      if (status === 'swept' || status === 'failed_break') {
        sweeps.push({ kind: kind === 'H' ? 'SWEEP_BSL' : 'SWEEP_SSL', dir: kind === 'H' ? -1 : 1, idx, level: price, wick_atr: atr[idx] > 0 ? wick / atr[idx] : 0, failed_break: status === 'failed_break', eq: count > 1, scale: 'external' });
      }
    }
  }
  return { levels, sweeps };
};

export const detectFVG = (bars, atr, cfg) => {
  const out = [];
  for (let j = 2; j < bars.h.length; j++) {
    const a = atr[j - 1];
    const gapUp = bars.l[j] - bars.h[j - 2];
    const gapDn = bars.l[j - 2] - bars.h[j];
    const midBody = bars.c[j - 1] - bars.o[j - 1];
    const midRng = bars.h[j - 1] - bars.l[j - 1];
    if (a <= 0 || midRng <= 0 || Math.abs(midBody) < 0.5 * midRng) continue;
    
    if (gapUp > 0 && gapUp >= cfg.fvg_min_atr * a && midBody > 0) {
      let state = 'fresh', fill = 0, touches = 0;
      const lo = bars.h[j - 2], hi = bars.l[j], hgt = hi - lo;
      for (let q = j + 1; q < bars.h.length; q++) {
        if (bars.l[q] <= hi) { touches++; fill = Math.max(fill, Math.min(1, (hi - bars.l[q]) / hgt)); }
        if (bars.c[q] < lo) { state = 'invalidated'; break; }
        if (fill >= 1) state = 'filled';
      }
      if (state !== 'invalidated') out.push({ dir: 1, j, t: bars.t[j - 1], lo, hi, state, fill, touches, gap_atr: gapUp / a });
    }
    if (gapDn > 0 && gapDn >= cfg.fvg_min_atr * a && midBody < 0) {
      let state = 'fresh', fill = 0, touches = 0;
      const lo = bars.h[j], hi = bars.l[j - 2], hgt = hi - lo;
      for (let q = j + 1; q < bars.h.length; q++) {
        if (bars.h[q] >= lo) { touches++; fill = Math.max(fill, Math.min(1, (bars.h[q] - lo) / hgt)); }
        if (bars.c[q] > hi) { state = 'invalidated'; break; }
        if (fill >= 1) state = 'filled';
      }
      if (state !== 'invalidated') out.push({ dir: -1, j, t: bars.t[j - 1], lo, hi, state, fill, touches, gap_atr: gapDn / a });
    }
  }
  return out;
};

export const detectOrderBlocks = (bars, atr, events, fvgs, cfg) => {
  const out = [], seen = new Set();
  for (const ev of [...events].sort((a, b) => a.idx - b.idx)) {
    if (!['BOS', 'CHOCH', 'MSS'].includes(ev.kind)) continue;
    const d = ev.dir, j = ev.idx, p = ev.swing_idx;
    let s = p;
    let extreme = d > 0 ? Infinity : -Infinity;
    for (let i = p; i <= j; i++) {
      if (d > 0 && bars.l[i] < extreme) { extreme = bars.l[i]; s = i; }
      if (d < 0 && bars.h[i] > extreme) { extreme = bars.h[i]; s = i; }
    }
    
    const disp = [];
    for (let i = s; i <= j; i++) {
      const a = i > 0 ? atr[i - 1] : atr[0];
      const body = Math.abs(bars.c[i] - bars.o[i]);
      const rng = bars.h[i] - bars.l[i];
      if (a > 0 && rng > 0 && body * d > 0 && body >= cfg.disp_body_atr * a && body / rng >= cfg.disp_body_ratio) {
        disp.push(i);
      }
    }
    if (!disp.length) continue;
    
    let m = null;
    for (let i = disp[0] - 1; i >= Math.max(0, s - 4); i--) {
      if (d > 0 ? bars.c[i] < bars.o[i] : bars.c[i] > bars.o[i]) { m = i; break; }
    }
    if (m === null || seen.has(`${m}|${d}`)) continue;
    
    const lo = Math.min(bars.o[m], bars.c[m]);
    const hi = Math.max(bars.o[m], bars.c[m]);
    let invalid = false;
    for (let i = m + 1; i <= j; i++) {
      if (d > 0 ? bars.c[i] < lo : bars.c[i] > hi) { invalid = true; break; }
    }
    if (invalid) continue;
    
    seen.add(`${m}|${d}`);
    const withFvg = fvgs.some(f => f.dir === d && m < f.j && f.j <= j);
    
    let state = 'fresh', touches = 0;
    for (let q = j + 1; q < bars.h.length; q++) {
      if (d > 0 ? bars.l[q] <= hi : bars.h[q] >= lo) touches++;
      if (d > 0 ? bars.c[q] < lo : bars.c[q] > hi) { state = 'invalidated'; break; }
      if (touches > 0) state = 'tested';
    }
    
    out.push({ id: `OB:${d}:${bars.t[m]}`, dir: d, m, t: bars.t[m], lo, hi, break_idx: j, break_kind: ev.kind, with_fvg: withFvg, scale: ev.scale, state, touches });
  }
  return out;
};

export const premiumDiscount = (ext) => {
  const sh = ext.lastSH, sl = ext.lastSL;
  if (!sh || !sl || sh.price <= sl.price) return null;
  const hi = sh.price, lo = sl.price, r = hi - lo;
  const leg = sh.idx > sl.idx ? 1 : -1;
  const ote = leg > 0 ? [hi - 0.79 * r, hi - 0.62 * r] : [lo + 0.62 * r, lo + 0.79 * r];
  return { hi, lo, eq: (hi + lo) / 2, leg, ote };
};

export const volState = (atrArr) => {
  const a = atrArr.filter(x => !isNaN(x));
  if (a.length < 20) return { percentile: null, state: 'insuficiente', trend: 'estable' };
  const cur = a[a.length - 1];
  const pct = percentile(a.slice(-200), cur);
  const short = mean(a.slice(-5));
  const long = mean(a.slice(-50));
  const ratio = long > 0 ? short / long : 1;
  const state = pct >= 97 ? 'extrema' : pct >= 80 ? 'elevada' : pct <= 20 ? 'reducida' : 'normal';
  const trend = ratio > 1.3 ? 'expansión' : ratio < 0.7 ? 'compresión' : 'estable';
  return { percentile: pct, state, trend, ratio, atr: cur };
};

export const analyzeTF = (symbol, tf, closedCandles, cfg) => {
  if (closedCandles.length < 40) return null;
  const window = cfg.analysis.window || 500;
  const cs = closedCandles.slice(-window);
  const bars = {
    t: cs.map(c => c.t), o: cs.map(c => c.o), h: cs.map(c => c.h),
    l: cs.map(c => c.l), c: cs.map(c => c.c), tv: cs.map(c => c.tv || 0)
  };
  const atrArr = calcAtr(bars.h, bars.l, bars.c, cfg.analysis.atr_n || 14);
  const ext = analyzeStructure(bars, atrArr, cfg.analysis.k_external || 5, 'external', cfg.analysis);
  const inn = analyzeStructure(bars, atrArr, cfg.analysis.k_internal || 2, 'internal', cfg.analysis);
  const liq = analyzeLiquidity(bars, atrArr, ext);
  const fvgs = detectFVG(bars, atrArr, cfg.analysis);
  const obs = detectOrderBlocks(bars, atrArr, [...ext.events, ...inn.events], fvgs, cfg.analysis);
  const pd = premiumDiscount(ext);
  const vol = volState(atrArr);
  
  return {
    symbol, tf, n: bars.t.length, t_last: bars.t[bars.t.length - 1],
    atr_last: atrArr[atrArr.length - 1], trend_external: ext.trend, trend_internal: inn.trend,
    last_swing_high: ext.lastSH ? ext.lastSH.price : null, last_swing_low: ext.lastSL ? ext.lastSL.price : null,
    events: [...ext.events, ...inn.events].sort((a, b) => a.idx - b.idx),
    liq, fvgs, obs, pd, vol, bars
  };
};