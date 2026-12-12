import { httpError } from './scraper.js';

const AI_TIMEOUT_MS = 20_000;

function buildPrompt({ title, url, content }) {
  return [
    'Distill the following scraped webpage into a crisp, accurate summary.',
    'Use ONLY facts present in the provided text. Do not invent details.',
    'Respond with valid JSON matching this exact schema:',
    '{"summary": "2-3 concise sentences explaining what the page is about and its main conclusion.", "keyPoints": ["3 to 5 brief, specific takeaway strings"]}',
    '',
    `Title: ${title}`,
    `URL: ${url}`,
    '',
    'Extracted text:',
    content,
  ].join('\n');
}

export function parseAiSummary(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');

  try {
    const parsed = JSON.parse(cleaned);
    if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
      const keyPoints = Array.isArray(parsed.keyPoints)
        ? parsed.keyPoints.map((item) => String(item).trim()).filter(Boolean).slice(0, 6)
        : [];
      return {
        summary: parsed.summary.trim(),
        keyPoints,
      };
    }
  } catch {
    // Fall back to plain prose if the model ignored JSON formatting.
  }

  if (!cleaned) {
    throw httpError(502, 'AI provider returned an empty summary.');
  }

  return {
    summary: cleaned,
    keyPoints: [],
  };
}

/**
 * Summarizes extracted webpage content using the free-tier Google Gemini API.
 */
export async function summarizeArticle(article) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw httpError(
      500,
      'No AI API key configured. Add GEMINI_API_KEY (free at aistudio.google.com) to your .env file.'
    );
  }

  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: buildPrompt(article) }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 600,
          responseMimeType: 'application/json',
        },
      }),
    });
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw httpError(504, 'Gemini API timed out while generating the summary.');
    }
    throw httpError(502, 'Failed to reach Gemini API.');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const msg = data?.error?.message || `Gemini API error (HTTP ${response.status})`;
    throw httpError(response.status === 429 ? 429 : 502, msg);
  }

  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  return {
    provider: 'Google Gemini',
    model,
    ...parseAiSummary(text),
  };
}
