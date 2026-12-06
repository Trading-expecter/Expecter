import { h, kv, dt } from '../format.js';
import { app } from '../app.js';
import { api, loadConn, saveConn } from '../api.js';
import { prefs, savePrefs, setEnabled, play, speak, toast, keepAwake } from '../alerts.js';

const EDIT = [['timing.entry_lead_s', 'Aviso de entrada: segundos antes del cierre de la vela', 1, 120], ['timing.exit_lead_s', 'Aviso de cierre: segundos antes de la salida por tiempo', 1, 120], ['timing.hold_bars', 'Duración de la operación (velas de la TF disparadora)', 1, 100],
  ['timing.entry_window_s', 'Tiempo útil para entrar tras confirmar (s)', 5, 300], ['decision.min_rr', 'R:R neto mínimo', 0.5, 10], ['decision.max_cost_R', 'Coste máximo permitido (en R)', 0.01, 2], ['decision.grade_b', 'Umbral grado B (puntuación)', 0.3, 1], ['decision.grade_a', 'Umbral grado A (puntuación)', 0.3, 1],
  ['risk.equity', 'Capital virtual', 100, 1e9], ['risk.risk_pct', 'Riesgo por operación (%)', 0.01, 5], ['risk.max_daily_loss_R', 'Pérdida diaria máxima (R)', 0.5, 50]];
const get = (o, path) => path.split('.').reduce((a, k) => (a == null ? a : a[k]), o);

export function mount(root) {
  const conn = loadConn(); const msg = h('div', { class: 'note', hidden: true }); const url = h('input', { type: 'text', value: conn.url || '', placeholder: 'https://su-backend.example.com  (vacío = este mismo servidor)', autocomplete: 'off', spellcheck: 'false' });
  const tok = h('input', { type: 'password', value: conn.token || '', placeholder: 'Token (QI_API_TOKEN del servidor)', autocomplete: 'off' });
  const say = (t, ok) => { msg.hidden = false; msg.textContent = t; msg.style.borderLeftColor = ok ? 'var(--bull)' : 'var(--bear)'; };
  const connect = h('section', { class: 'card' }, h('h3', {}, 'Conexión con el backend'),
    h('p', { class: 'expl' }, 'La web (GitHub Pages) solo muestra resultados. Los cálculos, el almacenamiento y la conexión con BiQuote ocurren en su servidor. BiQuote no requiere clave; el token protege SU servidor.'),
    h('div', { class: 'form' }, h('label', {}, 'URL del backend (HTTPS si la web está en GitHub Pages)', url), h('label', {}, 'Token', tok), msg,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => { saveConn({ url: url.value.trim(), token: tok.value.trim() }); api.configure({ url: url.value, token: tok.value }); api.connect(); say('Guardado. Conectando…', true); } }, 'Guardar y conectar'),
        h('button', { class: 'btn', onclick: async () => { api.configure({ url: url.value, token: tok.value }); try { const hl = await api.get('/api/health'); await api.get('/api/state'); say(`Conexión correcta · versión ${hl.version} · ${hl.mode}`, true); } catch (e) { say(`Falló: ${e.message}`, false); } } }, 'Probar conexión'))));
  const chk = (k, label) => h('label', { class: 'row', style: 'color:var(--text)' }, h('input', { type: 'checkbox', checked: !!prefs[k], onchange: async (e) => { prefs[k] = e.target.checked; savePrefs(); if (k === 'wake') await keepAwake(prefs.enabled && e.target.checked); } }), label);
  const alerts = h('section', { class: 'card' }, h('h3', {}, 'Alertas en este dispositivo'), h('p', { class: 'expl' }, 'Pulse «Alertas» arriba para activarlas (el navegador exige un toque para permitir sonido). En Android mantenga la pantalla encendida y la pestaña abierta: el sistema puede pausar páginas en segundo plano.'),
    h('div', { class: 'form' }, chk('sound', 'Sonido'), chk('voice', 'Voz en español («Prepárate, compra oro en diez segundos»)'), chk('vibrate', 'Vibración'), chk('notify', 'Notificaciones del sistema (cuando la pestaña está oculta)'), chk('wake', 'Mantener la pantalla encendida'),
      h('div', { class: 'row' }, ['PRE_SIGNAL', 'SIGNAL_CONFIRMED', 'EXIT_WARNING'].map((e, i) => h('button', { class: 'btn', onclick: () => { play(e); speak(['Prepárate. Compra oro en diez segundos.', 'Confirmada. Compra oro ahora.', 'Cierra oro en diez segundos.'][i]); } }, ['Probar pre-señal', 'Probar confirmación', 'Probar aviso de cierre'][i])))));
  const eng = h('section', { class: 'card' }, h('h3', {}, 'Parámetros del motor (servidor)'), h('div', { class: 'empty' }, 'Conecte con el servidor para editar.'));
  async function loadCfg() {
    try {
      const c = await api.get('/api/config'); const inputs = {};
      const rows = EDIT.map(([k, label, lo, hi]) => { inputs[k] = h('input', { type: 'number', step: 'any', min: lo, max: hi, value: get(c.config, k) }); return h('label', {}, label, inputs[k]); });
      const gradeSel = h('select', {}, ['B', 'A'].map((g) => h('option', { value: g, selected: get(c.config, 'decision.min_grade') === g }, `Grado mínimo ${g}`)));
      const polSel = h('select', {}, [['warn', 'Calendario desconocido: avisar'], ['block', 'Calendario desconocido: bloquear']].map(([v, l]) => h('option', { value: v, selected: get(c.config, 'news.unknown_policy') === v }, l)));
      eng.replaceChildren(h('h3', {}, 'Parámetros del motor (servidor)'), h('div', { class: 'form' }, ...rows, gradeSel, polSel, h('div', { class: 'note' }, 'Cada cambio queda versionado y es reversible. Los pesos del modelo no se cambian solos: solo se calibran con validación fuera de muestra.'),
        h('button', { class: 'btn primary', onclick: async () => { const patch = {}; for (const [k] of EDIT) { const v = parseFloat(inputs[k].value); if (Number.isFinite(v) && v !== get(c.config, k)) patch[k] = v; } if (gradeSel.value !== get(c.config, 'decision.min_grade')) patch['decision.min_grade'] = gradeSel.value; if (polSel.value !== get(c.config, 'news.unknown_policy')) patch['news.unknown_policy'] = polSel.value;
          if (!Object.keys(patch).length) { toast('Sin cambios'); return; } try { const r = await api.post('/api/config', { patch, note: 'desde la web' }); toast(`Aplicado (versión ${r.version})`, 'buy'); loadCfg(); } catch (e) { toast(e.message, 'sell'); } } }, 'Aplicar cambios')),
        h('h3', { style: 'margin-top:16px' }, 'Versiones'), h('ul', { class: 'list' }, c.versions.slice(0, 8).map((v) => h('li', {}, `v${v.version} · ${dt(v.ts)} UTC · ${v.hash} · ${v.note}`, ' ', h('button', { class: 'btn', style: 'min-height:28px;padding:2px 9px', onclick: async () => { try { await api.post('/api/config/rollback', { version: v.version }); toast(`Revertido a v${v.version}`, 'buy'); loadCfg(); } catch (e) { toast(e.message, 'sell'); } } }, 'Revertir')))));
    } catch (e) { eng.replaceChildren(h('h3', {}, 'Parámetros del motor (servidor)'), h('div', { class: 'empty' }, e.message)); }
  }
  root.append(h('div', { class: 'grid g2' }, connect, alerts), h('div', { style: 'margin-top:12px' }, eng)); if (api.base) loadCfg();
  const off = api.on('status', (s) => { if (s.status === 'conectado') loadCfg(); });
  return { unmount: off };
}
