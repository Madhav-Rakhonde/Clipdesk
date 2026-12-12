import dns from 'node:dns/promises';
import net from 'node:net';
import * as cheerio from 'cheerio';

const MAX_REDIRECTS = 4;
const FETCH_TIMEOUT_MS = 12_000;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_CHARS = 14_000;
const MIN_TEXT_CHARS = 80;

export function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback, or reserved range.
 */
export function isPrivateIp(ip) {
  const normalized = ip.trim().toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    return isPrivateIp(normalized.slice(7));
  }

  const version = net.isIP(normalized);
  if (version === 4) {
    const [a, b] = normalized.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }

  if (version === 6) {
    return (
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80')
    );
  }

  return true;
}

/**
 * Validates that a user-supplied URL is http/https and does not resolve to local or private networks.
 */
export async function validatePublicUrl(rawUrl, lookupFn = dns.lookup) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw httpError(400, 'Please enter a webpage URL.');
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048) {
    throw httpError(400, 'URL is too long.');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw httpError(400, 'Enter a valid URL starting with http:// or https://.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw httpError(400, 'Only http:// and https:// URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw httpError(400, 'URLs containing credentials are not allowed.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw httpError(403, 'Local or internal addresses cannot be scraped.');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw httpError(403, 'Private or reserved IP addresses cannot be scraped.');
    }
    return parsed;
  }

  let records;
  try {
    records = await lookupFn(host, { all: true });
  } catch {
    throw httpError(422, `Could not resolve host "${host}". Check the URL and try again.`);
  }

  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw httpError(403, 'Target host resolves to a restricted network address.');
  }

  return parsed;
}

async function readResponseWithLimit(response, maxBytes) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw httpError(413, 'Webpage exceeds the 2 MB size limit.');
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Extracts clean title, description, word count, and main readable text from HTML.
 */
export function extractArticleFromHtml(html, pageUrl) {
  const $ = cheerio.load(html);

  const rawTitle =
    $('meta[property="og:title"]').attr('content') ||
    $('title').first().text() ||
    $('h1').first().text() ||
    '';
  const title = rawTitle.replace(/\s+/g, ' ').trim() || new URL(pageUrl).hostname;

  const description = (
    $('meta[name="description"]').attr('content') ||
    $('meta[property="og:description"]').attr('content') ||
    ''
  )
    .replace(/\s+/g, ' ')
    .trim();

  // Strip non-content markup before measuring candidate containers.
  $('script, style, noscript, svg, iframe, canvas, template, form, button, [aria-hidden="true"]').remove();

  const primary = $('article, main, [role="main"]').first();
  let container = primary;

  const cleanText = (node) => {
    const clone = node.clone();
    clone.find('nav, footer, aside').remove();
    clone.find('p, div, li, h1, h2, h3, h4, h5, h6, blockquote, section, tr, br').after('\n');
    return clone
      .text()
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  };

  let text = container.length ? cleanText(container) : '';
  if (text.length < 200) {
    const body = $('body').first();
    const fallbackRoot = body.length ? body : $.root();
    const bodyClone = fallbackRoot.clone();
    bodyClone.find('header').remove();
    const bodyText = cleanText(bodyClone);
    if (bodyText.length > text.length) {
      text = bodyText;
    }
  }

  if (text.length < MIN_TEXT_CHARS && description.length >= MIN_TEXT_CHARS) {
    text = description;
  }

  if (text.length < MIN_TEXT_CHARS) {
    throw httpError(
      422,
      'Could not extract enough readable text from this page. It may require JavaScript or restrict automated access.'
    );
  }

  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const content = text.length > MAX_TEXT_CHARS ? `${text.slice(0, MAX_TEXT_CHARS)}\n[Truncated]` : text;
  const excerpt = text.slice(0, 600) + (text.length > 600 ? '...' : '');

  return {
    title,
    wordCount,
    content,
    excerpt,
  };
}

/**
 * Fetches a public webpage (validating redirects) and extracts its main text.
 */
export async function scrapeUrl(rawUrl) {
  let currentUrl = await validatePublicUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let response;
    try {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          'User-Agent': 'Clipdesk/1.0 (+https://github.com/Madhav-Rakhonde/Clipdesk)',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw httpError(504, 'The target webpage took too long to respond.');
      }
      throw httpError(502, 'Could not connect to the target webpage.');
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw httpError(502, 'Target webpage returned an invalid redirect.');
      }
      if (hop === MAX_REDIRECTS) {
        throw httpError(502, 'Target webpage redirected too many times.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = await validatePublicUrl(nextUrl);
      continue;
    }

    if (!response.ok) {
      throw httpError(
        502,
        `Target webpage returned HTTP ${response.status}. It may block automated requests or be unavailable.`
      );
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isReadable =
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml+xml') ||
      contentType.includes('text/plain');

    if (contentType && !isReadable) {
      throw httpError(415, `Unsupported content type (${contentType.split(';')[0]}). Provide an HTML webpage.`);
    }

    const body = await readResponseWithLimit(response, MAX_HTML_BYTES);
    const extracted = extractArticleFromHtml(body, currentUrl.toString());

    return {
      url: currentUrl.toString(),
      hostname: currentUrl.hostname.replace(/^www\./, ''),
      ...extracted,
    };
  }

  throw httpError(502, 'Failed to fetch target webpage.');
}
