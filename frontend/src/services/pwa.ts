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
  // Latest headlines and scores, saved every 30 minutes while online, for offline questions.
  window.setTimeout(() => void import('./newsSnapshot').then((m) => m.startNewsSync()).catch(() => undefined), 10000);
}

/** Must match SHELL in public/sw.js: the service worker serves these files when offline. */
const SHELL_CACHE = 'nexus-shell-v3';

/**
 * Saves every file NEXUS needs offline into the offline cache directly (no waiting for the service
 * worker): the page code, the PDF/Word readers and the OCR engine for everyone, and the local AI
 * engine when a model is on this device. Repeats after each site update (the file list changes).
 */
export async function warmOfflineReaders(): Promise<void> {
  try {
    if (!navigator.onLine || typeof caches === 'undefined') return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    const hasModel = localStorage.getItem('nexus.localAi.hasModel') === '1';
    const meaning = localStorage.getItem('nexus.semantic.ready') === '1';
    const manifest = await (await fetch('/asset-manifest.json', { cache: 'no-store' })).text();
    const key = `${manifest}|ai=${hasModel}|meaning=${meaning}`;
    if (localStorage.getItem('nexus.offline.warmed') === key) return;
    const { simd, relaxedSimd } = await import('wasm-feature-detect');
    const core = (await relaxedSimd()) ? 'relaxedsimd-lstm' : (await simd()) ? 'simd-lstm' : 'lstm';
    // The local AI engine (two large files) only matters when a model is downloaded.
    const isAi = (f: string) => /\/assets\/(lib-|localAi\.worker)/.test(f);
    const files = [
      ...(JSON.parse(manifest) as string[]).filter((f) => hasModel || !isAi(f)),
      '/tesseract/worker.min.js',
      `/tesseract/tesseract-core-${core}.wasm.js`,
      '/tesseract/lang/eng.traineddata.gz',
      // Meaning search: the model and its runtime.
      ...(meaning
        ? [
            '/ort/ort-wasm-simd-threaded.asyncify.mjs',
            '/ort/ort-wasm-simd-threaded.asyncify.wasm',
            ...['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx'].map((f) => `/models/Xenova/all-MiniLM-L6-v2/${f}`),
          ]
        : []),
    ];
    const cache = await caches.open(SHELL_CACHE);
    for (const f of files) {
      if (await cache.match(f, { ignoreVary: true })) continue;
      const res = await fetch(f);
      if (res.ok) await cache.put(f, res);
    }
    localStorage.setItem('nexus.offline.warmed', key);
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
