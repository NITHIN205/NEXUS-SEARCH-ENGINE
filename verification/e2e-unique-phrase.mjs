// Verifies search only returns what the user uploaded: empty index -> nothing; unique phrase -> found;
// after delete -> gone. Run against an EMPTY backend (fresh database / fresh stand-in).
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';

const BASE = process.env.NEXUS_WEB ?? 'http://localhost:5173/';
const API = process.env.NEXUS_API ?? 'http://localhost:8080';
const OUT = process.env.NEXUS_SHOTS ?? '/tmp/shots';
const PHRASE = 'zephyrine quokka lattice';
fs.mkdirSync(OUT, { recursive: true });
const file = `${OUT}/unique-phrase-test.txt`;
fs.writeFileSync(file, `Field notes\n\nThe ${PHRASE} only appears in this test document, uploaded to verify indexing.\n`);

const fails = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ' — ' + d : ''}`); if (!ok) fails.push(n); };
const api = async (path, init) => (await fetch(API + path, init)).json();

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

const titles = () => page.$$eval('[data-testid=search-result] button.font-display', (els) => els.map((e) => e.textContent));
async function search(q, algo = 'BM25') {
  await page.goto(`${BASE}#/search?q=${encodeURIComponent(q)}&algo=${algo}&limit=10`);
  // Wait for the response for THIS algorithm (not the previous results still on screen during the transition).
  await page.waitForFunction((a) => {
    const root = document.querySelector('[data-testid=search-results]');
    return root && !document.querySelector('[data-testid=search-loading]') && root.textContent.includes(a) &&
      (root.querySelectorAll('[data-testid=search-result]').length > 0 || document.querySelector('[data-testid=search-empty]'));
  }, algo);
  await page.waitForTimeout(300);
  return titles();
}

// 1-2. Database / index contents before the test
const docs0 = await api('/api/documents');
const health0 = await api('/api/health');
check('Backend starts with no documents', docs0.length === 0, `${docs0.length} documents, ${health0.indexedDocuments} indexed, ${health0.vocabularySize} terms`);

// 3-4. "distributed systems" on the empty index
let r = await search('distributed systems');
check('"distributed systems" on empty index returns nothing', r.length === 0 && (await page.isVisible('[data-testid=search-empty]')));
check('Empty-index message shown', await page.isVisible('text=The index is empty'));
await page.screenshot({ path: `${OUT}/10-empty-index-search.png` });
const apiEmpty = await api('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'distributed systems', algorithm: 'BM25', limit: 10 }) });
check('API: totalResults 0 and no results', apiEmpty.totalResults === 0 && apiEmpty.results.length === 0, JSON.stringify({ total: apiEmpty.totalResults, N: apiEmpty.indexedDocuments }));

// 5. Upload a document with a unique phrase through the UI
await page.goto(`${BASE}#/documents`);
await page.setInputFiles('[data-testid=upload-input]', file);
await page.waitForSelector('[data-testid=upload-queue] > li[data-state=done]', { timeout: 15000 });
await page.waitForSelector('[data-testid=document-row]');
check('Upload indexed (1 document listed)', (await page.$$('[data-testid=document-row]')).length === 1);

// 6. Search the phrase with both algorithms
for (const algo of ['BM25', 'TF-IDF']) {
  r = await search(PHRASE, algo);
  const snippet = await page.textContent('[data-testid=search-result] p.text-sm');
  check(`${algo}: unique phrase returns the uploaded document`, r.length === 1 && r[0] === 'Unique phrase test', `${r.join(' | ')} · snippet: ${snippet?.trim().slice(0, 80)}`);
}
await page.screenshot({ path: `${OUT}/11-unique-phrase-found.png` });
r = await search('distributed systems');
check('"distributed systems" still returns nothing (no phantom documents)', r.length === 0);

// 7. Delete it and search again
await page.goto(`${BASE}#/documents`);
await page.click('[data-testid=delete-button]');
await page.click('[data-testid=confirm-delete]');
await page.waitForSelector('[data-testid=documents-empty]');
for (const algo of ['BM25', 'TF-IDF']) {
  r = await search(PHRASE, algo);
  check(`${algo}: deleted document no longer returned`, r.length === 0);
}
const health1 = await api('/api/health');
check('Index empty again after delete', health1.indexedDocuments === 0 && health1.vocabularySize === 0, `${health1.indexedDocuments} docs, ${health1.vocabularySize} terms`);
await page.screenshot({ path: `${OUT}/12-after-delete.png` });

check('No console errors', errors.length === 0, errors.join(' || '));
await browser.close();
console.log(`\n${fails.length === 0 ? 'ALL PASSED' : fails.length + ' FAILED'}`);
process.exit(fails.length ? 1 : 0);
