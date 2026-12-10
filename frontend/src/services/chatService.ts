import { API_BASE_URL, errorFromStatusAndText, request, unreachableError } from './api';
import { vaultHeaders } from './vault';

/** A numbered source under an answer: D# = a page of an uploaded document, W# = a web page NEXUS read. */
export interface ChatSource {
  id: string;
  kind: 'document' | 'web';
  title: string;
  url: string | null;
  site: string | null;
  documentId: number | null;
  filename: string | null;
  page: number | null;
  passage: string;
  published: string | null;
  snippetOnly: boolean;
}

export interface ChatMeta {
  basis?: ('documents' | 'web' | 'general')[];
  cited?: string[];
  removedCitations?: number;
  docsSearched?: boolean;
  docsUsed?: boolean;
  webSearched?: boolean;
  mode?: string;
  model?: string | null;
  stopped?: boolean;
  plan?: { intent?: string; webQueries?: string[]; docQueries?: string[]; subtasks?: string[] };
}

export interface ChatMessage {
  id: number | string;
  role: 'user' | 'assistant';
  content: string;
  sources: ChatSource[];
  meta: ChatMeta;
  createdAt?: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
  messages: number;
}

export type ChatMode = 'auto' | 'web' | 'docs' | 'general' | 'all';

const CLIENT_KEY = 'nexus.clientId';

/** A random id for this browser, so anonymous visitors keep their own private conversations. */
export function clientId(): string {
  try {
    let id = localStorage.getItem(CLIENT_KEY);
    if (!id || !/^[A-Za-z0-9-]{16,64}$/.test(id)) {
      id = crypto.randomUUID();
      localStorage.setItem(CLIENT_KEY, id);
    }
    return id;
  } catch {
    return (window as unknown as { __nexusCid?: string }).__nexusCid ??= crypto.randomUUID();
  }
}

const headers = () => ({ 'X-Nexus-Client': clientId() });

export const listConversations = (signal?: AbortSignal) =>
  request<ConversationSummary[]>('/api/chat/conversations', { signal, headers: headers() });

export const getConversation = (id: string, signal?: AbortSignal) =>
  request<{ id: string; title: string; messages: ChatMessage[] }>(`/api/chat/conversations/${encodeURIComponent(id)}`, { signal, headers: headers() });

export const deleteConversation = (id: string) =>
  request<{ deleted: boolean }>(`/api/chat/conversations/${encodeURIComponent(id)}`, { method: 'DELETE', headers: headers() });

export const renameConversation = (id: string, title: string) =>
  request<{ renamed: boolean }>(`/api/chat/conversations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ title }),
    headers: headers(),
  });

export interface StreamHandlers {
  onMeta?: (d: { conversationId: string; title: string }) => void;
  onStatus?: (text: string) => void;
  onPlan?: (p: { intent: string; useDocs: boolean; useWeb: boolean; webQueries: string[]; docQueries: string[]; subtasks: string[] }) => void;
  onSources?: (s: ChatSource[]) => void;
  onDelta?: (t: string) => void;
  onDone?: (d: ChatMeta & { messageId: number; content: string }) => void;
}

/** Sends a message and reads the streamed answer (Server-Sent Events over a POST request). */
export async function streamChat(
  body: { conversationId?: string | null; message?: string; mode?: ChatMode; regenerate?: boolean },
  h: StreamHandlers,
  signal: AbortSignal,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json', ...vaultHeaders(), ...headers() },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw unreachableError();
  }
  if (!res.ok || !res.body) throw errorFromStatusAndText(res.status, await res.text().catch(() => ''));
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let finished = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buf.search(/\r?\n\r?\n/)) >= 0) {
      const raw = buf.slice(0, cut);
      buf = buf.slice(cut).replace(/^\r?\n\r?\n/, '');
      let event = 'message';
      const data: string[] = [];
      for (const line of raw.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (!data.length) continue;
      let payload: unknown;
      try {
        payload = JSON.parse(data.join('\n'));
      } catch {
        continue;
      }
      switch (event) {
        case 'meta':
          h.onMeta?.(payload as { conversationId: string; title: string });
          break;
        case 'status':
          h.onStatus?.((payload as { text: string }).text);
          break;
        case 'plan':
          h.onPlan?.(payload as Parameters<NonNullable<StreamHandlers['onPlan']>>[0]);
          break;
        case 'sources':
          h.onSources?.((payload as { sources: ChatSource[] }).sources);
          break;
        case 'delta':
          h.onDelta?.((payload as { t: string }).t);
          break;
        case 'done':
          finished = true;
          h.onDone?.(payload as ChatMeta & { messageId: number; content: string });
          break;
        case 'error': {
          const p = payload as { error: string; message: string };
          throw errorFromStatusAndText(502, JSON.stringify(p));
        }
      }
    }
  }
  if (!finished && !signal.aborted) {
    throw errorFromStatusAndText(502, JSON.stringify({ error: 'STREAM_ENDED', message: 'The answer stopped unexpectedly. Try regenerating it.' }));
  }
}
