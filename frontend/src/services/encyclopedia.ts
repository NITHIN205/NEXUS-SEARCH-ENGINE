import { useSyncExternalStore } from 'react';
import { ENCYCLOPEDIA, ENCYCLOPEDIA_TITLE_INDEX, openDb, terms, withStore } from './offlineDb';
import type { EncFile, EncRecord, FromWorker, ToWorker } from './encyclopediaTypes';

/**
 * "All of Wikipedia" offline: the opening section of every English Wikipedia article (about 7.6 million),
 * downloaded in the background from Wikimedia's official dataset and kept in this browser. Searched by
 * title words through an IndexedDB index, so it never has to be loaded into memory.
 */

const KEY = 'nexus.encyclopedia.v1';
/** Space the full download needs on the device (articles plus the search index), with some room to spare. */
export const NEEDED_BYTES = 10 * 1024 ** 3;

interface Saved {
  files: EncFile[];
  /** Row groups finished per file. */
  done: Record<string, number>;
  /** Row groups per file (known once a file has been opened). */
  groups: Record<string, number>;
  complete: boolean;
}

function loadSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null;
    if (s && Array.isArray(s.files)) return { files: s.files, done: s.done ?? {}, groups: s.groups ?? {}, complete: Boolean(s.complete) };
  } catch {
    /* ignore */
  }
  return { files: [], done: {}, groups: {}, complete: false };
}

let saved = loadSaved();
function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    /* storage unavailable: progress is still kept in the articles themselves */
  }
}

export interface EncState {
  status: 'idle' | 'listing' | 'downloading' | 'stopping' | 'error';
  /** Articles on this device. */
  count: number;
  /** 0..1 of the whole download. */
  progress: number;
  filesTotal: number;
  complete: boolean;
  /** A download was started before and is not finished. */
  partial: boolean;
  error: string | null;
}

function overall(): number {
  const n = saved.files.length;
  if (!n) return 0;
  let sum = 0;
  for (const f of saved.files) {
    const g = saved.groups[f.path];
    const d = saved.done[f.path] ?? 0;
    sum += g ? Math.min(1, d / g) : 0;
  }
  return sum / n;
}

let state: EncState = {
  status: 'idle',
  count: 0,
  progress: overall(),
  filesTotal: saved.files.length,
  complete: saved.complete,
  partial: !saved.complete && Object.keys(saved.done).length > 0,
  error: null,
};
const listeners = new Set<() => void>();
function set(p: Partial<EncState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export function encState(): EncState {
  return state;
}
export function useEncyclopedia(): EncState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

let counted = false;
export async function refreshEncCount(force = false): Promise<void> {
  if (counted && !force) return;
  counted = true;
  try {
    set({ count: (await withStore<number>(ENCYCLOPEDIA, 'readonly', (s) => s.count())) ?? 0 });
  } catch {
    /* storage unavailable */
  }
}

/** Free space the browser will let NEXUS use, or null when the browser does not say. */
export async function freeSpace(): Promise<number | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    if (!e?.quota) return null;
    return Math.max(0, e.quota - (e.usage ?? 0));
  } catch {
    return null;
  }
}

let worker: Worker | null = null;
let countTimer: ReturnType<typeof setInterval> | null = null;

function stopWorker() {
  worker?.terminate();
  worker = null;
  if (countTimer) clearInterval(countTimer);
  countTimer = null;
  void refreshEncCount(true);
}

/** Starts or continues the download. */
export function startEncyclopedia(): void {
  if (worker) return;
  if (!navigator.onLine) {
    set({ status: 'error', error: 'Connect to the internet to download Wikipedia.' });
    return;
  }
  void navigator.storage?.persist?.().catch(() => false);
  set({ status: saved.files.length ? 'downloading' : 'listing', error: null });
  worker = new Worker(new URL('./encyclopedia.worker.ts', import.meta.url), { type: 'module' });
  countTimer = setInterval(() => void refreshEncCount(true), 15000);
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data;
    switch (m.type) {
      case 'files':
        saved = { files: m.files, done: {}, groups: {}, complete: false };
        persist();
        set({ status: 'downloading', filesTotal: m.files.length, progress: 0 });
        break;
      case 'file':
        saved.groups[m.path] = m.rowGroups;
        persist();
        set({ progress: overall() });
        break;
      case 'progress':
        saved.done[m.path] = m.rowGroupsDone;
        persist();
        set({ progress: overall(), count: state.count + m.added, partial: true });
        break;
      case 'finished': {
        const complete = !m.stopped;
        saved.complete = complete;
        persist();
        stopWorker();
        set({ status: 'idle', complete, partial: !complete, progress: overall() });
        break;
      }
      case 'error':
        persist();
        stopWorker();
        set({ status: 'error', error: m.message });
        break;
    }
  };
  worker.onerror = (e) => {
    stopWorker();
    set({ status: 'error', error: e.message || 'The Wikipedia download stopped unexpectedly. Click Continue to resume.' });
  };
  worker.postMessage({ type: 'start', files: saved.files.length ? saved.files : null, done: saved.done } satisfies ToWorker);
}

/** Stops after the part being saved now; Continue picks up from there. */
export function stopEncyclopedia(): void {
  if (!worker) return;
  set({ status: 'stopping' });
  worker.postMessage({ type: 'stop' } satisfies ToWorker);
}

export async function deleteEncyclopedia(): Promise<void> {
  stopWorker();
  await withStore(ENCYCLOPEDIA, 'readwrite', (s) => s.clear());
  saved = { files: [], done: {}, groups: {}, complete: false };
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  set({ status: 'idle', count: 0, progress: 0, filesTotal: 0, complete: false, partial: false, error: null });
}

/* ------------------------------------------------------------------ search */

export interface EncHit {
  /** "enc:" + lower-case title. */
  id: string;
  title: string;
  url: string;
  score: number;
  /** The query names this article exactly (e.g. "who is ada lovelace" → Ada Lovelace). */
  strong: boolean;
}

export function articleUrl(title: string): string {
  return `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
}

const QUESTION = /^(?:(?:who|what|where|when|which)(?:'s|\s+(?:is|are|was|were|does|did|do))?|tell\s+me\s+about|explain|define|definition\s+of|meaning\s+of|information\s+(?:on|about))\s+(?:the\s+|a\s+|an\s+)?/i;

/** The topic a question names: "Who is Ada Lovelace?" → "ada lovelace". */
export function topicOf(query: string): string {
  return query.trim().replace(/[?.!]+$/, '').replace(QUESTION, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** How many keys to read per title word; rarer words decide the candidates. */
const PER_TERM = 20000;
const RECORDS = 250;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** Finds articles whose titles match the query's words, best first. */
export async function searchEncyclopedia(query: string, limit = 8): Promise<EncHit[]> {
  if (state.count === 0) {
    await refreshEncCount();
    if (state.count === 0) return [];
  }
  const topic = topicOf(query);
  const q = [...new Set(terms(topic || query))];
  if (!topic && q.length === 0) return [];
  const db = await openDb();
  try {
    const tx = db.transaction(ENCYCLOPEDIA, 'readonly');
    const store = tx.objectStore(ENCYCLOPEDIA);
    const index = store.index(ENCYCLOPEDIA_TITLE_INDEX);
    const exact = topic ? await req(store.get(topic)) as EncRecord | undefined : undefined;

    const matched = new Map<string, number>();
    const lists = await Promise.all(q.map((w) => req(index.getAllKeys(IDBKeyRange.only(w), PER_TERM)) as Promise<IDBValidKey[]>));
    for (const keys of lists) for (const k of keys) matched.set(k as string, (matched.get(k as string) ?? 0) + 1);
    const need = q.length <= 1 ? 1 : Math.ceil(q.length / 2);
    const candidates = [...matched.entries()]
      .filter(([, n]) => n >= need)
      .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)
      .slice(0, RECORDS)
      .map(([k]) => k);
    const records = (await Promise.all(candidates.map((k) => req(store.get(k)) as Promise<EncRecord | undefined>))).filter(
      (r): r is EncRecord => Boolean(r),
    );
    if (exact && !records.some((r) => r.id === exact.id)) records.unshift(exact);

    const qs = new Set(q);
    const scored = records.map((r) => {
      const titleHits = r.tw.filter((w) => qs.has(w)).length;
      const coverTitle = r.tw.length ? titleHits / r.tw.length : 0;
      const coverQuery = q.length ? titleHits / q.length : 0;
      const missing = q.filter((w) => !r.tw.includes(w));
      const body = missing.length ? new Set(terms(`${r.d ?? ''} ${r.x.slice(0, 600)}`)) : null;
      const inBody = body ? missing.filter((w) => body.has(w)).length : 0;
      const isExact = r.id === topic;
      const vague = /\(disambiguation\)$/i.test(r.t) || /\bmay (also )?refer to\b/i.test(r.x.slice(0, 200));
      let score = 2 * coverQuery + 1.5 * coverTitle + (q.length ? inBody / q.length : 0) - 0.03 * r.tw.length;
      if (isExact && !vague) score += 5;
      if (vague) score -= 2;
      return { r, score, strong: !vague && (isExact || (coverTitle === 1 && coverQuery === 1)) };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map(({ r, score, strong }) => ({ id: `enc:${r.id}`, title: r.t, url: articleUrl(r.t), score, strong }));
  } finally {
    db.close();
  }
}

export async function encArticle(id: string): Promise<EncRecord | undefined> {
  return (await withStore<EncRecord>(ENCYCLOPEDIA, 'readonly', (s) => s.get(id.replace(/^enc:/, '')))) as EncRecord | undefined;
}
