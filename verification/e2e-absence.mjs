// Browser test of the Certificate of Absence page (Certify tab) against the stand-in server.
// Usage: node e2e-absence.mjs <apiBase> <webBase> <screenshotDir>
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';

const [, , API = 'http://127.0.0.1:18080', WEB = 'http://127.0.0.1:15173', SHOTS = 'screenshots'] = process.argv;
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

async function upload(name, text) {
  const form = new FormData();
  form.append('files', new Blob([text], { type: 'text/plain' }), name);
  const r = await fetch(`${API}/api/documents/upload`, { method: 'POST', body: form });
  const body = await r.json();
  return body.results[0].document.id;
}

const ids = [];
ids.push(await upload('lease-agreement.txt', 'Lease agreement. The tenant pays rent on the first day of each month. The landlord keeps the security deposit until the keys are returned.'));
ids.push(await upload('service-contract.txt', 'Service contract. Either party may end the contract with thirty days written notice. Payment is due within fifteen days of the invoice.'));
ids.push(await upload('college-handbook.txt', 'College handbook. Students must attend lectures. Library books are returned within two weeks.'));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource|404|vault|class-pulse|classpulse/i.test(m.text())) consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(String(e)));

await page.goto(`${WEB}/#/certify`);
await page.waitForSelector('[data-testid="certify"]', { timeout: 20000 });
await page.waitForTimeout(1500);
check('Certify page renders from the nav route', await page.isVisible('text=Prove it\'s not there'));
check('Nav shows the Certify tab', (await page.locator('nav a[href="#/certify"]').count()) === 1);

// 1. Variants
await page.fill('[data-testid="absence-phrase"]', 'Penalty clause');
await page.click('[data-testid="absence-find-variants"]');
await page.waitForSelector('[data-testid="absence-variant"]');
const chips = await page.locator('[data-testid="absence-variant"]').allInnerTexts();
check('Variants listed, phrase first', chips.length >= 10 && chips[0].startsWith('penalty clause'), `${chips.length} variants`);
check('Synonyms include "late fee" and "fine"', chips.some((c) => c.startsWith('late fee')) && chips.some((c) => c.startsWith('fine')));

await page.fill('[data-testid="absence-add-variant"]', 'penal provision');
await page.keyboard.press('Enter');
await page.click('button[aria-label="Remove surcharge"]');
const chips2 = await page.locator('[data-testid="absence-variant"]').allInnerTexts();
check('User can add and remove variants', chips2.some((c) => c.startsWith('penal provision')) && !chips2.some((c) => c.startsWith('surcharge')));
await page.screenshot({ path: path.join(SHOTS, '30-absence-variants.png'), fullPage: true });

// 2. Certify → ABSENT
await page.click('[data-testid="absence-certify"]');
await page.waitForSelector('[data-testid="absence-result"]');
check('Result is ABSENT with a certificate', (await page.getAttribute('[data-testid="absence-result"]', 'data-status')) === 'ABSENT');
const statement = await page.innerText('[data-testid="certificate-statement"]');
check('Statement names the documents and variants', /read all 3 documents/.test(statement) && /variants of "penalty clause"/.test(statement), statement.slice(0, 120));
await page.click('text=Show documents');
check('Document fingerprints listed', (await page.locator('[data-testid="certificate-documents"] tbody tr').count()) === 3);
await page.screenshot({ path: path.join(SHOTS, '31-absence-certificate.png'), fullPage: true });

const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid="certificate-download"]')]);
const certPath = path.join(SHOTS, '..', 'absence-certificate-sample.json');
await download.saveAs(certPath);
const certText = fs.readFileSync(certPath, 'utf8');
const cert = JSON.parse(certText);
check('Downloaded certificate is the signed JSON', cert.format === 'nexus-absence-certificate/1' && cert.algorithm === 'Ed25519' && !!cert.signature);

// 3. Verify now → VALID
await page.click('[data-testid="certificate-verify-now"]');
await page.waitForSelector('[data-testid="verify-result"]');
check('Verify now → VALID', (await page.getAttribute('[data-testid="verify-result"]', 'data-verdict')) === 'VALID');
check('Deep link carries the id', page.url().includes(`verify=${cert.id}`));
await page.screenshot({ path: path.join(SHOTS, '32-absence-verify-valid.png'), fullPage: true });

// 4. A document mentioning a variant is added → OUTDATED, and the new document is flagged.
ids.push(await upload('new-loan-policy.txt', 'Loan policy. Late fees are charged when an instalment is paid after the due date.'));
await page.fill('[data-testid="verify-text"]', certText);
await page.click('[data-testid="verify-submit"]');
await page.waitForSelector('[data-testid="verify-result"]');
check('Added document → OUTDATED', (await page.getAttribute('[data-testid="verify-result"]', 'data-verdict')) === 'OUTDATED');
const added = await page.innerText('[data-testid="verify-added"]');
check('Added document shown as mentioning a variant', /new loan policy/i.test(added) && /late fee/i.test(added), added.replace(/\s+/g, ' ').slice(0, 100));
await page.screenshot({ path: path.join(SHOTS, '33-absence-verify-outdated.png'), fullPage: true });

// 5. Forged certificate (phrase changed) → INVALID
await page.fill('[data-testid="verify-text"]', certText.replace('penalty clause', 'salary clause'));
await page.click('[data-testid="verify-submit"]');
await page.waitForSelector('[data-testid="verify-result"]');
check('Edited certificate → INVALID', (await page.getAttribute('[data-testid="verify-result"]', 'data-verdict')) === 'INVALID');

// 6. A covered document is removed → TAMPERED (verify by id)
await fetch(`${API}/api/documents/${ids[0]}`, { method: 'DELETE' });
await page.fill('[data-testid="verify-text"]', '');
await page.fill('[data-testid="verify-id"]', cert.id);
await page.click('[data-testid="verify-submit"]');
await page.waitForSelector('[data-testid="verify-result"]');
check('Removed document → TAMPERED', (await page.getAttribute('[data-testid="verify-result"]', 'data-verdict')) === 'TAMPERED');
check('Removed document listed', /lease agreement/i.test(await page.innerText('[data-testid="verify-problems"]')));
await page.screenshot({ path: path.join(SHOTS, '34-absence-verify-tampered.png'), fullPage: true });

// 7. FOUND: the phrase is in the library → no certificate, snippet shown
await page.click('[data-testid="certify-tab-issue"]');
await page.fill('[data-testid="absence-phrase"]', 'penalty');
await page.click('[data-testid="absence-find-variants"]');
await page.waitForSelector('[data-testid="absence-variant"]');
await page.click('[data-testid="absence-certify"]');
await page.waitForSelector('[data-testid="absence-result"]');
check('Phrase present → FOUND, no certificate', (await page.getAttribute('[data-testid="absence-result"]', 'data-status')) === 'FOUND');
const matchText = await page.innerText('[data-testid="absence-matches"]');
check('Match shows document and highlighted snippet', /new loan policy/i.test(matchText) && /Late fees/.test(matchText), matchText.replace(/\s+/g, ' ').slice(0, 120));
check('Highlight is rendered as <mark>', (await page.locator('[data-testid="absence-matches"] mark').count()) >= 1);
await page.screenshot({ path: path.join(SHOTS, '35-absence-found.png'), fullPage: true });

// 8. Issued list
await page.click('[data-testid="certify-tab-issued"]');
await page.waitForSelector('[data-testid="issued-list"]');
check('Issued tab lists the certificate', (await page.innerText('[data-testid="issued-list"]')).includes(cert.id));

// 9. Mobile layout: no horizontal overflow
await page.setViewportSize({ width: 390, height: 844 });
await page.click('[data-testid="certify-tab-issue"]');
await page.waitForTimeout(400);
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check('Mobile: no horizontal overflow', overflow <= 1, `overflow ${overflow}px`);
await page.screenshot({ path: path.join(SHOTS, '36-absence-mobile.png'), fullPage: true });

check('No console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} / ${results.length} passed`);
process.exit(failed);
