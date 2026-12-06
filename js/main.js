import { api, loadConn } from './api.js';
import { app } from './app.js';
import { h, clear, icon, utc } from './format.js';
import { Strip } from './strip.js';
import { handleSignal, prefs as alertPrefs, setEnabled, toast } from './alerts.js';
import * as dashboard from './views/dashboard.js';
import * as analyzer from './views/analyzer.js';
import * as signals from './views/signals.js';
import * as journal from './views/journal.js';
import * as monitor from './views/monitor.js';
import * as settings from './views/settings.js';

window.__qi = { api, app };   // gancho de depuración (consola del navegador y pruebas)
const VIEWS = { panel: ['Panel', 'panel', dashboard], analizador: ['Analizador', 'chart', analyzer], senales: ['Señales', 'bolt', signals], bitacora: ['Bitácora', 'book', journal], monitor: ['Monitor', 'pulse', monitor], config: ['Config.', 'gear', settings] };
const viewEl = document.getElementById('view'); const nav = document.getElementById('nav'); let current = null; let currentName = '';

for (const [id, [label, ic]] of Object.entries(VIEWS)) nav.append(h('a', { href: `#/${id}`, 'data-id': id }, icon(ic), h('span', {}, label)));
function route() {
  const [name, ...params] = (location.hash.replace(/^#\/?/, '') || 'panel').split('/'); const id = VIEWS[name] ? name : 'panel';
  if (current && current.unmount) { try { current.unmount(); } catch (e) { console.error(e); } }
  clear(viewEl); currentName = id;
  try { current = VIEWS[id][2].mount(viewEl, params) || {}; } catch (e) { console.error(e); current = {}; viewEl.append(h('div', { class: 'empty' }, `Error al abrir la vista: ${e.message}`)); }
  for (const a of nav.children) a.toggleAttribute('aria-current', a.dataset.id === id), a.dataset.id === id ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
}
window.addEventListener('hashchange', route);

// --- conexión y barra superior ---------------------------------------------------------------------------------------------------
const connEl = document.getElementById('conn'); const clockEl = document.getElementById('clock'); const strip = new Strip(api); const alertBtn = document.getElementById('alertBtn');
function pills() {
  const st = app.state; const f = (st && st.feed) || {}; const ok = api.status === 'conectado';
  const q = st ? Object.values(st.instruments).map((i) => (i.quality || {}).status) : []; const good = q.filter((x) => x === 'OK').length;
  const P = (cls, t) => h('span', { class: `pill ${cls}` }, h('i'), t);
  connEl.replaceChildren(P(ok ? 'ok' : api.status === 'conectando' ? 'warn' : 'bad', `Servidor: ${ok ? 'conectado' : api.status}`),
    P(f.signalr === 'connected' ? 'ok' : f.polling ? 'warn' : 'bad', `BiQuote: ${f.signalr === 'connected' ? 'SignalR' : f.polling ? 'REST (respaldo)' : 'sin conexión'}`), st ? P(good === q.length && q.length ? 'ok' : good ? 'warn' : 'bad', `Datos OK: ${good}/${q.length}`) : null);
}
api.on('status', pills);
api.on('hello', (m) => { app.symbols = m.symbols || app.symbols; app.tfs = m.tfs || app.tfs; app.triggerTf = m.trigger_tf || app.triggerTf; });
api.on('state', (m) => { app.state = m; strip.setState(m); pills(); if (current && current.update) current.update(m); });
api.on('signal', (m) => { handleSignal(m); strip.onEvent(m); if (current && current.onSignal) current.onSignal(m); });
setInterval(() => { clockEl.textContent = api.status === 'conectado' ? `${utc(api.serverNow())} UTC` : '--:--:-- UTC'; }, 500);
function paintAlert() { alertBtn.textContent = alertPrefs.enabled ? '🔔 Alertas activas' : '🔕 Alertas'; alertBtn.setAttribute('aria-pressed', String(alertPrefs.enabled)); alertBtn.classList.toggle('on', alertPrefs.enabled); }
alertBtn.addEventListener('click', async () => { await setEnabled(!alertPrefs.enabled); paintAlert(); toast(alertPrefs.enabled ? 'Alertas activadas: sonido, voz y vibración' : 'Alertas desactivadas', alertPrefs.enabled ? 'buy' : ''); });
paintAlert(); strip.start(); pills();

const c = loadConn(); api.configure(c);
const needsUrl = !c.url && /github\.io$/i.test(location.hostname);
if (needsUrl) { location.hash = '#/config'; toast('Configure la URL de su backend para empezar', 'warn', 12000); }
route();
if (!needsUrl) api.connect();
