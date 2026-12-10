import { CONFIG } from './config.js';

function parseJsonContent(content) {
  const raw = String(content ?? '').trim();
  if (!raw) throw new Error('OpenRouter devolvió contenido vacío. Comprueba el modelo seleccionado y vuelve a intentar.');

  // Primero acepta JSON puro o bloques Markdown ```json.
  const unfenced = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  try {
    const parsed = JSON.parse(unfenced);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch { /* intenta extraer el primer objeto JSON completo */ }

  // Extrae un objeto equilibrando llaves, sin confundirse con llaves dentro de strings.
  const first = unfenced.indexOf('{');
  if (first >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = first; i < unfenced.length; i += 1) {
      const ch = unfenced[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(unfenced.slice(first, i + 1));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
          } catch { break; }
        }
      }
    }
  }
  throw new Error(`OpenRouter no devolvió JSON válido. Respuesta recibida: ${raw.slice(0, 220)}`);
}

function cleanText(value, maxLength = 500) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, maxLength) : '';
}

export async function requestAiAnalysis({ apiKey, model, quote, analysis }) {
  if (!apiKey || !String(apiKey).trim()) throw new Error('Falta la clave de OpenRouter. Abre Configuración.');
  if (!quote || !analysis?.frames) throw new Error('No hay datos de mercado suficientes para analizar.');

  const validIds = new Set((analysis.overlays ?? []).map(item => item.id));
  const context = {
    symbol: quote.symbol,
    quote: { bid: quote.bid, ask: quote.ask, mid: quote.mid, spread: quote.spread, ageSeconds: Math.round(quote.ageSeconds), marketState: quote.marketState },
    engine: { status: analysis.status, direction: analysis.direction, reason: analysis.reason, setup: analysis.setup },
    frames: Object.fromEntries(Object.entries(analysis.frames).map(([id, frame]) => [id, {
      ready: frame.ready,
      direction: frame.direction,
      structure: frame.structure ? { event: frame.structure.event, direction: frame.structure.direction, level: frame.structure.level?.price ?? null } : null,
      latestClosed: frame.bars?.slice(-3).map(bar => ({ openTime: new Date(bar.openTime).toISOString(), open: bar.open, high: bar.high, low: bar.low, close: bar.close })),
      fvgs: frame.fvgs?.slice(-3).map(({ id: overlayId, direction, top, bottom }) => ({ id: overlayId, direction, top, bottom })),
      sweeps: frame.sweeps?.slice(-3).map(({ id: overlayId, direction, level }) => ({ id: overlayId, direction, level })),
    }])),
    validAnnotationIds: [...validIds],
  };

  const system = [
    'Eres el analista explicativo de EXPECTER para XAUUSD. Responde en español.',
    'Usa exclusivamente los datos JSON proporcionados. No inventes precios, velas, noticias, indicadores ni niveles.',
    'No des órdenes, no recomiendes apalancamiento y no sustituyas el estado del motor determinista.',
    'Si engine.status es NO_TRADE, tu bias debe ser WAIT aunque tengas una opinión direccional.',
    'highlightIds solo puede contener elementos exactos de validAnnotationIds. Nunca generes IDs ni niveles propios.',
    'Devuelve solo JSON con: headline (máx 80 caracteres), bias (WAIT/LONG/SHORT), summary (máx 500 caracteres), risks (array hasta 3 frases), highlightIds (array).',
  ].join(' ');

  const response = await fetch(CONFIG.openRouterEndpoint, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${String(apiKey).trim()}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': globalThis.location?.origin ?? 'https://localhost',
      'X-Title': CONFIG.appName,
    },
    body: JSON.stringify({
      model: String(model || CONFIG.defaultAiModel).trim(),
      temperature: 0.2,
      max_tokens: 650,
      // Fuerza salida JSON; require_parameters evita rutas que ignoren este formato.
      response_format: { type: 'json_object' },
      provider: { require_parameters: true },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify(context) },
      ],
    }),
    signal: AbortSignal.timeout(30000),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || `OpenRouter respondió HTTP ${response.status}.`;
    throw new Error(message);
  }
  const message = payload?.choices?.[0]?.message;
  if (message?.refusal) throw new Error(`El modelo rechazó el análisis: ${String(message.refusal).slice(0, 180)}`);
  const rawContent = message?.content;
  const content = Array.isArray(rawContent)
    ? rawContent.map(part => typeof part === 'string' ? part : part?.text ?? '').join('\n')
    : rawContent;
  const parsed = parseJsonContent(content);
  const allowedBias = new Set(['WAIT', 'LONG', 'SHORT']);
  let bias = String(parsed.bias ?? 'WAIT').toUpperCase();
  if (!allowedBias.has(bias)) bias = 'WAIT';
  if (analysis.status !== 'SETUP') bias = 'WAIT';
  const highlightIds = Array.isArray(parsed.highlightIds)
    ? parsed.highlightIds.filter(id => typeof id === 'string' && validIds.has(id)).slice(0, 8)
    : [];

  return {
    headline: cleanText(parsed.headline, 80) || 'Lectura técnica completada',
    bias,
    summary: cleanText(parsed.summary, 500) || 'La IA no proporcionó un resumen.',
    risks: Array.isArray(parsed.risks) ? parsed.risks.map(item => cleanText(item, 140)).filter(Boolean).slice(0, 3) : [],
    highlightIds,
    model: String(model || CONFIG.defaultAiModel).trim(),
    createdAt: Date.now(),
  };
}
