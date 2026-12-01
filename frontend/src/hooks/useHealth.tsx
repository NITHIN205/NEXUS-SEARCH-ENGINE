import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { HealthResponse } from '../types/api';
import { getHealth } from '../services/dashboardService';
import { describeError, isAbortError } from '../services/api';

export type Connection = 'checking' | 'online' | 'degraded' | 'offline';

interface HealthState {
  connection: Connection;
  health: HealthResponse | null;
  error: string | null;
  refresh: () => void;
}

const HealthContext = createContext<HealthState | null>(null);
const POLL_MS = 15000;

/** Polls GET /api/health so every view shows the real backend state. */
export function HealthProvider({ children }: { children: ReactNode }) {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [connection, setConnection] = useState<Connection>('checking');
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    getHealth(ctrl.signal)
      .then((h) => {
        setHealth(h);
        setError(null);
        setConnection(h.status === 'UP' ? 'online' : h.status === 'DEGRADED' ? 'degraded' : 'offline');
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        setHealth(null);
        setError(describeError(err));
        setConnection('offline');
      });
  }, []);

  useEffect(() => {
    refresh();
    const id = window.setInterval(refresh, POLL_MS);
    return () => {
      window.clearInterval(id);
      controller.current?.abort();
    };
  }, [refresh]);

  return <HealthContext.Provider value={{ connection, health, error, refresh }}>{children}</HealthContext.Provider>;
}

export function useHealth(): HealthState {
  const ctx = useContext(HealthContext);
  if (!ctx) throw new Error('useHealth must be used inside HealthProvider');
  return ctx;
}
