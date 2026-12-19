import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp, BookOpen, Brain, FileText, Globe, Loader2, MessageSquare, Sparkles, Square, Keyboard, Volume2, VolumeX } from 'lucide-react';
import { speakableText, useReadAloud } from '../../hooks/useReadAloud';
import { isAbortError } from '../../services/api';
import { deleteConversation, streamChat, type ChatMode, type ChatSource } from '../../services/chatService';
import { saveAnswer } from '../../services/answerCache';
import { setTypingSound, useTypingSound } from '../../services/typingSound';
import { AssistantMessage, type UiMessage } from '../../pages/ChatPage';

const MODES: { id: ChatMode; label: string; hint: string; icon: typeof Globe }[] = [
  { id: 'auto', label: 'Auto', hint: 'NEXUS decides: web, your documents, both, or AI knowledge', icon: Sparkles },
  { id: 'web', label: 'Web', hint: 'Always search the web and cite pages', icon: Globe },
  { id: 'docs', label: 'My docs', hint: 'Answer only from your uploaded documents', icon: FileText },
  { id: 'all', label: 'Docs + web', hint: 'Combine your notes with current web research', icon: BookOpen },
  { id: 'general', label: 'AI only', hint: 'No searching — answer from AI knowledge', icon: Brain },
];
const MODE_KEY = 'nexus.chat.mode';
/** Wait until the query has settled (typing auto-search changes it quickly) before asking the AI. */
const SETTLE_MS = 150;

const CODE_WORDS = /\b(code|coding|program|programs|function|method|class|algorithm|syntax|snippet|script|loop|recursion|variable|array|compile|debug|bug|error|exception|python|java|javascript|typescript|js|ts|c\+\+|c#|golang|rust|kotlin|swift|php|ruby|sql|html|css|react|node|api|regex)\b/i;
const EXPLAIN_WORDS = /\b(explain|explanation|how does|how do|what does|walk me through|understand|meaning of|teach|line by line|step by step)\b/i;

/** Only a code explanation is spoken like a teacher; everything else is read exactly as shown. */
function hasActivation(): boolean {
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  return !ua || ua.hasBeenActive;
}

/** Where the next spoken piece may end: after the last finished sentence, never inside an unfinished code block. */
function speakableCut(text: string, from: number, final: boolean): number {
  let limit = text.length;
  const fences = [...text.matchAll(/```/g)].map((m) => m.index ?? 0);
  if (fences.length % 2 === 1) limit = fences[fences.length - 1];
  if (final) return Math.max(from, limit);
  let cut = from;
  const re = /[.!?](?=\s)|\n/g;
  re.lastIndex = from;
  for (let m = re.exec(text); m && m.index < limit; m = re.exec(text)) cut = m.index + 1;
  return cut;
}

function isCodeExplanation(question: string, answer: string): boolean {
  const asksExplain = EXPLAIN_WORDS.test(question);
  const aboutCode = CODE_WORDS.test(question) || /```/.test(question) || /```/.test(answer);
  return asksExplain && aboutCode;
}

interface Props {
  query: string;
  /** Receives every source of the conversation's answers, so the results column can list the web pages. */
  onSources?: (sources: ChatSource[]) => void;
  /** Called when the cloud answer fails (so NEXUS can answer with the local model instead). */
  onFailed?: () => void;
}

/**
 * The left column of the results page: an AI answer to the search, with citations, research steps and
 * follow-up questions in the same place. It is a normal NEXUS conversation, so it can be opened in full.
 */
export function AiAnswerColumn({ query, onSources, onFailed }: Props) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const typingSound = useTypingSound();
  const [busy, setBusy] = useState(false);
  const [followUp, setFollowUp] = useState('');
  const [mode, setMode] = useState<ChatMode>(() => {
    try {
      return (localStorage.getItem(MODE_KEY) as ChatMode) || 'auto';
    } catch {
      return 'auto';
    }
  });
  const conv = useRef<string | null>(null);
  const finished = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const sourcesRef = useRef(onSources);
  sourcesRef.current = onSources;
  const voice = useReadAloud('nexus.aiAnswer.speak');
  const spoken = useRef<string | number | null>(null);
  const lastQuestion = useRef(query);

  useEffect(() => {
    const all = messages.flatMap((m) => m.sources);
    sourcesRef.current?.(all);
  }, [messages]);

  const run = async (opts: { message?: string; regenerate?: boolean; modeOverride?: ChatMode; fresh?: boolean }) => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setBusy(true);
    const key = `live-${Date.now()}`;
    voice.stop();
    if (opts.message) lastQuestion.current = opts.message;
    if (opts.fresh) conv.current = null;
    setMessages((prev) => {
      let base = opts.fresh ? [] : prev.filter((m) => !m.error);
      if (opts.regenerate) {
        const lastUser = base.map((m) => m.role).lastIndexOf('user');
        base = base.slice(0, lastUser + 1);
      } else if (opts.message && !opts.fresh) {
        base = [...base, { id: `u-${Date.now()}`, role: 'user', content: opts.message, sources: [], meta: {} }];
      }
      return [...base, { id: key, uiKey: key, role: 'assistant', content: '', sources: [], meta: {}, live: { status: 'Thinking…', steps: [] } }];
    });
    const patch = (fn: (m: UiMessage) => UiMessage) => setMessages((prev) => prev.map((m) => (m.id === key ? fn(m) : m)));
    // Speak while the answer is being written (not for code explanations, which are explained once complete).
    const question = opts.message ?? lastQuestion.current;
    // Sentence-by-sentence speaking uses the browser voice, so it stays off: answers are spoken in the NEXUS voice once complete.
    const live = { text: '', upto: 0, on: false && hasActivation() && !isCodeExplanation(question, '') };
    const feed = (final: boolean) => {
      if (!live.on) return;
      const cut = speakableCut(live.text, live.upto, final);
      if (cut <= live.upto) return;
      const piece = live.text.slice(live.upto, cut).replace(/```[\s\S]*?```/g, ' ');
      live.upto = cut;
      voice.queue(speakableText(piece));
    };
    try {
      await streamChat(
        { conversationId: conv.current, message: opts.message, mode: opts.modeOverride ?? mode, regenerate: opts.regenerate },
        {
          onMeta: (d) => {
            conv.current = d.conversationId;
          },
          onStatus: (text) =>
            patch((m) => ({
              ...m,
              live: { status: text || m.live?.status || '', steps: text && !m.live?.steps.includes(text) ? [...(m.live?.steps ?? []), text] : m.live?.steps ?? [] },
            })),
          onSources: (s) => patch((m) => ({ ...m, sources: s })),
          onDelta: (t) => {
            patch((m) => ({ ...m, content: m.content + t }));
            live.text += t;
            feed(false);
          },
          onDone: (d) => {
            finished.current = true;
            if (live.on) {
              if (live.text !== d.content) {
                // The final text differs from what streamed (e.g. cleaned citations): speak only what is new.
                live.text = d.content;
                live.upto = Math.min(live.upto, d.content.length);
              }
              feed(true);
              spoken.current = d.messageId;
            }
            patch((m) => {
              // Keep the answer on this device, so the same question is answered offline later.
              if (!d.stopped) saveAnswer(question ?? query, d.content, m.sources.map((s) => ({ title: s.title, url: s.url, site: s.site })));
              return { ...m, id: d.messageId, content: d.content, meta: { ...m.meta, ...d }, live: undefined };
            });
          },
        },
        ctrl.signal,
      );
    } catch (e) {
      if (isAbortError(e) || ctrl.signal.aborted) patch((m) => ({ ...m, live: undefined, meta: { ...m.meta, stopped: true } }));
      else {
        patch((m) => ({ ...m, live: undefined, error: e }));
        onFailed?.();
      }
    } finally {
      if (abort.current === ctrl) {
        abort.current = null;
        setBusy(false);
      }
    }
  };

  // Ask once the query has settled; leaving the page (or a new query) cancels it.
  useEffect(() => {
    const t = window.setTimeout(() => void run({ message: query, fresh: true }), SETTLE_MS);
    return () => {
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(
    () => () => {
      const ctrl = abort.current;
      const id = conv.current;
      // A search the user moved on from before the answer finished leaves no empty conversation behind.
      window.setTimeout(() => {
        if (ctrl && !ctrl.signal.aborted) ctrl.abort();
        if (id && !finished.current) void deleteConversation(id).catch(() => undefined);
      }, 0);
    },
    [],
  );

  const changeMode = (m: ChatMode) => {
    setMode(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      /* ignore */
    }
    finished.current = false;
    void run({ message: query, fresh: true, modeOverride: m });
  };

  const sendFollowUp = () => {
    const text = followUp.trim();
    if (!text || busy) return;
    setFollowUp('');
    void run({ message: text });
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      sendFollowUp();
    }
  };

  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
  const lastMsg = messages.find((m) => m.id === lastAssistant);
  const readOut = (content: string) =>
    void (isCodeExplanation(lastQuestion.current, content)
      ? voice.speak(lastQuestion.current, content)
      : voice.say(speakableText(content.replace(/```[\s\S]*?```/g, ' '))));
  const answerReady = !!lastMsg && !lastMsg.live && !lastMsg.error && !!lastMsg.content.trim();

  // Speak each finished answer once (when auto-read is on). Browsers only allow speech after the
  // visitor has interacted with the page, so if they have not yet, it starts on their first click or key.
  useEffect(() => {
    if (!answerReady || !lastMsg || !voice.enabled || busy) return;
    if (spoken.current === lastMsg.id) return;
    spoken.current = lastMsg.id;
    const go = () => readOut(lastMsg.content);
    const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
    if (!ua || ua.hasBeenActive) return go();
    const once = () => {
      window.removeEventListener('pointerdown', once, true);
      window.removeEventListener('keydown', once, true);
      if (spoken.current === lastMsg.id) go();
    };
    window.addEventListener('pointerdown', once, true);
    window.addEventListener('keydown', once, true);
    return () => {
      window.removeEventListener('pointerdown', once, true);
      window.removeEventListener('keydown', once, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answerReady, lastMsg?.id, busy, voice.enabled]);

  return (
    <section className="glass relative border-cyan/25 p-5 shadow-[0_0_70px_-30px_rgba(0,217,245,0.45)] md:p-6" data-testid="ai-answer-column" aria-label="AI answer">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden" aria-hidden>
        <div className="h-px w-1/2 animate-scan bg-gradient-to-r from-transparent via-cyan to-transparent" />
      </div>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.22em] text-cyan">
          <Sparkles className="h-3.5 w-3.5" aria-hidden /> AI answer
        </p>
        {voice.supported && (
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => (voice.speaking ? voice.stop() : lastMsg && readOut(lastMsg.content))}
              disabled={!voice.speaking && !answerReady}
              title={voice.speaking ? 'Stop speaking' : `Read this answer aloud${voice.voiceName ? ` (${voice.voiceName})` : ''}`}
              className={`flex items-center gap-1 border px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.12em] transition-colors disabled:opacity-40 ${
                voice.speaking ? 'border-cyan/60 bg-cyan/10 text-cyan' : 'border-line/50 text-ink-3 hover:border-line-strong hover:text-ink'
              }`}
              data-testid="ai-col-speak"
            >
              {voice.state === 'preparing' ? (
                <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden />
              ) : voice.speaking ? (
                <Square className="h-2.5 w-2.5" aria-hidden />
              ) : (
                <Volume2 className="h-2.5 w-2.5" aria-hidden />
              )}
              {voice.state === 'preparing' ? 'Preparing' : voice.speaking ? 'Stop' : 'Speak'}
            </button>
            <button
              type="button"
              onClick={() => voice.setEnabled(!voice.enabled)}
              aria-pressed={voice.enabled}
              title={voice.enabled ? 'Answers are spoken automatically — click to turn off' : 'Turn on: speak answers automatically'}
              className={`flex items-center border px-1.5 py-0.5 transition-colors ${
                voice.enabled ? 'border-cyan/60 text-cyan' : 'border-line/50 text-ink-3 hover:text-ink'
              }`}
              data-testid="ai-col-voice-auto"
            >
              {voice.enabled ? <Volume2 className="h-2.5 w-2.5" aria-hidden /> : <VolumeX className="h-2.5 w-2.5" aria-hidden />}
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={() => setTypingSound(!typingSound)}
          aria-pressed={typingSound}
          title={typingSound ? 'Typing sound is on — click to turn off' : 'Turn on the typing sound'}
          className={`flex items-center gap-1 border px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.12em] transition-colors ${
            typingSound ? 'border-cyan/60 text-cyan' : 'border-line/50 text-ink-3 hover:text-ink'
          }`}
          data-testid="ai-col-typing-sound"
        >
          <Keyboard className="h-2.5 w-2.5" aria-hidden /> {typingSound ? 'Sound on' : 'Sound off'}
        </button>
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Where the AI looks">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              title={m.hint}
              disabled={busy && mode === m.id}
              onClick={() => mode !== m.id && changeMode(m.id)}
              className={`flex items-center gap-1 border px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.12em] transition-colors ${
                mode === m.id ? 'border-cyan/60 bg-cyan/10 text-cyan' : 'border-line/50 text-ink-3 hover:border-line-strong hover:text-ink'
              }`}
              data-testid={`ai-col-mode-${m.id}`}
            >
              <m.icon className="h-2.5 w-2.5" aria-hidden /> {m.label}
            </button>
          ))}
        </div>
      </header>

      <div className="space-y-7">
        {messages.length === 0 && (
          <p className="flex items-center gap-2 text-[13px] text-ink-2">
            <Sparkles className="h-3.5 w-3.5 animate-pulse text-cyan" aria-hidden /> Preparing an answer…
          </p>
        )}
        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="flex justify-end">
              <div className="max-w-[90%] whitespace-pre-wrap border border-cyan/30 bg-cyan/[0.07] px-3.5 py-2.5 text-[14px] leading-relaxed text-ink">{m.content}</div>
            </div>
          ) : (
            <AssistantMessage
              key={m.uiKey ?? m.id}
              m={m}
              canRegenerate={m.id === lastAssistant && !busy}
              onRegenerate={() => void run({ regenerate: true })}
              onStop={() => abort.current?.abort()}
              typewriter
            />
          ),
        )}
      </div>

      {/* Follow-up questions stay on the results page */}
      <div className="mt-6 flex items-end gap-2 border border-line-strong/60 bg-black/30 p-1.5 focus-within:border-cyan/60">
        <textarea
          value={followUp}
          onChange={(e) => setFollowUp(e.target.value)}
          onKeyDown={onKey}
          rows={1}
          maxLength={6000}
          placeholder="Ask a follow-up…"
          className="max-h-40 min-h-[38px] flex-1 resize-none bg-transparent px-2 py-2 text-[14px] text-ink placeholder:text-ink-3 focus:outline-none"
          data-testid="ai-col-followup"
          aria-label="Follow-up question"
        />
        <button
          type="button"
          onClick={sendFollowUp}
          disabled={!followUp.trim() || busy}
          className="flex h-9 w-9 shrink-0 items-center justify-center border border-cyan/60 bg-cyan/10 text-cyan hover:bg-cyan/20 disabled:opacity-40"
          aria-label="Send follow-up"
          data-testid="ai-col-send"
        >
          <ArrowUp className="h-4 w-4" aria-hidden />
        </button>
      </div>
      {conv.current && !busy && (
        <a
          href="#/chat"
          onClick={() => {
            try {
              sessionStorage.setItem('nexus.chat.current', conv.current ?? '');
            } catch {
              /* ignore */
            }
          }}
          className="mt-3 inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-2 hover:text-cyan"
          data-testid="ai-col-open-chat"
        >
          <MessageSquare className="h-3 w-3" aria-hidden /> Open as full conversation
        </a>
      )}
    </section>
  );
}
