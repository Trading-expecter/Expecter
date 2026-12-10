import { mean } from './utils.js';

export function ema(values, period) {
  if (!Array.isArray(values) || values.length === 0 || period < 1) return [];
  const alpha = 2 / (period + 1);
  const out = [];
  let current = values[0];
  out.push(current);
  for (let i = 1; i < values.length; i += 1) {
    current = values[i] * alpha + current * (1 - alpha);
    out.push(current);
  }
  return out;
}

export function atr(bars, period = 14) {
  if (bars.length < 2) return 0;
  const ranges = bars.slice(1).map((bar, index) => {
    const prevClose = bars[index].close;
    return Math.max(bar.high - bar.low, Math.abs(bar.high - prevClose), Math.abs(bar.low - prevClose));
  });
  return mean(ranges.slice(-period));
}

export function findPivots(bars, left = 2, right = 2) {
  const pivots = [];
  for (let i = left; i < bars.length - right; i += 1) {
    let swingHigh = true;
    let swingLow = true;
    for (let j = i - left; j <= i + right; j += 1) {
      if (j === i) continue;
      if (bars[j].high >= bars[i].high) swingHigh = false;
      if (bars[j].low <= bars[i].low) swingLow = false;
    }
    if (swingHigh) pivots.push({ index: i, price: bars[i].high, type: 'high', time: bars[i].openTime });
    if (swingLow) pivots.push({ index: i, price: bars[i].low, type: 'low', time: bars[i].openTime });
  }
  return pivots.sort((a, b) => a.index - b.index);
}

export function detectStructure(bars, pivots = findPivots(bars)) {
  if (bars.length < 12) return { direction: 'NEUTRAL', event: null, level: null, pivots };
  const lastIndex = bars.length - 1;
  const recentPivots = pivots.filter(p => p.index < lastIndex - 1 && p.index >= lastIndex - 50);
  const swingHigh = [...recentPivots].reverse().find(p => p.type === 'high');
  const swingLow = [...recentPivots].reverse().find(p => p.type === 'low');
  const close = bars[lastIndex].close;
  if (swingHigh && close > swingHigh.price) return { direction: 'BULLISH', event: 'BOS', level: swingHigh, pivots };
  if (swingLow && close < swingLow.price) return { direction: 'BEARISH', event: 'BOS', level: swingLow, pivots };

  const highs = recentPivots.filter(p => p.type === 'high').slice(-2);
  const lows = recentPivots.filter(p => p.type === 'low').slice(-2);
  if (highs.length === 2 && lows.length === 2) {
    if (highs[1].price > highs[0].price && lows[1].price > lows[0].price) {
      return { direction: 'BULLISH', event: null, level: null, pivots };
    }
    if (highs[1].price < highs[0].price && lows[1].price < lows[0].price) {
      return { direction: 'BEARISH', event: null, level: null, pivots };
    }
  }
  return { direction: 'NEUTRAL', event: null, level: null, pivots };
}

export function detectFvgs(bars) {
  const range = atr(bars, 14);
  const minGap = range * 0.10;
  const zones = [];
  const start = Math.max(2, bars.length - 100);
  for (let i = start; i < bars.length; i += 1) {
    const first = bars[i - 2];
    const third = bars[i];
    if (third.low > first.high && third.low - first.high >= minGap) {
      const bottom = first.high;
      const top = third.low;
      const mitigated = bars.slice(i + 1).some(bar => bar.low <= bottom);
      if (!mitigated) zones.push({
        id: `FVG-BULL-${third.openTime}`, type: 'FVG', direction: 'BULLISH',
        top, bottom, index: i, time: third.openTime, mitigated: false,
      });
    }
    if (third.high < first.low && first.low - third.high >= minGap) {
      const bottom = third.high;
      const top = first.low;
      const mitigated = bars.slice(i + 1).some(bar => bar.high >= top);
      if (!mitigated) zones.push({
        id: `FVG-BEAR-${third.openTime}`, type: 'FVG', direction: 'BEARISH',
        top, bottom, index: i, time: third.openTime, mitigated: false,
      });
    }
  }
  return zones.slice(-6);
}

export function detectSweeps(bars, pivots = findPivots(bars)) {
  const range = atr(bars, 14);
  const tolerance = Math.max(range * 0.05, 0.01);
  const sweeps = [];
  const start = Math.max(5, bars.length - 10);
  for (let i = start; i < bars.length; i += 1) {
    const bar = bars[i];
    const priorPivots = pivots.filter(p => p.index < i - 1 && p.index >= i - 45);
    const low = [...priorPivots].reverse().find(p => p.type === 'low');
    const high = [...priorPivots].reverse().find(p => p.type === 'high');
    if (low && bar.low < low.price - tolerance && bar.close > low.price) {
      sweeps.push({ id: `SWEEP-BULL-${bar.openTime}`, type: 'SWEEP', direction: 'BULLISH', index: i, level: low.price, extreme: bar.low, time: bar.openTime });
    }
    if (high && bar.high > high.price + tolerance && bar.close < high.price) {
      sweeps.push({ id: `SWEEP-BEAR-${bar.openTime}`, type: 'SWEEP', direction: 'BEARISH', index: i, level: high.price, extreme: bar.high, time: bar.openTime });
    }
  }
  return sweeps;
}

export function detectOrderBlock(bars, structure) {
  if (!structure.event || !structure.level) return null;
  const end = bars.length - 1;
  const direction = structure.direction;
  for (let i = end - 1; i >= Math.max(0, end - 8); i -= 1) {
    const bar = bars[i];
    const opposing = direction === 'BULLISH' ? bar.close < bar.open : bar.close > bar.open;
    if (opposing) {
      return {
        id: `OB-${direction}-${bar.openTime}`, type: 'OB', direction,
        top: bar.high, bottom: bar.low, index: i, time: bar.openTime,
      };
    }
  }
  return null;
}

export function analyzeTimeframe(bars, id) {
  if (!Array.isArray(bars) || bars.length < 20) {
    return { id, ready: false, bars: bars ?? [], direction: 'NEUTRAL', structure: null, fvgs: [], sweeps: [], overlays: [] };
  }
  const closes = bars.map(bar => bar.close);
  const fast = ema(closes, 20);
  const slow = ema(closes, 50);
  const emaDirection = fast.at(-1) > slow.at(-1) ? 'BULLISH' : fast.at(-1) < slow.at(-1) ? 'BEARISH' : 'NEUTRAL';
  const pivots = findPivots(bars);
  const structure = detectStructure(bars, pivots);
  const fvgs = detectFvgs(bars);
  const sweeps = detectSweeps(bars, pivots);
  const ob = detectOrderBlock(bars, structure);
  const atrValue = atr(bars);
  const overlays = [
    ...fvgs,
    ...(ob ? [ob] : []),
    ...sweeps.slice(-3),
    ...pivots.filter(p => p.index >= bars.length - 45).map(p => ({
      id: `LIQ-${id}-${p.type}-${p.time}`, type: 'LIQUIDITY', direction: p.type === 'high' ? 'BEARISH' : 'BULLISH',
      level: p.price, index: p.index, time: p.time,
    })),
  ];
  if (structure.event && structure.level) {
    overlays.push({
      id: `BOS-${id}-${bars.at(-1).openTime}`, type: 'BOS', direction: structure.direction,
      level: structure.level.price, index: bars.length - 1, time: bars.at(-1).openTime,
    });
  }
  return {
    id, ready: true, bars, direction: emaDirection, fastEma: fast.at(-1), slowEma: slow.at(-1),
    structure, pivots, fvgs, sweeps, ob, atr: atrValue, overlays,
  };
}

function nearestLiquidity(pivots, direction, entry) {
  const candidates = pivots
    .filter(p => direction === 'BULLISH' ? p.type === 'high' && p.price > entry : p.type === 'low' && p.price < entry)
    .map(p => p.price);
  if (!candidates.length) return null;
  return direction === 'BULLISH' ? Math.min(...candidates) : Math.max(...candidates);
}

export function analyzeMultiTimeframe(seriesById, quote) {
  const frames = Object.fromEntries(Object.entries(seriesById).map(([id, bars]) => [id, analyzeTimeframe(bars, id)]));
  const missing = ['H1', 'M30', 'M15', 'M5'].filter(id => !frames[id]?.ready);
  const allOverlays = Object.values(frames).flatMap(frame => frame.overlays ?? []);
  if (missing.length || !quote) {
    return {
      status: 'NO_TRADE', direction: 'NEUTRAL', reason: missing.length ? `Faltan velas suficientes: ${missing.join(', ')}` : 'No hay cotización válida.',
      frames, overlays: allOverlays, setup: null,
    };
  }

  const h1 = frames.H1;
  const m30 = frames.M30;
  const m15 = frames.M15;
  const m5 = frames.M5;
  const bias = h1.direction;
  const sweep = [...m15.sweeps].reverse().find(item => item.direction === bias && item.index >= m15.bars.length - 9);
  const fvg = [...m15.fvgs].reverse().find(item => item.direction === bias && item.index >= m15.bars.length - 24);
  const m30Aligned = m30.direction === bias || m30.structure?.direction === bias;
  const m5Aligned = m5.structure?.direction === bias;
  const price = quote.mid;
  const tolerance = Math.max(m15.atr * 0.35, quote.spread * 3);
  const nearFvg = fvg && price >= fvg.bottom - tolerance && price <= fvg.top + tolerance;

  const setupChecks = [
    { name: 'Tendencia H1', ok: bias !== 'NEUTRAL' },
    { name: 'Contexto M30 alineado', ok: m30Aligned },
    { name: 'Barrido de liquidez M15', ok: Boolean(sweep) },
    { name: 'FVG M15 sin mitigar', ok: Boolean(fvg) },
    { name: 'Precio próximo al FVG', ok: Boolean(nearFvg) },
    { name: 'Confirmación M5', ok: m5Aligned },
  ];

  let setup = null;
  let reason = setupChecks.find(check => !check.ok)?.name ?? 'Esperando validación de riesgo.';
  if (setupChecks.every(check => check.ok)) {
    const entry = price;
    const stopBuffer = Math.max(m15.atr * 0.08, quote.spread * 1.5);
    const stop = bias === 'BULLISH' ? sweep.extreme - stopBuffer : sweep.extreme + stopBuffer;
    const risk = Math.abs(entry - stop);
    const target = nearestLiquidity(m15.pivots, bias, entry);
    const reward = target === null ? 0 : Math.abs(target - entry);
    const rr = risk > 0 ? reward / risk : 0;
    if (target !== null && target > 0 && rr >= 2) {
      setup = {
        direction: bias, entry, stop, target, rr,
        fvgId: fvg.id, sweepId: sweep.id,
        createdAt: Date.now(),
      };
      reason = 'Confluencias completas y objetivo estructural con RR mínimo 2:1.';
    } else {
      reason = target === null ? 'No hay liquidez objetivo confirmada para calcular el RR.' : `RR estructural ${rr.toFixed(2)}:1 inferior a 2:1.`;
    }
  }

  return {
    status: setup ? 'SETUP' : 'NO_TRADE',
    direction: setup?.direction ?? bias,
    reason,
    frames,
    overlays: allOverlays,
    checks: setupChecks,
    setup,
    bias,
  };
}