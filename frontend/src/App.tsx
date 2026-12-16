import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { useHashRoute } from './hooks/useHashRoute';
import { HealthProvider } from './hooks/useHealth';
import { SearchProvider } from './hooks/useSearch';
import { BootScreen } from './components/layout/BootScreen';
import { ParticleNetwork } from './components/layout/ParticleNetwork';
import { Atmosphere } from './components/layout/Atmosphere';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { NavBar } from './components/navigation/NavBar';
import { SearchPage } from './pages/SearchPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { DownloadsPage } from './pages/DownloadsPage';
import { DashboardPage } from './pages/DashboardPage';
import { InsightsPage } from './pages/InsightsPage';
import { VaultPage } from './pages/VaultPage';
import { ChatPage } from './pages/ChatPage';
import { CertifyPage } from './pages/CertifyPage';
import { scopeKey, useVault } from './services/vault';
import { maybeReport } from './services/classPulse';
import { TabTransition, tabOf } from './components/layout/TabTransition';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { KeyboardHelp } from './components/ui/KeyboardHelp';

export default function App() {
  const { route, navigate } = useHashRoute();
  const [booted, setBooted] = useState(false);
  // While the tab-switch sequence plays, the new page loads hidden underneath and appears after it.
  const [covering, setCovering] = useState(false);
  const handleBootReady = useCallback(() => setBooted(true), []);
  // Switching library (public / private workspace) or private mode reloads every page's data.
  const scope = scopeKey(useVault());
  // Keyboard-first navigation: / j k o Esc and ? for the list.
  const { helpOpen, setHelpOpen } = useKeyboardShortcuts();
  // Class pulse: send today's anonymous, noise-protected report if the user joined a class and allowed it.
  useEffect(() => {
    void maybeReport().catch(() => undefined);
  }, []);

  let page: ReactNode;
  switch (route.path) {
    case '/documents':
      page = <DocumentsPage />;
      break;
    case '/downloads':
      page = <DownloadsPage />;
      break;
    case '/dashboard':
      page = <DashboardPage navigate={navigate} />;
      break;
    case '/insights':
      page = <InsightsPage />;
      break;
    case '/vault':
      page = <VaultPage />;
      break;
    case '/chat':
      page = <ChatPage route={route} navigate={navigate} />;
      break;
    case '/certify':
      page = <CertifyPage route={route} navigate={navigate} />;
      break;
    default:
      page = <SearchPage route={route} navigate={navigate} />;
  }

  return (
    <MotionConfig reducedMotion="user">
      <HealthProvider>
        {/* The network starts during boot and persists across every route. */}
        <Atmosphere />
        <ParticleNetwork />
        <BootScreen onReady={handleBootReady} />
        {booted && <TabTransition tab={tabOf(route.path)} onCoverChange={setCovering} />}
        <KeyboardHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
        {booted && (
          <SearchProvider key={scope}>
            <div className="relative z-10 flex min-h-screen flex-col">
              <NavBar active={route.path} onNavigate={(p) => navigate(p)} />
              <main
                className="flex-1"
                style={{ opacity: covering ? 0 : 1, transition: covering ? 'none' : 'opacity 450ms cubic-bezier(0.22, 1, 0.36, 1)' }}
                aria-busy={covering}
              >
                <ErrorBoundary resetKey={route.path}>
                  {/* Page transition: search and results share one key so their own choreography runs. */}
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={`${route.path === '/search' ? '/' : route.path}|${scope}`}
                      initial={{ opacity: 0, y: 18 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -12 }}
                      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                    >
                      {page}
                    </motion.div>
                  </AnimatePresence>
                </ErrorBoundary>
              </main>
              <footer className="relative z-10 border-t border-line/50">
                <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-4 font-mono text-[9.5px] uppercase tracking-[0.2em] text-ink-3 md:px-10">
                  <span>NEXUS // search intelligence</span>
                  <button type="button" onClick={() => setHelpOpen(true)} className="uppercase tracking-[0.2em] transition-colors hover:text-cyan">
                    Press ? for keyboard shortcuts
                  </button>
                  <span>Inverted index · BM25 · TF-IDF · Porter stemming</span>
                </div>
              </footer>
            </div>
          </SearchProvider>
        )}
      </HealthProvider>
    </MotionConfig>
  );
}
