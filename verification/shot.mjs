// Quick visual capture: node shot.mjs <hash> <out.png> [width] [height] [waitMs]
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
const [, , hash = '', out = '/tmp/shot.png', w = '1440', h = '900', wait = '2600'] = process.argv;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://localhost:5173/${hash}`);
await page.waitForTimeout(Number(wait));
await page.screenshot({ path: out, fullPage: process.env.FULL === '1' });
if (errors.length) console.log('ERRORS:', errors.join(' | '));
await browser.close();
