# Clipdesk — AI Web Scraper & Summarizer

A full-stack web application that fetches any public webpage, extracts its main readable text, and summarizes it using the free-tier Google Gemini API.

## Tech Stack

- **Frontend:** Semantic HTML, custom editorial CSS (`public/styles.css`), vanilla ES module JS (`public/client.js`)
- **Backend:** Node.js HTTP server (`lib/server.js`) + serverless API endpoint (`api/summarize.js`)
- **Scraping:** Native `fetch` with SSRF/redirect validation + `cheerio` (`lib/scraper.js`)
- **AI Integration:** Google Gemini API (`gemini-3.5-flash-lite`) via REST (`lib/summarizer.js`)

## Project Structure

```text
├── api/summarize.js     # POST /api/summarize endpoint (Vercel + local Node)
├── lib/
│   ├── scraper.js       # Public URL validation, HTML fetch, text extraction
│   ├── server.js        # Local & Render/Fly.io server serving frontend + backend API
│   └── summarizer.js    # Free-tier Google Gemini summarization client
├── public/              # Static frontend (index.html, styles.css, client.js)
├── test/scraper.test.js # Unit tests for SSRF checks, HTML extraction, AI parsing
├── .env.example         # Environment variable template
└── vercel.json          # Vercel outputDirectory and function configuration
```

## Running Locally

### Prerequisites

- **Node.js 20.17+ / 22+** (built on Node 22)
- A free **Google Gemini** API key: https://aistudio.google.com/apikey

### 1. Install dependencies

```bash
npm install
```

### 2. Configure `.env`

Create a `.env` file in the **project root** (same folder as `package.json`) by copying `.env.example`:

```bash
cp .env.example .env
```

Open `.env` and add your free API key:

```env
GEMINI_API_KEY=your_actual_gemini_api_key
```

### 3. Start the frontend and backend

The single Node server serves both the frontend UI (`/`) and the backend API (`/api/summarize`):

```bash
npm start
```

For auto-reload during development:

```bash
npm run dev
```

Open **http://localhost:3000** in your browser.

### 4. Run tests

```bash
npm test
```

## API Reference

### `POST /api/summarize`

Request body:

```json
{
  "url": "https://paulgraham.com/read.html"
}
```

Response (`200 OK`):

```json
{
  "url": "https://paulgraham.com/read.html",
  "hostname": "paulgraham.com",
  "title": "Read",
  "wordCount": 512,
  "excerpt": "...",
  "summary": "...",
  "keyPoints": ["..."],
  "provider": "Google Gemini",
  "model": "gemini-3.5-flash-lite"
}
```

## Deploying

### Option A: Vercel (Recommended)

1. Push this repository to GitHub.
2. Import the repository in [Vercel](https://vercel.com/new).
3. Leave Build Command empty and Output Directory as `public` (Vercel automatically serves `public/` and deploys `api/summarize.js` as `/api/summarize`).
4. In **Project Settings → Environment Variables**, add `GEMINI_API_KEY`.
5. Click **Deploy**.

### Option B: Render / Fly.io

1. Push this repository to GitHub.
2. Create a new **Web Service** pointing to the repo.
3. Build Command: `npm install`
4. Start Command: `npm start`
5. Add `GEMINI_API_KEY` in Environment Variables.
