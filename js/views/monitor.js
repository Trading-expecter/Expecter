import { h, kv, table, dt, nf } from '../format.js';
import { app, STATUS_ES, STATUS_CLS } from '../app.js';

export function mount(root) {
  const box = h('div', {}); root.append(box);
  async function load() {
    try {
      const m = await app.api.get('/api/monitor'); const f = m.feed || {}; const a = app.api;
      const syms = Object.entries(m.symbols);
      box.replaceChildren(
        h('div', { class: 'grid g3' },
          h('section', { class: 'card' }, h('h3', {}, 'BiQuote'), kv([['SignalR', f.signalr, f.signalr === 'connected' ? 'up' : 'down'], ['Detalle', f.signalr_detail || '—'], ['Sondeo REST de respaldo', f.polling ? 'ACTIVO' : 'no', f.polling ? 'warn' : ''], ['Reconexiones', f.reconnects],
            ['Ticks inválidos descartados', f.invalid_ticks], ['Peticiones REST / errores', `${f.rest_requests} / ${f.rest_errors}`], ['Último error REST', f.rest_last_error || '—']])),
          h('section', { class: 'card' }, h('h3', {}, 'Servidor y navegador'), kv([['Estado de la conexión WebSocket', a.status, a.status === 'conectado' ? 'up' : 'down'], ['Latencia (RTT)', a.rtt != null ? `${a.rtt} ms` : '—'], ['Desfase reloj servidor↔proveedor', `${nf(m.clock_offset, 3)} s`],
            ['Tiempo activo', `${Math.round(m.uptime_s / 60)} min`], ['Calendario', m.calendar.loaded ? `${m.calendar.events} eventos` : 'no disponible', m.calendar.loaded ? 'up' : 'warn'], ['Bitácora', `${m.journal.records} registros · cadena ${m.journal.chain_ok ? 'íntegra' : 'ROTA'}`, m.journal.chain_ok ? 'up' : 'down'], ['Errores de almacenamiento', m.store_errors]])),
          h('section', { class: 'card' }, h('h3', {}, 'Errores recientes'), m.errors.length ? h('ul', { class: 'list' }, m.errors.map((e) => h('li', { class: 'no' }, `${e.where}: ${e.error}`))) : h('div', { class: 'empty' }, 'Sin errores'))),
        h('h2', { style: 'margin:18px 0 10px' }, 'Calidad de datos por instrumento'),
        table([{ label: 'Instrumento', get: (r) => r[0] }, { label: 'Símbolo', get: (r) => (r[1].status.verified === true ? 'verificado' : r[1].status.verified === false ? 'NO existe' : 'sin verificar'), cls: (r) => (r[1].status.verified ? 'up' : 'warn') },
          { label: 'Estado', get: (r) => STATUS_ES[r[1].quality.status] || r[1].quality.status, cls: (r) => (STATUS_CLS[r[1].quality.status] === 'ok' ? 'up' : STATUS_CLS[r[1].quality.status] === 'warn' ? 'warn' : 'down') },
          { label: 'Edad del tick', right: true, get: (r) => (r[1].quality.tick_age_s != null ? `${r[1].quality.tick_age_s} s` : '—') }, { label: 'Fuente', get: (r) => r[1].quality.source }, { label: 'Ticks', right: true, get: (r) => r[1].quality.counts.ticks },
          { label: 'Dup.', right: true, get: (r) => r[1].quality.counts.duplicates }, { label: 'Desorden', right: true, get: (r) => r[1].quality.counts.out_of_order }, { label: 'Saltos', right: true, get: (r) => r[1].quality.counts.jumps }, { label: 'Spread anóm.', right: true, get: (r) => r[1].quality.counts.spread_spikes },
          { label: 'Motivos', get: (r) => (r[1].quality.reasons || []).join('; ') || '—' }], syms),
        h('h2', { style: 'margin:18px 0 10px' }, 'Velas por temporalidad'),
        table([{ label: 'Instrumento', get: (r) => r.s }, ...app.tfs.map((tf) => ({ label: tf.toUpperCase(), right: true, get: (r) => `${r.c[tf].closed}${r.c[tf].open ? '+1' : ''}` })), { label: 'Discrepancias REST', right: true, get: (r) => Object.values(r.c).reduce((x, y) => x + y.mismatches, 0) }],
          syms.map(([s, v]) => ({ s, c: v.candles }))),
        h('div', { class: 'note' }, m.history_note), h('h2', { style: 'margin:18px 0 10px' }, 'Eventos'),
        table([{ label: 'Hora (UTC)', get: (e) => dt(e.ts) }, { label: 'Nivel', get: (e) => e.level, cls: (e) => (e.level === 'error' ? 'down' : e.level === 'warn' ? 'warn' : '') }, { label: 'Tipo', get: (e) => e.kind }, { label: 'Instrumento', get: (e) => e.symbol || '—' }, { label: 'Detalle', get: (e) => String(e.detail).slice(0, 120) }], m.events, { empty: 'Sin eventos' }));
    } catch (e) { box.replaceChildren(h('div', { class: 'empty' }, e.message)); }
  }
  load(); const t = setInterval(load, 3000);
  return { unmount: () => clearInterval(t) };
}
