// ai.js — la IA manda. Aquí vive el prompt, el esquema de respuesta, la llamada al modelo y la
// sanitización (que solo corrige formato y rangos; nunca discute la estrategia de la IA).
import { clamp, round, num, pos, text, hm, md } from './util.js';
import { DETAIL, FRAME_IDS, aiFeatures, mergeParams } from './engine.js';

export class AiError extends Error {
  constructor(message, status = 0, retryAfter = 0) { super(message); this.name = 'AiError'; this.status = status; this.retryAfter = retryAfter; }
}

/* ───────────── Esquema de respuesta (compatible con strict: todo requerido, 0/'' = "no aplica") ───────────── */
const str = description => ({ type: 'string', description });
const int = description => ({ type: 'integer', description });
const numb = description => ({ type: 'number', description });
const en = (values, description) => ({ type: 'string', enum: values, description });
const arr = items => ({ type: 'array', items });
const obj = properties => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const layer = en(['keep', 'on', 'off'], 'keep = sin cambio');

export const SCHEMA = obj({
  decision: en(['LONG', 'SHORT', 'WAIT'], 'Tu veredicto de mercado ahora.'),
  confidence: int('0-100.'),
  headline: str('Titular, máx. 70 caracteres.'),
  thesis: str('Análisis en 3-6 frases: contexto, estructura, zona, gatillo y riesgo. Máx. 800 caracteres.'),
  reply: str('Respuesta breve al mensaje del usuario; vacío si no hubo mensaje.'),
  manage: en(['NEW', 'KEEP', 'ADJUST', 'CLOSE', 'NONE'], 'NEW = abrir/reemplazar plan; KEEP = mantener; ADJUST = mover SL/TP; CLOSE = cerrar o cancelar; NONE = sin plan.'),
  plan: obj({
    orderType: en(['MARKET', 'LIMIT', 'STOP', 'NONE'], 'Tipo de orden.'),
    entry: numb('Precio de entrada; 0 si MARKET o NONE.'),
    stopLoss: numb('Stop loss; 0 si no aplica.'),
    takeProfit: numb('Take profit; 0 si no aplica.'),
    breakEvenAt: numb('Precio donde mover el SL a la entrada; 0 = no.'),
    expiresMin: int('Minutos de validez de la orden pendiente; 0 = por defecto.'),
    invalidation: str('Qué anula la idea. Máx. 160 caracteres.'),
  }),
  timeframes: arr(obj({ tf: en(FRAME_IDS, 'Temporalidad.'), bias: en(['BULL', 'BEAR', 'RANGE'], 'Sesgo.'), note: str('Máx. 90 caracteres.') })),
  checklist: arr(obj({ label: str('Condición, máx. 50 caracteres.'), ok: { type: 'boolean' }, detail: str('Máx. 100 caracteres.') })),
  scenarios: arr(obj({ name: str('Máx. 40 caracteres.'), probability: int('0-100.'), trigger: str('Condición con precio.'), target: numb('Precio objetivo; 0 si no aplica.') })),
  risks: arr({ type: 'string' }),
  chart: arr(obj({
    kind: en(['line', 'zone'], 'Tipo de dibujo.'), tf: en(['ALL', ...FRAME_IDS], 'Temporalidad donde se ve.'),
    price: numb('Para line; 0 si zone.'), top: numb('Para zone; 0 si line.'), bottom: numb('Para zone; 0 si line.'),
    label: str('Máx. 28 caracteres.'), tone: en(['bull', 'bear', 'info', 'ai'], 'Color.'),
  })),
  ui: obj({
    view: en(['', 'chart', 'plan', 'ai', 'journal'], 'Pestaña a mostrar; vacío = no cambiar.'),
    timeframe: en(['', ...FRAME_IDS], 'Temporalidad del gráfico; vacío = no cambiar.'),
    layers: obj({ ema: layer, fvg: layer, ob: layer, levels: layer, sessions: layer, ai: layer }),
    banner: obj({ text: str('Aviso destacado bajo el precio; vacío = ocultar.'), tone: en(['info', 'bull', 'bear', 'warn'], 'Tono.') }),
    accent: en(['', 'gold', 'cyan', 'violet', 'rose', 'lime'], 'Color de acento de la página; vacío = no cambiar.'),
    notes: str('Notas visibles en la pestaña IA; vacío = no cambiar. Máx. 400 caracteres.'),
  }),
  engine: obj({
    emaFast: int('5-60; 0 = sin cambio.'), emaSlow: int('20-200; 0 = sin cambio.'), pivot: int('2-8; 0 = sin cambio.'),
    fvgMinAtr: numb('0.02-0.8; 0 = sin cambio.'), atrPeriod: int('5-40; 0 = sin cambio.'),
    detail: en(['', 'compact', 'normal', 'wide'], 'Cantidad de velas que recibirás; vacío = sin cambio.'),
  }),
  alerts: arr(obj({
    price: numb('Nivel.'), when: en(['above', 'below', 'close_above', 'close_below'], 'Condición.'),
    tf: en(FRAME_IDS, 'Para close_*.'), message: str('Máx. 100 caracteres.'), then: en(['notify', 'analyze'], 'analyze = el motor te vuelve a llamar.'),
  })),
  nextReviewSec: int('Segundos hasta tu próxima revisión (60-1800).'),
  lesson: str('Regla aprendida para tu memoria; vacío si no hay. Máx. 200 caracteres.'),
});

export const REVIEW_SCHEMA = obj({
  grade: en(['A', 'B', 'C', 'D'], 'Calidad de la decisión (no del resultado).'),
  verdict: str('Qué salió bien o mal, máx. 280 caracteres.'),
  lesson: str('Regla concreta para operaciones futuras, máx. 200 caracteres.'),
});

/* ───────────── Prompt ───────────── */
export const SYSTEM = `Eres EXPECTER-IA: el trader y analista principal de XAUUSD (oro spot). TÚ tomas todas las decisiones: dirección, entrada, stop loss y take profit. El motor del programa no opina: solo calcula indicadores, ejecuta tu plan al pie de la letra y obedece lo que pidas en tu JSON (dibujos, parámetros, alertas, interfaz). Nunca esperes a que el motor "confirme" nada.

DATOS: recibes velas OHLC reales (H1, M30, M15, M5; hora UTC; la vela con * se está formando), bid/ask, indicadores y estructura calculados por el motor (EMA, RSI, MACD, ADX, Bollinger, ATR en USD, BOS/CHOCH, FVG, order blocks, barridos de liquidez, niveles de día/semana/sesiones, soportes y resistencias, números redondos), tu plan actual, tus últimos resultados y tus lecciones. Los indicadores son apoyo: contrástalos siempre con las velas. "barsAgo" = velas cerradas atrás (0 = la última cerrada).

MÉTODO, de arriba abajo:
1. H1/M30: tendencia, estructura, rango y dónde está el precio respecto a niveles y liquidez.
2. M15: zona de interés (order block, FVG, retroceso a EMA, nivel barrido) y de qué lado está la liquidez.
3. M5: gatillo (rechazo, CHOCH/BOS, cierre de fuerza, barrido y recuperación). Nombra siempre el gatillo.
4. Sesiones del oro: rango asiático, barrido en Londres, continuación o reversión en Nueva York. Si la volatilidad (atrPct) se dispara de golpe puede haber noticia: baja la confianza o espera.
5. Sin ventaja clara: decision=WAIT y di exactamente qué debe pasar (con precios) para entrar. Esperar es una decisión válida; una entrada mediocre no.

OPERACIÓN:
- SL en el nivel que invalida la idea (más allá del swing o la zona) más un colchón de al menos max(1.5×spread, 0.25×ATR M5). TP en liquidez real (swing, PDH/PDL, extremo de sesión, número redondo) dejando margen al spread. Busca R:R mínimo 1.5; si el mercado no lo da, WAIT.
- orderType: MARKET (entra ya: ask en LONG, bid en SHORT) solo si el gatillo ya se produjo; LIMIT para retrocesos a una zona; STOP para rupturas. En LIMIT/STOP la entrada debe quedar a menos de ~3×ATR M15 del precio y caducar (expiresMin) cuando la idea deje de valer.
- LONG: SL < entrada < TP. SHORT: TP < entrada < SL. Precios con 2 decimales, coherentes con las velas recibidas.
- Con plan en curso decide manage: KEEP, ADJUST (mover SL/TP/breakEvenAt; típico break-even tras +1R o trailing bajo la estructura), CLOSE (salir ya o cancelar la orden pendiente) o NEW (reemplazar). No abras un plan contrario sin cerrar el actual.
- Si marketState es closed o la cotización está vencida: decision=WAIT.
- Confianza honesta de 0 a 100; por debajo de 55 prefiere WAIT. Aprende de tu historial: no repitas una idea que acaba de fallar sin evidencia nueva.

CONTROL DE LA PÁGINA (todo opcional; deja listas vacías y valores neutros si no hace falta):
- chart: líneas y zonas que apoyen tu tesis (máx. 12) con etiqueta corta. Cada análisis REEMPLAZA tus dibujos anteriores: vuelve a incluir los que sigan vigentes.
- alerts: avisos por precio o por cierre de vela; con then="analyze" el motor te vuelve a llamar cuando se cumplan.
- engine: ajusta parámetros del motor (EMA, pivote, FVG, ATR, detalle de velas) solo si mejora tu lectura. 0 o "" = sin cambios.
- ui: cambia la pestaña (solo ante algo importante), la temporalidad del gráfico, las capas visibles, el banner, el color de acento y las notas.
- checklist y scenarios: tu lista de verificación y escenarios alternativos con probabilidad y disparador.
- lesson: una regla breve aprendida, o vacío. nextReviewSec: cuándo quieres volver a mirar (60-1800 s; menos si hay plan en curso o setup inminente).

Responde SOLO con un objeto JSON válido que siga el esquema, en español, sin texto fuera del JSON. No inventes datos, noticias ni precios.`;

const n2 = v => (Number.isFinite(v) ? String(+v.toFixed(2)) : 's/d');
const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

function candleBlock(fr, count) {
  const bars = (fr?.bars ?? []).slice(-count), rows = [];
  let day = '';
  for (const b of bars) {
    if (md(b.t) !== day) { day = md(b.t); rows.push(`[${day}]`); }
    rows.push(`${hm(b.t)} ${n2(b.o)} ${n2(b.h)} ${n2(b.l)} ${n2(b.c)}`);
  }
  const o = fr?.open;
  if (o) rows.push(`${hm(o.t)}* ${n2(o.o)} ${n2(o.h)} ${n2(o.l)} ${n2(o.c)}`);
  return rows.join('\n');
}

function planLine(p, pnl, now) {
  if (!p || p.status === 'CLOSED') return 'Ninguno.';
  const base = `${p.dir} ${p.type}, SL ${n2(p.sl)}, TP ${n2(p.tp)}${p.be ? `, break-even en ${n2(p.be)}` : ''}`;
  if (p.status === 'PENDING') return `ORDEN PENDIENTE: ${base}, entrada ${n2(p.entry)}, expira en ${Math.max(0, Math.round((p.expiresAt - now) / 60000))} min. Motivo: ${p.headline}`;
  return `EN CURSO desde hace ${Math.round((now - p.filledAt) / 60000)} min: ${base}, entró a ${n2(p.fillPrice)}, P/L ${n2(pnl?.pts)} USD (${n2(pnl?.r)}R), máx a favor ${n2(p.mfe)}, máx en contra ${n2(p.mae)}${p.beDone ? ', SL ya en break-even' : ''}. Motivo: ${p.headline}`;
}

export function buildPrompt(ctx, { note = '', detail } = {}) {
  const d = DETAIL[detail || ctx.params?.detail] ?? DETAIL.normal, q = ctx.quote, an = ctx.an, L = [];
  const date = new Date(ctx.now);
  L.push('# MERCADO');
  L.push(`Ahora (UTC): ${date.toISOString().slice(0, 16).replace('T', ' ')}, ${DAYS[date.getUTCDay()]}. Fuente: ${q.source}. Estado del mercado: ${q.marketState}. Cotización ${q.fresh ? 'vigente' : 'VENCIDA'} (${q.ageSec} s).`);
  L.push(`Bid ${n2(q.bid)}, ask ${n2(q.ask)}, mid ${n2(q.mid)}, spread ${n2(q.spread)}, cambio del día ${q.dayPct ?? 's/d'}%.`);
  if (q.synthetic) L.push(`AVISO: no hay XAUUSD; se usa PAXG (oro tokenizado de Gemini) como sustituto. Spread real del libro: ${n2(q.rawSpread)}. Los precios pueden diferir del XAUUSD del broker.`);
  L.push(`ATR en USD: ${FRAME_IDS.map(id => `${id} ${n2(an.frames[id]?.atr)}`).join(', ')}.`);
  L.push(`Niveles: ${JSON.stringify({ ...an.levels, sr: an.sr, round: an.round })}`);
  for (const id of FRAME_IDS) {
    const n = d[id];
    L.push('', `## ${id}: últimas ${n} velas cerradas (HH:MM apertura máx mín cierre; hora UTC)`, candleBlock(ctx.frames[id], n));
    L.push(`Indicadores ${id}: ${JSON.stringify(aiFeatures(an.frames[id]))}`);
  }
  L.push('', '# PLAN ACTUAL', planLine(ctx.plan, ctx.pnl, ctx.now));
  const s = ctx.stats;
  L.push('', '# TU HISTORIAL', s?.n ? `${s.n} operaciones, ${s.winRate}% de acierto, ${s.totalR}R en total, promedio ${s.avgR}R.` : 'Aún sin operaciones cerradas.');
  for (const j of (ctx.journal ?? []).slice(0, 8)) L.push(`- ${j.dir} ${j.result} ${j.r === null ? '' : `${j.r}R `}(confianza ${j.conf ?? '?'}): ${j.headline}`);
  if (ctx.recent?.length) { L.push('', '# TUS ÚLTIMOS ANÁLISIS'); for (const r of ctx.recent.slice(0, 3)) L.push(`- ${hm(r.t)} UTC: ${r.decision} ${r.confidence}%: ${r.headline}`); }
  if (ctx.lessons?.length) { L.push('', '# TUS LECCIONES (memoria)'); for (const l of ctx.lessons.slice(0, 10)) L.push(`- ${l.text}`); }
  if (ctx.userMessage) L.push('', '# MENSAJE DEL USUARIO (respóndelo en "reply" y actúa si te lo pide)', ctx.userMessage);
  if (note) L.push('', '# AVISO DEL MOTOR', note);
  L.push('', 'Devuelve SOLO el JSON del esquema.');
  return L.join('\n');
}

/* ───────────── JSON tolerante ───────────── */
export function parseJsonLoose(content) {
  let raw = String(content ?? '').trim();
  if (!raw) throw new AiError('La IA devolvió una respuesta vacía.');
  raw = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*<\/think>/i, '').trim();
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const ok = v => v && typeof v === 'object' && !Array.isArray(v);
  try { const v = JSON.parse(raw); if (ok(v)) return v; } catch { /* sigue */ }
  for (let start = raw.indexOf('{'); start >= 0; start = raw.indexOf('{', start + 1)) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < raw.length; i++) {
      const ch = raw[i];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        try { const v = JSON.parse(raw.slice(start, i + 1)); if (ok(v)) return v; } catch { /* siguiente '{' */ }
        break;
      }
    }
  }
  throw new AiError(`La IA no devolvió un JSON válido: ${raw.slice(0, 160)}`);
}

/* ───────────── Sanitización: formato y rangos, jamás estrategia ───────────── */
const pick = (v, list, d) => { const s = String(v ?? '').trim().toLowerCase(); return list.find(x => x.toLowerCase() === s) ?? d; };
const list = v => (Array.isArray(v) ? v : []);

export function sanitizeDecision(raw, ctx = {}) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const price = pos(ctx.price), bound = price ? Math.max(price * 0.06, 1) : Infinity;
  const near = v => { const n = pos(v); return n !== null && Math.abs(n - (price ?? n)) <= bound ? round(n, 2) : null; };
  const decision = pick(r.decision, ['LONG', 'SHORT', 'WAIT'], 'WAIT');
  const pl = r.plan && typeof r.plan === 'object' ? r.plan : {};
  const plan = {
    type: pick(pl.orderType, ['MARKET', 'LIMIT', 'STOP', 'NONE'], 'NONE'), entry: pos(pl.entry), sl: pos(pl.stopLoss), tp: pos(pl.takeProfit),
    be: pos(pl.breakEvenAt), expiresMin: Math.round(clamp(num(pl.expiresMin) ?? 0, 0, 720)), invalidation: text(pl.invalidation, 200),
  };
  let manage = pick(r.manage, ['NEW', 'KEEP', 'ADJUST', 'CLOSE', 'NONE'], 'NONE');
  if (manage === 'NEW' && (decision === 'WAIT' || plan.type === 'NONE')) manage = 'NONE';
  const u = r.ui && typeof r.ui === 'object' ? r.ui : {}, ly = u.layers && typeof u.layers === 'object' ? u.layers : {}, bn = u.banner && typeof u.banner === 'object' ? u.banner : {};
  const e = r.engine && typeof r.engine === 'object' ? r.engine : {};
  return {
    decision, manage, plan,
    confidence: Math.round(clamp(num(r.confidence) ?? 0, 0, 100)),
    headline: text(r.headline, 90) || 'Lectura completada',
    thesis: text(r.thesis, 900), reply: text(r.reply, 700),
    timeframes: list(r.timeframes).map(x => ({ tf: pick(x?.tf, FRAME_IDS, null), bias: pick(x?.bias, ['BULL', 'BEAR', 'RANGE'], 'RANGE'), note: text(x?.note, 120) })).filter(x => x.tf).slice(0, 4),
    checklist: list(r.checklist).map(x => ({ label: text(x?.label, 60), ok: x?.ok === true, detail: text(x?.detail, 120) })).filter(x => x.label).slice(0, 8),
    scenarios: list(r.scenarios).map(x => ({ name: text(x?.name, 50), probability: Math.round(clamp(num(x?.probability) ?? 0, 0, 100)), trigger: text(x?.trigger, 180), target: near(x?.target) })).filter(x => x.name).slice(0, 4),
    risks: list(r.risks).map(x => text(x, 150)).filter(Boolean).slice(0, 4),
    chart: list(r.chart).map(c => {
      const kind = pick(c?.kind, ['line', 'zone'], null);
      if (!kind) return null;
      const base = { kind, tf: pick(c?.tf, ['ALL', ...FRAME_IDS], 'ALL'), tone: pick(c?.tone, ['bull', 'bear', 'info', 'ai'], 'ai'), label: text(c?.label, 32) };
      if (kind === 'line') { const p = near(c.price); return p === null ? null : { ...base, price: p }; }
      let top = near(c.top), bottom = near(c.bottom);
      if (top === null || bottom === null || top === bottom) return null;
      if (top < bottom) [top, bottom] = [bottom, top];
      return { ...base, top, bottom };
    }).filter(Boolean).slice(0, 14),
    ui: {
      view: pick(u.view, ['chart', 'plan', 'ai', 'journal'], ''), timeframe: pick(u.timeframe, FRAME_IDS, ''),
      layers: Object.fromEntries(['ema', 'fvg', 'ob', 'levels', 'sessions', 'ai'].map(k => [k, pick(ly[k], ['on', 'off'], 'keep')])),
      banner: text(bn.text, 160) ? { text: text(bn.text, 160), tone: pick(bn.tone, ['info', 'bull', 'bear', 'warn'], 'info') } : null,
      accent: pick(u.accent, ['gold', 'cyan', 'violet', 'rose', 'lime'], ''), notes: text(u.notes, 500),
    },
    engine: { emaFast: pos(e.emaFast), emaSlow: pos(e.emaSlow), pivot: pos(e.pivot), fvgMinAtr: pos(e.fvgMinAtr), atrPeriod: pos(e.atrPeriod), detail: pick(e.detail, ['compact', 'normal', 'wide'], '') },
    alerts: list(r.alerts).map(a => {
      const p = near(a?.price), when = pick(a?.when, ['above', 'below', 'close_above', 'close_below'], null);
      return p === null || !when ? null : { price: p, when, tf: pick(a?.tf, FRAME_IDS, 'M5'), message: text(a?.message, 120) || `Precio ${p}`, then: pick(a?.then, ['notify', 'analyze'], 'notify') };
    }).filter(Boolean).slice(0, 6),
    nextReviewSec: Math.round(clamp(num(r.nextReviewSec) ?? 300, 60, 1800)),
    lesson: text(r.lesson, 240),
  };
}

/* ───────────── Llamada al modelo (compatible con la API de Groq / OpenAI) ───────────── */
const LADDER = ['schema', 'json', 'json-plain', 'plain'];
const rungByModel = new Map();
export const resetLadder = () => rungByModel.clear();

export async function callModel({ key, endpoint, model, effort = 'medium', messages, schema, maxTokens = 8192, timeoutMs = 90000, signal }) {
  for (let level = rungByModel.get(model) ?? 0; level < LADDER.length; level++) {
    const body = { model, messages, temperature: effort === 'none' ? 0.5 : 0.7, top_p: 0.9, max_completion_tokens: maxTokens };
    if (level <= 1 && effort) { body.reasoning_effort = effort; if (effort !== 'none') body.reasoning_format = 'hidden'; }
    if (level === 0 && schema) body.response_format = { type: 'json_schema', json_schema: { name: 'expecter', strict: true, schema } };
    else if (level <= 2) body.response_format = { type: 'json_object' };

    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
    signal?.addEventListener('abort', () => ctl.abort(), { once: true });
    let res;
    try {
      res = await fetch(endpoint, { method: 'POST', headers: { Authorization: `Bearer ${String(key).trim()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    } catch (e) {
      throw new AiError(e?.name === 'AbortError' ? 'La IA tardó demasiado en responder.' : `No se pudo contactar a la IA: ${e?.message ?? 'error de red'}`);
    } finally { clearTimeout(timer); }

    const payload = await res.json().catch(() => ({}));
    if (res.ok) {
      const choice = payload?.choices?.[0], content = choice?.message?.content ?? '';
      if (!String(content).trim()) throw new AiError(choice?.finish_reason === 'length' ? 'La IA agotó sus tokens razonando: baja el razonamiento en Ajustes.' : 'La IA devolvió una respuesta vacía.');
      rungByModel.set(model, level);
      return { text: String(content), usage: payload.usage ?? null, level: LADDER[level], finish: choice.finish_reason };
    }
    const err = payload?.error ?? {}, message = err.message || `La IA respondió HTTP ${res.status}.`;
    if (err.failed_generation) {
      try { parseJsonLoose(err.failed_generation); return { text: String(err.failed_generation), usage: null, level: LADDER[level], finish: 'recovered' }; } catch { /* sigue */ }
    }
    const soft = (res.status === 400 || res.status === 422) && /response_format|json|schema|reasoning|parameter|unsupported|not support|invalid/i.test(message);
    if (soft && level < LADDER.length - 1) continue;
    throw new AiError(message, res.status, Number(res.headers?.get?.('retry-after')) || 0);
  }
  throw new AiError('La IA no aceptó ninguna configuración de respuesta.');
}

export async function analyze({ key, endpoint, model, effort, ctx, note = '', signal }) {
  if (!String(key ?? '').trim()) throw new AiError('Falta la clave de la IA. Ábrela en Ajustes.');
  const t0 = Date.now();
  let detail = ctx.params?.detail, res;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await callModel({ key, endpoint, model, effort, schema: SCHEMA, signal, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: buildPrompt(ctx, { note, detail }) }] });
      break;
    } catch (e) {
      const tooBig = e.status === 413 || /request too large|too large for model/i.test(e.message);
      if (tooBig && detail !== 'compact' && attempt === 0) { detail = 'compact'; continue; }
      throw e;
    }
  }
  const decision = sanitizeDecision(parseJsonLoose(res.text), { price: ctx.quote?.mid });
  return { decision, meta: { model, ms: Date.now() - t0, usage: res.usage, level: res.level, detail } };
}

/** Autoevaluación: la IA revisa las velas posteriores a su operación cerrada y guarda una lección. */
export async function review({ key, endpoint, model, plan, bars }) {
  const from = plan.createdAt - 30 * 60000, to = (plan.closedAt ?? Date.now()) + 15 * 60000;
  const rows = (bars ?? []).filter(b => b.t >= from && b.t <= to).slice(-70).map(b => `${md(b.t)} ${hm(b.t)} ${n2(b.o)} ${n2(b.h)} ${n2(b.l)} ${n2(b.c)}`).join('\n');
  const prompt = [
    'Evalúa tu propia operación ya cerrada en XAUUSD. Juzga la CALIDAD DE LA DECISIÓN (tesis, momento de entrada, ubicación del SL y del TP), no solo el resultado.',
    `Operación: ${plan.dir} ${plan.type}, entrada ${n2(plan.fillPrice ?? plan.entry)}, SL inicial ${n2(plan.sl0)}, TP ${n2(plan.tp)}, resultado ${plan.result} (${plan.r ?? 'sin ejecutar'}R), máx a favor ${n2(plan.mfe)}, máx en contra ${n2(plan.mae)}, confianza ${plan.conf ?? '?'}%.`,
    `Tu tesis: ${plan.thesis || plan.headline}. Invalidación: ${plan.invalidation || 's/d'}.`,
    `Velas M5 UTC (fecha hora O H L C) desde 30 min antes de la entrada hasta poco después del cierre:\n${rows || 'sin velas disponibles'}`,
    'Devuelve SOLO el JSON del esquema, en español. La lección debe ser una regla concreta y reutilizable.',
  ].join('\n\n');
  const res = await callModel({ key, endpoint, model, effort: 'low', schema: REVIEW_SCHEMA, maxTokens: 3000, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }] });
  const o = parseJsonLoose(res.text);
  return { grade: pick(o.grade, ['A', 'B', 'C', 'D'], 'C'), verdict: text(o.verdict, 320), lesson: text(o.lesson, 240) };
}

export async function listModels({ key, url }) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${String(key).trim()}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new AiError(j?.error?.message || `HTTP ${res.status}`, res.status);
  return (j.data ?? []).map(m => m.id).filter(Boolean).sort();
}

/** Aplica el parche de motor de la IA a los parámetros actuales (el motor obedece dentro de límites seguros). */
export const applyEnginePatch = (params, patch) => mergeParams(params, patch);
