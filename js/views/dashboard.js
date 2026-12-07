import { h, SYMBOLS, TF_LABEL, fp, nf, pct, pctu, rr, kv, badge, utc, trendText, dt } from '../format.js';
import { app, STATUS_ES, STATUS_CLS } from '../app.js';

const REG_ES = { 
  tendencia_alcista: 'Tendencia alcista', tendencia_bajista: 'Tendencia bajista', lateral: 'Lateral', 
  alta_volatilidad: 'Alta volatilidad', baja_volatilidad: 'Baja volatilidad',
  expansion: 'Expansión', compresion: 'Compresión', mercado_irregular: 'Mercado irregular', 
  liquidez_reducida: 'Liquidez reducida', cambio_de_regimen: 'Cambio de régimen', 
  condiciones_inestables: 'Condiciones inestables', datos_insuficientes: 'Datos insuficientes' 
};

function card(sym) {
  const r = {};
  const el = h('article', { 
    class: 'card inst', 
    tabindex: 0, 
    role: 'link', 
    'aria-label': `Abrir análisis de ${sym}`, 
    onclick: () => app.go(`analizador/${sym}`), 
    onkeydown: (e) => { if (e.key === 'Enter') app.go(`analizador/${sym}`); } 
  },
    h('div', { class: 'top' }, 
      h('div', {}, 
        h('div', { class: 'sym mono' }, sym), 
        h('div', { class: 'muted', style: 'font-size:12px' }, SYMBOLS[sym].name)
      ),
      h('div', { style: 'text-align:right' }, 
        (r.px = h('div', { class: 'px mono' }, '—')), 
        (r.chg = h('div', { class: 'mono', style: 'font-size:12.5px' }, '—'))
      )
    ),
    h('div', { class: 'row', style: 'justify-content:space-between' }, 
      (r.status = h('span', { class: 'pill' }, h('i'), 'sin datos')), 
      (r.dec = h('span', { class: 'badge none' }, '—'))
    ),
    (r.kv = h('div', {})), 
    (r.reg = h('div', { class: 'row', style: 'gap:5px' })), 
    (r.expl = h('div', { class: 'expl' }, ''))
  );
  return { el, r };
}

export function mount(root) {
  const cards = {}; 
  const grid = h('div', { class: 'grid g4' });
  
  for (const s of app.symbols) { 
    cards[s] = card(s); 
    grid.append(cards[s].el); 
  }
  
  const extra = h('div', { class: 'grid g3', style: 'margin-top:12px' });
  const acc = h('section', { class: 'card' }), sig = h('section', { class: 'card' }), news = h('section', { class: 'card' });
  extra.append(sig, acc, news);
  
  const loading = h('div', { class: 'note', hidden: true, style: 'border-left-color:var(--info)' }, 'Cargando histórico y verificando los símbolos en BiQuote… (el panel se completa solo)');
  
  root.append(
    loading, 
    h('div', { class: 'note' }, 'Modo papel: la plataforma no ejecuta órdenes reales. Los pesos del modelo aún no están calibrados; una señal es una hipótesis auditable, no una garantía.'), 
    grid, 
    extra
  );
  
  const prev = {};
  
  function update(st) {
    loading.hidden = st.ready !== false;
    
    for (const s of app.symbols) {
      const i = (st.instruments || {})[s]; 
      if (!i) continue; 
      const c = cards[s].r;
      
      c.px.textContent = fp(i.price, s); 
      c.chg.textContent = pct(i.change_pct); 
      c.chg.className = `mono ${i.change_pct > 0 ? 'up' : i.change_pct < 0 ? 'down' : 'muted'}`;
      
      if (prev[s] != null && i.price != null && i.price !== prev[s]) c.px.style.color = i.price > prev[s] ? 'var(--bull)' : 'var(--bear)'; 
      prev[s] = i.price;
      
      const q = i.quality || {}; 
      c.status.className = `pill ${STATUS_CLS[q.status] || ''}`; 
      c.status.lastChild.textContent = ` ${(i.status && i.status.verified === false) ? 'Símbolo no disponible' : STATUS_ES[q.status] || 'sin datos'}`;
      
      const d = i.decision; 
      c.dec.replaceWith(c.dec = h('span', { class: `badge ${d && d.action === 'COMPRA' ? 'buy' : d && d.action === 'VENTA' ? 'sell' : 'none'}` }, d ? d.action : '—'));
      
      const age = i.tick_ts ? Math.max(0, app.api.serverNow() - i.tick_ts) : null;
      
      c.kv.replaceChildren(kv([
        ['Bid / Ask', `${fp(i.bid, s)} / ${fp(i.ask, s)}`], 
        ['Spread', i.spread != null ? fp(i.spread, s) : null],
        ['Volatilidad (ATR)', i.atr != null ? `${fp(i.atr, s)} · ${nf(i.atr_pct, 3)}% · ${(i.vol && i.vol.state) || '—'}` : '—'],
        ['Tendencia externa', i.trend_external != null ? trendText(i.trend_external) : '—', i.trend_external > 0 ? 'up' : i.trend_external < 0 ? 'down' : ''], 
        ['Temporalidad', TF_LABEL[i.tf] || i.tf],
        ['Última actualización', age != null ? `hace ${age < 10 ? age.toFixed(1) : Math.round(age)} s · ${i.source || ''}` : '—', age != null && age > 15 ? 'warn' : ''],
        ['Análisis', i.analysis_ready ? 'listo' : 'esperando velas', i.analysis_ready ? 'up' : 'warn']
      ]));
      
      c.reg.replaceChildren(...((i.regime || []).map((l) => h('span', { class: `badge ${/alcista/.test(l) ? 'buy' : /bajista/.test(l) ? 'sell' : /irregular|inestables|extrema|liquidez/.test(l) ? 'warn' : 'info'}` }, REG_ES[l] || l))));
      
      c.expl.textContent = d ? (d.action === 'NO OPERAR' ? ((i.blockers && i.blockers.length ? i.blockers.join(' · ') : d.stage ? `etapa: ${d.stage.replaceAll('_', ' ')}` : '')) : d.explanation) : '';
    }
    
    const a = st.account || {};
    acc.replaceChildren(h('h3', {}, 'Cuenta virtual'), kv([
      ['Capital', nf(a.equity, 2)], 
      ['Drawdown', pctu(a.drawdown_pct)], 
      ['Resultado de hoy', rr(a.daily_R), a.daily_R > 0 ? 'up' : a.daily_R < 0 ? 'down' : ''],
      ['Riesgo abierto', pctu(a.open_risk_pct)], 
      ['Límite diario', `−${a.max_daily_loss_R || 3}R`], 
      ['Modo', a.mode || 'papel']
    ]));
    
    const act = st.signals || [];
    sig.replaceChildren(
      h('h3', {}, 'Señales activas', h('a', { href: '#/operaciones' }, 'ver todas')), 
      act.length ? h('ul', { class: 'list' }, act.map((s) => h('li', { class: s.state === 'pre' ? 'wn' : s.direction > 0 ? 'ok' : 'no' },
        h('b', {}, `${s.direction > 0 ? 'COMPRA' : 'VENTA'} ${s.symbol}`), 
        ` · ${s.state === 'pre' ? 'pre-señal (provisional)' : 'abierta'} · grado ${s.grade || '—'}`))
      ) : h('div', { class: 'empty' }, 'Sin señales activas')
    );
  }
  
  async function loadNews() {
    try {
      const r = await app.api.get('/api/calendar');
      const now = app.api.serverNow(); 
      const ev = (r.events || []).filter((e) => e.importance === 'high' && new Date(e.time).getTime()/1000 > now - 600).slice(0, 5);
      
      news.replaceChildren(
        h('h3', {}, 'Próximas noticias de alto impacto'), 
        !r.loaded ? h('div', { class: 'empty' }, 'Calendario no disponible') : 
        ev.length ? h('ul', { class: 'list' }, ev.map((e) => h('li', { class: 'wn' }, 
          h('b', {}, `${e.currency} · ${e.name}`), 
          h('div', { class: 'muted' }, `${dt(new Date(e.time).getTime()/1000)} UTC`)))) : 
        h('div', { class: 'empty' }, 'Sin eventos de alto impacto próximos')
      );
    } catch (e) { 
      news.replaceChildren(h('h3', {}, 'Noticias'), h('div', { class: 'empty' }, e.message)); 
    }
  }
  
  loadNews(); 
  const t = setInterval(loadNews, 60000);
  
  if (app.state) update(app.state);
  
  return { update, unmount: () => clearInterval(t) };
}