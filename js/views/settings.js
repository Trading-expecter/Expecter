import { h, kv } from '../format.js';
import { app } from '../app.js';
import { prefs, savePrefs, setEnabled, play, speak, toast, keepAwake } from '../alerts.js';

export function mount(root) {
  const chk = (k, label) => h('label', { class: 'row', style: 'color:var(--text)' }, 
    h('input', { type: 'checkbox', checked: !!prefs[k], onchange: async (e) => { 
      prefs[k] = e.target.checked; 
      savePrefs(); 
      if (k === 'wake') await keepAwake(prefs.enabled && e.target.checked); 
    } }), label);

  const alerts = h('section', { class: 'card' }, 
    h('h3', {}, 'Alertas en este dispositivo'), 
    h('p', { class: 'expl' }, 'Pulse «Alertas» en la barra superior para activarlas (el navegador exige un toque para permitir sonido). En Android mantenga la pantalla encendida y la pestaña abierta: el sistema puede pausar páginas en segundo plano.'),
    h('div', { class: 'form' }, 
      chk('sound', 'Sonido'), 
      chk('voice', 'Voz en español'), 
      chk('vibrate', 'Vibración'), 
      chk('notify', 'Notificaciones del sistema (cuando la pestaña está oculta)'), 
      chk('wake', 'Mantener la pantalla encendida'),
      h('div', { class: 'row' }, ['PRE_SIGNAL', 'SIGNAL_CONFIRMED', 'EXIT_WARNING'].map((e, i) => h('button', { class: 'btn', onclick: () => { 
        play(e); 
        speak(['Prepárate. Compra oro en diez segundos.', 'Confirmada. Compra oro ahora.', 'Cierra oro en diez segundos.'][i]); 
      } }, ['Probar pre-señal', 'Probar confirmación', 'Probar aviso de cierre'][i])))
    )
  );

  const info = h('section', { class: 'card' }, 
    h('h3', {}, 'Información del sistema'), 
    kv([
      ['Modo', 'Papel (sin ejecución real)'],
      ['Fuente de datos', 'BiQuote (REST + WebSocket)'],
      ['Motor', 'JavaScript (local)'],
      ['Conexión', app.api.status]
    ])
  );

  const data = h('section', { class: 'card' }, 
    h('h3', {}, 'Gestión de datos locales'), 
    h('p', { class: 'expl' }, 'Los dibujos, alertas y preferencias se guardan en este navegador. Si borra los datos, se perderán.'),
    h('div', { class: 'row' }, 
      h('button', { class: 'btn danger', onclick: () => { 
        if (confirm('¿Borrar todos los dibujos manuales y preferencias guardadas?')) { 
          localStorage.clear(); 
          toast('Datos locales borrados. Recargando…', 'warn'); 
          setTimeout(() => location.reload(), 1500); 
        } 
      } }, 'Borrar todos los datos locales')
    )
  );

  root.append(h('div', { class: 'grid g2' }, alerts, info), h('div', { style: 'margin-top:12px' }, data));

  return { unmount() {} };
}