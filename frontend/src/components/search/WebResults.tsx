import { ExternalLink, Globe } from 'lucide-react';
import type { ChatSource } from '../../services/chatService';

/** The web pages the AI read for this search, listed like search results. */
export function WebResults({ sources, loading }: { sources: ChatSource[]; loading: boolean }) {
  const seen = new Set<string>();
  const web = sources.filter((s) => s.kind === 'web' && s.url && !seen.has(s.url) && seen.add(s.url));
  if (!web.length && !loading) return null;
  return (
    <section className="mb-8" data-testid="web-results" aria-label="Web results">
      <p className="mb-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-2">
        <Globe className="h-3.5 w-3.5 text-cyan" aria-hidden /> From the web
        {web.length > 0 && <span className="text-ink-3">· {web.length} pages read by the AI</span>}
      </p>
      {web.length === 0 ? (
        <p className="border border-line/50 px-4 py-3 text-[12.5px] text-ink-3">Web pages appear here when the AI searches the web for this question.</p>
      ) : (
        <ul className="divide-y divide-line/40 border border-line/60">
          {web.map((s) => (
            <li key={s.url!}>
              <a href={s.url!} target="_blank" rel="noopener noreferrer nofollow" className="group block px-4 py-3 transition-colors hover:bg-cyan/[0.04]" data-testid="web-result">
                <span className="flex items-center gap-2 font-mono text-[10px] text-ink-3">
                  <span className="text-cyan">[{s.id}]</span> {s.site}
                  {s.published ? ` · ${s.published.replace(/\s\d{2}:\d{2}:\d{2}.*$/, '')}` : ''}
                  <ExternalLink className="ml-auto h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                </span>
                <span className="mt-1 block text-[14.5px] font-medium leading-snug text-ice group-hover:text-cyan">{s.title}</span>
                <span className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-ink-2">{s.passage}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
