import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  addLocalSearch,
  clearLocalHistory,
  getEmptyHidden,
  getEmptyHistory,
  getHiddenHistory,
  getLocalHistory,
  hideHistoryQuery,
  removeLocalSearch,
  subscribeLocalHistory,
  type LocalSearchEntry,
} from '../services/localHistory';

/** Shared, persisted recent-search history (all subscribers stay in sync). */
export function useLocalHistory() {
  const entries = useSyncExternalStore(subscribeLocalHistory, getLocalHistory, getEmptyHistory);
  const hidden = useSyncExternalStore(subscribeLocalHistory, getHiddenHistory, getEmptyHidden);

  const add = useCallback((entry: LocalSearchEntry) => addLocalSearch(entry), []);
  const remove = useCallback((query: string) => removeLocalSearch(query), []);
  const hide = useCallback((query: string) => hideHistoryQuery(query), []);
  const clear = useCallback((serverQueries: string[] = []) => clearLocalHistory(serverQueries), []);

  return useMemo(() => ({ entries, hidden, add, remove, hide, clear }), [entries, hidden, add, remove, hide, clear]);
}
