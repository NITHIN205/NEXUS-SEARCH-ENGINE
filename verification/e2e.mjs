// Browser verification of the real NEXUS React UI (Playwright + headless Chromium).
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';

const BASE = 'http://localhost:5173/';
const OUT = '/tmp/shots';
// Test fixtures written for this harness (verification/fixtures). Never loaded by the application itself.
const CORPUS = process.env.NEXUS_FIXTURES ?? new URL('./fixtures', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));

// 1. Landing renders + particle animation
await page.goto(BASE);
await page.waitForSelector('[data-testid=landing]');
await page.waitForTimeout(2500);
check('React app renders landing', await page.isVisible('text=An intelligent document retrieval engine'));
const canvasStats = async () => page.evaluate(() => {
  const c = document.querySelector('[data-testid=particle-network]');
  const ctx = c.getContext('2d');
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let lit = 0, sum = 0;
  for (let i = 3; i < d.length; i += 4 * 7) if (d[i] > 0) { lit++; sum += d[i - 3] + d[i - 2] * 3 + d[i - 1] * 7; }
  return { lit, sum, w: c.width, h: c.height, z: getComputedStyle(c).zIndex, pe: getComputedStyle(c).pointerEvents };
});
const a = await canvasStats();
await page.waitForTimeout(600);
const b = await canvasStats();
check('Particle canvas draws pixels', a.lit > 500, `${a.lit} lit samples, ${a.w}x${a.h}`);
check('Particle canvas animates between frames', a.sum !== b.sum);
check('Canvas is behind UI and ignores pointer', a.pe === 'none', `pointer-events=${a.pe}`);
await page.waitForSelector('[data-testid=system-status]:has-text("Online")');
check('System status indicator shows Online', true);
await page.screenshot({ path: `${OUT}/01-landing.png` });

// 2. Empty query validation
await page.click('[data-testid=search-submit]');
check('Empty query is rejected client-side', await page.isVisible('text=Enter a search query.'));

// 3. Upload documents (one invalid)
await page.click('nav >> text=Documents');
await page.waitForSelector('[data-testid=documents-empty]');
check('Documents page shows empty state', true);
const files = ['raft-consensus.txt', 'distributed-systems-primer.txt', 'inverted-index.txt', 'pasta-recipe.txt', 'kubernetes-scheduling.docx', 'bm25-explained.pdf', 'photo.png'].map((f) => `${CORPUS}/${f}`);
await page.setInputFiles('[data-testid=upload-input]', files);
await page.waitForFunction(() => {
  const rows = [...document.querySelectorAll('[data-testid=upload-queue] > li')];
  return rows.length === 7 && rows.every((r) => ['done', 'error'].includes(r.dataset.state));
}, null, { timeout: 15000 });
const states = await page.$$eval('[data-testid=upload-queue] > li', (rows) => rows.map((r) => r.dataset.state));
check('6 supported files indexed', states.filter((s) => s === 'done').length === 6, states.join(','));
check('Unsupported .png rejected with message', await page.isVisible('text=Unsupported format .png'));
await page.waitForFunction(() => document.querySelectorAll('[data-testid=document-row]').length === 6);
check('Document table lists 6 documents', true);
await page.screenshot({ path: `${OUT}/02-documents.png`, fullPage: true });

// 4. Document details drawer
await page.click('[data-testid=document-row] >> text=Bm25 explained');
await page.waitForSelector('[data-testid=document-drawer] >> text=Top index terms');
check('Details drawer shows extracted PDF text', await page.isVisible('[data-testid=document-drawer] >> text=Okapi BM25 is a ranking function'));
await page.screenshot({ path: `${OUT}/03-drawer.png` });
await page.keyboard.press('Escape');
await page.waitForSelector('[data-testid=document-drawer]', { state: 'detached' });

// 5. BM25 search via Enter
await page.click('nav >> text=Search');
await page.fill('[data-testid=search-input]', 'distributed systems');
await page.press('[data-testid=search-input]', 'Enter');
await page.waitForSelector('[data-testid=search-results]');
const bm25Titles = await page.$$eval('[data-testid=search-result] button.font-display', (els) => els.map((e) => e.textContent));
const bm25Scores = await page.$$eval('[data-testid=result-score]', (els) => els.map((e) => Number(e.textContent)));
check('BM25 returns ranked results', bm25Titles.length >= 3, bm25Titles.join(' | '));
check('BM25 scores are descending', bm25Scores.every((s, i) => i === 0 || bm25Scores[i - 1] >= s), bm25Scores.join(', '));
check('Pasta recipe not matched', !bm25Titles.some((t) => t.includes('pasta')));
check('Results show BM25 and server time', await page.isVisible('[data-testid=search-results] >> text=BM25') && await page.isVisible('text=Server time'));
check('Snippet highlights present', (await page.$$('[data-testid=search-result] mark')).length > 0);
await page.screenshot({ path: `${OUT}/04-results-bm25.png`, fullPage: true });

// 6. TF-IDF
await page.click('[data-testid=algo-TF-IDF]');
await page.click('[data-testid=search-submit]');
await page.waitForFunction(() => location.hash.includes('algo=TF-IDF'));
await page.waitForSelector('[data-testid=search-results] >> text=TF-IDF');
const tfScores = await page.$$eval('[data-testid=result-score]', (els) => els.map((e) => Number(e.textContent)));
check('TF-IDF returns its own scores', tfScores.length > 0 && tfScores[0] !== bm25Scores[0], tfScores.join(', '));
await page.screenshot({ path: `${OUT}/05-results-tfidf.png` });

// 7. Limit selector + no-match empty state
await page.selectOption('[data-testid=limit-select]', '5');
await page.fill('[data-testid=search-input]', 'quantum chromodynamics');
await page.press('[data-testid=search-input]', 'Enter');
await page.waitForSelector('[data-testid=search-empty]');
check('No-match empty state renders', true);
check('Limit stored in URL', (await page.evaluate(() => location.hash)).includes('limit=5'));

// 8. Back to landing
await page.click('[data-testid=back-to-landing]');
await page.waitForSelector('[data-testid=landing]');
check('Back button returns to landing', true);

// 9. Delete + verify not searchable
await page.click('nav >> text=Documents');
await page.waitForSelector('[data-testid=document-row]');
const raftRow = page.locator('[data-testid=document-row]', { hasText: 'Raft consensus' });
await raftRow.locator('[data-testid=delete-button]').click();
await raftRow.locator('[data-testid=confirm-delete]').click();
await page.waitForSelector('[data-testid=documents-notice] >> text=deleted');
check('Delete removes row', (await page.$$('[data-testid=document-row]')).length === 5);
await page.click('nav >> text=Search');
await page.fill('[data-testid=search-input]', 'raft leader election');
await page.press('[data-testid=search-input]', 'Enter');
await page.waitForSelector('[data-testid=search-results]');
const afterDelete = await page.$$eval('[data-testid=search-result] button.font-display', (els) => els.map((e) => e.textContent));
check('Deleted document no longer searchable', !afterDelete.some((t) => t.includes('Raft')), afterDelete.join(' | ') || '(no results)');

// 10. Rebuild
await page.click('nav >> text=Documents');
await page.click('[data-testid=rebuild-index]');
await page.click('[data-testid=confirm-rebuild]');
await page.waitForSelector('[data-testid=documents-notice] >> text=Index rebuilt');
check('Rebuild index reports result', true, await page.textContent('[data-testid=documents-notice]'));

// 11. Dashboard
await page.click('nav >> text=Dashboard');
await page.waitForSelector('[data-testid=metric-tile]');
await page.waitForTimeout(1200);
check('Dashboard renders 6 metric tiles', (await page.$$('[data-testid=metric-tile]')).length === 6);
check('Recent searches listed', await page.isVisible('text=raft leader election'));
await page.screenshot({ path: `${OUT}/06-dashboard.png`, fullPage: true });

// 12. Mobile landing
const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
await mobile.goto(BASE);
await mobile.waitForSelector('[data-testid=landing]');
await mobile.waitForTimeout(1500);
const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
check('Mobile landing has no horizontal overflow', !overflow);
await mobile.screenshot({ path: `${OUT}/07-mobile.png`, fullPage: true });
await mobile.close();

check('No console errors during session', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' || '));
fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
