import { DEFAULT_CONFIG, TF_SECONDS } from './engine.js';

export const ACTION = { 1: 'COMPRA', '-1': 'VENTA', 0: 'NO OPERAR' };
export const DIR_NAME = { 1: 'alcista', '-1': 'bajista' };

export function roundTripCost(spread, symCfg) {
  const slip = (symCfg.slippage_spread_frac || 0.5) * spread;
  const comm = (symCfg.commission_per_lot || 0) / (symCfg.contract_size || 1);
  return { spread, slippage_per_side: slip, commission: comm, total: spread + 2 * slip + comm };
}

export function buildPlan(direction, entry, sl, tp, spread, symCfg, equity = null) {
  const risk = (entry - sl) * direction;
  const reward = (tp - entry) * direction;
  const cost = roundTripCost(spread, symCfg);
  const plan = { direction, entry, sl, tp, risk_dist: risk, reward_dist: reward, cost, valid: risk > 0 && reward > 0 };
  
  if (!plan.valid) {
    plan.rr_gross = null; plan.rr_net = null; plan.cost_R = null;
    return plan;
  }
  
  plan.rr_gross = reward / risk;
  plan.rr_net = (reward - cost.total) / (risk + cost.total);
  plan.cost_R = cost.total / risk;
  
  const eq = equity !== null ? equity : (symCfg.risk?.equity || 10000);
  const riskPct = symCfg.risk?.risk_pct || 0.5;
  const riskMoney = eq * riskPct / 100;
  const perLot = (risk + cost.total) * (symCfg.contract_size || 1);
  const step = symCfg.lot_step || 0.01;
  const minLot = symCfg.min_lot || 0.01;
  
  let lots = perLot > 0 ? Math.floor(riskMoney / perLot / step + 1e-9) * step : 0;
  lots = Math.round(lots * 100000000) / 100000000;
  
  plan.risk_money = riskMoney;
  plan.risk_pct = riskPct;
  plan.lots = lots >= minLot ? lots : 0;
  plan.size_ok = lots >= minLot;
  plan.loss_at_sl = plan.size_ok ? perLot * lots : null;
  plan.contract_source = 'config';
  
  return plan;
}

export function getSession(ts) {
  const d = new Date(ts * 1000);
  const h = d.getUTCHours();
  const active = [];
  if (h >= 0 && h < 9) active.push('asia');
  if (h >= 7 && h < 16) active.push('london');
  if (h >= 12 && h < 21) active.push('newyork');
  
  const overlap = active.includes('london') && active.includes('newyork');
  const main = overlap ? 'overlap' : active.length ? active[0] : 'off';
  return { active, overlap, main, weekend: d.getUTCDay() === 0 || d.getUTCDay() === 6 };
}

function getZones(an, direction, cfg) {
  const breaks = [...an.events].filter(e => ['BOS', 'CHOCH', 'MSS'].includes(e.kind) && e.dir === direction && e.idx >= an.n - (cfg.lookback_break || 20));
  const zones = [];
  const maxAge = cfg.zone_max_age || 60;
  
  for (const ob of an.obs) {
    if (ob.dir === direction && ['fresh', 'tested'].includes(ob.state) && an.n - 1 - ob.break_idx <= maxAge && ob.break_idx >= an.n - (cfg.lookback_break || 20)) {
      const ev = breaks.find(e => e.idx === ob.break_idx && e.dir === direction);
      if (ev) {
        const wf = ob.with_fvg || an.fvgs.some(f => f.dir === direction && ob.m < f.j - 1 && f.j - 1 <= ob.break_idx);
        zones.push({ type: 'OB', id: ob.id, lo: ob.lo, hi: ob.hi, ev, with_fvg: wf, q: wf ? 3 : 2 });
      }
    }
  }
  for (const f of an.fvgs) {
    if (f.dir === direction && ['fresh', 'tested'].includes(f.state) && an.n - 1 - f.j <= maxAge) {
      const ev = breaks.find(e => e.swing_idx <= f.j && f.j <= e.idx + 3);
      if (ev) zones.push({ type: 'FVG', id: `FVG:${f.j}`, lo: f.lo, hi: f.hi, ev, with_fvg: true, q: 1 });
    }
  }
  zones.sort((a, b) => b.q - a.q || b.ev.idx - a.ev.idx);
  return { breaks, zones };
}

function checkTrigger(k, direction, zone, atr, mode, cfg) {
  const margin = mode === 'provisional' ? (cfg.presignal_margin_atr || 0.1) * atr : 0;
  const mid = (zone.lo + zone.hi) / 2;
  const tapped = k.l <= zone.hi && k.h >= zone.lo;
  let reject = false;
  
  if (direction > 0) reject = k.c > k.o && k.c >= mid + margin;
  else reject = k.c < k.o && k.c <= mid - margin;
  
  const why = (tapped && reject) ? '' : (!tapped ? 'la vela no toca la zona' : 'la vela toca pero no rechaza');
  return { tapped, reject, why };
}

function scoreEvidence(an, direction, zone, session, htf, cfg) {
  const evidence = [];
  const contra = [];
  const weights = cfg.weights || { structure: 1, liquidity: 1, zone: 1, location: 1, htf: 1, session: 1, volatility: 1 };
  
  const add = (fam, name, x, detail) => {
    evidence.push({ family: fam, name, x: x === null ? null : Math.round(x * 1000) / 1000, w: weights[fam] || 1, detail });
  };
  
  const base = zone.ev.kind === 'MSS' ? 1.0 : zone.ev.kind === 'CHOCH' ? 0.8 : 0.6;
  add('structure', `${zone.ev.kind} ${DIR_NAME[direction]}`, Math.min(1, base), `cierre rompe ${zone.ev.level}`);
  
  const sw = an.liq.sweeps.find(s => s.dir === direction && Math.abs(s.idx - zone.ev.idx) <= 15);
  if (sw) add('liquidity', `${sw.kind} (${sw.scale})`, sw.scale === 'external' ? 1 : 0.5, `barrido de ${sw.level}`);
  else add('liquidity', 'sin barrido previo', 0, 'no se detectó barrido');
  
  add('zone', `${zone.type}${zone.with_fvg ? ' con FVG' : ''}`, zone.q === 3 ? 1 : zone.q === 2 ? 0.7 : 0.6, `zona ${zone.lo}-${zone.hi}`);
  
  if (an.pd) {
    const p = direction > 0 ? (zone.lo - an.pd.lo) / (an.pd.hi - an.pd.lo) : 1 - (zone.hi - an.pd.lo) / (an.pd.hi - an.pd.lo);
    add('location', direction > 0 ? 'descuento' : 'premium', p <= 0.4 ? 1 : p <= 0.5 ? 0.7 : p <= 0.6 ? 0.3 : 0, `al ${Math.round(p * 100)}% del rango`);
  }
  
  if (htf) {
    const t = htf.trend_external;
    add('htf', `estructura ${htf.tf} ${t === direction ? 'alineada' : t === 0 ? 'neutra' : 'CONTRARIA'}`, t === direction ? 1 : t === 0 ? 0.5 : 0, `tendencia ${htf.tf}: ${t}`);
    if (t === -direction) contra.push({ family: 'htf', name: `estructura ${htf.tf} en contra`, x: null, w: 0, detail: 'puntúa 0' });
  }
  
  if (session) add('session', session.main, session.overlap ? 1 : session.active.length ? 0.8 : 0, 'calidad de sesión');
  
  const pct = an.vol.percentile;
  if (pct !== null) add('volatility', `percentil ATR ${Math.round(pct)}`, (pct >= 30 && pct <= 85) ? 1 : (pct >= 10 && pct <= 97) ? 0.5 : 0, `estado ${an.vol.state}`);
  
  const tw = evidence.filter(e => e.x !== null).reduce((s, e) => s + e.w, 0);
  const score = tw > 0 ? evidence.filter(e => e.x !== null).reduce((s, e) => s + e.w * e.x, 0) / tw : 0;
  
  return { evidence, contra, score };
}

function calculateTP(an, direction, entry, risk, cost, cfg) {
  const lo = (cfg.min_rr || 1.5) * (risk + cost) + cost;
  const hi = Math.max((cfg.max_rr || 4.0) * risk, lo);
  const levels = an.liq.levels.filter(l => l.status === 'resting' && (l.price - entry) * direction > 0).sort((a, b) => Math.abs(a.price - entry) - Math.abs(b.price - entry));
  for (const l of levels) {
    const dist = Math.abs(l.price - entry);
    if (dist >= lo) return { tp: entry + direction * Math.min(dist, hi), source: 'liquidez' + (dist > hi ? ' (limitado)' : '') };
  }
  return { tp: entry + direction * Math.max((cfg.default_rr || 2.0) * risk, lo), source: 'múltiplo de R' };
}

function evaluateDirection(ctx, direction) {
  const res = { d: direction, stage: 'sin_estructura', score: 0, evidence: [], contra: [], why: [], zone: null, plan: null };
  const { an, k, tick, cfg, htf, session } = ctx;
  const a_cfg = cfg.analysis || DEFAULT_CONFIG.analysis;
  
  const { breaks, zones } = getZones(an, direction, a_cfg);
  if (!breaks.length) { res.why.push(`sin ruptura ${DIR_NAME[direction]}`); return res; }
  if (!zones.length) { res.stage = 'sin_zona'; res.why.push('ninguna zona vigente'); return res; }
  
  let chosen = null, tappedAny = false;
  for (const z of zones) {
    const { tapped, reject, why } = checkTrigger(k, direction, z, an.atr_last, ctx.mode, cfg.decision || DEFAULT_CONFIG.decision);
    tappedAny = tappedAny || tapped;
    if (tapped && reject) { chosen = z; break; }
  }
  
  const z = chosen || zones[0];
  res.zone = { type: z.type, id: z.id, lo: z.lo, hi: z.hi, with_fvg: z.with_fvg, break: z.ev.kind };
  const evResult = scoreEvidence(an, direction, z, session, htf, cfg.decision || DEFAULT_CONFIG.decision);
  res.evidence = evResult.evidence;
  res.contra = evResult.contra;
  res.score = evResult.score;
  
  if (!chosen) {
    res.stage = tappedAny ? 'zona_tocada' : 'esperando_retroceso';
    res.why.push(checkTrigger(k, direction, z, an.atr_last, ctx.mode, cfg.decision || DEFAULT_CONFIG.decision).why);
    return res;
  }
  
  res.stage = 'disparo';
  const dc = cfg.decision || DEFAULT_CONFIG.decision;
  const entry = tick ? tick.mid : k.c;
  const buf = (dc.sl_buffer_atr || 0.15) * an.atr_last;
  const sl = direction > 0 ? Math.min(z.lo, k.l) - buf : Math.max(z.hi, k.h) + buf;
  const risk = (entry - sl) * direction;
  
  if (risk <= 0) { res.why.push('precio más allá del stop'); return res; }
  
  const spread = tick ? tick.spread : 0;
  const cost = roundTripCost(spread, cfg);
  const { tp, source } = calculateTP(an, direction, entry, risk, cost.total, dc);
  
  const symCfg = { ...cfg, ...cfg.instruments?.[an.symbol], slippage_spread_frac: 0.5 };
  const plan = buildPlan(direction, entry, sl, tp, spread, symCfg, ctx.equity);
  plan.tp_source = source;
  plan.horizon_s = (cfg.timing?.hold_bars || 6) * (TF_SECONDS[an.tf] || 300);
  plan.invalidation = `cierre ${an.tf} ${direction > 0 ? 'por debajo' : 'por encima'} de ${direction > 0 ? z.lo : z.hi}`;
  res.plan = plan;
  
  return res;
}

export function evaluate(ctx) {
  const dc = ctx.cfg.decision || DEFAULT_CONFIG.decision;
  const gates = [];
  const q = ctx.quality;
  
  gates.push({ name: 'datos_validos', ok: !!q?.tradeable, detail: q?.tradeable ? 'datos frescos' : q?.blockers?.join('; ') || 'sin estado' });
  gates.push({ name: 'noticias', ok: !ctx.news?.blocked, detail: ctx.news?.blocked ? 'evento cercano' : 'sin eventos' });
  
  const sw = ctx.session ? (ctx.session.overlap ? 1 : ctx.session.active.length ? 0.8 : 0) : 0;
  gates.push({ name: 'sesion', ok: sw > 0, detail: `sesión ${ctx.session?.main || '?'}` });
  
  const sp = ctx.tick?.spread || 0;
  const med = ctx.micro?.spread_median;
  let okSp = true, detSp = `spread ${sp}`;
  if (med && sp > (dc.spread_gate_ratio || 2.5) * med) { okSp = false; detSp += ` = ${(sp / med).toFixed(1)}x`; }
  if (ctx.an.atr_last > 0 && sp > (dc.max_spread_atr || 0.25) * ctx.an.atr_last) { okSp = false; detSp += ' = ATR alto'; }
  gates.push({ name: 'spread', ok: okSp, detail: detSp });
  
  const pct = ctx.an.vol?.percentile;
  const okV = pct !== null && pct >= (dc.vol_pct_min || 10) && pct <= (dc.vol_pct_max || 97);
  gates.push({ name: 'volatilidad', ok: okV, detail: `percentil ${pct}` });
  gates.push({ name: 'riesgo_cuenta', ok: true, detail: 'dentro de límites' });
  
  const long = evaluateDirection(ctx, 1);
  const short = evaluateDirection(ctx, -1);
  const best = long.score >= short.score ? long : short;
  const other = long.score >= short.score ? short : long;
  const d = best.d;
  
  let action = 0, grade = null;
  const blockers = gates.filter(g => !g.ok).map(g => `${g.name}: ${g.detail}`);
  const why = [...best.why];
  
  if (best.stage === 'disparo' && best.plan) {
    const plan = best.plan;
    if (dc.block_on_htf_conflict && ctx.htf && ctx.htf.trend_external === -d) blockers.push(`contradicción HTF`);
    if (other.stage === 'disparo' && Math.abs(best.score - other.score) < (dc.min_edge || 0.1)) blockers.push('escenarios empatados');
    if (plan.rr_net === null || plan.rr_net < (dc.min_rr || 1.5)) blockers.push(`R:R ${plan.rr_net?.toFixed(2)} < ${dc.min_rr}`);
    if (plan.cost_R !== null && plan.cost_R > (dc.max_cost_R || 0.25)) blockers.push(`costes ${plan.cost_R.toFixed(2)}R`);
    if (!plan.size_ok) blockers.push('tamaño bajo lote mínimo');
    
    const s = best.score;
    grade = s >= (dc.grade_a || 0.78) ? 'A' : s >= (dc.grade_b || 0.62) ? 'B' : null;
    const need = dc.min_grade === 'A' ? 2 : 1;
    const gVal = grade === 'A' ? 2 : grade === 'B' ? 1 : 0;
    if (gVal < need) blockers.push(`puntuación ${s.toFixed(2)} baja`);
    
    if (!blockers.length) action = d;
  } else if (best.stage !== 'disparo') {
    why.push(`etapa: ${best.stage}`);
  }
  
  const scen = {
    alcista: { puntuacion: long.score, etapa: long.stage, a_favor: long.evidence.filter(e => (e.x || 0) >= 0.6).map(e => e.name), en_contra: long.contra.map(e => e.name), pendiente: long.why },
    bajista: { puntuacion: short.score, etapa: short.stage, a_favor: short.evidence.filter(e => (e.x || 0) >= 0.6).map(e => e.name), en_contra: short.contra.map(e => e.name), pendiente: short.why },
    lateral: { activo: ctx.regime?.trend === 'lateral' },
    sin_oportunidad: { activo: action === 0 }
  };
  
  let explanation = '';
  if (action === 0) {
    const top = [...blockers, ...why].slice(0, 3);
    explanation = `NO OPERAR ${ctx.symbol}: ` + (top.length ? top.join('; ') : 'sin configuración válida') + '.';
  } else {
    const p = best.plan, z = best.zone;
    const fav = best.evidence.filter(e => (e.x || 0) >= 0.6).map(e => e.name).join(', ');
    explanation = `${ACTION[action]} ${ctx.symbol}: rechazo ${DIR_NAME[action]} en ${z.type} ${z.lo}-${z.hi} (${ctx.an.tf}). A favor: ${fav}. Puntuación ${best.score.toFixed(2)} (grado ${grade}, SIN CALIBRAR). SL ${p.sl} · TP ${p.tp} · R:R neto ${p.rr_net?.toFixed(2)} · costes ${p.cost_R?.toFixed(2)}R. Invalida: ${p.invalidation}.`;
  }
  
  return {
    action: ACTION[action], direction: action, grade: action ? grade : null, score: best.score,
    stage: best.stage, mode: ctx.mode, scenarios: scen, evidence: best.evidence, contra: best.contra,
    gates, blockers: action === 0 ? blockers : [], why_not: action === 0 ? why : [],
    zone: best.zone, plan: action ? best.plan : null, validated: false, calibrated_probability: null,
    explanation
  };
}