import { httpError, scrapeUrl } from '../lib/scraper.js';
import { summarizeArticle } from '../lib/summarizer.js';

const MAX_BODY_BYTES = 8 * 1024;

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return req.body ? JSON.parse(req.body) : {};
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      throw httpError(413, 'Request body too large.');
    }
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw httpError(400, 'Invalid JSON request body.');
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'Method not allowed. Use POST.' });
  }

  try {
    const body = await readJsonBody(req);
    const article = await scrapeUrl(body?.url);
    const ai = await summarizeArticle(article);

    return sendJson(res, 200, {
      url: article.url,
      hostname: article.hostname,
      title: article.title,
      wordCount: article.wordCount,
      excerpt: article.excerpt,
      summary: ai.summary,
      keyPoints: ai.keyPoints,
      provider: ai.provider,
      model: ai.model,
    });
  } catch (err) {
    if (Number.isInteger(err?.status)) {
      return sendJson(res, err.status, { error: err.message });
    }
    console.error('Unexpected /api/summarize error:', err);
    return sendJson(res, 500, { error: 'Unexpected server error while summarizing webpage.' });
  }
}
