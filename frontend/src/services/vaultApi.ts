import { API_BASE_URL, request } from './api';
import { setVault, vaultState, type VaultUser, type Workspace } from './vault';

interface Session {
  token: string;
  expiresAt: string;
  user: VaultUser;
  workspaces: Workspace[];
}

export interface Member {
  userId: number;
  email: string;
  name: string;
  role: 'OWNER' | 'EDITOR' | 'VIEWER';
  addedAt: string;
}

export interface AuditEntry {
  id: number;
  at: string;
  userEmail: string | null;
  action: string;
  documentId: number | null;
  detail: string | null;
  ip: string | null;
}

export async function register(email: string, name: string, password: string) {
  const s = await request<Session>('/api/vault/register', { method: 'POST', body: JSON.stringify({ email, name, password }) });
  setVault({ token: s.token, user: s.user, workspaces: s.workspaces, workspaceId: null });
}

export async function login(email: string, password: string) {
  const s = await request<Session>('/api/vault/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  setVault({ token: s.token, user: s.user, workspaces: s.workspaces, workspaceId: null });
}

export type OAuthProvider = 'google' | 'microsoft' | 'github';

/** Which outside sign-in buttons are set up on the server (each needs its client id and secret there). */
export const oauthProviders = () => request<Record<OAuthProvider, boolean>>('/api/vault/oauth/providers', { headers: { 'X-Nexus-Workspace': 'public' } });

/** Sends the browser to Google / Microsoft / GitHub; it comes back to #/vault?login=<code>. */
export function startOAuth(provider: OAuthProvider) {
  const back = encodeURIComponent(window.location.origin);
  window.location.assign(`${API_BASE_URL}/api/vault/oauth/${provider}/start?return=${back}`);
}

/** Swaps the one-time code from an outside sign-in for a NEXUS session. */
export async function redeemOAuth(code: string) {
  const s = await request<Session>('/api/vault/oauth/redeem', {
    method: 'POST', body: JSON.stringify({ code }), headers: { 'X-Nexus-Workspace': 'public' },
  });
  setVault({ token: s.token, user: s.user, workspaces: s.workspaces, workspaceId: null });
}

export async function logout() {
  try {
    await request('/api/vault/logout', { method: 'POST' });
  } finally {
    setVault({ token: null });
  }
}

/** Refreshes the user's workspaces (role, document counts) from the server. */
export async function refreshMe() {
  if (!vaultState().token) return;
  const me = await request<{ user: VaultUser; workspaces: Workspace[] }>('/api/vault/me', {
    headers: { 'X-Nexus-Workspace': 'public' },
  });
  setVault({ user: me.user, workspaces: me.workspaces });
}

export async function createWorkspace(name: string): Promise<Workspace> {
  const w = await request<Workspace>('/api/vault/workspaces', { method: 'POST', body: JSON.stringify({ name }) });
  setVault({ workspaces: [...vaultState().workspaces.filter((x) => x.id !== w.id), w] });
  return w;
}

export async function deleteWorkspace(id: number) {
  await request(`/api/vault/workspaces/${id}`, { method: 'DELETE', headers: { 'X-Nexus-Workspace': 'public' } });
  setVault({ workspaces: vaultState().workspaces.filter((w) => w.id !== id), workspaceId: vaultState().workspaceId === id ? null : vaultState().workspaceId });
}

export const listMembers = (id: number) => request<Member[]>(`/api/vault/workspaces/${id}/members`);
export const addMember = (id: number, email: string, role: 'EDITOR' | 'VIEWER') =>
  request<Member[]>(`/api/vault/workspaces/${id}/members`, { method: 'POST', body: JSON.stringify({ email, role }) });
export const removeMember = (id: number, userId: number) =>
  request<Member[]>(`/api/vault/workspaces/${id}/members/${userId}`, { method: 'DELETE' });
export const auditLog = (id: number) => request<AuditEntry[]>(`/api/vault/workspaces/${id}/audit?limit=200`);
export const myActivity = () => request<AuditEntry[]>('/api/vault/activity?limit=30', { headers: { 'X-Nexus-Workspace': 'public' } });
