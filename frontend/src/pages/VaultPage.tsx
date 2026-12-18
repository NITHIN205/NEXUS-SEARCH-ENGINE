import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { motion } from 'framer-motion';
import { Building2, KeyRound, LoaderCircle, Lock, LockOpen, LogOut, Plus, ScrollText, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { HudFrame } from '../components/ui/HudFrame';
import { setVault, useVault, type Workspace } from '../services/vault';
import {
  addMember,
  auditLog,
  createWorkspace,
  deleteWorkspace,
  listMembers,
  login,
  logout,
  myActivity,
  refreshMe,
  register,
  removeMember,
  type AuditEntry,
  type Member,
} from '../services/vaultApi';

const ACTION_LABEL: Record<string, string> = {
  UPLOAD: 'Uploaded',
  DELETE: 'Deleted',
  VIEW: 'Viewed',
  DOWNLOAD: 'Downloaded',
  SEARCH: 'Searched',
  ASK: 'Asked AI',
  QUIZ: 'Made a quiz',
  COMPARE: 'Compared',
  CONTRADICTIONS: 'Checked contradictions',
  MEMBER_ADDED: 'Added member',
  MEMBER_REMOVED: 'Removed member',
  WORKSPACE_CREATED: 'Created workspace',
  WORKSPACE_DELETED: 'Deleted workspace',
  SIGN_IN: 'Signed in',
  SIGN_OUT: 'Signed out',
  SIGN_IN_FAILED: 'Failed sign-in',
  ACCOUNT_CREATED: 'Created account',
};

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Private Knowledge Vault: optional accounts, private workspaces, members, audit log, private mode. */
export function VaultPage() {
  const vault = useVault();

  useEffect(() => {
    if (vault.token) void refreshMe().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault.token]);

  return (
    <div className="relative z-10 mx-auto w-full max-w-[1100px] px-4 pb-24 pt-10 md:px-8" data-testid="vault">
      <PageHeader
        eyebrow="Vault // private knowledge"
        title="Private vault"
        description="Sign in to upload documents. Everything you upload goes into your own library, My documents, which only you can see and search. You can also create shared workspaces and invite people to them."
        actions={vault.user ? (
          <button className="btn" onClick={() => void logout()} data-testid="vault-logout">
            <LogOut className="h-3.5 w-3.5" aria-hidden /> Sign out
          </button>
        ) : undefined}
      />

      <div className="mt-8 grid gap-4 md:grid-cols-[1.2fr_1fr]">
        <PrivateModeCard />
        <SecurityFacts />
      </div>

      <div className="mt-6">{vault.user ? <Workspaces /> : <AuthForms />}</div>
    </div>
  );
}

function PrivateModeCard() {
  const vault = useVault();
  return (
    <HudFrame className={`panel p-5 ${vault.privateMode ? 'border-amber/40' : 'border-line/70'}`}>
      <div className="flex items-start gap-3">
        {vault.privateMode ? <Lock className="mt-0.5 h-5 w-5 text-amber" aria-hidden /> : <LockOpen className="mt-0.5 h-5 w-5 text-ink-3" aria-hidden />}
        <div className="flex-1">
          <p className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink">Private mode · {vault.privateMode ? 'on' : 'off'}</p>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">
            When on, nothing from your documents is sent to any AI or voice service. Answers are built from your documents' own sentences,
            the browser's own voice reads them, and AI suggestions are off. Works with or without an account.
          </p>
          <button className={`btn mt-3 ${vault.privateMode ? '!border-amber/60 !text-amber' : 'btn-primary'}`}
            onClick={() => setVault({ privateMode: !vault.privateMode })} data-testid="vault-private-toggle">
            {vault.privateMode ? 'Turn private mode off' : 'Turn private mode on'}
          </button>
        </div>
      </div>
    </HudFrame>
  );
}

function SecurityFacts() {
  return (
    <div className="border border-line/70 p-5">
      <p className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink">
        <ShieldCheck className="h-4 w-4 text-cyan" aria-hidden /> How the vault protects you
      </p>
      <ul className="mt-3 space-y-2 text-[13px] leading-relaxed text-ink-2">
        <li>Private files are encrypted at rest with AES-256-GCM.</li>
        <li>Each workspace is invisible to everyone who isn't a member — in search, answers, page search, suggestions and downloads.</li>
        <li>Roles: owner (manages members), editor (uploads, deletes), viewer (searches, reads).</li>
        <li>Every upload, view, download, search and question in a workspace is written to its audit log.</li>
        <li>Passwords are stored only as salted PBKDF2 hashes.</li>
      </ul>
    </div>
  );
}

function AuthForms() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') await login(email, password);
      else await register(email, name, password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.form initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} onSubmit={submit} className="max-w-md border border-line/70 p-5" data-testid="vault-auth">
      <div className="flex gap-2" role="tablist">
        {(['login', 'register'] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
            className={`border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] ${mode === m ? 'border-cyan/60 text-ink' : 'border-line/70 text-ink-3 hover:text-ink'}`}>
            {m === 'login' ? 'Sign in' : 'Create account'}
          </button>
        ))}
      </div>
      <div className="mt-4 space-y-3">
        {mode === 'register' && (
          <label className="block">
            <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Name</span>
            <input className="field mt-1.5 w-full" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoComplete="name" />
          </label>
        )}
        <label className="block">
          <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Email</span>
          <input className="field mt-1.5 w-full" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" data-testid="vault-email" />
        </label>
        <label className="block">
          <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Password {mode === 'register' && '(8+ characters)'}</span>
          <input className="field mt-1.5 w-full" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required
            minLength={mode === 'register' ? 8 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} data-testid="vault-password" />
        </label>
      </div>
      {!!error && <div className="mt-4"><ErrorNotice error={error} compact /></div>}
      <button className="btn btn-primary mt-4" disabled={busy} data-testid="vault-submit">
        {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <KeyRound className="h-3.5 w-3.5" aria-hidden />}
        {mode === 'login' ? 'Sign in' : 'Create account'}
      </button>
    </motion.form>
  );
}

function Workspaces() {
  const vault = useVault();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [manage, setManage] = useState<number | null>(vault.workspaceId);
  const [activity, setActivity] = useState<AuditEntry[] | null>(null);

  useEffect(() => {
    void myActivity().then(setActivity).catch(() => setActivity(null));
  }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const w = await createWorkspace(name.trim());
      setName('');
      setManage(w.id);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const managed = vault.workspaces.find((w) => w.id === manage && !w.personal) ?? null;

  return (
    <div className="space-y-6">
      <p className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink-2">Signed in as <span className="text-ink">{vault.user?.name}</span> · {vault.user?.email}</p>

      <section>
        <p className="type-label mb-3 flex items-center gap-2"><Building2 className="h-3.5 w-3.5" aria-hidden /> Libraries</p>
        <ul className="grid gap-2 md:grid-cols-2" data-testid="workspace-list">
          {vault.workspaces.map((w) => (
            <LibraryRow key={w.id} title={w.name}
              sub={w.personal
                ? `only you · ${w.documents} document${w.documents === 1 ? '' : 's'}`
                : `${w.role.toLowerCase()} · ${w.documents} document${w.documents === 1 ? '' : 's'} · ${w.members} member${w.members === 1 ? '' : 's'}`}
              active={vault.workspaceId === w.id} privateLib onUse={() => setVault({ workspaceId: w.id })}
              onManage={w.personal ? undefined : () => setManage(w.id)} />
          ))}
        </ul>
        <form onSubmit={create} className="mt-3 flex flex-wrap gap-2">
          <input className="field min-w-[220px] flex-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="New private workspace name" maxLength={120} data-testid="workspace-name" />
          <button className="btn btn-primary" disabled={busy || !name.trim()} data-testid="workspace-create">
            <Plus className="h-3.5 w-3.5" aria-hidden /> Create workspace
          </button>
        </form>
        {!!error && <div className="mt-3"><ErrorNotice error={error} compact /></div>}
      </section>

      {managed && <ManageWorkspace key={managed.id} workspace={managed} />}

      {activity && activity.length > 0 && (
        <section>
          <p className="type-label mb-2">Your account activity</p>
          <AuditTable entries={activity} />
        </section>
      )}
    </div>
  );
}

function LibraryRow({ title, sub, active, privateLib, onUse, onManage }: { title: string; sub: string; active: boolean; privateLib?: boolean; onUse: () => void; onManage?: () => void }) {
  return (
    <li className={`flex items-center gap-3 border px-4 py-3 ${active ? 'border-cyan/60 bg-cyan/[0.05]' : 'border-line/70'}`}>
      {privateLib ? <Lock className="h-4 w-4 shrink-0 text-amber" aria-hidden /> : <Building2 className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-ink">{title}</p>
        <p className="font-mono text-[10px] text-ink-3">{sub}</p>
      </div>
      {onManage && <button className="result-action" onClick={onManage}>Manage</button>}
      {active ? (
        <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-cyan">Working here</span>
      ) : (
        <button className="btn" onClick={onUse} data-testid="workspace-use">Use</button>
      )}
    </li>
  );
}

function ManageWorkspace({ workspace }: { workspace: Workspace }) {
  const owner = workspace.role === 'OWNER';
  const [members, setMembers] = useState<Member[] | null>(null);
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'EDITOR' | 'VIEWER'>('VIEWER');
  const [error, setError] = useState<unknown>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(() => {
    listMembers(workspace.id).then(setMembers).catch(setError);
    if (owner) auditLog(workspace.id).then(setAudit).catch(() => setAudit(null));
  }, [workspace.id, owner]);

  useEffect(load, [load]);

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      setMembers(await addMember(workspace.id, email.trim(), role));
      setEmail('');
      void refreshMe();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <HudFrame className="panel border-line/70 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="label flex items-center gap-2 !text-cyan"><Lock className="h-3.5 w-3.5" aria-hidden /> {workspace.name} · you are {workspace.role.toLowerCase()}</p>
        {owner && (confirmDelete ? (
          <span className="flex items-center gap-2">
            <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#ff8aa0]">Delete workspace and all {workspace.documents} documents permanently?</span>
            <button className="btn btn-danger" onClick={() => void deleteWorkspace(workspace.id).catch(setError)}>Delete</button>
            <button className="btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </span>
        ) : (
          <button className="btn" onClick={() => setConfirmDelete(true)}><Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete workspace</button>
        ))}
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-[1fr_1.3fr]">
        <section>
          <p className="type-label mb-2 flex items-center gap-2"><Users className="h-3.5 w-3.5" aria-hidden /> Members</p>
          <ul className="divide-y divide-line/60 border border-line/70" data-testid="member-list">
            {(members ?? []).map((m) => (
              <li key={m.userId} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-ink">{m.name}</p>
                  <p className="truncate font-mono text-[10px] text-ink-3">{m.email}</p>
                </div>
                <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-2">{m.role}</span>
                {owner && m.role !== 'OWNER' && (
                  <button className="text-ink-3 hover:text-signal" aria-label={`Remove ${m.email}`}
                    onClick={() => void removeMember(workspace.id, m.userId).then(setMembers).catch(setError)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {owner && (
            <form onSubmit={invite} className="mt-3 flex flex-wrap gap-2">
              <input className="field min-w-[180px] flex-1" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Their NEXUS account email" required data-testid="member-email" />
              <select className="field" value={role} onChange={(e) => setRole(e.target.value as 'EDITOR' | 'VIEWER')}>
                <option value="VIEWER">Viewer</option>
                <option value="EDITOR">Editor</option>
              </select>
              <button className="btn" data-testid="member-add"><UserPlus className="h-3.5 w-3.5" aria-hidden /> Give access</button>
            </form>
          )}
          {!!error && <div className="mt-3"><ErrorNotice error={error} compact /></div>}
        </section>

        <section>
          <p className="type-label mb-2 flex items-center gap-2"><ScrollText className="h-3.5 w-3.5" aria-hidden /> Audit log</p>
          {owner ? (audit ? <AuditTable entries={audit} /> : <p className="text-sm text-ink-3">Loading…</p>)
            : <p className="text-sm text-ink-3">Only the owner can see the audit log.</p>}
        </section>
      </div>
    </HudFrame>
  );
}

function AuditTable({ entries }: { entries: AuditEntry[] }) {
  if (entries.length === 0) return <p className="text-sm text-ink-3">No activity yet.</p>;
  return (
    <div className="max-h-80 overflow-y-auto border border-line/70 scrollbar-thin" data-testid="audit-log">
      <table className="w-full border-collapse text-left text-[12.5px]">
        <tbody>
          {entries.map((e) => (
            <tr key={e.id} className="align-top">
              <td className="whitespace-nowrap border-b border-line/50 px-3 py-1.5 font-mono text-[10.5px] text-ink-3">{when(e.at)}</td>
              <td className="border-b border-line/50 px-2 py-1.5 text-ink">{ACTION_LABEL[e.action] ?? e.action}</td>
              <td className="border-b border-line/50 px-2 py-1.5 text-ink-2">{e.detail ?? (e.documentId ? `document #${e.documentId}` : '')}</td>
              <td className="border-b border-line/50 px-3 py-1.5 font-mono text-[10.5px] text-ink-3">{e.userEmail ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
