import { useSyncExternalStore } from 'react';
import { offlineSyncEnabled, syncOfflineLibrary } from './offlineLibrary';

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
  const sync = () => {
    void syncOfflineLibrary().catch(() => undefined);
    // Offline answers on every device, no setup: the small Wikipedia knowledge file.
    if (offlineSyncEnabled()) void import('./wikiPack').then((m) => m.loadCoreKnowledge()).catch(() => undefined);
    // Files added while offline go to the library now.
    void import('./deviceDocs').then((m) => m.uploadPending()).catch(() => undefined);
    void warmOfflineReaders();
  };
  window.setTimeout(sync, 8000);
  window.addEventListener('online', () => window.setTimeout(sync, 3000));
}

/**
 * Once the user prepares for offline use (a local model or Wikipedia pack on the device), fetch every
 * file of the current version once (local AI engine, PDF/Word readers, OCR engine and English data)
 * so the service worker keeps them and everything works offline. Repeats after each site update.
 */
export async function warmOfflineReaders(): Promise<void> {
  try {
    if (!navigator.onLine || !('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
    const ready = localStorage.getItem('nexus.localAi.hasModel') === '1' || (localStorage.getItem('nexus.wiki.packs.v3') ?? '[]') !== '[]';
    if (!ready) return;
    const manifest = await (await fetch('/asset-manifest.json', { cache: 'no-store' })).text();
    if (localStorage.getItem('nexus.offline.warmed') === manifest) return;
    const { simd, relaxedSimd } = await import('wasm-feature-detect');
    const core = (await relaxedSimd()) ? 'relaxedsimd-lstm' : (await simd()) ? 'simd-lstm' : 'lstm';
    const files = [...(JSON.parse(manifest) as string[]), '/tesseract/worker.min.js', `/tesseract/tesseract-core-${core}.wasm.js`, '/tesseract/lang/eng.traineddata.gz'];
    for (const f of files) await fetch(f).then((r) => r.blob());
    localStorage.setItem('nexus.offline.warmed', manifest);
  } catch {
    /* try again next time */
  }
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
