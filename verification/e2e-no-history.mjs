// Browser test: what the user typed earlier is never shown back. Usage: node e2e-no-history.mjs <webBase>
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
const [, , WEB = 'http://127.0.0.1:15173'] = process.argv;
let fails = 0;
const check = (n, ok, d = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
for (const q of ['secret salary question', 'zebra migration']) {
  await page.goto(`${WEB}/#/search?q=${encodeURIComponent(q)}&algo=BM25&limit=10`);
  await page.waitForSelector('[data-testid="hybrid-results"]', { timeout: 20000 });
  await page.waitForTimeout(1500);
}
await page.goto(`${WEB}/#/`);
await page.waitForSelector('[data-testid="search-input"]');
await page.waitForTimeout(1200);
await page.click('[data-testid="search-input"]');
await page.waitForTimeout(1200);
const emptyText = await page.locator('body').innerText();
check('Empty search box shows no past searches', !/secret salary|zebra migration/i.test(emptyText));
await page.fill('[data-testid="search-input"]', 'se');
await page.waitForTimeout(1500);
const typed = (await page.locator('[data-testid="search-suggestions"]').count()) ? await page.locator('[data-testid="search-suggestions"]').innerText() : '';
check('Typing "se" does not suggest "secret salary question"', !/secret salary/i.test(typed), typed.replace(/\s+/g, ' ').slice(0, 80));
await page.goto(`${WEB}/#/dashboard`);
await page.waitForTimeout(2500);
const dash = await page.locator('body').innerText();
check('Dashboard shows no list of searches', !/secret salary|zebra migration|Open history/i.test(dash));
await page.goto(`${WEB}/#/history`);
await page.waitForTimeout(2000);
check('#/history shows the search page, not a history list', (await page.locator('[data-testid="landing"]').count()) === 1 && !/secret salary/i.test(await page.locator('body').innerText()));
check('No page errors', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails);
