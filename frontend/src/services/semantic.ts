import { useSyncExternalStore } from 'react';
import { VECTORS, WIKI, loadSearchItems, withStore, type SearchItem } from './offlineLibrary';

/**
 * Meaning search on the device: every stored article and document is turned into vectors (MiniLM),
 * so a question finds the right material even when the words differ
 * ("how do plants make food" → Photosynthesis). Vectors are kept in IndexedDB; only new or changed
 * material is processed. Everything runs in a background worker, offline once the model is saved.
 */

export interface SemanticState {
  status: 'idle' | 'loading' | 'indexing' | 'ready' | 'error';
  done: number;
  total: number;
  error: string | null;
}

const READY_KEY = 'nexus.semantic.ready';
let state: SemanticState = { status: 'idle', done: 0, total: 0, error: null };
const listeners = new Set<() => void>();
function set(p: Partial<SemanticState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export function useSemantic(): SemanticState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

/** True once vectors were built on this device (meaning search is used from then on). */
export function semanticEnabled(): boolean {
  try {
    return localStorage.getItem(READY_KEY) === '1';
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ worker */

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (v: { data?: Float32Array; dims?: number[] }) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./semantic.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ id?: number; ok?: boolean; data?: Float32Array; dims?: number[]; error?: string; type?: string }>) => {
    const m = e.data;
    if (m.type === 'progress' || m.id == null) return;
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve({ data: m.data, dims: m.dims });
    else p.reject(new Error(m.error ?? 'Meaning search failed'));
  };
  worker.onerror = (ev) => {
    ev.preventDefault();
    for (const p of pending.values()) p.reject(new Error('The meaning-search engine could not start (open NEXUS once with internet).'));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function call(type: 'load' | 'embed', texts?: string[]): Promise<{ data?: Float32Array; dims?: number[] }> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, type, texts });
  });
}

const DIM = 384;
export async function embed(texts: string[]): Promise<Float32Array[]> {
  if (texts.length === 0) return [];
  const { data } = await call('embed', texts);
  if (!data) return [];
  return texts.map((_, i) => data.slice(i * DIM, (i + 1) * DIM));
}

/* ------------------------------------------------------------------ chunks to index */

interface Chunk {
  id: string;
  itemKey: string;
  text: string;
}

function chunksOf(itemKey: string, title: string, text: string, max: number): Chunk[] {
  const out: Chunk[] = [];
  const clean = text.replace(/\s+/g, ' ').trim();
  for (let i = 0, n = 0; i < clean.length && n < max; i += 650, n++) {
    // The title is added to every piece so the meaning of the topic is always there.
    out.push({ id: `${itemKey}#${n}`, itemKey, text: `${title}. ${clean.slice(i, i + 700)}` });
  }
  return out;
}

async function allChunks(): Promise<{ chunks: Chunk[]; items: Map<string, SearchItem> }> {
  const items = new Map<string, SearchItem>();
  const chunks: Chunk[] = [];
  const wiki = ((await withStore<{ id: string; title: string; text: string; url: string }[]>(WIKI, 'readonly', (s) => s.getAll())) ?? []) as {
    id: string;
    title: string;
    text: string;
    url: string;
  }[];
  for (const a of wiki) {
    const key = `wiki-${a.id}`;
    items.set(key, { key, kind: 'wiki', title: a.title, where: 'Wikipedia (offline copy)', fileType: 'WIKIPEDIA', text: a.text, url: a.url });
    chunks.push(...chunksOf(key, a.title, a.text, 2)); // same as the publish-time vectors
  }
  for (const it of await loadSearchItems().catch(() => [] as SearchItem[])) {
    items.set(it.key, it);
    chunks.push(...chunksOf(it.key, it.title, it.text, 20));
  }
  return { chunks, items };
}

/* ------------------------------------------------------------------ building */

let building: Promise<void> | null = null;

/** Builds vectors for everything stored that has none yet (resumable; runs in the background). */
export function buildSemanticIndex(): Promise<void> {
  return (building ??= (async () => {
    set({ status: 'loading', error: null });
    await call('load');
    const { chunks } = await allChunks();
    const have = new Set((await withStore<IDBValidKey[]>(VECTORS, 'readonly', (s) => s.getAllKeys())) as string[]);
    const todo = chunks.filter((c) => !have.has(c.id));
    set({ status: 'indexing', done: chunks.length - todo.length, total: chunks.length });
    for (let i = 0; i < todo.length; i += 32) {
      const batch = todo.slice(i, i + 32);
      const vecs = await embed(batch.map((c) => c.text));
      await withStore(VECTORS, 'readwrite', (s) => {
        batch.forEach((c, j) => s.put({ id: c.id, itemKey: c.itemKey, v: vecs[j] }));
      });
      set({ done: state.done + batch.length });
    }
    try {
      localStorage.setItem(READY_KEY, '1');
    } catch {
      /* ignore */
    }
    matrix = null;
    set({ status: 'ready' });
  })()
    .catch((e) => {
      set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
      throw e;
    })
    .finally(() => {
      building = null;
    }));
}

/** Stores vectors computed at publish time (…vec.json next to each knowledge file); returns how many. */
export async function storePrebuiltVectors(url: string, onlyIds?: Set<string>): Promise<number> {
  try {
    const r = await fetch(url);
    if (!r.ok) return 0;
    const j = (await r.json()) as { dim: number; scale: number; ids: string[]; b64: string };
    if (j.dim !== DIM) return 0;
    const bin = atob(j.b64);
    const q = new Int8Array(bin.length);
    for (let i = 0; i < bin.length; i++) q[i] = (bin.charCodeAt(i) << 24) >> 24;
    const rows: { id: string; itemKey: string; v: Float32Array }[] = [];
    j.ids.forEach((id, i) => {
      if (onlyIds && !onlyIds.has(id.slice(0, id.lastIndexOf('#')))) return;
      const v = new Float32Array(DIM);
      for (let d = 0; d < DIM; d++) v[d] = q[i * DIM + d] / j.scale;
      rows.push({ id, itemKey: id.slice(0, id.lastIndexOf('#')), v });
    });
    for (let i = 0; i < rows.length; i += 2000) {
      const part = rows.slice(i, i + 2000);
      await withStore(VECTORS, 'readwrite', (s) => {
        for (const row of part) s.put(row);
      });
    }
    matrix = null;
    return rows.length;
  } catch {
    return 0;
  }
}

/* ------------------------------------------------------------------ searching */

let matrix: { ids: string[]; itemKeys: string[]; data: Float32Array } | null = null;
async function getMatrix() {
  if (matrix) return matrix;
  const rows = ((await withStore<{ id: string; itemKey: string; v: Float32Array }[]>(VECTORS, 'readonly', (s) => s.getAll())) ?? []) as {
    id: string;
    itemKey: string;
    v: Float32Array;
  }[];
  const data = new Float32Array(rows.length * DIM);
  rows.forEach((r, i) => data.set(r.v, i * DIM));
  matrix = { ids: rows.map((r) => r.id), itemKeys: rows.map((r) => r.itemKey), data };
  return matrix;
}

export interface SemanticHit {
  item: SearchItem;
  /** The matching piece of the text. */
  passage: string;
  score: number;
}

/** The pieces of stored text closest in meaning to the question (best first). */
export async function semanticSearch(query: string, k = 6): Promise<SemanticHit[]> {
  if (!semanticEnabled()) return [];
  const [m, [q]] = await Promise.all([getMatrix(), embed([query])]);
  if (!q || m.ids.length === 0) return [];
  const n = m.ids.length;
  const scores = new Float32Array(n);
  for (let r = 0; r < n; r++) {
    let dot = 0;
    const off = r * DIM;
    for (let d = 0; d < DIM; d++) dot += m.data[off + d] * q[d];
    scores[r] = dot;
  }
  const order = Array.from(scores.keys())
    .sort((a, b) => scores[b] - scores[a])
    .slice(0, k * 3);
  const { items } = await allItemsCached();
  const out: SemanticHit[] = [];
  const perItem = new Map<string, number>();
  for (const r of order) {
    const item = items.get(m.itemKeys[r]);
    if (!item) continue;
    if ((perItem.get(item.key) ?? 0) >= 2) continue;
    perItem.set(item.key, (perItem.get(item.key) ?? 0) + 1);
    const idx = Number(m.ids[r].split('#').pop());
    const clean = item.text.replace(/\s+/g, ' ').trim();
    out.push({ item, passage: clean.slice(idx * 650, idx * 650 + 700), score: scores[r] });
    if (out.length >= k) break;
  }
  return out;
}

let itemsCache: { at: number; items: Map<string, SearchItem> } | null = null;
async function allItemsCached() {
  if (itemsCache && Date.now() - itemsCache.at < 60_000) return itemsCache;
  const { items } = await allChunks();
  itemsCache = { at: Date.now(), items };
  return itemsCache;
}

/** Picks the single sentence closest in meaning to the question from the given passages. */
export async function bestSentence(query: string, hits: SemanticHit[]): Promise<{ text: string; item: SearchItem; score: number } | null> {
  const cands: { text: string; item: SearchItem }[] = [];
  for (const h of hits.slice(0, 3)) {
    const sents = h.passage.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/).filter((s) => s.length > 20 && s.length < 500);
    for (const s of sents.slice(0, 12)) cands.push({ text: s, item: h.item });
  }
  if (cands.length === 0) return null;
  const [q, ...vs] = await embed([query, ...cands.map((c) => c.text)]);
  let best = -1;
  let bi = 0;
  vs.forEach((v, i) => {
    let dot = 0;
    for (let d = 0; d < DIM; d++) dot += v[d] * q[d];
    if (dot > best) {
      best = dot;
      bi = i;
    }
  });
  return { ...cands[bi], score: best };
}
