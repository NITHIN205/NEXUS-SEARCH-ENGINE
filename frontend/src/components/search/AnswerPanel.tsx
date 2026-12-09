import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, Copy, ExternalLink, FileText, RefreshCw, Sparkles, TriangleAlert } from 'lucide-react';
import type { Algorithm, AnswerResponse, AnswerSource } from '../../types/api';
import { askNexus } from '../../services/answerService';
import { ApiError, describeError, isAbortError } from '../../services/api';
import { copyText } from '../../utils/clipboard';
import { HudFrame } from '../ui/HudFrame';

interface Props {
  query: string;
  algorithm: Algorithm;
  onOpenDocument: (documentId: number) => void;
}

type State =
  | { kind: 'loading'; regenerating: boolean }
  | { kind: 'success' }
  | { kind: 'error'; error: unknown }
  | { kind: 'unavailable'; message: string }
  | { kind: 'hidden' };

const EASE = [0.22, 1, 0.36, 1] as const;
const INLINE = /(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*|`[^`\n]+`|\[\d{1,2}\])/g;

/**
 * NEXUS AI answer engine: one synthesized answer from the top retrieved documents, with [n] citations
 * beside the claims, expandable source passages, Regenerate and Copy. It never blocks the normal results.
 */
export function AnswerPanel({ query, algorithm, onOpenDocument }: Props) {
  const [state, setState] = useState<State>({ kind: 'loading', regenerating: false });
  const [answer, setAnswer] = useState<AnswerResponse | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [flash, setFlash] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(
    (regenerate: boolean) => {
      controller.current?.abort();
      const ctrl = new AbortController();
      controller.current = ctrl;
      setState({ kind: 'loading', regenerating: regenerate });
      if (!regenerate) {
        setAnswer(null);
        setExpanded(new Set());
      }
      askNexus({ query, algorithm, regenerate }, ctrl.signal)
        .then((res) => {
          if (ctrl.signal.aborted) return;
          setAnswer(res);
          setState({ kind: 'success' });
        })
        .catch((err) => {
          if (isAbortError(err) || ctrl.signal.aborted) return;
          if (err instanceof ApiError) {
            // Older backend without the answer endpoint: stay out of the way entirely.
            if (err.status === 404 || err.status === 405) return setState({ kind: 'hidden' });
            if (err.code === 'AI_NOT_CONFIGURED' || err.code === 'AI_KEY_INVALID') {
              return setState({ kind: 'unavailable', message: err.message });
            }
          }
          setState({ kind: 'error', error: err });
        });
    },
    [query, algorithm],
  );

  useEffect(() => {
    load(false);
    return () => controller.current?.abort();
  }, [load]);

  const focusSource = useCallback((index: number) => {
    setExpanded((prev) => new Set(prev).add(index));
    setFlash(index);
    window.setTimeout(() => {
      document.getElementById(`nexus-source-${index}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
    window.setTimeout(() => setFlash((f) => (f === index ? null : f)), 1600);
  }, []);

  const toggleSource = (index: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  const copy = async () => {
    if (!answer) return;
    const refs = answer.sources.map((s) => `[${s.index}] ${s.title} (${s.fileType})`).join('\n');
    const plain = answer.answer.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*\s][^*]*)\*/g, '$1').replace(/`([^`]+)`/g, '$1');
    const ok = await copyText(refs ? `${plain}\n\nSources:\n${refs}` : plain);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  if (state.kind === 'hidden') return null;

  const loading = state.kind === 'loading';
  const sourceCount = answer?.sources.length ?? 0;

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: EASE }}
      className="mb-10"
      aria-label="NEXUS AI answer"
      data-testid="nexus-ai-answer"
    >
      <HudFrame className="panel border-cyan/25 p-5 md:p-7">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="label flex items-center gap-2 !text-cyan">
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            NEXUS AI · Answer engine
          </p>
          {state.kind === 'success' && answer && answer.sources.length > 0 && (
            <div className="flex items-center gap-2">
              <button type="button" className="btn" onClick={() => load(true)} data-testid="answer-regenerate">
                <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Regenerate
              </button>
              <button type="button" className="btn" onClick={copy} data-testid="answer-copy">
                {copied ? <Check className="h-3.5 w-3.5 text-cyan" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="mt-5" aria-live="polite" aria-busy={loading}>
          {loading && <AnswerSkeleton regenerating={state.regenerating} />}

          {state.kind === 'unavailable' && (
            <p className="flex items-start gap-2 text-sm leading-relaxed text-ink-2">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber" aria-hidden />
              {state.message} Search results below still work normally.
            </p>
          )}

          {state.kind === 'error' && (
            <div className="flex flex-wrap items-start justify-between gap-3">
              <p className="flex items-start gap-2 text-sm leading-relaxed text-ink">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-signal" aria-hidden />
                {describeError(state.error)}
              </p>
              <button type="button" className="btn shrink-0" onClick={() => load(false)}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Try again
              </button>
            </div>
          )}

          {state.kind === 'success' && answer && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }}>
              <div className="nexus-answer text-[15px] leading-[1.75] text-ink" data-testid="answer-text">
                <AnswerMarkdown text={answer.answer} sourceCount={sourceCount} onCite={focusSource} />
              </div>

              {answer.sources.length > 0 && (
                <div className="mt-7">
                  <p className="type-label mb-3">
                    Sources · {answer.sources.length} retrieved · {answer.sources.filter((s) => s.cited).length} cited
                  </p>
                  <ol className="space-y-2">
                    {answer.sources.map((source) => (
                      <SourceCard
                        key={source.index}
                        source={source}
                        open={expanded.has(source.index)}
                        flash={flash === source.index}
                        onToggle={() => toggleSource(source.index)}
                        onOpenDocument={onOpenDocument}
                      />
                    ))}
                  </ol>
                </div>
              )}

              <p className="type-micro mt-5 flex flex-wrap gap-x-3 gap-y-1">
                <span>Retrieval {answer.algorithm} · {Math.round(answer.retrievalMs)} ms</span>
                {answer.model && <span>Model {answer.model} · {(answer.generationMs / 1000).toFixed(1)} s</span>}
                <span>AI can make mistakes — check the cited sources.</span>
              </p>
            </motion.div>
          )}
        </div>
      </HudFrame>
    </motion.section>
  );
}

function AnswerSkeleton({ regenerating }: { regenerating: boolean }) {
  return (
    <div>
      <p className="type-micro mb-4 flex items-center gap-2 !text-cyan/80">
        <span className="inline-block h-1.5 w-1.5 animate-ping rounded-full bg-cyan" aria-hidden />
        {regenerating ? 'Regenerating answer…' : 'Retrieving passages and synthesizing an answer…'}
      </p>
      <div className="space-y-2.5" aria-hidden>
        {[96, 88, 92, 64].map((w, i) => (
          <div key={i} className="h-3 animate-pulse rounded-sm bg-cyan/[0.07]" style={{ width: `${w}%`, animationDelay: `${i * 120}ms` }} />
        ))}
      </div>
    </div>
  );
}

function SourceCard({
  source,
  open,
  flash,
  onToggle,
  onOpenDocument,
}: {
  source: AnswerSource;
  open: boolean;
  flash: boolean;
  onToggle: () => void;
  onOpenDocument: (id: number) => void;
}) {
  return (
    <li
      id={`nexus-source-${source.index}`}
      className={`scroll-mt-24 border transition-colors duration-500 ${
        flash ? 'border-cyan bg-cyan/[0.07]' : 'border-line/70 bg-abyss/40'
      }`}
      data-testid="answer-source"
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-cyan/[0.03]"
      >
        <span
          className={`inline-flex h-5 min-w-5 items-center justify-center border px-1 font-mono text-[10px] tabular-nums ${
            source.cited ? 'border-cyan/60 text-cyan' : 'border-line-strong text-ink-3'
          }`}
        >
          {source.index}
        </span>
        <FileText className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm text-ink">{source.title}</span>
        <span className="hidden font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3 sm:inline">{source.fileType}</span>
        {!source.cited && <span className="hidden font-mono text-[9px] uppercase tracking-[0.12em] text-ink-3 md:inline">not cited</span>}
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.3, ease: EASE }}
            className="overflow-hidden"
          >
            <div className="border-t border-line/60 px-3 pb-3 pt-3">
              <p className="max-h-72 overflow-y-auto whitespace-pre-line text-[13px] leading-relaxed text-ink-2">{source.passage}</p>
              <button type="button" className="result-action mt-3 whitespace-nowrap" onClick={() => onOpenDocument(source.documentId)}>
                <ExternalLink className="h-3 w-3" aria-hidden /> Open document
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

/** Renders the small Markdown subset the model uses (paragraphs, lists, headings, bold, code) plus [n] citations. */
function AnswerMarkdown({ text, sourceCount, onCite }: { text: string; sourceCount: number; onCite: (n: number) => void }) {
  const inline = (line: string, key: string): ReactNode[] =>
    line.split(INLINE).map((part, i) => {
      if (!part) return null;
      const k = `${key}-${i}`;
      const cite = /^\[(\d{1,2})\]$/.exec(part);
      if (cite) {
        const n = Number(cite[1]);
        if (n < 1 || n > sourceCount) return <Fragment key={k}>{part}</Fragment>;
        return (
          <button
            key={k}
            type="button"
            onClick={() => onCite(n)}
            className="mx-[1px] inline-flex h-[1.15rem] min-w-[1.15rem] -translate-y-[1px] items-center justify-center border border-cyan/45 bg-cyan/[0.08] px-1 align-middle font-mono text-[10px] leading-none text-cyan transition-colors hover:bg-cyan hover:text-void"
            aria-label={`Show source ${n}`}
            data-testid="answer-citation"
          >
            {n}
          </button>
        );
      }
      if (part.startsWith('**') && part.endsWith('**')) return <strong key={k} className="font-semibold text-ice">{part.slice(2, -2)}</strong>;
      if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) return <em key={k} className="italic text-ice">{part.slice(1, -1)}</em>;
      if (part.startsWith('`') && part.endsWith('`'))
        return (
          <code key={k} className="rounded-sm bg-cyan/[0.08] px-1 font-mono text-[0.85em] text-cyan">
            {part.slice(1, -1)}
          </code>
        );
      return <Fragment key={k}>{part}</Fragment>;
    });

  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r/g, '').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }
    const heading = /^#{1,4}\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(
        <p key={`h${i}`} className="mt-4 font-display text-base font-semibold text-ice first:mt-0">
          {inline(heading[1], `h${i}`)}
        </p>,
      );
      i++;
      continue;
    }
    if (/^([-*•])\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
      const ordered = /^\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && (ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/).test(lines[i])) {
        items.push(lines[i].trim().replace(ordered ? /^\d+[.)]\s+/ : /^[-*•]\s+/, ''));
        i++;
      }
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(
        <Tag key={`l${i}`} className={`my-3 space-y-1.5 pl-5 ${ordered ? 'list-decimal' : 'list-disc'} marker:text-cyan/70`}>
          {items.map((item, j) => (
            <li key={j}>{inline(item, `l${i}-${j}`)}</li>
          ))}
        </Tag>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|[-*•]\s|\d+[.)]\s)/.test(lines[i].trim())) {
      para.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={`p${i}`} className="mt-3 first:mt-0">
        {inline(para.join(' '), `p${i}`)}
      </p>,
    );
  }
  return <>{blocks}</>;
}
