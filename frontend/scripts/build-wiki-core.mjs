// Builds public/offline/wiki-core.json at deploy time: the opening paragraphs (where the main facts are)
// of ~2,000 important English Wikipedia articles. Every device downloads this one small file quietly,
// so NEXUS can answer factual questions offline with no AI model and no setup.
// Text: Wikipedia, CC BY-SA 4.0. Runs on Vercel (VERCEL=1) or with NEXUS_FETCH_WIKI=1; never fails the build.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.VERCEL && !process.env.NEXUS_FETCH_WIKI) {
  console.log('wiki-core: skipped (set NEXUS_FETCH_WIKI=1 to build it locally)');
  process.exit(0);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'offline', 'wiki-core.json');
const API = 'https://en.wikipedia.org/w/api.php';
const UA = 'NEXUS-search-build/1.0 (https://nexus-search-six.vercel.app; offline knowledge pack)';
const deadline = Date.now() + 240_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(params) {
  const url = `${API}?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA } });
      if (r.ok) {
        const j = await r.json();
        if (!j.error) return j;
      }
    } catch {
      /* retry */
    }
    await sleep(1000 * (attempt + 1));
  }
  throw new Error('Wikipedia did not answer');
}

async function links(page) {
  const titles = [];
  let cont = {};
  for (let i = 0; i < 20; i++) {
    const j = await api({ action: 'query', prop: 'links', titles: page, plnamespace: '0', pllimit: 'max', redirects: '1', ...cont });
    for (const p of j.query?.pages ?? []) for (const l of p.links ?? []) titles.push(l.title);
    if (!j.continue) break;
    cont = j.continue;
  }
  return titles;
}

async function mostRead() {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const r = await fetch(`https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia.org/all-access/${d.getUTCFullYear()}/${m}/all-days`, {
    headers: { 'User-Agent': UA },
  });
  if (!r.ok) return [];
  const j = await r.json();
  return (j.items?.[0]?.articles ?? [])
    .map((a) => a.article.replace(/_/g, ' '))
    .filter((t) => !/^(Main Page|Special:|Wikipedia:|File:|Portal:|Help:|Category:|Template:|-$|Search$|XXX)/i.test(t))
    .slice(0, 600);
}

/** Lead sections for up to 20 titles at once (follows the API's continuation). */
async function leads(batch) {
  const got = [];
  let cont = {};
  for (let i = 0; i < 10; i++) {
    const j = await api({ action: 'query', prop: 'extracts', exintro: '1', explaintext: '1', exlimit: '20', redirects: '1', titles: batch.join('|'), ...cont });
    for (const p of j.query?.pages ?? []) if (p.extract) got.push({ t: p.title, x: p.extract.replace(/\n{2,}/g, '\n').trim().slice(0, 3500) });
    if (!j.continue) break;
    cont = j.continue;
  }
  return got;
}

try {
  const lists = await Promise.all([
    links('Wikipedia:Vital articles/Level 3'),
    links('Wikipedia:Vital articles/Level 4/Physical sciences').catch(() => []),
    links('Wikipedia:Vital articles/Level 4/Technology').catch(() => []),
    links('Wikipedia:Vital articles/Level 4/Geography').catch(() => []),
    mostRead().catch(() => []),
  ]);
  const titles = [...new Set(lists.flat())].slice(0, 3500);
  if (titles.length < 500) throw new Error(`only ${titles.length} titles`);
  const batches = [];
  for (let i = 0; i < titles.length; i += 20) batches.push(titles.slice(i, i + 20));
  const articles = new Map();
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < batches.length && Date.now() < deadline) {
        const b = batches[next++];
        try {
          for (const a of await leads(b)) if (a.x.length > 150) articles.set(a.t, a);
        } catch {
          /* skip this batch */
        }
      }
    }),
  );
  if (articles.size < 300) throw new Error(`only ${articles.size} articles`);
  mkdirSync(dirname(out), { recursive: true });
  const version = new Date().toISOString().slice(0, 10) + '-' + articles.size;
  writeFileSync(out, JSON.stringify({ version, license: 'Text from Wikipedia, CC BY-SA 4.0', articles: [...articles.values()] }));
  console.log(`wiki-core: ${articles.size} articles written (${version})`);
} catch (e) {
  console.warn(`wiki-core: not built (${e.message}); offline answers will use only device data`);
}
