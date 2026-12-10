import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronLeft, ChevronRight, ExternalLink, History, LoaderCircle, Quote, ShieldCheck, Sparkles } from 'lucide-react';
import { getTimeline, startTimeline, type TimelineEvent, type TimelineJob } from '../../services/insightsService';
import { ErrorNotice } from '../ui/ErrorNotice';
import { useVault } from '../../services/vault';

const ERA_COLORS = ['#00d9f5', '#7c9cff', '#c3a6ff', '#ff7ab2', '#f5b971', '#5fe0a8'];
const STANCE_LABEL: Record<number, string> = { [-2]: 'Rejected', [-1]: 'Skeptical', 0: 'Neutral', 1: 'Positive', 2: 'Enthusiastic' };

/**
 * Idea Evolution Timeline: how a concept, company or theory changed year by year, each moment linked to the
 * page it comes from. With `topic` set it builds that topic straight away (used on the results page).
 */
export function TimelineTool({ topic: initialTopic, compact = false }: { topic?: string; compact?: boolean }) {
  const vault = useVault();
  const [topic, setTopic] = useState(initialTopic ?? '');
  const [job, setJob] = useState<TimelineJob | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [starting, setStarting] = useState(false);
  const timer = useRef<number | null>(null);

  const poll = useCallback((id: string) => {
    getTimeline(id)
      .then((j) => {
        setJob(j);
        if (j.status === 'RUNNING') timer.current = window.setTimeout(() => poll(id), 1500);
      })
      .catch((e) => setError(e));
  }, []);

  const build = useCallback(
    async (t: string) => {
      const value = t.trim();
      if (!value) return;
      if (timer.current) window.clearTimeout(timer.current);
      setStarting(true);
      setError(null);
      setJob(null);
      try {
        const j = await startTimeline(value);
        setJob(j);
        if (j.status === 'RUNNING') timer.current = window.setTimeout(() => poll(j.id), 1200);
      } catch (e) {
        setError(e);
      } finally {
        setStarting(false);
      }
    },
    [poll],
  );

  useEffect(() => {
    if (initialTopic) void build(initialTopic);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [initialTopic, build]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void build(topic);
  };

  const running = starting || job?.status === 'RUNNING';

  return (
    <div data-testid="timeline-tool">
      {vault.privateMode && (
        <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.14em] text-amber">Private mode is on — the timeline searches the web with AI. Turn private mode off to use it.</p>
      )}
      {!initialTopic && (
        <>
          <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row">
            <input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              maxLength={120}
              placeholder="A concept, company or theory — e.g. artificial intelligence, Tesla, plate tectonics"
              className="flex-1 border border-line/70 bg-transparent px-4 py-3 text-sm text-ink placeholder:text-ink-3 focus:border-cyan/60 focus:outline-none"
              data-testid="timeline-topic"
            />
            <button type="submit" disabled={running || !topic.trim()} className="result-action !w-auto !px-5" data-testid="timeline-start">
              {running ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <History className="h-3.5 w-3.5" aria-hidden />}
              {running ? 'Tracing history…' : 'Build timeline'}
            </button>
          </form>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {['Artificial intelligence', 'Relational databases', 'Electric cars', 'Theory of evolution'].map((x) => (
              <button
                key={x}
                type="button"
                disabled={running}
                onClick={() => {
                  setTopic(x);
                  void build(x);
                }}
                className="border border-line/70 px-2 py-1 text-xs text-ink-2 hover:border-line-strong hover:text-ink"
              >
                {x}
              </button>
            ))}
          </div>
        </>
      )}

      {error != null && (
        <div className="mt-6">
          <ErrorNotice error={error} />
        </div>
      )}

      {job && job.status !== 'DONE' && (
        <div className={`${initialTopic ? '' : 'mt-6'} space-y-1.5`} data-testid="timeline-steps">
          {job.steps.slice(-5).map((s, i, arr) => (
            <p key={`${s.at}-${i}`} className={`flex items-start gap-2 text-[13px] ${s.kind === 'error' ? 'text-signal' : 'text-ink-2'}`}>
              {s.kind === 'error' ? null : i === arr.length - 1 && job.status === 'RUNNING' ? (
                <LoaderCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-cyan" aria-hidden />
              ) : (
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300/80" aria-hidden />
              )}
              <span>{s.text}</span>
            </p>
          ))}
          {job.status === 'RUNNING' && job.events.length > 0 && <TimelineView job={job} compact={compact} />}
        </div>
      )}

      {job?.status === 'DONE' && <TimelineView job={job} compact={compact} />}
    </div>
  );
}

/* ------------------------------------------------------------------ the interactive timeline */

function TimelineView({ job, compact }: { job: TimelineJob; compact: boolean }) {
  const events = job.events;
  const [selected, setSelected] = useState<string | null>(null);
  const current = events.find((e) => e.id === selected) ?? null;
  const index = current ? events.indexOf(current) : -1;

  const min = Math.min(...events.map((e) => e.year), ...job.eras.map((e) => e.from));
  const max = Math.max(...events.map((e) => e.year), ...job.eras.map((e) => e.to));
  const span = Math.max(1, max - min);
  const x = (year: number) => ((year - min) / span) * 100;

  // Events in the same or nearby years go on separate lanes so no dot hides another.
  const lanes = useMemo(() => {
    const out = new Map<string, number>();
    const lastInLane: number[] = [];
    for (const e of events) {
      let lane = 0;
      while (lastInLane[lane] !== undefined && x(e.year) - lastInLane[lane] < 3.2) lane++;
      lastInLane[lane] = x(e.year);
      out.set(e.id, Math.min(lane, 3));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, min, span]);

  const step = (d: number) => {
    if (!events.length) return;
    const next = index < 0 ? 0 : Math.min(events.length - 1, Math.max(0, index + d));
    setSelected(events[next].id);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!selected) return;
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'ArrowLeft') step(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const ticks = useMemo(() => {
    const rough = span / 6;
    const unit = [1, 2, 5, 10, 20, 25, 50, 100].find((u) => u >= rough) ?? 100;
    const out: number[] = [];
    for (let y = Math.ceil(min / unit) * unit; y <= max; y += unit) out.push(y);
    return out;
  }, [min, max, span]);

  if (!events.length) return null;
  const turning = new Set(job.turningPoints);

  return (
    <motion.section initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={`${compact ? 'mt-2' : 'mt-8'} border border-line/60 bg-black/20 p-4 md:p-6`} data-testid="timeline-view">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-ice">
          <History className="h-4 w-4 text-cyan" aria-hidden /> How “{job.topic}” evolved
        </h3>
        <span className="flex items-center gap-1.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-emerald-300/90">
          <ShieldCheck className="h-3 w-3" aria-hidden /> {events.length} moments, each quoted from its source
          {job.removed > 0 ? ` · ${job.removed} unverifiable removed` : ''}
        </span>
      </div>
      {job.arc && <p className="type-snippet mt-3 max-w-4xl text-ink">{job.arc}</p>}

      {/* Tone over time */}
      <ToneChart events={events} x={x} turning={turning} onPick={setSelected} selected={selected} />

      {/* Era bands + events */}
      <div className="relative mt-2 overflow-x-auto pb-2">
        <div className="relative min-w-[640px] px-3">
          <div className="relative h-7">
            {job.eras.map((era, i) => (
              <div
                key={era.label + era.from}
                className="absolute top-0 flex h-6 items-center overflow-hidden border-l px-1.5 font-mono text-[9px] uppercase tracking-[0.12em]"
                style={{
                  left: `${x(era.from)}%`,
                  width: `${Math.max(2, x(era.to) - x(era.from))}%`,
                  borderColor: ERA_COLORS[i % ERA_COLORS.length],
                  background: `${ERA_COLORS[i % ERA_COLORS.length]}14`,
                  color: ERA_COLORS[i % ERA_COLORS.length],
                }}
                title={`${era.label} (${era.from}–${era.to})${era.summary ? ` — ${era.summary}` : ''}`}
              >
                <span className="truncate">{era.label}</span>
              </div>
            ))}
          </div>
          <div className="relative h-[66px]">
            <div className="absolute inset-x-0 top-3 h-px bg-gradient-to-r from-cyan/10 via-cyan/50 to-cyan/10" />
            {events.map((e, i) => {
              const color = ERA_COLORS[e.era % ERA_COLORS.length];
              const on = e.id === selected;
              const big = turning.has(e.year);
              return (
                <motion.button
                  key={e.id}
                  type="button"
                  initial={{ opacity: 0, scale: 0.4 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: Math.min(i * 0.04, 0.8) }}
                  onClick={() => setSelected(on ? null : e.id)}
                  className="group absolute -translate-x-1/2"
                  style={{ left: `${x(e.year)}%`, top: `${(lanes.get(e.id) ?? 0) * 18}px` }}
                  aria-label={`${e.year}: ${e.title}`}
                  aria-pressed={on}
                  data-testid="timeline-dot"
                >
                  <span
                    className={`block rounded-full border-2 transition-transform group-hover:scale-125 ${big ? 'h-[18px] w-[18px]' : 'h-3 w-3'} ${on ? 'scale-125' : ''}`}
                    style={{ borderColor: color, background: on ? color : '#05080b', boxShadow: big || on ? `0 0 14px ${color}` : undefined }}
                  />
                  <span className={`pointer-events-none absolute left-1/2 top-5 -translate-x-1/2 whitespace-nowrap font-mono text-[9.5px] ${on ? 'text-ice' : 'text-ink-3 group-hover:text-ink'}`}>
                    {e.year}
                  </span>
                </motion.button>
              );
            })}
          </div>
          <div className="relative h-5 border-t border-line/40">
            {ticks.map((t) => (
              <span key={t} className="absolute top-1 -translate-x-1/2 font-mono text-[9px] text-ink-3" style={{ left: `${x(t)}%` }}>
                {t}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Selected moment */}
      <AnimatePresence mode="wait">
        {current ? (
          <motion.div key={current.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-4 border border-cyan/30 bg-cyan/[0.04] p-4" data-testid="timeline-detail">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-display text-2xl font-semibold text-cyan">{current.year}</span>
              <span className="font-display text-base font-semibold text-ice">{current.title}</span>
              {turning.has(current.year) && (
                <span className="flex items-center gap-1 border border-amber/50 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-amber">
                  <Sparkles className="h-2.5 w-2.5" aria-hidden /> Turning point
                </span>
              )}
              <span className="ml-auto flex items-center gap-1">
                <button type="button" onClick={() => step(-1)} disabled={index <= 0} className="border border-line/60 p-1 text-ink-2 hover:text-cyan disabled:opacity-30" aria-label="Previous moment">
                  <ChevronLeft className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" onClick={() => step(1)} disabled={index >= events.length - 1} className="border border-line/60 p-1 text-ink-2 hover:text-cyan disabled:opacity-30" aria-label="Next moment">
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </button>
              </span>
            </div>
            <p className="mt-2 text-[14px] leading-relaxed text-ink">{current.what}</p>
            {current.shift && (
              <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-cyan/90">How thinking shifted · </span>
                {current.shift}
              </p>
            )}
            <blockquote className="mt-3 flex gap-2 border-l-2 border-emerald-400/50 pl-3 text-[13px] italic leading-relaxed text-ink-2">
              <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300/80" aria-hidden />“{current.quote}”
            </blockquote>
            <a href={current.source.url} target="_blank" rel="noopener noreferrer nofollow" className="mt-3 inline-flex max-w-full items-center gap-1.5 text-[12.5px] text-cyan underline decoration-cyan/40 underline-offset-2 hover:decoration-cyan" data-testid="timeline-source">
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
              <span className="truncate">{current.source.title || current.source.site}</span>
              <span className="shrink-0 text-ink-3">· {current.source.site}</span>
            </a>
            <p className="mt-1 font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-3">Tone at the time: {STANCE_LABEL[current.stance] ?? 'Neutral'} (AI reading of the source)</p>
          </motion.div>
        ) : (
          <p key="hint" className="mt-4 text-[12.5px] text-ink-3">Tap a dot to see what happened, how thinking shifted, and the source it comes from. Use ← → to move through time.</p>
        )}
      </AnimatePresence>

      {/* Eras as a readable list (also the mobile view) */}
      <ol className="mt-6 space-y-4">
        {job.eras.map((era, i) => {
          const list = events.filter((e) => e.era === i);
          const color = ERA_COLORS[i % ERA_COLORS.length];
          return (
            <li key={era.label + era.from} className="border-l-2 pl-4" style={{ borderColor: color }} data-testid="timeline-era">
              <p className="font-mono text-[10px] uppercase tracking-[0.16em]" style={{ color }}>
                {era.label} · {era.from}–{era.to}
              </p>
              {era.summary && <p className="mt-1 text-[13.5px] leading-relaxed text-ink">{era.summary}</p>}
              {list.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {list.map((e) => (
                    <li key={e.id}>
                      <button type="button" onClick={() => setSelected(e.id)} className={`text-left text-[13px] hover:text-cyan ${e.id === selected ? 'text-cyan' : 'text-ink-2'}`}>
                        <span className="font-mono text-[11px] text-ink-3">{e.year}</span> — {e.title}
                        <span className="ml-1 font-mono text-[10px] text-ink-3">[{e.source.site}]</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-[12px] text-ink-3">No verified moments found for this era.</p>
              )}
            </li>
          );
        })}
      </ol>
    </motion.section>
  );
}

function ToneChart({
  events,
  x,
  turning,
  onPick,
  selected,
}: {
  events: TimelineEvent[];
  x: (year: number) => number;
  turning: Set<number>;
  onPick: (id: string) => void;
  selected: string | null;
}) {
  if (events.length < 2) return null;
  const H = 70;
  const y = (s: number) => 8 + ((2 - s) / 4) * (H - 16);
  const pts = events.map((e) => `${x(e.year) * 10},${y(e.stance)}`).join(' ');
  return (
    <div className="mt-5 overflow-x-auto" data-testid="timeline-tone">
      <div className="relative min-w-[640px] px-3">
        <p className="mb-1 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-3">Tone over time · enthusiastic ↑ skeptical ↓ (AI reading of the cited sources)</p>
        <svg viewBox={`0 0 1000 ${H}`} preserveAspectRatio="none" className="h-[70px] w-full overflow-visible">
          <line x1="0" x2="1000" y1={y(0)} y2={y(0)} stroke="rgb(0 217 245 / 0.15)" strokeDasharray="4 6" vectorEffect="non-scaling-stroke" />
          <polyline points={pts} fill="none" stroke="#00d9f5" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" opacity="0.85" />
        </svg>
        <div className="pointer-events-none absolute inset-x-3 bottom-0 h-[70px]">
          {events.map((e) => {
            const big = turning.has(e.year) || e.id === selected;
            return (
              <button
                key={e.id}
                type="button"
                onClick={() => onPick(e.id)}
                title={`${e.year}: ${e.title} — ${STANCE_LABEL[e.stance] ?? 'Neutral'}`}
                className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition-transform hover:scale-125"
                style={{
                  left: `${x(e.year)}%`,
                  top: `${y(e.stance)}px`,
                  width: big ? 11 : 8,
                  height: big ? 11 : 8,
                  borderColor: e.stance < 0 ? '#ff7ab2' : '#00d9f5',
                  background: e.id === selected ? '#00d9f5' : '#05080b',
                }}
                aria-label={`${e.year} tone: ${STANCE_LABEL[e.stance] ?? 'Neutral'}`}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
