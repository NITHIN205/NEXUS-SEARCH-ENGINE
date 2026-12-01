// Run with the API stopped but the static site served: the UI must degrade gracefully.
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const fails = [];
const check = (n, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}`); if (!ok) fails.push(n); };

await page.goto('http://localhost:5173/');
await page.waitForSelector('[data-testid=system-status]:has-text("Offline")', { timeout: 10000 });
check('Status indicator shows Offline', true);
check('Landing shows lost core link', await page.isVisible('text=Core link lost'));
await page.fill('[data-testid=search-input]', 'anything');
await page.press('[data-testid=search-input]', 'Enter');
await page.waitForSelector('text=Backend unreachable');
check('Search shows backend-unreachable error (no blank screen)', true);
await page.screenshot({ path: '/tmp/shots/08-offline-search.png' });
await page.click('nav >> text=Dashboard');
await page.waitForSelector('[data-testid=dashboard] >> text=Backend unreachable');
check('Dashboard shows error with retry', await page.isVisible('[data-testid=dashboard] >> button:has-text("Retry")'));
await page.click('nav >> text=History');
await page.waitForSelector('[data-testid=history] >> text=Backend unreachable');
check('History shows error', true);
await page.click('nav >> text=Documents');
await page.waitForSelector('main >> text=Cannot reach the NEXUS backend');
check('Documents shows error', true);
await browser.close();
process.exit(fails.length ? 1 : 0);
