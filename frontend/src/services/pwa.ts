import { useSyncExternalStore } from 'react';
import { syncOfflineLibrary } from './offlineLibrary';

/**
 * Installable app support: registers the service worker (production only), remembers the browser's
 * "install" offer so NEXUS can show its own Install button, and keeps the offline library fresh.
 */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
let installed = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setupPwa(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // show NEXUS's own button instead of the browser's mini bar
    deferred = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    installed = true;
    emit();
    void syncOfflineLibrary(true).catch(() => undefined);
  });
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    });
  }
  // Keep the offline copy fresh: shortly after start, and whenever the connection comes back.
  const sync = () => void syncOfflineLibrary().catch(() => undefined);
  window.setTimeout(sync, 8000);
  window.addEventListener('online', () => window.setTimeout(sync, 3000));
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export interface InstallState {
  /** The browser offered installation (Chrome, Edge, Android). */
  canInstall: boolean;
  /** Already running as the installed app. */
  installed: boolean;
  /** iPhone/iPad Safari: installs only through Share → Add to Home Screen. */
  ios: boolean;
}

let snapshot: InstallState | null = null;
function getSnapshot(): InstallState {
  const ios = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
  const next = { canInstall: deferred != null, installed: !!installed, ios };
  if (!snapshot || snapshot.canInstall !== next.canInstall || snapshot.installed !== next.installed || snapshot.ios !== next.ios) snapshot = next;
  return snapshot;
}

export function useInstall(): InstallState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  emit();
  await e.prompt();
  const { outcome } = await e.userChoice;
  return outcome === 'accepted';
}
