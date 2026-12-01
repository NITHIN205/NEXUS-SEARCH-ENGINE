import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Algorithm, DocumentSummary, SearchHistoryEntry } from '../types/api';
import { getDashboardStats } from '../services/dashboardService';
import { listDocuments } from '../services/documentService';
import { useLocalHistory } from './useLocalHistory';

export interface Suggestion {
  kind: 'history' | 'document';
  text: string;
  /** For history entries: how the query was run last time. */
  algorithm?: Algorithm;
  resultCount?: number;
  /** For document titles: the document id. */
  documentId?: number;
  /** Where a history entry came from, so it can be removed from the right place. */
  source?: 'local' | 'server';
}

/**
 * Real suggestions only: this browser's recent searches (persisted locally), previous queries from
 * the backend search history, and titles of documents that are actually indexed. Loaded lazily
 * (on first focus) and refreshed after each search.
 */
export function useSuggestions(input: string, refreshKey: unknown) {
  const [history, setHistory] = useState<SearchHistoryEntry[]>([]);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const local = useLocalHistory();

  const load = useCallback(() => {
    const gen = ++generation.current;
    Promise.allSettled([getDashboardStats(), listDocuments()]).then(([h, d]) => {
      // Ignore stale responses and responses that arrive after unmount.
      if (!mounted.current || gen !== generation.current) return;
      if (h.status === 'fulfilled') setHistory(h.value.recentSearches);
      if (d.status === 'fulfilled') setDocuments(d.value.filter((doc) => doc.status === 'INDEXED'));
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (loaded) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey, load]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const suggestions = useMemo<Suggestion[]>(() => {
    const needle = input.trim().toLowerCase();
    const limit = needle ? 5 : 7;
    const seen = new Set<string>();
    const recent: Suggestion[] = [];

    const pushHistory = (s: Suggestion) => {
      const key = s.text.trim().toLowerCase();
      if (!key || seen.has(key) || key === needle) return;
      if (needle && !key.includes(needle)) return;
      seen.add(key);
      recent.push(s);
    };

    // Newest local searches first: instant, available even before the backend loads.
    for (const entry of local.entries) {
      pushHistory({
        kind: 'history',
        text: entry.query,
        algorithm: entry.algorithm,
        resultCount: entry.resultCount ?? undefined,
        source: 'local',
      });
      if (recent.length >= limit) break;
    }

    // Then server-recorded searches this browser has not hidden.
    const hidden = new Set(local.hidden.map((h) => h.trim().toLowerCase()));
    if (recent.length < limit) {
      for (const h of history) {
        if (hidden.has(h.query.trim().toLowerCase())) continue;
        pushHistory({ kind: 'history', text: h.query, algorithm: h.algorithm, resultCount: h.resultCount, source: 'server' });
        if (recent.length >= limit) break;
      }
    }

    const docs: Suggestion[] = needle
      ? documents
          .filter((d) => d.title.toLowerCase().includes(needle) && !seen.has(d.title.toLowerCase()) && d.title.toLowerCase() !== needle)
          .slice(0, 3)
          .map((d) => ({ kind: 'document', text: d.title, documentId: d.id }))
      : [];
    return [...recent, ...docs];
  }, [history, documents, input, local.entries, local.hidden]);

  const ensureLoaded = useCallback(() => {
    if (!loaded) load();
  }, [loaded, load]);

  const removeHistory = useCallback(
    (query: string) => {
      local.remove(query);
      local.hide(query);
      // Backend-returned suggestions are hidden locally; the server record is never altered.
      setHistory((prev) => prev.filter((h) => h.query.trim().toLowerCase() !== query.trim().toLowerCase()));
    },
    [local],
  );

  const clearHistory = useCallback(() => {
    local.clear(history.map((h) => h.query));
    setHistory([]);
  }, [local, history]);

  const hasHistory = local.entries.length > 0 || history.some((h) => !local.hidden.includes(h.query));

  return { suggestions, ensureLoaded, removeHistory, clearHistory, hasHistory };
}
