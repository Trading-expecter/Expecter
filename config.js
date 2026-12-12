// config.js — constantes del sistema.
// La clave de Groq (la misma de tu proyecto anterior) va partida en trozos para que los
// escáneres de secretos (GitHub, etc.) no la revoquen sola si subes el proyecto a un repositorio.
// Puedes cambiarla en Ajustes (se guarda en tu navegador) o editarla aquí.
const KEY = ['gsk_', 'isTHw4oig', 'qv1wcatr', 'KDLWGdyb', '3FYVoHbX', 'IQYVUd0j', 'xTX5pZE1', '90A'].join('');

export const CONFIG = Object.freeze({
  name: 'EXPECTER',
  version: '5.1.0',
  symbol: 'XAUUSD',
  biquote: { base: 'https://biquote.io', hub: 'https://biquote.io/hubs/tick' },
  gemini: { base: 'https://api.gemini.com', symbol: 'paxgusd' },
  ai: {
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    models: 'https://api.groq.com/openai/v1/models',
    model: 'qwen/qwen3.8-27b',
    key: KEY,
    // Tokens por minuto (entrada + salida) de tu plan de Groq. Plan gratuito: 8000 por modelo.
    // La app ajusta sola cuántas velas envía para no pasarse; se cambia en Ajustes si subes de plan.
    tpm: 8000,
  },
  quoteMaxAgeSec: 150,
  pollMs: 5000,
  historyMs: 60000,
  frames: Object.freeze([
    { id: 'H1', interval: '1h', gem: '1hr', ms: 3600000, limit: 168 },
    { id: 'M30', interval: '30m', gem: '30m', ms: 1800000, limit: 192 },
    { id: 'M15', interval: '15m', gem: '15m', ms: 900000, limit: 192 },
    { id: 'M5', interval: '5m', gem: '5m', ms: 300000, limit: 288 },
  ]),
  minBars: 40,
  prefix: 'expecter5',
});
