// app.js — orquestador. La IA decide; el motor obedece; la página se adapta a lo que la IA pida.
import { CONFIG } from './config.js';
import { esc, fmt, sgn, clock, stamp, ago, store, uid, clamp } from './util.js';
import { DEFAULT_PARAMS, mergeParams, analyzeAll, engineOverlays, validatePlan, createPlan, stepPlan, scanBars, manualClose, adjustPlan, planPnL, journalStats } from './engine.js';
import { analyze, review, listModels, resetLadder } from './ai.js';
import { Market, quoteAge, quoteFresh } from './market.js';
import { Chart } from './chart.js';

const $ = id => document.getElementById(id);
const K = k => `${CONFIG.prefix}:${k}`;
const save = (k, v) => store.set(K(k), v);
const WORD = { LONG: 'Compra', SHORT: 'Venta', WAIT: 'Esperar' };
const RESULT = { TP: 'Take profit', SL: 'Stop loss', BE: 'Break-even', MANUAL: 'Cierre manual', EXPIRED: 'Expirada', CANCELLED: 'Cancelada', INVALIDATED: 'Invalidada' };
const BIAS = { BULL: 'Alcista', BEAR: 'Bajista', RANGE: 'Rango' };
const EFFORT = { none: 'apagado', low: 'bajo', medium: 'medio', high: 'alto' };
const LAYERS = { ema: 'EMA', fvg: 'FVG', ob: 'OB', levels: 'Niveles', sessions: 'Sesiones', ai: 'IA' };
const dirClass = d => (d === 'LONG' ? 'long' : d === 'SHORT' ? 'short' : 'wait');
const toneOf = d => (d === 'LONG' ? 'bull' : d === 'SHORT' ? 'bear' : 'ai');
const isDesktop = () => matchMedia('(min-width: 1024px)').matches;

const S = {
  quote: null, prevMid: null, an: null, ready: false, market: null, histBusy: false,
  frames: Object.fromEntries(CONFIG.frames.map(f => [f.id, { bars: [], open: null }])),
  params: mergeParams(DEFAULT_PARAMS, store.get(K('params'), {})),
  settings: { key: '', model: CONFIG.ai.model, effort: 'medium', tpm: CONFIG.ai.tpm, auto: true, source: 'auto', sound: true, vibrate: true, wake: false, ...store.get(K('settings'), {}) },
  plan: store.get(K('plan'), null), journal: store.get(K('journal'), []), lessons: store.get(K('lessons'), []),
  recent: store.get(K('recent'), []), thread: store.get(K('thread'), []), decision: store.get(K('decision'), null),
  drawings: store.get(K('drawings'), []), alerts: store.get(K('alerts'), []), notes: store.get(K('notes'), ''), banner: store.get(K('banner'), null),
  layers: { ema: true, fvg: true, ob: false, levels: false, sessions: false, ai: true, ...store.get(K('layers'), {}) },
  accent: store.get(K('accent'), ''), tf: 'M5',
  busy: false, busyAt: 0, aiNote: '', lastCall: 0, nextAt: 0, lastError: '', status: 'connecting', source: 'biquote', logs: [], hover: null, wake: null, savedAt: 0,
};
if (!S.settings.model) S.settings.model = CONFIG.ai.model;
const getKey = () => String(S.settings.key || '').trim() || CONFIG.ai.key;
const executable = () => quoteFresh(S.quote) && S.quote.marketState !== 'closed';
const quoteLike = () => S.quote ?? { bid: S.an?.price ?? 0, ask: S.an?.price ?? 0 };

const chart = new Chart($('cv'), { onHover: b => { S.hover = b; renderOhlc(); } });

/* ───────────── registro y avisos ───────────── */
function log(msg, type = 'info') {
  const now = Date.now(), last = S.logs[0];
  if (last && last.msg === msg && now - last.t < 15000) return;
  S.logs.unshift({ t: now, msg: String(msg), type });
  if (S.logs.length > 60) S.logs.length = 60;
  (type === 'error' ? console.warn : console.info)(`[EXPECTER] ${msg}`);
  renderLogs();
}
function toast(msg, tone = '') {
  const n = document.createElement('div');
  n.className = `toast ${tone}`; n.textContent = msg; $('toasts').append(n);
  setTimeout(() => n.remove(), 5200);
}
let audio = null;
const unlockAudio = () => { try { audio ??= new (globalThis.AudioContext || globalThis.webkitAudioContext)(); audio.resume?.(); } catch { /* sin audio */ } };
function beep(freq) {
  if (!S.settings.sound || !audio) return;
  try {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = freq; g.gain.value = 0.07; o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.16);
  } catch { /* sin audio */ }
}
function ping(title, body, tone = 'info') {
  toast(`${title}: ${body}`, tone === 'info' ? '' : tone);
  if (S.settings.vibrate) navigator.vibrate?.(tone === 'bear' ? [120, 60, 120] : 120);
  beep(tone === 'bear' ? 520 : 880);
}

/* ───────────── datos ───────────── */
function setStatus(kind, msg) {
  if (kind === 'log') { log(msg, 'error'); return; }
  S.status = kind;
  if (msg) log(msg, kind === 'error' ? 'error' : 'info');
  renderPill();
}

function onQuote(q) {
  S.prevMid = S.quote?.mid ?? null; S.quote = q;
  if (quoteFresh(q)) { applyTick(q); stepTick(q); checkAlerts(q); }
  liveRender();
}

function applyTick(q) {
  for (const fr of CONFIG.frames) {
    const f = S.frames[fr.id], last = f.bars.at(-1), bucket = Math.floor(q.ts / fr.ms) * fr.ms;
    if (!last || bucket <= last.t) continue;
    if (f.open && f.open.t === bucket) f.open = { ...f.open, h: Math.max(f.open.h, q.mid), l: Math.min(f.open.l, q.mid), c: q.mid };
    else if (!f.open || f.open.t < bucket) {
      if (f.open && f.open.t > last.t) { const closed = { ...f.open, isOpen: false }; f.bars = [...f.bars, closed].slice(-fr.limit); checkCloseAlerts(fr.id, closed); queueRecompute(); }
      f.open = { t: bucket, o: q.mid, h: q.mid, l: q.mid, c: q.mid, v: 0, isOpen: true };
    }
  }
}

function onCandle(id, bar) {
  const f = S.frames[id], fr = CONFIG.frames.find(x => x.id === id);
  if (!f || !fr) return;
  const map = new Map(f.bars.map(b => [b.t, b])), isNew = !map.has(bar.t);
  map.set(bar.t, bar);
  f.bars = [...map.values()].sort((a, b) => a.t - b.t).slice(-fr.limit);
  if (f.open && f.open.t === bar.t) f.open = null;
  if (isNew) checkCloseAlerts(id, bar);
  queueRecompute();
}

function recompute() {
  try { S.an = analyzeAll(S.frames, S.quote, S.params, Date.now()); S.ready = Boolean(S.an.frames.M5.ready); }
  catch (e) { log(`Error en el cálculo local: ${e.message}`, 'error'); }
}
let rcTimer = 0;
function queueRecompute() {
  clearTimeout(rcTimer);
  rcTimer = setTimeout(() => { recompute(); scanPlan(); renderChart(); renderPlan(); }, 300);
}

async function loadHistory() {
  if (S.histBusy) return;
  S.histBusy = true;
  try {
    const r = await S.market.loadHistory();
    S.source = r.source;
    if (r.errors.length) log(`Historial parcial (${r.ok}/4): ${r.errors.join('; ')}`, 'error');
    recompute(); scanPlan(); renderAll();
  } catch (e) { log(`Historial: ${e.message}`, 'error'); }
  finally { S.histBusy = false; }
}

async function pollQuote() {
  try { await S.market.loadQuote(); }
  catch (e) { if (!S.quote) S.status = 'error'; log(`Cotización: ${e.message}`, 'error'); renderPill(); }
}

/* ───────────── plan: el motor ejecuta lo que dicta la IA ───────────── */
function commitPlan(plan, events = []) {
  const prev = S.plan;
  S.plan = plan; save('plan', plan);
  for (const ev of events) announce(ev, plan);
  if (plan?.status === 'CLOSED' && prev?.status !== 'CLOSED') settle(plan);
  renderPlan(); renderChart(); renderJournal(); updateTitle();
}

function announce(ev, p) {
  const long = p.dir === 'LONG', r = p.r === null ? '' : ` (${sgn(p.r)}R)`;
  if (ev.type === 'FILLED') ping('Orden ejecutada', `${WORD[p.dir]} a ${fmt(ev.price)}`, toneOf(p.dir));
  else if (ev.type === 'TP') ping('Take profit', `${fmt(ev.price)} alcanzado${r}`, 'bull');
  else if (ev.type === 'SL') ping('Stop loss', `${fmt(ev.price)}${r}`, 'bear');
  else if (ev.type === 'BE') ping(p.status === 'CLOSED' ? 'Cierre en break-even' : 'Break-even', p.status === 'CLOSED' ? 'La operación salió sin pérdida.' : 'El stop pasó a la entrada.', 'info');
  else if (ev.type === 'EXPIRED') { toast('La orden pendiente expiró.', 'warn'); log(`Orden ${long ? 'de compra' : 'de venta'} expirada.`); }
  else if (ev.type === 'INVALIDATED') { toast('Idea invalidada: el precio tocó el stop antes de entrar.', 'warn'); log('Orden invalidada antes de ejecutarse.'); }
}

function settle(p) {
  if (p.fillPrice === null) { log(`Plan sin ejecutar: ${RESULT[p.result] ?? p.result}.`); return; }
  S.journal.unshift({ ...p }); S.journal = S.journal.slice(0, 300); save('journal', S.journal);
  log(`Operación cerrada: ${RESULT[p.result]} ${sgn(p.r)}R.`);
  doReview(p);
}

function stepTick(q) {
  const p = S.plan;
  if (!p || p.status === 'CLOSED') return;
  const r = stepPlan(p, q, Date.now());
  if (r.events.length) commitPlan(r.plan, r.events); else S.plan = r.plan;
}

function scanPlan() {
  const p = S.plan;
  if (!p || p.status !== 'ACTIVE') return;
  const r = scanBars(p, S.frames.M5.bars, Date.now());
  if (r.events.length) commitPlan(r.plan, r.events); else S.plan = r.plan;
}

/* ───────────── alertas que fija la IA ───────────── */
function fireAlert(a) {
  a.done = true; S.alerts = S.alerts.filter(x => !x.done); save('alerts', S.alerts);
  ping('Alerta de la IA', `${a.message} (${fmt(a.price)})`, 'info'); log(`Alerta: ${a.message}`);
  if (a.then === 'analyze' && S.settings.auto) { S.nextAt = Date.now(); S.alertNote = `Se cumplió tu alerta: ${a.message} (nivel ${a.price}).`; }
  renderAI();
}
function checkAlerts(q) {
  for (const a of S.alerts) {
    if (a.done || (a.when !== 'above' && a.when !== 'below')) continue;
    const crossed = a.last !== null && (a.when === 'above' ? a.last < a.price && q.mid >= a.price : a.last > a.price && q.mid <= a.price);
    a.last = q.mid;
    if (crossed) fireAlert(a);
  }
}
function checkCloseAlerts(tf, bar) {
  for (const a of S.alerts) {
    if (a.done || a.tf !== tf) continue;
    if ((a.when === 'close_above' && bar.c > a.price) || (a.when === 'close_below' && bar.c < a.price)) fireAlert(a);
  }
}

/* ───────────── IA ───────────── */
function buildCtx(userMessage = '') {
  const q = S.quote, now = Date.now(), mid = q?.mid ?? S.an.price;
  return {
    now, params: S.params, an: S.an, frames: S.frames, userMessage,
    quote: q
      ? { bid: q.bid, ask: q.ask, mid: q.mid, spread: q.spread, ageSec: Math.round(quoteAge(q, now)), fresh: quoteFresh(q, now), marketState: q.marketState, source: q.source, synthetic: q.synthetic, rawSpread: q.rawSpread, dayPct: q.dayPct === null ? null : Math.round(q.dayPct * 100) / 100 }
      : { bid: mid, ask: mid, mid, spread: 0, ageSec: 9999, fresh: false, marketState: 'unknown', source: 'sin cotización en vivo (último cierre de vela)', synthetic: false, dayPct: null },
    plan: S.plan, pnl: planPnL(S.plan, q), stats: journalStats(S.journal), journal: S.journal.filter(j => j.fillPrice != null).slice(0, 8), lessons: S.lessons, recent: S.recent,
  };
}

/** Texto de la línea de estado mientras la IA trabaja (o espera cupo de Groq). */
function busyText(now) { return S.aiNote || `Han pasado ${Math.round((now - S.busyAt) / 1000)} s`; }
function setAiNote(msg) { S.aiNote = msg || ''; if (S.busy) $('ai-sub').textContent = busyText(Date.now()); }
/** Deja constancia de lo que se envió y guarda el límite real si Groq lo reveló. */
function noteFit(meta) {
  const f = meta?.fit;
  if (!f) return;
  if (f.learned && f.learned !== S.settings.tpm) { S.settings.tpm = f.learned; save('settings', S.settings); log(`Límite de tokens por minuto detectado en Groq: ${f.learned}.`); }
  log(`Consulta a la IA: ${f.rows} velas, razonamiento ${EFFORT[f.effort] ?? f.effort}, ${meta.usage?.total_tokens ?? '?'} tokens (límite ${f.limit} por minuto).`);
}

async function runAnalysis({ reason = 'manual', message = '', note = '' } = {}) {
  if (S.busy) { toast('La IA ya está analizando…'); return; }
  if (!getKey()) { toast('Falta la clave de la IA.', 'error'); openSettings(); return; }
  if (!S.ready) { toast('Aún no hay velas suficientes para analizar.', 'error'); return; }
  S.busy = true; S.busyAt = Date.now(); S.lastCall = Date.now(); S.lastError = '';
  renderBusy(); renderAI();
  let retry = '';
  try {
    recompute();
    const { decision, meta } = await analyze({ key: getKey(), endpoint: CONFIG.ai.endpoint, model: S.settings.model || CONFIG.ai.model, effort: S.settings.effort, tpm: S.settings.tpm, ctx: buildCtx(message), note, onStatus: setAiNote });
    noteFit(meta);
    retry = applyDecision(decision, meta, reason !== 'retry') || '';
  } catch (e) {
    S.lastError = e.message; log(`IA: ${e.message}`, 'error'); toast(e.message, 'error');
    S.nextAt = Date.now() + (e.status === 429 || e.retryAfter ? Math.max(60, (e.retryAfter || 0) + 5) * 1000 : 120000);
  } finally { S.busy = false; S.aiNote = ''; renderBusy(); }
  renderAll();
  if (retry) await runAnalysis({ reason: 'retry', message, note: retry });
}

/** Aplica TODO lo que la IA pida. Devuelve una nota de reintento si su plan era imposible de ejecutar. */
function applyDecision(d, meta, allowRetry) {
  const now = Date.now(), q = S.quote;
  const planResult = applyPlanDecision(d, now);
  if (planResult.retry && allowRetry) return planResult.retry;
  const params = mergeParams(S.params, d.engine);
  if (JSON.stringify(params) !== JSON.stringify(S.params)) {
    S.params = params; save('params', params); recompute();
    log(`La IA ajustó el motor: EMA ${params.emaFast}/${params.emaSlow}, pivote ${params.pivot}, FVG ${params.fvgMinAtr}, ATR ${params.atrPeriod}, velas ${params.detail}.`);
  }
  if (d.lesson) addLesson(d.lesson, 'ia');
  S.drawings = d.chart; save('drawings', S.drawings);
  S.alerts = d.alerts.map(a => ({ ...a, id: uid(), done: false, last: q?.mid ?? null })); save('alerts', S.alerts);
  S.banner = d.ui.banner; save('banner', S.banner);
  if (d.ui.notes) { S.notes = d.ui.notes; save('notes', S.notes); }
  applyUi(d.ui);
  S.decision = { ...d, t: now, meta }; save('decision', S.decision);
  S.recent = [{ t: now, decision: d.decision, confidence: d.confidence, headline: d.headline }, ...S.recent].slice(0, 12); save('recent', S.recent);
  S.thread = [...S.thread, { role: 'ai', t: now, headline: d.headline, text: d.reply || d.thesis, decision: d.decision }].slice(-14); save('thread', S.thread);
  S.nextAt = now + d.nextReviewSec * 1000;
  log(`IA: ${WORD[d.decision]} ${d.confidence}%, ${d.headline}`);
  return '';
}

function applyUi(ui) {
  if (ui.timeframe) setTf(ui.timeframe);
  for (const [k, v] of Object.entries(ui.layers)) if (v !== 'keep') S.layers[k] = v === 'on';
  save('layers', S.layers); renderLayers();
  if (ui.accent) { S.accent = ui.accent; save('accent', ui.accent); applyAccent(); }
  if (ui.view) setView(ui.view, true);
}

function applyPlanDecision(d, now) {
  const q = S.quote, p = S.plan && S.plan.status !== 'CLOSED' ? S.plan : null;
  let manage = d.manage;
  if (manage === 'ADJUST' && p?.status === 'PENDING') manage = 'NEW';
  if (manage === 'ADJUST' && !p) manage = 'NONE';
  if (manage === 'NEW') {
    if (!executable()) { log('Plan no abierto: no hay cotización vigente o el mercado está cerrado.', 'error'); toast('La IA propuso un plan, pero el mercado está cerrado o sin cotización vigente.', 'warn'); return {}; }
    const v = validatePlan({ dir: d.decision, type: d.plan.type, entry: d.plan.entry, sl: d.plan.sl, tp: d.plan.tp }, q, { M5: S.an.frames.M5.atr, M15: S.an.frames.M15.atr });
    if (!v.ok) {
      log(`Plan imposible de ejecutar: ${v.issues.join(' ')}`, 'error');
      return { retry: `Tu plan no se pudo ejecutar: ${v.issues.join(' ')} Precio actual: bid ${fmt(q.bid)}, ask ${fmt(q.ask)}. Corrige los precios o responde WAIT.` };
    }
    [...v.notes, ...v.warnings].forEach(n => log(n));
    if (p?.status === 'ACTIVE') commitPlan(manualClose(p, q, now));
    const plan = createPlan(v.plan, { be: d.plan.be, expiresMin: d.plan.expiresMin, conf: d.confidence, headline: d.headline, thesis: d.thesis, invalidation: d.plan.invalidation }, now);
    const r = stepPlan(plan, q, now);
    commitPlan(r.plan, r.events.filter(e => e.type !== 'FILLED' || plan.type !== 'MARKET'));
    ping(`Nuevo plan: ${WORD[plan.dir]}`, `${plan.type} ${fmt(plan.entry)}, SL ${fmt(plan.sl)}, TP ${fmt(plan.tp)}`, toneOf(plan.dir));
  } else if (manage === 'ADJUST') {
    const r = adjustPlan(p, { sl: d.plan.sl, tp: d.plan.tp, be: d.plan.be }, q);
    if (r.issues.length) log(`Ajuste ignorado: ${r.issues.join(' ')}`, 'error');
    else { commitPlan(r.plan); toast('La IA ajustó el plan.'); log(`Plan ajustado: SL ${fmt(r.plan.sl)}, TP ${fmt(r.plan.tp)}.`); }
  } else if (manage === 'CLOSE' && p) {
    commitPlan(manualClose(p, quoteLike(), now));
    toast(p.status === 'PENDING' ? 'La IA canceló la orden.' : 'La IA cerró la operación.');
  }
  return {};
}

function addLesson(text, tag) {
  const t = String(text).trim();
  if (!t || S.lessons.some(l => l.text.toLowerCase() === t.toLowerCase())) return;
  S.lessons = [{ id: uid(), t: Date.now(), text: t, tag }, ...S.lessons].slice(0, 12); save('lessons', S.lessons);
}

async function doReview(p) {
  if (!getKey()) return;
  try {
    const r = await review({ key: getKey(), endpoint: CONFIG.ai.endpoint, model: S.settings.model || CONFIG.ai.model, plan: p, bars: S.frames.M5.bars, tpm: S.settings.tpm });
    const j = S.journal.find(x => x.id === p.id);
    if (j) { j.grade = r.grade; j.verdict = r.verdict; save('journal', S.journal); }
    if (r.lesson) addLesson(r.lesson, p.result === 'TP' ? 'win' : 'loss');
    log(`Autoevaluación ${r.grade}: ${r.verdict}`); renderJournal(); renderAI();
  } catch (e) { log(`Autoevaluación omitida: ${e.message}`, 'error'); }
}

function sendMessage(text) {
  const t = text.trim();
  if (!t) return;
  if (S.busy) { toast('Espera: la IA está analizando.'); return; }
  S.thread = [...S.thread, { role: 'user', t: Date.now(), text: t }].slice(-14); save('thread', S.thread);
  renderAI();
  runAnalysis({ reason: 'chat', message: t });
}

/* ───────────── render ───────────── */
function renderAll() { renderTape(); renderBanners(); renderChart(); renderPlan(); renderAI(); renderJournal(); renderLogs(); }

function renderPill() {
  const q = S.quote, fresh = quoteFresh(q);
  let cls = '', text = 'Conectando';
  if (!q) { text = S.status === 'error' ? 'Sin conexión' : 'Conectando'; cls = S.status === 'error' ? 'err' : ''; }
  else if (q.synthetic) { text = 'Respaldo PAXG'; cls = 'gemini'; }
  else if (!fresh) { text = q.marketState === 'closed' ? 'Mercado cerrado' : 'Cotización vencida'; cls = 'err'; }
  else if (S.market?.live) { text = 'En vivo'; cls = 'live'; }
  else { text = 'REST'; cls = 'rest'; }
  $('dot').className = `dot ${cls}`; $('pill-text').textContent = text;
}

function renderTape() {
  const q = S.quote, fresh = quoteFresh(q), px = $('px'), c = q?.dayPct;
  px.textContent = q ? fmt(q.mid) : '—';
  if (q && S.prevMid !== null && q.mid !== S.prevMid) px.dataset.dir = q.mid > S.prevMid ? 'up' : 'dn';
  px.classList.toggle('stale', Boolean(q) && !fresh);
  $('chg').textContent = c === null || c === undefined ? '' : `${sgn(c)}%`;
  $('chg').className = `chg ${c > 0 ? 'up' : c < 0 ? 'dn' : ''}`;
  $('bid').textContent = q ? fmt(q.bid) : '—'; $('ask').textContent = q ? fmt(q.ask) : '—';
  $('spread').textContent = q ? (q.synthetic ? 'n/d' : fmt(q.spread)) : '—';
  $('mkt').textContent = !q ? 'Sin datos' : q.marketState === 'closed' ? 'Cerrado' : fresh ? 'Abierto' : `Hace ${Math.round(quoteAge(q))} s`;
  renderPill(); renderBanners(); updateTitle();
}

function updateTitle() {
  const dir = S.plan && S.plan.status !== 'CLOSED' ? S.plan.dir : S.decision?.decision;
  document.title = `${S.quote ? fmt(S.quote.mid) : 'XAUUSD'}${dir ? ` ${WORD[dir]}` : ''} · Expecter`;
}

function renderBanners() {
  const items = [];
  if (S.quote?.synthetic) items.push({ tone: 'info', text: 'Datos de respaldo: PAXG de Gemini. Los niveles pueden diferir del XAUUSD de tu broker.' });
  if (S.quote?.marketState === 'closed') items.push({ tone: 'warn', text: 'Mercado cerrado: la IA puede analizar, pero no abrirá planes.' });
  if (S.banner) items.push({ tone: S.banner.tone === 'info' ? 'ai' : S.banner.tone, text: S.banner.text });
  const html = items.map(i => `<div class="banner ${i.tone}">${esc(i.text)}</div>`).join('');
  if ($('banners').dataset.sig === html) return;
  $('banners').dataset.sig = html; $('banners').hidden = !items.length; $('banners').innerHTML = html;
}

function renderBusy() { $('busy').hidden = !S.busy; }
function renderLayers() { $('layers').innerHTML = Object.entries(LAYERS).map(([k, label]) => `<button type="button" data-layer="${k}" aria-pressed="${Boolean(S.layers[k])}">${label}</button>`).join(''); }
function renderTf() { document.querySelectorAll('#tf-seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tf === S.tf))); }
function renderOhlc() {
  const b = S.hover, f = S.frames[S.tf], n = f.bars.length + (f.open ? 1 : 0);
  $('ohlc').textContent = b ? `${stamp(b.t)}   O ${fmt(b.o)}   H ${fmt(b.h)}   L ${fmt(b.l)}   C ${fmt(b.c)}` : n ? `${S.tf}: ${n} velas` : 'Cargando velas…';
}

function renderChart() {
  const f = S.frames[S.tf], bars = f.open ? [...f.bars, f.open] : f.bars, ov = engineOverlays(S.an, S.tf), zones = [], lines = [];
  for (const z of ov.zones) if (S.layers[z.kind]) zones.push(z);
  for (const l of ov.lines) if (S.layers[l.kind]) lines.push(l);
  if (S.layers.ai) {
    for (const d of S.drawings) {
      if (d.tf !== 'ALL' && d.tf !== S.tf) continue;
      if (d.kind === 'zone') zones.push({ kind: 'ai', top: d.top, bottom: d.bottom, tone: d.tone, label: d.label });
      else lines.push({ kind: 'ai', price: d.price, tone: d.tone, label: d.label });
    }
  }
  const p = S.plan && S.plan.status !== 'CLOSED' ? S.plan : null;
  chart.setScene({
    bars, zones, lines, price: S.quote?.mid ?? bars.at(-1)?.c ?? null,
    ema: S.layers.ema ? { fast: S.params.emaFast, slow: S.params.emaSlow } : null,
    plan: p ? { dir: p.dir, entry: p.entry, sl: p.sl, tp: p.tp, status: p.status, since: p.filledAt ?? p.createdAt } : null,
  });
  renderOhlc();
}

function ladderSvg(p, px) {
  const W = 320, H = 236, T = 20, rx = 104, entry = p.status === 'PENDING' ? p.entry : p.fillPrice ?? p.entry, risk = Math.abs(entry - (p.sl0 ?? p.sl)) || 1;
  const vals = [entry, p.sl, p.tp, ...(Number.isFinite(px) ? [px] : [])];
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.1 || 1; lo -= pad; hi += pad;
  const Y = v => T + ((hi - v) / (hi - lo)) * (H - 2 * T);
  const items = [{ k: 'tp', y: Y(p.tp) }, { k: 'en', y: Y(entry) }, { k: 'sl', y: Y(p.sl) }].sort((a, b) => a.y - b.y);
  for (let i = 1; i < items.length; i++) items[i].y = Math.max(items[i].y, items[i - 1].y + 36);
  const over = items[2].y - (H - 10);
  if (over > 0) items.forEach(it => { it.y -= over; });
  const ly = Object.fromEntries(items.map(it => [it.k, it.y]));
  const yE = Y(entry), yS = Y(p.sl), yT = Y(p.tp);
  const seg = (a, b, cls) => `<rect class="${cls}" x="${rx - 7}" y="${Math.min(a, b)}" width="14" height="${Math.abs(b - a)}"/>`;
  const row = (k, cls, y, name, delta, value, vcls) => `<line class="lad-${cls}" x1="${rx - 20}" x2="${rx + 20}" y1="${y}" y2="${y}" stroke-width="3" stroke-linecap="round"/>`
    + `<path class="lad-${cls}" d="M${rx + 20} ${y} L158 ${ly[k]}" fill="none" stroke-width="1"/>`
    + `<text class="lad-k" x="164" y="${ly[k] - 7}">${name}${delta ? `, ${delta}` : ''}</text><text class="lad-v ${vcls}" x="164" y="${ly[k] + 13}">${fmt(value)}</text>`;
  const reward = Math.abs(p.tp - entry), loss = Math.abs(entry - p.sl);
  const pm = Number.isFinite(px) ? `<path class="lad-px" d="M${rx - 25} ${Y(px) - 7} L${rx - 25} ${Y(px) + 7} L${rx - 11} ${Y(px)} Z"/><text class="lad-pxt" x="${rx - 31}" y="${Y(px) + 5}" text-anchor="end">${fmt(px)}</text>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Escalera del plan: entrada ${fmt(entry)}, stop ${fmt(p.sl)}, objetivo ${fmt(p.tp)}">`
    + `<rect class="lad-rail" x="${rx - 7}" y="${T}" width="14" height="${H - 2 * T}" rx="3"/>${seg(yE, yT, 'lad-gain')}${seg(yE, yS, 'lad-loss')}`
    + row('tp', 'tp', yT, 'Objetivo', `+${fmt(reward)} (${(reward / risk).toFixed(1)}R)`, p.tp, 't')
    + row('en', 'en', yE, p.status === 'PENDING' ? `Orden ${p.type}` : 'Entrada', '', entry, '')
    + row('sl', 'sl', yS, 'Stop', `−${fmt(loss)} (1R)`, p.sl, 's') + pm + '</svg>';
}

function renderPlan() {
  const d = S.decision, p = S.plan, q = S.quote, live = p && p.status !== 'CLOSED' ? p : null;
  const shown = live ?? (p?.status === 'CLOSED' && p.fillPrice !== null ? p : null), pnl = planPnL(live, q);
  const word = live ? live.dir : d?.decision ?? 'WAIT', conf = live ? live.conf ?? d?.confidence ?? 0 : d?.confidence ?? 0;
  let chip = '<span class="chip">Sin operación abierta</span>';
  if (live?.status === 'PENDING') chip = `<span class="chip ai">Orden ${esc(live.type)} pendiente</span>`;
  else if (live?.status === 'ACTIVE') chip = pnl ? `<span class="chip ${pnl.r >= 0 ? 'bull' : 'bear'}">En curso ${sgn(pnl.r)}R, ${sgn(pnl.pts)} USD</span>` : '<span class="chip ai">En curso, esperando cotización</span>';
  else if (p?.status === 'CLOSED') chip = `<span class="chip ${p.r > 0 ? 'bull' : p.r < 0 ? 'bear' : ''}">${RESULT[p.result]}${p.r !== null ? `, ${sgn(p.r)}R` : ''}</span>`;

  const verdict = $('verdict');
  if (d || live) {
    verdict.className = `verdict ${dirClass(word)}`;
    verdict.innerHTML = `<div class="v-word">${WORD[word]}</div><div class="v-meta">${chip}<span>Confianza ${conf}%</span>${d ? `<span>${ago(d.t)}</span>` : ''}</div><div class="conf"><i style="width:${conf}%"></i></div><p class="v-head">${esc(live ? live.headline : d.headline)}</p>`;
  } else {
    verdict.className = 'verdict wait';
    verdict.innerHTML = '<div class="v-word">Sin análisis</div><div class="v-meta"><span>La IA aún no ha mirado el mercado.</span></div>';
  }

  const hint = d?.scenarios?.[0] ? `<br>${esc(d.scenarios[0].trigger)}` : '';
  $('ladder').innerHTML = shown ? ladderSvg(shown, shown.status === 'CLOSED' ? shown.closePrice : q?.mid) : `<div class="empty">${d?.decision === 'WAIT' ? 'La IA espera una mejor oportunidad.' : 'Cuando la IA abra un plan verás aquí la entrada, el stop y el objetivo.'}${hint}</div>`;
  if (shown) {
    const entry = shown.status === 'PENDING' ? shown.entry : shown.fillPrice ?? shown.entry, risk = Math.abs(entry - (shown.sl0 ?? shown.sl)) || 1;
    $('levels').innerHTML = [['Entrada', fmt(entry), ''], ['Stop loss', fmt(shown.sl), 'bear'], ['Take profit', fmt(shown.tp), 'bull'], ['R:R', `${(Math.abs(shown.tp - entry) / risk).toFixed(2)}:1`, '']].map(([k, v, c]) => `<div><dt>${k}</dt><dd class="${c}">${v}</dd></div>`).join('');
  } else $('levels').innerHTML = '';
  $('plan-actions').innerHTML = live ? `<button type="button" class="btn danger" data-act="plan-close">${live.status === 'PENDING' ? 'Cancelar orden' : 'Cerrar ahora'}</button>` : p?.status === 'CLOSED' ? '<button type="button" class="btn" data-act="plan-dismiss">Ocultar resultado</button>' : '';

  const thesis = d?.thesis || live?.thesis, inv = live?.invalidation || d?.plan?.invalidation;
  $('why').innerHTML = thesis ? `<h3>Por qué</h3><p>${esc(thesis)}</p>${inv ? `<p class="inv">Se anula si: ${esc(inv)}</p>` : ''}${live?.status === 'PENDING' ? `<p class="inv">La orden caduca en ${Math.max(0, Math.round((live.expiresAt - Date.now()) / 60000))} min.</p>` : ''}` : '';
  $('checklist').innerHTML = d?.checklist?.length ? `<h3>Lista de verificación</h3>${d.checklist.map(c => `<div class="chk ${c.ok ? 'ok' : ''}"><i>${c.ok ? '✓' : '✕'}</i><div>${esc(c.label)}${c.detail ? `<small>${esc(c.detail)}</small>` : ''}</div></div>`).join('')}` : '';
  $('scenarios').innerHTML = d?.scenarios?.length ? `<h3>Escenarios</h3>${d.scenarios.map(s => `<div class="sc"><b>${esc(s.name)}</b><span class="chip ai">${s.probability}%</span><small>${esc(s.trigger)}${s.target ? `, objetivo ${fmt(s.target)}` : ''}</small></div>`).join('')}` : '';
}
const renderPlanLive = () => { if (S.plan && S.plan.status !== 'CLOSED') renderPlan(); };

function renderAI() {
  const d = S.decision, m = d?.meta, now = Date.now();
  $('ai-status').textContent = S.busy ? 'Analizando…' : S.lastError ? 'No se pudo analizar' : d ? `Analizado ${ago(d.t)}` : 'La IA está lista';
  $('ai-sub').textContent = S.busy ? busyText(now) : m ? `${String(m.model).split('/').pop()}, ${(m.ms / 1000).toFixed(1)} s${m.usage?.total_tokens ? `, ${m.usage.total_tokens} tokens` : ''}${m.fit ? `, ${m.fit.rows} velas${m.fit.effort !== S.settings.effort ? `, razonamiento ${EFFORT[m.fit.effort] ?? m.fit.effort}` : ''}` : ''}` : '';
  document.querySelectorAll('.js-analyze').forEach(b => { b.disabled = S.busy; b.textContent = S.busy ? 'Analizando…' : 'Analizar ahora'; });
  $('sw-auto').checked = S.settings.auto;
  $('auto-note').textContent = !S.settings.auto ? 'Apagado: la IA solo analiza cuando se lo pides.' : S.busy ? '' : `Próxima revisión ${S.nextAt > now + 60000 ? `en ${Math.round((S.nextAt - now) / 60000)} min` : 'en breve'}, si hay datos vigentes.`;

  $('thread').innerHTML = [...S.thread.slice(-8)].reverse().map(t => t.role === 'user'
    ? `<div class="msg user">${esc(t.text)}<time>${clock(t.t, false)}</time></div>`
    : `<div class="msg ai"><b>${esc(t.headline)}</b>${esc(t.text)}<time>${WORD[t.decision]}, ${clock(t.t, false)}</time></div>`).join('') + (S.lastError ? `<p class="err-line">${esc(S.lastError)}</p>` : '');
  $('ai-tfs').innerHTML = (d?.timeframes ?? []).map(t => `<div class="tfc ${t.bias === 'BULL' ? 'bull' : t.bias === 'BEAR' ? 'bear' : ''}"><b>${t.tf} ${BIAS[t.bias]}</b>${esc(t.note)}</div>`).join('');
  $('ai-risks').innerHTML = d?.risks?.length ? `<h3>Riesgos</h3><ul class="list-plain">${d.risks.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : '';
  $('ai-notes').innerHTML = S.notes ? `<h3>Notas de la IA</h3><p>${esc(S.notes)}</p>` : '';
  const p = S.params;
  $('ai-engine').innerHTML = `<h3>Motor</h3><p class="mono-line">EMA ${p.emaFast}/${p.emaSlow}, pivote ${p.pivot}, FVG desde ${p.fvgMinAtr} ATR, ATR ${p.atrPeriod}, detalle ${p.detail}. La IA puede cambiarlo; tú puedes <button type="button" class="link-btn" data-act="reset-params">restablecerlo</button>.</p>${S.alerts.length ? `<p class="mono-line">Alertas activas: ${S.alerts.map(a => `${a.when.replace('_', ' ')} ${fmt(a.price)}`).join(', ')}.</p>` : ''}`;
  $('lessons').innerHTML = `<h3>Memoria de la IA</h3>${S.lessons.length ? S.lessons.map(l => `<div class="lesson"><span>${esc(l.text)}</span><button type="button" data-act="del-lesson" data-id="${l.id}" aria-label="Olvidar esta lección">✕</button></div>`).join('') : '<p class="empty-line">Aún sin lecciones. La IA las guarda al analizar y al revisar sus operaciones cerradas.</p>'}`;
  $('ai-history').innerHTML = S.recent.length ? `<h3>Historial de decisiones</h3>${S.recent.slice(0, 8).map(r => `<div class="lesson"><span>${clock(r.t, false)} ${WORD[r.decision]} ${r.confidence}%: ${esc(r.headline)}</span></div>`).join('')}` : '';
}

function renderJournal() {
  const s = journalStats(S.journal);
  $('stats').innerHTML = [['Operaciones', s.n], ['Acierto', `${s.winRate}%`], ['R total', sgn(s.totalR)], ['R medio', sgn(s.avgR)]].map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join('');
  $('journal-list').innerHTML = S.journal.length
    ? S.journal.slice(0, 40).map(j => `<div class="row"><div class="row-top"><span class="chip ${j.dir === 'LONG' ? 'bull' : 'bear'}">${WORD[j.dir]}</span><span class="grow">${esc(j.headline || 'Sin titular')}</span><span class="r-val ${j.r > 0 ? 'bull' : j.r < 0 ? 'bear' : ''}">${sgn(j.r)}R</span></div><small>${RESULT[j.result] ?? j.result}, ${stamp(j.closedAt)}${j.grade ? `, autoevaluación ${j.grade}` : ''}</small>${j.verdict ? `<small>${esc(j.verdict)}</small>` : ''}</div>`).join('')
    : '<p class="empty-line">Aún no hay operaciones cerradas. Cuando la IA abra y cierre un plan, aparecerá aquí con su autoevaluación.</p>';
}
function renderLogs() { $('logs').innerHTML = S.logs.slice(0, 40).map(l => `<div class="${l.type}">${clock(l.t)} ${esc(l.msg)}</div>`).join('') || '<div>Sin eventos todavía.</div>'; }

let liveTimer = 0;
function liveRender() {
  if (liveTimer) return;
  liveTimer = setTimeout(() => { liveTimer = 0; renderTape(); renderChart(); renderPlanLive(); }, 250);
}

/* ───────────── interfaz ───────────── */
function setView(v, fromAi = false) {
  if (!['chart', 'plan', 'ai', 'journal'].includes(v)) return;
  document.body.dataset.view = v;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  if (fromAi && isDesktop()) $(`panel-${v}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  if (v === 'chart') chart.invalidate();
}
function setTf(tf) {
  if (!S.frames[tf]) return;
  S.tf = tf; S.hover = null; renderTf(); chart.reset(); renderChart();
}
function applyAccent() { document.documentElement.dataset.accent = S.accent || ''; chart.readTheme(); }
async function applyWake() {
  try {
    if (S.settings.wake && 'wakeLock' in navigator && !document.hidden) S.wake = await navigator.wakeLock.request('screen');
    else if (S.wake) { await S.wake.release(); S.wake = null; }
  } catch { /* no soportado */ }
}

function openSettings() {
  const s = S.settings;
  $('f-key').value = s.key || ''; $('f-model').value = s.model; $('f-tpm').value = s.tpm ?? CONFIG.ai.tpm; $('f-effort').value = s.effort; $('f-detail').value = S.params.detail; $('f-source').value = s.source;
  $('f-sound').checked = s.sound; $('f-vibrate').checked = s.vibrate; $('f-wake').checked = s.wake; $('set-status').textContent = '';
  if (!$('settings').open) $('settings').showModal();
}
function saveSettings() {
  const prev = S.settings;
  S.settings = { ...prev, key: $('f-key').value.trim(), model: $('f-model').value.trim() || CONFIG.ai.model, tpm: Math.round(clamp(Number($('f-tpm').value) || CONFIG.ai.tpm, 2000, 2000000)), effort: $('f-effort').value, source: $('f-source').value, sound: $('f-sound').checked, vibrate: $('f-vibrate').checked, wake: $('f-wake').checked };
  S.params = mergeParams(S.params, { detail: $('f-detail').value });
  save('settings', S.settings); save('params', S.params); resetLadder();
  $('settings').close(); applyWake(); recompute(); renderAI(); toast('Ajustes guardados.');
  if (prev.source !== S.settings.source) loadHistory();
}
async function testConnection() {
  const key = $('f-key').value.trim() || CONFIG.ai.key, model = $('f-model').value.trim() || CONFIG.ai.model, out = $('set-status');
  out.textContent = 'Probando…';
  try {
    const ids = await listModels({ key, url: CONFIG.ai.models });
    $('model-list').innerHTML = ids.map(id => `<option value="${esc(id)}"></option>`).join('');
    out.textContent = ids.includes(model) ? `Conexión correcta. El modelo ${model} está disponible.` : `Conexión correcta, pero «${model}» no aparece en tu cuenta (${ids.length} modelos).`;
  } catch (e) { out.textContent = `Error: ${e.message}`; }
}
function wipeAll() {
  if (!confirm('¿Borrar ajustes, registro, memoria y plan guardados en este navegador?')) return;
  Object.keys(localStorage).filter(k => k.startsWith(`${CONFIG.prefix}:`)).forEach(k => localStorage.removeItem(k));
  location.reload();
}
function exportJournal() {
  const blob = new Blob([JSON.stringify({ exportado: new Date().toISOString(), registro: S.journal, lecciones: S.lessons }, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `expecter-registro-${new Date().toISOString().slice(0, 10)}.json` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function act(name, el) {
  switch (name) {
    case 'analyze': runAnalysis({ reason: 'manual' }); break;
    case 'fit': chart.reset(); break;
    case 'settings': openSettings(); break;
    case 'settings-close': $('settings').close(); break;
    case 'settings-save': saveSettings(); break;
    case 'settings-test': testConnection(); break;
    case 'settings-wipe': wipeAll(); break;
    case 'export': exportJournal(); break;
    case 'plan-close': if (S.plan && S.plan.status !== 'CLOSED') { commitPlan(manualClose(S.plan, quoteLike(), Date.now())); toast('Plan cerrado manualmente.'); } break;
    case 'plan-dismiss': S.plan = null; save('plan', null); renderPlan(); updateTitle(); break;
    case 'del-lesson': S.lessons = S.lessons.filter(l => l.id !== el.dataset.id); save('lessons', S.lessons); renderAI(); break;
    case 'reset-params': S.params = { ...DEFAULT_PARAMS, detail: S.params.detail }; save('params', S.params); recompute(); renderChart(); renderAI(); toast('Motor restablecido.'); break;
    case 'clear-journal': if (S.journal.length && confirm('¿Borrar todo el registro de operaciones?')) { S.journal = []; save('journal', []); renderJournal(); toast('Registro borrado.'); } break;
    default: break;
  }
}

function bindUI() {
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-act],[data-tf],[data-layer],#tabs [data-view]');
    if (!t) return;
    if (t.dataset.tf) setTf(t.dataset.tf);
    else if (t.dataset.layer) { S.layers[t.dataset.layer] = !S.layers[t.dataset.layer]; save('layers', S.layers); renderLayers(); renderChart(); }
    else if (t.dataset.act) act(t.dataset.act, t);
    else if (t.dataset.view) setView(t.dataset.view);
  });
  $('sw-auto').addEventListener('change', e => { S.settings.auto = e.target.checked; save('settings', S.settings); if (S.settings.auto) S.nextAt = Date.now() + 2000; renderAI(); });
  $('chat-form').addEventListener('submit', e => { e.preventDefault(); const i = $('ask-input'); const v = i.value; i.value = ''; sendMessage(v); });
  $('settings').addEventListener('click', e => { if (e.target === $('settings')) $('settings').close(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) save('plan', S.plan);
    else { applyWake(); loadHistory(); pollQuote(); }
  });
  addEventListener('pagehide', () => save('plan', S.plan));
}

/* ───────────── ciclo de vida ───────────── */
function autoTick(now) {
  if (!S.settings.auto || S.busy || !S.ready || document.hidden || !getKey()) return;
  if (now < S.nextAt || now - S.lastCall < 40000 || !executable()) return;
  const note = S.alertNote || ''; S.alertNote = '';
  runAnalysis({ reason: 'auto', note });
}

function tick1s() {
  const now = Date.now(), p = S.plan;
  if (S.quote) renderTape();
  if (p?.status === 'PENDING' && now >= p.expiresAt && S.quote) { const r = stepPlan(p, S.quote, now); commitPlan(r.plan, r.events); }
  if (S.busy) $('ai-sub').textContent = busyText(now);
  if (now - S.savedAt > 15000) { save('plan', S.plan); S.savedAt = now; }
  autoTick(now);
}

async function boot() {
  applyAccent(); renderLayers(); renderTf(); setView('chart'); recompute(); renderAll();
  S.market = new Market({ onQuote, onBars: (id, data) => { S.frames[id] = { bars: data.bars, open: data.open }; }, onCandle, onStatus: setStatus, getSource: () => S.settings.source });
  setStatus('connecting');
  await Promise.all([loadHistory(), pollQuote()]);
  S.nextAt = S.decision ? Math.max(Date.now() + 3000, S.decision.t + (S.decision.nextReviewSec ?? 300) * 1000) : Date.now() + 3000;
  S.market.startStream().then(renderPill);
  setInterval(() => { if (!(S.market.live && Date.now() - S.market.lastTickAt < 8000)) pollQuote(); }, CONFIG.pollMs);
  setInterval(() => { if (!document.hidden) loadHistory(); }, CONFIG.historyMs);
  setInterval(tick1s, 1000);
  applyWake();
}

bindUI();
boot().catch(e => { console.error(e); setStatus('error', `Error de inicio: ${e.message}`); toast(`Error de inicio: ${e.message}`, 'error'); });
