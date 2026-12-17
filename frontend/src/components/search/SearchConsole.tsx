import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, CornerDownRight, FileText, GitCompare, History, LoaderCircle, Mic, Search, Sparkles, Square } from 'lucide-react';
import type { Algorithm, SearchRequest } from '../../types/api';
import { useSearch } from '../../hooks/useSearch';
import { useSuggestions, type Suggestion } from '../../hooks/useSuggestions';
import { useSpeechInput } from '../../hooks/useSpeechInput';
import { followBang, looksLikeBang, matchingBangs } from '../../utils/bangs';

interface Props {
  variant: 'hero' | 'compact';
  onSubmit: (request: SearchRequest) => void;
  autoFocus?: boolean;
}

const ALGORITHMS: { value: Algorithm; hint: string }[] = [
  { value: 'BM25', hint: 'Probabilistic · term saturation · length-normalized' },
  { value: 'TF-IDF', hint: 'Relative term frequency × smoothed rarity' },
  { value: 'SEMANTIC', hint: 'Meaning search · finds pages even when the words differ ("stop a thread" → interrupt())' },
];
const LIMITS = [1, 3, 5, 10, 20, 50];
/** Search automatically this long after the user stops typing. */
const AUTO_SEARCH_MS = 700;

/** Query input with live suggestions, ranking selector and Top-K. Enter submits. */
export function SearchConsole({ variant, onSubmit, autoFocus = false }: Props) {
  const { query, setQuery, algorithm, setAlgorithm, limit, setLimit, status, response, compareMode, setCompareMode, comparisonStatus } = useSearch();
  const [validation, setValidation] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLFormElement | null>(null);
  const dirty = useRef(false);
  const lastAuto = useRef('');
  const loading = compareMode ? comparisonStatus === 'loading' : status === 'loading';
  const hero = variant === 'hero';
  const { suggestions, ensureLoaded, predicting } = useSuggestions(query, response, focused && open);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);

  const run = (text: string, algo: Algorithm = algorithm) => {
    dirty.current = false;
    const trimmed = text.trim();
    if (!trimmed) {
      setValidation('Enter a search query.');
      inputRef.current?.focus();
      return;
    }
    if (trimmed.length > 500) {
      setValidation('Queries are limited to 500 characters.');
      return;
    }
    setValidation(null);
    setOpen(false);
    setActive(-1);
    lastAuto.current = trimmed;
    // Smart bang ("!yt lofi", "taj mahal !w"): go straight to that site.
    if (followBang(trimmed)) return;
    onSubmit({ query: trimmed, algorithm: algo, limit });
  };
  const runRef = useRef(run);
  runRef.current = run;

  // Auto-search: shortly after the user stops typing, run the search (and go to the results page).
  useEffect(() => {
    if (!dirty.current || listening) return;
    const text = query.trim();
    if (text.length < 2 || text === lastAuto.current || active >= 0) return;
    if (looksLikeBang(text)) return; // bangs leave NEXUS, so they wait for Enter

    const timer = window.setTimeout(() => {
      if (dirty.current) runRef.current(query);
    }, AUTO_SEARCH_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, active]);

  // Voice search: the spoken words fill the box live; the search runs when the user stops speaking.
  const speech = useSpeechInput(
    (text) => {
      setQuery(text);
      runRef.current(text);
    },
    (text) => {
      dirty.current = false;
      setQuery(text);
    },
  );
  const listening = speech.listening;

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (open && active >= 0 && suggestions[active]) {
      choose(suggestions[active]);
      return;
    }
    run(query);
  };

  const choose = (s: Suggestion) => {
    setQuery(s.text);
    if (s.algorithm) setAlgorithm(s.algorithm);
    run(s.text, s.algorithm ?? algorithm);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Tab accepts the highlighted (or first) completion into the box without searching.
    if (e.key === 'Tab' && !e.shiftKey && open && suggestions.length > 0) {
      const pick = suggestions[active >= 0 ? active : 0];
      if (pick && (pick.kind === 'complete' || pick.kind === 'ai') && pick.text !== query) {
        e.preventDefault();
        setQuery(pick.kind === 'complete' ? `${pick.text} ` : pick.text);
        setActive(-1);
        return;
      }
    }
    if (!open || suggestions.length === 0) {
      if (e.key === 'ArrowDown') {
        ensureLoaded();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (a + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a <= 0 ? suggestions.length - 1 : a - 1));
    } else if (e.key === 'Escape') {
      setOpen(false);
      setActive(-1);
    }
  };

  const showList = open && focused && suggestions.length > 0;
  const bangHints = focused ? matchingBangs(query) : [];

  return (
    <motion.form
      ref={rootRef}
      onSubmit={submit}
      role="search"
      aria-label="Search documents"
      className={`glass relative w-full border-cyan/20 transition-[box-shadow,border-color] duration-500 ${
        focused
          ? 'border-cyan/55 shadow-[0_0_0_1px_rgba(0,217,245,0.2),0_0_70px_-22px_rgba(0,217,245,0.5)]'
          : hero
            ? 'shadow-[0_0_60px_-26px_rgba(0,217,245,0.3)]'
            : ''
      }`}
      data-focused={focused}
    >
      {/* Scanning beam along the top edge; brighter while focused */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden" aria-hidden>
        <div className={`h-px w-1/3 animate-scan bg-gradient-to-r from-transparent via-cyan to-transparent ${focused ? 'opacity-100' : 'opacity-60'}`} />
      </div>
      {/* Focus underline that expands from the search icon */}
      <motion.div
        aria-hidden
        className="pointer-events-none absolute bottom-0 left-0 h-px bg-gradient-to-r from-cyan via-cyan/50 to-transparent"
        initial={false}
        animate={{ width: focused ? '100%' : '0%', opacity: focused ? 1 : 0 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      />

      <div className={hero ? 'flex flex-col' : 'flex flex-col md:flex-row md:items-stretch'}>
        <label className={`relative flex flex-1 items-center gap-3 ${hero ? 'w-full px-5 py-4 md:px-6 md:py-5' : 'px-4 py-3'}`}>
          <motion.span animate={{ rotate: loading ? 360 : 0 }} transition={loading ? { repeat: Infinity, duration: 1.2, ease: 'linear' } : { duration: 0.3 }}>
            <Search className={`shrink-0 text-cyan ${hero ? 'h-5 w-5' : 'h-4 w-4'}`} aria-hidden />
          </motion.span>
          <span className="sr-only">Search query</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              dirty.current = true;
              setQuery(e.target.value);
              ensureLoaded();
              setOpen(true);
              setActive(-1);
              if (validation) setValidation(null);
            }}
            onFocus={() => {
              setFocused(true);
              ensureLoaded();
            }}
            onPointerDown={() => {
              ensureLoaded();
              setOpen(true);
            }}
            onBlur={() => setFocused(false)}
            onKeyDown={onKeyDown}
            autoFocus={autoFocus && typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches}
            maxLength={500}
            autoComplete="off"
            placeholder={listening ? 'Listening… ask anything' : 'Ask anything'}
            role="combobox"
            aria-expanded={showList}
            aria-controls="search-suggestions"
            aria-autocomplete="list"
            aria-activedescendant={showList && active >= 0 ? `suggestion-${active}` : undefined}
            aria-invalid={validation ? true : undefined}
            aria-describedby={validation ? 'search-validation' : undefined}
            data-testid="search-input"
            className={`w-full min-w-0 bg-transparent text-ink placeholder:text-ink-3 focus:outline-none ${hero ? 'text-base sm:text-lg md:text-xl' : 'text-base'}`}
          />
        </label>

        <div
          className={`flex flex-wrap items-stretch border-t border-line ${
            hero ? '' : 'md:border-l md:border-t-0'
          }`}
        >
          <fieldset className="flex flex-wrap items-center gap-1 px-3 py-2" aria-label="Ranking algorithm">
            <legend className="sr-only">Ranking algorithm</legend>
            <button
              type="button"
              aria-pressed={compareMode}
              title="Compare BM25, TF-IDF and Hybrid side by side"
              onClick={() => setCompareMode(!compareMode)}
              data-testid="compare-toggle"
              className={`relative flex items-center px-3 py-1.5 font-mono text-[11px] tracking-[0.16em] ${
                compareMode ? 'text-void' : 'text-ink-2 transition-colors hover:text-ink'
              }`}
            >
              {compareMode && (
                <motion.span
                  layoutId={`compare-pill-${variant}`}
                  className="absolute inset-0 bg-cyan shadow-[0_0_16px_rgba(0,217,245,0.35)]"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                />
              )}
              <span className="relative inline-flex items-center gap-1.5 font-medium">
                <GitCompare className="h-3 w-3" aria-hidden /> COMPARE
              </span>
            </button>
            <span className="mx-1 h-4 w-px bg-line" aria-hidden />
            {ALGORITHMS.map(({ value, hint }) => {
              const selected = !compareMode && algorithm === value;
              return (
                <button
                  key={value}
                  type="button"
                  title={hint}
                  aria-pressed={selected}
                  onClick={() => {
                    setAlgorithm(value);
                    setCompareMode(false);
                  }}
                  data-testid={`algo-${value}`}
                  className={`relative px-3 py-1.5 font-mono text-[11px] tracking-[0.16em] ${selected ? 'text-void' : 'text-ink-2 transition-colors hover:text-ink'}`}
                >
                  {selected && (
                    <motion.span
                      layoutId={`algo-pill-${variant}`}
                      className="absolute inset-0 bg-cyan shadow-[0_0_16px_rgba(0,217,245,0.35)]"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    />
                  )}
                  <span className="relative font-medium">{value}</span>
                </button>
              );
            })}
          </fieldset>

          <label className="flex items-center gap-2 border-l border-line px-3 py-2" title="Number of results to return (Top-K)">
            <span className="label !tracking-[0.18em]">Top-K</span>
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              aria-label="Number of results (Top-K)"
              data-testid="limit-select"
              className="cursor-pointer bg-transparent font-mono text-xs text-ink focus:outline-none"
            >
              {LIMITS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          {speech.supported && (
            <button
              type="button"
              onClick={() => (listening ? speech.stop() : speech.start())}
              disabled={speech.transcribing}
              aria-pressed={listening}
              aria-label={listening ? 'Stop voice search' : 'Search by voice'}
              title={listening ? 'Stop listening' : 'Search by voice'}
              data-testid="voice-search"
              className={`relative flex items-center justify-center border-l border-line px-4 transition-colors ${hero ? 'min-h-12 sm:ml-auto' : 'min-h-11'} ${
                listening ? 'bg-signal/15 text-signal' : 'text-cyan hover:bg-cyan/[0.08]'
              }`}
            >
              {listening && <span className="absolute inset-2 animate-ping rounded-full bg-signal/20" aria-hidden />}
              {speech.transcribing ? (
                <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden />
              ) : listening ? (
                <Square className="relative h-4 w-4 fill-current" aria-hidden />
              ) : (
                <Mic className="h-5 w-5" aria-hidden />
              )}
            </button>
          )}
          <button
            type="submit"
            disabled={loading}
            data-testid="search-submit"
            className={`btn-primary group relative flex flex-1 items-center justify-center gap-2 overflow-hidden px-6 font-mono text-xs uppercase tracking-[0.2em] disabled:opacity-80 ${hero ? `min-h-12 ${speech.supported ? '' : 'sm:ml-auto '}sm:max-w-[220px]` : 'min-h-11 sm:flex-none'}`}
          >
            {loading ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {loading ? (compareMode ? 'Comparing' : 'Retrieving') : compareMode ? 'Run comparison' : 'Search'}
            {!loading && <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {showList && (
          <motion.ul
            id="search-suggestions"
            role="listbox"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
            className="glass absolute inset-x-0 top-full z-40 mt-2 max-h-80 overflow-y-auto !bg-[#080b0f]/95 py-2 scrollbar-thin"
            data-testid="search-suggestions"
          >
            {suggestions.map((s, i) => (
              <li
                key={`${s.kind}-${s.text}`}
                id={`suggestion-${i}`}
                role="option"
                aria-selected={i === active}
                onPointerDown={(e) => {
                  e.preventDefault();
                  choose(s);
                }}
                onPointerEnter={() => setActive(i)}
                className={`flex cursor-pointer items-center gap-3 px-4 py-2 text-sm ${i === active ? 'bg-cyan/[0.08] text-ink' : 'text-ink-2'}`}
              >
                {s.kind === 'history' ? (
                  <History className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />
                ) : s.kind === 'ai' ? (
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-cyan" aria-hidden />
                ) : s.kind === 'complete' ? (
                  <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-cyan/60" aria-hidden />
                ) : (
                  <FileText className="h-3.5 w-3.5 shrink-0 text-violet" aria-hidden />
                )}
                <span className="min-w-0 flex-1 truncate">{s.text}</span>
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">
                  {s.kind === 'history'
                    ? `${s.algorithm} · ${s.resultCount} hits`
                    : s.kind === 'ai'
                      ? 'AI suggestion'
                      : s.kind === 'complete'
                        ? i === 0 && active < 0
                          ? 'Tab to complete'
                          : 'from your documents'
                        : 'document title'}
                </span>
              </li>
            ))}
            {predicting && (
              <li className="flex items-center gap-3 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3" aria-hidden>
                <LoaderCircle className="h-3.5 w-3.5 animate-spin text-cyan/70" /> AI is predicting…
              </li>
            )}
          </motion.ul>
        )}
      </AnimatePresence>

      {bangHints.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-line px-4 py-2" data-testid="bang-hints">
          <span className="mr-1 font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Smart bangs</span>
          {bangHints.map((b) => (
            <button
              key={b.code}
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                setQuery(`!${b.code} `);
                inputRef.current?.focus();
              }}
              className="border border-line/70 px-2 py-0.5 font-mono text-[10.5px] text-ink-2 transition-colors hover:border-cyan/50 hover:text-cyan"
              title={`!${b.code} <words> searches ${b.name}`}
            >
              !{b.code} <span className="text-ink-3">{b.name}</span>
            </button>
          ))}
        </div>
      )}

      {!speech.error && speech.status && (
        <p role="status" aria-live="polite" className="border-t border-cyan/20 px-5 py-2 font-mono text-xs text-cyan" data-testid="voice-status">
          {speech.status}
        </p>
      )}

      {speech.error && (
        <p role="alert" className="border-t border-signal/30 px-5 py-2 font-mono text-xs text-[#ff8aa0]">
          {speech.error}
        </p>
      )}

      {validation && (
        <p id="search-validation" role="alert" className="border-t border-signal/30 px-5 py-2 font-mono text-xs text-[#ff8aa0]">
          {validation}
        </p>
      )}
    </motion.form>
  );
}
