import { CONFIG } from './config.js';
import { safeNumber } from './utils.js';

export class MarketDataError extends Error {
  constructor(message, status = 0, code = 'market_data_error') {
    super(message);
    this.name = 'MarketDataError';
    this.status = status;
    this.code = code;
  }
}

function parseTime(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function quoteAgeSeconds(quote, nowMs = Date.now()) {
  if (!quote || !Number.isFinite(quote.timestamp)) return Infinity;
  return (nowMs - quote.timestamp) / 1000;
}

export function normalizeQuote(raw, nowMs = Date.now(), maxAgeSeconds = CONFIG.maxQuoteAgeSeconds) {
  if (!raw || typeof raw !== 'object') {
    throw new MarketDataError('BiQuote devolvió una cotización vacía.', 0, 'invalid_quote');
  }

  const symbol = String(raw.symbol ?? '').trim().toUpperCase();
  if (symbol !== CONFIG.symbol) {
    throw new MarketDataError(`Símbolo rechazado: se esperaba ${CONFIG.symbol} y llegó ${symbol || 'vacío'}.`, 0, 'wrong_symbol');
  }

  const bid = safeNumber(raw.bid);
  const ask = safeNumber(raw.ask);
  const mid = safeNumber(raw.mid) ?? (bid !== null && ask !== null ? (bid + ask) / 2 : null);
  if (bid === null || ask === null || mid === null || bid <= 0 || ask <= 0 || mid <= 0 || ask < bid) {
    throw new MarketDataError('La cotización no contiene bid/ask/mid válidos.', 0, 'invalid_prices');
  }

  const timestampMs = parseTime(raw.timestamp ?? raw.lastQuoteAt);
  const reportedAge = safeNumber(raw.quoteAgeSeconds);
  const timestampAge = timestampMs !== null ? (nowMs - timestampMs) / 1000 : null;
  if (raw.stale === true || (reportedAge === null && timestampAge === null)) {
    throw new MarketDataError('BiQuote no informó una hora verificable o marcó el precio como vencido.', 0, 'unknown_freshness');
  }
  if (timestampAge !== null && timestampAge < -15) {
    throw new MarketDataError('La hora de la cotización está en el futuro; se rechaza por seguridad.', 0, 'invalid_timestamp');
  }
  // Never trust a fresh age field when its timestamp tells a different story.
  const ageSeconds = Math.max(reportedAge ?? 0, timestampAge ?? 0);
  if (ageSeconds > maxAgeSeconds) {
    throw new MarketDataError(`Cotización vencida (${Math.round(ageSeconds)} s).`, 0, 'stale_quote');
  }

  return Object.freeze({
    symbol,
    bid,
    ask,
    mid,
    spread: safeNumber(raw.spread) ?? ask - bid,
    dayDiffPercent: safeNumber(raw.dayDiffPercent),
    high: safeNumber(raw.high),
    low: safeNumber(raw.low),
    timestamp: timestampMs ?? nowMs - ageSeconds * 1000,
    ageSeconds: Math.max(0, ageSeconds),
    source: String(raw.source ?? CONFIG.provider),
    marketState: String(raw.marketState ?? 'unknown'),
  });
}

export function normalizeBars(payload, interval, nowMs = Date.now()) {
  const source = Array.isArray(payload) ? payload : payload?.bars;
  if (!Array.isArray(source)) {
    throw new MarketDataError(`Respuesta OHLC inválida para ${interval}.`, 0, 'invalid_bars');
  }

  const valid = source.map(bar => {
    const openTime = parseTime(bar.openTime ?? bar.time);
    const open = safeNumber(bar.open);
    const high = safeNumber(bar.high);
    const low = safeNumber(bar.low);
    const close = safeNumber(bar.close);
    if (openTime === null || [open, high, low, close].some(v => v === null)) return null;
    if (Math.min(open, high, low, close) <= 0 || high < Math.max(open, close, low) || low > Math.min(open, close, high)) return null;
    return {
      openTime,
      open, high, low, close,
      volume: safeNumber(bar.volume) ?? 0,
      tickVolume: safeNumber(bar.tickVolume) ?? 0,
      isOpen: bar.isOpen === true,
      interval,
    };
  }).filter(Boolean);

  const unique = new Map();
  for (const bar of valid) unique.set(bar.openTime, bar);
  const sorted = [...unique.values()].sort((a, b) => a.openTime - b.openTime);
  const openBar = sorted.find(bar => bar.isOpen) ?? null;
  const closedBars = sorted.filter(bar => !bar.isOpen && bar.openTime < nowMs);
  return { closedBars, openBar };
}

async function getJson(path, { signal, timeoutMs = 12000 } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(`${CONFIG.baseUrl}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    });
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { /* status below explains it */ }
    if (!response.ok) {
      const message = data.message || data.error || `HTTP ${response.status}`;
      throw new MarketDataError(message, response.status, response.status === 404 ? 'no_tick_data' : 'http_error');
    }
    return data;
  } catch (error) {
    if (error instanceof MarketDataError) throw error;
    if (error?.name === 'AbortError') throw new MarketDataError('Tiempo de espera agotado al consultar BiQuote.', 0, 'timeout');
    throw new MarketDataError(`No se pudo conectar con BiQuote: ${error?.message ?? 'error de red'}`, 0, 'network_error');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

export async function fetchQuote(options = {}) {
  const raw = await getJson(`/api/${CONFIG.symbol}?allowStale=false`, options);
  return normalizeQuote(raw);
}

export async function fetchHistory(timeframe, options = {}) {
  const query = new URLSearchParams({ interval: timeframe.interval, limit: String(timeframe.limit) });
  const payload = await getJson(`/api/${CONFIG.symbol}/ohlc?${query}`, options);
  const symbol = String(payload.symbol ?? CONFIG.symbol).toUpperCase();
  if (symbol !== CONFIG.symbol) throw new MarketDataError(`Historial de símbolo incorrecto: ${symbol}`, 0, 'wrong_history_symbol');
  const normalized = normalizeBars(payload, timeframe.interval);
  if (normalized.closedBars.length < CONFIG.minBars) {
    throw new MarketDataError(`${timeframe.id}: solo hay ${normalized.closedBars.length} velas cerradas; se necesitan ${CONFIG.minBars}.`, 0, 'insufficient_history');
  }
  return normalized;
}

export class BiquoteStream {
  constructor({ onTick, onCandle, onStatus, onLog } = {}) {
    this.onTick = onTick ?? (() => {});
    this.onCandle = onCandle ?? (() => {});
    this.onStatus = onStatus ?? (() => {});
    this.onLog = onLog ?? (() => {});
    this.connection = null;
    this.stopped = false;
    this.started = false;
  }

  async start() {
    const signalR = globalThis.signalR;
    if (!signalR?.HubConnectionBuilder) {
      this.onStatus('fallback', 'SignalR no está disponible; se usará REST cada 5 s.');
      return false;
    }

    const builder = new signalR.HubConnectionBuilder()
      .withUrl(CONFIG.hubUrl, {
        transport: signalR.HttpTransportType?.WebSockets,
        skipNegotiation: true,
      })
      .withAutomaticReconnect([0, 2000, 5000, 10000, 20000]);

    if (signalR.LogLevel) builder.configureLogging(signalR.LogLevel.Warning);
    this.connection = builder.build();
    this.connection.serverTimeoutInMilliseconds = 30000;
    this.connection.keepAliveIntervalInMilliseconds = 10000;

    this.connection.on('ReceiveTick', tick => {
      try {
        const normalized = normalizeQuote(tick);
        this.onTick(normalized);
      } catch (error) {
        this.onLog(error.message);
      }
    });

    this.connection.on('ReceiveCandle', candle => {
      const symbol = String(candle?.symbol ?? '').trim().toUpperCase();
      if (symbol !== CONFIG.symbol) {
        this.onLog(`Vela ignorada: símbolo incorrecto (${symbol || 'vacío'}).`);
        return;
      }
      this.onCandle(candle);
    });

    this.connection.onreconnecting(error => {
      this.started = false;
      this.onStatus('reconnecting', `Reconectando flujo: ${error?.message ?? 'conexión interrumpida'}`);
    });

    this.connection.onreconnected(async () => {
      try {
        await this.subscribeAll();
        this.started = true;
        this.onStatus('live', 'Flujo SignalR reconectado y suscripciones restauradas.');
      } catch (error) {
        this.onStatus('fallback', `Reconectó, pero no pudo suscribirse: ${error.message}`);
      }
    });

    this.connection.onclose(error => {
      this.started = false;
      if (!this.stopped) this.onStatus('fallback', `Flujo SignalR desconectado: ${error?.message ?? 'sin conexión'}. REST cada 5 s.`);
    });

    try {
      await this.connection.start();
      await this.subscribeAll();
      this.started = true;
      this.onStatus('live', 'SignalR conectado; suscrito solo a XAUUSD.');
      return true;
    } catch (error) {
      this.onStatus('fallback', `SignalR no disponible: ${error?.message ?? 'falló la conexión'}. REST cada 5 s.`);
      try { await this.connection.stop(); } catch { /* ignore */ }
      this.connection = null;
      return false;
    }
  }

  async subscribeAll() {
    if (!this.connection) return;
    // BiQuote's documented contract expects string[] rather than a single string.
    await this.connection.invoke('Subscribe', [CONFIG.symbol]);
    for (const timeframe of CONFIG.timeframes) {
      await this.connection.invoke('SubscribeCandles', [CONFIG.symbol], timeframe.interval);
    }
  }

  async stop() {
    this.stopped = true;
    this.started = false;
    try { await this.connection?.stop(); } catch { /* ignore */ }
  }
}
