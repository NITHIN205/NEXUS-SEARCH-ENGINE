import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Algorithm, DocumentSummary, SearchHistoryEntry } from '../types/api';
import { getSearchHistory } from '../services/searchService';
import { listDocuments } from '../services/documentService';

export interface Suggestion {
  kind: 'history' | 'document';
  text: string;
  /** For history entries: how the query was run last time. */
  algorithm?: Algorithm;
  resultCount?: number;
  /** For document titles: the document id. */
  documentId?: number;
}

/**
 * Real suggestions only: previous queries from the backend search history and titles of documents
 * that are actually indexed. Loaded lazily (on first focus) and refreshed after each search.
 */
export function useSuggestions(input: string, refreshKey: unknown) {
  const [history, setHistory] = useState<SearchHistoryEntry[]>([]);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const mounted = useRef(true);
  const generation = useRef(0);

  const load = useCallback(() => {
    const gen = ++generation.current;
    Promise.allSettled([getSearchHistory(60), listDocuments()]).then(([h, d]) => {
      // Ignore stale responses and responses that arrive after unmount.
      if (!mounted.current || gen !== generation.current) return;
      if (h.status === 'fulfilled') setHistory(h.value);
      if (d.status === 'fulfilled') setDocuments(d.value.filter((doc) => doc.status === 'INDEXED'));
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (loaded) load();
  }, [refreshKey]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const suggestions = useMemo<Suggestion[]>(() => {
    const needle = input.trim().toLowerCase();
    const seen = new Set<string>();
    const recent: Suggestion[] = [];
    for (const h of history) {
      const key = h.query.toLowerCase();
      if (seen.has(key) || key === needle) continue;
      if (needle && !key.includes(needle)) continue;
      seen.add(key);
      recent.push({ kind: 'history', text: h.query, algorithm: h.algorithm, resultCount: h.resultCount });
      if (recent.length >= (needle ? 4 : 6)) break;
    }
    const docs: Suggestion[] = needle
      ? documents
          .filter((d) => d.title.toLowerCase().includes(needle) && d.title.toLowerCase() !== needle)
          .slice(0, 3)
          .map((d) => ({ kind: 'document', text: d.title, documentId: d.id }))
      : [];
    return [...recent, ...docs];
  }, [history, documents, input]);

  const ensureLoaded = useCallback(() => {
    if (!loaded) load();
  }, [loaded, load]);

  return { suggestions, ensureLoaded };
}
