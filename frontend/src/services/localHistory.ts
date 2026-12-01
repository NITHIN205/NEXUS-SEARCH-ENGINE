import type { Algorithm } from '../types/api';

/**
 * Recent searches kept in this browser. The backend also records every search it executes; this
 * store lets the UI offer instant history, remove individual entries and clear history without
 * inventing any server data.
 */
export interface LocalSearchEntry {
  query: string;
  algorithm: Algorithm;
  resultCount: number | null;
  searchedAt: string;
}

const STORAGE_KEY = 'nexus.localHistory.v1';
const HIDDEN_KEY = 'nexus.hiddenHistory.v1';
const MAX_ENTRIES = 15;

const EMPTY: LocalSearchEntry[] = [];
const EMPTY_HIDDEN: string[] = [];

function readEntries(): LocalSearchEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return EMPTY;
    return parsed
      .filter((e): e is LocalSearchEntry => Boolean(e) && typeof e === 'object' && typeof (e as LocalSearchEntry).query === 'string')
      .slice(0, MAX_ENTRIES);
  } catch {
    return EMPTY;
  }
}

function readHidden(): string[] {
  try {
    const raw = localStorage.getItem(HIDDEN_KEY);
    if (!raw) return EMPTY_HIDDEN;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : EMPTY_HIDDEN;
  } catch {
    return EMPTY_HIDDEN;
  }
}

let entries: LocalSearchEntry[] = readEntries();
let hidden: string[] = readHidden();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function persistEntries() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    /* storage may be unavailable; the in-memory copy still works */
  }
}

function persistHidden() {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden));
  } catch {
    /* ignore */
  }
}

export function subscribeLocalHistory(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLocalHistory(): LocalSearchEntry[] {
  return entries;
}

export function getHiddenHistory(): string[] {
  return hidden;
}

export function getEmptyHistory(): LocalSearchEntry[] {
  return EMPTY;
}

export function getEmptyHidden(): string[] {
  return EMPTY_HIDDEN;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function addLocalSearch(entry: LocalSearchEntry) {
  const query = entry.query.trim();
  if (!query) return;
  entries = [entry, ...entries.filter((e) => !same(e.query, query))].slice(0, MAX_ENTRIES);
  hidden = hidden.filter((h) => !same(h, query));
  persistEntries();
  persistHidden();
  emit();
}

export function removeLocalSearch(query: string) {
  const next = entries.filter((e) => !same(e.query, query));
  if (next.length === entries.length) return;
  entries = next;
  persistEntries();
  emit();
}

/** Hides a server-side history entry from the autocomplete list in this browser. */
export function hideHistoryQuery(query: string) {
  if (!query.trim() || hidden.some((h) => same(h, query))) return;
  hidden = [...hidden, query.trim()];
  persistHidden();
  emit();
}

/** Clears local history and hides every known server query from autocomplete in this browser. */
export function clearLocalHistory(serverQueries: string[] = []) {
  entries = EMPTY;
  const merged = new Set(hidden.map((h) => h.trim().toLowerCase()));
  for (const q of serverQueries) if (q.trim()) merged.add(q.trim().toLowerCase());
  hidden = [...merged];
  persistEntries();
  persistHidden();
  emit();
}
