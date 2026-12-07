import { h, fp, rr, dt, utc, mmss, kv, table, badge, dirText, SYMBOLS } from '../format.js';
import { app } from '../app.js';

function openSignal(id) {
  const modal = document.getElementById('modal');
  const body = document.getElementById('modalBody');
  body.replaceChildren(h('div', { class: 'muted' }, 'Cargando…'));
  modal.showModal();
  
  app.api.get(`/api/signals/${id}`).then((r) => {
    const recs = r.records || [];
    body.replaceChildren(
      h('h2', {}, `Señal ${id}`),
      recs.length ? h('div', { class: 'grid g2' }, 
        h('section', { class: 'card' }, 
          h('h3', {}, 'Línea de tiempo'), 
          h('ul', { class: 'list' }, recs.map((x) => h('li', {}, h('b', {}, x.event), ` · ${x.ts_iso}`)))
        )
      ) : h('div', { class: 'empty' }, 'Sin detalles disponibles')
    );
  }).catch((e) => body.replaceChildren(h('div', { class: 'down' }, e.message)));
}

export function mount(root) {
  const box = h('div', {});
  root.append(box);
  
  let signals = [];
  
  function render() {
    const activeSignals = app.active();
    
    box.replaceChildren(
      h('h2', { style: 'margin-bottom:10px' }, 'Señales activas'),
      h('div', { class: 'grid g3' }, 
        activeSignals.length ? activeSignals.map((s) => h('article', { 
          class: 'card', 
          style: `border-left:3px solid var(--${s.state === 'pre' ? 'warn' : s.direction > 0 ? 'bull' : 'bear'})` 
        },
          h('h3', {}, `${dirText(s.direction)} ${s.symbol}`, 
            h('span', { class: 'badge ' + (s.state === 'pre' ? 'warn' : 'info') }, s.state === 'pre' ? 'PROVISIONAL' : 'ABIERTA')
          ),
          kv([
            ['Grado', `${s.grade || '—'} / ${s.score != null ? s.score.toFixed(2) : '—'}`],
            ['Stop Loss', fp(s.sl, s.symbol)],
            ['Take Profit', fp(s.tp, s.symbol)],
            ['R:R neto', s.rr_net ? s.rr_net.toFixed(2) : '—'],
            s.state === 'abierta' ? ['Resultado actual', rr(s.unrealized_R), s.unrealized_R >= 0 ? 'up' : 'down'] : null
          ]),
          h('p', { class: 'expl' }, s.explanation),
          h('button', { class: 'btn', onclick: () => openSignal(s.id) }, 'Detalles')
        )) : [h('div', { class: 'empty', style: 'grid-column:1/-1' }, 'Sin señales activas.')]
      ),
      
      h('h2', { style: 'margin:18px 0 10px' }, 'Historial'),
      h('div', { class: 'card' }, 
        table([
          { label: 'Hora (UTC)', get: (x) => (x.pre_ts || x.confirm_ts || '').replace('T', ' ').slice(0, 19) },
          { label: 'Instrumento', get: (x) => x.symbol },
          { label: 'Dir.', get: (x) => dirText(x.direction), cls: (x) => (x.direction > 0 ? 'up' : 'down') },
          { label: 'Grado', get: (x) => x.grade || '—' },
          { label: 'Estado', get: (x) => x.status },
          { label: 'R neto', right: true, get: (x) => (x.net_R != null ? rr(x.net_R) : '—'), cls: (x) => (x.net_R > 0 ? 'up' : x.net_R < 0 ? 'down' : '') },
          { label: 'Fiable', get: (x) => (x.reliable == null ? '—' : x.reliable ? 'sí' : 'NO') }
        ], signals, { onRow: (x) => openSignal(x.signal_id), empty: 'Aún no hay señales registradas' })
      ),
      
      h('h2', { style: 'margin:18px 0 10px' }, 'Monitor del sistema'),
      h('div', { class: 'grid g3' }, 
        h('section', { class: 'card' }, 
          h('h3', {}, 'Conexión BiQuote'), 
          kv([
            ['Estado WebSocket', app.api.status, app.api.status === 'conectado' ? 'up' : 'down'],
            ['Latencia (RTT)', app.api.rtt != null ? `${app.api.rtt} ms` : '—'],
            ['Símbolos suscritos', Array.from(app.api.subs.keys()).join(', ') || '—']
          ])
        ),
        h('section', { class: 'card' }, 
          h('h3', {}, 'Estado del motor'), 
          kv([
            ['Modo', 'Papel (sin ejecución real)'],
            ['Motor', 'JavaScript (local)'],
            ['Velas', signals.length > 0 ? 'Cargadas' : 'Esperando datos']
          ])
        ),
        h('section', { class: 'card' }, 
          h('h3', {}, 'Errores recientes'), 
          h('div', { class: 'empty' }, 'Sin errores')
        )
      )
    );
  }
  
  async function load() {
    try {
      const r = await app.api.get('/api/signals', { limit: 100 });
      signals = r.signals || [];
    } catch (e) {
      signals = [];
    }
    render();
  }
  
  load();
  const timer = setInterval(load, 15000);
  
  return {
    update: render,
    onSignal: (ev) => {
      if (['TRADE_CLOSED', 'PRE_SIGNAL_CANCELLED', 'SIGNAL_CONFIRMED', 'PRE_SIGNAL'].includes(ev.event)) load();
    },
    unmount: () => clearInterval(timer)
  };
}