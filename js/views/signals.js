import { h, SYMBOLS, TF_LABEL, fp, rr, dt, utc, mmss, kv, table, badge, dirText } from '../format.js';
import { app } from '../app.js';

export function openSignal(id) {
  const modal = document.getElementById('modal'), body = document.getElementById('modalBody'); body.replaceChildren(h('div', { class: 'muted' }, 'Cargando…')); modal.showModal();
  app.api.get(`/api/signals/${id}`).then((r) => {
    const recs = r.records; const first = recs.find((x) => x.event === 'SIGNAL_CONFIRMED') || recs.find((x) => x.event === 'PRE_SIGNAL') || recs[0]; const d = first.data; const snap = d.snapshot || {};
    body.replaceChildren(h('h2', {}, `${id}`), h('p', { class: 'expl' }, d.explanation || ''),
      h('div', { class: 'grid g2' },
        h('section', { class: 'card' }, h('h3', {}, 'Línea de tiempo'), h('ul', { class: 'list' }, recs.map((x) => h('li', {}, h('b', {}, x.event), ` · ${x.ts_iso.replace('T', ' ').replace('Z', ' UTC')}`,
          x.data.explanation ? h('div', { class: 'muted' }, x.data.explanation) : null, x.event === 'TRADE_CLOSED' ? h('div', {}, `${x.data.reason} · neto ${rr(x.data.net_R)} · bruto ${rr(x.data.gross_R)} · costes ${rr(x.data.costs_R)} · MFE ${rr(x.data.mfe_R)} · MAE ${rr(x.data.mae_R)}${x.data.reliable === false ? ' · NO fiable' : ''}`) : null)))),
        h('section', { class: 'card' }, h('h3', {}, 'Plan'), d.plan ? kv([['Dirección', dirText(d.direction)], ['Entrada ejecutable', d.entry_exec != null ? fp(d.entry_exec, first.symbol) : `ref. ${fp(d.ref_exec, first.symbol)}`], ['Stop Loss', fp(d.plan.sl, first.symbol)],
          ['Take Profit', fp(d.plan.tp, first.symbol)], ['R:R neto', d.plan.rr_net != null ? d.plan.rr_net.toFixed(2) : '—'], ['Costes', rr(d.plan.cost_R)], ['Lotes (asumido)', d.plan.lots], ['Invalidación', d.plan.invalidation], ['Grado / puntuación', `${d.grade} / ${d.score} (sin calibrar)`],
          ['Régimen', (snap.regime || {}).trend], ['Sesión', (snap.session || {}).main], ['Fuente de datos', snap.data_source], ['Config', d.config_hash]]) : h('div', { class: 'empty' }, '—'))),
      h('section', { class: 'card', style: 'margin-top:12px' }, h('h3', {}, 'Evidencias y puertas'), h('ul', { class: 'list' }, [...(d.evidence || []).map((e) => h('li', { class: (e.x || 0) >= 0.6 ? 'ok' : 'wn' }, h('b', {}, `${e.family}: ${e.name}`), ` (${e.x ?? '—'})`, h('div', { class: 'muted' }, e.detail))),
        ...(d.gates || []).map((g) => h('li', { class: g.ok ? 'ok' : 'no' }, h('b', {}, g.name), ` — ${g.detail}`))])));
  }).catch((e) => body.replaceChildren(h('div', { class: 'down' }, e.message)));
}

export function mount(root) {
  const act = h('div', { class: 'grid g3' }), hist = h('div', {}); root.append(h('h2', { style: 'margin-bottom:10px' }, 'Señales activas'), act, h('h2', { style: 'margin:18px 0 10px' }, 'Historial'), hist);
  function renderActive() {
    const list = app.active();
    act.replaceChildren(...(list.length ? list.map((s) => {
      const n = h('div', { class: 'mono', style: 'font-size:30px' }, ''); s._n = n;
      return h('article', { class: 'card', style: `border-left:3px solid var(--${s.state === 'pre' ? 'warn' : s.direction > 0 ? 'bull' : 'bear'})` },
        h('h3', {}, `${dirText(s.direction)} ${s.symbol}`, h('span', { class: 'badge ' + (s.state === 'pre' ? 'warn' : 'info') }, s.state === 'pre' ? 'PROVISIONAL' : 'ABIERTA')), n,
        kv([['Grado / puntuación', `${s.grade || '—'} / ${s.score != null ? s.score.toFixed(2) : '—'} (sin calibrar)`], ['Stop Loss', fp(s.sl, s.symbol)], ['Take Profit', fp(s.tp, s.symbol)], ['R:R neto', s.rr_net ? s.rr_net.toFixed(2) : '—'],
          s.state === 'abierta' ? ['Resultado actual', rr(s.unrealized_R), s.unrealized_R >= 0 ? 'up' : 'down'] : null]), h('p', { class: 'expl' }, s.explanation), h('button', { class: 'btn', onclick: () => openSignal(s.id) }, 'Detalles'));
    }) : [h('div', { class: 'empty', style: 'grid-column:1/-1' }, 'Sin señales activas. El sistema avisa 10 s antes del cierre de la vela cuando se cumplen todas las condiciones.')]));
  }
  async function loadHist() {
    try {
      const r = await app.api.get('/api/signals', { limit: 100 });
      hist.replaceChildren(table([{ label: 'Hora (UTC)', get: (x) => (x.pre_ts || x.confirm_ts || '').replace('T', ' ').slice(0, 19) }, { label: 'Instrumento', get: (x) => x.symbol }, { label: 'Dir.', get: (x) => (x.direction > 0 ? 'COMPRA' : x.direction < 0 ? 'VENTA' : '—'), cls: (x) => (x.direction > 0 ? 'up' : 'down') },
        { label: 'Grado', get: (x) => x.grade || '—' }, { label: 'Estado', get: (x) => x.status }, { label: 'Pre-señal', get: (x) => (x.had_presignal ? 'sí' : 'no') }, { label: 'Salida', get: (x) => x.exit_reason || '—' },
        { label: 'R neto', right: true, get: (x) => (x.net_R != null ? rr(x.net_R) : '—'), cls: (x) => (x.net_R > 0 ? 'up' : x.net_R < 0 ? 'down' : '') }, { label: 'Fiable', get: (x) => (x.reliable == null ? '—' : x.reliable ? 'sí' : 'NO') }],
        r.signals, { onRow: (x) => openSignal(x.signal_id), empty: 'Aún no hay señales registradas' }));
    } catch (e) { hist.replaceChildren(h('div', { class: 'empty' }, e.message)); }
  }
  renderActive(); loadHist();
  const timer = setInterval(() => { const now = app.api.serverNow(); for (const s of app.active()) { if (!s._n) continue; s._n.textContent = s.state === 'pre' ? `${Math.max(0, Math.ceil(s.confirm_at - now))} s` : `cierre en ${mmss(s.exit_at - now)}`; } }, 200);
  return { update: renderActive, onSignal: (ev) => { renderActive(); if (['TRADE_CLOSED', 'PRE_SIGNAL_CANCELLED', 'SIGNAL_CONFIRMED', 'PRE_SIGNAL'].includes(ev.event)) loadHist(); }, unmount: () => clearInterval(timer) };
}
