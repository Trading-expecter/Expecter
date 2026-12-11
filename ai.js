import { CONFIG } from './config.js';

function parseJsonContent(content) {
  const raw = String(content ?? '').trim();
  if (!raw) throw new Error('Groq devolvió contenido vacío. Revisa tu clave y el modelo.');

  const unfenced = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try {
    const parsed = JSON.parse(unfenced);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch { }

  const first = unfenced.indexOf('{');
  if (first >= 0) {
    let depth = 0, inString = false, escaped = false;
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
  throw new Error(`Groq no devolvió JSON válido. Respuesta: ${raw.slice(0, 220)}`);
}

function cleanText(value, maxLength = 500) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, maxLength) : '';
}

export async function requestAiAnalysis({ apiKey, model, quote, analysis }) {
  if (!apiKey || !String(apiKey).trim()) throw new Error('Falta la clave de Groq. Abre Configuración.');
  if (!quote || !analysis?.frames) throw new Error('No hay datos de mercado suficientes para analizar.');

  const validIds = new Set((analysis.overlays ?? []).map(item => item.id));
  const context = {
    symbol: quote.symbol,
    quote: { bid: quote.bid, ask: quote.ask, mid: quote.mid, spread: quote.spread, ageSeconds: Math.round(quote.ageSeconds), marketState: quote.marketState },
    engine: { status: analysis.status, direction: analysis.direction, reason: analysis.reason, setup: analysis.setup },
    frames: Object.fromEntries(Object.entries(analysis.frames).map(([id, frame]) => [id, {
      ready: frame.ready, direction: frame.direction,
      structure: frame.structure ? { event: frame.structure.event, direction: frame.structure.direction, level: frame.structure.level?.price ?? null } : null,
      latestClosed: frame.bars?.slice(-3).map(bar => ({ openTime: new Date(bar.openTime).toISOString(), open: bar.open, high: bar.high, low: bar.low, close: bar.close })),
      fvgs: frame.fvgs?.slice(-3).map(({ id: overlayId, direction, top, bottom }) => ({ id: overlayId, direction, top, bottom })),
      sweeps: frame.sweeps?.slice(-3).map(({ id: overlayId, direction, level }) => ({ id: overlayId, direction, level })),
    }])),
    validAnnotationIds: [...validIds],
  };

  const system = [
    'Eres el Gestor de Riesgo principal de EXPECTER para XAUUSD. Responde en español.',
    'Tu trabajo es auditar la señal generada por el motor técnico y dar el veredicto final.',
    'Si engine.status es NO_TRADE, tu veredicto DEBE ser WAIT.',
    'Si engine.status es SETUP, analiza la calidad del patrón. Si crees que es seguro, emite APPROVE. Si el contexto parece falso o muy riesgoso, emite REJECT.',
    'Usa exclusivamente los datos JSON proporcionados. No inventes precios ni niveles.',
    'Devuelve SOLO un objeto JSON válido.'
  ].join(' ');

  const response = await fetch(CONFIG.aiEndpoint, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${String(apiKey).trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: String(model || CONFIG.defaultAiModel).trim(),
      temperature: 0.1,
      top_p: 0.95,
      max_tokens: 2048,
      reasoning_effort: 'none',
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'auditoria_expecter',
          strict: true,
          schema: {
            type: 'object',
            properties: {
              verdict: { type: 'string', enum: ['APPROVE', 'REJECT', 'WAIT'], description: 'APPROVE para operar, REJECT para vetar, WAIT si no hay setup' },
              headline: { type: 'string', description: 'Título corto máx 80 caracteres' },
              bias: { type: 'string', enum: ['LONG', 'SHORT', 'WAIT'] },
              summary: { type: 'string', description: 'Explicación de tu decisión, máx 500 caracteres' },
              risks: { type: 'array', items: { type: 'string' }, description: 'Razones por las que rechazas o precauciones' },
              highlightIds: { type: 'array', items: { type: 'string' }, description: 'IDs de validAnnotationIds' }
            },
            required: ['verdict', 'headline', 'bias', 'summary', 'risks', 'highlightIds'],
            additionalProperties: false
          }
        }
      },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify(context) },
      ],
    }),
    signal: AbortSignal.timeout(30000),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || `Groq respondió HTTP ${response.status}.`;
    throw new Error(message);
  }

  const message = payload?.choices?.[0]?.message;
  if (message?.refusal) throw new Error(`El modelo rechazó el análisis: ${String(message.refusal).slice(0, 180)}`);
  const parsed = parseJsonContent(message?.content);
  
  const allowedVerdicts = new Set(['APPROVE', 'REJECT', 'WAIT']);
  let verdict = String(parsed.verdict ?? 'WAIT').toUpperCase();
  if (!allowedVerdicts.has(verdict)) verdict = 'WAIT';
  
  if (analysis.status !== 'SETUP') verdict = 'WAIT';

  const highlightIds = Array.isArray(parsed.highlightIds)
    ? parsed.highlightIds.filter(id => typeof id === 'string' && validIds.has(id)).slice(0, 8)
    : [];

  return {
    verdict,
    headline: cleanText(parsed.headline, 80) || 'Auditoría completada',
    bias: verdict === 'WAIT' ? 'WAIT' : String(parsed.bias ?? 'WAIT').toUpperCase(),
    summary: cleanText(parsed.summary, 500) || 'Sin resumen.',
    risks: Array.isArray(parsed.risks) ? parsed.risks.map(item => cleanText(item, 140)).filter(Boolean).slice(0, 3) : [],
    highlightIds,
    model: String(model || CONFIG.defaultAiModel).trim(),
    createdAt: Date.now(),
  };
}