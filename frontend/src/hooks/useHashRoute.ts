import { useCallback, useEffect, useState } from 'react';

export type RoutePath = '/' | '/search' | '/documents' | '/dashboard' | '/history' | '/insights' | '/vault' | '/chat' | '/certify' | '/downloads';

export interface Route {
  path: RoutePath;
  params: URLSearchParams;
}

const KNOWN: RoutePath[] = ['/', '/search', '/documents', '/dashboard', '/history', '/insights', '/vault', '/chat', '/certify', '/downloads'];

function parse(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart = ''] = raw.split('?');
  const path = (KNOWN as string[]).includes(pathPart) ? (pathPart as RoutePath) : '/';
  return { path, params: new URLSearchParams(queryPart) };
}

/** Minimal hash router: deep links and browser back/forward work without a server-side fallback. */
export function useHashRoute() {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));

  useEffect(() => {
    const onChange = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = useCallback((path: RoutePath, params?: Record<string, string>) => {
    const query = params ? new URLSearchParams(params).toString() : '';
    const next = `#${path}${query ? `?${query}` : ''}`;
    if (window.location.hash !== next) {
      window.location.hash = next;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return { route, navigate };
}
