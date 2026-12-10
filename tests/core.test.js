import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../config.js';
import { MarketDataError, normalizeBars, normalizeQuote, fetchQuote, fetchHistory, BiquoteStream, quoteAgeSeconds } from '../biquote.js';
import { analyzeMultiTimeframe, detectFvgs, findPivots } from '../indicators.js';

const now = Date.now();
const validQuote = (overrides = {}) => ({
  symbol: 'XAUUSD', bid: 2300.10, ask: 2300.30, mid: 2300.20,
  spread: 0.20, timestamp: new Date(now).toISOString(),
  quoteAgeSeconds: 0, stale: false, marketState: 'open', source: 'ScoreCM.com',
  ...overrides,
});

function candles(count = 70, intervalMs = 300000) {
  const result = [];
  for (let i = 0; i < count; i += 1) {
    const base = 2300 + i * 0.1;
    result.push({
      openTime: new Date(now - (count - i) * intervalMs).toISOString(),
      open: base, high: base + 0.35, low: base - 0.25, close: base + 0.12,
      volume: 0, tickVolume: 10 + i, isOpen: false,
    });
  }
  return result;
}

test('acepta solo una cotización XAUUSD fresca y con Bid/Ask/Mid válidos', () => {
  const quote = normalizeQuote(validQuote(), now);
  assert.equal(quote.symbol, 'XAUUSD');
  assert.equal(quote.mid, 2300.20);
  assert.equal(quote.ageSeconds, 0);
});

test('rechaza un tick de otro símbolo (regresión del error anterior)', () => {
  assert.throws(
    () => normalizeQuote(validQuote({ symbol: 'EURUSD' }), now),
    error => error instanceof MarketDataError && error.code === 'wrong_symbol',
  );
});

test('rechaza cotizaciones vencidas o sin hora verificable', () => {
  assert.throws(() => normalizeQuote(validQuote({ quoteAgeSeconds: 2318 }), now), /Cotización vencida/);
  assert.throws(() => normalizeQuote(validQuote({ timestamp: undefined, quoteAgeSeconds: undefined }), now), /hora verificable/);
});

test('no confía en quoteAgeSeconds si el timestamp contradice la frescura', () => {
  assert.throws(() => normalizeQuote(validQuote({ timestamp: new Date(now - 240000).toISOString(), quoteAgeSeconds: 0 }), now), /Cotización vencida/);
  const quote = normalizeQuote(validQuote({ timestamp: new Date(now - 45000).toISOString(), quoteAgeSeconds: 0 }), now);
  assert.ok(quoteAgeSeconds(quote, now + 5000) >= 49 && quoteAgeSeconds(quote, now + 5000) <= 51);
});

test('rechaza precios inválidos y spread invertido', () => {
  assert.throws(() => normalizeQuote(validQuote({ bid: 0 }), now), /bid\/ask\/mid válidos/);
  assert.throws(() => normalizeQuote(validQuote({ bid: 2301, ask: 2300 }), now), /bid\/ask\/mid válidos/);
});

test('normaliza OHLC, ordena velas y excluye la vela abierta', () => {
  const raw = [
    { openTime: new Date(now).toISOString(), open: 2, high: 3, low: 1, close: 2.5, isOpen: true },
    { openTime: new Date(now - 60000).toISOString(), open: 2, high: 2.7, low: 1.8, close: 2.4, isOpen: false },
    { openTime: new Date(now - 120000).toISOString(), open: 1.8, high: 2.2, low: 1.5, close: 2, isOpen: false },
  ];
  const data = normalizeBars({ bars: raw }, '1m', now);
  assert.equal(data.closedBars.length, 2);
  assert.equal(data.closedBars[0].open, 1.8);
  assert.equal(data.openBar.isOpen, true);
});

test('detecta una FVG alcista de tres velas no mitigada', () => {
  const bars = candles(12);
  bars[2].high = 2300;
  bars[3].low = 2300.5;
  bars[4].low = 2301.2;
  bars[4].high = 2301.6;
  bars[4].open = 2301.25;
  bars[4].close = 2301.5;
  // The subsequent candles remain above the gap, leaving it unmitigated.
  const zones = detectFvgs(bars);
  assert.ok(zones.some(zone => zone.direction === 'BULLISH' && zone.bottom === 2300 && zone.top === 2301.2));
});

test('no genera una señal cuando no hay cotización vigente', () => {
  const series = Object.fromEntries(['H1', 'M30', 'M15', 'M5'].map(id => [id, candles(70, 300000)]));
  const result = analyzeMultiTimeframe(series, null);
  assert.equal(result.status, 'NO_TRADE');
  assert.equal(result.setup, null);
  assert.match(result.reason, /cotización válida/i);
});

test('fetchQuote usa el endpoint estricto allowStale=false', async () => {
  const originalFetch = globalThis.fetch;
  let requested = '';
  globalThis.fetch = async url => {
    requested = String(url);
    return new Response(JSON.stringify(validQuote()), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const quote = await fetchQuote();
    assert.equal(quote.symbol, 'XAUUSD');
    assert.match(requested, /\/api\/XAUUSD\?allowStale=false$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchHistory usa interval/limit y devuelve solo velas cerradas', async () => {
  const originalFetch = globalThis.fetch;
  let requested = '';
  const tf = CONFIG.timeframes.find(item => item.id === 'M5');
  const rawBars = candles(65);
  rawBars.push({ ...rawBars.at(-1), openTime: new Date(now + 1000).toISOString(), isOpen: true });
  globalThis.fetch = async url => {
    requested = String(url);
    return new Response(JSON.stringify({ symbol: 'XAUUSD', interval: '5m', bars: rawBars }), { status: 200 });
  };
  try {
    const data = await fetchHistory(tf);
    assert.equal(data.closedBars.length, 65);
    assert.ok(data.openBar);
    assert.match(requested, /interval=5m/);
    assert.match(requested, /limit=288/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('SignalR subscribe contract sends XAUUSD as an array and subscribes all candle frames', async () => {
  const originalSignalR = globalThis.signalR;
  const calls = [];
  class MockConnection {
    on() {}
    onreconnecting() {}
    onreconnected() {}
    onclose() {}
    async start() {}
    async invoke(...args) { calls.push(args); }
    async stop() {}
  }
  class MockBuilder {
    withUrl(url, options) { calls.push(['withUrl', url, options]); return this; }
    withAutomaticReconnect() { return this; }
    configureLogging() { return this; }
    build() { return new MockConnection(); }
  }
  globalThis.signalR = { HubConnectionBuilder: MockBuilder, HttpTransportType: { WebSockets: 1 }, LogLevel: { Warning: 2 } };
  try {
    const statuses = [];
    const stream = new BiquoteStream({ onStatus: (kind) => statuses.push(kind) });
    assert.equal(await stream.start(), true);
    assert.ok(calls.some(call => call[0] === 'Subscribe' && Array.isArray(call[1]) && call[1][0] === 'XAUUSD'));
    assert.equal(calls.filter(call => call[0] === 'SubscribeCandles').length, CONFIG.timeframes.length);
    await stream.stop();
  } finally {
    globalThis.signalR = originalSignalR;
  }
});

test('la IA no puede convertir NO_TRADE en LONG/SHORT y solo resalta IDs existentes', async () => {
  const { requestAiAnalysis } = await import('../ai.js');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({
      headline: 'Contexto mixto', bias: 'LONG', summary: 'El motor sigue esperando confirmación.',
      risks: ['Falta confirmación.'], highlightIds: ['VALID-FVG', 'ID-INVENTADO'],
    }) } }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  try {
    const result = await requestAiAnalysis({
      apiKey: 'test-key', model: 'openrouter/free',
      quote: { symbol: 'XAUUSD', bid: 2000, ask: 2000.2, mid: 2000.1, spread: 0.2, ageSeconds: 0, marketState: 'open' },
      analysis: { status: 'NO_TRADE', frames: {}, overlays: [{ id: 'VALID-FVG' }] },
    });
    assert.equal(result.bias, 'WAIT');
    assert.deepEqual(result.highlightIds, ['VALID-FVG']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
