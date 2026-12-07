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
    const d = a.decision; 
    if (!d) return empty('Sin evaluación todavía (faltan velas o ticks).');
    return h('div', {}, 
      h('div', { class: 'row', style: 'margin-bottom:10px' }, 
        badge(d.action), 
        h('span', { class: 'badge info' }, `etapa: ${String(d.stage).replaceAll('_', ' ')}`), 
        h('span', { class: 'mono' }, `puntuación ${n(d.score, 2)}`),
        h('span', { class: 'badge warn' }, 'SIN CALIBRAR'), 
        h('span', { class: 'muted' }, `probabilidad: n/d`), 
        d.mode === 'provisional' ? h('span', { class: 'badge warn' }, 'evaluación provisional') : null
      ),
      h('p', { class: 'expl' }, d.explanation),
      g3(
        sec('Escenarios en competencia', 
          table([
            { label: 'Escenario', get: (r) => r[0] }, 
            { label: 'Puntuación', right: true, get: (r) => (r[1].puntuacion != null ? r[1].puntuacion.toFixed(2) : '—') }, 
            { label: 'Etapa / pendiente', get: (r) => (r[1].etapa ? `${r[1].etapa.replaceAll('_', ' ')}${r[1].pendiente && r[1].pendiente.length ? ' — ' + r[1].pendiente.join('; ') : ''}` : '') }
          ], Object.entries(d.scenarios || {}))
        ),
        sec('Evidencias a favor', 
          d.evidence && d.evidence.length ? h('div', { class: 'evi' }, d.evidence.flatMap((e) => [
            h('div', {}, h('b', {}, e.family), ` · ${e.name}`, h('div', { class: 'muted' }, e.detail)), 
            h('div', { class: 'mono' }, e.x ?? '—'), 
            h('div', { class: 'bar' }, h('i', { style: `width:${Math.round((e.x || 0) * 100)}%` }))
          ])) : empty('Sin evidencias'),
          d.contra && d.contra.length ? h('ul', { class: 'list', style: 'margin-top:8px' }, d.contra.map((c) => h('li', { class: 'no' }, h('b', {}, 'En contra: '), c.name, h('div', { class: 'muted' }, c.detail)))) : null
        ),
        sec('Puertas de seguridad', 
          h('ul', { class: 'list' }, (d.gates || []).map((g) => h('li', { class: g.ok ? (g.warn ? 'wn' : 'ok') : 'no' }, h('b', {}, g.name), ` — ${g.detail}`))), 
          d.blockers && d.blockers.length ? h('div', { class: 'note' }, d.blockers.join(' · ')) : null
        )
      ),
      d.plan ? sec('Plan (precios medios)', kv([
        ['Dirección', d.action], 
        ['Entrada ref.', fp(d.plan.entry, s)], 
        ['Stop Loss', fp(d.plan.sl, s)], 
        ['Take Profit', `${fp(d.plan.tp, s)} (${d.plan.tp_source || '—'})`], 
        ['R:R bruto / neto', `${n(d.plan.rr_gross, 2)} / ${n(d.plan.rr_net, 2)}`], 
        ['Costes', `${n(d.plan.cost_R, 2)}R (spread ${fp(d.plan.cost?.spread || 0, s)})`],
        ['Lotes', d.plan.lots], 
        ['Riesgo', `${nf(d.plan.risk_money, 2)} (${d.plan.risk_pct}%)`], 
        ['Invalidación', d.plan.invalidation], 
        ['Horizonte', `${Math.round(d.plan.horizon_s / 60)} min`]
      ])) : null
    );
  }],
  ['est', 'Estructura', (a, s) => {
    const st = a.structure; 
    if (!st) return empty('Sin análisis de estructura todavía.');
    return g3(
      sec(`Estructura ${TF_LABEL[a.tf]}`, kv([
        ['Tendencia externa', trendText(st.trend_external), st.trend_external > 0 ? 'up' : st.trend_external < 0 ? 'down' : ''], 
        ['Tendencia interna', trendText(st.trend_internal)], 
        ['Último swing alto', fp(st.last_swing_high, s)], 
        ['Último swing bajo', fp(st.last_swing_low, s)],
        ['Velas analizadas', st.n], 
        ['Última vela cerrada', dt(st.t_last)]
      ])),
      sec('Últimas rupturas', 
        table([
          { label: 'Tipo', get: (e) => e.kind }, 
          { label: 'Dir.', get: (e) => dirT(e.dir), cls: (e) => (e.dir > 0 ? 'up' : 'down') }, 
          { label: 'Nivel', right: true, get: (e) => fp(e.level, s) }, 
          { label: 'Escala', get: (e) => e.scale }
        ], st.events || [])
      )
    );
  }],
  ['liq', 'Liquidez', (a, s) => {
    const l = a.liquidity; 
    if (!l) return empty('Sin datos.');
    return g3(
      sec('Niveles de liquidez', 
        table([
          { label: 'Tipo', get: (x) => (x.kind === 'H' ? (x.count > 1 ? 'EQH' : 'BSL') : x.count > 1 ? 'EQL' : 'SSL') }, 
          { label: 'Precio', right: true, get: (x) => fp(x.price, s) }, 
          { label: 'Estado', get: (x) => STATE_ES[x.status] || x.status }, 
          { label: 'n', right: true, get: (x) => x.count }
        ], l.levels || [])
      ),
      sec('Barridos', 
        table([
          { label: 'Tipo', get: (x) => x.kind }, 
          { label: 'Nivel', right: true, get: (x) => fp(x.level, s) }, 
          { label: 'Mecha (ATR)', right: true, get: (x) => n(x.wick_atr, 2) }, 
          { label: 'EQ', get: (x) => yn(x.eq) }, 
          { label: 'Fallida', get: (x) => yn(x.failed_break) }
        ], l.sweeps || [])
      )
    );
  }],
  ['smc', 'SMC', (a, s) => {
    const m = a.smc; 
    if (!m) return empty('Sin datos.');
    return g3(
      sec('Order Blocks', 
        table([
          { label: 'Dir.', get: (x) => dirT(x.dir), cls: (x) => (x.dir > 0 ? 'up' : 'down') }, 
          { label: 'Zona', right: true, get: (x) => `${fp(x.lo, s)} – ${fp(x.hi, s)}` }, 
          { label: 'Estado', get: (x) => STATE_ES[x.state] || x.state }
        ], m.ob || [])
      ),
      sec('Fair Value Gaps', 
        table([
          { label: 'Dir.', get: (x) => dirT(x.dir), cls: (x) => (x.dir > 0 ? 'up' : 'down') }, 
          { label: 'Zona', right: true, get: (x) => `${fp(x.lo, s)} – ${fp(x.hi, s)}` }, 
          { label: 'Estado', get: (x) => STATE_ES[x.state] || x.state }, 
          { label: 'Relleno', right: true, get: (x) => `${Math.round(x.fill * 100)}%` }
        ], m.fvg || [])
      )
    );
  }],
  ['vol', 'Volatilidad', (a, s) => {
    const v = a.structure && a.structure.vol; 
    if (!v) return empty('Sin datos.');
    return g3(
      sec(`ATR y estado (${TF_LABEL[a.tf]})`, kv([
        ['ATR(14)', fp(v.atr, s)], 
        ['Percentil de ATR', v.percentile], 
        ['Estado', v.state], 
        ['Tendencia', v.trend]
      ]))
    );
  }],
  ['rie', 'Riesgo', (a, s) => {
    const r = a.risk || {}; 
    const ac = r.account || {};
    return g3(
      sec('Cuenta virtual', kv([
        ['Capital', nf(ac.equity, 2)], 
        ['Pico', nf(ac.peak, 2)], 
        ['Drawdown', pctu(ac.drawdown_pct)], 
        ['Resultado hoy', nf(ac.daily_R, 2) + 'R'], 
        ['Riesgo abierto', pctu(ac.open_risk_pct)], 
        ['Modo', ac.mode || 'papel']
      ])),
      sec('Límites', kv([
        ['Riesgo por operación', `${r.risk_pct || 0.5}%`], 
        ['Pérdida diaria máx.', `${r.limits?.max_daily_loss_R || 3}R`], 
        ['Operaciones por instrumento', r.limits?.max_open_per_symbol || 1], 
        ['Riesgo correlacionado máx.', `${r.limits?.max_correlated_risk_pct || 1}%`]
      ]))
    );
  }],
];

export function mount(root, params) {
  let symbol = params[0] && app.symbols.includes(params[0].toUpperCase()) ? params[0].toUpperCase() : app.symbols[0];
  const prefs = loadPrefs(); 
  let layout = 1, type = 'candles', tab = 'hip', tool = null; 
  const sync = { cursor: true, time: true }; 
  let panes = []; 
  let analysis = null; 
  let alive = true;
  
  const grp = { 
    prefs, 
    getSignals: () => app.active(), 
    onTool: () => { tool = null; paintTools(); },
    onCursor: (pane, time, price) => { 
      if (!sync.cursor) return; 
      for (const p of panes) if (p !== pane) { if (time == null) p.clearCrosshair(); else p.setCrosshair(time, price); } 
    },
    onRange: (pane, r) => { 
      if (!sync.time) return; 
      for (const p of panes) if (p !== pane) p.setRange(r); 
    } 
  };
  
  const symSel = h('select', { 'aria-label': 'Instrumento', onchange: (e) => { 
    symbol = e.target.value; 
    history.replaceState(null, '', `#/analizador/${symbol}`); 
    panes.forEach((p) => p.setSymbol(symbol)); 
    loadAnalysis(); 
  } }, app.symbols.map((s) => h('option', { value: s, selected: s === symbol }, `${s} · ${SYMBOLS[s].name}`)));
  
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
    drawPanel.replaceChildren(
      h('h3', {}, 'Administrador de dibujos (solo visual: los cálculos no cambian)'), 
      h('div', { class: 'grid g3' },
        ...CATS.map((c) => h('div', {}, 
          h('label', { class: 'drawmenu' }, h('label', {}, h('input', { type: 'checkbox', checked: prefs.cats[c.id] !== false, onchange: (e) => { prefs.cats[c.id] = e.target.checked; upd(); } }), h('b', { style: 'color:var(--text)' }, c.label))),
          h('div', { class: 'drawmenu', style: 'margin:4px 0 0 20px' }, c.kinds.map(([k, l]) => h('label', {}, h('input', { type: 'checkbox', checked: prefs.kinds[k] !== false, onchange: (e) => { prefs.kinds[k] = e.target.checked; upd(); } }), l))))
        ),
        h('div', {}, 
          h('b', {}, 'Opciones'), 
          h('div', { class: 'drawmenu', style: 'margin-top:4px' }, [
            ['provisional', 'Mostrar provisionales'], 
            ['history', 'Conservar niveles históricos'], 
            ['htf', 'Zonas de temporalidad superior (H1/H4)'], 
            ['labels', 'Etiquetas']
          ].map(([k, l]) =>
            h('label', {}, h('input', { type: 'checkbox', checked: !!prefs[k], onchange: (e) => { prefs[k] = e.target.checked; upd(); if (k === 'htf') panes.forEach((p) => p.refreshObjects()); } }), l))),
          h('button', { class: 'btn', style: 'margin-top:8px', onclick: () => { Object.assign(prefs, { cats: { structure: true, liquidity: true, smc: true, signals: true, manual: true }, kinds: {}, provisional: true, htf: true, history: false, labels: true }); upd(); paintDrawPanel(); } }, 'Restablecer')
        )
      ), 
      h('p', { class: 'expl' }, 'Ocultar elementos no detiene ni modifica ningún cálculo.')
    );
  }
  
  const area = h('div', { class: 'chartwrap' });
  
  function buildPanes() {
    panes.forEach((p) => p.dispose()); 
    panes = []; 
    clear(area);
    const tfs = layout === 1 ? [app.triggerTf] : layout === 2 ? [app.triggerTf, app.contextTf] : ['1m', app.triggerTf, '15m', app.contextTf];
    const wide = window.innerWidth > 980; 
    area.className = `chartwrap layout${layout}`;
    area.style.height = `${layout === 4 && wide ? Math.max(620, innerHeight - 240) : layout === 2 && !wide ? 860 : layout === 4 ? 1500 : Math.max(380, Math.min(innerHeight - 330, 720))}px`;
    for (const tf of tfs) { 
      const cell = h('div', {}); 
      area.append(cell); 
      panes.push(new ChartPane(cell, { ...grp, symbol, tf, type, tfs: app.tfs, prefs })); 
    }
  }
  
  const tabsEl = h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([id, label]) => h('button', { role: 'tab', 'aria-selected': String(id === tab), onclick: () => { tab = id; [...tabsEl.children].forEach((b, i) => b.setAttribute('aria-selected', String(TABS[i][0] === id))); paint(); } }, label)));
  const body = h('div', {});
  
  function paint() { 
    if (!analysis) { body.replaceChildren(empty('Cargando análisis…')); return; } 
    const t = TABS.find((x) => x[0] === tab); 
    try { body.replaceChildren(t[2](analysis, symbol)); } catch (e) { body.replaceChildren(empty(`No se pudo mostrar la pestaña: ${e.message}`)); } 
  }
  
  async function loadAnalysis() { 
    try { 
      analysis = await app.api.get('/api/analysis', { symbol }); 
    } catch (e) { 
      analysis = null; 
      body.replaceChildren(empty(e.message)); 
      return; 
    } 
    if (alive) paint(); 
  }
  
  root.append(
    h('div', { class: 'toolbar' }, symSel, layoutSeg, typeSel, ...syncBtns), 
    h('div', { class: 'toolbar' }, toolSeg,
      h('button', { class: 'btn', onclick: () => panes.forEach((p) => p.undo()) }, '↶ Deshacer'), 
      h('button', { class: 'btn', onclick: () => panes.forEach((p) => p.redo()) }, '↷ Rehacer'),
      h('button', { class: 'btn danger', onclick: () => panes.forEach((p) => p.clearManual()) }, 'Borrar manuales'), 
      h('button', { class: 'btn', onclick: () => { drawPanel.hidden = !drawPanel.hidden; } }, 'Dibujos ▾')
    ),
    drawPanel, 
    area, 
    tabsEl, 
    body
  );
  
  paintDrawPanel(); 
  buildPanes(); 
  loadAnalysis(); 
  
  const timer = setInterval(loadAnalysis, 4000); 
  const onEsc = (e) => { if (e.key === 'Escape' && tool) { tool = null; panes.forEach((p) => p.setTool(null)); paintTools(); } }; 
  document.addEventListener('keydown', onEsc);
  
  const onResize = () => panes.forEach((p) => p.invalidate()); 
  window.addEventListener('resize', onResize);
  
  return { unmount() { 
    alive = false; 
    clearInterval(timer); 
    document.removeEventListener('keydown', onEsc); 
    window.removeEventListener('resize', onResize); 
    panes.forEach((p) => p.dispose()); 
    panes = []; 
  } };
}