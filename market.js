// market.js — datos de mercado. Principal: BiQuote.io (SignalR + REST). Respaldo: Gemini PAXG (REST).
import { CONFIG } from './config.js';
import { num } from './util.js';

export class MarketError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'MarketError'; this.status = status; }
}

const parseTs = v => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const ms = new Date(v).getTime();
  return Number.isFinite(ms) ? ms : null;
};

async function getJson(url, timeoutMs = 12000) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store', signal: ctl.signal });
    const body = await res.text();
    let data = {};
    try { data = body ? JSON.parse(body) : {}; } catch { /* respuesta sin JSON */ }
    if (!res.ok) throw new MarketError(String(data.message || data.error || `HTTP ${res.status}`), res.status);
    return data;
  } catch (e) {
    if (e instanceof MarketError) throw e;
    throw new MarketError(e?.name === 'AbortError' ? 'Tiempo de espera agotado.' : `Sin conexión: ${e?.message ?? 'error de red'}`);
  } finally { clearTimeout(timer); }
}

/** Edad actual de una cotización (sigue creciendo desde que llegó). */
export const quoteAge = (q, now = Date.now()) => (q ? q.age0 + Math.max(0, now - q.rx) / 1000 : Infinity);
export const quoteFresh = (q, now = Date.now()) => Boolean(q) && !q.stale0 && quoteAge(q, now) <= CONFIG.quoteMaxAgeSec;

export function normQuote(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') throw new MarketError('Cotización vacía.');
  const sym = String(raw.symbol ?? CONFIG.symbol).trim().toUpperCase();
  if (sym !== CONFIG.symbol) throw new MarketError(`Símbolo inesperado: ${sym}.`);
  const bid = num(raw.bid), ask = num(raw.ask), mid = num(raw.mid) ?? (bid !== null && ask !== null ? (bid + ask) / 2 : null);
  if (bid === null || ask === null || mid === null || bid <= 0 || ask <= 0 || ask < bid) throw new MarketError('Cotización sin bid/ask válidos.');
  const ts = parseTs(raw.timestamp ?? raw.lastQuoteAt), reported = num(raw.quoteAgeSeconds);
  // Se confía en la edad que informa el servidor: un reloj desfasado del teléfono no invalida los datos.
  const age = reported !== null ? Math.max(0, reported) : ts !== null ? Math.max(0, (now - ts) / 1000) : null;
  return Object.freeze({
    symbol: sym, bid, ask, mid, spread: num(raw.spread) ?? ask - bid, dayPct: num(raw.dayDiffPercent), high: num(raw.high), low: num(raw.low),
    ts: ts ?? now - (age ?? 0) * 1000, rx: now, age0: age ?? 9999, stale0: raw.stale === true || age === null,
    source: String(raw.source ?? 'BiQuote'), marketState: String(raw.marketState ?? 'unknown').toLowerCase(), synthetic: false,
  });
}

const validBar = b => b.t !== null && [b.o, b.h, b.l, b.c].every(v => v !== null && v > 0) && b.h >= Math.max(b.o, b.c, b.l) && b.l <= Math.min(b.o, b.c, b.h);

/** Separa velas cerradas de la vela en formación. */
function finish(all, frame, now) {
  const map = new Map(); for (const b of all) map.set(b.t, b);
  const sorted = [...map.values()].sort((a, b) => a.t - b.t);
  let open = sorted.find(b => b.isOpen) ?? null, closed = sorted.filter(b => !b.isOpen);
  if (!open) { const last = closed.at(-1); if (last && last.t + frame.ms > now + 2000) { open = last; closed = closed.slice(0, -1); } }
  return { bars: closed.slice(-frame.limit), open: open ? { ...open, isOpen: true } : null };
}

export function normBars(payload, frame, now = Date.now()) {
  const src = Array.isArray(payload) ? payload : payload?.bars;
  if (!Array.isArray(src)) throw new MarketError(`Respuesta OHLC inválida para ${frame.id}.`);
  const bars = src.map(b => ({ t: parseTs(b.openTime ?? b.time), o: num(b.open), h: num(b.high), l: num(b.low), c: num(b.close), v: num(b.volume) ?? num(b.tickVolume) ?? 0, isOpen: b.isOpen === true })).filter(validBar);
  return finish(bars, frame, now);
}

/* ───────────── BiQuote ───────────── */
export async function biQuote(allowStale = false) {
  return normQuote(await getJson(`${CONFIG.biquote.base}/api/${CONFIG.symbol}?allowStale=${allowStale}`));
}

export async function biHistory(frame) {
  const q = new URLSearchParams({ interval: frame.interval, limit: String(frame.limit) });
  const payload = await getJson(`${CONFIG.biquote.base}/api/${CONFIG.symbol}/ohlc?${q}`);
  if (payload.symbol && String(payload.symbol).toUpperCase() !== CONFIG.symbol) throw new MarketError(`Historial de símbolo incorrecto: ${payload.symbol}.`);
  const out = normBars(payload, frame);
  if (out.bars.length < CONFIG.minBars) throw new MarketError(`${frame.id}: solo ${out.bars.length} velas cerradas (mínimo ${CONFIG.minBars}).`);
  return out;
}

/* ───────────── Gemini PAXG (respaldo; el spread real del libro es muy ancho, por eso se usa el último precio) ───────────── */
export async function gemQuote() {
  const t = await getJson(`${CONFIG.gemini.base}/v2/ticker/${CONFIG.gemini.symbol}`), last = num(t.close), bid = num(t.bid), ask = num(t.ask), open = num(t.open), now = Date.now();
  if (last === null || last <= 0) throw new MarketError('Gemini no devolvió precio.');
  return Object.freeze({
    symbol: CONFIG.symbol, bid: last, ask: last, mid: last, spread: 0, rawSpread: bid !== null && ask !== null ? ask - bid : null,
    dayPct: open ? ((last - open) / open) * 100 : null, high: num(t.high), low: num(t.low), ts: now, rx: now, age0: 0, stale0: false,
    source: 'Gemini PAXG', marketState: 'open', synthetic: true,
  });
}

export async function gemHistory(frame) {
  const rows = await getJson(`${CONFIG.gemini.base}/v2/candles/${CONFIG.gemini.symbol}/${frame.gem}`);
  if (!Array.isArray(rows)) throw new MarketError('Respuesta de velas inválida (Gemini).');
  const bars = rows.map(r => ({ t: num(r?.[0]), o: num(r?.[1]), h: num(r?.[2]), l: num(r?.[3]), c: num(r?.[4]), v: num(r?.[5]) ?? 0, isOpen: false })).filter(validBar);
  const out = finish(bars, frame, Date.now());
  if (out.bars.length < CONFIG.minBars) throw new MarketError(`${frame.id}: Gemini devolvió pocas velas.`);
  return out;
}

/* ───────────── Orquestador de datos ───────────── */
export class Market {
  constructor({ onQuote, onBars, onCandle, onStatus, getSource }) {
    this.onQuote = onQuote; this.onBars = onBars; this.onCandle = onCandle; this.onStatus = onStatus ?? (() => {});
    this.getSource = getSource ?? (() => 'auto');
    this.active = 'biquote'; this.connection = null; this.live = false; this.lastTickAt = 0; this.stopped = false;
  }

  /** Descarga el historial de las 4 temporalidades; si BiQuote falla (y el modo es auto) usa Gemini. */
  async loadHistory() {
    const src = this.getSource();
    const run = fn => Promise.all(CONFIG.frames.map(f => fn(f).then(data => ({ f, data }), error => ({ f, error }))));
    let results = [], used = 'biquote';
    if (src === 'gemini') { results = await run(gemHistory); used = 'gemini'; }
    else {
      results = await run(biHistory);
      if (results.filter(r => r.data).length < 3 && src === 'auto') {
        const alt = await run(gemHistory);
        if (alt.filter(r => r.data).length >= 3) { results = alt; used = 'gemini'; }
      }
    }
    if (used !== this.active) { this.active = used; this.onStatus(used === 'gemini' ? 'gemini' : 'rest', used === 'gemini' ? 'BiQuote no responde: usando el respaldo de Gemini (PAXG).' : 'BiQuote disponible de nuevo.'); }
    let ok = 0; const errors = [];
    for (const r of results) { if (r.data) { ok++; this.onBars(r.f.id, r.data); } else errors.push(`${r.f.id}: ${r.error.message}`); }
    return { ok, errors, source: used };
  }

  async loadQuote() {
    const q = this.active === 'gemini' ? await gemQuote() : await biQuote().catch(e => (e.status === 404 ? biQuote(true) : Promise.reject(e)));
    this.onQuote(q);
    return q;
  }

  async startStream() {
    const sr = globalThis.signalR;
    if (!sr?.HubConnectionBuilder) { this.onStatus('rest', 'SignalR no está disponible: se usará REST cada 5 s.'); return false; }
    const builder = new sr.HubConnectionBuilder()
      .withUrl(CONFIG.biquote.hub, { transport: sr.HttpTransportType?.WebSockets, skipNegotiation: true })
      .withAutomaticReconnect([0, 2000, 5000, 10000, 20000]);
    if (sr.LogLevel) builder.configureLogging(sr.LogLevel.Warning);
    const c = (this.connection = builder.build());
    c.serverTimeoutInMilliseconds = 30000; c.keepAliveIntervalInMilliseconds = 10000;
    c.on('ReceiveTick', tick => {
      if (this.active !== 'biquote') return;
      try { this.lastTickAt = Date.now(); this.onQuote(normQuote(tick)); } catch (e) { this.onStatus('log', e.message); }
    });
    c.on('ReceiveCandle', candle => {
      if (this.active !== 'biquote' || String(candle?.symbol ?? '').toUpperCase() !== CONFIG.symbol) return;
      const frame = CONFIG.frames.find(f => f.interval === candle.interval);
      const bar = frame && normBars({ bars: [{ ...candle, isOpen: false }] }, frame).bars[0];
      if (bar) this.onCandle(frame.id, bar);
    });
    c.onreconnecting(e => { this.live = false; this.onStatus('reconnecting', `Reconectando el flujo: ${e?.message ?? 'conexión interrumpida'}.`); });
    c.onreconnected(async () => {
      try { await this.subscribe(); this.live = true; this.onStatus('live', 'Flujo en vivo restablecido.'); } catch (e) { this.onStatus('rest', `Reconectó pero no pudo suscribirse: ${e.message}.`); }
    });
    c.onclose(e => { this.live = false; if (!this.stopped) this.onStatus('rest', `Flujo cerrado${e ? `: ${e.message}` : ''}. Se usa REST.`); });
    try {
      await c.start(); await this.subscribe(); this.live = true;
      this.onStatus('live', 'Flujo en vivo conectado (SignalR).');
      return true;
    } catch (e) {
      this.onStatus('rest', `SignalR no disponible (${e?.message ?? 'falló la conexión'}). Se usa REST.`);
      try { await c.stop(); } catch { /* ya cerrado */ }
      this.connection = null;
      return false;
    }
  }

  async subscribe() {
    await this.connection.invoke('Subscribe', [CONFIG.symbol]);
    for (const f of CONFIG.frames) await this.connection.invoke('SubscribeCandles', [CONFIG.symbol], f.interval);
  }

  stop() { this.stopped = true; this.live = false; try { this.connection?.stop(); } catch { /* nada */ } }
}
