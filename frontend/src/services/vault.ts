import { useSyncExternalStore } from 'react';

/**
 * Private Knowledge Vault state on the client: optional session, the library being worked in
 * (public or a private workspace) and private mode. Every API call sends these as headers.
 */
export interface VaultUser {
  id: number;
  email: string;
  name: string;
}

export interface Workspace {
  id: number;
  name: string;
  role: 'OWNER' | 'EDITOR' | 'VIEWER';
  documents: number;
  members: number;
  createdAt: string;
}

export interface VaultState {
  token: string | null;
  user: VaultUser | null;
  workspaces: Workspace[];
  /** null = public library */
  workspaceId: number | null;
  privateMode: boolean;
}

const KEY = 'nexus.vault';
const listeners = new Set<() => void>();

function load(): VaultState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<VaultState>;
      return {
        token: s.token ?? null,
        user: s.user ?? null,
        workspaces: s.workspaces ?? [],
        workspaceId: s.token ? (s.workspaceId ?? null) : null,
        privateMode: Boolean(s.privateMode),
      };
    }
  } catch {
    // ignore unreadable storage
  }
  return { token: null, user: null, workspaces: [], workspaceId: null, privateMode: false };
}

let state: VaultState = load();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage unavailable: state lasts for this page only
  }
  listeners.forEach((l) => l());
}

export function vaultState(): VaultState {
  return state;
}

export function setVault(patch: Partial<VaultState>) {
  state = { ...state, ...patch };
  if (!state.token) {
    state = { ...state, user: null, workspaces: [], workspaceId: null };
  }
  if (state.workspaceId != null && !state.workspaces.some((w) => w.id === state.workspaceId)) {
    state = { ...state, workspaceId: null };
  }
  save();
}

export function useVault(): VaultState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

/** Headers that tell the backend who is asking, which library, and whether AI services may be used. */
export function vaultHeaders(): Record<string, string> {
  const h: Record<string, string> = {};
  try {
    const pulse = JSON.parse(localStorage.getItem('nexus.classPulse') ?? 'null') as { classCode?: string } | null;
    if (pulse?.classCode) h['X-Nexus-Class'] = pulse.classCode; // class pulse: answers note what the class finds hard
  } catch {
    // storage unavailable
  }
  if (state.token) h.Authorization = `Bearer ${state.token}`;
  if (state.workspaceId != null) h['X-Nexus-Workspace'] = String(state.workspaceId);
  if (state.privateMode) h['X-Nexus-Private'] = '1';
  return h;
}

export function currentWorkspace(): Workspace | null {
  return state.workspaces.find((w) => w.id === state.workspaceId) ?? null;
}

/** A key that changes whenever the library changes, so pages reload their data. */
export function scopeKey(s: VaultState = state): string {
  return `${s.workspaceId ?? 'public'}|${s.privateMode ? 'p' : 'n'}|${s.user?.id ?? 'anon'}`;
}
