import { h, nf, rr, kv, table, dt } from '../format.js';
import { app } from '../app.js';
import { toast } from '../alerts.js';

const pc = (v) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
function group(title, g) {
  const rows = Object.entries(g || {}).map(([k, m]) => ({ k, ...m }));
  return h('section', { class: 'card' }, h('h3', {}, title), table([{ label: 'Grupo', get: (r) => r.k }, { label: 'n', right: true, get: (r) => r.n }, { label: 'Win rate', right: true, get: (r) => pc(r.win_rate) },
    { label: 'R medio', right: true, get: (r) => rr(r.avg_R), cls: (r) => (r.avg_R > 0 ? 'up' : 'down') }, { label: 'Factor', right: true, get: (r) => nf(r.profit_factor, 2) }, { label: 'DD máx', right: true, get: (r) => rr(r.max_drawdown_R) }], rows, { empty: 'sin datos' }));
}
export function mount(root) {
  const out = h('div', {}); const ver = h('span', { class: 'muted' }, '');
  root.append(h('div', { class: 'note' }, 'La bitácora se crea sola cada vez que el sistema emite una señal (pre-señal, confirmación, avisos y resultado). Exporte el ZIP y envíelo para revisar la rentabilidad.'),
    h('div', { class: 'toolbar' }, h('button', { class: 'btn primary', onclick: async () => { try { await app.api.download('/api/journal/export', 'bitacora.zip'); toast('Bitácora exportada', 'buy'); } catch (e) { toast(e.message, 'sell'); } } }, '⬇ Exportar bitácora (ZIP)'),
      h('button', { class: 'btn', onclick: async () => { try { const v = await app.api.get('/api/journal/verify'); ver.textContent = v.ok ? `✔ cadena íntegra (${v.n} registros)` : `✖ ${v.error} (registro ${v.broken_at})`; ver.className = v.ok ? 'up' : 'down'; } catch (e) { ver.textContent = e.message; } } }, 'Verificar integridad'), ver), out);
  async function load() {
    try {
      const [r, d] = await Promise.all([app.api.get('/api/report'), app.api.get('/api/diary')]); const o = r.overall || {}; const p = r.presignals || {};
      out.replaceChildren(
        h('div', { class: 'grid g3' },
          h('section', { class: 'card' }, h('h3', {}, 'Resultado global (operaciones virtuales, netas de costes)'), o.n ? kv([['Operaciones fiables', o.n], ['Win rate', pc(o.win_rate)], ['R medio (expectativa)', rr(o.avg_R), o.avg_R > 0 ? 'up' : 'down'], ['Factor de beneficio', nf(o.profit_factor, 2)], ['Drawdown máx', rr(o.max_drawdown_R)],
            ['IC 95% expectativa', r.expectancy_ci95 ? `[${r.expectancy_ci95[0].toFixed(2)}R, ${r.expectancy_ci95[1].toFixed(2)}R]` : '—'], ['R bruto medio', rr(r.gross_avg_R)], ['Excluidas (no fiables)', r.unreliable_excluded]]) : h('div', { class: 'empty' }, 'Aún no hay operaciones cerradas fiables'),
            o.n && !o.conclusive ? h('div', { class: 'note' }, `Muestra insuficiente (n=${o.n} < 30): resultados NO concluyentes.`) : null),
          h('section', { class: 'card' }, h('h3', {}, 'Pre-señales (aviso anticipado)'), kv([['Pre-señales', p.n], ['Confirmadas', p.confirmed], ['Canceladas', p.cancelled], ['Tasa de confirmación', pc(p.confirm_rate)],
            ['R medio si se entra en la pre-señal', rr(p.avg_net_R_if_entered_early)], ['R medio entrando en la confirmación', rr(p.avg_net_R_confirmed_entry)], ['Coste de entrar en una cancelada', rr(p.avg_loss_R_of_cancelled_if_entered)]])),
          h('section', { class: 'card' }, h('h3', {}, 'Estado'), kv([['Señales registradas', r.signals_total], ['Cerradas', r.closed], ['Abiertas', r.open], ['Modelo calibrado', r.validated_any ? 'sí' : 'NO (validated=false)', r.validated_any ? 'up' : 'warn']]))),
        h('div', { class: 'grid g2', style: 'margin-top:12px' }, group('Por instrumento', r.by_symbol), group('Por sesión', r.by_session), group('Por grado', r.by_grade), group('Por motivo de salida', r.by_exit_reason)),
        h('h2', { style: 'margin:18px 0 10px' }, 'Diario de mercado (instantáneas cada 30 s)'),
        table([{ label: 'Hora (UTC)', get: (x) => dt(x.ts) }, { label: 'Instrumento', get: (x) => x.symbol }, { label: 'Decisión', get: (x) => x.data.decision }, { label: 'Etapa', get: (x) => String(x.data.stage || '').replaceAll('_', ' ') },
          { label: 'Puntuación', right: true, get: (x) => nf(x.data.score, 2) }, { label: 'Régimen', get: (x) => (x.data.regime || []).join(', ') }], d.diary.slice(0, 40), { empty: 'El diario se llenará con el tiempo' }));
    } catch (e) { out.replaceChildren(h('div', { class: 'empty' }, e.message)); }
  }
  load(); const t = setInterval(load, 15000);
  return { unmount: () => clearInterval(t) };
}
