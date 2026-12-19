import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { typingClick, useTypingSound } from '../services/typingSound';
import {
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Brain,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  LoaderCircle,
  MessageSquarePlus,
  PanelLeft,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { ApiError, isAbortError } from '../services/api';
import {
  deleteConversation,
  getConversation,
  listConversations,
  streamChat,
  type ChatMessage,
  type ChatMeta,
  type ChatMode,
  type ChatSource,
  type ConversationSummary,
} from '../services/chatService';
import { useVault } from '../services/vault';
import type { Route, RoutePath } from '../hooks/useHashRoute';
import { openDocument } from '../services/documentService';
import { Markdown } from '../components/chat/Markdown';
import { ErrorNotice } from '../components/ui/ErrorNotice';

const CURRENT_KEY = 'nexus.chat.current';
const MODE_KEY = 'nexus.chat.mode';

const MODES: { id: ChatMode; label: string; hint: string; icon: typeof Globe }[] = [
  { id: 'auto', label: 'Auto', hint: 'NEXUS decides: web, your documents, both, or AI knowledge', icon: Sparkles },
  { id: 'web', label: 'Web', hint: 'Always search the web and cite pages', icon: Globe },
  { id: 'docs', label: 'My documents', hint: 'Answer from your uploaded documents with page numbers', icon: FileText },
  { id: 'all', label: 'Docs + web', hint: 'Combine your notes with current web research', icon: BookOpen },
  { id: 'general', label: 'AI only', hint: 'No searching — answer from AI knowledge', icon: Brain },
];

const EXAMPLES = [
  'Explain quantum computing from beginner to advanced.',
  'Write a Java program to implement a linked list and explain every line.',
  'What are the latest developments in artificial intelligence?',
  'Compare PostgreSQL and MongoDB.',
  'Summarize all documents I uploaded about machine learning.',
  'Find the exact PDF and page where normalization is explained.',
  'Analyze my documents and identify contradictions.',
  'Explain this topic using both my uploaded notes and current web research: normalization',
];

interface LiveState {
  status: string;
  steps: string[];
}

export type UiMessage = ChatMessage & { live?: LiveState; error?: unknown; uiKey?: string };

const VALID_MODES: ChatMode[] = ['auto', 'web', 'docs', 'general', 'all'];

export function ChatPage({ route, navigate }: { route?: Route; navigate?: (path: RoutePath, params?: Record<string, string>) => void }) {
  const vault = useVault();
  // A question asked from the home search box arrives as #/chat?q=…&mode=…
  const [initialAsk] = useState<{ q: string; mode: ChatMode | null } | null>(() => {
    const q = route?.params.get('q')?.trim();
    if (!q) return null;
    const m = route?.params.get('mode') as ChatMode | null;
    return { q, mode: m && VALID_MODES.includes(m) ? m : null };
  });
  const [conversations, setConversations] = useState<ConversationSummary[] | null>(null);
  const [listError, setListError] = useState<unknown>(null);
  const [currentId, setCurrentId] = useState<string | null>(() => {
    if (initialAsk) return null;
    try {
      return sessionStorage.getItem(CURRENT_KEY);
    } catch {
      return null;
    }
  });
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [loadingConv, setLoadingConv] = useState(false);
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<ChatMode>(() => {
    if (initialAsk?.mode) return initialAsk.mode;
    try {
      return (localStorage.getItem(MODE_KEY) as ChatMode) || 'auto';
    } catch {
      return 'auto';
    }
  });
  const [busy, setBusy] = useState(false);
  const [sidebar, setSidebar] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const refreshList = useCallback(() => {
    listConversations()
      .then((c) => {
        setConversations(c);
        setListError(null);
      })
      .catch((e) => setListError(e));
  }, []);

  useEffect(() => {
    refreshList();
  }, [refreshList]);

  // Load the open conversation (kept across tab switches).
  useEffect(() => {
    try {
      if (currentId) sessionStorage.setItem(CURRENT_KEY, currentId);
      else sessionStorage.removeItem(CURRENT_KEY);
    } catch {
      /* ignore */
    }
  }, [currentId]);

  useEffect(() => {
    const first = currentId;
    if (!first) return;
    const ctrl = new AbortController();
    setLoadingConv(true);
    getConversation(first, ctrl.signal)
      .then((c) => setMessages(c.messages))
      .catch((e) => {
        if (isAbortError(e)) return;
        setCurrentId(null);
        setMessages([]);
      })
      .finally(() => setLoadingConv(false));
    return () => ctrl.abort();
    // only on mount: later switches load explicitly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stop a running answer when the user really leaves the page (not on React's development re-mount).
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.setTimeout(() => {
        if (!mounted.current) abortRef.current?.abort();
      }, 0);
    };
  }, []);

  const started = useRef(false);
  useEffect(() => {
    if (!initialAsk || started.current) return;
    started.current = true;
    // Drop the question from the address so a refresh reopens the conversation instead of asking again.
    try {
      window.history.replaceState(null, '', '#/chat');
    } catch {
      /* ignore */
    }
    void run({ message: initialAsk.q });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* ignore */
    }
  }, [mode]);

  // Keep the newest text in view while answers stream, unless the user scrolled up to read.
  useEffect(() => {
    const onScroll = () => {
      const fromBottom = document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
      stickRef.current = fromBottom < 180;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    // Scroll to the very bottom so the newest text sits just above the composer, not behind it.
    if (stickRef.current && messages.length) window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
  }, [messages]);

  const openConversation = async (id: string) => {
    if (busy) abortRef.current?.abort();
    setSidebar(false);
    setCurrentId(id);
    setLoadingConv(true);
    try {
      const c = await getConversation(id);
      setMessages(c.messages);
      stickRef.current = true;
    } catch (e) {
      setMessages([{ id: 'err', role: 'assistant', content: '', sources: [], meta: {}, error: e }]);
    } finally {
      setLoadingConv(false);
    }
  };

  const newChat = () => {
    if (busy) abortRef.current?.abort();
    setCurrentId(null);
    setMessages([]);
    setSidebar(false);
    setInput('');
    window.setTimeout(() => inputRef.current?.focus(), 50);
  };

  const removeConversation = async (id: string) => {
    if (!window.confirm('Delete this conversation? This cannot be undone.')) return;
    try {
      await deleteConversation(id);
      if (id === currentId) newChat();
      refreshList();
    } catch (e) {
      setListError(e);
    }
  };

  const run = async (opts: { message?: string; regenerate?: boolean }) => {
    if (busy) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    stickRef.current = true;
    const answerKey = `live-${Date.now()}`;
    setMessages((prev) => {
      let base = prev.filter((m) => !m.error);
      if (opts.regenerate) {
        const lastUser = base.map((m) => m.role).lastIndexOf('user');
        base = base.slice(0, lastUser + 1);
      } else if (opts.message) {
        base = [...base, { id: `u-${Date.now()}`, role: 'user', content: opts.message, sources: [], meta: {} }];
      }
      return [...base, { id: answerKey, role: 'assistant', content: '', sources: [], meta: {}, live: { status: 'Sending…', steps: [] } }];
    });
    const patch = (fn: (m: UiMessage) => UiMessage) => setMessages((prev) => prev.map((m) => (m.id === answerKey ? fn(m) : m)));
    let convId = currentId;
    try {
      await streamChat(
        { conversationId: currentId, message: opts.message, mode, regenerate: opts.regenerate },
        {
          onMeta: (d) => {
            convId = d.conversationId;
            if (d.conversationId !== currentId) setCurrentId(d.conversationId);
          },
          onStatus: (text) =>
            patch((m) => ({
              ...m,
              live: { status: text || m.live?.status || '', steps: text && !m.live?.steps.includes(text) ? [...(m.live?.steps ?? []), text] : m.live?.steps ?? [] },
            })),
          onPlan: (p) => patch((m) => ({ ...m, meta: { ...m.meta, plan: p, docsSearched: p.useDocs, webSearched: p.useWeb } })),
          onSources: (s) => patch((m) => ({ ...m, sources: s })),
          onDelta: (t) => patch((m) => ({ ...m, content: m.content + t })),
          onDone: (d) => patch((m) => ({ ...m, id: d.messageId, content: d.content, meta: { ...m.meta, ...d }, live: undefined })),
        },
        ctrl.signal,
      );
    } catch (e) {
      if (isAbortError(e) || ctrl.signal.aborted) {
        patch((m) => ({ ...m, live: undefined, meta: { ...m.meta, stopped: true } }));
      } else {
        patch((m) => ({ ...m, live: undefined, error: e }));
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
      if (convId) refreshList();
    }
  };

  const send = () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    void run({ message: text });
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  // Auto-grow the composer.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [input]);

  const lastAssistant = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'assistant') return messages[i].id;
    return null;
  }, [messages]);

  const empty = messages.length === 0 && !loadingConv;

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 pb-10 pt-6 md:px-8" data-testid="chat-page">
      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        {/* Conversations */}
        <aside className={`${sidebar ? 'block' : 'hidden'} lg:block`}>
          <div className="lg:sticky lg:top-24">
            <button type="button" onClick={newChat} className="result-action w-full justify-center" data-testid="chat-new">
              <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden /> New conversation
            </button>
            <p className="mt-5 font-mono text-[9.5px] uppercase tracking-[0.18em] text-ink-3">Your conversations</p>
            <ul className="mt-2 max-h-[60vh] space-y-1 overflow-y-auto pr-1 scrollbar-thin" data-testid="chat-list">
              {conversations === null && !listError && <li className="px-2 py-2 text-xs text-ink-3">Loading…</li>}
              {listError != null && <li className="px-2 py-2 text-xs text-signal">Could not load conversations.</li>}
              {conversations?.length === 0 && <li className="px-2 py-2 text-xs text-ink-3">No conversations yet.</li>}
              {conversations?.map((c) => (
                <li key={c.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => void openConversation(c.id)}
                    className={`w-full truncate border px-3 py-2 pr-8 text-left text-[13px] transition-colors ${
                      c.id === currentId ? 'border-cyan/50 bg-cyan/[0.06] text-ink' : 'border-transparent text-ink-2 hover:border-line hover:text-ink'
                    }`}
                    title={c.title}
                    data-testid="chat-list-item"
                  >
                    {c.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeConversation(c.id)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-ink-3 opacity-0 transition-opacity hover:text-signal group-hover:opacity-100 focus:opacity-100"
                    aria-label={`Delete ${c.title}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-[11px] leading-relaxed text-ink-3">
              {vault.user ? 'Saved to your account.' : 'Saved privately in this browser. Sign in from the Vault to keep them across devices.'}
            </p>
          </div>
        </aside>

        {/* Conversation */}
        <section className="min-w-0">
          {navigate && (
            <button type="button" className="btn mb-5 self-start" onClick={() => navigate('/')} data-testid="chat-back">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to search
            </button>
          )}
          <div className="mb-4 flex items-center gap-2 lg:hidden">
            <button type="button" onClick={() => setSidebar((s) => !s)} className="result-action !w-auto !px-3">
              <PanelLeft className="h-3.5 w-3.5" aria-hidden /> Conversations
            </button>
            <button type="button" onClick={newChat} className="result-action !w-auto !px-3">
              <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden /> New
            </button>
          </div>

          {vault.privateMode && (
            <p className="mb-4 border border-amber/40 bg-amber/[0.05] px-3 py-2 font-mono text-[10.5px] uppercase tracking-[0.12em] text-amber">
              Private mode is on — the AI chat needs the AI service. Turn private mode off in the Vault to use it.
            </p>
          )}

          {empty ? (
            <div className="mx-auto max-w-3xl pt-6 text-center md:pt-12" data-testid="chat-empty">
              <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-cyan/80">NEXUS // Ask AI</p>
              <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-ice md:text-[2.6rem]">Ask anything.</h1>
              <p className="mx-auto mt-4 max-w-xl text-[15px] leading-relaxed text-ink-2">
                NEXUS answers like an expert. It searches the web, reads your uploaded documents and cites every source,
                so you can see which parts came from your notes, from the web, or from AI knowledge.
              </p>
              <div className="mt-8 grid gap-2 text-left sm:grid-cols-2">
                {EXAMPLES.map((x) => (
                  <button
                    key={x}
                    type="button"
                    onClick={() => void run({ message: x })}
                    disabled={busy || vault.privateMode}
                    className="border border-line/70 bg-black/20 px-4 py-3 text-[13px] leading-snug text-ink-2 transition-colors hover:border-line-strong hover:text-ink disabled:opacity-50"
                    data-testid="chat-example"
                  >
                    {x}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-[880px] space-y-8 pb-4" data-testid="chat-messages">
              {loadingConv && (
                <p className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-cyan/80">
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading conversation…
                </p>
              )}
              {messages.map((m) =>
                m.role === 'user' ? (
                  <div key={m.id} className="flex justify-end" data-testid="chat-user-message">
                    <div className="max-w-[85%] whitespace-pre-wrap border border-cyan/30 bg-cyan/[0.07] px-4 py-3 text-[15px] leading-relaxed text-ink">{m.content}</div>
                  </div>
                ) : (
                  <AssistantMessage
                    key={m.id}
                    m={m}
                    canRegenerate={m.id === lastAssistant && !busy}
                    onRegenerate={() => void run({ regenerate: true })}
                    onStop={() => abortRef.current?.abort()}
                  />
                ),
              )}
              <div ref={bottomRef} />
            </div>
          )}

          {/* Composer */}
          <div className="sticky bottom-0 z-20 mx-auto mt-6 max-w-[880px] bg-gradient-to-t from-void via-void/95 to-transparent pb-4 pt-6">
            <div className="mb-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Where to look">
              {MODES.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  role="radio"
                  aria-checked={mode === x.id}
                  title={x.hint}
                  onClick={() => setMode(x.id)}
                  className={`flex items-center gap-1.5 border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] transition-colors ${
                    mode === x.id ? 'border-cyan/60 bg-cyan/10 text-cyan' : 'border-line/60 text-ink-2 hover:border-line-strong hover:text-ink'
                  }`}
                  data-testid={`chat-mode-${x.id}`}
                >
                  <x.icon className="h-3 w-3" aria-hidden /> {x.label}
                </button>
              ))}
            </div>
            <div className="flex items-end gap-2 border border-line-strong/70 bg-[#05080b]/95 p-2 shadow-[0_0_30px_rgba(0,217,245,0.06)] focus-within:border-cyan/60">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKey}
                rows={1}
                maxLength={6000}
                placeholder={messages.length ? 'Ask a follow-up…' : 'Ask NEXUS anything…'}
                className="max-h-[220px] min-h-[44px] flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] leading-relaxed text-ink placeholder:text-ink-3 focus:outline-none"
                data-testid="chat-input"
                aria-label="Message"
              />
              {busy ? (
                <button type="button" onClick={() => abortRef.current?.abort()} className="flex h-10 w-10 shrink-0 items-center justify-center border border-signal/60 text-signal hover:bg-signal/10" aria-label="Stop" data-testid="chat-stop">
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={send}
                  disabled={!input.trim() || vault.privateMode}
                  className="flex h-10 w-10 shrink-0 items-center justify-center border border-cyan/60 bg-cyan/10 text-cyan transition-colors hover:bg-cyan/20 disabled:opacity-40"
                  aria-label="Send"
                  data-testid="chat-send"
                >
                  <ArrowUp className="h-4 w-4" aria-hidden />
                </button>
              )}
            </div>
            <p className="mt-1.5 text-center text-[10.5px] text-ink-3">Enter to send · Shift+Enter for a new line · AI can make mistakes — check the cited sources.</p>
          </div>
        </section>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ one answer */

/**
 * Shows streamed text letter by letter, like ChatGPT: a steady pace of about 55 letters a second,
 * a little faster only when a very long answer is waiting. With sound on, each letter makes a soft key click.
 */
function useTypewriter(text: string, on: boolean, sound = false): string {
  const [shown, setShown] = useState(on ? 0 : text.length);
  const target = useRef(text.length);
  target.current = text.length;
  const pos = useRef(on ? 0 : text.length);
  const textRef = useRef(text);
  textRef.current = text;
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    let prev = performance.now();
    let carry = 0;
    const tick = (now: number) => {
      const dt = Math.min(now - prev, 100);
      prev = now;
      const backlog = target.current - pos.current;
      if (backlog > 0) {
        const rate = backlog > 2500 ? backlog / 8 : backlog > 1200 ? 160 : backlog > 500 ? 95 : 55; // letters per second
        carry += (rate * dt) / 1000;
        const step = Math.min(Math.floor(carry), backlog);
        if (step > 0) {
          carry -= step;
          pos.current += step;
          setShown(pos.current);
          if (sound) typingClick(textRef.current[pos.current - 1]);
        }
      } else {
        carry = 0;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [on, sound]);
  return on ? text.slice(0, Math.min(shown, text.length)) : text;
}

export function AssistantMessage({ m, canRegenerate, onRegenerate, onStop, typewriter = false }: { m: UiMessage; canRegenerate: boolean; onRegenerate: () => void; onStop: () => void; typewriter?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const valid = useMemo(() => new Set(m.sources.map((s) => s.id)), [m.sources]);
  const streaming = !!m.live;
  // Keeps typing until every letter is shown, even after the stream has finished.
  const [typing, setTyping] = useState(typewriter && streaming);
  const soundOn = useTypingSound();
  const visible = useTypewriter(m.content, typing, typewriter && soundOn);
  useEffect(() => {
    if (typing && !streaming && visible.length >= m.content.length) setTyping(false);
  }, [typing, streaming, visible.length, m.content.length]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* ignore */
    }
  };

  const cite = (id: string) => {
    setFocus(id);
    document.getElementById(`src-${m.id}-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => setFocus(null), 2200);
  };

  return (
    <motion.article initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="relative" data-testid="chat-assistant-message">
      <div className="mb-2 flex items-center gap-2 font-mono text-[9.5px] uppercase tracking-[0.2em] text-cyan/80">
        <Sparkles className="h-3 w-3" aria-hidden /> NEXUS AI
      </div>

      {/* Research progress */}
      {streaming && (
        <div className="mb-3 space-y-1" data-testid="chat-status">
          <AnimatePresence initial={false}>
            {(m.live!.steps.length ? m.live!.steps : [m.live!.status || 'Sending…']).slice(-4).map((s, i, arr) => (
              <motion.p
                key={s}
                initial={{ opacity: 0, x: -4 }}
                animate={{ opacity: i === arr.length - 1 ? 1 : 0.55, x: 0 }}
                className="flex items-center gap-2 text-[12.5px] text-ink-2"
              >
                {i === arr.length - 1 ? <LoaderCircle className="h-3 w-3 shrink-0 animate-spin text-cyan" aria-hidden /> : <Check className="h-3 w-3 shrink-0 text-emerald-300/80" aria-hidden />}
                <span className="truncate">{s}</span>
              </motion.p>
            ))}
          </AnimatePresence>
        </div>
      )}

      {m.content && (
        <div className="relative">
          <Markdown text={normalizeCites(typing ? visible : m.content)} ctx={{ onCite: cite, validCites: streaming ? undefined : valid }} />
          {(streaming || typing) && <span className="ml-0.5 inline-block h-4 w-[7px] translate-y-[3px] animate-pulse bg-cyan/80" aria-hidden />}
        </div>
      )}

      {m.error != null && (
        <div className="mt-2">
          <ErrorNotice error={m.error} />
          {m.error instanceof ApiError && m.error.code === 'RATE_LIMITED' ? null : (
            <button type="button" onClick={onRegenerate} className="result-action mt-3 !w-auto !px-4">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Try again
            </button>
          )}
        </div>
      )}

      {!streaming && !m.error && <Basis meta={m.meta} />}

      {m.sources.length > 0 && (
        <div className="mt-5" data-testid="chat-sources">
          <p className="mb-2 font-mono text-[9.5px] uppercase tracking-[0.18em] text-ink-3">Sources</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {m.sources.map((s) => (
              <SourceCard key={s.id} s={s} id={`src-${m.id}-${s.id}`} focused={focus === s.id} cited={!m.meta.cited || m.meta.cited.includes(s.id)} />
            ))}
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {streaming ? (
          <button type="button" onClick={onStop} className="result-action !w-auto !px-3" data-testid="chat-stop-inline">
            <Square className="h-3 w-3 fill-current" aria-hidden /> Stop
          </button>
        ) : (
          m.content && (
            <>
              <button type="button" onClick={() => void copy()} className="result-action !w-auto !px-3" data-testid="chat-copy">
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              {canRegenerate && (
                <button type="button" onClick={onRegenerate} className="result-action !w-auto !px-3" data-testid="chat-regenerate">
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Regenerate
                </button>
              )}
            </>
          )
        )}
        {m.meta.stopped && !streaming && <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-amber">Stopped</span>}
      </div>
    </motion.article>
  );
}

/** Shows the model's other citation styles (【D1】, [W2†L3], [D1, W2]) as normal [D1] chips while streaming. */
function normalizeCites(text: string): string {
  return text
    .replace(/【\s*([DW]\d{1,2})[^】]*】/g, '[$1]')
    .replace(/\[([DW]\d{1,2})†[^\]]*\]/g, '[$1]')
    .replace(/\[([DW]\d{1,2}(?:\s*[,;]\s*[DW]\d{1,2})+)\]/g, (_, g: string) => g.split(/\s*[,;]\s*/).map((x) => `[${x}]`).join(''));
}

function Basis({ meta }: { meta: ChatMeta }) {
  const basis = meta.basis ?? [];
  if (!basis.length && !meta.docsSearched) return null;
  const chip = (cls: string, icon: typeof Globe, text: string, key: string) => {
    const Icon = icon;
    return (
      <span key={key} className={`inline-flex items-center gap-1.5 border px-2 py-1 font-mono text-[9.5px] uppercase tracking-[0.14em] ${cls}`} data-testid={`chat-basis-${key}`}>
        <Icon className="h-3 w-3" aria-hidden /> {text}
      </span>
    );
  };
  return (
    <div className="mt-4 flex flex-wrap items-center gap-1.5" data-testid="chat-basis">
      {basis.includes('documents') && chip('border-amber/50 text-amber', FileText, 'From your documents', 'documents')}
      {basis.includes('web') && chip('border-cyan/50 text-cyan', Globe, 'From the web', 'web')}
      {basis.includes('general') && chip('border-line-strong text-ink-2', Brain, 'General AI knowledge', 'general')}
      {meta.docsSearched && !meta.docsUsed && (
        <span className="text-[11.5px] text-ink-3" data-testid="chat-docs-missing">Your documents were searched but didn't contain this.</span>
      )}
      {meta.webSearched && !(meta.basis ?? []).includes('web') && <span className="text-[11.5px] text-ink-3">The web was searched but no page was cited.</span>}
    </div>
  );
}

function SourceCard({ s, id, focused, cited }: { s: ChatSource; id: string; focused: boolean; cited: boolean }) {
  const isWeb = s.kind === 'web';
  const body = (
    <>
      <span className="flex items-center gap-2">
        <span className={`font-mono text-[10px] ${isWeb ? 'text-cyan' : 'text-amber'}`}>[{s.id}]</span>
        <span className="truncate font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3">
          {isWeb ? s.site : 'Your document'}
          {!isWeb && s.page != null ? ` · page ${s.page}` : ''}
          {isWeb && s.snippetOnly ? ' · summary' : ''}
        </span>
        {isWeb ? <ExternalLink className="ml-auto h-3 w-3 shrink-0 text-ink-3" aria-hidden /> : <FileText className="ml-auto h-3 w-3 shrink-0 text-ink-3" aria-hidden />}
      </span>
      <span className="mt-1 line-clamp-2 text-[13px] font-medium leading-snug text-ink">{s.title}</span>
      <span className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-ink-3">{s.passage}</span>
    </>
  );
  const cls = `block h-full border px-3 py-2.5 text-left transition-colors ${focused ? 'border-cyan/70 bg-cyan/[0.08]' : 'border-line/60 hover:border-line-strong'} ${cited ? '' : 'opacity-55'}`;
  return isWeb && s.url ? (
    <a id={id} href={s.url} target="_blank" rel="noopener noreferrer nofollow" className={cls} data-testid="chat-source-web">
      {body}
    </a>
  ) : (
    <button
      id={id}
      type="button"
      onClick={() => s.documentId != null && void openDocument(s.documentId, s.page ?? undefined).catch(() => undefined)}
      className={cls}
      title={s.filename ?? s.title}
      data-testid="chat-source-doc"
    >
      {body}
    </button>
  );
}
