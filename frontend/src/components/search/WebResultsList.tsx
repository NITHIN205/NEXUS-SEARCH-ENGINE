import { SavePageButton } from './SavePageButton';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Globe, LoaderCircle } from 'lucide-react';
import { faviconUrl, searchWeb, type WebResultItem } from '../../services/webService';
import { isAbortError } from '../../services/api';
import { ErrorNotice } from '../ui/ErrorNotice';

interface Props {
  query: string;
  /** Show only the first few results, with a link to the full list. */
  compact?: boolean;
  limit?: number;
  onSeeAll?: () => void;
}

/**
 * An ordinary list of web results, like a search engine's: site, address, title and a short description,
 * with "More results" to load the next page.
 */
export function WebResultsList({ query, compact = false, limit = 5, onSeeAll }: Props) {
  const [items, setItems] = useState<WebResultItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [note, setNote] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  const load = (p: number) => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    setLoading(true);
    setError(null);
    searchWeb(query, p, ctrl.signal)
      .then((r) => {
        setItems((prev) => {
          if (p === 1) return r.results;
          const seen = new Set(prev.map((x) => x.url));
          return [...prev, ...r.results.filter((x) => !seen.has(x.url))];
        });
        setPage(p);
        setHasMore(r.hasMore);
        setNote(r.results.length === 0 ? r.note : null);
      })
      .catch((err) => {
        if (!isAbortError(err)) setError(err);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
  };

  useEffect(() => {
    setItems([]);
    load(1);
    return () => controller.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const shown = compact ? items.slice(0, limit) : items;

  return (
    <section className={compact ? 'mb-8' : ''} data-testid={compact ? 'web-list-compact' : 'web-list'} aria-label="Web results">
      {compact && (
        <p className="mb-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-2">
          <Globe className="h-3.5 w-3.5 text-cyan" aria-hidden /> Top web results
        </p>
      )}

      {error != null && <ErrorNotice error={error} onRetry={() => load(items.length ? page + 1 : 1)} compact />}
      {note && <p className="border border-line/50 px-4 py-3 text-[13px] text-ink-2">{note}</p>}

      {shown.length > 0 && (
        <ol className={compact ? 'divide-y divide-line/40 border border-line/60' : 'space-y-7'}>
          {shown.map((r) => (
            <li key={r.url} className={compact ? 'px-4 py-3' : ''} data-testid="web-list-item">
              <a href={r.url} rel="noopener noreferrer nofollow" className="group block">
                <span className="flex min-w-0 items-center gap-2.5">
                  <Favicon site={r.site} />
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] text-ink">{r.site}</span>
                    <span className="block truncate font-mono text-[11px] text-ink-3">{displayUrl(r.url)}</span>
                  </span>
                </span>
                <span
                  className={`mt-1.5 block font-medium leading-snug text-[#8ab4f8] group-hover:underline ${compact ? 'text-[15px]' : 'text-[18px]'}`}
                >
                  {r.title}
                </span>
              </a>
              {r.snippet && (
                <p className={`mt-1 leading-relaxed text-ink-2 ${compact ? 'line-clamp-2 text-[12.5px]' : 'text-[14px]'}`}>
                  {r.published && <span className="text-ink-3">{shortDate(r.published)} — </span>}
                  {r.snippet}
                </p>
              )}
              <div className="mt-1.5">
                <SavePageButton url={r.url} />
              </div>
            </li>
          ))}
        </ol>
      )}

      {loading && (
        <p className="mt-4 flex items-center gap-2 font-mono text-[11px] text-ink-3">
          <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> Searching the web…
        </p>
      )}

      {compact && items.length > 0 && onSeeAll && (
        <button type="button" onClick={onSeeAll} className="btn mt-3" data-testid="web-see-all">
          All web results <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </button>
      )}
      {!compact && !loading && hasMore && items.length > 0 && (
        <button type="button" onClick={() => load(page + 1)} className="btn mt-10" data-testid="web-more">
          More results
        </button>
      )}
    </section>
  );
}

function Favicon({ site }: { site: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-white/[0.06]">
      {failed ? (
        <Globe className="h-3.5 w-3.5 text-ink-3" aria-hidden />
      ) : (
        <img src={faviconUrl(site)} alt="" width={16} height={16} className="h-4 w-4" loading="lazy" onError={() => setFailed(true)} />
      )}
    </span>
  );
}

/** "https://www.site.com/a/b?x" → "site.com › a › b" */
function displayUrl(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean).slice(0, 3).map((p) => decodeURIComponent(p));
    return [u.hostname.replace(/^www\./, ''), ...parts].join(' › ');
  } catch {
    return url;
  }
}

function shortDate(published: string): string {
  const d = new Date(published);
  return Number.isNaN(d.getTime()) ? published : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
