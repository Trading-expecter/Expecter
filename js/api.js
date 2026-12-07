const KEY = 'qi.conn';
const BASE_URL = 'https://biquote.io';
const WS_URL = 'wss://biquote.io/hubs/tick';

export function loadConn() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}

export function saveConn(c) {
  try { localStorage.setItem(KEY, JSON.stringify(c)); } catch {}
}

export class Api {
  constructor() {
    this.ws = null;
    this.fns = {};
    this.subs = new Map();
    this.status = 'idle';
    this.clockDelta = 0;
    this.latestTicks = {};
    this.reconnectAttempts = 0;
    this.invocationId = 0;
    this.stateInterval = null;
  }

  configure() {}
  
  on(type, fn) {
    (this.fns[type] ||= new Set()).add(fn);
    return () => this.fns[type].delete(fn);
  }

  emit(type, data) {
    for (const fn of [...(this.fns[type] || []), ...(this.fns['*'] || [])]) {
      try { fn(data, type); } catch (e) { console.error(e); }
    }
  }

  setStatus(s, detail = '') {
    this.status = s;
    this.emit('status', { status: s, detail });
  }

  noteClock(serverTime) {
    if (typeof serverTime === 'number') {
      this.clockDelta = serverTime - Date.now() / 1000;
    }
  }

  serverNow() { return Date.now() / 1000 + this.clockDelta; }

  getState() {
    const instruments = {};
    for (const s of ['XAUUSD', 'XAGUSD', 'EURUSD', 'BTCUSD']) {
      const t = this.latestTicks[s];
      instruments[s] = {
        symbol: s,
        price: t ? t.mid : null,
        bid: t ? t.bid : null,
        ask: t ? t.ask : null,
        spread: t ? (t.ask - t.bid) : null,
        tick_ts: t ? t.ts : null,
        source: t ? 'signalr' : null,
        quality: { status: t ? 'OK' : 'DOWN' },
        status: { verified: true },
        tf: '5m',
        analysis_ready: !!t
      };
    }
    return { 
      type: 'state', 
      instruments, 
      signals: [], 
      account: {}, 
      feed: { signalr: this.status === 'conectado' ? 'connected' : 'disconnected' }, 
      ready: true, 
      timing: { entry_lead_s: 10, exit_lead_s: 10, hold_bars: 6 }, 
      trigger_tf: '5m' 
    };
  }

  async get(path, params = {}) {
    if (path === '/api/candles') {
      const sym = params.symbol;
      const tf = params.tf;
      const limit = params.limit || 600;
      const url = `${BASE_URL}/api/${sym}/ohlc?interval=${tf}&limit=${limit}`;
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('Error HTTP ' + res.status);
        const data = await res.json();
        const bars = data.bars || [];
        const candles = [];
        let forming = null;
        for (let i = bars.length - 1; i >= 0; i--) {
          const b = bars[i];
          const c = {
            t: Math.floor(new Date(b.openTime).getTime() / 1000),
            o: b.open, h: b.high, l: b.low, c: b.close
          };
          if (b.isOpen) forming = c;
          else candles.push(c);
        }
        return { candles, forming };
      } catch (e) {
        console.error('Error fetching candles', e);
        return { candles: [], forming: null };
      }
    }

    if (path === '/api/calendar') {
      try {
        const res = await fetch(`${BASE_URL}/api/calendar?limit=50`);
        if (!res.ok) throw new Error('Error');
        const data = await res.json();
        return { events: data, loaded: true };
      } catch (e) {
        return { events: [], loaded: false };
      }
    }
    
    if (path === '/api/latest') {
      try {
         const syms = params.symbols || [];
         const q = syms.map(s => `symbols=${s}`).join('&');
         const res = await fetch(`${BASE_URL}/api/latest?${q}`);
         if (res.ok) return await res.json();
      } catch(e) {}
      return [];
    }

    if (path === '/api/state') return this.getState();

    if (path === '/api/analysis') {
      if (window.__qi && window.__qi.runtime) {
        return await window.__qi.runtime.getAnalysis(params.symbol);
      }
      return { decision: null, structure: null, liquidity: null, smc: null, micro: { enabled: false }, quant: null, regime: null, intermarket: null, sessions: { active: [] }, news: { known: false }, risk: { account: {}, limits: {}, contract: {} } };
    }

    if (path === '/api/objects') {
      if (window.__qi && window.__qi.runtime) {
        return await window.__qi.runtime.getObjects(params.symbol, params.tf);
      }
      return { objects: [], provisional: [] };
    }

    if (path === '/api/monitor') return { feed: {}, symbols: {}, clock_offset: 0, uptime_s: 0, calendar: { loaded: false }, journal: { records: 0, chain_ok: true }, store_errors: 0, errors: [], events: [], history_note: '' };
    if (path === '/api/report') return { overall: { n: 0 }, presignals: {} };
    if (path === '/api/diary') return { diary: [] };
    if (path === '/api/signals') return { signals: [] };
    if (path === '/api/config') return { config: {}, versions: [] };
    if (path === '/api/health') return { version: 'biquote', mode: 'public' };

    return {};
  }

  async post() { return {}; }
  async download() {}
  async request() { return {}; }

  async connect() {
    this.close();
    this.setStatus('conectando');
    
    try {
      const res = await fetch(`${BASE_URL}/hubs/tick/negotiate?negotiateVersion=1`, { method: 'POST', body: '' });
      if (!res.ok) throw new Error('Negotiate failed');
      const neg = await res.json();
      const token = neg.connectionToken || neg.connectionId;
      const wsUrl = `${WS_URL}?id=${encodeURIComponent(token)}`;
      
      this.ws = new WebSocket(wsUrl);
      
      this.ws.onopen = () => {
        this.ws.send('{"protocol":"json","version":1}\x1e');
        clearInterval(this.stateInterval);
        this.stateInterval = setInterval(() => {
            this.emit('state', this.getState());
        }, 1000);
      };
      
      this.ws.onmessage = (e) => {
        const parts = e.data.split('\x1e');
        for (const part of parts) {
          if (!part) continue;
          try {
            const m = JSON.parse(part);
            if (m.type === undefined && m.error) {
              this.setStatus('error', m.error);
              return;
            }
            if (m.type === 1 && m.target === 'ReceiveTick') {
              const tick = m.arguments[0];
              if (tick && tick.symbol) {
                const t = {
                  symbol: tick.symbol,
                  bid: tick.bid,
                  ask: tick.ask,
                  mid: tick.mid,
                  ts: new Date(tick.timestamp).getTime() / 1000
                };
                this.latestTicks[t.symbol] = t;
                this.emit('tick', t);
              }
            } else if (m.type === 6) {
              if (this.status !== 'conectado') {
                this.setStatus('conectado');
                this.reconnectAttempts = 0;
                this.emit('hello', { symbols: ['XAUUSD', 'XAGUSD', 'EURUSD', 'BTCUSD'], tfs: ['1m', '5m', '15m', '30m', '1h', '4h', '1d'], trigger_tf: '5m' });
                
                const syms = Array.from(this.subs.keys()).map(k => k.split('|')[0]);
                const uniqueSyms = [...new Set(syms)];
                if (uniqueSyms.length > 0) this.sendSubscribe(uniqueSyms);
                else this.sendSubscribe(['XAUUSD', 'XAGUSD', 'EURUSD', 'BTCUSD']);
              }
            }
          } catch (err) {}
        }
      };
      
      this.ws.onclose = () => {
        this.setStatus('desconectado');
        clearInterval(this.stateInterval);
        this.ws = null;
        const delay = Math.min(15000, 1000 * Math.pow(2, this.reconnectAttempts++));
        setTimeout(() => this.connect(), delay);
      };
      
      this.ws.onerror = () => {};
      
    } catch (e) {
      this.setStatus('error', e.message);
      const delay = Math.min(15000, 1000 * Math.pow(2, this.reconnectAttempts++));
      setTimeout(() => this.connect(), delay);
    }
  }

  sendSubscribe(symbols) {
    if (this.ws && this.ws.readyState === 1) {
      this.invocationId++;
      const msg = {
        type: 1,
        invocationId: String(this.invocationId),
        target: 'Subscribe',
        arguments: [symbols]
      };
      this.ws.send(JSON.stringify(msg) + '\x1e');
    }
  }

  retry() {}
  
  close() {
    clearInterval(this.stateInterval);
    if (this.ws) {
      const w = this.ws;
      this.ws = null;
      w.onclose = null;
      try { w.close(); } catch {}
    }
  }
  
  subscribe(symbol, tf) {
    const k = `${symbol}|${tf}`;
    this.subs.set(k, (this.subs.get(k) || 0) + 1);
    if (this.subs.get(k) === 1) this.sendSubscribe([symbol]);
  }

  unsubscribe(symbol, tf) {
    const k = `${symbol}|${tf}`;
    const n = (this.subs.get(k) || 0) - 1;
    if (n <= 0) this.subs.delete(k);
    else this.subs.set(k, n);
  }
}

export const api = new Api();