import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Algorithm, DocumentSummary, SearchHistoryEntry } from '../types/api';
import { getDashboardStats } from '../services/dashboardService';
import { listDocuments } from '../services/documentService';
import { useLocalHistory } from './useLocalHistory';
import { getCompletions, predictQueries } from '../services/suggestService';
import { vaultState } from '../services/vault';

export interface Suggestion {
  /** complete: finishes the typed word from document text; ai: AI-predicted query. */
  kind: 'history' | 'document' | 'complete' | 'ai';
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
export function useSuggestions(input: string, refreshKey: unknown, typing = false) {
  const [history, setHistory] = useState<SearchHistoryEntry[]>([]);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const local = useLocalHistory();
  const [completions, setCompletions] = useState<{ for: string; items: string[] }>({ for: '', items: [] });
  const [predictions, setPredictions] = useState<{ for: string; items: string[] }>({ for: '', items: [] });
  const [predicting, setPredicting] = useState(false);
  const aiDisabled = useRef(false);
  const predictionCache = useRef(new Map<string, string[]>());

  // Autocomplete from document words: quick, debounced lightly, only while the user is typing.
  useEffect(() => {
    const text = input.replace(/\s+/g, ' ');
    if (!typing || text.trim().length < 2) {
      setCompletions({ for: text, items: [] });
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      getCompletions(text, ctrl.signal)
        .then((res) => setCompletions({ for: text, items: res.completions }))
        .catch(() => undefined);
    }, 120);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [input, typing]);

  // AI predictions: only after a pause in typing, at least 3 characters, cached per text.
  useEffect(() => {
    const text = input.trim().replace(/\s+/g, ' ');
    if (!typing || text.length < 3 || aiDisabled.current || vaultState().privateMode) {
      setPredicting(false);
      return;
    }
    const cached = predictionCache.current.get(text.toLowerCase());
    if (cached) {
      setPredictions({ for: text, items: cached });
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      setPredicting(true);
      predictQueries(text, ctrl.signal)
        .then((res) => {
          predictionCache.current.set(text.toLowerCase(), res.predictions);
          setPredictions({ for: text, items: res.predictions });
        })
        .catch((err: unknown) => {
          // AI not configured / older backend: stop asking for this session.
          const status = (err as { status?: number })?.status;
          if (status === 404 || status === 405 || status === 503) aiDisabled.current = true;
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setPredicting(false);
        });
    }, 650);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [input, typing]);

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

    // Past searches are not shown: the list only offers word completions, AI predictions and document titles.
    const showHistory = false;
    for (const entry of showHistory ? local.entries : []) {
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
    if (showHistory && recent.length < limit) {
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
    // Word completions and AI predictions first (when they belong to the current text).
    const smart: Suggestion[] = [];
    const pushSmart = (s: Suggestion) => {
      const key = s.text.trim().toLowerCase();
      if (!key || key === needle || seen.has(key)) return;
      seen.add(key);
      smart.push(s);
    };
    if (needle) {
      if (completions.for.trim().toLowerCase() === needle) {
        completions.items.slice(0, 3).forEach((text) => pushSmart({ kind: 'complete', text }));
      }
      if (predictions.for.toLowerCase() === needle.replace(/\s+/g, ' ')) {
        predictions.items.slice(0, 4).forEach((text) => pushSmart({ kind: 'ai', text }));
      }
    }
    const room = Math.max(2, (needle ? 9 : 7) - smart.length);
    return [...smart, ...recent.slice(0, room), ...docs.filter((d) => !seen.has(d.text.toLowerCase())).slice(0, needle ? 2 : 3)];
  }, [history, documents, input, local.entries, local.hidden, completions, predictions]);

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

  const hasHistory = false;

  return { suggestions, ensureLoaded, removeHistory, clearHistory, hasHistory, predicting };
}
