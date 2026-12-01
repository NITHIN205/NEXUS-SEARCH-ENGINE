// Checks for the cinematic redesign, run against a FRESH backend (uploads the fixtures itself).
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';

const BASE = process.env.NEXUS_WEB ?? 'http://localhost:5173/';
const API = process.env.NEXUS_API ?? 'http://localhost:8080';
const OUT = process.env.NEXUS_SHOTS ?? '/tmp/shots';
const FIX = process.env.NEXUS_FIXTURES ?? new URL('./fixtures', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });

const fails = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ' — ' + d : ''}`); if (!ok) fails.push(n); };
const post = (q, algorithm, limit) => fetch(`${API}/api/search`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q, algorithm, limit }) }).then((r) => r.json());

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

// Landing: wordmark, 3D core renders and animates, telemetry panel
await page.goto(BASE);
await page.waitForSelector('[data-testid=landing]');
await page.waitForTimeout(2000);
check('Custom wordmark rendered', await page.isVisible('[data-testid=wordmark]'));
const coreStats = () => page.evaluate(() => {
  const c = document.querySelector('[data-testid=intelligence-core]');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let lit = 0, sum = 0;
  for (let i = 3; i < d.length; i += 4 * 5) if (d[i] > 0) { lit++; sum += d[i - 3] + 3 * d[i - 2] + 7 * d[i - 1]; }
  return { lit, sum, w: c.width, h: c.height };
});
const c1 = await coreStats();
await page.mouse.move(1100, 450);
await page.waitForTimeout(700);
const c2 = await coreStats();
check('3D intelligence core draws', c1.lit > 2000, `${c1.lit} lit samples on ${c1.w}x${c1.h}`);
check('3D core animates / reacts to pointer', c1.sum !== c2.sum);
check('Telemetry panel present', await page.isVisible('[data-testid=system-panel]'));
await page.screenshot({ path: `${OUT}/20-landing.png` });

// Ingestion pipeline: upload fixtures, every pipeline stage done for successes
await page.click('nav >> text=Documents');
await page.waitForSelector('[data-testid=ingestion-diagram]');
const files = fs.readdirSync(FIX).filter((f) => /\.(txt|pdf|docx|png)$/.test(f)).map((f) => `${FIX}/${f}`);
await page.setInputFiles('[data-testid=upload-input]', files);
await page.waitForFunction((n) => {
  const rows = [...document.querySelectorAll('[data-testid=upload-queue] > li')];
  return rows.length === n && rows.every((r) => ['done', 'error'].includes(r.dataset.state));
}, files.length, { timeout: 20000 });
const pipelines = await page.$$eval('[data-testid=upload-queue] > li', (rows) => rows.map((r) => ({ state: r.dataset.state, stages: [...r.querySelectorAll('[data-stage]')].map((s) => s.dataset.stage) })));
const done = pipelines.filter((p) => p.state === 'done');
check('Successful uploads complete all 6 pipeline stages', done.length === files.length - 1 && done.every((p) => p.stages.length === 6 && p.stages.every((s) => s === 'done')));
const failed = pipelines.find((p) => p.state === 'error');
check('Rejected file fails at the Upload stage', failed?.stages[0] === 'failed', failed?.stages.join(','));
await page.screenshot({ path: `${OUT}/21-documents.png`, fullPage: true });

// Search: results, top card, spectrum, no duplicates, scores identical to the API
await page.goto(`${BASE}#/search?q=distributed%20systems&algo=BM25&limit=10`);
await page.waitForSelector('[data-testid=search-results]');
await page.waitForTimeout(900);
const ranks = await page.$$eval('[data-testid=search-result]', (els) => els.map((e) => Number(e.dataset.rank)));
const uiScores = await page.$$eval('[data-testid=result-score]', (els) => els.map((e) => e.textContent.trim()));
const api = await post('distributed systems', 'BM25', 10);
check('UI shows exactly the API results, in order', ranks.length === api.results.length && ranks.every((r, i) => r === i + 1), `${ranks.length} cards / ${api.results.length} API results`);
check('Scores match backend (rounded)', uiScores[0] === (api.results[0].score >= 1 ? api.results[0].score.toFixed(3) : api.results[0].score.toFixed(4)), `${uiScores[0]} vs ${api.results[0].score}`);
check('No duplicate documents', new Set(api.results.map((r) => r.documentId)).size === ranks.length);
check('Top result featured', await page.isVisible('[data-testid=search-result][data-rank="1"] >> text=Top match'));
check('Relevance spectrum shows one bar per result', (await page.$$('[data-testid=relevance-spectrum] [role=listitem]')).length === ranks.length);
await page.click('[data-testid=search-result][data-rank="1"] [data-testid=toggle-preview]');
await page.waitForSelector('[data-testid=result-preview] >> text=Indexed content');
check('Expandable preview loads indexed content from the backend', true);
await page.screenshot({ path: `${OUT}/22-results.png`, fullPage: true });

// Top-K = 1 and 5
for (const k of [1, 5]) {
  await page.goto(`${BASE}#/search?q=distributed%20systems&algo=TF-IDF&limit=${k}`);
  await page.waitForSelector('[data-testid=search-results]');
  const n = (await page.$$('[data-testid=search-result]')).length;
  const expected = Math.min(k, (await post('distributed systems', 'TF-IDF', k)).totalResults);
  check(`Top-K = ${k} shows ${expected} result(s)`, n === expected, `${n} shown`);
}

// Suggestions from real history and document titles
await page.goto(BASE);
await page.waitForSelector('[data-testid=search-input]');
await page.click('[data-testid=search-input]');
await page.fill('[data-testid=search-input]', '');
await page.waitForSelector('[data-testid=search-suggestions]');
check('Recent queries suggested on focus', await page.isVisible('[data-testid=search-suggestions] >> text=distributed systems'));
await page.fill('[data-testid=search-input]', 'raft');
await page.waitForSelector('[data-testid=search-suggestions] >> text=Raft consensus');
check('Document title suggested while typing', true);
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
await page.waitForSelector('[data-testid=search-results]');
check('Choosing a suggestion runs the search', (await page.evaluate(() => new URLSearchParams(location.hash.split('?')[1]).get('q'))) === 'Raft consensus');

// History page
await page.click('nav >> text=History');
await page.waitForSelector('[data-testid=history-row]');
const histRows = (await page.$$('[data-testid=history-row]')).length;
const histApi = await (await fetch(`${API}/api/search/history?limit=200`)).json();
check('History lists every recorded search', histRows === histApi.length, `${histRows} rows / ${histApi.length} recorded`);
await page.click('[role=tab] >> text=TF-IDF');
const tfRows = (await page.$$('[data-testid=history-row]')).length;
check('History filter by algorithm', tfRows === histApi.filter((h) => h.algorithm === 'TF-IDF').length, `${tfRows}`);
await page.screenshot({ path: `${OUT}/23-history.png`, fullPage: true });
await page.click('[data-testid=history-row] button');
await page.waitForSelector('[data-testid=search-results]');
check('Re-running from history opens results', true);

// Dashboard
await page.click('nav >> text=Dashboard');
await page.waitForSelector('[data-testid=algorithm-comparison]');
await page.waitForTimeout(1200);
for (const id of ['search-activity', 'health-panel', 'algorithm-panel', 'ingestion-panel', 'terms-panel', 'recent-searches']) {
  check(`Dashboard panel ${id}`, await page.isVisible(`[data-testid=${id}]`));
}
check('Charts render as SVG', (await page.$$('[data-testid=search-activity] svg, [data-testid=ingestion-panel] svg')).length >= 2);
await page.screenshot({ path: `${OUT}/24-dashboard.png`, fullPage: true });

check('No console errors', errors.length === 0, errors.slice(0, 3).join(' || '));
await browser.close();
console.log(`\n${fails.length === 0 ? 'ALL PASSED' : fails.length + ' FAILED'}`);
process.exit(fails.length ? 1 : 0);
