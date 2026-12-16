import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import type { HealthResponse } from '../../types/api';
import { getHealth } from '../../services/dashboardService';
import { describeError } from '../../services/api';

/**
 * Boot sequence shown once per page load, before the application is revealed.
 *
 * It is tied to the real backend: the final step only completes after GET /api/health
 * reports a usable engine. A failed or timed-out probe stops the animation and offers
 * a retry instead of spinning forever. Route changes never remount this component.
 */

const STEPS = [
  'INITIALIZING NEXUS',
  'LOADING DOCUMENT INDEX',
  'BUILDING SEARCH VOCABULARY',
  'INITIALIZING BM25 RANKING',
  'INITIALIZING TF-IDF RANKING',
  'CONNECTING TO SEARCH ENGINE',
  'RETRIEVAL CORE ONLINE',
] as const;

/** Boot sequence timing: about 1.5 s on every load, so each step can be read. */
const STEP_MS = 140;
const CONNECT_HOLD_MS = 260;
const COMPLETE_HOLD_MS = 380;
const BOOTED_KEY = 'nexus.booted';

/**
 * The backend runs on a free host that sleeps after ~15 minutes idle and needs 30-90 s to wake.
 * Each probe gets its own timeout and failed probes are retried until WAKE_DEADLINE_MS, so a
 * cold start shows a "waking up" note instead of an error.
 */
const PROBE_TIMEOUT_MS = 12000;
const PROBE_RETRY_GAP_MS = 2500;
const WAKE_DEADLINE_MS = 150000;
const EXIT_MS = 0.55;

/**
 * Colour tween (seconds) for the message currently being processed: cyan -> white.
 * Kept slightly inside each step hold so a message is fully white before the next starts.
 */
const FIRST_COLOR_TRANSITION_S = 0.12;
const STEP_COLOR_TRANSITION_S = 0.15;
/**
 * Fraction of the tween spent holding the exact start colour before easing to white.
 * This keeps #00E5FF on screen long enough to read as bright cyan (instead of the
 * light-blue midpoint it used to flash through on the very next frame).
 */
const COLOR_HOLD_FRACTION = 0.4;

type Phase = 'booting' | 'complete' | 'error';

export function NexusGlyph({ animated }: { animated: boolean }) {
  return (
    <motion.div
      className="mx-auto h-[23px] w-[23px]"
      style={{ filter: 'drop-shadow(0 0 6px rgb(0 217 245 / 0.28))' }}
      animate={
        animated
          ? {
              filter: [
                'drop-shadow(0 0 5px rgb(0 217 245 / 0.22))',
                'drop-shadow(0 0 10px rgb(0 217 245 / 0.42))',
                'drop-shadow(0 0 5px rgb(0 217 245 / 0.22))',
              ],
            }
          : undefined
      }
      transition={animated ? { repeat: Infinity, duration: 2.8, ease: 'easeInOut' } : undefined}
      aria-hidden
    >
      <svg viewBox="0 0 36 36" className="h-[23px] w-[23px]">
        {/* Two opposing strokes converge into an open, abstract N. */}
        <motion.path
          d="M8 9V27 M28 9V27"
          fill="none"
          stroke="#2ab8ff"
          strokeWidth="1.6"
          strokeLinecap="square"
          initial={animated ? { x: -12, opacity: 0 } : false}
          animate={{ x: 0, opacity: 1 }}
          transition={{ duration: 0.62, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
        />
        <motion.path
          d="M8 27 28 9"
          fill="none"
          stroke="#00d9f5"
          strokeWidth="1.6"
          strokeLinecap="square"
          initial={animated ? { x: 12, opacity: 0 } : false}
          animate={{ x: 0, opacity: 1 }}
          transition={{ duration: 0.62, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
        />

        {/* Cyan light pulse travelling through the centre of the connection. */}
        {animated && (
          <motion.circle
            r="1.7"
            fill="#d7fbff"
            style={{ filter: 'drop-shadow(0 0 4px #00d9f5)' }}
            initial={{ cx: 8, cy: 27, opacity: 0 }}
            animate={{ cx: [8, 18, 28], cy: [27, 18, 9], opacity: [0, 1, 0], r: [1.2, 2.1, 1.2] }}
            transition={{ duration: 0.5, delay: 0.56, ease: 'easeInOut', times: [0, 0.5, 1] }}
          />
        )}

        {/* Luminous central connection point; settles into a stable, subtly glowing node. */}
        <motion.circle
          cx="18"
          cy="18"
          r="3.4"
          fill="#00d9f5"
          initial={animated ? { scale: 0.4, opacity: 0 } : false}
          animate={
            animated
              ? { scale: [0.4, 1, 1.18, 1], opacity: [0, 0.16, 0.1, 0.16] }
              : { scale: 1, opacity: 0.16 }
          }
          transition={animated ? { duration: 0.6, delay: 0.95, ease: 'easeOut' } : undefined}
          style={{ transformOrigin: '18px 18px' }}
        />
        <motion.circle
          cx="18"
          cy="18"
          r="1.35"
          fill="#e8feff"
          initial={animated ? { scale: 0, opacity: 0 } : false}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.35, delay: animated ? 0.78 : 0, ease: 'easeOut' }}
          style={{ transformOrigin: '18px 18px' }}
        />
      </svg>
    </motion.div>
  );
}

export function BootScreen({ onReady }: { onReady: () => void }) {
  const reduce = useReducedMotion();
  const [visible, setVisible] = useState(true);
  const [phase, setPhase] = useState<Phase>('booting');
  const [stage, setStage] = useState(0);
  const [progress, setProgress] = useState(4);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [runId, setRunId] = useState(0);
  const [wakingSeconds, setWakingSeconds] = useState<number | null>(null);
  const startedRef = useRef(0);

  useEffect(() => {
    document.documentElement.classList.add('is-booting');
    return () => document.documentElement.classList.remove('is-booting');
  }, []);

  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    const timers: number[] = [];
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        timers.push(window.setTimeout(resolve, ms));
      });

    startedRef.current = Date.now();
    setPhase('booting');
    setStage(0);
    setProgress(4);
    setErrorText(null);
    setHealth(null);
    setWakingSeconds(null);

    const started = Date.now();
    let wakeTicker = 0;
    let timedOut = false;
    /** One health probe with its own timeout, chained to the effect's abort signal. */
    const probeOnce = async (): Promise<HealthResponse> => {
      const attempt = new AbortController();
      const onAbort = () => attempt.abort();
      ctrl.signal.addEventListener('abort', onAbort);
      const t = window.setTimeout(() => attempt.abort(), PROBE_TIMEOUT_MS);
      try {
        return await getHealth(attempt.signal);
      } finally {
        window.clearTimeout(t);
        ctrl.signal.removeEventListener('abort', onAbort);
      }
    };
    /** Retries until the backend answers or the wake deadline passes (cold starts on free hosting). */
    const probeUntilAwake = async (): Promise<HealthResponse> => {
      for (;;) {
        try {
          const value = await probeOnce();
          // A 503 with the database still starting is part of waking up too.
          if (value.status === 'DOWN' && Date.now() - started < WAKE_DEADLINE_MS) throw new Error('starting');
          return value;
        } catch (error) {
          if (cancelled) throw error;
          if (Date.now() - started >= WAKE_DEADLINE_MS) {
            timedOut = error instanceof DOMException && error.name === 'AbortError';
            throw error;
          }
          if (!wakeTicker) {
            setWakingSeconds(Math.round((Date.now() - started) / 1000));
            wakeTicker = window.setInterval(
              () => setWakingSeconds(Math.round((Date.now() - started) / 1000)),
              1000,
            );
          }
          await sleep(PROBE_RETRY_GAP_MS);
        }
      }
    };
    // Attach both handlers immediately so a rejection while the messages animate is never unhandled.
    // No internet: open straight away so the installed app can search the copy saved on this device.
    const startedOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const probe: Promise<{ ok: 'offline' } | { ok: true; value: HealthResponse } | { ok: false; error: unknown }> = startedOffline
      ? Promise.resolve({ ok: 'offline' as const })
      : probeUntilAwake().then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }),
        );

    const quick = false; // the full sequence plays on every load, refreshes included
    (async () => {
      for (let i = 0; i < STEPS.length - 1; i += 1) {
        if (cancelled) return;
        setStage(i);
        setProgress(4 + (i / STEPS.length) * 82);
        if (!quick) await sleep(STEP_MS);
      }
      if (cancelled) return;
      setStage(STEPS.length - 2);
      setProgress(88);

      const settled = await probe;
      window.clearInterval(wakeTicker);
      wakeTicker = 0;
      if (cancelled) return;
      setWakingSeconds(null);

      if (settled.ok === 'offline') {
        setStage(STEPS.length - 1);
        setProgress(100);
        if (!quick) await sleep(COMPLETE_HOLD_MS);
        if (cancelled) return;
        setPhase('complete');
        document.documentElement.classList.remove('is-booting');
        onReady();
        setVisible(false);
        return;
      }

      if (!settled.ok) {
        setPhase('error');
        setProgress(88);
        setErrorText(
          timedOut
            ? `CONNECTION TIMED OUT — the NEXUS backend did not wake up within ${WAKE_DEADLINE_MS / 1000} seconds.`
            : describeError(settled.error),
        );
        return;
      }

      const value = settled.value;
      if (value.status === 'DOWN' || value.database === 'DOWN' || value.index === 'ERROR') {
        setPhase('error');
        setProgress(88);
        setHealth(value);
        setErrorText(
          value.database === 'DOWN'
            ? 'SEARCH ENGINE UNAVAILABLE — the document database is offline.'
            : value.index === 'ERROR'
              ? 'SEARCH ENGINE UNAVAILABLE — the document index is in an error state.'
              : 'SEARCH ENGINE UNAVAILABLE — the backend reports a down state.',
        );
        return;
      }

      setHealth(value);
      try {
        sessionStorage.setItem(BOOTED_KEY, '1');
      } catch {
        // storage unavailable: the short sequence plays each time
      }
      if (!quick) await sleep(CONNECT_HOLD_MS);
      if (cancelled) return;

      setStage(STEPS.length - 1);
      setProgress(100);
      if (!quick) await sleep(COMPLETE_HOLD_MS);
      if (cancelled) return;

      setPhase('complete');
      document.documentElement.classList.remove('is-booting');
      onReady();
      setVisible(false);
    })();

    return () => {
      cancelled = true;
      window.clearInterval(wakeTicker);
      timers.forEach((id) => window.clearTimeout(id));
      ctrl.abort();
    };
  }, [runId, onReady]);

  const retry = useCallback(() => {
    setRunId((id) => id + 1);
  }, []);

  const allDone = phase === 'complete';
  // `stage` is the message currently being processed: 0 = heading, 1..6 = list items.
  // Once the sequence completes no message is "current" any more (all are done).
  const activeIndex = allDone ? STEPS.length : stage;
  const headingState = activeIndex === 0 ? 'active' : activeIndex > 0 ? 'done' : 'pending';

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="nexus-boot"
          className="fixed inset-0 z-[999] flex items-center justify-center"
          initial={{ backgroundColor: 'rgba(0, 0, 0, 0.98)' }}
          animate={{ backgroundColor: 'rgba(0, 0, 0, 0.86)' }}
          exit={{ opacity: 0, transition: { duration: reduce ? 0.2 : EXIT_MS, ease: [0.22, 1, 0.36, 1] } }}
          transition={{ duration: reduce ? 0.2 : 1.1, ease: [0.22, 1, 0.36, 1] }}
          role="status"
          aria-live="polite"
          aria-label={phase === 'error' ? 'NEXUS connection failed' : 'Initializing NEXUS'}
          data-testid="boot-screen"
          data-phase={phase}
        >
          <div className="w-[288px] max-w-[calc(100vw-32px)] px-2" data-testid="boot-container">
            <NexusGlyph animated={!reduce && phase === 'booting'} />

            <motion.h1
              key={`boot-heading-${headingState}`}
              className="mt-3 text-center font-display text-[1rem] font-medium leading-tight tracking-[0.02em] sm:text-[1.0625rem]"
              style={{ textShadow: '0 0 18px rgb(0 217 245 / 0.18)' }}
              initial={{ color: headingState === 'done' ? '#FFFFFF' : headingState === 'active' ? '#00E5FF' : '#5a6874' }}
              animate={{
                color:
                  headingState === 'active'
                    ? ['#00E5FF', '#00E5FF', '#FFFFFF']
                    : headingState === 'done'
                      ? '#FFFFFF'
                      : '#5a6874',
              }}
              transition={{
                duration: reduce ? 0 : headingState === 'active' ? FIRST_COLOR_TRANSITION_S : 0,
                ease: 'easeInOut',
                times: headingState === 'active' ? [0, COLOR_HOLD_FRACTION, 1] : undefined,
              }}
              data-testid="boot-heading"
            >
              {STEPS[0]}
            </motion.h1>

            {/* Progress line sits below the heading and spans the same centred inner column. */}
            <div className="mx-auto mt-4 w-full max-w-[270px]" data-testid="boot-progress-track">
              <div
                className="relative h-[2px] w-full overflow-hidden"
                style={{ background: '#071a24' }}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress)}
              >
                <motion.div
                  className="h-full"
                  style={{
                    background: 'linear-gradient(90deg, #0a7cff 0%, #00d9f5 100%)',
                    boxShadow: '0 0 10px rgb(0 217 245 / 0.7)',
                  }}
                  initial={{ width: '0%' }}
                  animate={{ width: `${progress}%` }}
                  transition={{ duration: reduce ? 0.15 : 0.5, ease: [0.22, 1, 0.36, 1] }}
                />
                {phase === 'error' && (
                  <div className="absolute inset-y-0 left-0 h-full w-full" style={{ background: 'rgb(255 49 87 / 0.22)' }} />
                )}
              </div>
            </div>

            {phase === 'error' ? (
              <div className="mx-auto mt-4 w-full max-w-[270px] border-l-2 border-[#ff3157]/50 pl-3" data-testid="boot-error">
                <p className="font-display text-[11px] font-medium tracking-[0.02em] text-[#ff5a76]">✕ Connection failed</p>
                <p className="mt-2 font-mono text-[10px] leading-[1.6] text-[#9aabb6]">{errorText}</p>
                <button
                  type="button"
                  onClick={retry}
                  className="mt-3 border border-[#00d9f5]/40 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.06em] text-[#00E5FF] transition-colors hover:border-[#00E5FF] hover:bg-[#00d9f5]/5"
                  data-testid="boot-retry"
                >
                  ↻ Retry connection
                </button>
              </div>
            ) : (
              <ul className="mx-auto mt-4 w-full max-w-[270px] space-y-1.5 font-mono text-[10px] uppercase leading-[1.5] tracking-[0.04em] sm:text-[11px]">
                {STEPS.slice(1).map((step, i) => {
                  const index = i + 1;
                  const done = index < activeIndex;
                  const active = phase === 'booting' && index === activeIndex;
                  const state = done ? 'done' : active ? 'active' : 'pending';
                  const marker = done ? '✓' : active ? '●' : '○';
                  // Active message tweens cyan -> white; completed stays white; pending is dim grey.
                  const startColor = state === 'pending' ? '#5a6874' : state === 'active' ? '#00E5FF' : '#FFFFFF';
                  const endColor = state === 'pending' ? '#5a6874' : '#FFFFFF';
                  const colorDuration = reduce
                    ? 0
                    : state === 'active'
                      ? index === 1
                        ? FIRST_COLOR_TRANSITION_S
                        : STEP_COLOR_TRANSITION_S
                      : 0;
                  return (
                    <motion.li
                      key={step}
                      className="flex items-baseline gap-2.5"
                      initial={false}
                      animate={{
                        textShadow: active ? '0 0 12px rgb(0 229 255 / 0.45)' : '0 0 0 rgb(0 229 255 / 0)',
                      }}
                      transition={{ duration: reduce ? 0 : 0.15, ease: 'easeOut' }}
                      data-testid={`boot-step-${index}`}
                    >
                      <motion.span
                        key={`step-marker-${index}-${state}`}
                        aria-hidden
                        className="inline-block w-[1.2em] shrink-0"
                        initial={{ color: startColor }}
                        animate={{
                          color: state === 'active' ? ['#00E5FF', '#00E5FF', '#FFFFFF'] : endColor,
                        }}
                        transition={{
                          duration: colorDuration,
                          ease: 'easeInOut',
                          times: state === 'active' ? [0, COLOR_HOLD_FRACTION, 1] : undefined,
                        }}
                      >
                        {marker}
                      </motion.span>
                      <motion.span
                        key={`step-text-${index}-${state}`}
                        initial={{ color: startColor }}
                        animate={{
                          color: state === 'active' ? ['#00E5FF', '#00E5FF', '#FFFFFF'] : endColor,
                        }}
                        transition={{
                          duration: colorDuration,
                          ease: 'easeInOut',
                          times: state === 'active' ? [0, COLOR_HOLD_FRACTION, 1] : undefined,
                        }}
                      >
                        {step}
                      </motion.span>
                    </motion.li>
                  );
                })}
              </ul>
            )}

            {phase === 'booting' && wakingSeconds !== null && (
              <p
                className="mx-auto mt-3 w-full max-w-[270px] font-mono text-[9px] leading-[1.6] tracking-[0.04em] text-[#7fa3b3]"
                data-testid="boot-waking"
              >
                Waking up the server after idle time… {wakingSeconds}s
                <br />
                This usually takes under a minute.
              </p>
            )}

            {phase === 'complete' && health && (
              <p
                className="mx-auto mt-3 w-full max-w-[270px] font-mono text-[9px] tracking-[0.04em] text-[#5b7380]"
                data-testid="boot-ready-detail"
              >
                {health.indexedDocuments} docs · {health.vocabularySize} terms · v{health.version}
              </p>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
