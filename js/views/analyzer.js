import { h, clear, SYMBOLS, TF_LABEL, fp, nf, pctu, kv, table, badge, dt, trendText } from '../format.js';
import { app } from '../app.js';
import { ChartPane } from '../chart.js';
import { CATS, loadPrefs, savePrefs, KIND_ES, STATE_ES } from '../drawings.js';

const n = (v, d = 4) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toFixed(d));
const empty = (t) => h('div', { class: 'empty' }, t);
const sec = (title, ...k) => h('section', { class: 'card' }, h('h3', {}, title), ...k);
const g3 = (...k) => h('div', { class: 'grid g3' }, ...k);
const yn = (v) => (v ? 'sí' : 'no');
const dirT = (d) => (d > 0 ? 'alcista' : d < 0 ? 'bajista' : 'neutro');

const TABS = [
  ['hip', 'Hipótesis y señal', (a, s) => {
    const d = a.decision; if (!d) return empty('Sin evaluación todavía (faltan velas o ticks).');
    return h('div', {}, h('div', { class: 'row', style: 'margin-bottom:10px' }, badge(d.action), h('span', { class: 'badge info' }, `etapa: ${String(d.stage).replaceAll('_', ' ')}`), h('span', { class: 'mono' }, `puntuación ${d.score}`),
      h('span', { class: 'badge warn' }, 'SIN CALIBRAR'), h('span', { class: 'muted' }, `probabilidad calibrada: ${d.calibrated_probability ?? 'n/d (no hay validación fuera de muestra)'}`), d.mode === 'provisional' ? h('span', { class: 'badge warn' }, 'evaluación provisional') : null),
      h('p', { class: 'expl' }, d.explanation),
      g3(sec('Escenarios en competencia', table([{ label: 'Escenario', get: (r) => r[0] }, { label: 'Puntuación', right: true, get: (r) => (r[1].puntuacion != null ? r[1].puntuacion.toFixed(2) : r[1].activo ? 'activo' : '—') }, { label: 'Etapa / pendiente', get: (r) => (r[1].etapa ? `${r[1].etapa.replaceAll('_', ' ')}${r[1].pendiente && r[1].pendiente.length ? ' — ' + r[1].pendiente.join('; ') : ''}` : '') }],
        Object.entries(d.scenarios || {}))),
        sec('Evidencias a favor', d.evidence && d.evidence.length ? h('div', { class: 'evi' }, d.evidence.flatMap((e) => [h('div', {}, h('b', {}, e.family), ` · ${e.name}`, h('div', { class: 'muted' }, e.detail)), h('div', { class: 'mono' }, e.x ?? '—'), h('div', { class: 'bar' }, h('i', { style: `width:${Math.round((e.x || 0) * 100)}%` }))])) : empty('Sin evidencias (no hay estructura reciente)'),
          d.contra && d.contra.length ? h('ul', { class: 'list', style: 'margin-top:8px' }, d.contra.map((c) => h('li', { class: 'no' }, h('b', {}, 'En contra: '), c.name, h('div', { class: 'muted' }, c.detail)))) : null),
        sec('Puertas de seguridad', h('ul', { class: 'list' }, (d.gates || []).map((g) => h('li', { class: g.ok ? (g.warn ? 'wn' : 'ok') : 'no' }, h('b', {}, g.name), ` — ${g.detail}`))), d.blockers && d.blockers.length ? h('div', { class: 'note' }, d.blockers.join(' · ')) : null)),
      d.plan ? sec('Plan (precios medios)', kv([['Dirección', d.action], ['Entrada ref.', fp(d.plan.entry, s)], ['Stop Loss', fp(d.plan.sl, s)], ['Take Profit', `${fp(d.plan.tp, s)} (${d.plan.tp_source})`], ['R:R bruto / neto', `${n(d.plan.rr_gross, 2)} / ${n(d.plan.rr_net, 2)}`], ['Costes', `${n(d.plan.cost_R, 2)}R (spread ${fp(d.plan.cost.spread, s)})`],
        ['Lotes (supuesto)', d.plan.lots], ['Riesgo', `${nf(d.plan.risk_money, 2)} (${d.plan.risk_pct}%)`], ['Invalidación', d.plan.invalidation], ['Horizonte', `${Math.round(d.plan.horizon_s / 60)} min`]])) : null);
  }],
  ['est', 'Estructura', (a, s) => {
    const st = a.structure; if (!st) return empty('Sin análisis de estructura todavía.');
    return g3(sec(`Estructura ${TF_LABEL[a.tf]}`, kv([['Tendencia externa', trendText(st.trend_external), st.trend_external > 0 ? 'up' : st.trend_external < 0 ? 'down' : ''], ['Tendencia interna', trendText(st.trend_internal)], ['Último swing alto', fp(st.last_swing_high, s)], ['Último swing bajo', fp(st.last_swing_low, s)],
      ['Rango vigente', st.range ? `${fp(st.range.lo, s)} – ${fp(st.range.hi, s)} (EQ ${fp(st.range.eq, s)})` : '—'], ['Velas analizadas', st.n], ['Última vela cerrada', dt(st.t_last)]])),
      a.context ? sec(`Contexto ${TF_LABEL[a.context_tf]}`, kv([['Tendencia externa', trendText(a.context.trend_external)], ['Último swing alto', fp(a.context.last_swing_high, s)], ['Último swing bajo', fp(a.context.last_swing_low, s)]])) : null,
      sec('Últimas rupturas', table([{ label: 'Tipo', get: (e) => e.kind }, { label: 'Dir.', get: (e) => dirT(e.dir), cls: (e) => (e.dir > 0 ? 'up' : 'down') }, { label: 'Nivel', right: true, get: (e) => fp(e.level, s) }, { label: 'Escala', get: (e) => e.scale }, { label: 'Hora', get: (e) => dt(e.t) }], st.events.slice().reverse())));
  }],
  ['liq', 'Liquidez', (a, s) => {
    const l = a.liquidity; if (!l) return empty('Sin datos.');
    return g3(sec('Niveles de liquidez (inferida)', h('div', { class: 'note' }, 'Se infiere del precio; no se conocen órdenes reales.'), table([{ label: 'Tipo', get: (x) => (x.kind === 'H' ? (x.count > 1 ? 'EQH' : 'BSL') : x.count > 1 ? 'EQL' : 'SSL') }, { label: 'Precio', right: true, get: (x) => fp(x.price, s) }, { label: 'Estado', get: (x) => STATE_ES[x.status] || x.status }, { label: 'n', right: true, get: (x) => x.count }], l.levels.slice().reverse())),
      sec('Barridos y recuperaciones', table([{ label: 'Tipo', get: (x) => x.kind }, { label: 'Nivel', right: true, get: (x) => fp(x.level, s) }, { label: 'Hora', get: (x) => dt(x.t) }, { label: 'Mecha (ATR)', right: true, get: (x) => n(x.wick_atr, 2) }, { label: 'EQ', get: (x) => yn(x.eq) }, { label: 'Fallida', get: (x) => yn(x.failed_break) }], l.sweeps.slice().reverse())),
      sec('Inducement (niveles internos)', table([{ label: 'Nivel', right: true, get: (x) => fp(x.level, s) }, { label: 'Dir.', get: (x) => dirT(x.dir) }, { label: 'Hora', get: (x) => dt(x.t) }], l.inducements.slice().reverse())));
  }],
  ['smc', 'SMC', (a, s) => {
    const m = a.smc; if (!m) return empty('Sin datos.');
    return g3(sec('Rango externo vigente', m.range ? kv([['Máximo', fp(m.range.hi, s)], ['Mínimo', fp(m.range.lo, s)], ['Equilibrio (50%)', fp(m.range.eq, s)], ['Última pierna', dirT(m.range.leg)], ['OTE 62–79%', `${fp(Math.min(...m.range.ote), s)} – ${fp(Math.max(...m.range.ote), s)}`]]) : empty('Sin rango')),
      sec('Order Blocks vigentes', table([{ label: 'Dir.', get: (x) => dirT(x.dir), cls: (x) => (x.dir > 0 ? 'up' : 'down') }, { label: 'Zona', right: true, get: (x) => `${fp(x.lo, s)} – ${fp(x.hi, s)}` }, { label: 'Estado', get: (x) => STATE_ES[x.state] || x.state }, { label: 'Origen', get: (x) => `${x.break_kind} ${x.scale}` }, { label: 'Desplaz. (ATR)', right: true, get: (x) => n(x.disp_atr, 2) }], m.ob.slice().reverse())),
      sec('Fair Value Gaps vigentes', table([{ label: 'Dir.', get: (x) => dirT(x.dir), cls: (x) => (x.dir > 0 ? 'up' : 'down') }, { label: 'Zona', right: true, get: (x) => `${fp(x.lo, s)} – ${fp(x.hi, s)}` }, { label: 'Estado', get: (x) => STATE_ES[x.state] || x.state }, { label: 'Relleno', right: true, get: (x) => `${Math.round(x.fill * 100)}%` }, { label: 'Hueco (ATR)', right: true, get: (x) => n(x.gap_atr, 2) }], m.fvg.slice().reverse())),
      sec('Breakers', table([{ label: 'Dir.', get: (x) => dirT(x.dir) }, { label: 'Zona', right: true, get: (x) => `${fp(x.lo, s)} – ${fp(x.hi, s)}` }, { label: 'Estado', get: (x) => STATE_ES[x.state] || x.state }], m.breakers.slice().reverse())));
  }],
  ['mic', 'Microestructura', (a, s) => {
    const m = a.micro; if (!m || !m.enabled) return empty(`Microestructura no disponible: ${m ? m.reason : 'sin datos'}`);
    return g3(sec('Cotizaciones (datos reales de BiQuote)', kv([['Spread actual', fp(m.spread, s)], ['Mediana 5 min', fp(m.spread_median, s)], ['Ratio spread', n(m.spread_ratio, 2)], ['Ticks/s (10 s)', n(m.tick_rate_10s, 2)], ['Ticks/s (5 min)', n(m.tick_rate_5m, 2)], ['Ratio de actividad', n(m.rate_ratio, 2)]])),
      sec('Velocidad y aceleración (ΔP/Δt)', kv([['v 5 s (precio/s)', n(m.velocity_5s, 5)], ['v 30 s (precio/s)', n(m.velocity_30s, 5)], ['Aceleración', n(m.acceleration, 6)], ['v 5 s en ATR/s', n(m.velocity_5s_norm, 2)], ['Desequilibrio de ticks (proxy)', n(m.tick_direction_imbalance, 2)], ['Absorción inferida', yn(m.absorption_inferred)]]), h('div', { class: 'note' }, m.inferred_note)),
      sec('Deshabilitado: BiQuote no entrega estos datos', h('ul', { class: 'list' }, Object.entries(m.disabled).map(([k, v]) => h('li', { class: 'wn' }, h('b', {}, k.replaceAll('_', ' ')), h('div', { class: 'muted' }, v))))));
  }],
  ['cuant', 'Cuantitativo', (a, s) => {
    const q = a.quant; if (!q || !q.ok) return empty(q ? q.reason : 'El análisis cuantitativo se calcula cada 60 s; espere.');
    const r = q.returns || {};
    return g3(sec('Retornos (descriptiva)', kv([['n', r.n], ['Media', n(r.mean, 7)], ['Mediana', n(r.median, 7)], ['Desv. estándar', n(r.std, 6)], ['Asimetría', n(r.skew, 3)], ['Curtosis (exceso)', n(r.kurtosis, 2)], ['Percentil 5 / 95', `${n(r.p5, 5)} / ${n(r.p95, 5)}`], ['Jarque-Bera p', n(r.jb_pvalue, 4), r.jb_pvalue < 0.05 ? 'warn' : '']])),
      sec('Dependencia temporal', kv([['Autocorr. lag 1..3', q.acf.slice(1, 4).map((x) => n(x, 3)).join(' · ')], ['Ljung-Box retornos p', n(q.ljung_box_returns.pvalue, 4)], ['Ljung-Box retornos² p (ARCH)', n(q.ljung_box_squared.pvalue, 4), q.ljung_box_squared.pvalue < 0.05 ? 'warn' : ''], ['Entropía normalizada', n(q.entropy.normalized, 3)], ['Mejor AR', q.ar.p ? `AR(${q.ar.p}) φ=${q.ar.phi.map((x) => n(x, 3)).join(',')}` : '—']])),
      sec('Kalman · ARIMA · anomalías', kv([['Pendiente Kalman (causal)', n(q.kalman.slope, 4), q.kalman.slope > 0 ? 'up' : 'down'], ['ARIMA(1,1,1) previsión', q.arima_1_1_1 && q.arima_1_1_1.ok ? `${fp(q.arima_1_1_1.forecast, s)} (último ${fp(q.arima_1_1_1.last, s)})` : '—'], ['Último retorno: z robusto', n(q.anomaly.robust_z_last_return, 2), q.anomaly.is_anomaly ? 'warn' : ''], ['¿Anomalía?', yn(q.anomaly.is_anomaly)]]),
        h('div', { class: 'note' }, 'ARIMA y AR son diagnósticos; sin validación fuera de muestra no generan señales.')));
  }],
  ['vol', 'Volatilidad', (a, s) => {
    const v = a.structure && a.structure.vol; const q = a.quant; if (!v) return empty('Sin datos.');
    const vm = (q && q.vol_models) || {}; const e = (q && q.volatility) || {}; const har = q && q.har_rv;
    return g3(sec(`ATR y estado (${TF_LABEL[a.tf]})`, kv([['ATR(14)', fp(v.atr, s)], ['Percentil de ATR', v.percentile], ['Percentil robusto (mediana TR)', v.pct_robust], ['Estado', v.state], ['Tendencia', v.trend], ['ATR corto/largo', v.ratio]])),
      sec('Estimadores (σ por vela)', kv([['Realizada (20)', n(e.realized_20, 6)], ['Histórica', n(e.historical_std, 6)], ['EWMA (λ=0.94)', n(e.ewma_sigma, 6)], ['Parkinson', n(e.parkinson, 6)], ['Garman-Klass', n(e.garman_klass, 6)], ['Rogers-Satchell', n(e.rogers_satchell, 6)]])),
      sec('Modelos avanzados (solo si superan la validación)', kv([['QLIKE EWMA (fuera de muestra)', n(vm.ewma_qlike, 4)], ['GARCH(1,1) usable', vm.garch_usable == null ? '—' : yn(vm.garch_usable), vm.garch_usable ? 'up' : 'warn'], ['EGARCH(1,1) usable', vm.egarch_usable == null ? '—' : yn(vm.egarch_usable), vm.egarch_usable ? 'up' : 'warn'],
        ['σ GARCH prevista', n(vm.garch_sigma_forecast, 6)], ['σ EGARCH prevista', n(vm.egarch_sigma_forecast, 6)], ['Motivo', vm.reason || '—'], ['HAR-RV', har && har.ok ? `R²=${n(har.r2, 3)} (n=${har.n})` : har ? har.reason : '—']]), har && har.proxy ? h('div', { class: 'note' }, har.proxy) : null));
  }],
  ['reg', 'Régimen', (a) => {
    const r = a.regime; if (!r) return empty('El régimen se calcula cada 60 s; espere.');
    const hm = r.hmm_vol; const c = a.regime_context;
    return g3(sec(`Régimen (${TF_LABEL[a.tf]})`, h('div', { class: 'row', style: 'margin-bottom:8px' }, (r.labels || []).map((l) => h('span', { class: 'badge info' }, l.replaceAll('_', ' ')))), kv([['Tendencia', r.trend], ['Eficiencia de Kaufman', n(r.efficiency, 3)], ['t de la pendiente', n(r.slope_t, 2)], ['Curtosis (100)', n(r.kurtosis, 2)], ['Operable', yn(r.tradable), r.tradable ? 'up' : 'down'], ['Motivos', (r.reasons || []).join('; ') || '—']])),
      sec('Volatilidad: HMM · CUSUM · BOCPD', hm ? kv([['P(alta volatilidad) filtrada', n(hm.p_high_vol, 3)], ['Estado HMM', hm.state], ['Persistencia estados', hm.persistence.map((x) => n(x, 3)).join(' / ')], ['CUSUM alarma reciente', yn(hm.cusum_recent), hm.cusum_recent ? 'warn' : ''], ['BOCPD P(cambio ≤5 velas)', n(hm.bocpd_p_recent, 3)], ['BOCPD racha MAP', hm.bocpd_run]]) : empty('Se necesitan ≥120 velas')),
      c ? sec(`Contexto (${TF_LABEL[a.context_tf]})`, h('div', { class: 'row' }, (c.labels || []).map((l) => h('span', { class: 'badge info' }, l.replaceAll('_', ' '))))) : null);
  }],
  ['int', 'Intermercado', (a) => {
    const i = a.intermarket; if (!i || !i.ok) return empty(i ? i.reason : 'Se calcula cada 60 s; espere.');
    return g3(sec(`Correlación móvil (${i.window} velas)`, h('div', { class: 'note' }, i.note), table([{ label: 'Par', get: (p) => `${p.a} / ${p.b}` }, { label: 'ρ ahora', right: true, get: (p) => n(p.corr, 2) }, { label: 'ρ base', right: true, get: (p) => n(p.corr_baseline, 2) }, { label: 'Δ', right: true, get: (p) => n(p.delta, 2) }, { label: 'z cambio', right: true, get: (p) => n(p.z_change, 1), cls: (p) => (Math.abs(p.z_change) > 2 ? 'warn' : '') }], i.pairs)),
      i.gold_silver ? sec('Oro / plata', kv([['Razón XAU/XAG', n(i.gold_silver.ratio, 2)], ['z de la razón', n(i.gold_silver.z, 2)], ['Rendimiento relativo', n(i.gold_silver.relative_perf, 4)], ['z del rendimiento relativo', n(i.gold_silver.relative_perf_z, 2)]])) : null);
  }],
  ['ses', 'Sesiones y noticias', (a, s, extra) => {
    const se = a.sessions, nw = a.news; const ev = (extra.calendar && extra.calendar.events) || [];
    return g3(sec('Sesiones (UTC con horario de verano)', kv([['Activas', se.active.join(', ') || 'ninguna'], ['Principal', se.main], ['Solape Londres–Nueva York', yn(se.overlap), se.overlap ? 'up' : ''], ['Fin de semana', yn(se.weekend)], ['Mercado continuo', yn(se.continuous)]])),
      sec('Estado de noticias', nw.known ? kv([['Bloqueo activo', yn(nw.blocked), nw.blocked ? 'down' : 'up'], ['Eventos en ventana', nw.active.map((e) => `${e.name} (${e.currency})`).join(', ') || 'ninguno'], ['Siguiente', nw.next ? `${nw.next.name} en ${Math.round(nw.next.in_s / 60)} min` : '—']]) : empty('Calendario no disponible: estado desconocido (se avisa, no se asume "sin noticias")')),
      sec('Calendario (alto impacto)', table([{ label: 'Hora (UTC)', get: (e) => dt(e.ts) }, { label: 'Mon.', get: (e) => e.currency }, { label: 'Evento', get: (e) => e.name }, { label: 'Prev.', get: (e) => e.previous ?? '—' }, { label: 'Pron.', get: (e) => e.forecast ?? '—' }, { label: 'Real', get: (e) => e.actual ?? '—' }], ev.filter((e) => e.importance === 'high').slice(0, 12), { empty: 'Sin eventos' })));
  }],
  ['rie', 'Riesgo', (a, s) => {
    const r = a.risk; const ac = r.account;
    return g3(sec('Cuenta virtual', kv([['Capital', nf(ac.equity, 2)], ['Pico', nf(ac.peak, 2)], ['Drawdown', pctu(ac.drawdown_pct)], ['Resultado hoy', nf(ac.daily_R, 2) + 'R'], ['Riesgo abierto', pctu(ac.open_risk_pct)], ['Modo', ac.mode]])),
      sec('Límites', kv([['Riesgo por operación', `${r.risk_pct}%`], ['Pérdida diaria máx.', `${r.limits.max_daily_loss_R}R`], ['Operaciones por instrumento', r.limits.max_open_per_symbol], ['Riesgo correlacionado máx.', `${r.limits.max_correlated_risk_pct}%`]])),
      sec('Contrato (SUPUESTO)', kv([['Tamaño de contrato', r.contract.contract_size], ['Lote mín. / paso', `${r.contract.min_lot} / ${r.contract.lot_step}`], ['Dígitos', r.contract.digits], ['Spread típico', r.contract.typical_spread], ['Fuente', r.contract_source, 'warn']]), h('div', { class: 'note' }, 'Sustituya estos valores por los de su bróker; el tamaño de posición depende de ellos.')));
  }],
];

export function mount(root, params) {
  let symbol = params[0] && app.symbols.includes(params[0].toUpperCase()) ? params[0].toUpperCase() : app.symbols[0];
  const prefs = loadPrefs(); let layout = 1, type = 'candles', tab = 'hip', tool = null; const sync = { cursor: true, time: true }; let panes = []; let analysis = null; let calendar = null; let alive = true;
  const grp = { prefs, getSignals: () => app.active(), onTool: () => { tool = null; paintTools(); },
    onCursor: (pane, time, price) => { if (!sync.cursor) return; for (const p of panes) if (p !== pane) { if (time == null) p.clearCrosshair(); else p.setCrosshair(time, price); } },
    onRange: (pane, r) => { if (!sync.time) return; for (const p of panes) if (p !== pane) p.setRange(r); } };
  const symSel = h('select', { 'aria-label': 'Instrumento', onchange: (e) => { symbol = e.target.value; history.replaceState(null, '', `#/analizador/${symbol}`); panes.forEach((p) => p.setSymbol(symbol)); loadAnalysis(); } }, app.symbols.map((s) => h('option', { value: s, selected: s === symbol }, `${s} · ${SYMBOLS[s].name}`)));
  const layoutSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Distribución' }, [1, 2, 4].map((l) => h('button', { 'aria-pressed': String(l === layout), onclick: () => { layout = l; buildPanes(); paintLayout(); } }, `${l} gráfico${l > 1 ? 's' : ''}`)));
  const typeSel = h('select', { 'aria-label': 'Tipo de gráfico', onchange: (e) => { type = e.target.value; panes.forEach((p) => p.setType(type)); } }, [['candles', 'Velas japonesas'], ['bars', 'Barras'], ['line', 'Línea'], ['area', 'Área'], ['ha', 'Heikin Ashi']].map(([v, l]) => h('option', { value: v }, l)));
  const syncBtns = [['cursor', 'Cursor'], ['time', 'Escala temporal']].map(([k, l]) => h('button', { class: 'btn on', 'aria-pressed': 'true', onclick: (e) => { sync[k] = !sync[k]; e.target.setAttribute('aria-pressed', String(sync[k])); e.target.classList.toggle('on', sync[k]); } }, `Sincronizar ${l}`));
  const toolDefs = [[null, 'Cursor'], ['hline', 'Línea horizontal'], ['trend', 'Tendencia'], ['rect', 'Rectángulo'], ['fib', 'Fibonacci']];
  const toolSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Herramientas de dibujo' }, toolDefs.map(([t, l]) => h('button', { 'aria-pressed': String(t === tool), onclick: () => { tool = t; panes.forEach((p) => p.setTool(t)); paintTools(); } }, l)));
  function paintTools() { [...toolSeg.children].forEach((b, i) => b.setAttribute('aria-pressed', String(toolDefs[i][0] === tool))); }
  function paintLayout() { [...layoutSeg.children].forEach((b, i) => b.setAttribute('aria-pressed', String([1, 2, 4][i] === layout))); }
  const drawPanel = h('section', { class: 'card', hidden: true, style: 'margin-bottom:10px' });
  function paintDrawPanel() {
    const upd = () => { savePrefs(prefs); panes.forEach((p) => p.invalidate()); };
    drawPanel.replaceChildren(h('h3', {}, 'Administrador de dibujos (solo visual: los cálculos no cambian)'), h('div', { class: 'grid g3' },
      ...CATS.map((c) => h('div', {}, h('label', { class: 'drawmenu' }, h('label', {}, h('input', { type: 'checkbox', checked: prefs.cats[c.id] !== false, onchange: (e) => { prefs.cats[c.id] = e.target.checked; upd(); } }), h('b', { style: 'color:var(--text)' }, c.label))),
        h('div', { class: 'drawmenu', style: 'margin:4px 0 0 20px' }, c.kinds.map(([k, l]) => h('label', {}, h('input', { type: 'checkbox', checked: prefs.kinds[k] !== false, onchange: (e) => { prefs.kinds[k] = e.target.checked; upd(); } }), l))))),
      h('div', {}, h('b', {}, 'Opciones'), h('div', { class: 'drawmenu', style: 'margin-top:4px' }, [['provisional', 'Mostrar provisionales'], ['history', 'Conservar niveles históricos (invalidados/rellenos)'], ['htf', 'Zonas de temporalidad superior (H1/H4)'], ['labels', 'Etiquetas']].map(([k, l]) =>
        h('label', {}, h('input', { type: 'checkbox', checked: !!prefs[k], onchange: (e) => { prefs[k] = e.target.checked; upd(); if (k === 'htf') panes.forEach((p) => p.refreshObjects()); } }), l))),
        h('button', { class: 'btn', style: 'margin-top:8px', onclick: () => { Object.assign(prefs, { cats: { structure: true, liquidity: true, smc: true, signals: true, manual: true }, kinds: {}, provisional: true, htf: true, history: false, labels: true }); upd(); paintDrawPanel(); } }, 'Restablecer')))
      , h('p', { class: 'expl' }, 'Ocultar elementos no detiene ni modifica ningún cálculo: el servidor sigue analizando los cuatro instrumentos aunque todo esté oculto.'));
  }
  const area = h('div', { class: 'chartwrap' });
  function buildPanes() {
    panes.forEach((p) => p.dispose()); panes = []; clear(area);
    const tfs = layout === 1 ? [app.triggerTf] : layout === 2 ? [app.triggerTf, app.contextTf] : ['1m', app.triggerTf, '15m', app.contextTf];
    const wide = window.innerWidth > 980; area.className = `chartwrap layout${layout}`;
    area.style.height = `${layout === 4 && wide ? Math.max(620, innerHeight - 240) : layout === 2 && !wide ? 860 : layout === 4 ? 1500 : Math.max(380, Math.min(innerHeight - 330, 720))}px`;
    for (const tf of tfs) { const cell = h('div', {}); area.append(cell); panes.push(new ChartPane(cell, { ...grp, symbol, tf, type, tfs: app.tfs, prefs })); }
  }
  const tabsEl = h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([id, label]) => h('button', { role: 'tab', 'aria-selected': String(id === tab), onclick: () => { tab = id; [...tabsEl.children].forEach((b, i) => b.setAttribute('aria-selected', String(TABS[i][0] === id))); paint(); } }, label)));
  const body = h('div', {});
  function paint() { if (!analysis) { body.replaceChildren(empty('Cargando análisis…')); return; } const t = TABS.find((x) => x[0] === tab); try { body.replaceChildren(t[2](analysis, symbol, { calendar })); } catch (e) { body.replaceChildren(empty(`No se pudo mostrar la pestaña: ${e.message}`)); } }
  async function loadAnalysis() { try { analysis = await app.api.get('/api/analysis', { symbol }); if (tab === 'ses' && !calendar) calendar = await app.api.get('/api/calendar'); } catch (e) { analysis = null; body.replaceChildren(empty(e.message)); return; } if (alive) paint(); }
  root.append(h('div', { class: 'toolbar' }, symSel, layoutSeg, typeSel, ...syncBtns), h('div', { class: 'toolbar' }, toolSeg,
    h('button', { class: 'btn', onclick: () => panes.forEach((p) => p.undo()) }, '↶ Deshacer'), h('button', { class: 'btn', onclick: () => panes.forEach((p) => p.redo()) }, '↷ Rehacer'),
    h('button', { class: 'btn danger', onclick: () => panes.forEach((p) => p.clearManual()) }, 'Borrar manuales'), h('button', { class: 'btn', onclick: () => { drawPanel.hidden = !drawPanel.hidden; } }, 'Dibujos ▾')),
    drawPanel, area, tabsEl, body);
  paintDrawPanel(); buildPanes(); loadAnalysis(); calendar = null; app.api.get('/api/calendar').then((c) => { calendar = c; }).catch(() => {});
  const timer = setInterval(loadAnalysis, 4000); const onEsc = (e) => { if (e.key === 'Escape' && tool) { tool = null; panes.forEach((p) => p.setTool(null)); paintTools(); } }; document.addEventListener('keydown', onEsc);
  const onResize = () => panes.forEach((p) => p.invalidate()); window.addEventListener('resize', onResize);
  return { unmount() { alive = false; clearInterval(timer); document.removeEventListener('keydown', onEsc); window.removeEventListener('resize', onResize); panes.forEach((p) => p.dispose()); panes = []; } };
}
