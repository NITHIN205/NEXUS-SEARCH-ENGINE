import { useEffect, useState } from 'react';
import { request } from './api';
import { vaultState } from './vault';
import { CHATS_STORE, DB_STORE, LOCAL_DOCS, PAGES_STORE, openDb, stem, terms, withStore } from './offlineDb';

export { ENCYCLOPEDIA, LOCAL_DOCS, VECTORS, WIKI, openDb, stem, terms, withStore } from './offlineDb';

/**
 * Offline library: a copy of the public library's extracted text, kept on this device in IndexedDB,
 * so the installed app can still search your documents without internet. Private workspaces are
 * never copied (they stay encrypted on the server).
 */

export interface OfflineDoc {
  /** PDFs: [page number, text] for each page, and the total number of pages. */
  pages?: [number, string][];
  pageCount?: number;
  id: number;
  title: string;
  filename: string;
  fileType: string;
  uploadedAt: string;
  checksum: string;
  text: string;
}

export interface OfflineHit {
  doc: SearchItem;
  score: number;
  snippet: string;
  highlights: { start: number; end: number }[];
  matched: string[];
}

const STORE = DB_STORE;
const PAGES = PAGES_STORE;
const CHATS = CHATS_STORE;
// v2: documents became private per account, so copies made before that are refreshed right away.
const META_KEY = 'nexus.offline.syncedAt.v2';
/** Refresh the copy at most this often. */
const SYNC_EVERY_MS = 30 * 60 * 1000;

export async function loadOfflineDocs(): Promise<OfflineDoc[]> {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result as OfflineDoc[]);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

async function replaceOfflineDocs(docs: OfflineDoc[]): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.clear();
      for (const d of docs) store.put(d);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/* ------------------------------------------------------------------ saved web pages */

export interface SavedPage {
  /** The page address (also its key). */
  id: string;
  url: string;
  title: string;
  site: string;
  text: string;
  folder: string;
  savedAt: string;
}

const pageListeners = new Set<() => void>();
export function onPagesChanged(l: () => void): () => void {
  pageListeners.add(l);
  return () => pageListeners.delete(l);
}
const pagesChanged = () => pageListeners.forEach((l) => l());

export async function listSavedPages(): Promise<SavedPage[]> {
  const all = ((await withStore<SavedPage[]>(PAGES, 'readonly', (s) => s.getAll())) ?? []) as SavedPage[];
  return all.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export async function isPageSaved(url: string): Promise<boolean> {
  return (await withStore(PAGES, 'readonly', (s) => s.count(url))) === 1;
}

/** Downloads a page through NEXUS (online only) and keeps its readable text on this device. */
export async function savePage(url: string, folder = 'Saved'): Promise<SavedPage> {
  const res = await request<{ url: string; title: string; site: string; text: string; fetchedAt: string }>(
    `/api/web/page?url=${encodeURIComponent(url)}`,
  );
  const page: SavedPage = {
    id: url,
    url: res.url || url,
    title: res.title,
    site: res.site,
    text: res.text,
    folder,
    savedAt: new Date().toISOString(),
  };
  await withStore(PAGES, 'readwrite', (s) => s.put(page));
  pagesChanged();
  return page;
}

export async function updatePage(page: SavedPage): Promise<void> {
  await withStore(PAGES, 'readwrite', (s) => s.put(page));
  pagesChanged();
}

export async function deletePage(id: string): Promise<void> {
  await withStore(PAGES, 'readwrite', (s) => s.delete(id));
  pagesChanged();
}

/* ------------------------------------------------------------------ local AI conversations */

export interface LocalChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Passages from the device's library that the answer was given with. */
  sources?: { title: string; where: string }[];
}

export interface LocalChat {
  id: string;
  title: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  messages: LocalChatMessage[];
}

export async function listLocalChats(): Promise<LocalChat[]> {
  const all = ((await withStore<LocalChat[]>(CHATS, 'readonly', (s) => s.getAll())) ?? []) as LocalChat[];
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveLocalChat(chat: LocalChat): Promise<void> {
  await withStore(CHATS, 'readwrite', (s) => s.put(chat));
}

export async function deleteLocalChat(id: string): Promise<void> {
  await withStore(CHATS, 'readwrite', (s) => s.delete(id));
}

export function lastSynced(): number | null {
  try {
    const v = Number(localStorage.getItem(META_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** Downloads the latest copy of the public library (quietly; failures just keep the old copy). */
const SYNC_PREF = 'nexus.offline.sync';
/** The user can turn off keeping a copy of the library on the device (on by default). */
export function offlineSyncEnabled(): boolean {
  try {
    return localStorage.getItem(SYNC_PREF) !== 'off';
  } catch {
    return true;
  }
}
export function setOfflineSyncEnabled(on: boolean): void {
  try {
    localStorage.setItem(SYNC_PREF, on ? 'on' : 'off');
  } catch {
    /* ignore */
  }
}

export async function syncOfflineLibrary(force = false): Promise<boolean> {
  if (!navigator.onLine) return false;
  if (!offlineSyncEnabled()) return false;
  if (vaultState().workspaceId != null) {
    // Signed in: private documents are never copied to the device. Drop any copy made before
    // documents became private (it held what used to be the shared library).
    if (!lastSynced()) {
      await replaceOfflineDocs([]);
      try {
        localStorage.setItem(META_KEY, String(Date.now()));
      } catch {
        /* storage unavailable */
      }
    }
    return false;
  }
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData && !force) return false;
  const last = lastSynced();
  if (!force && last && Date.now() - last < SYNC_EVERY_MS) return false;
  const docs = await request<OfflineDoc[]>('/api/documents/offline-pack');
  if (vaultState().workspaceId != null) return false; // switched library meanwhile
  await replaceOfflineDocs(docs);
  try {
    localStorage.setItem(META_KEY, String(Date.now()));
  } catch {
    /* storage unavailable */
  }
  return true;
}

/* ------------------------------------------------------------------ on-device search (BM25) */

/** Anything searchable on the device: an uploaded document's text or a saved web page. */
export interface SearchItem {
  key: string;
  kind: 'doc' | 'page' | 'wiki';
  title: string;
  /** File name, or the page address. */
  where: string;
  fileType: string;
  text: string;
  url?: string;
}

export function docItem(d: OfflineDoc): SearchItem {
  return { key: `doc-${d.id}`, kind: 'doc', title: d.title, where: d.filename, fileType: d.fileType, text: d.text };
}

export function pageItem(p: SavedPage): SearchItem {
  return { key: `page-${p.id}`, kind: 'page', title: p.title, where: p.url, fileType: 'WEB PAGE', text: p.text, url: p.url };
}

/** Everything searchable on this device: the library copy plus saved web pages. */
export async function loadSearchItems(): Promise<SearchItem[]> {
  const [docs, pages, device] = await Promise.all([
    loadOfflineDocs().catch(() => []),
    listSavedPages().catch(() => []),
    // Files added on this device (read in the browser, see deviceDocs.ts).
    withStore<{ id: string; title: string; filename: string; fileType: string; text: string; status: string }[]>(LOCAL_DOCS, 'readonly', (s) => s.getAll()).catch(() => []),
  ]);
  const local = (device ?? [])
    .filter((d) => d.text && d.status !== 'failed')
    .map((d): SearchItem => ({ key: `device-${d.id}`, kind: 'doc', title: d.title, where: `${d.filename} (on this device)`, fileType: d.fileType, text: d.text }));
  return [...docs.map(docItem), ...pages.map(pageItem), ...local];
}

/** The best passages (about 900 characters each) for a question, for the local AI to answer from. */
export function passagesFor(items: SearchItem[], query: string, count = 3): { item: SearchItem; text: string }[] {
  const q = [...new Set(terms(query))];
  if (q.length === 0) return [];
  const out: { item: SearchItem; text: string; score: number }[] = [];
  for (const item of items) {
    const text = item.text;
    const step = 600;
    for (let start = 0; start < text.length; start += step) {
      const chunk = text.slice(start, start + 900);
      const t = terms(chunk);
      let score = 0;
      for (const w of q) {
        const f = t.filter((x) => x === w).length;
        if (f) score += 1 + Math.log(1 + f);
      }
      if (score > 0) out.push({ item, text: chunk.replace(/\s+/g, ' ').trim(), score });
    }
  }
  out.sort((a, b) => b.score - a.score);
  const picked: { item: SearchItem; text: string }[] = [];
  const seen = new Map<string, number>();
  for (const p of out) {
    if ((seen.get(p.item.key) ?? 0) >= 2) continue; // at most two passages from one source
    seen.set(p.item.key, (seen.get(p.item.key) ?? 0) + 1);
    picked.push({ item: p.item, text: p.text });
    if (picked.length >= count) break;
  }
  return picked;
}

export function searchOffline(docs: SearchItem[], query: string, limit = 20): OfflineHit[] {
  const q = [...new Set(terms(query))];
  if (q.length === 0 || docs.length === 0) return [];
  const k1 = 1.5;
  const b = 0.75;
  const tokenized = docs.map((d) => terms(`${d.title} ${d.text}`));
  const avg = tokenized.reduce((s, t) => s + t.length, 0) / tokenized.length || 1;
  const df = new Map<string, number>();
  for (const t of q) df.set(t, tokenized.filter((tok) => tok.includes(t)).length);

  const hits: OfflineHit[] = [];
  tokenized.forEach((tok, i) => {
    const tf = new Map<string, number>();
    for (const t of tok) if (df.has(t)) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    const matched: string[] = [];
    for (const t of q) {
      const f = tf.get(t) ?? 0;
      if (!f) continue;
      matched.push(t);
      const n = df.get(t) ?? 0;
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * tok.length) / avg)));
    }
    if (score > 0) hits.push({ doc: docs[i], score, matched, ...snippetFor(docs[i].text, q) });
  });
  return hits.sort((x, y) => y.score - x.score).slice(0, limit);
}

/** About 260 characters around the first matching word, with the matching words marked. */
function snippetFor(text: string, q: string[]): { snippet: string; highlights: { start: number; end: number }[] } {
  const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)];
  const first = words.find((m) => q.includes(stem(m[0].toLowerCase())));
  const center = first?.index ?? 0;
  const start = Math.max(0, center - 90);
  const end = Math.min(text.length, start + 260);
  const raw = text.slice(start, end).replace(/\s+/g, ' ');
  const snippet = `${start > 0 ? '… ' : ''}${raw}${end < text.length ? ' …' : ''}`;
  const highlights: { start: number; end: number }[] = [];
  for (const m of snippet.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (q.includes(stem(m[0].toLowerCase()))) highlights.push({ start: m.index!, end: m.index! + m[0].length });
  }
  return { snippet, highlights };
}

/* ------------------------------------------------------------------ online / offline */

/** True while the browser says there is no internet connection. */
export function useOffline(): boolean {
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine);
  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return offline;
}
