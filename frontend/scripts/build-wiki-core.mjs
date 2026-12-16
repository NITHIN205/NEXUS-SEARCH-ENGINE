// Builds the offline knowledge at deploy time (Vercel has internet; the browser then downloads ready files):
//  - public/offline/wiki-core.json      opening paragraphs of ~3,500 important articles (auto-downloaded by every device)
//  - public/offline/packs/<pack>-<n>.json full articles, split in parts, + public/offline/packs.json (manifest)
//  - public/models/Xenova/all-MiniLM-L6-v2/…  the official meaning-search model (sentence embeddings)
// Text: Wikipedia, CC BY-SA 4.0. Runs on Vercel (VERCEL=1) or with NEXUS_FETCH_WIKI=1; never fails the build.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.VERCEL && !process.env.NEXUS_FETCH_WIKI) {
  console.log('offline knowledge: skipped (set NEXUS_FETCH_WIKI=1 to build it locally)');
  process.exit(0);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');

// Rebuilding the knowledge takes ~25 minutes, so it is done at most once a week: the finished files are
// kept in Vercel's build cache (node_modules/.cache survives between deploys) and reused until then.
// Set NEXUS_REFRESH_WIKI=1 to force a fresh download.
const CACHE = join(root, 'node_modules', '.cache', 'nexus-offline');
const STAMP = join(CACHE, 'stamp.json');
const WEEK = 7 * 24 * 3600 * 1000;
const PARTS = ['offline', 'models'];
try {
  const stamp = existsSync(STAMP) ? JSON.parse(readFileSync(STAMP, 'utf8')) : null;
  const fresh = stamp && Date.now() - stamp.builtAt < WEEK && existsSync(join(CACHE, 'offline', 'wiki-core.json'));
  if (fresh && !process.env.NEXUS_REFRESH_WIKI) {
    for (const part of PARTS) if (existsSync(join(CACHE, part))) cpSync(join(CACHE, part), join(pub, part), { recursive: true });
    const days = ((Date.now() - stamp.builtAt) / 86400000).toFixed(1);
    console.log(`offline knowledge: reused the copy built ${days} days ago (rebuilt weekly)`);
    process.exit(0);
  }
} catch (e) {
  console.warn(`offline knowledge: saved copy not usable (${e.message}); building fresh`);
}
const API = 'https://en.wikipedia.org/w/api.php';
const UA = 'NEXUS-search-build/1.0 (https://nexus-search-six.vercel.app; offline knowledge pack)';
const started = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const write = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};

async function api(params) {
  const url = `${API}?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`;
  for (let attempt = 0; attempt < 6; attempt++) {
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

/** Runs tasks with a few at a time, until the time budget runs out. */
async function pool(items, size, budgetMs, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length && Date.now() - started < budgetMs) {
        const it = items[next++];
        try {
          await fn(it);
        } catch {
          /* skip */
        }
      }
    }),
  );
}

/** Lead sections for up to 20 titles at once. */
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

/** Full plain text of one article, without the reference sections at the end. */
async function full(title) {
  const j = await api({ action: 'query', prop: 'extracts', explaintext: '1', exsectionformat: 'plain', redirects: '1', titles: title });
  const p = j.query?.pages?.[0];
  if (!p?.extract) return null;
  let text = p.extract;
  const cut = text.search(/\n(See also|References|Notes|External links|Further reading|Bibliography|Sources|Citations)\n/);
  if (cut > 500) text = text.slice(0, cut);
  return { t: p.title, x: text.replace(/\n{3,}/g, '\n\n').trim().slice(0, 60000) };
}

// ------------------------------------------------------------------ article lists
let vital = [];
let science = [];
let popular = [];
let geography = [];
try {
  [vital, science, geography, popular] = await Promise.all([
    links('Wikipedia:Vital articles/Level 3'),
    Promise.all(
      ['Physical sciences', 'Technology', 'Mathematics', 'Biology and health sciences'].map((s) =>
        links(`Wikipedia:Vital articles/Level 4/${s}`).catch(() => []),
      ),
    ).then((l) => [...new Set(l.flat())]),
    links('Wikipedia:Vital articles/Level 4/Geography').catch(() => []),
    mostRead().catch(() => []),
  ]);
} catch (e) {
  console.warn(`offline knowledge: article lists failed (${e.message})`);
}

/** Article sets whose meaning-search vectors are computed once here (see the end of this script). */
const toEmbed = [];

// ------------------------------------------------------------------ core: leads of everything important
try {
  const titles = [...new Set([...vital, ...science, ...geography, ...popular])].slice(0, 5000);
  if (titles.length < 500) throw new Error(`only ${titles.length} titles`);
  const batches = [];
  for (let i = 0; i < titles.length; i += 20) batches.push(titles.slice(i, i + 20));
  const articles = new Map();
  await pool(batches, 4, 240_000, async (b) => {
    for (const a of await leads(b)) if (a.x.length > 150) articles.set(a.t, a);
  });
  if (articles.size < 300) throw new Error(`only ${articles.size} articles`);
  const version = new Date().toISOString().slice(0, 10) + '-' + articles.size;
  write(join(pub, 'offline', 'wiki-core.json'), JSON.stringify({ version, license: 'Text from Wikipedia, CC BY-SA 4.0', articles: [...articles.values()] }));
  toEmbed.push({ out: join(pub, 'offline', 'wiki-core.vec.json'), articles: [...articles.values()] });
  console.log(`offline knowledge: core ${articles.size} articles`);
} catch (e) {
  console.warn(`offline knowledge: core not built (${e.message})`);
}

// ------------------------------------------------------------------ full articles, in parts
const PART = 200;
const packs = [];
for (const [id, list, max] of [
  ['vital', vital, 1100],
  ['science', science.filter((t) => !vital.includes(t)), 1200],
  ['popular', popular.filter((t) => !vital.includes(t)), 600],
]) {
  try {
    const titles = [...new Set(list)].slice(0, max);
    if (titles.length < 50) throw new Error(`only ${titles.length} titles`);
    const got = [];
    await pool(titles, 6, 900_000, async (t) => {
      const a = await full(t);
      if (a && a.x.length > 300) got.push(a);
    });
    if (got.length < 50) throw new Error(`only ${got.length} articles`);
    const parts = [];
    for (let i = 0; i < got.length; i += PART) {
      const file = `${id}-${parts.length + 1}.json`;
      const body = JSON.stringify({ license: 'Text from Wikipedia, CC BY-SA 4.0', articles: got.slice(i, i + PART) });
      write(join(pub, 'offline', 'packs', file), body);
      toEmbed.push({ out: join(pub, 'offline', 'packs', file.replace(/\.json$/, '.vec.json')), articles: got.slice(i, i + PART) });
      parts.push({ file, count: Math.min(PART, got.length - i), bytes: body.length });
    }
    packs.push({ id, count: got.length, parts });
    console.log(`offline knowledge: pack ${id} ${got.length} articles in ${parts.length} parts`);
  } catch (e) {
    console.warn(`offline knowledge: pack ${id} not built (${e.message})`);
  }
}
if (packs.length) write(join(pub, 'offline', 'packs.json'), JSON.stringify({ version: new Date().toISOString(), packs }));

// ------------------------------------------------------------------ meaning-search model (official copy)
try {
  const base = 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/';
  for (const f of ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx']) {
    const r = await fetch(base + f, { headers: { 'User-Agent': UA } });
    if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
    write(join(pub, 'models', 'Xenova', 'all-MiniLM-L6-v2', f), Buffer.from(await r.arrayBuffer()));
  }
  console.log('offline knowledge: meaning-search model saved');
} catch (e) {
  console.warn(`offline knowledge: meaning-search model not saved (${e.message}); browsers will load it from Hugging Face`);
}
// ------------------------------------------------------------------ meaning-search vectors, computed once
// Devices download these with the articles instead of working them out (which takes ~20 min on a laptop).
// Pieces are made exactly like the app does (src/services/semantic.ts: chunksOf, 2 pieces per article).
try {
  const { env, pipeline } = await import('@huggingface/transformers');
  env.allowRemoteModels = false;
  env.localModelPath = join(pub, 'models') + '/';
  const extract = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', { dtype: 'q8' });
  const pieces = (title, text) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    const out = [];
    for (let i = 0, n = 0; i < clean.length && n < 2; i += 650, n++) out.push({ n, text: `${title}. ${clean.slice(i, i + 700)}` });
    return out;
  };
  let total = 0;
  for (const set of toEmbed) {
    if (Date.now() - started > 1_800_000) throw new Error('time budget used up');
    const ids = [];
    const texts = [];
    for (const a of set.articles) for (const p of pieces(a.t, a.x)) {
      ids.push(`wiki-${a.t.toLowerCase()}#${p.n}`);
      texts.push(p.text);
    }
    const q = new Int8Array(texts.length * 384);
    for (let i = 0; i < texts.length; i += 64) {
      const res = await extract(texts.slice(i, i + 64), { pooling: 'mean', normalize: true });
      const data = res.data;
      for (let j = 0; j < data.length; j++) q[i * 384 + j] = Math.max(-127, Math.min(127, Math.round(data[j] * 127)));
    }
    write(set.out, JSON.stringify({ dim: 384, scale: 127, ids, b64: Buffer.from(q.buffer).toString('base64') }));
    total += ids.length;
  }
  console.log(`offline knowledge: ${total} meaning vectors computed`);
} catch (e) {
  console.warn(`offline knowledge: meaning vectors not computed (${e.message}); devices will compute them`);
}
console.log(`offline knowledge: done in ${Math.round((Date.now() - started) / 1000)} s`);

// Keep this build for the next deploys (only if the main file was made).
try {
  if (existsSync(join(pub, 'offline', 'wiki-core.json'))) {
    rmSync(CACHE, { recursive: true, force: true });
    for (const part of PARTS) if (existsSync(join(pub, part))) cpSync(join(pub, part), join(CACHE, part), { recursive: true });
    write(STAMP, JSON.stringify({ builtAt: Date.now() }));
    console.log('offline knowledge: saved for reuse until next week');
  }
} catch (e) {
  console.warn(`offline knowledge: could not save for reuse (${e.message})`);
}
