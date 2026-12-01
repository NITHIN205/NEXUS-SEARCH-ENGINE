import { motion } from 'framer-motion';
import { Database, History, LayoutDashboard, Search } from 'lucide-react';
import type { RoutePath } from '../../hooks/useHashRoute';
import { StatusIndicator } from './StatusIndicator';

interface Props {
  active: RoutePath;
  onNavigate: (path: RoutePath) => void;
}

const LINKS: { path: RoutePath; label: string; Icon: typeof Search }[] = [
  { path: '/', label: 'Search', Icon: Search },
  { path: '/documents', label: 'Documents', Icon: Database },
  { path: '/dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { path: '/history', label: 'History', Icon: History },
];

export function Logo() {
  return (
    <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden>
      <path d="M8 24V8l16 16V8" fill="none" stroke="#00E5FF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="8" cy="8" r="2" fill="#00E5FF" />
      <circle cx="24" cy="24" r="2" fill="#FF3B5C" />
      <circle cx="16" cy="16" r="13.5" fill="none" stroke="rgba(0,229,255,0.25)" strokeWidth="0.75" />
    </svg>
  );
}

export function NavBar({ active, onNavigate }: Props) {
  const current = active === '/search' ? '/' : active;
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-void/55 backdrop-blur-md">
      <nav className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 md:px-10" aria-label="Main">
        <a
          href="#/"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/');
          }}
          className="flex items-center gap-3"
          aria-label="NEXUS home"
        >
          <Logo />
          <span className="hidden font-display text-sm font-medium tracking-[0.42em] text-ink sm:inline">NEXUS</span>
        </a>

        <ul className="flex items-center gap-0 sm:gap-1 md:gap-2">
          {LINKS.map(({ path, label, Icon }) => {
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
                  className={`relative flex items-center gap-2 px-2.5 py-2 font-mono sm:px-3 text-[11px] uppercase tracking-[0.2em] transition-colors ${
                    isActive ? 'text-ink' : 'text-ink-3 hover:text-ink-2'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  <span className="hidden sm:inline">{label}</span>
                  {isActive && (
                    <motion.span
                      layoutId="nav-underline"
                      className="absolute inset-x-3 -bottom-[13px] h-px bg-cyan shadow-[0_0_12px_rgba(0,229,255,0.8)]"
                      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                    />
                  )}
                </a>
              </li>
            );
          })}
        </ul>

        <StatusIndicator />
      </nav>
    </header>
  );
}
