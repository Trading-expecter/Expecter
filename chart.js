import { formatPrice } from './utils.js';

const COLORS = {
  grid: 'rgba(148, 163, 184, .10)',
  text: '#8b9bb1',
  up: '#21c7a8',
  down: '#f06473',
  bullish: '#21c7a8',
  bearish: '#f06473',
  accent: '#8b7cff',
};

function drawText(ctx, text, x, y, color = COLORS.text, size = 10) {
  ctx.fillStyle = color;
  ctx.font = `600 ${size}px Inter, system-ui, sans-serif`;
  ctx.fillText(text, x, y);
}

function timeframeTag(overlay) {
  return overlay.timeframe ? `${overlay.timeframe} ${overlay.type}` : overlay.type;
}

export class PriceChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.bars = [];
    this.overlays = [];
    this.timeframe = 'M5';
    this.hover = null;
    this.quote = null;
    this.highlights = new Set();
    this.resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => this.render()) : null;
    this.resizeObserver?.observe(canvas.parentElement ?? canvas);
    canvas.addEventListener('pointermove', event => this.onPointerMove(event));
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.render(); });
  }

  setQuote(quote) {
    this.quote = quote ?? null;
    this.render();
  }

  setHighlights(ids = []) {
    this.highlights = new Set(ids);
    this.render();
  }

  setData(bars, overlays = [], timeframe = 'M5') {
    this.bars = Array.isArray(bars) ? bars : [];
    this.overlays = Array.isArray(overlays) ? overlays : [];
    this.timeframe = timeframe;
    this.render();
  }

  onPointerMove(event) {
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const count = Math.min(90, this.bars.length);
    if (!count) return;
    const left = 10;
    const right = 72;
    const plotWidth = rect.width - left - right;
    const index = Math.floor((x - left) / (plotWidth / count));
    this.hover = index >= 0 && index < count ? this.bars[this.bars.length - count + index] : null;
    this.render();
  }

  render() {
    const canvas = this.canvas;
    const ctx = this.ctx;
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(320, rect.width || 320);
    const height = Math.max(260, rect.height || 360);
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#0a1220';
    ctx.fillRect(0, 0, width, height);

    const allBars = this.bars.slice(-90);
    if (allBars.length < 2) {
      ctx.fillStyle = COLORS.text;
      ctx.font = '13px Inter, system-ui, sans-serif';
      ctx.fillText('Esperando velas de BiQuote…', 20, height / 2);
      return;
    }

    const left = 12;
    const right = 76;
    const top = 18;
    const bottom = 28;
    const plotW = width - left - right;
    const plotH = height - top - bottom;
    const minPrice = Math.min(...allBars.map(b => b.low));
    const maxPrice = Math.max(...allBars.map(b => b.high));
    const range = Math.max(maxPrice - minPrice, 0.01);
    const pad = range * 0.09;
    const min = minPrice - pad;
    const max = maxPrice + pad;
    const y = price => top + ((max - price) / (max - min)) * plotH;
    const step = plotW / allBars.length;
    const candleW = Math.max(2, Math.min(10, step * 0.62));
    const startIndex = Math.max(0, this.bars.length - allBars.length);
    const visibleStart = startIndex;
    const visibleEnd = this.bars.length - 1;

    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = COLORS.text;
    ctx.font = '10px Inter, system-ui, sans-serif';
    for (let i = 0; i <= 5; i += 1) {
      const yy = top + (plotH / 5) * i;
      ctx.beginPath(); ctx.moveTo(left, yy + 0.5); ctx.lineTo(width - right + 5, yy + 0.5); ctx.stroke();
      const p = max - ((max - min) / 5) * i;
      ctx.fillText(formatPrice(p), width - right + 9, yy + 3);
    }

    for (const overlay of this.overlays) {
      const globalIndex = Number.isInteger(overlay.index) ? overlay.index : null;
      if (globalIndex !== null && (globalIndex < visibleStart - 2 || globalIndex > visibleEnd)) continue;
      const color = overlay.direction === 'BULLISH' ? COLORS.bullish : COLORS.bearish;
      const highlighted = this.highlights.has(overlay.id);

      if ((overlay.type === 'FVG' || overlay.type === 'OB') && Number.isFinite(overlay.top) && Number.isFinite(overlay.bottom)) {
        const x0 = left + Math.max(0, (globalIndex - visibleStart)) * step;
        const x1 = overlay.mitigated ? left + (globalIndex - visibleStart + 1) * step : width - right + 3;
        const zoneTop = y(overlay.top);
        const zoneBottom = y(overlay.bottom);
        const zoneH = Math.abs(zoneBottom - zoneTop);
        const alpha = overlay.mitigated ? 0.05 : (overlay.type === 'FVG' ? 0.10 : 0.17);
        ctx.fillStyle = overlay.direction === 'BULLISH'
          ? `rgba(33,199,168,${alpha})`
          : `rgba(240,100,115,${alpha})`;
        ctx.fillRect(x0, Math.min(zoneTop, zoneBottom), Math.max(2, x1 - x0), zoneH);
        ctx.strokeStyle = highlighted ? '#f5d77d' : (overlay.mitigated ? 'rgba(148,163,184,.25)' : color);
        ctx.lineWidth = highlighted ? 2 : 1;
        ctx.setLineDash(overlay.mitigated ? [2, 4] : [4, 4]);
        ctx.strokeRect(x0 + 0.5, Math.min(zoneTop, zoneBottom) + 0.5, Math.max(2, x1 - x0), zoneH);
        ctx.setLineDash([]);
        drawText(ctx, timeframeTag(overlay), Math.min(x0 + 4, width - right - 30), Math.min(zoneTop, zoneBottom) - 4, color, 9);
      }

      if (overlay.type === 'LIQUIDITY' && Number.isFinite(overlay.level)) {
        const yy = y(overlay.level);
        const swept = this.bars.some((bar, idx) => idx > globalIndex
          && (overlay.direction === 'BULLISH' ? bar.low < overlay.level : bar.high > overlay.level));
        ctx.strokeStyle = overlay.direction === 'BULLISH' ? 'rgba(33,199,168,.32)' : 'rgba(240,100,115,.32)';
        ctx.lineWidth = 1;
        ctx.setLineDash(swept ? [2, 6] : [2, 4]);
        ctx.beginPath();
        ctx.moveTo(left, yy + 0.5);
        ctx.lineTo(swept ? left + (globalIndex - visibleStart + 1) * step : width - right, yy + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (overlay.type === 'BOS' && Number.isFinite(overlay.level)) {
        const yy = y(overlay.level);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.setLineDash([7, 4]);
        ctx.beginPath(); ctx.moveTo(left, yy + 0.5); ctx.lineTo(width - right, yy + 0.5); ctx.stroke();
        ctx.setLineDash([]);
        drawText(ctx, 'BOS', left + 4, yy - 4, color, 9);
      }

      if (overlay.type === 'SWEEP' && globalIndex !== null) {
        const localIndex = globalIndex - visibleStart;
        const bar = this.bars[globalIndex];
        if (bar) {
          const xx = left + (localIndex + 0.5) * step;
          const yy = y(overlay.direction === 'BULLISH' ? bar.low : bar.high);
          const pivotY = y(overlay.level);
          const boxTop = overlay.direction === 'BULLISH' ? yy : pivotY;
          const boxH = Math.abs(yy - pivotY);
          ctx.fillStyle = overlay.direction === 'BULLISH'
            ? 'rgba(33,199,168,.08)' : 'rgba(240,100,115,.08)';
          ctx.fillRect(xx - step * 0.4, boxTop, step * 1.2, boxH);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(xx, pivotY); ctx.lineTo(xx, yy); ctx.stroke();
          drawText(ctx, overlay.direction === 'BULLISH' ? 'SW↑' : 'SW↓', xx - 10, yy + (overlay.direction === 'BULLISH' ? 14 : -7), color, 9);
        }
      }
    }

    ctx.beginPath();
    for (const bar of allBars) {
      const index = allBars.indexOf(bar);
      const x = left + index * step + step / 2;
      const color = bar.close >= bar.open ? COLORS.up : COLORS.down;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + 0.5, y(bar.high)); ctx.lineTo(x + 0.5, y(bar.low)); ctx.stroke();
      const bodyTop = y(Math.max(bar.open, bar.close));
      const bodyBottom = y(Math.min(bar.open, bar.close));
      ctx.fillStyle = color;
      ctx.fillRect(x - candleW / 2, bodyTop, candleW, Math.max(1.5, bodyBottom - bodyTop));
    }

    const last = allBars.at(-1);
    const displayPrice = Number.isFinite(this.quote?.mid) ? this.quote.mid : last.close;
    ctx.strokeStyle = 'rgba(139,124,255,.85)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(left, y(displayPrice) + 0.5); ctx.lineTo(width - right, y(displayPrice) + 0.5); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = COLORS.accent;
    ctx.fillRect(width - right + 5, y(displayPrice) - 9, right - 8, 18);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px Inter, system-ui, sans-serif';
    ctx.fillText(formatPrice(displayPrice), width - right + 8, y(displayPrice) + 4);

    const selected = this.hover;
    if (selected) {
      const index = allBars.findIndex(bar => bar.openTime === selected.openTime);
      if (index >= 0) {
        const xx = left + (index + 0.5) * step;
        ctx.strokeStyle = 'rgba(255,255,255,.3)';
        ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(xx + 0.5, top); ctx.lineTo(xx + 0.5, height - bottom); ctx.stroke(); ctx.setLineDash([]);
        drawText(ctx, `O ${formatPrice(selected.open)}  H ${formatPrice(selected.high)}  L ${formatPrice(selected.low)}  C ${formatPrice(selected.close)}`, left + 4, 12, '#e8eef8', 10);
      }
    }

    const lastTime = new Date(last.openTime);
    const firstTime = new Date(allBars[0].openTime);
    drawText(ctx, firstTime.toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hour12: false }), left, height - 8, COLORS.text, 9);
    drawText(ctx, lastTime.toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hour12: false }), width - right - 38, height - 8, COLORS.text, 9);
  }

  destroy() {
    this.resizeObserver?.disconnect();
  }
}