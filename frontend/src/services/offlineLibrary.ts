import { useEffect, useState } from 'react';
import { request } from './api';
import { vaultState } from './vault';

/**
 * Offline library: a copy of the public library's extracted text, kept on this device in IndexedDB,
 * so the installed app can still search your documents without internet. Private workspaces are
 * never copied (they stay encrypted on the server).
 */

export interface OfflineDoc {
  id: number;
  title: string;
  filename: string;
  fileType: string;
  uploadedAt: string;
  checksum: string;
  text: string;
}

export interface OfflineHit {
  doc: OfflineDoc;
  score: number;
  snippet: string;
  highlights: { start: number; end: number }[];
  matched: string[];
}

const DB = 'nexus-offline';
const STORE = 'docs';
const META_KEY = 'nexus.offline.syncedAt';
/** Refresh the copy at most this often. */
const SYNC_EVERY_MS = 30 * 60 * 1000;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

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

export function lastSynced(): number | null {
  try {
    const v = Number(localStorage.getItem(META_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** Downloads the latest copy of the public library (quietly; failures just keep the old copy). */
export async function syncOfflineLibrary(force = false): Promise<boolean> {
  if (!navigator.onLine) return false;
  if (vaultState().workspaceId != null) return false; // only the public library is copied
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

const STOP = new Set(
  'a an and are as at be but by for from has have he her his i if in into is it its of on or our she so than that the their them there these they this to was we were what when where which who will with you your'.split(' '),
);

function stem(w: string): string {
  // Light suffix stripping so "searching", "searched" and "searches" meet.
  return w.replace(/(ingly|edly|ing|ed|es|s)$/, (m, _g, off: number) => (off >= 3 ? '' : m));
}

function terms(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => !STOP.has(t)).map(stem);
}

export function searchOffline(docs: OfflineDoc[], query: string, limit = 20): OfflineHit[] {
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
