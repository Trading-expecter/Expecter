import { TF_SECONDS, analyzeTF, DEFAULT_CONFIG } from './engine.js';
import { evaluate, getSession } from './decision.js';

export class Runtime {
  constructor(api) {
    this.api = api;
    this.symbols = ['XAUUSD', 'XAGUSD', 'EURUSD', 'BTCUSD'];
    this.tf = '5m';
    this.tfs = TF_SECONDS[this.tf];
    this.candles = {};
    this.lastState = {};
    this.cfg = { ...DEFAULT_CONFIG, instruments: {} };
    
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
        this.candles[s].closed = r.candles;
        this.candles[s].forming = r.forming;
      } catch (e) {
        console.error('Error cargando historial para', s, e);
      }
    }
  }

  onTick(tick) {
    const s = tick.symbol;
    if (!this.candles[s]) return;
    
    const t0 = Math.floor(tick.ts / this.tfs) * this.tfs;
    const state = this.candles[s];
    
    if (!state.forming || t0 > state.forming.t) {
      if (state.forming) {
        state.closed.push(state.forming);
        if (state.closed.length > 1000) state.closed.shift();
        this.checkSignal(s);
      }
      state.forming = { t: t0, o: tick.mid, h: tick.mid, l: tick.mid, c: tick.mid, tv: 1 };
    } else if (t0 === state.forming.t) {
      state.forming.h = Math.max(state.forming.h, tick.mid);
      state.forming.l = Math.min(state.forming.l, tick.mid);
      state.forming.c = tick.mid;
      state.forming.tv = (state.forming.tv || 1) + 1;
    }
  }

  checkSignal(symbol) {
    const state = this.candles[symbol];
    if (state.closed.length < 40) return;
    
    const an = analyzeTF(symbol, this.tf, state.closed, this.cfg);
    if (!an) return;
    
    const lastTick = this.api.latestTicks[symbol];
    if (!lastTick) return;
    
    const k = state.forming ? { t: state.forming.t, o: state.forming.o, h: state.forming.h, l: state.forming.l, c: lastTick.mid } : state.closed[state.closed.length - 1];
    const tick = { bid: lastTick.bid, ask: lastTick.ask, mid: lastTick.mid, spread: lastTick.ask - lastTick.bid };
    const session = getSession(lastTick.ts);
    
    const ctx = {
      symbol, cfg: this.cfg, mode: 'confirmed', an, k, tick, now: lastTick.ts,
      session, quality: { tradeable: true, blockers: [] },
      micro: { spread_median: tick.spread },
      htf: null, news: { blocked: false }, regime: null, equity: 10000
    };
    
    try {
      const decision = evaluate(ctx);
      const last = this.lastState[symbol] || {};
      
      if (decision.action !== 'NO OPERAR' && (last.action !== decision.action || now - (last.ts || 0) > 1800)) {
        this.lastState[symbol] = { action: decision.action, ts: lastTick.ts };
        const ev = {
          type: 'signal',
          event: 'SIGNAL_CONFIRMED',
          signal_id: `${symbol}-${Date.now()}`,
          symbol,
          ts: lastTick.ts,
          view: {
            id: `${symbol}-${Date.now()}`,
            state: 'abierta',
            symbol,
            direction: decision.direction,
            tf: this.tf,
            grade: decision.grade,
            score: decision.score,
            entry_exec: decision.plan.entry,
            sl: decision.plan.sl,
            tp: decision.plan.tp,
            rr_net: decision.plan.rr_net,
            enter_by: lastTick.ts + 30,
            exit_at: lastTick.ts + 1800,
            unrealized_R: 0,
            explanation: decision.explanation
          },
          data: {
            direction: decision.direction,
            explanation: decision.explanation,
            plan: decision.plan,
            lead_s: 10
          }
        };
        this.api.emit('signal', ev);
        this.api.emit('state', { ...this.api.getState(), signals: [ev.view] });
      }
    } catch (e) {
      console.error('Error evaluando', symbol, e);
    }
  }
}