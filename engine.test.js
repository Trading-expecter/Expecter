// engine.test.js — pruebas sin red ni navegador:  node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from './engine.js';
import * as A from './ai.js';
import * as M from './market.js';
import * as B from './budget.js';

/* ───────── utilidades de prueba ───────── */
const mk = (closes, t0 = Date.UTC(2026, 11, 10), ms = 300000) => closes.map((c, i) => {
  const o = i ? closes[i - 1] : c;
  return { t: t0 + i * ms, o, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, c, v: 0 };
});
function walk(n, ms, t0, start = 3600, seed = 11) {
  let s = seed, p = start;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: n }, (_, i) => {
    const o = p; p += (rnd() - 0.48) * 1.6 * Math.sqrt(ms / 300000);
    return { t: t0 + i * ms, o: +o.toFixed(2), h: +(Math.max(o, p) + rnd() * 0.8).toFixed(2), l: +(Math.min(o, p) - rnd() * 0.8).toFixed(2), c: +p.toFixed(2), v: 0 };
  });
}
const NOW = Date.UTC(2026, 11, 11, 14, 32);
const frames = () => ({
  H1: { bars: walk(168, 3600000, NOW - 168 * 3600000 - 32 * 60000), open: null },
  M30: { bars: walk(192, 1800000, NOW - 192 * 1800000), open: null },
  M15: { bars: walk(192, 900000, NOW - 192 * 900000), open: null },
  M5: { bars: walk(288, 300000, NOW - 288 * 300000), open: { t: NOW - 120000, o: 3650, h: 3651, l: 3649.5, c: 3650.5, v: 0, isOpen: true } },
});
const Q = { bid: 100, ask: 100.3, mid: 100.15 };
const quoteFull = { bid: 3649.1, ask: 3649.4, mid: 3649.25, spread: 0.3, ageSec: 2, fresh: true, marketState: 'open', source: 'BiQuote', synthetic: false, dayPct: 0.42 };
const reply = (status, payload, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: k => headers[k.toLowerCase()] ?? null }, json: async () => payload, text: async () => JSON.stringify(payload) });
const withFetch = async (fn, handler) => { const prev = globalThis.fetch; globalThis.fetch = handler; try { return await fn(); } finally { globalThis.fetch = prev; } };

/* ───────── indicadores ───────── */
test('ema, rsi y atr dan valores coherentes', () => {
  const up = Array.from({ length: 60 }, (_, i) => 100 + i);
  const e = E.ema(up, 10);
  assert.equal(e[8], null); assert.ok(e[9] > 100 && e[59] < 160 && e[59] > e[30]);
  assert.equal(E.rsi(up, 14).at(-1), 100);
  const bars = mk(up);
  const atr = E.atrSeries(bars, 14).at(-1);
  assert.ok(atr > 1 && atr < 2.5, `atr=${atr}`);
});

test('estructura: detecta BOS alcista al romper el último máximo', () => {
  const path = [100, 101, 102, 103, 104, 105, 106, 107, 108, 107, 106, 105, 104, 105, 106, 107, 108, 109, 110];
  const bars = mk(path), pv = E.findPivots(bars, 2, 2), st = E.analyzeStructure(bars, pv, 2);
  assert.ok(pv.some(p => p.type === 'H' && p.i === 8));
  assert.ok(st.events.some(e => e.dir === 'BULL'), JSON.stringify(st.events));
  assert.equal(st.trend, 'BULL');
});

test('FVG alcista: hueco de tres velas sin rellenar', () => {
  const bars = [
    { t: 0, o: 99, h: 100, l: 98.5, c: 99.8, v: 0 }, { t: 1, o: 99.8, h: 104, l: 99.7, c: 103.8, v: 0 }, { t: 2, o: 103.8, h: 105, l: 103, c: 104.5, v: 0 },
    { t: 3, o: 104.5, h: 105.5, l: 104, c: 105, v: 0 },
  ];
  const z = E.findFvgs(bars, 1, 0.1);
  assert.equal(z.length, 1); assert.equal(z[0].dir, 'BULL'); assert.equal(z[0].bottom, 100); assert.equal(z[0].top, 103); assert.equal(z[0].filled, 0);
});

test('niveles: día previo, sesiones y salto de fin de semana', () => {
  const f = frames(), lv = E.keyLevels(f, NOW);
  assert.equal(lv.prevDay.date, '12-10'); assert.ok(lv.prevDay.h > lv.prevDay.l);
  assert.ok(lv.sessions.asia && lv.sessions.london && lv.sessions.ny.live);
  const monday = Date.UTC(2026, 11, 14, 10, 0), fri = Date.UTC(2026, 11, 11, 0, 0);
  const h1 = [...walk(24, 3600000, fri), ...walk(2, 3600000, Date.UTC(2026, 11, 13, 22, 0))];
  const lm = E.keyLevels({ H1: { bars: h1, open: null }, M5: { bars: [], open: null } }, monday);
  assert.equal(lm.prevDay.date, '12-11', 'debe saltar el domingo casi vacío');
});

test('análisis completo + features compactas', () => {
  const an = E.analyzeAll(frames(), { mid: 3650.5 }, E.DEFAULT_PARAMS, NOW);
  for (const id of E.FRAME_IDS) assert.ok(an.frames[id].ready, id);
  assert.ok(an.sr.length > 0 && an.round.up[0] > 3650.5);
  const f = E.aiFeatures(an.frames.M15);
  assert.ok(f.structure && f.ema.fast.p === 20 && JSON.stringify(f).length < 3000);
  const ov = E.engineOverlays(an, 'M15'); assert.ok(Array.isArray(ov.lines) && ov.lines.length > 0);
});

test('mergeParams respeta límites y 0 = sin cambio', () => {
  const p = E.mergeParams(E.DEFAULT_PARAMS, { emaFast: 500, pivot: 0, fvgMinAtr: 0.9, detail: 'wide', atrPeriod: 3 });
  assert.equal(p.emaFast, 60); assert.equal(p.pivot, 3); assert.equal(p.fvgMinAtr, 0.8); assert.equal(p.detail, 'wide'); assert.equal(p.atrPeriod, 5);
  assert.ok(p.emaSlow > p.emaFast);
});

/* ───────── plan: validación y ejecución ───────── */
test('validatePlan acepta lo posible y rechaza lo imposible', () => {
  const G = { bid: 3649.1, ask: 3649.4, mid: 3649.25, spread: 0.3 }, atr = { M5: 1, M15: 2 };
  const ok = E.validatePlan({ dir: 'LONG', type: 'MARKET', sl: 3644, tp: 3660 }, G, atr);
  assert.ok(ok.ok, ok.issues.join(' ')); assert.equal(ok.plan.entry, 3649.4); assert.ok(ok.plan.rr > 1.9);
  assert.ok(!E.validatePlan({ dir: 'LONG', type: 'MARKET', sl: 3650, tp: 3660 }, G, atr).ok, 'SL sobre la entrada');
  assert.ok(!E.validatePlan({ dir: 'SHORT', type: 'LIMIT', entry: 3640, sl: 3655, tp: 3625 }, G, atr).ok, 'SHORT limit bajo el bid');
  assert.ok(!E.validatePlan({ dir: 'LONG', type: 'MARKET', sl: 3649.2, tp: 3660 }, G, atr).ok, 'stop dentro del spread');
  assert.ok(!E.validatePlan({ dir: 'LONG', type: 'MARKET', sl: 3500, tp: 3660 }, G, atr).ok, 'stop a más del 2%');
  const near = E.validatePlan({ dir: 'LONG', type: 'LIMIT', entry: 3649.5, sl: 3644, tp: 3660 }, G, atr);
  assert.ok(near.ok && near.plan.type === 'MARKET' && near.notes.length === 1, 'LIMIT casi al precio se ejecuta a mercado');
  const lowRR = E.validatePlan({ dir: 'LONG', type: 'MARKET', sl: 3647, tp: 3651 }, G, atr);
  assert.ok(lowRR.ok && lowRR.warnings.length === 1, 'R:R bajo es aviso, no rechazo');
});

test('plan LIMIT: se rellena, llega al TP y calcula R', () => {
  let p = E.createPlan({ dir: 'LONG', type: 'LIMIT', entry: 99, sl: 97, tp: 103 }, {}, 1000);
  let r = E.stepPlan(p, { bid: 99.4, ask: 99.7 }, 2000); assert.equal(r.plan.status, 'PENDING');
  r = E.stepPlan(r.plan, { bid: 98.8, ask: 99 }, 3000); assert.equal(r.plan.status, 'ACTIVE'); assert.equal(r.plan.fillPrice, 99);
  r = E.stepPlan(r.plan, { bid: 103.1, ask: 103.4 }, 4000);
  assert.equal(r.plan.status, 'CLOSED'); assert.equal(r.plan.result, 'TP'); assert.equal(r.plan.r, 2);
});

test('plan SHORT: SL con ask, break-even, caducidad e invalidación', () => {
  let p = E.createPlan({ dir: 'SHORT', type: 'MARKET', entry: 100, sl: 102, tp: 96 }, {}, 1000);
  let r = E.stepPlan(p, { bid: 100, ask: 100.2 }, 1100); assert.equal(r.plan.fillPrice, 100);
  r = E.stepPlan(r.plan, { bid: 101.9, ask: 102.1 }, 1200); assert.equal(r.plan.result, 'SL'); assert.equal(r.plan.r, -1);

  p = E.createPlan({ dir: 'LONG', type: 'MARKET', entry: 100, sl: 99, tp: 103 }, { be: 101 }, 1000);
  r = E.stepPlan(p, { bid: 99.95, ask: 100 }, 1100);
  r = E.stepPlan(r.plan, { bid: 101.1, ask: 101.4 }, 1200); assert.ok(r.plan.beDone && r.plan.sl === 100);
  r = E.stepPlan(r.plan, { bid: 99.9, ask: 100.2 }, 1300); assert.equal(r.plan.result, 'BE'); assert.equal(r.plan.r, 0);

  p = E.createPlan({ dir: 'LONG', type: 'LIMIT', entry: 95, sl: 93, tp: 99 }, { expiresMin: 5 }, 0);
  assert.equal(E.stepPlan(p, Q, 6 * 60000).plan.result, 'EXPIRED');
  const gap = E.stepPlan(p, { bid: 94.3, ask: 94.6 }, 1000).plan;
  assert.equal(gap.fillPrice, 94.6, 'un LIMIT con salto se ejecuta al precio o mejor, no peor');
  const stop = E.createPlan({ dir: 'LONG', type: 'STOP', entry: 101, sl: 99, tp: 105 }, {}, 0);
  assert.equal(E.stepPlan(stop, { bid: 98.9, ask: 99.2 }, 1000).plan.result, 'INVALIDATED');
});

test('scanBars: si SL y TP caen en la misma vela, gana el SL', () => {
  let p = E.createPlan({ dir: 'LONG', type: 'MARKET', entry: 100, sl: 99, tp: 101 }, {}, 1000);
  p = E.stepPlan(p, { bid: 99.9, ask: 100 }, 1100).plan;
  const r = E.scanBars(p, [{ t: 5000, o: 100, h: 101.2, l: 98.9, c: 100.5, v: 0 }], 9000);
  assert.equal(r.plan.result, 'SL'); assert.ok(r.events[0].viaBars);
  const none = E.scanBars(p, [{ t: 50, o: 100, h: 105, l: 90, c: 100, v: 0 }], 9000);
  assert.equal(none.plan.status, 'ACTIVE', 'velas anteriores al plan se ignoran');
});

test('adjustPlan, cierre manual y estadísticas', () => {
  let p = E.createPlan({ dir: 'LONG', type: 'MARKET', entry: 100, sl: 99, tp: 104 }, {}, 1000);
  p = E.stepPlan(p, { bid: 99.9, ask: 100 }, 1100).plan;
  assert.equal(E.adjustPlan(p, { sl: 100.4 }, { bid: 101, ask: 101.2 }).plan.sl, 100.4);
  assert.ok(E.adjustPlan(p, { sl: 101.5 }, { bid: 101, ask: 101.2 }).issues.length);
  const closed = E.manualClose(p, { bid: 101, ask: 101.3 }, 2000); assert.equal(closed.result, 'MANUAL'); assert.equal(closed.r, 1);
  const s = E.journalStats([{ fillPrice: 1, r: 2 }, { fillPrice: 1, r: -1 }, { fillPrice: 1, r: 0 }, { fillPrice: null, r: null }]);
  assert.deepEqual([s.n, s.wins, s.losses, s.be, s.winRate, s.totalR], [3, 1, 1, 1, 33, 1]);
});

/* ───────── IA: JSON, sanitización y prompt ───────── */
test('parseJsonLoose tolera vallas, <think> y texto alrededor', () => {
  assert.equal(A.parseJsonLoose('```json\n{"a":1}\n```').a, 1);
  assert.equal(A.parseJsonLoose('<think>pienso {x}</think>{"a":2}').a, 2);
  assert.equal(A.parseJsonLoose('Aquí va: {"a":3,"b":{"c":"}"}} fin').a, 3);
  assert.throws(() => A.parseJsonLoose('nada de json'), A.AiError);
});

test('sanitizeDecision corrige formato y descarta dibujos absurdos, sin tocar la estrategia', () => {
  const d = A.sanitizeDecision({
    decision: 'long', manage: 'new', confidence: 150, headline: 'Compra en retroceso', thesis: 'x'.repeat(2000),
    plan: { orderType: 'limit', entry: '3640.5', stopLoss: 3635, takeProfit: 3655, breakEvenAt: 0, expiresMin: 9999 },
    chart: [{ kind: 'line', price: 9999, label: 'fuera' }, { kind: 'line', price: 3655, label: 'objetivo', tone: 'bull', tf: 'M15' }, { kind: 'zone', top: 3640, bottom: 3645, label: 'OB' }, { kind: 'zone', top: 0, bottom: 0 }, { kind: 'raro' }],
    alerts: [{ price: 3660, when: 'above', then: 'analyze' }, { price: 3600, when: 'sideways' }],
    ui: { view: 'plan', timeframe: 'M15', layers: { fvg: 'off', ema: 'on', otra: 'on' }, banner: { text: 'Atento', tone: 'warn' }, accent: 'cyan' },
    engine: { emaFast: 12, pivot: 0, detail: 'wide' }, nextReviewSec: 5, lesson: 'Esperar el cierre M5.',
  }, { price: 3650 });
  assert.equal(d.decision, 'LONG'); assert.equal(d.manage, 'NEW'); assert.equal(d.confidence, 100); assert.ok(d.thesis.length <= 900);
  assert.equal(d.plan.type, 'LIMIT'); assert.equal(d.plan.entry, 3640.5); assert.equal(d.plan.be, null); assert.equal(d.plan.expiresMin, 720);
  assert.equal(d.chart.length, 2); assert.equal(d.chart[1].top, 3645); assert.equal(d.chart[1].bottom, 3640);
  assert.equal(d.alerts.length, 1); assert.equal(d.ui.layers.fvg, 'off'); assert.equal(d.ui.layers.ema, 'on'); assert.equal(d.ui.layers.ob, 'keep');
  assert.equal(d.ui.banner.tone, 'warn'); assert.equal(d.ui.accent, 'cyan'); assert.equal(d.engine.emaFast, 12); assert.equal(d.engine.pivot, null);
  assert.equal(d.nextReviewSec, 60);
  const w = A.sanitizeDecision({ decision: 'WAIT', manage: 'NEW', plan: { orderType: 'MARKET' } }, { price: 3650 });
  assert.equal(w.manage, 'NONE', 'WAIT nunca abre plan');
  assert.equal(A.sanitizeDecision('basura').decision, 'WAIT');
});

const baseCtx = () => {
  const f = frames(), an = E.analyzeAll(f, { mid: 3649.25 }, E.DEFAULT_PARAMS, NOW);
  return { now: NOW, params: E.DEFAULT_PARAMS, an, frames: f, quote: quoteFull, plan: null, pnl: null, stats: E.journalStats([]), journal: [], lessons: [{ text: 'No perseguir tras un impulso de 3 ATR.' }], recent: [{ t: NOW - 600000, decision: 'WAIT', confidence: 40, headline: 'Rango' }], userMessage: 'busca ventas' };
};

test('el prompt lleva velas reales de las 4 temporalidades, memoria y el mensaje del usuario', () => {
  const p = A.buildPrompt(baseCtx());
  for (const s of ['# MERCADO', '## H1', '## M30', '## M15', '## M5', 'Ind M5:', '# PLAN ACTUAL', '# TUS LECCIONES', 'busca ventas', 'No perseguir']) assert.ok(p.includes(s), s);
  assert.ok(p.includes('@14:30*'), 'marca la vela en formación');
  const rows = p.split('\n').filter(l => /^[\d.]+ [\d.]+ [\d.]+ [\d.]+$/.test(l)).length;
  assert.ok(rows >= 200, `filas de velas: ${rows}`);
  assert.ok(A.buildPrompt(baseCtx(), { counts: A.scaleCounts(E.DETAIL.normal, 0.3), lean: 2 }).length < p.length / 2, 'con poco cupo el prompt se encoge');
  console.log(`   prompt completo: ${p.length} caracteres (~${B.estimateTokens(p)} tokens), ${rows} velas`);
});

const goodDecision = { decision: 'LONG', confidence: 71, headline: 'Compra en retroceso', thesis: 'Estructura alcista.', reply: '', manage: 'NEW', plan: { orderType: 'LIMIT', entry: 3645, stopLoss: 3640, takeProfit: 3658, breakEvenAt: 0, expiresMin: 60, invalidation: 'Cierre M15 bajo 3640' }, timeframes: [], checklist: [], scenarios: [], risks: [], chart: [], ui: { view: '', timeframe: '', layers: {}, banner: { text: '', tone: 'info' }, accent: '', notes: '' }, engine: {}, alerts: [], nextReviewSec: 240, lesson: '' };
const ok = body => reply(200, { choices: [{ message: { content: JSON.stringify(body) }, finish_reason: 'stop' }], usage: { total_tokens: 1234 } });
const call = (extra = {}) => A.analyze({ key: 'k', endpoint: 'https://x/chat', model: 'm', effort: 'medium', ctx: baseCtx(), ...extra });

test('analyze: con cupo de sobra empieza por el esquema estricto y sube la escalera si el modelo lo rechaza', async () => {
  A.resetLadder(); const bodies = [];
  const out = await withFetch(() => call({ tpm: 100000 }), async (_u, o) => { const b = JSON.parse(o.body); bodies.push(b); return bodies.length === 1 ? reply(400, { error: { message: 'response_format json_schema is not supported' } }) : ok(goodDecision); });
  assert.equal(out.decision.decision, 'LONG'); assert.equal(bodies[0].response_format.type, 'json_schema'); assert.equal(bodies[0].reasoning_effort, 'medium'); assert.equal(bodies[0].reasoning_format, 'hidden');
  assert.equal(bodies[1].response_format.type, 'json_object'); assert.equal(out.meta.level, 'json');
});

test('analyze: ante un 413 rehace la consulta más pequeña y recupera failed_generation', async () => {
  A.resetLadder(); const sizes = [];
  const first = A.planRequest(baseCtx(), { effort: 'medium', limit: 8000, model: 'm' });
  const out = await withFetch(call, async (_u, o) => { const b = JSON.parse(o.body); sizes.push(b.messages[1].content.length); return sizes.length === 1 ? reply(413, { error: { message: 'Request too large for model' } }) : ok(goodDecision); });
  assert.ok(sizes[1] < sizes[0]); assert.ok(out.meta.fit.rows < first.rows, 'la segunda consulta lleva menos velas');
  A.resetLadder();
  const rec = await withFetch(call, async () => reply(400, { error: { message: 'Failed to generate JSON', code: 'json_validate_failed', failed_generation: JSON.stringify(goodDecision) } }));
  assert.equal(rec.decision.plan.entry, 3645);
});

test('analyze: errores reales no se reintentan y falta de clave se avisa', async () => {
  A.resetLadder(); let n = 0;
  await assert.rejects(withFetch(call, async () => { n++; return reply(401, { error: { message: 'Invalid API Key' } }); }), e => e.status === 401 && /Invalid/.test(e.message));
  assert.equal(n, 1);
  A.resetLadder();
  await assert.rejects(withFetch(call, async () => reply(429, { error: { message: 'Rate limit' } }, { 'retry-after': '12' })), e => e.status === 429 && e.retryAfter === 12);
  await assert.rejects(A.analyze({ key: '', endpoint: 'x', model: 'm', ctx: baseCtx() }), /clave/i);
});

test('review devuelve una lección acotada', async () => {
  A.resetLadder();
  const plan = { dir: 'LONG', type: 'MARKET', fillPrice: 100, entry: 100, sl0: 99, tp: 103, result: 'SL', r: -1, mfe: 0.4, mae: -1, conf: 60, headline: 'x', thesis: 'y', createdAt: NOW - 3600000, closedAt: NOW - 1800000 };
  const r = await withFetch(() => A.review({ key: 'k', endpoint: 'x', model: 'm', plan, bars: walk(20, 300000, NOW - 4000000) }), async () => ok({ grade: 'b', verdict: 'Entró antes del cierre.', lesson: 'Esperar el cierre M5 antes de entrar.' }));
  assert.equal(r.grade, 'B'); assert.ok(r.lesson.length > 0 && r.lesson.length <= 240);
});

/* ───────── datos de mercado ───────── */
test('normQuote confía en la edad del servidor, no en el reloj del teléfono', () => {
  const skewed = new Date(Date.now() - 3600000).toISOString();
  const q = M.normQuote({ symbol: 'XAUUSD', bid: 3649, ask: 3649.3, timestamp: skewed, quoteAgeSeconds: 3, marketState: 'Open' });
  assert.equal(q.age0, 3); assert.equal(q.stale0, false); assert.ok(M.quoteFresh(q)); assert.equal(q.marketState, 'open');
  assert.ok(M.normQuote({ symbol: 'XAUUSD', bid: 1, ask: 1.1 }).stale0, 'sin edad conocida = vencida');
  assert.ok(!M.quoteFresh(M.normQuote({ symbol: 'XAUUSD', bid: 1, ask: 1.1, quoteAgeSeconds: 400 })));
  assert.throws(() => M.normQuote({ symbol: 'XAUUSD', bid: 5, ask: 4 }), M.MarketError);
  assert.throws(() => M.normQuote({ symbol: 'EURUSD', bid: 1, ask: 1.1 }), /Símbolo/);
});

test('normBars separa la vela en formación y descarta velas corruptas', () => {
  const fr = { id: 'M5', ms: 300000, limit: 288 }, now = Date.now(), t0 = Math.floor(now / 300000) * 300000;
  const row = (t, o, h, l, c, extra = {}) => ({ openTime: new Date(t).toISOString(), open: o, high: h, low: l, close: c, volume: 5, ...extra });
  const out = M.normBars({ bars: [row(t0 - 600000, 1, 2, 0.5, 1.5), row(t0 - 300000, 1.5, 2, 1, 1.2), row(t0, 1.2, 1.4, 1.1, 1.3, { isOpen: true }), row(t0 - 900000, 5, 1, 9, 5)] }, fr, now);
  assert.equal(out.bars.length, 2); assert.equal(out.open.t, t0); assert.ok(out.bars[0].t < out.bars[1].t);
  const noFlag = M.normBars({ bars: [row(t0 - 300000, 1, 2, 0.5, 1.5), row(t0, 1.5, 1.6, 1.4, 1.5)] }, fr, now);
  assert.equal(noFlag.open.t, t0, 'sin marca isOpen se deduce por la hora');
});

test('Gemini PAXG: velas [t,o,h,l,c,v] más recientes primero y ticker con último precio', async () => {
  const now = Date.now(), ms = 300000, t0 = Math.floor(now / ms) * ms;
  const rows = Array.from({ length: 60 }, (_, i) => [t0 - i * ms, 3650 + i * 0.1, 3651 + i * 0.1, 3649 + i * 0.1, 3650.5 + i * 0.1, 1.5]);
  const h = await withFetch(() => M.gemHistory({ id: 'M5', gem: '5m', ms, limit: 288 }), async url => { assert.match(url, /v2\/candles\/paxgusd\/5m/); return reply(200, rows); });
  assert.equal(h.open.t, t0); assert.equal(h.bars.length, 59); assert.ok(h.bars[0].t < h.bars.at(-1).t);
  const q = await withFetch(() => M.gemQuote(), async () => reply(200, { open: '3752.83', high: '3832.99', low: '3635.55', close: '3649.14', bid: '3626.44', ask: '3652.59' }));
  assert.equal(q.mid, 3649.14); assert.equal(q.synthetic, true); assert.ok(Math.abs(q.rawSpread - 26.15) < 0.01); assert.equal(q.spread, 0);
});
