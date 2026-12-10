import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { BookOpenCheck, Check, ExternalLink, GitCompareArrows, LoaderCircle, Scale, Sparkles, X } from 'lucide-react';
import type { DocumentSummary } from '../types/api';
import { listDocuments, openDocument } from '../services/documentService';
import { isAbortError } from '../services/api';
import {
  compareDocuments,
  findContradictions,
  makeQuiz,
  type CompareResponse,
  type ContradictionResponse,
  type Point,
  type QuizResponse,
  type SourceRef,
} from '../services/insightsService';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { HudFrame } from '../components/ui/HudFrame';
import { useVault } from '../services/vault';

type Tab = 'quiz' | 'compare' | 'contradictions';

const TABS: { id: Tab; label: string; icon: typeof Sparkles; blurb: string }[] = [
  { id: 'quiz', label: 'Quiz me', icon: BookOpenCheck, blurb: 'Exam questions written from your documents. Every answer links to the page that proves it.' },
  { id: 'compare', label: 'Compare two documents', icon: GitCompareArrows, blurb: 'How two documents treat a topic: what both say, what only one covers, and where they differ.' },
  { id: 'contradictions', label: 'Contradiction finder', icon: Scale, blurb: 'Finds statements in different documents that conflict with each other, with both pages side by side.' },
];

/** NEXUS Insights: study and analysis tools grounded in the user's own documents. */
export function InsightsPage() {
  const [tab, setTab] = useState<Tab>('quiz');
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  const [docsError, setDocsError] = useState<unknown>(null);
  const vault = useVault();

  useEffect(() => {
    const ctrl = new AbortController();
    listDocuments(ctrl.signal)
      .then((d) => setDocs(d.filter((x) => x.status === 'INDEXED')))
      .catch((e) => !isAbortError(e) && setDocsError(e));
    return () => ctrl.abort();
  }, []);

  const active = TABS.find((t) => t.id === tab)!;
  return (
    <div className="relative z-10 mx-auto w-full max-w-[1100px] px-4 pb-24 pt-10 md:px-8" data-testid="insights">
      <PageHeader
        eyebrow="Insights // study and analysis"
        title="Insights"
        description="Tools no other search engine has: quiz yourself, compare documents and catch contradictions — every result points to the exact page in your documents."
      />

      <div className="mt-8 grid grid-cols-1 gap-2 sm:grid-cols-3" role="tablist" aria-label="Insight tools">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            data-testid={`insights-tab-${t.id}`}
            className={`flex items-center gap-3 border px-4 py-3 text-left transition-colors ${
              tab === t.id ? 'border-cyan/60 bg-cyan/[0.06] text-ink' : 'border-line/70 text-ink-2 hover:border-line-strong hover:text-ink'
            }`}
          >
            <t.icon className={`h-4 w-4 shrink-0 ${tab === t.id ? 'text-cyan' : 'text-ink-3'}`} aria-hidden />
            <span className="font-mono text-[10.5px] uppercase tracking-[0.16em]">{t.label}</span>
          </button>
        ))}
      </div>
      <p className="type-snippet mt-4">{active.blurb}</p>
      {vault.privateMode && (
        <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.14em] text-amber">
          Private mode is on — quizzes are fill-in-the-blank from your own sentences and comparisons use key terms; the contradiction finder needs AI.
        </p>
      )}

      {docsError ? (
        <div className="mt-6"><ErrorNotice error={docsError} /></div>
      ) : docs && docs.length === 0 ? (
        <p className="mt-8 border border-line/70 px-4 py-6 text-sm text-ink-2">Upload documents first (Documents page), then come back.</p>
      ) : (
        <div className="mt-6">
          {tab === 'quiz' && <QuizTool docs={docs ?? []} />}
          {tab === 'compare' && <CompareTool docs={docs ?? []} />}
          {tab === 'contradictions' && <ContradictionTool docs={docs ?? []} />}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ shared bits */

function DocPicker({ docs, selected, onChange, label }: { docs: DocumentSummary[]; selected: number[]; onChange: (ids: number[]) => void; label: string }) {
  return (
    <div>
      <p className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">{label}</p>
      <div className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto scrollbar-thin">
        {docs.map((d) => {
          const on = selected.includes(d.id);
          return (
            <button
              key={d.id}
              type="button"
              onClick={() => onChange(on ? selected.filter((x) => x !== d.id) : [...selected, d.id])}
              aria-pressed={on}
              className={`border px-2 py-1 text-xs transition-colors ${on ? 'border-cyan/60 bg-cyan/10 text-ink' : 'border-line/70 text-ink-2 hover:border-line-strong'}`}
            >
              {d.title}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SourceLink({ source, prefix }: { source: SourceRef; prefix?: string }) {
  return (
    <button
      type="button"
      onClick={() => void openDocument(source.documentId, source.page ?? undefined).catch(() => undefined)}
      className="result-action !w-auto max-w-full !px-3 whitespace-nowrap"
      title={source.filename}
      data-testid="insight-source"
    >
      <ExternalLink className="h-3 w-3" aria-hidden />
      {prefix}
      {source.title}
      {source.page != null ? ` · p. ${source.page}` : ''}
    </button>
  );
}

function Refs({ ids, sources }: { ids: number[]; sources: SourceRef[] }) {
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5">
      {ids.map((n) => sources[n - 1]).filter(Boolean).map((s) => <SourceLink key={s.n} source={s} />)}
    </span>
  );
}

function Busy({ text }: { text: string }) {
  return (
    <p className="mt-6 flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-cyan/80">
      <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> {text}
    </p>
  );
}

function Panel({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className="mt-6" data-testid={testId}>
      <HudFrame className="panel border-cyan/20 p-5 md:p-6">{children}</HudFrame>
    </motion.div>
  );
}

/* ------------------------------------------------------------------ Quiz me */

function QuizTool({ docs }: { docs: DocumentSummary[] }) {
  const [topic, setTopic] = useState('');
  const [count, setCount] = useState(5);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [quiz, setQuiz] = useState<QuizResponse | null>(null);
  const [picked, setPicked] = useState<Record<number, number>>({});

  const run = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setQuiz(null);
    setPicked({});
    try {
      setQuiz(await makeQuiz({ topic: topic.trim() || undefined, count, documentIds: selected.length ? selected : undefined }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const answered = Object.keys(picked).length;
  const correct = quiz ? quiz.questions.filter((q, i) => picked[i] === q.answer).length : 0;

  return (
    <div>
      <form onSubmit={run} className="grid gap-4 border border-line/70 p-4 md:grid-cols-[1fr_auto_auto] md:items-end">
        <label className="block">
          <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Topic (optional)</span>
          <input className="field mt-2 w-full" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. normalization, threads, exception handling" maxLength={200} data-testid="quiz-topic" />
        </label>
        <label className="block">
          <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Questions</span>
          <select className="field mt-2 block" value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {[3, 5, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <button className="btn btn-primary" disabled={busy} data-testid="quiz-generate">
          {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />} Make my quiz
        </button>
        <div className="md:col-span-3">
          <DocPicker docs={docs} selected={selected} onChange={setSelected} label="From these documents (none selected = all)" />
        </div>
      </form>

      {busy && <Busy text="Reading your documents and writing questions…" />}
      {!!error && <div className="mt-6"><ErrorNotice error={error} /></div>}
      {quiz && quiz.questions.length === 0 && <p className="mt-6 text-sm text-ink-2">Couldn't make questions from that selection — try another topic or more documents.</p>}

      {quiz && quiz.questions.length > 0 && (
        <Panel testId="quiz-result">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="label !text-cyan">{quiz.questions.length} questions · {quiz.model}</p>
            <p className="font-mono text-[11px] text-ink" data-testid="quiz-score">Score {correct} / {answered}{answered < quiz.questions.length ? ` (${quiz.questions.length - answered} left)` : ''}</p>
          </div>
          <ol className="mt-5 space-y-5">
            {quiz.questions.map((q, i) => {
              const choice = picked[i];
              const done = choice !== undefined;
              return (
                <li key={i} className="border-t border-line/60 pt-4" data-testid="quiz-question">
                  <p className="text-[15px] leading-relaxed text-ink"><span className="mr-2 font-mono text-cyan">{i + 1}.</span>{q.question}</p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {q.options.map((o, k) => {
                      const isRight = k === q.answer;
                      const cls = !done ? 'border-line/70 hover:border-cyan/50 text-ink-2'
                        : isRight ? 'border-cyan/70 bg-cyan/10 text-ink'
                        : k === choice ? 'border-signal/60 bg-signal/10 text-ink' : 'border-line/50 text-ink-3';
                      return (
                        <button key={k} type="button" disabled={done} onClick={() => setPicked((p) => ({ ...p, [i]: k }))}
                          className={`flex items-start gap-2 border px-3 py-2 text-left text-sm transition-colors ${cls}`} data-testid="quiz-option">
                          <span className="font-mono text-[11px] text-ink-3">{String.fromCharCode(65 + k)}</span>
                          <span className="flex-1">{o}</span>
                          {done && isRight && <Check className="h-4 w-4 text-cyan" aria-hidden />}
                          {done && !isRight && k === choice && <X className="h-4 w-4 text-signal" aria-hidden />}
                        </button>
                      );
                    })}
                  </div>
                  <AnimatePresence>
                    {done && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="overflow-hidden">
                        <p className={`mt-3 text-sm ${choice === q.answer ? 'text-cyan' : 'text-[#ff8aa0]'}`}>
                          {choice === q.answer ? 'Correct.' : `Not quite — the answer is ${String.fromCharCode(65 + q.answer)}.`} <span className="text-ink-2">{q.explanation}</span>
                        </p>
                        <blockquote className="mt-2 border-l-2 border-cyan/40 pl-3 text-[13px] italic text-ink-2">“{q.quote}”</blockquote>
                        <div className="mt-2"><SourceLink source={q.source} prefix="Proof: " /></div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </li>
              );
            })}
          </ol>
        </Panel>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Compare two documents */

function CompareTool({ docs }: { docs: DocumentSummary[] }) {
  const [a, setA] = useState<number | ''>(docs[0]?.id ?? '');
  const [b, setB] = useState<number | ''>(docs[1]?.id ?? '');
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<CompareResponse | null>(null);

  useEffect(() => {
    if (a === '' && docs[0]) setA(docs[0].id);
    if (b === '' && docs[1]) setB(docs[1].id);
  }, [docs, a, b]);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (a === '' || b === '') return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await compareDocuments({ documentA: a, documentB: b, topic: topic.trim() || undefined }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const column = (title: string, points: Point[], testId: string) => (
    <div className="border border-line/70 p-4" data-testid={testId}>
      <p className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-cyan">{title}</p>
      {points.length === 0 ? <p className="mt-3 text-sm text-ink-3">Nothing found.</p> : (
        <ul className="mt-3 space-y-3">
          {points.map((p, i) => (
            <li key={i} className="text-sm leading-relaxed text-ink-2">{p.text}{result && <Refs ids={p.sources} sources={result.sources} />}</li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div>
      <form onSubmit={run} className="grid gap-4 border border-line/70 p-4 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
        {[['Document A', a, setA], ['Document B', b, setB]].map(([label, value, set]) => (
          <label key={label as string} className="block">
            <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">{label as string}</span>
            <select className="field mt-2 block w-full" value={value as number | ''}
              onChange={(e) => (set as (v: number) => void)(Number(e.target.value))} data-testid={`compare-${(label as string).slice(-1).toLowerCase()}`}>
              {docs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
          </label>
        ))}
        <label className="block">
          <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Topic (optional)</span>
          <input className="field mt-2 w-full" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. inheritance" maxLength={200} />
        </label>
        <button className="btn btn-primary" disabled={busy || a === '' || b === '' || a === b} data-testid="compare-run">
          {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <GitCompareArrows className="h-3.5 w-3.5" aria-hidden />} Compare
        </button>
      </form>
      {a !== '' && a === b && <p className="mt-2 text-xs text-amber">Pick two different documents.</p>}
      {busy && <Busy text="Reading both documents side by side…" />}
      {!!error && <div className="mt-6"><ErrorNotice error={error} /></div>}

      {result && (
        <Panel testId="compare-result">
          <p className="label !text-cyan">{result.titleA} vs {result.titleB}{result.topic ? ` · ${result.topic}` : ''}</p>
          {result.summary && <p className="mt-3 text-[15px] leading-relaxed text-ink">{result.summary}</p>}
          <div className="mt-5 grid gap-3 md:grid-cols-3">
            {column('Both say', result.both, 'compare-both')}
            {column(`Only ${result.titleA}`, result.onlyA, 'compare-only-a')}
            {column(`Only ${result.titleB}`, result.onlyB, 'compare-only-b')}
          </div>
          {result.differences.length > 0 && (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm" data-testid="compare-differences">
                <thead>
                  <tr className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3">
                    <th className="border-b border-line/70 py-2 pr-3">Aspect</th>
                    <th className="border-b border-line/70 py-2 pr-3">{result.titleA}</th>
                    <th className="border-b border-line/70 py-2">{result.titleB}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.differences.map((d, i) => (
                    <tr key={i} className="align-top">
                      <td className="border-b border-line/50 py-2.5 pr-3 font-mono text-[11px] text-cyan">{d.aspect}</td>
                      <td className="border-b border-line/50 py-2.5 pr-3 text-ink-2">{d.a}</td>
                      <td className="border-b border-line/50 py-2.5 text-ink-2">{d.b}<Refs ids={d.sources} sources={result.sources} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="type-micro mt-4">{result.model}</p>
        </Panel>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Contradiction finder */

const SEVERITY: Record<string, string> = {
  high: 'border-signal/60 text-[#ff8aa0]',
  medium: 'border-amber/60 text-amber',
  low: 'border-line-strong text-ink-2',
};

function ContradictionTool({ docs }: { docs: DocumentSummary[] }) {
  const [topic, setTopic] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<ContradictionResponse | null>(null);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await findContradictions({ topic: topic.trim(), documentIds: selected.length ? selected : undefined }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <form onSubmit={run} className="grid gap-4 border border-line/70 p-4 md:grid-cols-[1fr_auto] md:items-end">
        <label className="block">
          <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Topic to check</span>
          <input className="field mt-2 w-full" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. second normal form, deadlock conditions" maxLength={200} data-testid="contra-topic" />
        </label>
        <button className="btn btn-primary" disabled={busy || !topic.trim()} data-testid="contra-run">
          {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Scale className="h-3.5 w-3.5" aria-hidden />} Find contradictions
        </button>
        <div className="md:col-span-2">
          <DocPicker docs={docs} selected={selected} onChange={setSelected} label="Check these documents (none selected = all)" />
        </div>
      </form>
      {busy && <Busy text="Cross-checking what each document says…" />}
      {!!error && <div className="mt-6"><ErrorNotice error={error} /></div>}

      {result && (
        <Panel testId="contra-result">
          <p className="label !text-cyan">“{result.topic}” · {result.documentsChecked} document{result.documentsChecked === 1 ? '' : 's'} checked</p>
          {result.documentsChecked < 2 ? (
            <p className="mt-3 text-sm text-ink-2">Only one document mentions this topic, so there is nothing to compare it against.</p>
          ) : result.contradictions.length === 0 ? (
            <p className="mt-3 text-[15px] text-ink" data-testid="contra-none">No contradictions found — your documents agree on this topic.</p>
          ) : (
            <ul className="mt-4 space-y-4">
              {result.contradictions.map((c, i) => (
                <li key={i} className="border border-line/70 p-4" data-testid="contradiction">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`border px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.12em] ${SEVERITY[c.severity] ?? SEVERITY.medium}`}>{c.severity}</span>
                    <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink">{c.about}</span>
                  </div>
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    {[c.a, c.b].map((side, k) => (
                      <div key={k} className="border-l-2 border-cyan/40 pl-3">
                        <blockquote className="text-[13.5px] italic leading-relaxed text-ink-2">“{side.quote}”</blockquote>
                        <div className="mt-2"><SourceLink source={side.source} /></div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 text-sm text-ink">{c.explanation}</p>
                </li>
              ))}
            </ul>
          )}
          {result.agreements.length > 0 && (
            <div className="mt-5">
              <p className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Where they agree</p>
              <ul className="mt-2 space-y-2">
                {result.agreements.map((p, i) => <li key={i} className="text-sm text-ink-2">{p.text}<Refs ids={p.sources} sources={result.sources} /></li>)}
              </ul>
            </div>
          )}
          <p className="type-micro mt-4">Quotes are checked word-for-word against your documents before they are shown · {result.model}</p>
        </Panel>
      )}
    </div>
  );
}
