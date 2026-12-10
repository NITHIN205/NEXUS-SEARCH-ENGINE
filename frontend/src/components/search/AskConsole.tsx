import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, BookOpen, Brain, FileText, Globe, Mic, Sparkles, Square } from 'lucide-react';
import { useSpeechInput } from '../../hooks/useSpeechInput';
import type { ChatMode } from '../../services/chatService';

const MODES: { id: ChatMode; label: string; hint: string; icon: typeof Globe }[] = [
  { id: 'auto', label: 'Auto', hint: 'NEXUS decides: web, your documents, both, or AI knowledge', icon: Sparkles },
  { id: 'web', label: 'Web', hint: 'Always search the web and cite pages', icon: Globe },
  { id: 'docs', label: 'My docs', hint: 'Answer from your uploaded documents with page numbers', icon: FileText },
  { id: 'all', label: 'Docs + web', hint: 'Combine your notes with current web research', icon: BookOpen },
  { id: 'general', label: 'AI only', hint: 'No searching — answer from AI knowledge', icon: Brain },
];

const PLACEHOLDERS = [
  'Ask anything — e.g. explain quantum computing from beginner to advanced',
  'Ask anything — e.g. what are the latest developments in AI?',
  'Ask anything — e.g. compare PostgreSQL and MongoDB',
  'Ask anything — e.g. where is normalization explained in my notes?',
  'Ask anything — e.g. write a Java linked list and explain every line',
];

const MODE_KEY = 'nexus.chat.mode';

/** The "Ask AI" version of the home search box: a question goes straight into an AI conversation. */
export function AskConsole({ onAsk, autoFocus = false }: { onAsk: (question: string, mode: ChatMode) => void; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState(0);
  const [mode, setMode] = useState<ChatMode>(() => {
    try {
      return (localStorage.getItem(MODE_KEY) as ChatMode) || 'auto';
    } catch {
      return 'auto';
    }
  });
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* ignore */
    }
  }, [mode]);

  // Rotate the example in the placeholder while the box is empty.
  useEffect(() => {
    if (text) return;
    const t = window.setInterval(() => setHint((h) => (h + 1) % PLACEHOLDERS.length), 3800);
    return () => window.clearInterval(t);
  }, [text]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  const ask = (q: string) => {
    const t = q.trim();
    if (!t) {
      setError('Type a question first.');
      ref.current?.focus();
      return;
    }
    setError(null);
    onAsk(t, mode);
  };

  const speech = useSpeechInput(
    (spoken) => {
      setText(spoken);
      ask(spoken);
    },
    (spoken) => setText(spoken),
  );

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    ask(text);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <motion.form
      onSubmit={submit}
      aria-label="Ask NEXUS AI"
      className={`glass relative w-full border-cyan/30 transition-[box-shadow,border-color] duration-500 ${
        focused
          ? 'border-cyan/60 shadow-[0_0_0_1px_rgba(0,217,245,0.25),0_0_90px_-20px_rgba(0,217,245,0.6)]'
          : 'shadow-[0_0_70px_-24px_rgba(0,217,245,0.45)]'
      }`}
      data-testid="ask-console"
    >
      {/* Moving glow along the top edge */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden" aria-hidden>
        <div className="h-px w-1/2 animate-scan bg-gradient-to-r from-transparent via-cyan to-transparent" />
      </div>
      <motion.div
        aria-hidden
        className="pointer-events-none absolute bottom-0 left-0 h-px bg-gradient-to-r from-cyan via-cyan/50 to-transparent"
        initial={false}
        animate={{ width: focused ? '100%' : '0%', opacity: focused ? 1 : 0 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      />

      <label className="relative flex w-full items-start gap-3 px-5 py-4 md:px-6 md:py-5">
        <motion.span
          className="mt-1 shrink-0"
          animate={{ rotate: [0, 12, -8, 0], scale: [1, 1.12, 1] }}
          transition={{ duration: 2.6, repeat: Infinity, repeatDelay: 2.4 }}
        >
          <Sparkles className="h-5 w-5 text-cyan" aria-hidden />
        </motion.span>
        <span className="sr-only">Your question</span>
        <textarea
          ref={ref}
          value={text}
          rows={1}
          onChange={(e) => {
            setText(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={onKey}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          autoFocus={autoFocus && typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches}
          maxLength={6000}
          placeholder={speech.listening ? 'Listening… ask your question' : PLACEHOLDERS[hint]}
          className="max-h-[200px] min-h-[30px] w-full min-w-0 resize-none bg-transparent text-base leading-relaxed text-ink placeholder:text-ink-3 focus:outline-none sm:text-lg md:text-xl"
          data-testid="ask-input"
        />
      </label>

      <div className="flex flex-wrap items-stretch border-t border-line">
        <fieldset className="flex flex-wrap items-center gap-1 px-3 py-2" aria-label="Where to look">
          <legend className="sr-only">Where to look</legend>
          {MODES.map((m) => {
            const selected = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                title={m.hint}
                aria-pressed={selected}
                onClick={() => setMode(m.id)}
                className={`relative px-3 py-1.5 font-mono text-[11px] tracking-[0.14em] ${selected ? 'text-void' : 'text-ink-2 transition-colors hover:text-ink'}`}
                data-testid={`ask-mode-${m.id}`}
              >
                {selected && (
                  <motion.span
                    layoutId="ask-mode-pill"
                    className="absolute inset-0 bg-cyan shadow-[0_0_16px_rgba(0,217,245,0.35)]"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  />
                )}
                <span className="relative inline-flex items-center gap-1.5 font-medium uppercase">
                  <m.icon className="h-3 w-3" aria-hidden /> {m.label}
                </span>
              </button>
            );
          })}
        </fieldset>

        {speech.supported && (
          <button
            type="button"
            onClick={() => (speech.listening ? speech.stop() : speech.start())}
            aria-pressed={speech.listening}
            aria-label={speech.listening ? 'Stop listening' : 'Ask by voice'}
            title={speech.listening ? 'Stop listening' : 'Ask by voice'}
            className={`relative flex min-h-12 items-center justify-center border-l border-line px-4 transition-colors sm:ml-auto ${
              speech.listening ? 'bg-signal/15 text-signal' : 'text-cyan hover:bg-cyan/[0.08]'
            }`}
          >
            {speech.listening && <span className="absolute inset-2 animate-ping rounded-full bg-signal/20" aria-hidden />}
            {speech.listening ? <Square className="relative h-4 w-4 fill-current" aria-hidden /> : <Mic className="h-5 w-5" aria-hidden />}
          </button>
        )}
        <button
          type="submit"
          className={`btn-primary group relative flex min-h-12 flex-1 items-center justify-center gap-2 overflow-hidden px-6 font-mono text-xs uppercase tracking-[0.2em] sm:max-w-[220px] ${speech.supported ? '' : 'sm:ml-auto'}`}
          data-testid="ask-submit"
        >
          <Sparkles className="h-4 w-4" aria-hidden /> Ask AI
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </button>
      </div>
      {error && <p className="px-5 pb-3 text-xs text-signal">{error}</p>}
    </motion.form>
  );
}
