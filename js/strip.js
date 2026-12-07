import { SYMBOLS, TF_SEC, dirText, mmss, rr, fp, nf } from './format.js';

export class Strip {
  constructor(api) {
    this.api = api;
    this.el = document.getElementById('strip');
    this.ring = document.getElementById('ringFg');
    this.kick = document.getElementById('stripKicker');
    this.title = document.getElementById('stripTitle');
    this.sub = document.getElementById('stripSub');
    this.count = document.getElementById('stripCount');
    this.active = [];
    this.timing = { entry_lead_s: 10, exit_lead_s: 10, hold_bars: 6 };
    this.tf = '5m';
    this.last = null;
    this.lastKey = '';
    this.names = Object.keys(SYMBOLS).join(', ');
  }

  setState(st) {
    this.active = st.signals || [];
    this.timing = st.timing || this.timing;
    this.tf = st.trigger_tf || this.tf;
    this.names = Object.keys(st.instruments || SYMBOLS).join(', ');
  }

  onEvent(ev) {
    if (ev.event === 'TRADE_CLOSED' || ev.event === 'PRE_SIGNAL_CANCELLED') {
      const d = ev.data || {};
      this.last = {
        until: Date.now() + 12000,
        symbol: ev.symbol,
        text: ev.event === 'TRADE_CLOSED' 
          ? `${ev.symbol} cerrada (${d.reason}) ${rr(d.net_R)}${d.reliable === false ? ' · no fiable' : ''}` 
          : `Pre-señal cancelada ${ev.symbol}: ${d.reason || ''}`,
        kind: ev.event
      };
    }
    if (ev.view) {
      this.active = this.active.filter((s) => s.id !== ev.signal_id);
      if (!['TRADE_CLOSED', 'PRE_SIGNAL_CANCELLED'].includes(ev.event)) this.active.push(ev.view);
    }
  }

  tick() {
    const now = this.api.serverNow();
    const t = this.timing;
    const pre = this.active.filter((s) => s.state === 'pre').sort((a, b) => a.confirm_at - b.confirm_at)[0];
    const opens = this.active.filter((s) => s.state === 'abierta').sort((a, b) => a.exit_at - b.exit_at);
    const exiting = opens.find((s) => s.exit_at - now <= t.exit_lead_s);
    const horizon = (t.hold_bars || 6) * (TF_SEC[this.tf] || 300);
    
    let st = 'idle', dir = 0, kicker = 'VIGILANDO', title = 'Sin señal activa', sub = `Analizando ${this.names}`, count = '', frac = 0;
    
    if (pre) {
      const left = pre.confirm_at - now;
      st = 'pre'; dir = pre.direction; frac = 1 - Math.max(0, left) / (t.entry_lead_s || 10);
      kicker = 'PRE-SEÑAL · PROVISIONAL';
      title = `${dirText(dir)} ${pre.symbol} — prepárate`;
      count = left > 0 ? `${Math.ceil(left)}s` : '…';
      sub = `Entrada al cierre de la vela ${this.tf.toUpperCase()} · SL ${fp(pre.sl, pre.symbol)} · TP ${fp(pre.tp, pre.symbol)} · R:R ${pre.rr_net ? nf(pre.rr_net, 2) : '—'}`;
    } else if (exiting) {
      const left = exiting.exit_at - now;
      st = 'exit'; dir = exiting.direction; frac = 1 - Math.max(0, left) / (t.exit_lead_s || 10);
      kicker = 'CIERRA AHORA';
      title = `Cierra ${exiting.symbol} (${dirText(exiting.direction)})`;
      count = `${Math.max(0, Math.ceil(left))}s`;
      sub = `Salida por tiempo · resultado actual ${rr(exiting.unrealized_R)} · SL ${fp(exiting.sl, exiting.symbol)} · TP ${fp(exiting.tp, exiting.symbol)}`;
    } else if (opens.length) {
      const o = opens[0];
      const left = o.exit_at - now;
      st = 'open'; dir = o.direction; frac = 1 - Math.max(0, left) / horizon;
      const enter = o.enter_by - now;
      kicker = enter > 0 ? 'ENTRA AHORA · CONFIRMADA' : 'OPERACIÓN VIRTUAL ABIERTA';
      title = `${dirText(dir)} ${o.symbol}${enter > 0 ? ' — ya' : ' — mantener'}`;
      count = enter > 0 ? `${Math.ceil(enter)}s` : mmss(left);
      sub = `Entrada ${fp(o.entry_exec, o.symbol)} · SL ${fp(o.sl, o.symbol)} · TP ${fp(o.tp, o.symbol)} · ahora ${rr(o.unrealized_R)} · cierre en ${mmss(left)}${opens.length > 1 ? ` · +${opens.length - 1} más` : ''}`;
    } else if (this.last && this.last.until > Date.now()) {
      kicker = this.last.kind === 'TRADE_CLOSED' ? 'CERRADA' : 'CANCELADA';
      title = this.last.text;
      sub = 'Vigilando…';
    }
    
    const key = `${st}|${dir}|${pre ? pre.id : ''}|${opens[0] ? opens[0].id : ''}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      if (st !== 'idle') {
        this.el.classList.remove('flash');
        void this.el.offsetWidth;
        this.el.classList.add('flash');
      }
    }
    
    this.el.dataset.state = st;
    this.el.dataset.dir = String(dir);
    this.kick.textContent = kicker;
    this.title.textContent = title;
    this.sub.textContent = sub;
    this.count.textContent = count;
    this.ring.style.strokeDashoffset = String(100 - Math.max(0, Math.min(1, frac)) * 100);
  }

  start() {
    setInterval(() => this.tick(), 100);
  }
}