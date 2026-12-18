import { useSyncExternalStore } from 'react';
import { WIKI, terms, withStore, type SearchItem } from './offlineLibrary';
import { storePrebuiltVectors } from './semantic';
import { encArticle, searchEncyclopedia } from './encyclopedia';

/**
 * Offline Wikipedia: downloads the plain text of important English Wikipedia articles into this
 * browser (IndexedDB) so offline search and the local AI can use real knowledge with no internet.
 * Articles come straight from Wikipedia's public API (CC BY-SA), one at a time, and the download
 * can be stopped and resumed. Searching uses an in-memory BM25 index built on first use.
 */

export interface WikiArticle {
  /** Lower-case title (key). */
  id: string;
  title: string;
  url: string;
  text: string;
  packs: string[];
  savedAt: string;
}

export interface WikiPackDef {
  id: 'vital' | 'popular' | 'science';
  name: string;
  note: string;
}

export const PACKS: WikiPackDef[] = [
  { id: 'vital', name: 'Essential knowledge · full articles', note: '~1,000 core topics in full: science, history, geography, people, arts, maths, technology' },
  { id: 'science', name: 'Science, technology & health · full', note: '~1,000 more detailed articles: physics, chemistry, biology, medicine, maths, computing, engineering' },
  { id: 'popular', name: 'Most-read this month · full', note: '~600 articles people read most on Wikipedia lately' },
];

const API = 'https://en.wikipedia.org/w/api.php';
export const PACK_KEY = 'nexus.wiki.packs.v3';
const CONCURRENCY = 3;

export interface WikiState {
  count: number;
  chars: number;
  done: string[];
  status: 'idle' | 'listing' | 'downloading' | 'indexing' | 'error';
  pack: string | null;
  progress: number;
  total: number;
  error: string | null;
}

function donePacks(): string[] {
  try {
    return JSON.parse(localStorage.getItem(PACK_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

let state: WikiState = { count: 0, chars: 0, done: donePacks(), status: 'idle', pack: null, progress: 0, total: 0, error: null };
const listeners = new Set<() => void>();
function set(p: Partial<WikiState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export function wikiState(): WikiState {
  return state;
}
export function useWiki(): WikiState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

async function allArticles(): Promise<WikiArticle[]> {
  return ((await withStore<WikiArticle[]>(WIKI, 'readonly', (s) => s.getAll())) ?? []) as WikiArticle[];
}

let counted = false;
/** Counts what is already on the device (call once on start). */
export async function refreshWikiCount(): Promise<void> {
  if (counted) return;
  counted = true;
  try {
    const n = (await withStore<number>(WIKI, 'readonly', (s) => s.count())) ?? 0;
    set({ count: n });
  } catch {
    /* storage unavailable */
  }
}

async function apiJson<T>(params: Record<string, string>): Promise<T> {
  const url = `${API}?${new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params })}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Wikipedia answered ${r.status}`);
  return (await r.json()) as T;
}

const SKIP = /^(Main Page|Special:|Wikipedia:|File:|Portal:|Help:|Category:|Template:|Talk:|User:|Draft:|-$|Search$|Xxx|XXX|Undefined)/i;

async function linksOf(page: string): Promise<string[]> {
  const titles: string[] = [];
  let cont: Record<string, string> = {};
  for (let i = 0; i < 20; i++) {
    const j = await apiJson<{ query?: { pages?: { links?: { ns: number; title: string }[] }[] }; continue?: Record<string, string> }>({
      action: 'query',
      prop: 'links',
      titles: page,
      plnamespace: '0',
      pllimit: 'max',
      redirects: '1',
      ...cont,
    });
    for (const p of j.query?.pages ?? []) for (const l of p.links ?? []) titles.push(l.title);
    if (!j.continue) break;
    cont = j.continue;
  }
  return titles;
}

async function titlesFor(pack: WikiPackDef['id']): Promise<string[]> {
  if (pack === 'vital') return linksOf('Wikipedia:Vital articles/Level 3');
  if (pack === 'science') {
    const pages = [
      'Wikipedia:Vital articles/Level 4/Physical sciences',
      'Wikipedia:Vital articles/Level 4/Mathematics',
      'Wikipedia:Vital articles/Level 4/Technology',
    ];
    const all = (await Promise.all(pages.map((p) => linksOf(p).catch(() => [])))).flat();
    return [...new Set(all)].slice(0, 1500);
  }
  // Most read: last full month's top list from the Wikimedia pageviews API.
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const r = await fetch(`https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia.org/all-access/${y}/${m}/all-days`);
  if (!r.ok) throw new Error('Could not get the most-read list from Wikipedia.');
  const j = (await r.json()) as { items: { articles: { article: string }[] }[] };
  return (j.items[0]?.articles ?? []).map((a) => a.article.replace(/_/g, ' ')).filter((t) => !SKIP.test(t));
}

/** Plain text of one article without the reference sections at the end. */
async function fetchArticle(title: string): Promise<{ title: string; text: string } | null> {
  type R = { error?: { code: string }; query?: { pages?: { title: string; extract?: string; missing?: boolean }[] } };
  let j: R | null = null;
  // Wikipedia slows down busy clients ("ratelimited", 429): wait and try again.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      j = await apiJson<R>({ action: 'query', prop: 'extracts', explaintext: '1', exsectionformat: 'plain', redirects: '1', titles: title });
      if (!j.error && j.query?.pages?.[0]?.extract !== undefined) break;
      if (j.query?.pages?.[0]?.missing) return null;
    } catch {
      if (!navigator.onLine) throw new Error('offline');
    }
    j = null;
    await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
  }
  if (!j) throw new Error('Wikipedia did not answer');
  const p = j.query?.pages?.[0];
  if (!p || p.missing || !p.extract) return null;
  let text = p.extract;
  const cut = text.search(/\n(See also|References|Notes|External links|Further reading|Bibliography|Sources|Citations)\n/);
  if (cut > 500) text = text.slice(0, cut);
  return { title: p.title, text: text.replace(/\n{3,}/g, '\n\n').trim() };
}

let cancel = false;
export function stopWikiDownload(): void {
  cancel = true;
}

/** Downloads one pack (resumes: articles already on the device are skipped). */
export async function downloadPack(pack: WikiPackDef['id']): Promise<void> {
  if (state.status === 'listing' || state.status === 'downloading') return;
  if (!navigator.onLine) {
    set({ status: 'error', error: 'Connect to the internet to download the Wikipedia pack.' });
    return;
  }
  cancel = false;
  void navigator.storage?.persist?.().catch(() => false);
  set({ status: 'listing', pack, progress: 0, total: 0, error: null });
  // Fast path: full articles prepared at publish time, downloaded in a few large parts.
  try {
    if (await downloadPrebuilt(pack)) return;
  } catch {
    /* fall back to fetching article by article from Wikipedia */
  }
  try {
    const titles = [...new Set(await titlesFor(pack))];
    if (titles.length < 100) throw new Error('Wikipedia returned an unexpectedly short article list. Try again later.');
    const existing = new Set((await withStore<IDBValidKey[]>(WIKI, 'readonly', (s) => s.getAllKeys())) as string[]);
    const todo = titles.filter((t) => !existing.has(t.toLowerCase()));
    set({ status: 'downloading', total: titles.length, progress: titles.length - todo.length });
    let next = 0;
    let added = 0;
    let failed = 0;
    const worker = async () => {
      while (!cancel && next < todo.length) {
        const title = todo[next++];
        try {
          const a = await fetchArticle(title);
          if (a && a.text.length > 300) {
            const article: WikiArticle = {
              id: a.title.toLowerCase(),
              title: a.title,
              url: `https://en.wikipedia.org/wiki/${encodeURIComponent(a.title.replace(/ /g, '_'))}`,
              text: a.text,
              packs: [pack],
              savedAt: new Date().toISOString(),
            };
            await withStore(WIKI, 'readwrite', (s) => s.put(article));
            added++;
          }
        } catch {
          failed++;
          if (!navigator.onLine) cancel = true;
        }
        set({ progress: state.progress + 1 });
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    index = null; // rebuild with the new articles
    const n = (await withStore<number>(WIKI, 'readonly', (s) => s.count())) ?? 0;
    if (cancel) {
      set({ status: 'idle', count: n, pack: null, error: navigator.onLine ? null : 'The download stopped because the internet went away. Click Get again to continue.' });
      return;
    }
    // Done only when nearly everything arrived; otherwise "Get" stays so the rest can be fetched.
    const have = titles.length - todo.length + added; // counts redirected titles too
    if (have < titles.length * 0.85) {
      set({
        status: 'idle',
        count: n,
        pack: null,
        error: `${have.toLocaleString()} of ${titles.length.toLocaleString()} articles saved. Wikipedia was busy; click Get again to fetch the rest.`,
      });
      return;
    }
    const done = [...new Set([...state.done, pack])];
    try {
      localStorage.setItem(PACK_KEY, JSON.stringify(done));
    } catch {
      /* ignore */
    }
    set({ status: 'idle', count: n, pack: null, done, error: failed > 20 && added === 0 ? 'Wikipedia did not answer. Try again later.' : null });
    void import('./pwa').then((m) => m.warmOfflineReaders()).catch(() => undefined);
  } catch (e) {
    set({ status: 'error', pack: null, error: e instanceof Error ? e.message : String(e) });
  }
}

interface PackManifest {
  packs: { id: string; count: number; parts: { file: string; count: number }[] }[];
}

async function downloadPrebuilt(pack: WikiPackDef['id']): Promise<boolean> {
  const r = await fetch('/offline/packs.json', { cache: 'no-cache' });
  if (!r.ok) return false;
  const def = ((await r.json()) as PackManifest).packs.find((p) => p.id === pack);
  if (!def) return false;
  set({ status: 'downloading', total: def.count, progress: 0 });
  const now = new Date().toISOString();
  for (const part of def.parts) {
    if (cancel) break;
    const res = await fetch(`/offline/packs/${part.file}`);
    if (!res.ok) throw new Error(`part ${part.file} missing`);
    const { articles } = (await res.json()) as { articles: { t: string; x: string }[] };
    await withStore(WIKI, 'readwrite', (s) => {
      for (const a of articles) {
        // Full articles replace the short opening paragraphs saved automatically.
        s.put({
          id: a.t.toLowerCase(),
          title: a.t,
          url: `https://en.wikipedia.org/wiki/${encodeURIComponent(a.t.replace(/ /g, '_'))}`,
          text: a.x,
          packs: [pack],
          savedAt: now,
        } satisfies WikiArticle);
      }
    });
    // Meaning-search vectors for these articles, computed at publish time (saves the device ~20 min).
    await storePrebuiltVectors(`/offline/packs/${part.file.replace(/\.json$/, '.vec.json')}`);
    set({ progress: state.progress + part.count });
  }
  index = null;
  const n = (await withStore<number>(WIKI, 'readonly', (s) => s.count())) ?? 0;
  if (cancel) {
    set({ status: 'idle', count: n, pack: null });
    return true;
  }
  const done = [...new Set([...state.done, pack])];
  try {
    localStorage.setItem(PACK_KEY, JSON.stringify(done));
  } catch {
    /* ignore */
  }
  set({ status: 'idle', count: n, pack: null, done, error: null });
  void import('./pwa').then((m) => m.warmOfflineReaders()).catch(() => undefined);
  return true;
}

export async function deleteWiki(): Promise<void> {
  await withStore(WIKI, 'readwrite', (s) => s.clear());
  index = null;
  try {
    localStorage.removeItem(PACK_KEY);
  } catch {
    /* ignore */
  }
  set({ count: 0, done: [] });
}

/* ------------------------------------------------------------------ search */

/** Words indexed per article: the lead and main sections carry most of the facts. */
const INDEX_CHARS = 20000;

interface WikiIndex {
  docs: { id: string; title: string; url: string }[];
  len: number[];
  avg: number;
  postings: Map<string, [number, number][]>;
  titleTerms: Set<string>[];
}
let index: WikiIndex | null = null;
let building: Promise<WikiIndex> | null = null;

async function getIndex(): Promise<WikiIndex> {
  if (index) return index;
  if (building) return building;
  building = (async () => {
    set({ status: state.status === 'idle' ? 'indexing' : state.status });
    const articles = await allArticles();
    const postings = new Map<string, [number, number][]>();
    const len: number[] = [];
    const titleTerms: Set<string>[] = [];
    const docs = articles.map((a) => ({ id: a.id, title: a.title, url: a.url }));
    for (let i = 0; i < articles.length; i++) {
      const a = articles[i];
      const t = terms(`${a.title} ${a.title} ${a.text.slice(0, INDEX_CHARS)}`);
      len.push(t.length);
      titleTerms.push(new Set(terms(a.title)));
      const tf = new Map<string, number>();
      for (const w of t) tf.set(w, (tf.get(w) ?? 0) + 1);
      for (const [w, f] of tf) {
        let list = postings.get(w);
        if (!list) postings.set(w, (list = []));
        list.push([i, f]);
      }
      // Let the page breathe while a big pack is indexed.
      if (i % 80 === 79) await new Promise((r) => setTimeout(r, 0));
    }
    index = { docs, len, avg: len.reduce((s, n) => s + n, 0) / Math.max(1, len.length), postings, titleTerms };
    if (state.status === 'indexing') set({ status: 'idle' });
    return index;
  })().finally(() => {
    building = null;
  });
  return building;
}

export interface WikiHit {
  id: string;
  title: string;
  url: string;
  score: number;
}

/**
 * Offline Wikipedia search: full articles from the packs (BM25) together with "All of Wikipedia"
 * (every article's opening section, matched by title). An article the question names exactly comes
 * first; a full pack article beats the short opening of the same article.
 */
export async function searchWiki(query: string, limit = 10): Promise<WikiHit[]> {
  const [packs, all] = await Promise.all([searchPacks(query, limit), searchEncyclopedia(query, limit).catch(() => [])]);
  const inPacks = new Set(packs.map((h) => h.id));
  const extra = all.filter((h) => !inPacks.has(h.id.replace(/^enc:/, '')));
  const named = new Set(all.filter((h) => h.strong).map((h) => h.id.replace(/^enc:/, '')));
  // Pack articles the question names exactly go first too.
  const packsFirst = packs.filter((h) => named.has(h.id));
  const strong = extra.filter((h) => h.strong).slice(0, 2);
  const rest = packs.filter((h) => !named.has(h.id));
  const others = extra.filter((h) => !h.strong);
  const out: WikiHit[] = [];
  const seen = new Set<string>();
  for (const h of [...packsFirst, ...strong, ...rest.slice(0, Math.ceil(limit / 2)), ...others, ...rest.slice(Math.ceil(limit / 2))]) {
    if (seen.has(h.id) || out.length >= limit) continue;
    seen.add(h.id);
    out.push({ id: h.id, title: h.title, url: h.url, score: h.score });
  }
  return out;
}

/** BM25 over the pack articles; a match in the title counts extra. */
async function searchPacks(query: string, limit = 10): Promise<WikiHit[]> {
  if (state.count === 0) {
    await refreshWikiCount();
    if (state.count === 0) return [];
  }
  const ix = await getIndex();
  const q = [...new Set(terms(query))];
  if (q.length === 0 || ix.docs.length === 0) return [];
  const N = ix.docs.length;
  const scores = new Map<number, number>();
  for (const w of q) {
    const list = ix.postings.get(w);
    if (!list) continue;
    const idf = Math.log(1 + (N - list.length + 0.5) / (list.length + 0.5));
    for (const [d, f] of list) {
      const s = idf * ((f * 2.5) / (f + 1.5 * (0.25 + (0.75 * ix.len[d]) / ix.avg)));
      scores.set(d, (scores.get(d) ?? 0) + s);
    }
  }
  for (const [d, s] of scores) {
    const tt = ix.titleTerms[d];
    const inTitle = q.filter((w) => tt.has(w)).length;
    if (inTitle) scores.set(d, s * (1 + inTitle / q.length));
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([d, score]) => ({ ...ix.docs[d], score }));
}

export async function wikiItems(hits: WikiHit[]): Promise<SearchItem[]> {
  const out: SearchItem[] = [];
  for (const h of hits) {
    if (h.id.startsWith('enc:')) {
      const e = await encArticle(h.id).catch(() => undefined);
      if (e) {
        out.push({
          key: `wiki-${h.id}`,
          kind: 'wiki',
          title: e.t,
          where: 'Wikipedia · all articles (offline copy)',
          fileType: 'WIKIPEDIA',
          text: e.d ? `${e.t}: ${e.d}.\n\n${e.x}` : e.x,
          url: h.url,
        });
      }
      continue;
    }
    const a = (await withStore<WikiArticle>(WIKI, 'readonly', (s) => s.get(h.id))) as WikiArticle | undefined;
    if (a) out.push({ key: `wiki-${a.id}`, kind: 'wiki', title: a.title, where: 'Wikipedia (offline copy)', fileType: 'WIKIPEDIA', text: a.text, url: a.url });
  }
  return out;
}

/* ------------------------------------------------------------------ automatic core knowledge */

const CORE_KEY = 'nexus.wiki.core';
let coreLoading: Promise<void> | null = null;

/**
 * Quietly downloads /offline/wiki-core.json (built at deploy time: the opening paragraphs of
 * ~2,000 important Wikipedia articles) once per version, so offline answers work on every device
 * with no setup. Full articles from the optional packs are never replaced by these shorter leads.
 */
export function loadCoreKnowledge(): Promise<void> {
  return (coreLoading ??= (async () => {
    if (!navigator.onLine) return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    const r = await fetch('/offline/wiki-core.json', { cache: 'no-cache' });
    if (!r.ok) return; // not built for this deploy
    const data = (await r.json()) as { version: string; articles: { t: string; x: string }[] };
    let have: string | null = null;
    try {
      have = localStorage.getItem(CORE_KEY);
    } catch {
      /* ignore */
    }
    if (have === data.version) return;
    const existing = new Set((await withStore<IDBValidKey[]>(WIKI, 'readonly', (s) => s.getAllKeys())) as string[]);
    const now = new Date().toISOString();
    const fresh = data.articles.filter((a) => !existing.has(a.t.toLowerCase()));
    for (let i = 0; i < fresh.length; i += 400) {
      const chunk = fresh.slice(i, i + 400);
      await withStore(WIKI, 'readwrite', (s) => {
        for (const a of chunk) {
          s.put({
            id: a.t.toLowerCase(),
            title: a.t,
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(a.t.replace(/ /g, '_'))}`,
            text: a.x,
            packs: ['core'],
            savedAt: now,
          } satisfies WikiArticle);
        }
      });
    }
    // Vectors only for the articles just added (full articles keep their own).
    await storePrebuiltVectors('/offline/wiki-core.vec.json', new Set(fresh.map((a) => `wiki-${a.t.toLowerCase()}`)));
    try {
      localStorage.setItem(CORE_KEY, data.version);
    } catch {
      /* ignore */
    }
    index = null;
    const n = (await withStore<number>(WIKI, 'readonly', (s) => s.count())) ?? 0;
    set({ count: n });
  })().catch(() => undefined).finally(() => {
    coreLoading = null;
  }));
}
