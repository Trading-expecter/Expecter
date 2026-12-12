// budget.js — presupuesto de tokens para APIs con límite por minuto (TPM).
// Groq, plan gratuito: 8.000 tokens por minuto y por modelo, y el límite cuenta ENTRADA + SALIDA
// (el max_completion_tokens se reserva por adelantado). Sin DOM ni dependencias: corre en navegador y en Node.
import { clamp } from './util.js';

export const DEFAULT_TPM = 8000;

/**
 * Estimación de tokens al estilo Qwen (BPE multilingüe): cada DÍGITO es un token, las palabras cuestan
 * ~1 token cada 3.4 letras, los signos ~1 cada 2 caracteres y un salto de línea 1. Por eso las velas
 * (todo cifras) pesan ~1 token por carácter y no ~1 por cada 3.4 como el texto corriente.
 * Es una estimación: ai.js la calibra con el "usage" real que devuelve la API.
 */
export function estimateTokens(text) {
  const toks = String(text ?? '').match(/\p{N}|\p{L}+|[^\s\p{L}\p{N}]+|\s+/gu) ?? [];
  let t = 0;
  for (let i = 0; i < toks.length; i++) {
    const s = toks[i];
    if (/^\p{N}$/u.test(s)) t += 1;
    else if (/^\p{L}/u.test(s)) t += Math.ceil(s.length / 3.4);
    else if (/^\s/.test(s)) t += s.includes('\n') ? 1 : (/^\p{N}/u.test(toks[i + 1] ?? '') ? 1 : 0);
    else { let c = 0; for (const ch of s) c += ch.charCodeAt(0) > 127 ? 2 : 0.5; t += Math.max(1, Math.ceil(c)); }
  }
  return t;
}

/** Salida mínima útil (JSON de la respuesta + razonamiento oculto) según el esfuerzo de razonamiento. */
export const OUT_NEED = Object.freeze({ none: 1500, low: 2300, medium: 4000, high: 6500 });
export const EFFORTS = Object.freeze(['none', 'low', 'medium', 'high']);

/** El mayor esfuerzo (sin pasar del pedido) cuya salida mínima cabe en `cap` tokens. */
export function pickEffort(requested, cap) {
  const i = EFFORTS.indexOf(requested);
  for (let k = i < 0 ? 2 : i; k >= 0; k--) if (cap >= OUT_NEED[EFFORTS[k]]) return EFFORTS[k];
  return 'none';
}

/** Lee lo que Groq cuenta en un error: "(TPM): Limit 8000, Used 1200, Requested 9500". */
export function parseLimits(message) {
  const m = String(message ?? '');
  const g = re => { const x = re.exec(m); return x ? Number(x[1]) : null; };
  return {
    unit: /\((TPM|TPD|RPM|RPD|ITPM|OTPM)\)/i.exec(m)?.[1]?.toUpperCase() ?? null,
    limit: g(/Limit\s+(\d+)/i), used: g(/Used\s+(\d+)/i), requested: g(/Requested\s+(\d+)/i),
  };
}

/** "Please try again in 6m50.832s" → 411 (segundos). 0 si el mensaje no lo dice. */
export function parseRetryIn(message) {
  const m = /try again in\s+((?:\d+(?:\.\d+)?(?:ms|h|m|s)\s*)+)/i.exec(String(message ?? ''));
  if (!m) return 0;
  const unit = { ms: 0.001, s: 1, m: 60, h: 3600 };
  let s = 0;
  for (const [, v, u] of m[1].matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/gi)) s += Number(v) * unit[u.toLowerCase()];
  return Math.ceil(s);
}

/** "45 s", "7 min", "3.2 h". */
export function fmtWait(sec) {
  const s = Math.max(0, Math.round(sec));
  return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
}

/** Cuánto se ha gastado en el último minuto, para esperar antes de pedir en vez de recibir un 429. */
export class TokenWindow {
  constructor(spanMs = 60000, now = () => Date.now()) { this.span = spanMs; this.now = now; this.items = []; }
  clear() { this.items = []; }
  used(t = this.now()) { let n = 0; for (const e of this.items) if (e.t > t - this.span) n += e.n; return n; }
  add(n, t = this.now()) {
    this.items = this.items.filter(e => e.t > t - this.span);
    const e = { t, n: Math.max(0, Math.round(n)) };
    this.items.push(e);
    return e;
  }
  set(e, n) { if (e) e.n = Math.max(0, Math.round(n)); }
  drop(e) { this.items = this.items.filter(x => x !== e); }
  /** Milisegundos que hay que esperar para que quepan `need` tokens más sin pasar de `limit` (0 = ya caben). */
  waitFor(need, limit, t = this.now()) {
    if (need > limit) return Infinity;
    const times = [t, ...this.items.map(e => e.t + this.span)].filter(x => x >= t).sort((a, b) => a - b);
    for (const x of times) if (this.used(x) + need <= limit) return Math.max(0, x - t);
    return this.span;
  }
}

/** Razón real/estimada de tokens de entrada, aprendida del "usage" de la API (por clave, p. ej. modelo|nivel). */
export class Calibration {
  constructor(start = 1.05) { this.start = start; this.m = new Map(); }
  clear() { this.m.clear(); }
  get(key) { return this.m.get(key) ?? this.start; }
  /** Respuesta correcta: media móvil entre lo anterior y lo medido (con un 3 % de holgura). */
  learn(key, est, real) {
    if (!(est > 150) || !(real > 0)) return;
    const r = clamp((real / est) * 1.03, 0.6, 2.5), prev = this.m.get(key);
    this.m.set(key, prev === undefined ? r : prev * 0.5 + r * 0.5);
  }
  /** Error 413: la estimación se quedó corta; sube el factor de inmediato. */
  raise(key, est, real) {
    if (!(est > 150) || !(real > 0)) return;
    this.m.set(key, Math.max(this.get(key), clamp((real / est) * 1.05, 0.6, 2.5)));
  }
}
