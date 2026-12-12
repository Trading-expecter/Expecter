// budget.test.js — pruebas sin red: presupuesto de tokens y límites de Groq.   node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as B from './budget.js';
import * as A from './ai.js';
import * as E from './engine.js';

/* ───────── utilidades de prueba ───────── */
function walk(n, ms, t0, start = 4150, seed = 11) {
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
  M5: { bars: walk(288, 300000, NOW - 288 * 300000), open: { t: NOW - 120000, o: 4150, h: 4151, l: 4149.5, c: 4150.5, v: 0, isOpen: true } },
});
const quote = { bid: 4149.1, ask: 4149.4, mid: 4149.25, spread: 0.3, ageSec: 2, fresh: true, marketState: 'open', source: 'BiQuote', synthetic: false, dayPct: 0.42 };
const baseCtx = (params = E.DEFAULT_PARAMS) => {
  const f = frames(), an = E.analyzeAll(f, { mid: quote.mid }, params, NOW);
  return {
    now: NOW, params, an, frames: f, quote, plan: null, pnl: null, stats: E.journalStats([]), journal: [],
    lessons: Array.from({ length: 10 }, (_, i) => ({ text: `Lección ${i + 1}: esperar el cierre de la vela M5 antes de entrar.` })),
    recent: [{ t: NOW - 600000, decision: 'WAIT', confidence: 40, headline: 'Rango sin ventaja' }], userMessage: '',
  };
};
const reply = (status, payload, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: k => headers[k.toLowerCase()] ?? null }, json: async () => payload, text: async () => JSON.stringify(payload) });
const withFetch = async (fn, handler) => { const prev = globalThis.fetch; globalThis.fetch = handler; try { return await fn(); } finally { globalThis.fetch = prev; } };
const good = { decision: 'LONG', confidence: 71, headline: 'Compra en retroceso', thesis: 'Estructura alcista.', reply: '', manage: 'NEW', plan: { orderType: 'LIMIT', entry: 4145, stopLoss: 4140, takeProfit: 4158, breakEvenAt: 0, expiresMin: 60, invalidation: 'Cierre M15 bajo 4140' }, nextReviewSec: 240 };
const ok = (body, usage = { total_tokens: 1234 }, finish = 'stop') => reply(200, { choices: [{ message: { content: typeof body === 'string' ? body : JSON.stringify(body) }, finish_reason: finish }], usage });
const call = (extra = {}) => A.analyze({ key: 'k', endpoint: 'https://x/chat', model: 'qwen/qwen3.8-27b', effort: 'medium', ctx: baseCtx(), ...extra });
const tokensOf = body => B.estimateTokens(body.messages.map(m => m.content).join('\n'));

const MSG_413 = (limit, requested) => `Request too large for model \`qwen/qwen3.8-27b\` in organization \`org_x\` service tier \`on_demand\` on tokens per minute (TPM): Limit ${limit}, Requested ${requested}, please reduce your message size and try again. Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/settings/billing`;
const MSG_TPD = 'Rate limit reached for model `qwen/qwen3.8-27b` in organization `org_x` service tier `on_demand` on tokens per day (TPD): Limit 200000, Used 193487, Requested 7464. Please try again in 6m50.832s. Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/settings/billing';

/* ───────── estimación y lectura de errores ───────── */
test('estimateTokens: cada dígito es un token; el texto corriente pesa ~1 por cada 3.4 letras', () => {
  assert.equal(B.estimateTokens(''), 0);
  assert.equal(B.estimateTokens('4162.8'), 6);
  const row = B.estimateTokens('4162.8 4163.3 4162.6 4163\n');
  assert.ok(row >= 24 && row <= 30, `una fila de vela pesa ${row} tokens`);
  const words = B.estimateTokens('esperar el cierre de la vela');
  assert.ok(words >= 8 && words <= 13, `texto: ${words}`);
});

test('parseLimits y parseRetryIn leen los mensajes reales de Groq', () => {
  assert.deepEqual(B.parseLimits(MSG_413(8000, 8102)), { unit: 'TPM', limit: 8000, used: null, requested: 8102 });
  assert.deepEqual(B.parseLimits(MSG_TPD), { unit: 'TPD', limit: 200000, used: 193487, requested: 7464 });
  assert.deepEqual(B.parseLimits('algo raro'), { unit: null, limit: null, used: null, requested: null });
  assert.equal(B.parseRetryIn(MSG_TPD), 411);
  assert.equal(B.parseRetryIn('Please try again in 2.961s.'), 3);
  assert.equal(B.parseRetryIn('try again in 340ms'), 1);
  assert.equal(B.parseRetryIn('try again in 1h2m3s'), 3723);
  assert.equal(B.parseRetryIn('sin tiempo'), 0);
  assert.deepEqual([B.fmtWait(45), B.fmtWait(411), B.fmtWait(12000)], ['45 s', '7 min', '3.3 h']);
});

test('TokenWindow espera justo lo necesario y suelta el cupo pasado un minuto', () => {
  let now = 0; const w = new B.TokenWindow(60000, () => now);
  assert.equal(w.waitFor(7000, 8000), 0);
  const a = w.add(6500);
  assert.equal(w.used(), 6500);
  assert.equal(w.waitFor(1500, 8000), 0);
  assert.equal(w.waitFor(2000, 8000), 60000);
  now = 30000; w.add(1000);
  assert.equal(w.waitFor(7000, 8000), 30000, 'caduca la primera a los 60 s y quedan 1.000');
  assert.equal(w.waitFor(9000, 8000), Infinity, 'si ni vacío cabe, no hay espera que valga');
  now = 60000; assert.equal(w.used(), 1000);
  w.set(a, 100); w.drop(a); assert.equal(w.used(), 1000);
});

test('pickEffort baja el razonamiento solo lo necesario; Calibration aprende y se corrige tras un 413', () => {
  assert.equal(B.pickEffort('medium', 8000), 'medium');
  assert.equal(B.pickEffort('medium', 3000), 'low');
  assert.equal(B.pickEffort('medium', 1600), 'none');
  assert.equal(B.pickEffort('high', 5000), 'medium');
  assert.equal(B.pickEffort('none', 9999), 'none');
  assert.equal(B.pickEffort('raro', 9999), 'medium');
  const c = new B.Calibration();
  assert.equal(c.get('m'), 1.05);
  c.learn('m', 4000, 3000); assert.ok(Math.abs(c.get('m') - 0.7725) < 1e-9);
  c.learn('m', 100, 900); assert.ok(Math.abs(c.get('m') - 0.7725) < 1e-9, 'muestras diminutas no cuentan');
  c.raise('m', 4000, 5000); assert.ok(c.get('m') > 1.3, 'tras un 413 sube de golpe');
});

/* ───────── el presupuesto ───────── */
test('planRequest: entrada + salida caben en cada límite y el detalle crece con el cupo', () => {
  const ctx = baseCtx();
  let prev = 0;
  for (const limit of [6000, 8000, 10000, 12000, 20000, 30000, 250000]) {
    A.resetLadder();
    const p = A.planRequest(ctx, { effort: 'medium', limit, model: 'm' });
    assert.ok(p.input + p.maxTokens <= limit, `${limit}: ${p.input} + ${p.maxTokens}`);
    assert.ok(p.rows >= prev, `${limit}: ${p.rows} velas (antes ${prev})`);
    prev = p.rows;
  }
  A.resetLadder();
  const free = A.planRequest(ctx, { effort: 'medium', limit: 8000, model: 'm' });
  assert.equal(free.rung, 1, 'plan gratuito: sin esquema estricto (pesa ~1.800 tokens)');
  assert.ok(free.rows >= 40, `plan gratuito: ${free.rows} velas`);
  assert.ok(['low', 'none'].includes(free.effort) && !free.tight);
  const rich = A.planRequest(ctx, { effort: 'medium', limit: 250000, model: 'm2' });
  assert.deepEqual(rich.counts, E.DETAIL.normal, 'con cupo de sobra va el detalle completo de Ajustes');
  assert.equal(rich.effort, 'medium'); assert.equal(rich.maxTokens, 8192); assert.equal(rich.rung, 0);
  const none = A.planRequest(ctx, { effort: 'none', limit: 8000, model: 'm3' });
  assert.ok(none.rows >= free.rows, 'sin razonamiento sobra más sitio para velas');
  const compact = A.planRequest(baseCtx({ ...E.DEFAULT_PARAMS, detail: 'compact' }), { effort: 'low', limit: 250000, model: 'm4' });
  assert.deepEqual(compact.counts, E.DETAIL.compact, '"Compacto" en Ajustes es un tope que se respeta');
});

test('REGRESIÓN: la primera petición a Groq ya cabe en el plan gratuito (8.000 tokens por minuto)', async () => {
  A.resetLadder(); let body;
  const out = await withFetch(() => call(), async (_u, o) => { body = JSON.parse(o.body); return ok(good); });
  assert.ok(body.max_completion_tokens < 4000, `max_completion_tokens = ${body.max_completion_tokens} (antes 8192: pasaba el límite él solo)`);
  const input = tokensOf(body);
  assert.ok(input + body.max_completion_tokens <= 8000, `${input} + ${body.max_completion_tokens} > 8000`);
  assert.equal(body.response_format.type, 'json_object');
  assert.ok(body.messages[0].content.includes('FORMATO JSON'), 'la forma de la respuesta va en el prompt');
  assert.ok(['none', 'low'].includes(body.reasoning_effort));
  assert.ok(out.meta.fit.rows >= 40 && out.meta.fit.limit === 8000);
});

test('analyze: un 413 real de Groq se corrige solo con los números del propio error', async () => {
  A.resetLadder(); const bodies = [];
  const out = await withFetch(() => call(), async (_u, o) => {
    const b = JSON.parse(o.body); bodies.push(b);
    if (bodies.length > 1) return ok(good);
    // Groq contaría un 25 % más de entrada de lo que estimamos
    const real = Math.ceil(tokensOf(b) * 1.25);
    return reply(413, { error: { message: MSG_413(8000, real + b.max_completion_tokens), type: 'tokens', code: 'rate_limit_exceeded' } });
  });
  assert.equal(bodies.length, 2);
  assert.ok(Math.ceil(tokensOf(bodies[1]) * 1.25) + bodies[1].max_completion_tokens <= 8000, 'la segunda ya cabe con la medida real');
  assert.ok(bodies[1].messages[1].content.length < bodies[0].messages[1].content.length);
  assert.equal(out.decision.decision, 'LONG');
  // y si el 413 persiste, no se queda en un bucle: avisa en español
  A.resetLadder(); let n = 0;
  await assert.rejects(withFetch(() => call(), async () => { n++; return reply(413, { error: { message: MSG_413(8000, 30000) } }); }), e => e.status === 413 && /límite por minuto de Groq/.test(e.message) && /8000/.test(e.message));
  assert.ok(n <= 3, `reintentos: ${n}`);
});

test('analyze: Groq revela tu límite real (429 por TPM) y la siguiente consulta se ajusta a él', async () => {
  A.resetLadder();
  const msg = 'Rate limit reached for model `qwen/qwen3.8-27b` on tokens per minute (TPM): Limit 10000, Used 9000, Requested 5000. Please try again in 4.2s.';
  await assert.rejects(withFetch(() => call(), async () => reply(429, { error: { message: msg } })), e => e.status === 429 && e.retryAfter === 5 && /tokens por minuto \(10000\)/.test(e.message));
  const out = await withFetch(() => call(), async () => ok(good));
  assert.equal(out.meta.fit.limit, 10000); assert.equal(out.meta.fit.learned, 10000);
});

test('analyze: el cupo diario agotado (TPD) se explica y dice cuánto esperar', async () => {
  A.resetLadder();
  await assert.rejects(withFetch(() => call(), async () => reply(429, { error: { message: MSG_TPD } })), e => e.status === 429 && e.retryAfter === 411 && /cupo diario/.test(e.message) && /7 min/.test(e.message));
});

test('analyze: el segundo análisis del mismo minuto espera cupo en vez de recibir un 429', async () => {
  A.resetLadder(); let t = 1_000_000, waited = 0, n = 0; const notes = [];
  A._test.window.now = () => t; A._test.setPause(async ms => { waited += ms; t += ms; });
  try {
    const spent = () => ok(good, { prompt_tokens: 5000, completion_tokens: 1500, total_tokens: 6500 });
    await withFetch(() => call(), async () => { n++; return spent(); });
    await withFetch(() => call({ onStatus: s => notes.push(s) }), async () => { n++; return spent(); });
    assert.equal(n, 2);
    assert.ok(waited >= 55000 && waited <= 62000, `esperó ${waited} ms`);
    assert.ok(notes.some(s => /Esperando cupo de Groq/.test(s)) && notes.at(-1) === '');
  } finally { A._test.window.now = () => Date.now(); A._test.setPause(null); A.resetLadder(); }
});

/* ───────── respuestas cortadas y autoevaluación ───────── */
test('parseJsonLoose rescata una respuesta cortada por el límite de salida sin conservar números a medias', () => {
  const cut = '{"decision":"LONG","confidence":70,"headline":"Compra","thesis":"Estructura alcista.","manage":"NEW","plan":{"orderType":"LIMIT","entry":4150.5,"stopLoss":41';
  assert.throws(() => A.parseJsonLoose(cut), A.AiError);
  const v = A.parseJsonLoose(cut, { partial: true });
  assert.equal(v.decision, 'LONG'); assert.equal(v.plan.entry, 4150.5); assert.equal(v.plan.stopLoss, undefined);
  assert.throws(() => A.parseJsonLoose('{"headline":"x","thesis":"abc","manage":"NEW","reply":"', { partial: true }), A.AiError, 'sin decisión no se acepta');
});

test('analyze: si la respuesta se corta (finish length) conserva decisión y plan, y descarta lo incompleto', async () => {
  A.resetLadder();
  const cut = '{"decision":"SHORT","confidence":66,"headline":"Venta en rechazo","thesis":"Rechazo en la zona.","manage":"NEW","plan":{"orderType":"LIMIT","entry":4152.5,"stopLoss":4157,"takeProfit":4140,"expiresMin":45},"nextReviewSec":240,"chart":[{"kind":"line","price":4152.5,"label":"entrada"},{"kind":"zone","top":41';
  const out = await withFetch(() => call(), async () => ok(cut, { total_tokens: 3000 }, 'length'));
  assert.equal(out.decision.decision, 'SHORT'); assert.equal(out.decision.plan.entry, 4152.5); assert.equal(out.decision.plan.tp, 4140);
  assert.equal(out.decision.chart.length, 1, 'la zona a medias se descarta');
});

test('review pide poco: sin las instrucciones grandes y con tope de salida pequeño', async () => {
  A.resetLadder(); let body;
  const plan = { dir: 'LONG', type: 'MARKET', fillPrice: 4100, entry: 4100, sl0: 4095, tp: 4112, result: 'SL', r: -1, mfe: 0.4, mae: -1, conf: 60, headline: 'x', thesis: 'y', createdAt: NOW - 3600000, closedAt: NOW - 1800000 };
  const r = await withFetch(() => A.review({ key: 'k', endpoint: 'x', model: 'm', plan, bars: walk(80, 300000, NOW - 6000000) }), async (_u, o) => { body = JSON.parse(o.body); return ok({ grade: 'b', verdict: 'Entró antes del cierre.', lesson: 'Esperar el cierre M5.' }); });
  assert.equal(r.grade, 'B');
  assert.ok(tokensOf(body) + body.max_completion_tokens < 3000, `${tokensOf(body)} + ${body.max_completion_tokens}`);
  assert.ok(!body.messages[0].content.includes('MÉTODO') && body.messages[0].content.includes('FORMATO'));
  assert.equal(body.reasoning_effort, 'none');
});

/* ───────── despliegue ───────── */
test('el servidor sirve todos los módulos que importa el navegador (si falta uno, la app no arranca)', () => {
  const dir = new URL('.', import.meta.url);
  const served = new Set([...readFileSync(new URL('server.js', dir), 'utf8').match(/new Set\(\[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]));
  const needed = new Set(['app.js']);
  for (const f of needed) for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/from '\.\/([\w.-]+\.js)'/g)) needed.add(m[1]);
  assert.ok(needed.has('budget.js'));
  for (const f of needed) assert.ok(served.has(f), `server.js no sirve ${f}`);
});
