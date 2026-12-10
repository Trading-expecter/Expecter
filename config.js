export const CONFIG = Object.freeze({
  appName: 'EXPECTER XAUUSD',
  version: '4.0.0',
  symbol: 'XAUUSD',
  provider: 'BiQuote.io',
  baseUrl: 'https://biquote.io',
  hubUrl: 'https://biquote.io/hubs/tick',
  // Quotes older than this are rejected even if a provider returns them.
  maxQuoteAgeSeconds: 180,
  restFallbackMs: 5000,
  historyRefreshMs: 45000,
  quoteHeartbeatMs: 15000,
  timeframes: Object.freeze([
    { id: 'H1', interval: '1h', ms: 60 * 60 * 1000, limit: 168 },
    { id: 'M30', interval: '30m', ms: 30 * 60 * 1000, limit: 192 },
    { id: 'M15', interval: '15m', ms: 15 * 60 * 1000, limit: 192 },
    { id: 'M5', interval: '5m', ms: 5 * 60 * 1000, limit: 288 },
  ]),
  minBars: 60,
  openRouterEndpoint: 'https://openrouter.ai/api/v1/chat/completions',
  defaultAiModel: 'openrouter/free',
  storagePrefix: 'expecter4',
});
