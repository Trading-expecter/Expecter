import { CONFIG } from './config.js';
import { BiquoteStream, fetchHistory, fetchQuote, normalizeBars, quoteAgeSeconds } from './biquote.js';
import { analyzeMultiTimeframe } from './indicators.js';
import { PriceChart } from './chart.js';
import { requestAiAnalysis } from './ai.js';
import { escapeHtml, formatDateTime, formatPrice, formatTime, storageGet, storageSet } from './utils.js';

const HARDCODED_API_KEY = ['gsk_', 'isTHw4oig', 'qv1wcatr', 'KDLWGdyb', '3FYVoHbX', 'IQYVUd0j', 'xTX5pZE1', '90A'].join('');

const $ = id => document.getElementById(id);
const initialJournal = [
  { id: 'previous-demo-win', outcome: 'win', direction: 'PREVIO', time: null },
  { id: 'previous-demo-loss', outcome: 'loss', direction: 'PREVIO', time: null },
];

const state = {
  quote: null,
  quoteValid: false,
  quoteError: 'Esperando cotización de BiQuote.',
  series: {},
  openBars: {},
  analysis: null,
  activeTimeframe: 'M5',
  historyLoading: false,
  journal: storageGet(`${CONFIG.storagePrefix}:journal`, initialJournal),
  logs: [],
  aiVerdict: null
};

const chart = new PriceChart($('price-chart'));
let stream = null;
let fallbackTimer = null;
let historyTimer = null;
let freshnessTimer = null;
let lastErrorLog = '';
let lastErrorLogAt = 0;

function initSettingsButton() {
  const header = document.querySelector('.app-header');
  if (header && !$('settings-open')) {
    const btn = document.createElement('button');
    btn.id = 'settings-open';
    btn.innerHTML = '⚙';
    btn.setAttribute('aria-label', 'Configuración');
    btn.style.cssText = 'font-size: 20px; padding: 8px; margin-left: auto; margin-right: 12px; color: #94a3b8; min-height: 44px; min-width: 44px;';
    header.insertBefore(btn, header.lastElementChild);
  }
}

function log(message, type = 'info') {
  const now = Date.now();
  const key = `${type}:${message}`;
  if (key === lastErrorLog && now - lastErrorLogAt < 15000) return;
  lastErrorLog = key;
  lastErrorLogAt = now;
  state.logs.unshift({ time: now, message: String(message), type });
  state.logs = state.logs.slice(0, 50);
  console[type === 'error' ? 'error' : 'info'](`[EXPECTER ${formatTime(now)}] ${message}`);
}

function toast(message, type = 'info') {
  const node = document.createElement('div');
  node.className = `toast ${type === 'error' ? 'error' : ''}`;
  node.textContent = message;
  $('toast-region').append(node);
  setTimeout(() => node.remove(), 4200);
}

function setConnectionStatus(kind, message) {
  const dot = $('connection-dot');
  dot.className = `connection-dot ${kind === 'live' ? 'live' : kind === 'error' ? 'error' : ''}`;
  $('connection-label').textContent = kind === 'live' ? 'SIGNALR' : kind === 'error' ? 'SIN CONEXIÓN' : kind === 'reconnecting' ? 'RECONECTANDO' : 'REST';
  if (message) log(message, kind === 'error' ? 'error' : 'info');
}

function updateQuoteView() {
  const quote = state.quote;
  if (!quote) {
    $('quote-mid').textContent = '—';
    $('quote-bidask').textContent = '— / —';
    $('quote-spread').textContent = '—';
    $('quote-change').textContent = '—';
    $('quote-stale').textContent = state.quoteError;
    $('market-state').textContent = 'SIN DATOS';
    $('market-source').textContent = 'Señales bloqueadas';
    $('session-dot').className = 'session-dot error';
    return;
  }

  const age = quoteAgeSeconds(quote);
  const ageText = age < 60 ? `${Math.max(0, Math.round(age))} s` : `${Math.round(age / 60)} min`;
  $('quote-mid').textContent = formatPrice(quote.mid, 2);
  $('quote-bidask').textContent = `${formatPrice(quote.bid, 2)} / ${formatPrice(quote.ask, 2)}`;
  $('quote-spread').textContent = formatPrice(quote.spread, 2);
  $('quote-change').textContent = quote.dayDiffPercent === null ? '—' : `${quote.dayDiffPercent > 0 ? '+' : ''}${quote.dayDiffPercent.toFixed(2)}%`;
  $('quote-change').className = quote.dayDiffPercent > 0 ? 'tone-bull' : quote.dayDiffPercent < 0 ? 'tone-bear' : '';
  $('quote-stale').textContent = `Hace ${ageText}`;
  $('market-source').textContent = `${quote.source} · ${quote.marketState}`;

  const open = quote.marketState.toLowerCase() === 'open' && state.quoteValid;
  $('market-state').textContent = open ? 'ABIERTO' : quote.marketState.toLowerCase() === 'closed' ? 'CERRADO' : state.quoteValid ? 'VÁLIDO' : 'SIN DATOS';
  $('session-dot').className = `session-dot ${open ? 'live' : state.quoteValid ? '' : 'error'}`;
}

function quoteIsFresh() {
  if (!state.quote) return false;
  const age = quoteAgeSeconds(state.quote);
  return state.quoteValid && state.quote.marketState.toLowerCase() !== 'closed' && age <= CONFIG.maxQuoteAgeSeconds && age >= -15;
}

function updateChart() {
  const tf = state.activeTimeframe;
  const bars = state.series[tf] ?? [];
  const openBar = state.openBars[tf];
  const displayBars = openBar ? [...bars, openBar] : bars;
  const overlays = state.analysis?.frames?.[tf]?.overlays ?? [];
  chart.setData(displayBars, overlays, tf);
  chart.setQuote(quoteIsFresh() ? state.quote : null);
  $('chart-bars').textContent = `${bars.length}${openBar ? ' + 1' : ''} velas`;
  $('chart-summary').textContent = `${tf} · Cerradas`;
}

function renderAudit() {
  const frames = state.analysis?.frames ?? {};
  const cards = [
    { id: 'H1', title: 'H1 · DIR', value: frames.H1?.direction, description: `EMA20/50` },
    { id: 'M30', title: 'M30 · CTX', value: frames.M30?.structure?.direction || frames.M30?.direction, description: frames.M30?.structure?.event || 'Estructura' },
    { id: 'M15', title: 'M15 · ZONA', value: frames.M15?.fvgs?.at(-1)?.direction ?? 'SIN FVG', description: frames.M15?.sweeps?.length ? 'Barrido' : 'Sin barrido' },
    { id: 'M5', title: 'M5 · CONF', value: frames.M5?.structure?.direction || frames.M5?.direction, description: frames.M5?.structure?.event || 'Estructura' },
  ];
  $('audit-grid').innerHTML = cards.map(card => {
    const value = card.value ?? '—';
    const tone = value === 'BULLISH' ? 'tone-bull' : value === 'BEARISH' ? 'tone-bear' : '';
    return `<div class="audit-card"><span>${card.title}</span><strong class="${tone}">${escapeHtml(value)}</strong><small>${escapeHtml(card.description)}</small></div>`;
  }).join('');

  const checks = state.analysis?.checks ?? [];
  $('checks-list').innerHTML = checks.length ? checks.map(check => `
    <div class="check-item ${check.ok ? 'ok' : ''}"><span class="check-icon">${check.ok ? '✓' : '×'}</span><span>${escapeHtml(check.name)}</span></div>
  `).join('') : '<span class="empty-line">Esperando velas válidas.</span>';
}

function renderDecision() {
  const analysis = state.analysis;
  const valid = quoteIsFresh();
  const setup = analysis?.setup;
  const root = $('decision-state');
  const indicator = $('decision-indicator');
  $('ai-analyze').disabled = !valid || !analysis?.frames || Object.values(analysis.frames).some(frame => !frame.ready);

  let aiBadge = '';
  if (state.aiVerdict) {
    const color = state.aiVerdict === 'APPROVE' ? 'tone-bull' : state.aiVerdict === 'REJECT' ? 'tone-bear' : 'tone-neutral';
    aiBadge = `<div style="margin-top:8px; font-size:11px; font-weight:700;" class="${color}">IA: ${state.aiVerdict}</div>`;
  }

  if (!valid) {
    root.className = 'decision-state';
    root.innerHTML = `<span class="state-icon">!</span><strong>SIN DATOS</strong><small>Se bloquean las señales hasta recibir XAUUSD vigente.</small>${aiBadge}`;
    indicator.className = 'decision-indicator no';
    $('decision-reason').textContent = state.quoteError || 'La cotización no supera la validación de frescura.';
    $('setup-levels').innerHTML = ['ENTRADA', 'STOP', 'TARGET', 'R:R'].map(label => `<div><span>${label}</span><strong>—</strong></div>`).join('');
    return;
  }

  if (setup) {
    const long = setup.direction === 'BULLISH';
    const isRejected = state.aiVerdict === 'REJECT';
    
    root.className = `decision-state ${long ? 'trade-long' : 'trade-short'}`;
    if (isRejected) root.style.opacity = '0.5';
    else root.style.opacity = '1';
    
    root.innerHTML = `<span class="state-icon">${long ? '↗' : '↘'}</span><strong class="${long ? 'tone-bull' : 'tone-bear'}">${long ? 'LONG' : 'SHORT'}</strong><small>${isRejected ? 'Vetado por la IA' : 'Confluencias confirmadas.'}</small>${aiBadge}`;
    indicator.className = isRejected ? 'decision-indicator no' : 'decision-indicator ok';
    $('decision-reason').textContent = analysis.reason;
    $('setup-levels').innerHTML = [
      ['ENTRADA', setup.entry], ['STOP', setup.stop], ['TARGET', setup.target], ['R:R', `${setup.rr.toFixed(2)}:1`],
    ].map(([label, value]) => `<div><span>${label}</span><strong>${typeof value === 'number' ? formatPrice(value) : value}</strong></div>`).join('');
  } else {
    root.className = 'decision-state';
    root.style.opacity = '1';
    root.innerHTML = `<span class="state-icon">Ⅱ</span><strong>NO TRADE</strong><small>El sistema espera confluencias.</small>${aiBadge}`;
    indicator.className = 'decision-indicator no';
    $('decision-reason').textContent = analysis?.reason ?? 'Esperando análisis.';
    $('setup-levels').innerHTML = ['ENTRADA', 'STOP', 'TARGET', 'R:R'].map(label => `<div><span>${label}</span><strong>—</strong></div>`).join('');
  }
}

function renderStructures() {
  const frames = state.analysis?.frames ?? {};
  const items = [];
  for (const id of ['H1', 'M30', 'M15', 'M5']) {
    const frame = frames[id];
    if (!frame?.ready) continue;
    if (frame.structure?.event) items.push({ label: `${frame.structure.event} ${id}`, detail: frame.structure.direction, price: frame.structure.level?.price });
    const fvg = frame.fvgs?.at(-1);
    if (fvg) items.push({ label: `FVG ${id}`, detail: fvg.direction, price: `${formatPrice(fvg.bottom)} – ${formatPrice(fvg.top)}` });
    const sweep = frame.sweeps?.at(-1);
    if (sweep) items.push({ label: `SWEEP ${id}`, detail: sweep.direction, price: sweep.level });
    if (frame.ob) items.push({ label: `OB ${id}`, detail: frame.ob.direction, price: `${formatPrice(frame.ob.bottom)} – ${formatPrice(frame.ob.top)}` });
  }
  $('structure-list').innerHTML = items.length ? items.slice(0, 10).map(item => {
    const directionClass = item.detail === 'BULLISH' ? 'tone-bull' : item.detail === 'BEARISH' ? 'tone-bear' : '';
    return `<div class="structure-item"><div><strong>${escapeHtml(item.label)}</strong><br><span class="${directionClass}">${escapeHtml(item.detail)}</span></div><small>${escapeHtml(item.price ?? '—')}</small></div>`;
  }).join('') : '<span class="empty-line">Sin estructuras verificadas.</span>';
}

function recalculate() {
  const bars = Object.fromEntries(Object.entries(state.series));
  const quote = quoteIsFresh() ? state.quote : null;
  state.analysis = analyzeMultiTimeframe(bars, quote);
  renderAudit();
  renderDecision();
  renderStructures();
  updateChart();
}

function applyTickToOpenBars(quote) {
  for (const timeframe of CONFIG.timeframes) {
    const openBar = state.openBars[timeframe.id];
    const bucket = Math.floor(quote.timestamp / timeframe.ms) * timeframe.ms;
    if (!openBar || openBar.openTime !== bucket) continue;
    state.openBars[timeframe.id] = {
      ...openBar,
      high: Math.max(openBar.high, quote.mid),
      low: Math.min(openBar.low, quote.mid),
      close: quote.mid,
    };
  }
}

function updateQuote(quote) {
  state.quote = quote;
  applyTickToOpenBars(quote);
  state.quoteValid = true;
  state.quoteError = '';
  $('last-update').textContent = `Tick ${formatTime(quote.timestamp)}`;
  updateQuoteView();
  recalculate();
}

function invalidateQuote(message) {
  state.quoteError = message;
  if (!state.quote || !quoteIsFresh()) state.quoteValid = false;
  updateQuoteView();
  recalculate();
}

async function pollQuote() {
  try {
    const quote = await fetchQuote();
    updateQuote(quote);
  } catch (error) {
    invalidateQuote(error.message);
    log(`Respaldo REST: ${error.message}`, 'error');
    if (error.status === 404) setConnectionStatus('fallback', 'BiQuote sin cotización reciente.');
  }
}

function updateCandle(candle) {
  const timeframe = CONFIG.timeframes.find(item => item.interval === candle.interval);
  if (!timeframe || String(candle.symbol ?? '').toUpperCase() !== CONFIG.symbol) return;
  const normalized = normalizeBars({ bars: [{ ...candle, isOpen: false }] }, timeframe.interval).closedBars[0];
  if (!normalized) return;
  const bars = state.series[timeframe.id] ?? [];
  const map = new Map(bars.map(bar => [bar.openTime, bar]));
  map.set(normalized.openTime, normalized);
  state.series[timeframe.id] = [...map.values()].sort((a, b) => a.openTime - b.openTime).slice(-timeframe.limit);
  if (state.openBars[timeframe.id]?.openTime === normalized.openTime) state.openBars[timeframe.id] = null;
  recalculate();
}

async function refreshHistory(showToast = false) {
  if (state.historyLoading) return;
  state.historyLoading = true;
  const results = await Promise.all(CONFIG.timeframes.map(async timeframe => {
    try {
      const data = await fetchHistory(timeframe);
      return { id: timeframe.id, data, error: null };
    } catch (error) {
      return { id: timeframe.id, data: null, error };
    }
  }));
  let ok = 0;
  const errors = [];
  for (const result of results) {
    if (result.data) {
      state.series[result.id] = result.data.closedBars;
      state.openBars[result.id] = result.data.openBar;
      ok += 1;
    } else {
      errors.push(`${result.id}: ${result.error.message}`);
      log(`Historial ${result.id}: ${result.error.message}`, 'error');
    }
  }
  state.historyLoading = false;
  recalculate();
  if (showToast) toast(ok === 4 ? 'Historial actualizado.' : `Parcial: ${ok}/4`, ok === 4 ? 'info' : 'error');
  if (ok === 4) log('Historial H1/M30/M15/M5 sincronizado.');
  return { ok, errors };
}

function renderJournal() {
  const journal = Array.isArray(state.journal) ? state.journal : [];
  const wins = journal.filter(item => item.outcome === 'win').length;
  const losses = journal.filter(item => item.outcome === 'loss').length;
  const total = wins + losses;
  $('win-rate').textContent = total ? `${Math.round((wins / total) * 100)}%` : '0%';
  $('wins-count').textContent = `${wins} ganadas`;
  $('losses-count').textContent = `${losses} perdidas`;
  $('journal-list').innerHTML = journal.length ? journal.slice(0, 12).map(item => `
    <div class="journal-row"><span>${escapeHtml(item.direction)} · ${escapeHtml(item.time ? formatDateTime(item.time) : 'historial')}</span><strong class="${item.outcome === 'win' ? 'tone-bull' : 'tone-bear'}">${item.outcome === 'win' ? 'GANADA' : 'PERDIDA'}</strong></div>
  `).join('') : '<span class="empty-line">Todavía no hay resultados.</span>';
}

function recordOutcome(outcome) {
  const direction = state.analysis?.setup?.direction ?? state.analysis?.direction ?? 'NEUTRAL';
  state.journal.unshift({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, outcome, direction, time: Date.now() });
  state.journal = state.journal.slice(0, 200);
  storageSet(`${CONFIG.storagePrefix}:journal`, state.journal);
  renderJournal();
  toast(outcome === 'win' ? 'Guardado: GANADA' : 'Guardado: PERDIDA');
}

function openSettings() {
  $('openrouter-key').value = HARDCODED_API_KEY || localStorage.getItem(`${CONFIG.storagePrefix}:openrouterKey`) || '';
  $('ai-model').value = localStorage.getItem(`${CONFIG.storagePrefix}:aiModel`) ?? CONFIG.defaultAiModel;
  $('settings-status').textContent = '';
  $('settings-dialog').showModal();
}

function saveSettings() {
  const key = $('openrouter-key').value.trim();
  const model = $('ai-model').value.trim() || CONFIG.defaultAiModel;
  if (key) localStorage.setItem(`${CONFIG.storagePrefix}:openrouterKey`, key);
  else localStorage.removeItem(`${CONFIG.storagePrefix}:openrouterKey`);
  localStorage.setItem(`${CONFIG.storagePrefix}:aiModel`, model);
  $('settings-status').textContent = 'Guardado.';
  toast('Configuración guardada.');
  setTimeout(() => $('settings-dialog').close(), 650);
}

async function runAi() {
  if (!quoteIsFresh()) {
    toast('Bloqueado: no hay cotización vigente.', 'error');
    return;
  }
  const apiKey = HARDCODED_API_KEY.trim() || localStorage.getItem(`${CONFIG.storagePrefix}:openrouterKey`) || '';
  const model = localStorage.getItem(`${CONFIG.storagePrefix}:aiModel`) ?? CONFIG.defaultAiModel;
  if (!apiKey) {
    openSettings();
    toast('Pega tu clave de Groq.');
    return;
  }
  
  const button = $('ai-analyze');
  button.disabled = true;
  button.textContent = 'Auditando…';
  $('ai-content').innerHTML = '<div class="ai-placeholder"><span class="ai-spark">✦</span><div><strong>Auditando setup…</strong><p>La IA está evaluando el contexto y el riesgo de la señal.</p></div></div>';
  
  try {
    const result = await requestAiAnalysis({ apiKey, model, quote: state.quote, analysis: state.analysis });
    
    state.aiVerdict = result.verdict;
    chart.setHighlights(result.highlightIds);
    
    const risks = result.risks.length ? `<ul>${result.risks.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : '';
    const tags = result.highlightIds.length ? result.highlightIds.map(id => `<span class="ai-tag">${escapeHtml(id.split('-').slice(0, 3).join(' '))}</span>`).join('') : '<span class="ai-tag">Sin marcas</span>';
    const verdictColor = result.verdict === 'APPROVE' ? 'tone-bull' : result.verdict === 'REJECT' ? 'tone-bear' : 'tone-neutral';
    
    $('ai-content').innerHTML = `
      <div class="ai-result">
        <h3 class="${verdictColor}">VEREDICTO: ${escapeHtml(result.verdict)}</h3>
        <h4>${escapeHtml(result.headline)} · ${escapeHtml(result.bias)}</h4>
        <p>${escapeHtml(result.summary)}</p>
        ${risks}
        <div class="ai-tags">${tags}</div>
      </div>`;
      
    renderDecision();
    log(`Auditoría IA completada: ${result.verdict}`);
    
  } catch (error) {
    $('ai-content').innerHTML = `<div class="ai-placeholder"><span class="ai-spark">!</span><div><strong>Error</strong><p>${escapeHtml(error.message)}</p></div></div>`;
    toast(error.message, 'error');
    log(`IA: ${error.message}`, 'error');
  } finally {
    button.textContent = '✦ Analizar';
    button.disabled = !quoteIsFresh() || Object.values(state.analysis?.frames ?? {}).some(frame => !frame.ready);
  }
}

function bindMobileNav() {
  const navBtns = document.querySelectorAll('.nav-btn');
  const views = document.querySelectorAll('.view');
  navBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      navBtns.forEach(b => b.classList.remove('active'));
      views.forEach(v => v.classList.remove('active'));
      btn.classList.add('active');
      $(`view-${btn.dataset.view}`).classList.add('active');
    });
  });
}

function bindEvents() {
  initSettingsButton();
  bindMobileNav();
  
  $('settings-open').addEventListener('click', openSettings);
  $('settings-cancel').addEventListener('click', () => $('settings-dialog').close());
  $('settings-save').addEventListener('click', saveSettings);
  $('ai-analyze').addEventListener('click', runAi);
  
  document.querySelectorAll('[data-timeframe]').forEach(button => {
    button.addEventListener('click', () => {
      state.activeTimeframe = button.dataset.timeframe;
      document.querySelectorAll('[data-timeframe]').forEach(item => {
        item.classList.toggle('active', item === button);
        item.setAttribute('aria-pressed', item === button ? 'true' : 'false');
      });
      chart.setHighlights([]);
      updateChart();
    });
  });
  
  document.querySelectorAll('[data-outcome]').forEach(button => {
    button.addEventListener('click', () => recordOutcome(button.dataset.outcome));
  });
  
  $('journal-clear').addEventListener('click', () => {
    if (!state.journal.length) return;
    if (!confirm('¿Borrar todos los resultados?')) return;
    state.journal = [];
    storageSet(`${CONFIG.storagePrefix}:journal`, state.journal);
    renderJournal();
    toast('Registro borrado.');
  });
  
  $('settings-dialog').addEventListener('click', event => {
    if (event.target === $('settings-dialog')) $('settings-dialog').close();
  });
}

async function start() {
  const storedModel = localStorage.getItem(`${CONFIG.storagePrefix}:aiModel`);
  if (storedModel && storedModel.includes('openrouter')) {
    localStorage.setItem(`${CONFIG.storagePrefix}:aiModel`, CONFIG.defaultAiModel);
  }
  
  bindEvents();
  renderJournal();
  setConnectionStatus('fallback', 'Iniciando conexión...');
  await Promise.all([refreshHistory(false), pollQuote()]);
  
  stream = new BiquoteStream({
    onTick: quote => updateQuote(quote),
    onCandle: candle => updateCandle(candle),
    onStatus: (kind, message) => setConnectionStatus(kind, message),
    onLog: message => log(message, 'error'),
  });
  
  await stream.start();
  fallbackTimer = setInterval(pollQuote, CONFIG.restFallbackMs);
  historyTimer = setInterval(() => refreshHistory(false), CONFIG.historyRefreshMs);
  freshnessTimer = setInterval(() => {
    if (state.quote && quoteIsFresh()) {
      const age = quoteAgeSeconds(state.quote);
      if (age > 30) $('quote-stale').textContent = `Hace ${Math.round(age)} s`;
    } else if (state.quoteValid) {
      state.quoteValid = false;
      state.quoteError = 'Cotización vencida. Señales bloqueadas.';
      updateQuoteView();
      recalculate();
      log(state.quoteError, 'error');
    }
  }, 1000);
}

window.addEventListener('beforeunload', () => {
  clearInterval(fallbackTimer);
  clearInterval(historyTimer);
  clearInterval(freshnessTimer);
  stream?.stop();
  chart.destroy();
});

start().catch(error => {
  setConnectionStatus('error', `Error: ${error.message}`);
  toast(`Error de inicio: ${error.message}`, 'error');
});