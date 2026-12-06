// Cliente del backend: REST con token + WebSocket con reconexión y reloj sincronizado con el servidor.
const KEY = 'qi.conn';
export function loadConn() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
export function saveConn(c) { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* almacenamiento no disponible */ } }

export class Api {
  constructor() {
    this.base = ''; this.token = ''; this.ws = null; this.fns = {}; this.subs = new Map();
    this.samples = []; this.clockDelta = 0; this.rtt = null; this.status = 'idle'; this.attempt = 0; this._t = null; this._ping = null; this.lastMsg = 0;
  }
  configure({ url, token }) {
    this.base = (url || '').trim().replace(/\/+$/, '') || (location.protocol.startsWith('http') ? location.origin : '');
    this.token = (token || '').trim();
  }
  on(type, fn) { (this.fns[type] ||= new Set()).add(fn); return () => this.fns[type].delete(fn); }
  emit(type, data) { for (const fn of [...(this.fns[type] || []), ...(this.fns['*'] || [])]) { try { fn(data, type); } catch (e) { console.error('listener', type, e); } } }
  setStatus(s, detail = '') { this.status = s; this.emit('status', { status: s, detail }); }
  headers(extra = {}) { return this.token ? { Authorization: `Bearer ${this.token}`, ...extra } : extra; }

  async request(path, { params, method = 'GET', body, raw = false } = {}) {
    if (!this.base) throw new Error('Sin URL del backend: configúrela en Configuración');
    const q = params ? '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)).toString() : '';
    let res;
    try {
      res = await fetch(this.base + path + q, { method, headers: this.headers(body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    } catch (e) { throw new Error(`No se pudo conectar con ${this.base} (${e.message})`); }
    if (!res.ok) {
      let msg = `${res.status}`;
      try { msg = (await res.json()).error || msg; } catch { /* sin cuerpo JSON */ }
      throw new Error(res.status === 401 ? 'Token inválido o ausente' : msg);
    }
    return raw ? res : res.json();
  }
  get(path, params) { return this.request(path, { params }); }
  post(path, body) { return this.request(path, { method: 'POST', body }); }
  async download(path, fallbackName) {
    const res = await this.request(path, { raw: true });
    const blob = await res.blob();
    const m = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = m ? m[1] : fallbackName; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // --- reloj: el aviso "T-10 s" depende de la hora del SERVIDOR, no de la del dispositivo -----------------------------
  noteClock(serverTime) {
    if (typeof serverTime !== 'number') return;
    this.samples.push(serverTime - Date.now() / 1000);
    if (this.samples.length > 30) this.samples.shift();
    this.clockDelta = Math.max(...this.samples);          // la muestra de menor latencia es la más exacta
  }
  serverNow() { return Date.now() / 1000 + this.clockDelta; }

  // --- WebSocket -----------------------------------------------------------------------------------------------------
  connect() {
    this.close();
    if (!this.base) { this.setStatus('sin-url'); return; }
    const url = this.base.replace(/^http/, 'ws') + '/ws' + (this.token ? `?token=${encodeURIComponent(this.token)}` : '');
    this.setStatus('conectando');
    let ws;
    try { ws = new WebSocket(url); } catch (e) { this.setStatus('error', e.message); this.retry(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0; this.setStatus('conectado');
      for (const k of this.subs.keys()) { const [symbol, tf] = k.split('|'); ws.send(JSON.stringify({ op: 'subscribe', symbol, tf })); }
      this._ping = setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ op: 'ping', t: Date.now() })); }, 5000);
    };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      this.lastMsg = Date.now();
      this.noteClock(m.server_time);
      if (m.type === 'pong' && m.t) this.rtt = Date.now() - m.t;
      this.emit(m.type, m);
    };
    ws.onclose = (e) => { clearInterval(this._ping); if (this.ws === ws) { this.ws = null; this.setStatus('desconectado', e.code === 1006 ? 'sin respuesta' : `código ${e.code}`); this.retry(); } };
    ws.onerror = () => { /* onclose se encarga */ };
  }
  retry() { clearTimeout(this._t); const d = Math.min(15000, 800 * 2 ** this.attempt++); this._t = setTimeout(() => this.connect(), d); }
  close() { clearTimeout(this._t); clearInterval(this._ping); if (this.ws) { const w = this.ws; this.ws = null; w.onclose = null; try { w.close(); } catch { /* ya cerrado */ } } }
  subscribe(symbol, tf) {
    const k = `${symbol}|${tf}`; this.subs.set(k, (this.subs.get(k) || 0) + 1);
    if (this.ws && this.ws.readyState === 1 && this.subs.get(k) === 1) this.ws.send(JSON.stringify({ op: 'subscribe', symbol, tf }));
  }
  unsubscribe(symbol, tf) {
    const k = `${symbol}|${tf}`; const n = (this.subs.get(k) || 0) - 1;
    if (n <= 0) { this.subs.delete(k); if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ op: 'unsubscribe', symbol, tf })); } else this.subs.set(k, n);
  }
}
export const api = new Api();
