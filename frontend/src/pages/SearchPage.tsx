import { useCallback, useEffect, useState, type Ref } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { ArrowLeft } from 'lucide-react';
import type { Algorithm, SearchRequest } from '../types/api';
import type { Route, RoutePath } from '../hooks/useHashRoute';
import { useSearch } from '../hooks/useSearch';
import { useHealth } from '../hooks/useHealth';
import { SearchConsole } from '../components/search/SearchConsole';
import { SearchResults } from '../components/search/SearchResults';
import { RetrievalSequence } from '../components/search/RetrievalSequence';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { HudFrame } from '../components/ui/HudFrame';
import { DocumentDrawer } from '../components/documents/DocumentDrawer';
import { IntelligenceCore, type CoreMode } from '../components/core/IntelligenceCore';
import { Wordmark } from '../components/brand/Wordmark';
import { SystemPanel } from '../components/landing/SystemPanel';

interface Props {
  route: Route;
  navigate: (path: RoutePath, params?: Record<string, string>) => void;
}

const EASE = [0.22, 1, 0.36, 1] as const;

function toAlgorithm(value: string | null): Algorithm {
  return value && value.toUpperCase().replace('_', '-') === 'TF-IDF' ? 'TF-IDF' : 'BM25';
}

/**
 * Landing hero and results view. The URL (#/search?q=…&algo=…&limit=…) is the source of truth for
 * which search is shown, so results are linkable and the browser back button returns to the hero.
 */
export function SearchPage({ route, navigate }: Props) {
  const search = useSearch();
  const { run, ensure, reset, setQuery, setAlgorithm, setLimit } = search;
  const [openDoc, setOpenDoc] = useState<number | null>(null);

  const q = route.path === '/search' ? route.params.get('q')?.trim() ?? '' : '';
  const algo = toAlgorithm(route.params.get('algo'));
  const limitParam = Number(route.params.get('limit') ?? '10');
  const limit = Number.isFinite(limitParam) && limitParam >= 1 && limitParam <= 50 ? Math.floor(limitParam) : 10;
  const inResults = q.length > 0;

  useEffect(() => {
    if (!inResults) {
      reset();
      return;
    }
    setQuery(q);
    setAlgorithm(algo);
    setLimit(limit);
    ensure({ query: q, algorithm: algo, limit });
  }, [inResults, q, algo, limit, ensure, reset, setQuery, setAlgorithm, setLimit]);

  const submit = useCallback(
    (request: SearchRequest) => {
      const params = { q: request.query, algo: request.algorithm, limit: String(request.limit) };
      const same = request.query === q && request.algorithm === algo && request.limit === limit;
      if (same) run(request);
      else navigate('/search', params);
    },
    [navigate, q, algo, limit, run],
  );

  const closeDoc = useCallback(() => setOpenDoc(null), []);
  const coreMode: CoreMode =
    search.status === 'loading' ? 'searching' : search.status === 'error' ? 'error' : search.status === 'success' ? 'results' : 'idle';

  return (
    <LayoutGroup>
      <AnimatePresence mode="popLayout" initial={false}>
        {inResults ? (
          <motion.div
            key="results"
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.6, ease: EASE }}
            className="relative z-10 mx-auto w-full max-w-[1320px] px-4 pb-24 pt-6 md:px-10"
          >
            <div className="flex flex-col gap-4 md:flex-row md:items-center">
              <div className="flex items-center gap-4">
                <button
                  className="btn shrink-0"
                  onClick={() => {
                    setQuery('');
                    navigate('/');
                  }}
                  data-testid="back-to-landing"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> New search
                </button>
                <motion.div layoutId="core-stage" className="relative hidden h-16 w-16 shrink-0 md:block" transition={{ duration: 0.8, ease: EASE }}>
                  <IntelligenceCore mode={coreMode} />
                </motion.div>
              </div>
              <div className="min-w-0 flex-1">
                <SearchConsole variant="compact" onSubmit={submit} />
              </div>
            </div>

            <div className="mt-10">
              {search.status === 'loading' && <RetrievalSequence query={q} algorithm={algo} limit={limit} />}
              {search.status === 'error' && search.error && (
                <ErrorNotice error={search.error} onRetry={() => search.lastRequest && run(search.lastRequest)} />
              )}
              {search.status === 'success' && search.response && (
                <SearchResults response={search.response} onOpenDocument={setOpenDoc} onGoToDocuments={() => navigate('/documents')} />
              )}
            </div>
          </motion.div>
        ) : (
          <Landing key="landing" onSubmit={submit} coreMode={coreMode} />
        )}
      </AnimatePresence>
      <DocumentDrawer documentId={openDoc} onClose={closeDoc} />
    </LayoutGroup>
  );
}

/** `ref` is forwarded (React 19 ref-as-prop) so AnimatePresence's popLayout mode can measure the exiting hero. */
function Landing({ onSubmit, coreMode, ref }: { onSubmit: (r: SearchRequest) => void; coreMode: CoreMode; ref?: Ref<HTMLElement> }) {
  const { connection } = useHealth();
  const offline = connection === 'offline';

  return (
    <motion.section
      ref={ref}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.04, filter: 'blur(10px)' }}
      transition={{ duration: 0.6, ease: EASE }}
      className="relative z-10 mx-auto grid min-h-[calc(100svh-4rem)] w-full max-w-[1440px] grid-cols-1 items-center gap-10 overflow-hidden px-4 py-10 md:px-10 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:overflow-visible"
      data-testid="landing"
    >
      {/* 3D intelligence core: behind the copy on small screens, its own column on large screens */}
      <motion.div
        layoutId="core-stage"
        transition={{ duration: 0.8, ease: EASE }}
        className="pointer-events-none absolute inset-x-0 top-6 mx-auto aspect-square w-[min(110vw,640px)] opacity-45 lg:relative lg:inset-auto lg:order-2 lg:w-full lg:max-w-[760px] lg:opacity-100"
      >
        <div className="grid-floor absolute inset-x-[-10%] bottom-[2%] h-[38%] [transform:perspective(600px)_rotateX(62deg)]" aria-hidden />
        <IntelligenceCore mode={coreMode} />
      </motion.div>

      <div className="relative lg:order-1">
        <motion.p
          initial={{ opacity: 0, x: -12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.6, delay: 0.1, ease: EASE }}
          className="label flex flex-wrap items-center gap-3"
        >
          <span className="relative flex h-1.5 w-1.5">
            <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${offline ? 'bg-signal' : 'bg-cyan'} opacity-60`} />
            <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${offline ? 'bg-signal' : 'bg-cyan'}`} />
          </span>
          <span className={offline ? 'text-[#ff8aa0]' : 'text-cyan'}>
            {offline ? 'Core link lost' : connection === 'checking' ? 'Establishing link' : 'Quantum retrieval core online'}
          </span>
          <span className="hidden sm:inline">// Inverted index · BM25 · TF-IDF</span>
        </motion.p>

        <h1 className="mt-6">
          <span className="sr-only">NEXUS Search</span>
          <Wordmark className="block w-full max-w-[680px]" />
          <motion.span
            aria-hidden
            initial={{ opacity: 0, letterSpacing: '0.2em' }}
            animate={{ opacity: 1, letterSpacing: '0.62em' }}
            transition={{ duration: 1.2, delay: 0.9, ease: EASE }}
            className="-mt-[5%] block font-display text-[clamp(0.9rem,1.9vw,1.35rem)] font-light uppercase text-cyan"
          >
            Search intelligence
          </motion.span>
        </h1>

        <motion.p
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 1.0, ease: EASE }}
          className="mt-6 max-w-lg text-base leading-relaxed text-ink-2 md:text-lg"
        >
          An intelligent document retrieval engine powered by information retrieval algorithms.
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 1.1, ease: EASE }}
          className="relative z-30 mt-9 max-w-[760px]"
        >
          <HudFrame size={14} className="p-[6px]">
            <SearchConsole variant="hero" onSubmit={onSubmit} autoFocus />
          </HudFrame>
          <p className="mt-3 font-mono text-[10.5px] tracking-[0.12em] text-ink-3">
            ENTER to search · ↓ recent queries · BM25 k1 1.5 · b 0.75
          </p>
        </motion.div>

      </div>

      {/* One telemetry panel: in flow on small screens, floating over the core's corner on large ones */}
      <div className="relative z-20 lg:absolute lg:bottom-10 lg:right-10">
        <SystemPanel />
      </div>
    </motion.section>
  );
}
