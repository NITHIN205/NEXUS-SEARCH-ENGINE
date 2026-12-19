import { recordStruggle } from '../services/classPulse';
import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { ArrowLeft, ChevronDown, FileText, Globe, History, Sparkles, X } from 'lucide-react';
import type { Algorithm, SearchRequest } from '../types/api';
import type { Route, RoutePath } from '../hooks/useHashRoute';
import { useSearch } from '../hooks/useSearch';
import { useHealth } from '../hooks/useHealth';
import { SearchConsole } from '../components/search/SearchConsole';
import { AiAnswerColumn } from '../components/search/AiAnswerColumn';
import { WebResults } from '../components/search/WebResults';
import { WebResultsList } from '../components/search/WebResultsList';
import { Shortcuts } from '../components/landing/Shortcuts';
import { InstallApp } from '../components/landing/InstallApp';
import { OfflineSetup } from '../components/landing/OfflineSetup';
import { TimelineTool } from '../components/insights/TimelineTool';
import type { ChatSource } from '../services/chatService';
import { useVault } from '../services/vault';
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
import { followBang } from '../utils/bangs';
import { InstantAnswer } from '../components/search/InstantAnswer';
import { KnowledgePanel } from '../components/search/KnowledgePanel';
import { GeneratedImage } from '../components/search/GeneratedImage';
import { imagePrompt } from '../lib/imageIntent';
import { pdfRequest } from '../lib/pdfIntent';
import { pptRequest } from '../lib/pptIntent';
import { isOwnerQuestion } from '../lib/ownerIntent';
import { wantsWebResults } from '../lib/webIntent';
import { OwnerCard } from '../components/search/OwnerCard';
import { GeneratedDeck } from '../components/search/GeneratedDeck';
import { GeneratedPdf } from '../components/search/GeneratedPdf';
import { OfflineResults } from '../components/search/OfflineResults';
import { useOffline } from '../services/offlineLibrary';
import { useRouting } from '../services/aiMode';
import { LocalAiAnswer } from '../components/search/LocalAiAnswer';
import { OfflineAnswer } from '../components/search/OfflineAnswer';
import { NewsSnapshotCard } from '../components/search/NewsSnapshotCard';
import { SavedAnswerCard } from '../components/search/SavedAnswerCard';
import { OfflinePdfContent } from '../components/search/OfflinePdfContent';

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
  const [aiSources, setAiSources] = useState<ChatSource[]>([]);
  const [classicOpen, setClassicOpen] = useState(false);
  const [timelineFor, setTimelineFor] = useState<string | null>(null);
  const vault = useVault();
  // No internet (or the server is unreachable): search the copy of the library saved on this device.
  const deviceOffline = useOffline();
  const { connection } = useHealth();
  const serverUnreachable = connection === 'offline' && search.status === 'error' && !!search.error?.isNetworkError;
  // AI mode (Auto / Online / Offline) and whether the internet and the NEXUS server answer.
  const routing = useRouting();
  const offlineMode = deviceOffline || serverUnreachable || routing.deviceOnly;
  const offlineReason = deviceOffline ? 'offline' : routing.mode === 'offline' ? 'mode' : 'server';
  // Auto mode: if the cloud answer fails, the local model answers instead.
  const [cloudFailedFor, setCloudFailedFor] = useState<string | null>(null);

  const q = route.path === '/search' ? route.params.get('q')?.trim() ?? '' : '';
  const algo = toAlgorithm(route.params.get('algo'));
  const limitParam = Number(route.params.get('limit') ?? '10');
  const limit = Number.isFinite(limitParam) && limitParam >= 1 && limitParam <= 50 ? Math.floor(limitParam) : 10;
  const compare = route.params.get('compare') === '1';
  const tab: 'all' | 'web' = route.params.get('tab') === 'web' ? 'web' : 'all';
  /** "Analyse with AI" on a document: the AI on this device answers from that document. */
  const docKey = route.params.get('doc') ?? undefined;
  const inResults = q.length > 0;

  useEffect(() => {
    if (!inResults) {
      reset();
      return;
    }
    // A link like #/search?q=!yt+lofi (e.g. NEXUS set as the browser's search engine) follows the bang.
    if (followBang(q)) return;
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
      if (!useCompare && tab === 'web') params.tab = 'web';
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
    [navigate, q, algo, limit, compare, compareMode, run, runComparison, tab],
  );

  const goTab = useCallback(
    (t: 'all' | 'web') => {
      const params: Record<string, string> = { q, algo, limit: String(limit) };
      if (t === 'web') params.tab = 'web';
      navigate('/search', params);
    },
    [navigate, q, algo, limit],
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
            className={`relative z-10 mx-auto w-full ${compare ? 'max-w-[1100px]' : 'max-w-[1440px]'} px-4 pb-24 pt-7 md:px-8`}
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

            {compare ? (
            <div className="mt-10">
              <AnswerPanel key={q} query={q} algorithm="BM25" onOpenDocument={setOpenDoc} />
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
            ) : offlineMode ? (
            /* Offline: instant answers that work on the device, plus the saved library. */
            <div data-testid="offline-view">
              <InstantAnswer key={`instant-off-${q}`} query={q} allowNetwork={!deviceOffline && routing.mode !== 'offline' && !vault.privateMode} />
              {/* The answer NEXUS AI gave to this question while online. */}
              {!docKey && <SavedAnswerCard key={`saved-${q}`} query={q} />}
              {/* Scores and news: the last copy saved on this device while online. */}
              <NewsSnapshotCard key={`news-off-${q}`} query={q} />
              {/* Answer box from the knowledge stored on the device: no AI model needed. */}
              <OfflineAnswer key={`answer-off-${q}`} query={q} />
              {routing.mode === 'online' || !routing.localAvailable ? (
                <div className="mt-6">
                  <OfflinePdfContent key={`pdf-${q}`} query={q} />
                  <OfflineResults key={`offline-${q}`} query={q} reason={offlineReason} />
                </div>
              ) : (
                <div className="mt-6 grid items-start gap-8 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]">
                  <div className="min-w-0">
                    <LocalAiAnswer key={`local-${q}-${docKey ?? ''}`} query={q} docKey={docKey} />
                  </div>
                  <div className="min-w-0 [&>section]:mt-0">
                    <OfflinePdfContent key={`pdf-${q}`} query={q} />
                    <OfflineResults key={`offline-${q}`} query={q} reason={offlineReason} />
                  </div>
                </div>
              )}
            </div>
            ) : (
            /* Hybrid results: the AI answer on the left; documents and web pages on the right. */
            <>
            <div className="mt-6 flex items-center gap-1 border-b border-line/60" role="tablist" aria-label="Result type" data-testid="result-tabs">
              {(
                [
                  ['all', 'All', Sparkles],
                  ['web', 'Web', Globe],
                ] as const
              ).map(([t, label, Icon]) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => goTab(t)}
                  className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.16em] transition-colors ${
                    tab === t ? 'border-cyan text-ink' : 'border-transparent text-ink-3 hover:text-ink-2'
                  }`}
                  data-testid={`tab-${t}`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
                </button>
              ))}
            </div>
            {tab === 'web' ? (
              <div className="mt-8 max-w-[760px]" data-testid="web-tab">
                <WebResultsList key={`weblist-${q}`} query={q} />
              </div>
            ) : (
            <>
            {/* Quick questions (math, conversions, time, definitions, weather) get an answer card first. */}
            <InstantAnswer key={`instant-${q}`} query={q} allowNetwork={!vault.privateMode} />
            {!vault.privateMode && !isOwnerQuestion(q) && (
              <div className="mt-6" data-testid="timeline-entry">
                {timelineFor === q ? (
                  <div className="glass relative border-cyan/25 p-4 md:p-5">
                    <div className="mb-3 flex items-center justify-between">
                      <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
                        <History className="h-3.5 w-3.5" aria-hidden /> Idea evolution timeline
                      </p>
                      <button type="button" onClick={() => setTimelineFor(null)} className="p-1 text-ink-3 hover:text-ink" aria-label="Close timeline">
                        <X className="h-4 w-4" aria-hidden />
                      </button>
                    </div>
                    <TimelineTool key={q} topic={q} compact />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setTimelineFor(q)}
                    className="group inline-flex items-center gap-2 border border-line/70 px-3.5 py-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink-2 transition-colors hover:border-cyan/50 hover:text-cyan"
                    data-testid="timeline-open"
                  >
                    <History className="h-3.5 w-3.5 text-cyan transition-transform group-hover:-rotate-45" aria-hidden /> How did this evolve? · Timeline
                  </button>
                )}
              </div>
            )}
            {(() => {
              // Image, PDF and PPT requests ("generate an image of …", "generate a pdf about …", "make a ppt on …") show only the result: web and document results for those
              // words are unrelated, so the right-hand column is left out.
              // "who is the owner of NEXUS" shows only the owner's card.
              const owner = isOwnerQuestion(q);
              const imageOnly = owner || (!vault.privateMode && (!!pptRequest(q) || !!pdfRequest(q) || !!imagePrompt(q)));
              // Document sections appear only when the user's uploaded files match this search.
              const docsFound = search.status === 'success' && (search.response?.totalResults ?? 0) > 0;
              const wide = !vault.privateMode && !!pptRequest(q);
              return (
            <div className={`mt-8 grid items-start gap-8 ${imageOnly ? `mx-auto ${wide ? 'max-w-[1040px]' : 'max-w-[720px]'}` : 'lg:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]'}`} data-testid="hybrid-results">
              <div className="min-w-0">
                {isOwnerQuestion(q) ? (
                  // "who is the owner of NEXUS": the owner's card comes first, in place of the AI answer.
                  <OwnerCard />
                ) : vault.privateMode ? (
                  <AnswerPanel key={q} query={q} algorithm={algo} onOpenDocument={setOpenDoc} />
                ) : pptRequest(q) ? (
                  // "make a ppt on …": the AI plans the slides; NEXUS designs them and builds a .pptx.
                  <GeneratedDeck key={`deck-${q}`} request={pptRequest(q)!} />
                ) : pdfRequest(q) ? (
                  // "generate a pdf about …": the AI writes the document and it becomes a PDF.
                  <GeneratedPdf key={`pdf-gen-${q}`} request={pdfRequest(q)!} />
                ) : imagePrompt(q) ? (
                  // "generate an image of …", "draw …": the picture takes the AI answer's place.
                  <GeneratedImage key={`img-${q}`} prompt={imagePrompt(q)!} />
                ) : (
                  <>
                    <AiAnswerColumn key={q} query={q} onSources={setAiSources} onFailed={() => setCloudFailedFor(q)} />
                    {routing.mode === 'auto' && cloudFailedFor === q && routing.localAvailable && (
                      <div className="mt-6">
                        <LocalAiAnswer key={`fallback-${q}`} query={q} note="Cloud AI is unavailable right now · answered by the open model on this device instead" />
                      </div>
                    )}
                  </>
                )}
                {!owner && <RelatedSuggestions key={`related-${q}`} query={q} onSearch={(text) => submit({ query: text, algorithm: algo, limit })} />}
              </div>
              {!imageOnly && (
              <div className="min-w-0">
                {!vault.privateMode && <KnowledgePanel key={`kp-${q}`} query={q} />}
                {!vault.privateMode && wantsWebResults(q) && <WebResultsList key={`webtop-${q}`} query={q} compact limit={5} onSeeAll={() => goTab('web')} />}
                {!vault.privateMode && wantsWebResults(q) && <WebResults key={`web-${q}`} sources={aiSources} loading={aiSources.length === 0 && !imagePrompt(q) && !isOwnerQuestion(q)} />}
                {docsFound && (
                <>
                <p className="mb-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-2">
                  <FileText className="h-3.5 w-3.5 text-amber" aria-hidden /> From your documents
                </p>
                {!vault.privateMode && (
                  <div className="mb-6 border border-line/50">
                    <button
                      type="button"
                      onClick={() => setClassicOpen((o) => !o)}
                      className="flex w-full items-center justify-between px-4 py-2.5 text-left font-mono text-[10px] uppercase tracking-[0.16em] text-ink-2 hover:text-ink"
                      aria-expanded={classicOpen}
                      data-testid="classic-answer-toggle"
                    >
                      Document answer · evidence meter · read aloud
                      <ChevronDown className={`h-3.5 w-3.5 transition-transform ${classicOpen ? 'rotate-180' : ''}`} aria-hidden />
                    </button>
                    {classicOpen && (
                      <div className="border-t border-line/50 p-3">
                        <AnswerPanel key={q} query={q} algorithm={algo} onOpenDocument={setOpenDoc} />
                      </div>
                    )}
                  </div>
                )}
                </>
                )}
                <PdfPageResults key={`pdf-${q}`} query={q} hideWhenEmpty />
                {docsFound && (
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
              )}
            </div>
              );
            })()}
            </>
            )}
            </>
            )}
          </motion.div>
        ) : (
          <Landing key="landing" onSubmit={submit} />
        )}
      </AnimatePresence>
      <DocumentDrawer documentId={openDoc} onClose={closeDoc} />
    </LayoutGroup>
  );
}

function Landing({ onSubmit }: { onSubmit: (r: SearchRequest) => void }) {
  const { connection, health } = useHealth();
  const offline = connection === 'offline';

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
        <p className="mt-7 text-center font-sans text-[10px] uppercase tracking-[0.3em] text-ink-2 sm:text-[11px] sm:tracking-[0.36em]">
          Uncover knowledge hidden inside your documents.
        </p>
        <p className="mt-4 max-w-xl text-center text-[13px] leading-relaxed text-ink-2 sm:text-sm" data-testid="home-description">
          Search your documents and the web, with an AI answer that cites every source.
        </p>
      </motion.div>

      {/* Primary interaction */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.75, delay: 0.78, ease: EASE }}
        className="relative z-20 mt-10 w-full max-w-[940px]"
      >
        <SearchConsole variant="hero" onSubmit={onSubmit} autoFocus />
        <p className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3">
          <span>Enter to search · AI answer + documents + web</span>
          <span className="hidden sm:inline">BM25 k1 1.5 · b 0.75</span>
        </p>
      </motion.div>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.7, delay: 0.9, ease: EASE }}
        className="relative z-10 mt-8 w-full max-w-[940px]"
      >
        <Shortcuts />
        <OfflineSetup />
        <InstallApp />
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
