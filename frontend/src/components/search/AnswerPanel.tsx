import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Check, ChevronDown, Copy, CornerDownRight, ExternalLink, FileText, MessageCircleQuestion, RefreshCw, Sparkles, TriangleAlert, Volume2, VolumeX, GraduationCap, LoaderCircle, Square, Lock, LockOpen, ShieldCheck, Users } from 'lucide-react';
import type { Algorithm, AnswerClaim, AnswerResponse, AnswerSource } from '../../types/api';
import { askNexus } from '../../services/answerService';
import { ApiError, describeError, isAbortError } from '../../services/api';
import { copyText } from '../../utils/clipboard';
import { HudFrame } from '../ui/HudFrame';
import { normalizeCitations, useReadAloud } from '../../hooks/useReadAloud';
import { setVault, useVault } from '../../services/vault';
import { noteQuestion, recordStruggle } from '../../services/classPulse';
import { openDocument } from '../../services/documentService';

interface Props {
  query: string;
  algorithm: Algorithm;
  onOpenDocument: (documentId: number) => void;
}

/** One question and its answer in the conversation. */
interface Turn {
  id: number;
  question: string;
  status: 'loading' | 'success' | 'error';
  regenerating?: boolean;
  response?: AnswerResponse;
  error?: unknown;
}

const EASE = [0.22, 1, 0.36, 1] as const;
const INLINE = /(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*|`[^`\n]+`|\[\d{1,2}\])/g;
const MAX_TURNS = 8;

/**
 * NEXUS AI answer engine: one synthesized answer from the top retrieved documents, with [n] citations
 * beside the claims, expandable source passages, Regenerate and Copy — and conversational follow-ups
 * that keep the earlier questions as context. It never blocks the normal results.
 */
export function AnswerPanel({ query, algorithm, onOpenDocument }: Props) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [panel, setPanel] = useState<'visible' | 'hidden' | { unavailable: string }>('visible');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [flash, setFlash] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [followUp, setFollowUp] = useState('');
  const controller = useRef<AbortController | null>(null);
  const nextId = useRef(0);
  const turnsRef = useRef<Turn[]>([]);
  turnsRef.current = turns;
  const followUpRef = useRef<HTMLInputElement | null>(null);
  const voice = useReadAloud();
  const vault = useVault();
  const spokenId = useRef<string | null>(null);

  /** Asks `question` as turn `index`, using the successful turns before it as conversation history. */
  const ask = useCallback(
    (question: string, index: number, regenerate: boolean) => {
      controller.current?.abort();
      const ctrl = new AbortController();
      controller.current = ctrl;
      const before = turnsRef.current.slice(0, index);
      const history = before
        .filter((t) => t.status === 'success' && t.response)
        .map((t) => ({ question: t.question, answer: t.response!.answer }));
      const id = regenerate && turnsRef.current[index] ? turnsRef.current[index].id : nextId.current++;
      setTurns([
        ...before,
        { id, question, status: 'loading', regenerating: regenerate, response: regenerate ? turnsRef.current[index]?.response : undefined },
      ]);
      askNexus({ query: question, algorithm, regenerate, history: history.length ? history : undefined }, ctrl.signal)
        .then((res) => {
          if (ctrl.signal.aborted) return;
          setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, status: 'success', regenerating: false, response: res } : t)));
          // Class pulse (on this device only): unanswered or repeated questions are struggle signals.
          if (!regenerate) noteQuestion(question);
          if (!res.grounded) recordStruggle(question);
          setPanel('visible');
        })
        .catch((err) => {
          if (isAbortError(err) || ctrl.signal.aborted) return;
          if (err instanceof ApiError && index === 0) {
            // Older backend without the answer endpoint: stay out of the way entirely.
            if (err.status === 404 || err.status === 405) return setPanel('hidden');
            if (err.code === 'AI_NOT_CONFIGURED' || err.code === 'AI_KEY_INVALID') return setPanel({ unavailable: err.message });
          }
          setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, status: 'error', regenerating: false, error: err } : t)));
        });
    },
    [algorithm],
  );

  useEffect(() => {
    setExpanded(new Set());
    setFollowUp('');
    setPanel('visible');
    ask(query, 0, false);
    return () => controller.current?.abort();
  }, [query, ask]);

  const focusSource = useCallback((turnId: number, index: number) => {
    const key = `${turnId}:${index}`;
    setExpanded((prev) => new Set(prev).add(key));
    setFlash(key);
    window.setTimeout(() => {
      document.getElementById(`nexus-source-${turnId}-${index}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
    window.setTimeout(() => setFlash((f) => (f === key ? null : f)), 1600);
  }, []);

  const toggleSource = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const last = turns[turns.length - 1];
  const busy = last?.status === 'loading';

  // Read each new answer aloud once (when enabled); stop when a new question is asked.
  useEffect(() => {
    if (!last) return;
    if (last.status === 'loading') {
      voice.stop();
      return;
    }
    const res = last.response;
    if (last.status !== 'success' || !res || !voice.enabled) return;
    const key = `${last.id}:${res.generatedAt}`;
    if (spokenId.current === key) return;
    spokenId.current = key;
    voice.speak(last.question, res.answer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last?.id, last?.status, last?.response?.generatedAt]);

  const copy = async () => {
    const answer = last?.response;
    if (!answer) return;
    const refs = answer.sources.map((s) => `[${s.index}] ${s.title} (${s.filename ?? s.fileType}${s.page != null ? `, page ${s.page}` : ''})`).join('\n');
    const plain = answer.answer
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*\s][^*]*)\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1');
    const ok = await copyText(refs ? `${plain}\n\nSources:\n${refs}` : plain);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const submitFollowUp = (e: FormEvent) => {
    e.preventDefault();
    const text = followUp.trim();
    if (!text || busy || turns.length >= MAX_TURNS) return;
    setFollowUp('');
    ask(text.slice(0, 500), turns.length, false);
  };

  if (panel === 'hidden') return null;

  const canAct = last?.status === 'success' && !!last.response && last.response.sources.length > 0;

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: EASE }}
      className="mb-6"
      aria-label="NEXUS AI answer"
      data-testid="nexus-ai-answer"
    >
      <HudFrame className="panel border-cyan/25 p-5 md:p-7">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="label flex items-center gap-2 !text-cyan">
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            NEXUS AI · Answer engine
            {turns.length > 1 && <span className="text-ink-3">· {turns.length} questions</span>}
          </p>
          <div className="flex items-center gap-2">
          <button
            type="button"
            className={`btn !px-2.5 ${vault.privateMode ? '!border-amber/60 !text-amber' : ''}`}
            onClick={() => setVault({ privateMode: !vault.privateMode })}
            aria-pressed={vault.privateMode}
            title={vault.privateMode
              ? 'Private mode is on: answers use only your documents\' own sentences; nothing is sent to an AI or voice service. Click to turn off.'
              : 'Turn on private mode: no AI or voice service sees your documents'}
            data-testid="private-mode-toggle"
          >
            {vault.privateMode ? <Lock className="h-3.5 w-3.5" aria-hidden /> : <LockOpen className="h-3.5 w-3.5" aria-hidden />}
            <span className="hidden sm:inline">{vault.privateMode ? 'Private' : 'Private mode'}</span>
          </button>
          {voice.supported && (
            <>
              <button
                type="button"
                className={`btn ${voice.speaking ? '!border-cyan/60 !text-cyan' : ''}`}
                onClick={() => (voice.speaking ? voice.stop() : last?.response && voice.speak(last.question, last.response.answer))}
                disabled={!voice.speaking && !last?.response}
                title={voice.speaking ? 'Stop' : `Explain this answer aloud like a teacher${voice.voiceName ? ` (${voice.voiceName})` : ''}`}
                data-testid="answer-read-aloud"
              >
                {voice.state === 'preparing' ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : voice.speaking ? (
                  <Square className="h-3 w-3 fill-current" aria-hidden />
                ) : (
                  <GraduationCap className="h-3.5 w-3.5" aria-hidden />
                )}
                {voice.state === 'preparing' ? 'Preparing…' : voice.speaking ? 'Stop' : 'Explain aloud'}
              </button>
              <button
                type="button"
                className="btn !px-2.5"
                onClick={() => voice.setEnabled(!voice.enabled)}
                aria-pressed={voice.enabled}
                aria-label={voice.enabled ? 'Auto-read answers: on' : 'Auto-read answers: off'}
                title={voice.enabled ? 'Answers are explained aloud automatically — click to turn off' : 'Turn on: explain answers aloud automatically'}
                data-testid="answer-voice-auto"
              >
                {voice.enabled ? <Volume2 className="h-3.5 w-3.5" aria-hidden /> : <VolumeX className="h-3.5 w-3.5" aria-hidden />}
              </button>
            </>
          )}
          {canAct && (
            <div className="flex items-center gap-2">
              <button type="button" className="btn" onClick={() => ask(last.question, turns.length - 1, true)} data-testid="answer-regenerate">
                <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Regenerate
              </button>
              <button type="button" className="btn" onClick={copy} data-testid="answer-copy">
                {copied ? <Check className="h-3.5 w-3.5 text-cyan" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
          </div>
        </div>

        {typeof panel === 'object' ? (
          <p className="mt-5 flex items-start gap-2 text-sm leading-relaxed text-ink-2">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber" aria-hidden />
            {panel.unavailable} Search results below still work normally.
          </p>
        ) : (
          <div className="mt-5 space-y-8" aria-live="polite" aria-busy={busy}>
            {turns.map((turn, i) => (
              <TurnView
                key={turn.id}
                turn={turn}
                showQuestion={i > 0}
                isLast={i === turns.length - 1}
                expanded={expanded}
                flash={flash}
                onCite={focusSource}
                onToggle={toggleSource}
                onRetry={() => ask(turn.question, i, false)}
                onOpenDocument={onOpenDocument}
              />
            ))}

            {last && last.status !== 'loading' && turns.length < MAX_TURNS && (
              <form onSubmit={submitFollowUp} className="flex items-center gap-2 border-t border-line/60 pt-5" data-testid="answer-followup">
                <MessageCircleQuestion className="h-4 w-4 shrink-0 text-cyan/80" aria-hidden />
                <input
                  ref={followUpRef}
                  value={followUp}
                  onChange={(e) => setFollowUp(e.target.value)}
                  maxLength={500}
                  placeholder="Ask a follow-up… e.g. “give an example” or “how is it different from …?”"
                  aria-label="Ask a follow-up question"
                  className="min-w-0 flex-1 border-b border-line-strong/70 bg-transparent py-2 text-sm text-ink placeholder:text-ink-3 focus:border-cyan/60 focus:outline-none"
                />
                <button type="submit" className="btn shrink-0" disabled={!followUp.trim()}>
                  Ask <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                </button>
              </form>
            )}
          </div>
        )}
      </HudFrame>
    </motion.section>
  );
}

function TurnView({
  turn,
  showQuestion,
  isLast,
  expanded,
  flash,
  onCite,
  onToggle,
  onRetry,
  onOpenDocument,
}: {
  turn: Turn;
  showQuestion: boolean;
  isLast: boolean;
  expanded: Set<string>;
  flash: string | null;
  onCite: (turnId: number, index: number) => void;
  onToggle: (key: string) => void;
  onRetry: () => void;
  onOpenDocument: (documentId: number) => void;
}) {
  const answer = turn.response;
  const showAnswer = answer && (turn.status === 'success' || (turn.status === 'loading' && turn.regenerating));
  return (
    <div data-testid="answer-turn">
      {showQuestion && (
        <p className="mb-3 flex items-start gap-2 font-display text-base text-ice">
          <CornerDownRight className="mt-1 h-4 w-4 shrink-0 text-cyan/70" aria-hidden />
          {turn.question}
        </p>
      )}

      {turn.status === 'loading' && <AnswerSkeleton regenerating={!!turn.regenerating} />}

      {turn.status === 'error' && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="flex items-start gap-2 text-sm leading-relaxed text-ink">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-signal" aria-hidden />
            {describeError(turn.error)}
          </p>
          <button type="button" className="btn shrink-0" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Try again
          </button>
        </div>
      )}

      {showAnswer && turn.status === 'success' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }} className={isLast ? '' : 'opacity-90'}>
          <div className="nexus-answer text-[15px] leading-[1.75] text-ink" data-testid="answer-text">
            <AnswerMarkdown text={normalizeCitations(answer.answer)} sourceCount={answer.sources.length} onCite={(n) => onCite(turn.id, n)} />
          </div>

          {(answer.classStruggles?.length ?? 0) > 0 && (
            <p className="mt-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-cyan/90" data-testid="class-struggle-badge">
              <Users className="h-3.5 w-3.5" aria-hidden /> Your class often finds {answer.classStruggles!.join(', ')} hard — a common-confusion note was added
            </p>
          )}

          {(answer.multiDocument || answer.privateMode) && (
            <p className="mt-3 flex flex-wrap gap-2">
              {answer.multiDocument && (
                <span className="border border-cyan/30 px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-cyan" data-testid="multi-doc-badge">
                  Combined from {answer.documentsConsulted ?? answer.sources.length} documents
                </span>
              )}
              {answer.privateMode && (
                <span className="border border-amber/40 px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-amber" data-testid="private-badge">
                  Private mode · no AI service used
                </span>
              )}
            </p>
          )}

          <EvidenceMeter claims={answer.claims ?? []} onCite={(n) => onCite(turn.id, n)} />

          {answer.sources.length > 0 && (
            <div className="mt-6">
              <p className="type-label mb-3">
                Sources · {answer.sources.length} retrieved · {answer.sources.filter((s) => s.cited).length} cited
                {(answer.documentsConsulted ?? 0) > 1 && <> · {answer.documentsConsulted} documents</>}
              </p>
              <ol className="space-y-2">
                {answer.sources.map((source) => {
                  const key = `${turn.id}:${source.index}`;
                  return (
                    <SourceCard
                      key={source.index}
                      idPrefix={`nexus-source-${turn.id}`}
                      source={source}
                      open={expanded.has(key)}
                      flash={flash === key}
                      onToggle={() => onToggle(key)}
                      onOpenDocument={onOpenDocument}
                    />
                  );
                })}
              </ol>
            </div>
          )}

          <p className="type-micro mt-4 flex flex-wrap gap-x-3 gap-y-1">
            {answer.standaloneQuery && <span>Searched for “{answer.standaloneQuery}”</span>}
            <span>Retrieval {answer.algorithm} · {Math.round(answer.retrievalMs)} ms</span>
            {answer.model && <span>Model {answer.model} · {(answer.generationMs / 1000).toFixed(1)} s</span>}
            {isLast && <span>AI can make mistakes — check the cited sources.</span>}
          </p>
        </motion.div>
      )}
    </div>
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
  idPrefix,
  source,
  open,
  flash,
  onToggle,
  onOpenDocument,
}: {
  idPrefix: string;
  source: AnswerSource;
  open: boolean;
  flash: boolean;
  onToggle: () => void;
  onOpenDocument: (id: number) => void;
}) {
  return (
    <li
      id={`${idPrefix}-${source.index}`}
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
        <span className="min-w-0 flex-1 truncate text-sm text-ink" title={source.filename ?? source.title}>
          {source.title}
          {source.filename && <span className="ml-2 hidden font-mono text-[10px] text-ink-3 md:inline">{source.filename}</span>}
        </span>
        {source.page != null && (
          <span className="shrink-0 border border-cyan/30 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em] text-cyan" data-testid="source-page">
            p. {source.page}
          </span>
        )}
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
              <p className="max-h-72 overflow-y-auto whitespace-pre-line text-[13px] leading-relaxed text-ink-2" data-testid="source-passage">
                <HighlightedPassage source={source} />
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {source.fileType === 'PDF' && (
                  <button
                    type="button"
                    className="result-action !w-auto !px-3 whitespace-nowrap"
                    onClick={() => void openDocument(source.documentId, source.page ?? undefined).catch(() => undefined)}
                    data-testid="source-open-page"
                  >
                    <ExternalLink className="h-3 w-3" aria-hidden /> {source.page != null ? `Open PDF at page ${source.page}` : 'Open PDF'}
                  </button>
                )}
                <button type="button" className="result-action !w-auto !px-3 whitespace-nowrap" onClick={() => onOpenDocument(source.documentId)}>
                  <FileText className="h-3 w-3" aria-hidden /> Document details
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

/** The source passage with its most relevant sentence highlighted. */
function HighlightedPassage({ source }: { source: AnswerSource }) {
  const text = source.passage;
  const start = source.highlightStart ?? 0;
  const end = source.highlightEnd ?? 0;
  if (!(end > start && end <= text.length)) return <>{text}</>;
  return (
    <>
      {text.slice(0, start)}
      <mark className="rounded-sm bg-cyan/15 px-0.5 text-ink [box-decoration-break:clone]" data-testid="source-highlight">
        {text.slice(start, end)}
      </mark>
      {text.slice(end)}
    </>
  );
}

const STRENGTH: Record<AnswerClaim['strength'], { label: string; cls: string; bar: number }> = {
  STRONG: { label: 'Strong', cls: 'border-cyan/60 text-cyan', bar: 1 },
  MODERATE: { label: 'Moderate', cls: 'border-cyan/35 text-cyan/80', bar: 0.7 },
  SINGLE: { label: 'One source', cls: 'border-line-strong text-ink-2', bar: 0.45 },
  WEAK: { label: 'Weak', cls: 'border-amber/50 text-amber', bar: 0.25 },
  UNSUPPORTED: { label: 'Not in sources', cls: 'border-signal/50 text-[#ff8aa0]', bar: 0.08 },
};

/** Evidence meter: how many documents and pages back each sentence of the answer. */
function EvidenceMeter({ claims, onCite }: { claims: AnswerClaim[]; onCite: (n: number) => void }) {
  const [open, setOpen] = useState(false);
  if (!claims.length) return null;
  const counts = claims.reduce<Record<string, number>>((m, c) => ({ ...m, [c.strength]: (m[c.strength] ?? 0) + 1 }), {});
  const backed = claims.filter((c) => c.strength !== 'UNSUPPORTED' && c.strength !== 'WEAK').length;
  const pct = Math.round((backed / claims.length) * 100);
  return (
    <div className="mt-5 border border-line/70 bg-abyss/40" data-testid="evidence-meter">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5 text-left transition-colors hover:bg-cyan/[0.03]">
        <span className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-2">
          <ShieldCheck className="h-3.5 w-3.5 text-cyan" aria-hidden /> Evidence meter
        </span>
        <span className="relative h-1 w-28 overflow-hidden bg-line" aria-hidden>
          <span className="absolute inset-y-0 left-0 bg-cyan" style={{ width: `${pct}%` }} />
        </span>
        <span className="font-mono text-[10px] text-ink-2" data-testid="evidence-summary">
          {backed}/{claims.length} statements backed by your documents
          {counts.STRONG ? ` · ${counts.STRONG} strong` : ''}
          {counts.UNSUPPORTED ? ` · ${counts.UNSUPPORTED} not in sources` : ''}
        </span>
        <ChevronDown className={`ml-auto h-3.5 w-3.5 text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ul initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: EASE }} className="divide-y divide-line/50 overflow-hidden border-t border-line/60">
            {claims.map((c, i) => {
              const st = STRENGTH[c.strength];
              return (
                <li key={i} className="flex flex-col gap-1.5 px-3 py-2.5 sm:flex-row sm:items-start sm:gap-3" data-testid="evidence-claim">
                  <span className={`inline-flex shrink-0 items-center gap-1.5 border px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.1em] ${st.cls}`}>
                    <span className="relative h-1 w-6 bg-line" aria-hidden>
                      <span className="absolute inset-y-0 left-0 bg-current" style={{ width: `${st.bar * 100}%` }} />
                    </span>
                    {st.label}
                  </span>
                  <span className="min-w-0 flex-1 text-[13px] leading-relaxed text-ink-2">{c.text}</span>
                  <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-ink-3">
                    {c.documents > 0 ? `${c.documents} doc${c.documents > 1 ? 's' : ''} · ${c.pages} page${c.pages > 1 ? 's' : ''}` : 'no source'}
                    {c.supporting.slice(0, 5).map((n) => (
                      <button key={n} type="button" onClick={() => onCite(n)}
                        className="inline-flex h-4 min-w-4 items-center justify-center border border-cyan/40 px-0.5 text-cyan hover:bg-cyan/10"
                        aria-label={`Show source ${n}`}>{n}</button>
                    ))}
                  </span>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Renders the small Markdown subset the model uses (paragraphs, lists, headings, bold, code) plus [n] citations. */
export function AnswerMarkdown({ text, sourceCount, onCite }: { text: string; sourceCount: number; onCite: (n: number) => void }) {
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
