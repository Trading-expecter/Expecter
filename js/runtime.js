import { TF_SECONDS, analyzeTF, DEFAULT_CONFIG } from './engine.js';
import { evaluate, getSession } from './decision.js';

export class Runtime {
  constructor(api) {
    this.api = api;
    this.symbols = ['XAUUSD', 'XAGUSD', 'EURUSD', 'BTCUSD'];
    this.tf = '5m';
    this.candles = {};
    this.cfg = { ...DEFAULT_CONFIG, instruments: {} };
    this.analysisCache = {};
    this.objectsCache = {};

    for (const s of this.symbols) {
      this.candles[s] = { closed: [], forming: null };
      this.cfg.instruments[s] = {
        contract_size: 100, slippage_spread_frac: 0.5, commission_per_lot: 0,
        typical_spread: 0.25, min_lot: 0.01, lot_step: 0.01
      };
    }

    this.api.on('tick', (t) => this.onTick(t));
  }

  async start() {
    for (const s of this.symbols) {
      try {
        const r = await this.api.get('/api/candles', { symbol: s, tf: this.tf, limit: 500 });
        this.candles[s].closed = r.candles || [];
        this.candles[s].forming = r.forming;
      } catch (e) {}
    }
  }

  async getAnalysis(symbol) {
    if (!this.analysisCache[symbol]) {
      await this.calcAnalysis(symbol, this.tf);
    }
    return this.analysisCache[symbol] || {};
  }

  async getObjects(symbol, tf) {
    const key = `${symbol}_${tf}`;
    if (!this.objectsCache[key]) {
      await this.calcObjects(symbol, tf);
    }
    return this.objectsCache[key] || { objects: [], provisional: [] };
  }

  async calcAnalysis(symbol, tf) {
    try {
      const r = await this.api.get('/api/candles', { symbol, tf, limit: 600 });
      if (!r.candles || r.candles.length < 40) return;
      const an = analyzeTF(symbol, tf, r.candles, this.cfg);
      if (!an) return;

      const lastTick = this.api.latestTicks[symbol];
      const tick = lastTick ? { bid: lastTick.bid, ask: lastTick.ask, mid: lastTick.mid, spread: lastTick.ask - lastTick.bid } : { bid: 0, ask: 0, mid: 0, spread: 0 };
      const k = r.forming || r.candles[r.candles.length - 1];
      const session = getSession(k.t);

      const ctx = { symbol, cfg: this.cfg, mode: 'confirmed', an, k, tick, now: k.t, session, quality: { tradeable: true, blockers: [] }, micro: { spread_median: tick.spread }, htf: null, news: { blocked: false }, regime: null, equity: 10000 };
      const decision = evaluate(ctx);

      this.analysisCache[symbol] = {
        symbol, tf, decision,
        structure: {
          tf, trend_external: an.trend_external, trend_internal: an.trend_internal,
          last_swing_high: an.last_swing_high, last_swing_low: an.last_swing_low,
          n: an.n, t_last: an.t_last, events: an.events, vol: an.vol
        },
        liquidity: { levels: an.liq.levels, sweeps: an.liq.sweeps },
        smc: { ob: an.obs, fvg: an.fvgs },
        risk: { account: {}, limits: {}, contract: {} }
      };
    } catch (e) { console.error(e); }
  }

  async calcObjects(symbol, tf) {
    try {
      const r = await this.api.get('/api/candles', { symbol, tf, limit: 600 });
      if (!r.candles || r.candles.length < 40) return;
      const an = analyzeTF(symbol, tf, r.candles, this.cfg);
      if (!an) return;
      const key = `${symbol}_${tf}`;
      this.objectsCache[key] = { objects: this.buildObjects(symbol, tf, an), provisional: [] };
    } catch (e) { console.error(e); }
  }

  buildObjects(symbol, tf, an) {
    const objs = [];
    for (const s of an.swings) {
      if (!s.label) continue;
      objs.push({ id: `SW_${s.idx}`, kind: s.label, engine: 'estructura', direction: s.kind === 'H' ? -1 : 1, t0: an.bars.t[s.idx], p_hi: s.price, p_lo: s.price, state: 'confirmed', label: s.label, meta: {} });
    }
    for (const e of an.events) {
      objs.push({ id: `EV_${e.idx}_${e.kind}`, kind: e.kind, engine: 'estructura', direction: e.dir, t0: an.bars.t[e.idx], p_hi: e.level, p_lo: e.level, state: 'confirmed', label: e.kind, meta: {} });
    }
    for (const f of an.fvgs) {
      if (f.state === 'invalidated') continue;
      objs.push({ id: `FVG_${f.j}`, kind: 'FVG', engine: 'smc', direction: f.dir, t0: an.bars.t[f.j], p_hi: f.hi, p_lo: f.lo, state: f.state, label: 'FVG', meta: { fill: f.fill } });
    }
    for (const o of an.obs) {
      if (o.state === 'invalidated') continue;
      objs.push({ id: `OB_${o.m}`, kind: 'OB', engine: 'smc', direction: o.dir, t0: an.bars.t[o.m], p_hi: o.hi, p_lo: o.lo, state: o.state, label: 'OB', meta: { with_fvg: o.with_fvg } });
    }
    for (const l of an.liq.levels) {
      const kind = l.kind === 'H' ? (l.count > 1 ? 'EQH' : 'BSL') : (l.count > 1 ? 'EQL' : 'SSL');
      objs.push({ id: `LV_${l.price}`, kind, engine: 'liquidez', direction: l.kind === 'H' ? -1 : 1, t0: an.bars.t[l.conf_idx], p_hi: l.price, p_lo: l.price, state: l.status, label: kind, meta: {} });
    }
    for (const s of an.liq.sweeps) {
      objs.push({ id: `SWEEP_${s.idx}`, kind: s.kind, engine: 'liquidez', direction: s.dir, t0: an.bars.t[s.idx], t1: an.bars.t[s.idx], p_hi: s.level, p_lo: s.level, state: 'confirmed', label: 'Sweep', meta: {} });
    }
    if (an.pd) {
      objs.push({ id: `EQ_${an.bars.t[0]}`, kind: 'EQ', engine: 'smc', direction: 0, t0: an.bars.t[0], p_hi: an.pd.eq, p_lo: an.pd.eq, state: 'confirmed', label: 'EQ', meta: {} });
      objs.push({ id: `PREMIUM_${an.bars.t[0]}`, kind: 'PREMIUM', engine: 'smc', direction: -1, t0: an.bars.t[0], p_hi: an.pd.hi, p_lo: an.pd.eq, state: 'confirmed', label: 'Premium', meta: {} });
      objs.push({ id: `DISCOUNT_${an.bars.t[0]}`, kind: 'DISCOUNT', engine: 'smc', direction: 1, t0: an.bars.t[0], p_hi: an.pd.eq, p_lo: an.pd.lo, state: 'confirmed', label: 'Discount', meta: {} });
    }
    return objs;
  }

  onTick(tick) {
    const s = tick.symbol;
    if (!this.candles[s]) return;
    const t0 = Math.floor(tick.ts / TF_SECONDS[this.tf]) * TF_SECONDS[this.tf];
    const state = this.candles[s];

    if (!state.forming || t0 > state.forming.t) {
      if (state.forming) {
        state.closed.push(state.forming);
        if (state.closed.length > 1000) state.closed.shift();
      }
      state.forming = { t: t0, o: tick.mid, h: tick.mid, l: tick.mid, c: tick.mid, tv: 1 };
    } else if (t0 === state.forming.t) {
      state.forming.h = Math.max(state.forming.h, tick.mid);
      state.forming.l = Math.min(state.forming.l, tick.mid);
      state.forming.c = tick.mid;
      state.forming.tv = (state.forming.tv || 1) + 1;
    }

    const now = Date.now();
    if (!this.lastCalc) this.lastCalc = {};
    if (!this.lastCalc[s] || now - this.lastCalc[s] > 10000) {
      this.lastCalc[s] = now;
      this.analysisCache[s] = null;
      this.objectsCache[`${s}_${this.tf}`] = null;
    }
  }
}