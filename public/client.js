const el = (id) => document.getElementById(id);
const form = el('summarize-form');
const urlInput = el('url-input');
const submitBtn = el('submit-btn');
const copyBtn = el('copy-btn');
const sampleChips = document.querySelectorAll('.sample-chip');

let lastResult = null;

function setLoading(isLoading) {
  urlInput.disabled = isLoading;
  submitBtn.disabled = isLoading;
  submitBtn.textContent = isLoading ? 'Loading...' : 'Summarize';
  el('loading-state').hidden = !isLoading;
}

function showError(message) {
  el('error-message').textContent = message;
  el('error-state').hidden = false;
  el('result-sheet').hidden = true;
}

function renderResult(data) {
  lastResult = data;
  el('error-state').hidden = true;

  const sourceLink = el('source-link');
  sourceLink.href = /^https?:\/\//i.test(data.url) ? data.url : '#';
  sourceLink.textContent = `${data.hostname} ↗`;
  el('article-title').textContent = data.title;

  const words = Number(data.wordCount) || 0;
  const readMinutes = Math.max(1, Math.round(words / 220));
  el('word-count').textContent = `${words.toLocaleString()} words`;
  el('read-time').textContent = `~${readMinutes} min read`;
  el('ai-engine').textContent = `${data.provider} (${data.model})`;

  el('summary-text').textContent = data.summary;

  const keypointsList = el('keypoints-list');
  keypointsList.replaceChildren();
  const points = Array.isArray(data.keyPoints) ? data.keyPoints : [];
  if (points.length > 0) {
    for (const point of points) {
      const li = document.createElement('li');
      li.textContent = point;
      keypointsList.appendChild(li);
    }
    el('keypoints-wrap').hidden = false;
  } else {
    el('keypoints-wrap').hidden = true;
  }

  el('excerpt-text').textContent = data.excerpt || '';
  copyBtn.textContent = 'Copy summary';
  el('result-sheet').hidden = false;
}

async function handleSummarize(rawUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    showError('Please paste a webpage URL before clicking Summarize.');
    urlInput.focus();
    return;
  }

  const url = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
  urlInput.value = url;

  el('error-state').hidden = true;
  el('result-sheet').hidden = true;
  setLoading(true);

  try {
    const response = await fetch('/api/summarize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `Request failed (HTTP ${response.status}).`);
    }

    renderResult(data);
  } catch (err) {
    showError(err.message || 'Something went wrong while summarizing this URL.');
  } finally {
    setLoading(false);
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  handleSummarize(urlInput.value);
});

for (const chip of sampleChips) {
  chip.addEventListener('click', () => {
    const sampleUrl = chip.dataset.url || '';
    urlInput.value = sampleUrl;
    handleSummarize(sampleUrl);
  });
}

copyBtn.addEventListener('click', async () => {
  if (!lastResult) return;
  const lines = [
    lastResult.title,
    lastResult.url,
    '',
    lastResult.summary,
  ];
  if (Array.isArray(lastResult.keyPoints) && lastResult.keyPoints.length > 0) {
    lines.push('', 'Key Takeaways:');
    for (const pt of lastResult.keyPoints) {
      lines.push(`- ${pt}`);
    }
  }

  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    copyBtn.textContent = 'Copied';
    setTimeout(() => {
      copyBtn.textContent = 'Copy summary';
    }, 1800);
  } catch {
    copyBtn.textContent = 'Copy failed';
  }
});
