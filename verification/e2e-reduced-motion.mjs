// With prefers-reduced-motion, the 3D core and particle field render one static frame and stop.
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
const BASE = process.env.NEXUS_WEB ?? 'http://localhost:5173/';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await page.goto(BASE);
await page.waitForSelector('[data-testid=intelligence-core]');
await page.waitForTimeout(1500);
const sample = () => page.evaluate(() => ['intelligence-core', 'particle-network'].map((id) => {
  const c = document.querySelector(`[data-testid=${id}]`);
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let lit = 0, sum = 0;
  for (let i = 3; i < d.length; i += 4 * 9) if (d[i] > 0) { lit++; sum += d[i - 1] + d[i - 2]; }
  return { lit, sum };
}));
const a = await sample();
await page.mouse.move(1000, 400);
await page.waitForTimeout(800);
const b = await sample();
const ok = a[0].lit > 1000 && a[1].lit > 100 && a[0].sum === b[0].sum && a[1].sum === b[1].sum;
console.log(`${ok ? 'PASS' : 'FAIL'}  Reduced motion: static frames drawn (core ${a[0].lit} px, particles ${a[1].lit} px) and not animating`);
await browser.close();
process.exit(ok ? 0 : 1);
