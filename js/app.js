import { api } from './api.js';

export const app = {
  api,
  state: null,
  symbols: ['XAUUSD', 'XAGUSD', 'EURUSD', 'BTCUSD'],
  tfs: ['1m', '5m', '15m', '1h', '4h', '1d'],
  triggerTf: '5m',
  contextTf: '1h',
  go(path) {
    location.hash = '#/' + path;
  },
  active() {
    return (this.state && this.state.signals) || [];
  }
};

export const STATUS_ES = {
  OK: 'OK',
  DEGRADED: 'Degradado',
  STALE: 'Sin datos recientes',
  CLOSED: 'Mercado cerrado',
  DOWN: 'Sin conexión'
};

export const STATUS_CLS = {
  OK: 'ok',
  DEGRADED: 'warn',
  STALE: 'bad',
  CLOSED: 'warn',
  DOWN: 'bad'
};