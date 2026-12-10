import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Brain, Check, CircleAlert, FileText, LoaderCircle, PenLine, Search, Sparkles } from 'lucide-react';
import { getResearch, startResearch, type ResearchJob, type ResearchStep } from '../../services/insightsService';
import { ErrorNotice } from '../ui/ErrorNotice';
import { AnswerMarkdown } from '../search/AnswerPanel';
import { Panel, SourceLink } from './InsightBits';
import { useVault } from '../../services/vault';

const EXAMPLES = ['Prepare me for the DBMS viva', 'Explain multithreading in Java for my exam', 'Summarise everything about normalization'];
const JOB_KEY = 'nexus.research.last';

const ICON: Record<ResearchStep['kind'], typeof Search> = {
  start: Sparkles,
  plan: Brain,
  search: Search,
  reflect: Brain,
  write: PenLine,
  done: Check,
  error: CircleAlert,
};

/** Research agent: give it a goal; it plans, searches your notes, finds gaps, searches again and writes a cited report. */
export function ResearchTool() {
  const vault = useVault();
  const [goal, setGoal] = useState('');
  const [job, setJob] = useState<ResearchJob | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [starting, setStarting] = useState(false);
  const [focus, setFocus] = useState<number | null>(null);
  const timer = useRef<number | null>(null);

  const poll = (id: string) => {
    const ctrl = new AbortController();
    getResearch(id, ctrl.signal)
      .then((j) => {
        setJob(j);
        if (j.status === 'RUNNING') timer.current = window.setTimeout(() => poll(id), 1200);
      })
      .catch((e) => {
        try {
          sessionStorage.removeItem(JOB_KEY);
        } catch {
          /* ignore */
        }
        setError(e);
      });
  };

  useEffect(() => {
    let last: string | null = null;
    try {
      last = sessionStorage.getItem(JOB_KEY);
    } catch {
      /* ignore */
    }
    if (last) poll(last);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (e?: FormEvent, override?: string) => {
    e?.preventDefault();
    const g = (override ?? goal).trim();
    if (!g) return;
    if (timer.current) window.clearTimeout(timer.current);
    setStarting(true);
    setError(null);
    setJob(null);
    setFocus(null);
    try {
      const j = await startResearch(g);
      setJob(j);
      try {
        sessionStorage.setItem(JOB_KEY, j.id);
      } catch {
        /* ignore */
      }
      timer.current = window.setTimeout(() => poll(j.id), 900);
    } catch (err) {
      setError(err);
    } finally {
      setStarting(false);
    }
  };

  const running = starting || job?.status === 'RUNNING';
  const cite = (n: number) => {
    setFocus(n);
    document.getElementById(`research-src-${n}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div data-testid="research-tool">
      {vault.privateMode && (
        <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.14em] text-amber">Private mode is on — the research agent needs AI. Turn private mode off to use it.</p>
      )}
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row">
        <input
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          maxLength={300}
          placeholder='Give it a goal, e.g. "prepare me for the DBMS viva"'
          className="flex-1 border border-line/70 bg-transparent px-4 py-3 text-sm text-ink placeholder:text-ink-3 focus:border-cyan/60 focus:outline-none"
          data-testid="research-goal"
        />
        <button type="submit" disabled={running || !goal.trim()} className="result-action !w-auto !px-5" data-testid="research-start">
          {running ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />}
          {running ? 'Researching…' : 'Start research'}
        </button>
      </form>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {EXAMPLES.map((x) => (
          <button
            key={x}
            type="button"
            disabled={running}
            onClick={() => {
              setGoal(x);
              void submit(undefined, x);
            }}
            className="border border-line/70 px-2 py-1 text-xs text-ink-2 hover:border-line-strong hover:text-ink"
          >
            {x}
          </button>
        ))}
      </div>

      {error != null && (
        <div className="mt-6">
          <ErrorNotice error={error} />
        </div>
      )}

      {job && (
        <Panel testId="research-steps">
          <p className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">Agent log · {job.goal}</p>
          <ol className="mt-3 space-y-2">
            <AnimatePresence initial={false}>
              {job.steps.map((s, i) => {
                const Icon = ICON[s.kind] ?? Sparkles;
                const last = i === job.steps.length - 1 && job.status === 'RUNNING';
                return (
                  <motion.li
                    key={`${i}-${s.at}`}
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: 1, x: 0 }}
                    className={`flex items-start gap-2.5 text-sm ${s.kind === 'error' ? 'text-red-300' : 'text-ink-2'}`}
                    data-testid="research-step"
                  >
                    {last ? (
                      <LoaderCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-cyan" aria-hidden />
                    ) : (
                      <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${s.kind === 'done' ? 'text-emerald-300' : 'text-cyan/80'}`} aria-hidden />
                    )}
                    <span className="break-words">{s.text}</span>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ol>
        </Panel>
      )}

      {job?.status === 'DONE' && job.report && (
        <Panel testId="research-report">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-display text-lg font-semibold text-ice">{job.title || job.goal}</h3>
            <span className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3">
              {job.cited.length} of {job.sources.length} pages cited{job.model ? ` · ${job.model}` : ''}
            </span>
          </div>
          <div className="type-snippet mt-4 leading-relaxed text-ink">
            <AnswerMarkdown text={job.report} sourceCount={job.sources.length} onCite={cite} />
          </div>
          {job.sources.length > 0 && (
            <div className="mt-8 border-t border-line/60 pt-5">
              <p className="flex items-center gap-2 font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-3">
                <FileText className="h-3 w-3" aria-hidden /> Sources — pages from your documents
              </p>
              <ol className="mt-3 space-y-3">
                {job.sources.map((s) => (
                  <li
                    key={s.n}
                    id={`research-src-${s.n}`}
                    className={`border px-3 py-2.5 transition-colors ${focus === s.n ? 'border-cyan/60 bg-cyan/[0.06]' : 'border-line/50'} ${job.cited.includes(s.n) ? '' : 'opacity-60'}`}
                    data-testid="research-source"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[10px] text-cyan">[{s.n}]</span>
                      <SourceLink source={s} />
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-ink-2">{s.passage}</p>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
