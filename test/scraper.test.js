import assert from 'node:assert/strict';
import test from 'node:test';
import { extractArticleFromHtml, isPrivateIp, validatePublicUrl } from '../lib/scraper.js';
import { createAppServer } from '../lib/server.js';
import { parseAiSummary } from '../lib/summarizer.js';

test('isPrivateIp detects loopback, private, and link-local addresses', () => {
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('10.0.0.5'), true);
  assert.equal(isPrivateIp('172.16.4.1'), true);
  assert.equal(isPrivateIp('192.168.1.10'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('::1'), true);
  assert.equal(isPrivateIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIp('93.184.216.34'), false);
  assert.equal(isPrivateIp('2606:2800:220:1:248:1893:25c8:1946'), false);
});

test('validatePublicUrl blocks non-http schemes and internal hosts', async () => {
  await assert.rejects(() => validatePublicUrl('file:///etc/passwd'), /http:\/\/ and https:\/\//);
  await assert.rejects(() => validatePublicUrl('http://localhost:3000'), /Local or internal/);
  await assert.rejects(() => validatePublicUrl('http://127.0.0.1/admin'), /Private or reserved/);
  await assert.rejects(
    () => validatePublicUrl('https://internal.example.com', async () => [{ address: '10.0.0.2', family: 4 }]),
    /restricted network/
  );

  const valid = await validatePublicUrl('https://example.com/article', async () => [
    { address: '93.184.216.34', family: 4 },
  ]);
  assert.equal(valid.hostname, 'example.com');
});

test('extractArticleFromHtml isolates article text and strips chrome', () => {
  const html = `
    <html>
      <head><title>Sample Essay — Clipdesk</title></head>
      <body>
        <nav>Home | About | Login</nav>
        <article>
          <h1>Why Small Tools Last</h1>
          <p>Small tools do one job cleanly without accumulating accidental complexity over years of maintenance.</p>
          <p>When interfaces stay honest, users trust the output and developers can reason about every edge case quickly.</p>
        </article>
        <footer>Copyright 2026</footer>
        <script>console.log("ignore me");</script>
      </body>
    </html>
  `;

  const result = extractArticleFromHtml(html, 'https://example.com/essay');
  assert.equal(result.title, 'Sample Essay — Clipdesk');
  assert.match(result.content, /Why Small Tools Last/);
  assert.match(result.content, /Small tools do one job cleanly/);
  assert.doesNotMatch(result.content, /Home \| About/);
  assert.doesNotMatch(result.content, /Copyright 2026/);
  assert.doesNotMatch(result.content, /ignore me/);
  assert.ok(result.wordCount >= 30);
});

test('parseAiSummary parses JSON and strips markdown code fences', () => {
  const fenced = '```json\n{"summary":"Short overview.","keyPoints":["Point A","Point B"]}\n```';
  assert.deepEqual(parseAiSummary(fenced), {
    summary: 'Short overview.',
    keyPoints: ['Point A', 'Point B'],
  });
});

test('HTTP server serves frontend and rejects unsafe /api/summarize requests', async () => {
  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /<title>Clipdesk/);

    const css = await fetch(`${baseUrl}/styles.css`);
    assert.equal(css.status, 200);
    const js = await fetch(`${baseUrl}/client.js`);
    assert.equal(js.status, 200);
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);

    const getApi = await fetch(`${baseUrl}/api/summarize`);
    assert.equal(getApi.status, 405);

    const badUrl = await fetch(`${baseUrl}/api/summarize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://127.0.0.1:8080' }),
    });
    assert.equal(badUrl.status, 403);
    const body = await badUrl.json();
    assert.match(body.error, /Private or reserved/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
