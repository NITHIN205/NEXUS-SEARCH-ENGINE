import { recordStruggle } from '../services/classPulse';
import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { ArrowLeft, Search, Sparkles } from 'lucide-react';
import type { Algorithm, SearchRequest } from '../types/api';
import type { Route, RoutePath } from '../hooks/useHashRoute';
import { useSearch } from '../hooks/useSearch';
import { useHealth } from '../hooks/useHealth';
import { SearchConsole } from '../components/search/SearchConsole';
import { AskConsole } from '../components/search/AskConsole';
import { SearchResults } from '../components/search/SearchResults';
import { SearchComparison } from '../components/search/SearchComparison';
import { RetrievalSequence } from '../components/search/RetrievalSequence';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { Wordmark } from '../components/brand/Wordmark';
import { SystemPanel } from '../components/landing/SystemPanel';
import { DocumentDrawer } from '../components/documents/DocumentDrawer';
import { AnswerPanel } from '../components/search/AnswerPanel';
import { RelatedSuggestions } from '../components/search/RelatedSuggestions';
import { PdfPageResults } from '../components/search/PdfPageResults';

interface Props {
  route: Route;
  navigate: (path: RoutePath, params?: Record<string, string>) => void;
}

const EASE = [0.22, 1, 0.36, 1] as const;

function toAlgorithm(value: string | null): Algorithm {
  const normalized = (value ?? '').toUpperCase().replace('_', '-');
  if (normalized === 'TF-IDF') return 'TF-IDF';
  if (normalized === 'SEMANTIC' || normalized === 'HYBRID') return 'SEMANTIC';
  return 'BM25';
}

/**
 * Landing hero and results view. The URL (#/search?q=…&algo=…&limit=…) is the source of truth for
 * which search is shown, so results are linkable and the browser back button returns to the hero.
 */
export function SearchPage({ route, navigate }: Props) {
  const search = useSearch();
  const {
    run,
    ensure,
    reset,
    setQuery,
    setAlgorithm,
    setLimit,
    compareMode,
    setCompareMode,
    comparison,
    comparisonStatus,
    comparisonError,
    lastComparisonRequest,
    runComparison,
    ensureComparison,
  } = search;
  const [openDoc, setOpenDoc] = useState<number | null>(null);

  const q = route.path === '/search' ? route.params.get('q')?.trim() ?? '' : '';
  const algo = toAlgorithm(route.params.get('algo'));
  const limitParam = Number(route.params.get('limit') ?? '10');
  const limit = Number.isFinite(limitParam) && limitParam >= 1 && limitParam <= 50 ? Math.floor(limitParam) : 10;
  const compare = route.params.get('compare') === '1';
  const inResults = q.length > 0;

  useEffect(() => {
    if (!inResults) {
      reset();
      return;
    }
    setQuery(q);
    setAlgorithm(algo);
    setLimit(limit);
    setCompareMode(compare);
    if (compare) ensureComparison({ query: q, algorithm: algo, limit });
    else ensure({ query: q, algorithm: algo, limit });
  }, [inResults, q, algo, limit, compare, ensure, ensureComparison, reset, setQuery, setAlgorithm, setLimit, setCompareMode]);

  const submit = useCallback(
    (request: SearchRequest) => {
      const useCompare = compareMode;
      const params: Record<string, string> = { q: request.query, limit: String(request.limit) };
      if (useCompare) params.compare = '1';
      else params.algo = request.algorithm;
      const same =
        request.query === q &&
        request.limit === limit &&
        useCompare === compare &&
        (useCompare || request.algorithm === algo);
      if (same) {
        if (useCompare) runComparison(request);
        else run(request);
      } else {
        navigate('/search', params);
      }
    },
    [navigate, q, algo, limit, compare, compareMode, run, runComparison],
  );

  const closeDoc = useCallback(() => setOpenDoc(null), []);

  return (
    <LayoutGroup>
      <AnimatePresence mode="wait" initial={false}>
        {inResults ? (
          <motion.div
            key="results"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.55, ease: EASE }}
            className="relative z-10 mx-auto w-full max-w-[1100px] px-4 pb-24 pt-7 md:px-8"
          >
            <motion.div className="flex flex-col gap-5 md:flex-row md:items-center">
              <button
                className="btn shrink-0 self-start"
                onClick={() => {
                  setQuery('');
                  navigate('/');
                }}
                data-testid="back-to-landing"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to search
              </button>
              <div className="min-w-0 flex-1">
                <SearchConsole variant="compact" onSubmit={submit} />
              </div>
            </motion.div>

            <div className="mt-10">
              <AnswerPanel key={q} query={q} algorithm={compare ? 'BM25' : algo} onOpenDocument={setOpenDoc} />
              <RelatedSuggestions key={`related-${q}`} query={q} onSearch={(text) => submit({ query: text, algorithm: algo, limit })} />
              <PdfPageResults key={`pdf-${q}`} query={q} />
              {compare ? (
                <>
                  {comparisonStatus === 'loading' && (
                    <RetrievalSequence query={q} algorithm="BM25 · TF-IDF · HYBRID" limit={limit} />
                  )}
                  {comparisonStatus === 'error' && comparisonError && (
                    <ErrorNotice
                      error={comparisonError}
                      onRetry={() => lastComparisonRequest && runComparison(lastComparisonRequest)}
                    />
                  )}
                  {comparisonStatus === 'success' && comparison && (
                    <SearchComparison responses={comparison} onOpenDocument={setOpenDoc} />
                  )}
                </>
              ) : (
                <>
                  {search.status === 'loading' && <RetrievalSequence query={q} algorithm={algo} limit={limit} />}
                  {search.status === 'error' && search.error && (
                    <ErrorNotice error={search.error} onRetry={() => search.lastRequest && run(search.lastRequest)} />
                  )}
                  {search.status === 'success' && search.response && <ZeroResultSignal total={search.response.totalResults} query={q} />}
                  {search.status === 'success' && search.response && (
                    <SearchResults response={search.response} onOpenDocument={setOpenDoc} onGoToDocuments={() => navigate('/documents')} />
                  )}
                </>
              )}
            </div>
          </motion.div>
        ) : (
          <Landing key="landing" onSubmit={submit} onAsk={(question, mode) => navigate('/chat', { q: question, mode })} />
        )}
      </AnimatePresence>
      <DocumentDrawer documentId={openDoc} onClose={closeDoc} />
    </LayoutGroup>
  );
}

const HOME_MODE_KEY = 'nexus.home.mode';

function Landing({ onSubmit, onAsk }: { onSubmit: (r: SearchRequest) => void; onAsk: (question: string, mode: string) => void }) {
  const { connection, health } = useHealth();
  const offline = connection === 'offline';
  const [homeMode, setHomeMode] = useState<'search' | 'ask'>(() => {
    try {
      return localStorage.getItem(HOME_MODE_KEY) === 'ask' ? 'ask' : 'search';
    } catch {
      return 'search';
    }
  });
  const pickMode = (m: 'search' | 'ask') => {
    setHomeMode(m);
    try {
      localStorage.setItem(HOME_MODE_KEY, m);
    } catch {
      /* ignore */
    }
  };

  return (
    <motion.section
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.015, filter: 'blur(8px)' }}
      transition={{ duration: 0.55, ease: EASE }}
      className="relative z-10 mx-auto flex min-h-[calc(100svh-8.5rem)] w-full max-w-[1180px] flex-col items-center px-4 pb-8 pt-[clamp(3rem,9vh,7rem)] md:px-8"
      data-testid="landing"
    >
      {/* Technical status label */}
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, delay: 0.05, ease: EASE }}
        className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-full border border-cyan/25 bg-abyss/55 px-4 py-1.5 font-mono text-[9.5px] uppercase tracking-[0.2em] text-ink-2 backdrop-blur-sm sm:text-[10px]"
      >
        <span className="flex items-center gap-2">
          <span className="relative flex h-1.5 w-1.5">
            <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${offline ? 'bg-signal' : 'bg-cyan'} opacity-50`} />
            <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${offline ? 'bg-signal' : 'bg-cyan'}`} />
          </span>
          <span className={offline ? 'text-[#ff8aa0]' : 'text-cyan'}>NEXUS // Search Intelligence</span>
        </span>
        <span className="hidden text-ink-3 sm:inline">·</span>
        <span className="text-ink-3">
          {offline
            ? 'Link offline'
            : health
              ? `${health.indexedDocuments} docs indexed · ${health.vocabularySize} terms`
              : 'Establishing link'}
        </span>
      </motion.div>

      {/* Brand */}
      <h1 className="sr-only">NEXUS Search Intelligence</h1>
      <motion.div
        className="mt-9 w-full sm:mt-11"
        initial={{ opacity: 0, scale: 0.985 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.9, ease: EASE }}
      >
        <Wordmark className="text-[clamp(4.2rem,14vw,10.5rem)]" />
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.7, delay: 0.55, ease: EASE }}
        className="flex flex-col items-center"
      >
        {/* The tagline follows the Search / Ask AI switch */}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={homeMode}
            initial={{ opacity: 0, y: 6, filter: 'blur(4px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -6, filter: 'blur(4px)' }}
            transition={{ duration: 0.3, ease: EASE }}
            className="flex flex-col items-center"
            data-testid="home-tagline"
          >
            <p className="mt-7 text-center font-sans text-[10px] uppercase tracking-[0.3em] text-ink-2 sm:text-[11px] sm:tracking-[0.36em]">
              {homeMode === 'ask' ? 'Ask anything. Get answers you can verify.' : 'Uncover knowledge hidden inside your documents.'}
            </p>
            <p className="mt-4 max-w-xl text-center text-[13px] leading-relaxed text-ink-2 sm:text-sm">
              {homeMode === 'ask'
                ? 'AI answers researched from the web and your documents, with every source cited.'
                : 'Intelligent document retrieval powered by inverted indexing, BM25 and TF-IDF ranking.'}
            </p>
          </motion.div>
        </AnimatePresence>
      </motion.div>

      {/* Primary interaction */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.75, delay: 0.78, ease: EASE }}
        className="relative z-20 mt-10 w-full max-w-[940px]"
      >
        {/* Search the index, or ask the AI — same place, one switch */}
        <div className="mb-3 flex justify-center" role="tablist" aria-label="Search or ask">
          <div className="relative flex border border-line/70 bg-abyss/60 p-1 backdrop-blur-sm">
            {([
              { id: 'search', label: 'Search', icon: Search },
              { id: 'ask', label: 'Ask AI', icon: Sparkles },
            ] as const).map((m) => {
              const on = homeMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => pickMode(m.id)}
                  className={`relative flex items-center gap-2 px-5 py-2 font-mono text-[11px] uppercase tracking-[0.2em] transition-colors ${on ? 'text-void' : 'text-ink-2 hover:text-ink'}`}
                  data-testid={`home-mode-${m.id}`}
                >
                  {on && (
                    <motion.span
                      layoutId="home-mode-pill"
                      className="absolute inset-0 bg-cyan shadow-[0_0_22px_rgba(0,217,245,0.45)]"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    />
                  )}
                  <m.icon className="relative h-3.5 w-3.5" aria-hidden />
                  <span className="relative font-semibold">{m.label}</span>
                  {m.id === 'ask' && !on && <span className="relative h-1.5 w-1.5 animate-pulse rounded-full bg-cyan" aria-hidden />}
                </button>
              );
            })}
          </div>
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={homeMode}
            initial={{ opacity: 0, y: 6, filter: 'blur(4px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -6, filter: 'blur(4px)' }}
            transition={{ duration: 0.28, ease: EASE }}
          >
            {homeMode === 'search' ? (
              <>
                <SearchConsole variant="hero" onSubmit={onSubmit} autoFocus />
                <p className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3">
                  <span>Enter to search · live corpus suggestions</span>
                  <span className="hidden sm:inline">BM25 k1 1.5 · b 0.75</span>
                </p>
              </>
            ) : (
              <>
                <AskConsole onAsk={onAsk} autoFocus />
                <p className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3">
                  <span>Enter to ask · Shift+Enter for a new line</span>
                  <span className="hidden sm:inline">Web research · your documents · cited sources</span>
                </p>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </motion.div>

      {/* Real backend telemetry, styled like the reference console strip */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.8, delay: 1.0 }}
        className="mt-auto w-full pt-14 sm:pt-20"
      >
        <SystemPanel />
      </motion.div>
    </motion.section>
  );
}

/** Class pulse: a search that found nothing is a struggle signal, kept on this device. */
function ZeroResultSignal({ total, query }: { total: number; query: string }) {
  useEffect(() => {
    if (total === 0 && query) recordStruggle(query);
  }, [total, query]);
  return null;
}
