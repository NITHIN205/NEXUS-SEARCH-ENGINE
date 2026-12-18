import { motion } from 'framer-motion';
import type { RoutePath } from '../../hooks/useHashRoute';
import { StatusIndicator } from './StatusIndicator';
import { AiStatus } from './AiStatus';
import { Lock } from 'lucide-react';
import { useVault } from '../../services/vault';

interface Props {
  active: RoutePath;
  onNavigate: (path: RoutePath) => void;
}

const LINKS: { path: RoutePath; label: string }[] = [
  { path: '/', label: 'Search' },
  { path: '/documents', label: 'Documents' },
  { path: '/downloads', label: 'Downloads' },
  { path: '/certify', label: 'Certify' },
  { path: '/insights', label: 'Insights' },
  { path: '/dashboard', label: 'Dashboard' },
  { path: '/vault', label: 'Vault' },
];

export function Logo() {
  return (
    <svg viewBox="0 0 28 28" className="h-6 w-6" aria-hidden>
      <path
        d="M6.5 21.5v-15l15 15v-15"
        fill="none"
        stroke="#00D9F5"
        strokeWidth="1.5"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <circle cx="6.5" cy="6.5" r="1.5" fill="#00D9F5" />
      <circle cx="21.5" cy="21.5" r="1.3" fill="#FF3157" />
    </svg>
  );
}

/** Which library the user is in (public / private workspace) and whether private mode is on. */
function ScopeChip({ onNavigate }: { onNavigate: (path: RoutePath) => void }) {
  const vault = useVault();
  const ws = vault.workspaces.find((w) => w.id === vault.workspaceId);
  if ((!ws || ws.personal) && !vault.privateMode) return null; // My documents is the normal place to be
  return (
    <button
      type="button"
      onClick={() => onNavigate('/vault')}
      className="hidden items-center gap-1.5 border border-amber/40 px-2 py-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-amber hover:bg-amber/10 md:flex"
      title={`${ws ? `Working in private workspace “${ws.name}”` : 'Signed out'}${vault.privateMode ? ' · private mode on (no AI services)' : ''}`}
      data-testid="scope-chip"
    >
      <Lock className="h-3 w-3" aria-hidden />
      <span className="max-w-[120px] truncate">{ws ? ws.name : 'Private mode'}</span>
      {ws && vault.privateMode && <span className="text-amber/70">· private</span>}
    </button>
  );
}

export function NavBar({ active, onNavigate }: Props) {
  const current = active === '/search' || active === '/chat' ? '/' : active;
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-void/65 backdrop-blur-md">
      <nav
        className="mx-auto grid h-16 max-w-[1440px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-4 md:grid-cols-[1fr_auto_1fr] md:px-8"
        aria-label="Main"
      >
        <a
          href="#/"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/');
          }}
          className="flex min-w-0 items-center gap-2.5 justify-self-start"
          aria-label="NEXUS home"
        >
          <Logo />
          <span className="hidden font-display text-[13px] font-medium tracking-[0.38em] text-ink sm:inline">NEXUS</span>
        </a>

        <ul className="flex min-w-0 items-center justify-start gap-0 overflow-x-auto sm:justify-center sm:gap-2 md:gap-5" style={{ scrollbarWidth: 'none' }}>
          {LINKS.map(({ path, label }) => {
            const isActive = current === path;
            return (
              <li key={path}>
                <a
                  href={`#${path}`}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate(path);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative block shrink-0 whitespace-nowrap px-1.5 py-2 font-mono text-[9.5px] uppercase tracking-[0.18em] transition-colors sm:px-2.5 sm:text-[10.5px] sm:tracking-[0.22em] ${
                    isActive ? 'text-ink' : 'text-ink-2 hover:text-ink'
                  }`}
                >
                  {label}
                  {isActive && (
                    <motion.span
                      layoutId="nav-underline"
                      className="absolute inset-x-1 -bottom-[11px] h-px bg-cyan shadow-[0_0_10px_rgba(0,217,245,0.7)] sm:inset-x-2"
                      transition={{ type: 'spring', stiffness: 380, damping: 34 }}
                    />
                  )}
                </a>
              </li>
            );
          })}
        </ul>

        <div className="flex items-center gap-3 justify-self-end">
          <ScopeChip onNavigate={onNavigate} />
          <AiStatus />
          <StatusIndicator />
        </div>
      </nav>
    </header>
  );
}
