// Alertas: sonido (WebAudio), voz (SpeechSynthesis es-ES), vibración, notificaciones y pantalla encendida.
import { SYMBOLS, dirText, rr, fp } from './format.js';

const KEY = 'qi.alerts';
const DEF = { enabled: false, sound: true, voice: true, vibrate: true, notify: true, wake: true };
export const prefs = { ...DEF, ...(() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })() };
export const savePrefs = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* sin almacenamiento */ } };

let ctx = null; let wakeLock = null; const seen = new Set();

function audio() {
  if (!ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) ctx = new AC(); }
  if (ctx && ctx.state === 'suspended') ctx.resume();
  return ctx;
}
function tone(freq, at, dur, type = 'sine', gain = 0.2) {
  const c = audio(); if (!c) return;
  const o = c.createOscillator(); const g = c.createGain();
  o.type = type; o.frequency.value = freq;
  const t0 = c.currentTime + at;
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(gain, t0 + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(c.destination); o.start(t0); o.stop(t0 + dur + 0.02);
}
const PATTERNS = {
  PRE_SIGNAL: { notes: [880, 1175, 880, 1175], dur: 0.11, gap: 0.14, vib: [160, 80, 160] },
  SIGNAL_CONFIRMED: { notes: [988, 1319, 1760], dur: 0.16, gap: 0.17, vib: [300, 100, 300, 100, 300], type: 'triangle' },
  EXIT_WARNING: { notes: [1175, 880, 660, 880], dur: 0.14, gap: 0.16, vib: [120, 80, 120, 80, 400], type: 'square', gain: 0.12 },
  PRE_SIGNAL_CANCELLED: { notes: [330, 247], dur: 0.22, gap: 0.24, vib: [500], type: 'sawtooth', gain: 0.1 },
  TRADE_CLOSED: { notes: [660, 523], dur: 0.2, gap: 0.22, vib: [200] },
  NEAR_TP: { notes: [1047], dur: 0.18, gap: 0.2, vib: [100] }, NEAR_SL: { notes: [392, 392], dur: 0.14, gap: 0.18, vib: [250] },
};
export function play(event) {
  const p = PATTERNS[event]; if (!p) return;
  if (prefs.sound) p.notes.forEach((f, i) => tone(f, i * p.gap, p.dur, p.type || 'sine', p.gain || 0.2));
  if (prefs.vibrate && navigator.vibrate) navigator.vibrate(p.vib);
}
export function speak(text) {
  if (!prefs.voice || !('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); u.lang = 'es-ES'; u.rate = 1.08; u.volume = 1;
    speechSynthesis.speak(u);
  } catch { /* voz no disponible */ }
}
export function toast(msg, kind = '', ms = 7000) {
  const wrap = document.getElementById('toasts'); if (!wrap) return;
  while (wrap.children.length >= 3) wrap.firstChild.remove();
  const el = document.createElement('div'); el.className = `toast ${kind}`; el.textContent = msg; wrap.append(el);
  setTimeout(() => el.remove(), ms);
}

function say(ev) {
  const v = ev.view || {}; const d = ev.data || {}; const name = (SYMBOLS[ev.symbol] || {}).say || ev.symbol;
  const dir = d.direction ?? v.direction; const act = dir > 0 ? 'Compra' : 'Venta';
  switch (ev.event) {
    case 'PRE_SIGNAL': return { t: `Prepárate. ${act} ${name} en ${Math.max(1, Math.round(d.lead_s || v.seconds_to_confirm || 10))} segundos. Señal provisional.`, k: dir > 0 ? 'buy' : 'sell',
      m: `PRE-SEÑAL ${dirText(dir)} ${ev.symbol}: entra en ≤${Math.round(d.lead_s || 10)} s (provisional, se confirma al cierre de la vela)` };
    case 'SIGNAL_CONFIRMED': return { t: `Confirmada. ${act} ${name} ahora.`, k: dir > 0 ? 'buy' : 'sell', m: `CONFIRMADA ${dirText(dir)} ${ev.symbol}: entra ahora · SL ${fp(v.sl, ev.symbol)} · TP ${fp(v.tp, ev.symbol)}` };
    case 'PRE_SIGNAL_CANCELLED': return { t: `Cancelada. No entres en ${name}. Si ya entraste, cierra.`, k: 'warn', m: `PRE-SEÑAL CANCELADA ${ev.symbol}: ${d.reason || ''}` };
    case 'EXIT_WARNING': return { t: `Cierra ${name} en ${Math.max(1, Math.round(d.seconds_left || 10))} segundos.`, k: 'warn', m: `CIERRA ${ev.symbol} en ${Math.round(d.seconds_left || 10)} s (salida por tiempo)` };
    case 'NEAR_TP': return { t: `${name} cerca del objetivo.`, k: 'buy', m: d.explanation };
    case 'NEAR_SL': return { t: `${name} cerca del stop.`, k: 'warn', m: d.explanation };
    case 'TRADE_CLOSED': return { t: `${name} cerrada por ${({ TP: 'objetivo', SL: 'stop', TIEMPO: 'tiempo', INVALIDADA: 'invalidación', DATOS: 'datos', REINICIO: 'reinicio' })[d.reason] || d.reason}.`, k: d.net_R >= 0 ? 'buy' : 'sell',
      m: `${ev.symbol} cerrada (${d.reason}): ${rr(d.net_R)}${d.reliable === false ? ' · NO fiable' : ''}` };
    default: return null;
  }
}
/** Gestiona un evento 'signal' del servidor. Cada (señal, evento) suena una sola vez. */
export function handleSignal(ev) {
  const key = `${ev.signal_id}:${ev.event}`; if (seen.has(key)) return; seen.add(key); if (seen.size > 500) seen.clear();
  const s = say(ev); if (!s) return;
  toast(s.m, s.k);
  if (!prefs.enabled) return;
  play(ev.event); speak(s.t);
  if (prefs.notify && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification(s.m, { tag: key, requireInteraction: ev.event === 'SIGNAL_CONFIRMED' || ev.event === 'EXIT_WARNING' }); } catch { /* sin notificaciones */ }
  }
}
export async function setEnabled(on) {
  prefs.enabled = on; savePrefs();
  if (on) {
    audio(); play('NEAR_TP');                                   // el gesto del usuario desbloquea el audio
    if (prefs.notify && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* ignorado */ } }
    await keepAwake(true);
  } else { await keepAwake(false); try { speechSynthesis.cancel(); } catch { /* ignorado */ } }
}
export async function keepAwake(on) {
  try {
    if (on && prefs.wake && 'wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* el navegador puede denegarlo */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && prefs.enabled) keepAwake(true); });
