import { useSyncExternalStore } from 'react';
import { useHealth } from '../hooks/useHealth';
import { useOffline } from './offlineLibrary';
import { localReady, useLocalAi } from './localAi';

/**
 * Which AI and search NEXUS uses:
 *   auto    — online services when the internet and the NEXUS server answer; local AI otherwise,
 *             and local AI also steps in when the cloud answer fails.
 *   online  — only the internet services (web search, cloud AI). Never the local model.
 *   offline — only this device: local AI, the saved library and saved web pages. No search or AI
 *             requests leave the device, even when the internet is on.
 */
export type AiMode = 'auto' | 'online' | 'offline';

const KEY = 'nexus.aiMode';
const listeners = new Set<() => void>();
let mode: AiMode = (() => {
  try {
    const m = localStorage.getItem(KEY);
    return m === 'online' || m === 'offline' ? m : 'auto';
  } catch {
    return 'auto';
  }
})();

export function aiMode(): AiMode {
  return mode;
}

export function setAiMode(m: AiMode): void {
  mode = m;
  try {
    localStorage.setItem(KEY, m);
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function useAiMode(): AiMode {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => mode,
    () => mode,
  );
}

export interface Routing {
  mode: AiMode;
  /** The browser has a network connection. */
  internet: boolean;
  /** The NEXUS server (web search + cloud AI) answers. Checked separately from the internet. */
  server: 'checking' | 'up' | 'down';
  /** A local model is downloaded and this browser can run it. */
  localAvailable: boolean;
  /** What answers questions right now. */
  ai: 'cloud' | 'local' | 'none';
  /** Show the on-device view (saved library + local AI) instead of the online results. */
  deviceOnly: boolean;
}

/** Works out, from the mode and live checks, which services NEXUS should use right now. */
export function useRouting(): Routing {
  const m = useAiMode();
  const offline = useOffline();
  const { connection } = useHealth();
  const local = useLocalAi();
  const localAvailable = localReady(local);
  const internet = !offline;
  const server: Routing['server'] = offline ? 'down' : connection === 'checking' ? 'checking' : connection === 'offline' ? 'down' : 'up';
  const onlineOk = internet && server !== 'down';
  let ai: Routing['ai'];
  if (m === 'offline') ai = localAvailable ? 'local' : 'none';
  else if (m === 'online') ai = onlineOk ? 'cloud' : 'none';
  else ai = onlineOk ? 'cloud' : localAvailable ? 'local' : 'none';
  return { mode: m, internet, server, localAvailable, ai, deviceOnly: m === 'offline' || !onlineOk };
}
