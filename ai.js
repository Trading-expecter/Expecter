// ai.js — la IA manda. Aquí vive el prompt, el esquema de respuesta, la llamada al modelo y la
// sanitización (que solo corrige formato y rangos; nunca discute la estrategia de la IA).
// v5.1: cada consulta se mide y se ajusta sola al límite de tokens por minuto (TPM) de Groq (ver budget.js):
// entrada + salida reservada tienen que caber en el minuto, o Groq responde 413.
import { clamp, round, num, pos, text, hm, md, sleep } from './util.js';
import { DETAIL, FRAME_IDS, aiFeatures, mergeParams } from './engine.js';
import { DEFAULT_TPM, OUT_NEED, TokenWindow, Calibration, estimateTokens, parseLimits, parseRetryIn, pickEffort, fmtWait } from './budget.js';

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

/* ───────────── Esquema "de cable" ───────────── */
// El mismo esquema pero sin las descripciones, que solo gastan tokens (las instrucciones ya van en el prompt).
const bare = o => (Array.isArray(o) ? o.map(bare) : o && typeof o === 'object'
  ? Object.fromEntries(Object.entries(o).filter(([k, v]) => !(k === 'description' && typeof v === 'string')).map(([k, v]) => [k, bare(v)])) : o);
const WIRE = new WeakMap();
const wireSchema = s => { if (!s) return null; if (!WIRE.has(s)) WIRE.set(s, bare(s)); return WIRE.get(s); };

/* ───────────── Prompt ───────────── */
export const SYSTEM = `Eres EXPECTER-IA, trader principal de XAUUSD (oro spot). TÚ decides dirección, entrada, SL y TP; el motor solo calcula indicadores, ejecuta tu plan al pie de la letra y obedece tus ajustes. Nunca esperes a que "confirme" nada.

DATOS (UTC): por temporalidad (H1, M30, M15, M5), filas "apertura máx mín cierre" de velas consecutivas; "@hora" marca el inicio de un tramo o un hueco; "*" = vela en formación. Indicadores del motor: atr en USD (p = percentil), ema con pend (pendiente) y vsF/vsS (distancia del precio a la EMA rápida/lenta en ATR), cruce de EMAs, rsi, macd (histograma actual/previo), adx (+DI -DI), bb (%B y w = rango de ancho), tend, BOS/CHOCH, sw (swings), fvg y ob (zonas; r = % rellenado), barr (barridos de liquidez). Niveles: máx/mín por sesión, S/R (x = toques). "+" alcista, "-" bajista, "#N" = N velas cerradas atrás. Redondos: múltiplos de 10 y 50. Contrasta siempre los indicadores con las velas.

MÉTODO: 1) H1/M30: tendencia, estructura, liquidez. 2) M15: zona de interés (order block, FVG, retroceso a EMA, nivel barrido). 3) M5: gatillo (rechazo, CHOCH/BOS, cierre de fuerza, barrido y recuperación); nómbralo siempre. 4) Sesiones: Asia rango, Londres barrido, Nueva York continuación o reversión; si atrPct se dispara puede haber noticia: baja la confianza o espera. 5) Sin ventaja clara: WAIT y di qué debe pasar (con precios). Esperar es válido; una entrada mediocre no.

OPERACIÓN:
- SL donde se invalida la idea + colchón de al menos max(1.5×spread, 0.25×ATR M5). TP en liquidez real (swing, PDH/PDL, extremo de sesión, redondo) con margen al spread. R:R mínimo 1.5; si no, WAIT.
- MARKET (ask en LONG, bid en SHORT) solo si el gatillo ya ocurrió; LIMIT en retrocesos; STOP en rupturas. En LIMIT/STOP la entrada queda a menos de ~3×ATR M15 del precio y con expiresMin.
- LONG: SL < entrada < TP. SHORT: TP < entrada < SL. Precios con 2 decimales.
- Plan en curso, manage: KEEP, ADJUST (SL/TP/breakEvenAt; típico break-even tras +1R o trailing), CLOSE (salir o cancelar la pendiente) o NEW (reemplazar). No abras un plan contrario sin cerrar el actual.
- Mercado cerrado o cotización vencida: WAIT. Confianza honesta 0-100; bajo 55 prefiere WAIT. No repitas una idea que acaba de fallar sin evidencia nueva.

OPCIONALES (omite lo que no aporte; sé conciso; cada análisis REEMPLAZA tus dibujos y alertas): chart (líneas y zonas de tu tesis, máx. 10), alerts (then="analyze" = el motor te vuelve a llamar), engine (parámetros), ui (pestaña solo ante algo importante, temporalidad, capas, banner, acento, notas), checklist, scenarios, timeframes, lesson (regla aprendida), nextReviewSec (60-1800; menos con plan en curso o setup inminente).

Responde SOLO con un objeto JSON válido, en español, sin texto fuera del JSON. No inventes datos, noticias ni precios.`;

// Forma de la respuesta. Va en el prompt cuando NO se usa el esquema estricto (que pesa ~1.800 tokens).
export const TEMPLATE = `FORMATO JSON (| = una de las opciones; 0 o "" = no aplica; entry=0 si MARKET o NONE). Primero los obligatorios:
{"decision":"LONG|SHORT|WAIT","confidence":0-100,"headline":"máx 70 car.","thesis":"3-6 frases: contexto, estructura, zona, gatillo y riesgo (máx 800 car.)","reply":"respuesta al usuario o vacío","manage":"NEW|KEEP|ADJUST|CLOSE|NONE","plan":{"orderType":"MARKET|LIMIT|STOP|NONE","entry":0,"stopLoss":0,"takeProfit":0,"breakEvenAt":0,"expiresMin":0,"invalidation":"máx 160 car."},"nextReviewSec":300}
Opcionales, en el mismo objeto: "timeframes":[{"tf":"H1|M30|M15|M5","bias":"BULL|BEAR|RANGE","note":""}], "checklist":[{"label":"","ok":true,"detail":""}], "scenarios":[{"name":"","probability":0,"trigger":"","target":0}], "risks":[""], "chart":[{"kind":"line|zone","tf":"ALL|H1|M30|M15|M5","price":0,"top":0,"bottom":0,"label":"","tone":"bull|bear|info|ai"}], "alerts":[{"price":0,"when":"above|below|close_above|close_below","tf":"M5","message":"","then":"notify|analyze"}], "engine":{"emaFast":0,"emaSlow":0,"pivot":0,"fvgMinAtr":0,"atrPeriod":0,"detail":"compact|normal|wide"}, "ui":{"view":"chart|plan|ai|journal","timeframe":"H1|M30|M15|M5","layers":{"capa":"on|off"},"banner":{"text":"","tone":"info|bull|bear|warn"},"accent":"gold|cyan|violet|rose|lime","notes":""}, "lesson":"". capa = ema, fvg, ob, levels, sessions o ai.`;

const REVIEW_SYSTEM = 'Eres EXPECTER-IA, trader de XAUUSD (oro spot). Evalúas con honestidad tu propia operación ya cerrada: juzga la CALIDAD DE LA DECISIÓN (tesis, momento de entrada, ubicación del SL y del TP), no solo el resultado. Responde SOLO con un objeto JSON válido, en español, sin texto fuera del JSON.';
const REVIEW_TEMPLATE = 'FORMATO: {"grade":"A|B|C|D","verdict":"qué salió bien o mal, máx 280 car.","lesson":"regla concreta y reutilizable para operaciones futuras, máx 200 car."}';

const n0 = v => (Number.isFinite(v) ? String(Math.round(v)) : 's/d');
const n1 = v => (Number.isFinite(v) ? String(+v.toFixed(1)) : 's/d');
const n2 = v => (Number.isFinite(v) ? String(+v.toFixed(2)) : 's/d');
const sg = d => (d === 'BULL' ? '+' : d === 'BEAR' ? '-' : '?');
const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const STEP = { H1: 3600000, M30: 1800000, M15: 900000, M5: 300000 }; // duración de cada vela
const MARK = { H1: 240, M30: 120, M15: 60, M5: 60 };                  // cada cuántos minutos se repite la marca de hora

// Las velas son lo más pesado del prompt (cada dígito es un token), así que van sin hora por fila:
// una marca "@HH:MM" al empezar, tras un hueco (fin de semana, datos que faltan) y cada hora (M5/M15), 2 h (M30) o 4 h (H1).
export function candleBlock(fr, count, id) {
  const bars = count > 0 ? (fr?.bars ?? []).slice(-count) : [], rows = [], step = STEP[id] ?? 300000, every = (MARK[id] ?? 60) * 60000;
  let prev = null;
  for (const b of bars) {
    if (!prev || md(b.t) !== md(prev.t)) rows.push(`@${md(b.t)} ${hm(b.t)}`);
    else if (b.t - prev.t !== step || b.t % every === 0) rows.push(`@${hm(b.t)}`);
    rows.push(`${n1(b.o)} ${n1(b.h)} ${n1(b.l)} ${n1(b.c)}`);
    prev = b;
  }
  const o = fr?.open;
  if (o) rows.push(`@${hm(o.t)}*`, `${n1(o.o)} ${n1(o.h)} ${n1(o.l)} ${n1(o.c)}`);
  return rows.join('\n');
}

// Cuánto se recorta cada lista cuando el presupuesto de tokens aprieta (0 = completo).
const LEAN = [
  { ev: 3, sw: 6, fvg: 4, ob: 3, sweep: 3, pat: 1, lessons: 10, journal: 8, recent: 3 },
  { ev: 2, sw: 4, fvg: 2, ob: 2, sweep: 2, pat: 1, lessons: 6, journal: 5, recent: 2 },
  { ev: 2, sw: 3, fvg: 2, ob: 1, sweep: 1, pat: 0, lessons: 4, journal: 3, recent: 1 },
];

// Indicadores y estructura de una temporalidad en UNA línea (el JSON anterior pesaba ~4 veces más).
function featLine(id, f, cap) {
  if (f?.ready === false) return `Ind ${id}: sin datos suficientes (${f.n} velas).`;
  const e = f.ema, st = f.structure, o = [];
  o.push(`atr ${n2(f.atr)}${f.atrPct != null ? ` p${f.atrPct}` : ''}`);
  o.push(`ema${e.fast.p} ${n1(e.fast.v)} ema${e.slow.p} ${n1(e.slow.v)} pend ${n2(e.slopeAtr)} vsF ${n1(e.pxVsFastAtr)} vsS ${n1(e.pxVsSlowAtr)}${e.cross ? ` cruce${sg(e.cross.dir)}#${e.cross.barsAgo}` : ''}`);
  o.push(`rsi ${n0(f.rsi)} macd ${n2(f.macdHist)}/${n2(f.macdPrev)}`);
  if (f.adx) o.push(`adx ${n0(f.adx.adx)} +${n0(f.adx.plus)} -${n0(f.adx.minus)}`);
  if (f.boll) o.push(`bb ${n2(f.boll.pctB)} w${f.boll.widthRank}`);
  o.push(`tend ${st.trend}`);
  if (st.events.length) o.push(st.events.slice(-cap.ev).map(x => `${x.type}${sg(x.dir)} ${n1(x.level)}#${x.barsAgo}`).join(', '));
  if (st.swings.length) o.push(`sw ${st.swings.slice(-cap.sw).map(x => `${x.k} ${n1(x.p)}#${x.barsAgo}`).join(', ')}`);
  if (f.fvg.length) o.push(`fvg ${f.fvg.slice(-cap.fvg).map(z => `${sg(z.dir)}${n1(z.bottom)}-${n1(z.top)} r${Math.round((z.filled ?? 0) * 100)}%#${z.barsAgo}`).join(', ')}`);
  if (f.ob.length) o.push(`ob ${f.ob.slice(-cap.ob).map(z => `${sg(z.dir)}${n1(z.bottom)}-${n1(z.top)}#${z.barsAgo}`).join(', ')}`);
  if (f.sweeps.length) o.push(`barr ${f.sweeps.slice(-cap.sweep).map(s => `${sg(s.dir)}${n1(s.level)}/${n1(s.extreme)}#${s.barsAgo}`).join(', ')}`);
  if (cap.pat && f.patterns?.length) o.push(`pat ${f.patterns.join(', ')}`);
  return `Ind ${id}: ${o.join(' | ')}`;
}

function levelsLine(an) {
  const lv = an?.levels ?? {}, o = [];
  if (lv.today) o.push(`hoy ap ${n1(lv.today.o)} máx ${n1(lv.today.h)} mín ${n1(lv.today.l)}`);
  if (lv.prevDay) o.push(`ayer ${lv.prevDay.date} máx ${n1(lv.prevDay.h)} mín ${n1(lv.prevDay.l)} cierre ${n1(lv.prevDay.c)}`);
  if (lv.week) o.push(`semana máx ${n1(lv.week.h)} mín ${n1(lv.week.l)}`);
  for (const [k, s] of Object.entries(lv.sessions ?? {})) o.push(`${k} ${n1(s.h)}/${n1(s.l)}${s.live ? ' en curso' : ''}`);
  if (an?.sr?.length) o.push(`S/R ${an.sr.map(l => `${l.k}${n1(l.p)}x${l.n}`).join(' ')}`);
  return `Niveles: ${o.join(' | ') || 's/d'}.`;
}

function planLine(p, pnl, now) {
  if (!p || p.status === 'CLOSED') return 'Ninguno.';
  const base = `${p.dir} ${p.type}, SL ${n2(p.sl)}, TP ${n2(p.tp)}${p.be ? `, break-even en ${n2(p.be)}` : ''}`;
  if (p.status === 'PENDING') return `ORDEN PENDIENTE: ${base}, entrada ${n2(p.entry)}, expira en ${Math.max(0, Math.round((p.expiresAt - now) / 60000))} min. Motivo: ${p.headline}`;
  return `EN CURSO desde hace ${Math.round((now - p.filledAt) / 60000)} min: ${base}, entró a ${n2(p.fillPrice)}, P/L ${n2(pnl?.pts)} USD (${n2(pnl?.r)}R), máx a favor ${n2(p.mfe)}, máx en contra ${n2(p.mae)}${p.beDone ? ', SL ya en break-even' : ''}. Motivo: ${p.headline}`;
}

/** `counts` = velas por temporalidad (por defecto, las de DETAIL); `lean` = 0-2: cuánto se recortan las listas. */
export function buildPrompt(ctx, { note = '', detail, counts, lean = 0 } = {}) {
  const d = counts ?? DETAIL[detail || ctx.params?.detail] ?? DETAIL.normal, cap = LEAN[lean] ?? LEAN[0];
  const q = ctx.quote, an = ctx.an, L = [], date = new Date(ctx.now);
  L.push('# MERCADO');
  L.push(`UTC ${date.toISOString().slice(0, 16).replace('T', ' ')} (${DAYS[date.getUTCDay()]}). Fuente ${q.source}. Mercado ${q.marketState}. Cotización ${q.fresh ? 'vigente' : 'VENCIDA'} (${q.ageSec} s).`);
  L.push(`Bid ${n2(q.bid)} ask ${n2(q.ask)} mid ${n2(q.mid)} spread ${n2(q.spread)} día ${q.dayPct ?? 's/d'}%.`);
  if (q.synthetic) L.push(`AVISO: no hay XAUUSD; se usa PAXG (oro tokenizado de Gemini). Spread real del libro ${n2(q.rawSpread)}; los precios pueden diferir del XAUUSD del broker.`);
  L.push(levelsLine(an));
  for (const id of FRAME_IDS) L.push('', `## ${id} (${d[id]} cerradas)`, candleBlock(ctx.frames[id], d[id], id), featLine(id, aiFeatures(an.frames[id]), cap));
  L.push('', '# PLAN ACTUAL', planLine(ctx.plan, ctx.pnl, ctx.now));
  const s = ctx.stats;
  L.push('', '# TU HISTORIAL', s?.n ? `${s.n} operaciones, ${s.winRate}% de acierto, ${s.totalR}R en total, promedio ${s.avgR}R.` : 'Aún sin operaciones cerradas.');
  for (const j of (ctx.journal ?? []).slice(0, cap.journal)) L.push(`- ${j.dir} ${j.result} ${j.r === null ? '' : `${j.r}R `}(confianza ${j.conf ?? '?'}): ${text(j.headline, 90)}`);
  if (ctx.recent?.length) { L.push('', '# TUS ÚLTIMOS ANÁLISIS'); for (const r of ctx.recent.slice(0, cap.recent)) L.push(`- ${hm(r.t)} UTC: ${r.decision} ${r.confidence}%: ${text(r.headline, 90)}`); }
  if (ctx.lessons?.length) { L.push('', '# TUS LECCIONES (memoria)'); for (const l of ctx.lessons.slice(0, cap.lessons)) L.push(`- ${text(l.text, 200)}`); }
  if (ctx.userMessage) L.push('', '# MENSAJE DEL USUARIO (respóndelo en "reply" y actúa si te lo pide)', text(ctx.userMessage, 700));
  if (note) L.push('', '# AVISO DEL MOTOR', text(note, 400));
  L.push('', 'Devuelve SOLO el JSON.');
  return L.join('\n');
}

/* ───────────── Presupuesto de tokens ───────────── */
// Groq cuenta (entrada + max_completion_tokens) contra el límite por minuto y responde 413 si no cabe.
const SAFETY = 0.95;      // se usa como mucho el 95 % del límite (si la estimación se queda corta, el 413 se corrige solo y no gasta cupo)
const SCHEMA_TPM = 24000; // el esquema estricto pesa ~1.800 tokens: solo compensa con cupo de sobra
const MAX_OUT = 8192;
// De más a menos detalle: s = fracción de las velas de DETAIL; lean = recorte de las listas.
const LEVELS = [
  { s: 1, lean: 0 }, { s: 0.85, lean: 0 }, { s: 0.7, lean: 0 }, { s: 0.6, lean: 1 }, { s: 0.5, lean: 1 }, { s: 0.42, lean: 1 },
  { s: 0.36, lean: 1 }, { s: 0.3, lean: 2 }, { s: 0.25, lean: 2 }, { s: 0.2, lean: 2 }, { s: 0.16, lean: 2 }, { s: 0.12, lean: 2 },
];
// Con poco cupo se sacrifica antes el contexto (H1/M30, que ya resumen los indicadores) que el gatillo (M5/M15).
const WEIGHT = { H1: 0.7, M30: 0.7, M15: 1, M5: 1.3 }, FLOOR = { H1: 4, M30: 4, M15: 6, M5: 12 };
export const scaleCounts = (base, s) => Object.fromEntries(FRAME_IDS.map(id => {
  const f = s >= 1 ? 1 : Math.min(1, s * WEIGHT[id]); // con cupo de sobra (s = 1) van las velas completas de Ajustes
  return [id, Math.min(base[id], Math.max(FLOOR[id], Math.round(base[id] * f)))];
}));

const LADDER = ['schema', 'json', 'json-plain', 'plain'];
const rungByModel = new Map(), learned = new Map(), calib = new Calibration(), WINDOW = new TokenWindow();
export const resetLadder = () => { rungByModel.clear(); learned.clear(); calib.clear(); WINDOW.clear(); };
let pause = sleep;
/** Solo para pruebas: reloj y pausa simulados de la espera de cupo. */
export const _test = { window: WINDOW, setPause: fn => { pause = fn ?? sleep; } };
const limitFor = (model, tpm) => learned.get(model) ?? (num(tpm) > 0 ? Math.round(num(tpm)) : DEFAULT_TPM);
const rungFor = (model, hasSchema, limit) => rungByModel.get(model) ?? (hasSchema && limit >= SCHEMA_TPM ? 0 : 1);
const withTemplate = (messages, template) => (template ? messages.map((m, i) => (i === 0 && m.role === 'system' ? { ...m, content: `${m.content}\n\n${template}` } : m)) : messages);
const promptTokens = (msgs, wire = null) => msgs.reduce((a, m) => a + estimateTokens(m.content) + 4, 8) + (wire ? estimateTokens(JSON.stringify(wire)) : 0);

/**
 * Decide cuántas velas enviar, el esfuerzo de razonamiento y el max_completion_tokens para que
 * entrada + salida quepan en el límite por minuto. Con un plan holgado devuelve el detalle completo.
 */
export function planRequest(ctx, { note = '', detail, effort = 'medium', limit = DEFAULT_TPM, margin = SAFETY, model = '' } = {}) {
  const base = DETAIL[detail || ctx.params?.detail] ?? DETAIL.normal, rung = rungFor(model, true, limit);
  const k = calib.get(`${model}|${rung}`), budget = Math.floor(limit * margin), minNeed = OUT_NEED[effort === 'none' ? 'none' : 'low'];
  let best = null;
  for (let i = 0; i < LEVELS.length; i++) {
    const { s, lean } = LEVELS[i], counts = scaleCounts(base, s);
    const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: buildPrompt(ctx, { note, counts, lean }) }];
    const input = Math.ceil(promptTokens(rung === 0 ? messages : withTemplate(messages, TEMPLATE), rung === 0 ? wireSchema(SCHEMA) : null) * k);
    best = { messages, counts, lean, level: i, input, cap: budget - input };
    if (best.cap >= minNeed) break;
  }
  const tight = best.cap < minNeed, eff = pickEffort(effort, best.cap);
  return {
    messages: best.messages, schema: rung === 0 ? SCHEMA : null, effort: eff, tight, limit, rung,
    maxTokens: Math.round(clamp(best.cap, tight ? 900 : OUT_NEED[eff], MAX_OUT)),
    input: best.input, counts: best.counts, level: best.level, rows: FRAME_IDS.reduce((a, id) => a + best.counts[id], 0),
  };
}

/* ───────────── JSON tolerante ───────────── */
// Si la respuesta se cortó por el límite de salida, recorta en la última coma (un valor ya terminado) y cierra
// llaves y corchetes. Nunca conserva un número a medio escribir; el miembro incompleto se descarta entero.
function closeCut(raw) {
  const start = raw.indexOf('{');
  if (start < 0) return null;
  const s = raw.slice(start), stack = [];
  let inStr = false, esc = false, cut = -1, open = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if (ch === '}' || ch === ']') stack.pop();
    else if (ch === ',') { cut = i; open = stack.slice(); }
  }
  if (cut < 0) return null;
  try { const v = JSON.parse(s.slice(0, cut) + open.reverse().join('')); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}

export function parseJsonLoose(content, { partial = false } = {}) {
  let raw = String(content ?? '').trim();
  if (!raw) throw new AiError('La IA devolvió una respuesta vacía.');
  raw = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*<\/think>/i, '').trim();
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const ok = v => v && typeof v === 'object' && !Array.isArray(v);
  try { const v = JSON.parse(raw); if (ok(v)) return v; } catch { /* sigue */ }
  const first = raw.indexOf('{');
  for (let start = first; start >= 0; start = raw.indexOf('{', start + 1)) {
    let depth = 0, inStr = false, esc = false, closed = false;
    for (let i = start; i < raw.length; i++) {
      const ch = raw[i];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        closed = true;
        try { const v = JSON.parse(raw.slice(start, i + 1)); if (ok(v)) return v; } catch { /* siguiente '{' */ }
        break;
      }
    }
    // El objeto principal quedó abierto (respuesta cortada): se cierra él antes de mirar objetos internos, que serían un trozo (p. ej. solo el plan).
    if (partial && start === first && !closed) { const v = closeCut(raw); if (v && v.decision !== undefined) return v; }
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
/** Traduce los errores de límite de Groq a algo que se entienda en pantalla. */
function explain(status, message, retryAfter) {
  const i = parseLimits(message), wait = retryAfter ? ` Reintento en ${fmtWait(retryAfter)}.` : '';
  if (status === 413 || /request too large|too large for model/i.test(message)) {
    return `La consulta supera el límite por minuto de Groq${i.limit ? ` (${i.limit} tokens)` : ''}${i.requested ? `: pedía ${i.requested}` : ''}. Baja «Velas que recibe la IA» o el razonamiento en Ajustes, o usa un plan o modelo con más cupo.`;
  }
  if (status === 429) {
    if (i.unit === 'TPD') return `Se agotó el cupo diario de tokens de Groq.${wait}`;
    if (i.unit === 'RPD') return `Se agotó el cupo diario de peticiones de Groq.${wait}`;
    if (i.unit === 'RPM') return `Demasiadas peticiones por minuto a Groq.${wait}`;
    return `Groq limita los tokens por minuto${i.limit ? ` (${i.limit})` : ''}.${wait}`;
  }
  return message;
}

/** Reserva sitio en el minuto actual: si no cabe, espera (en vez de provocar un 429); nunca más de 60 s. */
async function reserve(need, limit, { signal, onStatus } = {}) {
  let waited = false;
  for (let i = 0; i < 4; i++) {
    const wait = need > limit ? 0 : WINDOW.waitFor(need, limit); // si ni con el minuto vacío cabe, que decida el servidor
    if (wait <= 0) break;
    waited = true;
    for (let left = wait + 300; left > 0; left -= 1000) {
      if (signal?.aborted) throw new AiError('Análisis cancelado.');
      onStatus?.(`Esperando cupo de Groq (${Math.ceil(left / 1000)} s)…`);
      await pause(Math.min(1000, left));
    }
  }
  if (waited) onStatus?.('');
  return WINDOW.add(need);
}

export async function callModel({ key, endpoint, model, effort = 'medium', messages, schema, template = '', maxTokens = 3000, timeoutMs = 90000, signal, tpm, onStatus }) {
  const wire = wireSchema(schema);
  for (let level = rungFor(model, !!schema, limitFor(model, tpm)); level < LADDER.length; level++) {
    const limit = limitFor(model, tpm), useSchema = level === 0 && !!wire;
    const msgs = useSchema ? messages : withTemplate(messages, template);
    const body = { model, messages: msgs, temperature: effort === 'none' ? 0.5 : 0.7, top_p: 0.9, max_completion_tokens: maxTokens };
    if (level <= 1 && effort) { body.reasoning_effort = effort; if (effort !== 'none') body.reasoning_format = 'hidden'; }
    if (useSchema) body.response_format = { type: 'json_schema', json_schema: { name: 'expecter', strict: true, schema: wire } };
    else if (level <= 2) body.response_format = { type: 'json_object' };

    const estIn = promptTokens(msgs, useSchema ? wire : null), ck = `${model}|${level}`;
    const slot = await reserve(Math.ceil(estIn * calib.get(ck)) + maxTokens, limit, { signal, onStatus });
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
    signal?.addEventListener('abort', () => ctl.abort(), { once: true });
    let res;
    try {
      res = await fetch(endpoint, { method: 'POST', headers: { Authorization: `Bearer ${String(key).trim()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    } catch (e) {
      WINDOW.drop(slot);
      throw new AiError(e?.name === 'AbortError' ? 'La IA tardó demasiado en responder.' : `No se pudo contactar a la IA: ${e?.message ?? 'error de red'}`);
    } finally { clearTimeout(timer); }

    const payload = await res.json().catch(() => ({}));
    if (res.ok) {
      const realLimit = num(res.headers?.get?.('x-ratelimit-limit-tokens')); // TPM real de tu cuenta, si el navegador lo deja leer
      if (realLimit) learned.set(model, realLimit);
      const u = payload?.usage;
      WINDOW.set(slot, u?.total_tokens ?? Math.ceil(estIn * calib.get(ck)) + maxTokens);
      if (u?.prompt_tokens) calib.learn(ck, estIn, u.prompt_tokens);
      const choice = payload?.choices?.[0], content = choice?.message?.content ?? '';
      if (!String(content).trim()) throw new AiError(choice?.finish_reason === 'length' ? 'La IA agotó sus tokens razonando: pon el razonamiento en «Bajo» o «Apagado» en Ajustes.' : 'La IA devolvió una respuesta vacía.');
      rungByModel.set(model, level);
      return { text: String(content), usage: u ?? null, level: LADDER[level], finish: choice.finish_reason };
    }

    WINDOW.drop(slot); // una petición rechazada no gasta cupo
    const err = payload?.error ?? {}, raw = err.message || `La IA respondió HTTP ${res.status}.`;
    const retryAfter = Number(res.headers?.get?.('retry-after')) || parseRetryIn(raw);
    if (err.failed_generation) {
      try { parseJsonLoose(err.failed_generation); return { text: String(err.failed_generation), usage: null, level: LADDER[level], finish: 'recovered' }; } catch { /* sigue */ }
    }
    const soft = (res.status === 400 || res.status === 422) && /response_format|json|schema|reasoning|parameter|unsupported|not support|invalid/i.test(raw);
    if (soft && level < LADDER.length - 1) continue;
    // Groq dice en el propio error cuál es tu límite real y cuánto pedimos: lo aprendemos para la siguiente consulta.
    const info = parseLimits(raw), tooBig = res.status === 413 || /request too large|too large for model/i.test(raw);
    if (info.limit && (info.unit === 'TPM' || (tooBig && !info.unit))) learned.set(model, info.limit);
    if (tooBig && info.requested) calib.raise(ck, estIn, info.requested - maxTokens);
    const out = new AiError(explain(res.status, raw, retryAfter), res.status, retryAfter);
    out.tooBig = tooBig; out.calibrated = tooBig && !!info.requested;
    throw out;
  }
  throw new AiError('La IA no aceptó ninguna configuración de respuesta.');
}

/**
 * Un análisis completo. La consulta se mide y se ajusta al límite por minuto (`tpm`, el de tu plan de Groq):
 * menos velas y razonamiento más bajo si hace falta, nunca más tokens de los que caben.
 */
export async function analyze({ key, endpoint, model, effort = 'medium', tpm, ctx, note = '', signal, onStatus }) {
  if (!String(key ?? '').trim()) throw new AiError('Falta la clave de la IA. Ábrela en Ajustes.');
  const t0 = Date.now(), detail = ctx.params?.detail;
  let margin = SAFETY, plan, res;
  for (let attempt = 0; ; attempt++) {
    plan = planRequest(ctx, { note, detail, effort, limit: limitFor(model, tpm), margin, model });
    try {
      res = await callModel({ key, endpoint, model, effort: plan.effort, messages: plan.messages, schema: plan.schema, template: TEMPLATE, maxTokens: plan.maxTokens, signal, tpm, onStatus });
      break;
    } catch (e) {
      if (!e.tooBig || attempt >= 2 || plan.level >= LEVELS.length - 1) throw e;
      if (!e.calibrated) margin *= 0.85; // sin cifras de Groq, se encoge a ciegas; con ellas callModel ya calibró la medida real
    }
  }
  const decision = sanitizeDecision(parseJsonLoose(res.text, { partial: res.finish === 'length' }), { price: ctx.quote?.mid });
  const fit = { rows: plan.rows, input: plan.input, maxTokens: plan.maxTokens, effort: plan.effort, limit: plan.limit, tight: plan.tight, learned: learned.get(model) ?? null };
  return { decision, meta: { model, ms: Date.now() - t0, usage: res.usage, level: res.level, detail: detail ?? 'normal', fit } };
}

/** Autoevaluación: la IA revisa las velas posteriores a su operación cerrada y guarda una lección (consulta pequeña: ~2.000 tokens). */
export async function review({ key, endpoint, model, plan, bars, tpm, signal, onStatus }) {
  const from = plan.createdAt - 30 * 60000, to = (plan.closedAt ?? Date.now()) + 15 * 60000;
  const sel = (bars ?? []).filter(b => b.t >= from && b.t <= to).slice(-40);
  const prompt = [
    `Operación: ${plan.dir} ${plan.type}, entrada ${n2(plan.fillPrice ?? plan.entry)}, SL inicial ${n2(plan.sl0)}, TP ${n2(plan.tp)}, resultado ${plan.result} (${plan.r ?? 'sin ejecutar'}R), máx a favor ${n2(plan.mfe)}, máx en contra ${n2(plan.mae)}, confianza ${plan.conf ?? '?'}%.`,
    `Tu tesis: ${text(plan.thesis || plan.headline, 500)}. Invalidación: ${text(plan.invalidation, 160) || 's/d'}.`,
    `Velas M5 (UTC; "apertura máx mín cierre") desde 30 min antes de la entrada hasta poco después del cierre:\n${sel.length ? candleBlock({ bars: sel }, sel.length, 'M5') : 'sin velas disponibles'}`,
  ].join('\n\n');
  const res = await callModel({ key, endpoint, model, effort: 'none', schema: REVIEW_SCHEMA, template: REVIEW_TEMPLATE, maxTokens: 650, tpm, signal, onStatus, messages: [{ role: 'system', content: REVIEW_SYSTEM }, { role: 'user', content: prompt }] });
  const o = parseJsonLoose(res.text, { partial: res.finish === 'length' });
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
