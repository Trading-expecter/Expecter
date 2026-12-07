import { api } from './api.js';
import { app } from './app.js';
import { h, clear, icon, utc } from './format.js';
import { Strip } from './strip.js';
import { handleSignal, prefs as alertPrefs, setEnabled, toast } from './alerts.js';
import { Runtime } from './runtime.js';
import * as dashboard from './views/dashboard.js';
import * as analyzer from './views/analyzer.js';
import * as operations from './views/operations.js';
import * as settings from './views/settings.js';

window.__qi = { api, app };

const VIEWS = {
  panel: ['Panel', 'panel', dashboard],
  analizador: ['Analizador', 'chart', analyzer],
  operaciones: ['Operaciones', 'bolt', operations],
  config: ['Config.', 'gear', settings]
};

const viewEl = document.getElementById('view');
const nav = document.getElementById('nav');
let current = null;

for (const [id, [label, ic]] of Object.entries(VIEWS)) {
  nav.append(h('a', { href: `#/${id}`, 'data-id': id }, icon(ic), h('span', {}, label)));
}

function route() {
  const [name, ...params] = (location.hash.replace(/^#\/?/, '') || 'panel').split('/');
  const id = VIEWS[name] ? name : 'panel';
  if (current && current.unmount) {
    try { current.unmount(); } catch (e) { console.error(e); }
  }
  clear(viewEl);
  try {
    current = VIEWS[id][2].mount(viewEl, params) || {};
  } catch (e) {
    console.error(e);
    current = {};
    viewEl.append(h('div', { class: 'empty' }, `Error al abrir la vista: ${e.message}`));
  }
  for (const a of nav.children) {
    if (a.dataset.id === id) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

window.addEventListener('hashchange', route);

const connEl = document.getElementById('conn');
const clockEl = document.getElementById('clock');
const strip = new Strip(api);
const alertBtn = document.getElementById('alertBtn');

function pills() {
  const ok = api.status === 'conectado';
  const P = (cls, t) => h('span', { class: `pill ${cls}` }, h('i'), t);
  connEl.replaceChildren(
    P(ok ? 'ok' : api.status === 'conectando' ? 'warn' : 'bad', `Servidor: ${ok ? 'conectado' : api.status}`),
    P(ok ? 'ok' : 'bad', `BiQuote: ${ok ? 'conectado' : 'sin conexión'}`)
  );
}

api.on('status', pills);

api.on('hello', (m) => {
  app.symbols = m.symbols || app.symbols;
  app.tfs = m.tfs || app.tfs;
  app.triggerTf = m.trigger_tf || app.triggerTf;
});

api.on('state', (m) => {
  app.state = m;
  strip.setState(m);
  pills();
  if (current && current.update) current.update(m);
});

api.on('signal', (m) => {
  handleSignal(m);
  strip.onEvent(m);
  if (current && current.onSignal) current.onSignal(m);
});

setInterval(() => {
  clockEl.textContent = `${utc(api.serverNow())} UTC`;
}, 500);

function paintAlert() {
  alertBtn.textContent = alertPrefs.enabled ? '🔔 Alertas activas' : '🔕 Alertas';
  alertBtn.setAttribute('aria-pressed', String(alertPrefs.enabled));
  alertBtn.classList.toggle('on', alertPrefs.enabled);
}

alertBtn.addEventListener('click', async () => {
  await setEnabled(!alertPrefs.enabled);
  paintAlert();
  toast(alertPrefs.enabled ? 'Alertas activadas: sonido, voz y vibración' : 'Alertas desactivadas', alertPrefs.enabled ? 'buy' : '');
});

paintAlert();
strip.start();
pills();

api.configure();
api.connect();

const runtime = new Runtime(api);
window.__qi.runtime = runtime;
runtime.start();

route();