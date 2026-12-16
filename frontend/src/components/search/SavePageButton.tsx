import { useEffect, useState } from 'react';
import { BookmarkCheck, BookmarkPlus, LoaderCircle } from 'lucide-react';
import { isPageSaved, onPagesChanged, savePage } from '../../services/offlineLibrary';
import { describeError } from '../../services/api';

/** "Save offline" on a web result: keeps the page's text on this device to read and search without internet. */
export function SavePageButton({ url }: { url: string }) {
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const check = () => void isPageSaved(url).then((s) => setState((cur) => (s ? 'saved' : cur === 'saved' ? 'idle' : cur)), () => undefined);
    check();
    return onPagesChanged(check);
  }, [url]);
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={state === 'saving' || state === 'saved' || !navigator.onLine}
        onClick={() => {
          setState('saving');
          setError(null);
          savePage(url).then(
            () => setState('saved'),
            (e) => {
              setState('error');
              setError(describeError(e));
            },
          );
        }}
        className={`inline-flex items-center gap-1 font-mono text-[9.5px] uppercase tracking-[0.14em] transition-colors ${
          state === 'saved' ? 'text-amber' : 'text-ink-3 hover:text-cyan'
        } disabled:cursor-default`}
        title={state === 'saved' ? 'Saved on this device · open it in Documents → Saved webpages' : 'Save this page to read and search offline'}
        data-testid="save-offline"
      >
        {state === 'saving' ? (
          <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
        ) : state === 'saved' ? (
          <BookmarkCheck className="h-3 w-3" aria-hidden />
        ) : (
          <BookmarkPlus className="h-3 w-3" aria-hidden />
        )}
        {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved offline' : 'Save offline'}
      </button>
      {error && <span className="text-[11px] text-[#ff8aa0]">{error}</span>}
    </span>
  );
}
