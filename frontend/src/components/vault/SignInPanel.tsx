import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { faGithub } from '@fortawesome/free-brands-svg-icons';
import { ArrowRight, Eye, EyeOff, Fingerprint, KeyRound, LoaderCircle, Lock, Mail, ShieldCheck, User, Users } from 'lucide-react';
import { ErrorNotice } from '../ui/ErrorNotice';
import { HudFrame } from '../ui/HudFrame';
import { login, oauthProviders, redeemOAuth, register, startOAuth, type OAuthProvider } from '../../services/vaultApi';

type Mode = 'login' | 'register';

/** Official multi-colour Google "G". */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-[18px] w-[18px]" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/** GitHub mark (Font Awesome brands path). */
function GithubMark() {
  const [w, h, , , path] = faGithub.icon;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-[17px] w-[17px] text-ink" fill="currentColor" aria-hidden>
      {(Array.isArray(path) ? path : [path]).map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}

/** Official four-square Microsoft logo. */
function MicrosoftMark() {
  return (
    <svg viewBox="0 0 21 21" className="h-[16px] w-[16px]" aria-hidden>
      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  );
}

const PROVIDERS: { id: OAuthProvider; label: string; mark: ReactNode }[] = [
  { id: 'google', label: 'Google', mark: <GoogleMark /> },
  { id: 'microsoft', label: 'Microsoft', mark: <MicrosoftMark /> },
  { id: 'github', label: 'GitHub', mark: <GithubMark /> },
];

/** 0–4 strength score for the create-account password meter. */
function strength(pw: string): number {
  if (!pw) return 0;
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++;
  return Math.max(1, s);
}
const STRENGTH = ['', 'Weak', 'Fair', 'Good', 'Strong'];
const STRENGTH_COLOR = ['', 'bg-signal', 'bg-amber', 'bg-cyan-dim', 'bg-cyan'];

/** Reads ?login=<code> or ?signin_error=<msg> that the server adds when an outside sign-in comes back. */
function takeReturnParams(): { code: string | null; error: string | null } {
  const [path, query = ''] = window.location.hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  const code = params.get('login');
  const error = params.get('signin_error');
  if (code || error) {
    params.delete('login');
    params.delete('signin_error');
    const rest = params.toString();
    window.history.replaceState(null, '', `#${path || '/vault'}${rest ? `?${rest}` : ''}`);
  }
  return { code, error };
}

/** The signed-out vault: a full sign-in screen with Google, Microsoft, GitHub and email. */
export function SignInPanel() {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [redirecting, setRedirecting] = useState<OAuthProvider | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<Record<OAuthProvider, boolean> | null>(null);
  const [finishing, setFinishing] = useState(false);

  useEffect(() => {
    const { code, error: returned } = takeReturnParams();
    if (returned) setNotice(returned);
    if (code) {
      setFinishing(true);
      void redeemOAuth(code).catch((err) => { setError(err); setFinishing(false); });
    }
    void oauthProviders().then(setEnabled).catch(() => setEnabled(null));
  }, []);

  const score = useMemo(() => strength(password), [password]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'login') await login(email, password);
      else await register(email, name, password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const social = (p: OAuthProvider, label: string) => {
    setError(null);
    if (enabled && !enabled[p]) {
      setNotice(`${label} sign-in isn't switched on yet. The site owner needs to add its keys on the server.`);
      return;
    }
    setNotice(null);
    setRedirecting(p);
    startOAuth(p);
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    setError(null);
    setNotice(null);
  };

  return (
    <div className="grid overflow-hidden border border-line/70 lg:grid-cols-[1.05fr_1fr]" data-testid="vault-auth-screen">
      {/* ---------------------------------------------------------------- brand side */}
      <div className="relative hidden overflow-hidden border-r border-line/70 bg-gradient-to-br from-cyan/[0.07] via-transparent to-transparent p-10 lg:flex lg:flex-col">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full border border-cyan/15" />
        <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 animate-spin-slow rounded-full border border-dashed border-cyan/25" />
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px animate-scan bg-gradient-to-r from-transparent via-cyan to-transparent" />

        <p className="font-mono text-[10px] uppercase tracking-[0.28em] text-cyan">NEXUS ID // secure access</p>
        <h2 className="mt-5 font-display text-[40px] font-semibold leading-[1.05] tracking-tight text-ink">
          Your private<br />knowledge vault.
        </h2>
        <p className="mt-4 max-w-sm text-[14px] leading-relaxed text-ink-2">
          One account for everything you upload. Only you can see and search it — unless you invite someone in.
        </p>

        <ul className="mb-12 mt-9 space-y-5">
          <Feature icon={<Lock className="h-4 w-4" />} title="My documents" text="Your own library, hidden from everyone else." />
          <Feature icon={<Users className="h-4 w-4" />} title="Shared workspaces" text="Invite people as editors or viewers." />
          <Feature icon={<ShieldCheck className="h-4 w-4" />} title="Encrypted & audited" text="AES-256 at rest, every action logged." />
        </ul>

        <div className="mt-auto flex items-center gap-3 border-t border-line/60 pt-5 font-mono text-[9.5px] uppercase tracking-[0.2em] text-ink-3">
          <Fingerprint className="h-4 w-4 text-cyan/70" aria-hidden /> Sessions last 14 days · sign out anytime
        </div>
      </div>

      {/* ---------------------------------------------------------------- form side */}
      <HudFrame className="panel !border-0 px-6 py-9 sm:px-10">
        <div className="mx-auto w-full max-w-[400px]">
          <p className="font-mono text-[10px] uppercase tracking-[0.28em] text-ink-3 lg:hidden">NEXUS ID // secure access</p>
          <AnimatePresence mode="wait">
            <motion.div key={mode} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }}>
              <h1 className="mt-2 font-display text-[28px] font-semibold tracking-tight text-ink">
                {mode === 'login' ? 'Welcome back' : 'Create your account'}
              </h1>
              <p className="mt-1.5 text-[13.5px] text-ink-2">
                {mode === 'login' ? 'Sign in to open your vault.' : 'Takes seconds. Free, and private by default.'}
              </p>
            </motion.div>
          </AnimatePresence>

          {/* Segmented switch */}
          <div className="mt-6 grid grid-cols-2 border border-line/70 p-1" role="tablist">
            {(['login', 'register'] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => switchMode(m)}
                className={`relative py-2 font-mono text-[10px] uppercase tracking-[0.18em] transition-colors ${mode === m ? 'text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
                {mode === m && <motion.span layoutId="auth-tab" className="absolute inset-0 border border-cyan/50 bg-cyan/[0.08]" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
                <span className="relative">{m === 'login' ? 'Sign in' : 'Create account'}</span>
              </button>
            ))}
          </div>

          {/* Social sign-in */}
          <div className="mt-6 space-y-2.5">
            {PROVIDERS.map((p) => (
              <button key={p.id} type="button" onClick={() => social(p.id, p.label)} disabled={redirecting !== null || finishing}
                data-testid={`oauth-${p.id}`}
                className="group flex w-full items-center gap-3 border border-line-strong/80 bg-white/[0.02] px-4 py-3 text-[13.5px] font-medium text-ink transition-all hover:border-cyan/70 hover:bg-cyan/[0.05] hover:shadow-[0_0_24px_rgb(0_217_245/0.10)] disabled:cursor-wait disabled:opacity-60">
                <span className="grid h-7 w-7 place-items-center bg-white/[0.04]">{p.mark}</span>
                <span className="flex-1 text-left">Continue with {p.label}</span>
                {redirecting === p.id
                  ? <LoaderCircle className="h-4 w-4 animate-spin text-cyan" aria-hidden />
                  : <ArrowRight className="h-4 w-4 -translate-x-1 text-ink-3 opacity-0 transition-all group-hover:translate-x-0 group-hover:text-cyan group-hover:opacity-100" aria-hidden />}
              </button>
            ))}
          </div>

          <div className="my-6 flex items-center gap-3 font-mono text-[9.5px] uppercase tracking-[0.22em] text-ink-3">
            <span className="h-px flex-1 bg-line" /> or with email <span className="h-px flex-1 bg-line" />
          </div>

          {/* Email form */}
          <form onSubmit={submit} className="space-y-4" data-testid="vault-auth">
            <AnimatePresence initial={false}>
              {mode === 'register' && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                  <Field label="Full name" icon={<User className="h-4 w-4" />}>
                    <input className="w-full bg-transparent py-3 pr-3 text-[14px] text-ink placeholder:text-ink-3 focus:outline-none"
                      value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoComplete="name" placeholder="Your name" />
                  </Field>
                </motion.div>
              )}
            </AnimatePresence>

            <Field label="Email" icon={<Mail className="h-4 w-4" />}>
              <input className="w-full bg-transparent py-3 pr-3 text-[14px] text-ink placeholder:text-ink-3 focus:outline-none"
                type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com" data-testid="vault-email" />
            </Field>

            <div>
              <Field label="Password" icon={<KeyRound className="h-4 w-4" />}
                trailing={
                  <button type="button" onClick={() => setShow((v) => !v)} className="px-3 text-ink-3 hover:text-cyan" aria-label={show ? 'Hide password' : 'Show password'}>
                    {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                }>
                <input className="w-full bg-transparent py-3 text-[14px] text-ink placeholder:text-ink-3 focus:outline-none"
                  type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} required
                  minLength={mode === 'register' ? 8 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  placeholder={mode === 'register' ? 'At least 8 characters' : '••••••••'} data-testid="vault-password" />
              </Field>
              {mode === 'register' && password && (
                <div className="mt-2 flex items-center gap-3">
                  <div className="grid flex-1 grid-cols-4 gap-1">
                    {[1, 2, 3, 4].map((i) => <span key={i} className={`h-1 transition-colors ${i <= score ? STRENGTH_COLOR[score] : 'bg-line'}`} />)}
                  </div>
                  <span className="w-12 text-right font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3">{STRENGTH[score]}</span>
                </div>
              )}
            </div>

            {notice && (
              <p className="border border-amber/40 bg-amber/[0.06] px-3 py-2.5 text-[12.5px] leading-relaxed text-amber" role="status">{notice}</p>
            )}
            {!!error && <ErrorNotice error={error} compact />}

            <button className="btn btn-primary w-full justify-center !py-3.5" disabled={busy || finishing} data-testid="vault-submit">
              {busy || finishing ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <ArrowRight className="h-4 w-4" aria-hidden />}
              {finishing ? 'Finishing sign-in…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
          </form>

          <p className="mt-6 text-center text-[13px] text-ink-2">
            {mode === 'login' ? 'New to NEXUS? ' : 'Already have an account? '}
            <button type="button" onClick={() => switchMode(mode === 'login' ? 'register' : 'login')} className="text-cyan underline-offset-4 hover:underline">
              {mode === 'login' ? 'Create an account' : 'Sign in'}
            </button>
          </p>
          <p className="mt-4 text-center font-mono text-[9.5px] uppercase leading-relaxed tracking-[0.14em] text-ink-3">
            Passwords are stored only as salted PBKDF2 hashes
          </p>
        </div>
      </HudFrame>
    </div>
  );
}

function Feature({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <li className="flex gap-4">
      <span className="grid h-9 w-9 shrink-0 place-items-center border border-cyan/30 bg-cyan/[0.06] text-cyan">{icon}</span>
      <div>
        <p className="text-[14px] font-medium text-ink">{title}</p>
        <p className="mt-0.5 text-[13px] text-ink-2">{text}</p>
      </div>
    </li>
  );
}

function Field({ label, icon, trailing, children }: { label: string; icon: ReactNode; trailing?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="font-mono text-[9.5px] uppercase tracking-[0.18em] text-ink-3">{label}</span>
      <span className="mt-1.5 flex items-center border border-line bg-void/60 transition-all focus-within:border-cyan/70 focus-within:shadow-[0_0_0_3px_rgb(0_217_245/0.10)] hover:border-line-strong">
        <span className="pl-3.5 pr-3 text-ink-3">{icon}</span>
        {children}
        {trailing}
      </span>
    </label>
  );
}
