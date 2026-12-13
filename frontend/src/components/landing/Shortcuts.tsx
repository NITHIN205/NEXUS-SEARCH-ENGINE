import { useState } from 'react';
import { Globe, X } from 'lucide-react';
import { faviconUrl } from '../../services/webService';
import { hostOf, loadShortcuts, saveShortcuts, type Shortcut } from '../../utils/shortcuts';

/**
 * Website shortcuts on the home page, like a browser's new-tab page. Each person can remove tiles; the
 * choice is kept in this browser only. When no tiles are left, nothing is shown.
 */
export function Shortcuts() {
  const [items, setItems] = useState<Shortcut[]>(() => loadShortcuts());

  const remove = (url: string) => {
    const next = items.filter((x) => x.url !== url);
    setItems(next);
    saveShortcuts(next);
  };

  if (items.length === 0) return null;

  return (
    <div className="w-full" data-testid="shortcuts">
      <ul className="flex flex-wrap justify-center gap-3">
        {items.map((s) => (
          <li key={s.url} className="group relative">
            <a
              href={s.url}
              rel="noopener noreferrer"
              className="flex w-[88px] flex-col items-center gap-2 rounded-lg px-2 py-3 transition-colors hover:bg-white/[0.05]"
              data-testid="shortcut"
            >
              <Icon url={s.url} />
              <span className="w-full truncate text-center text-[12px] text-ink-2 group-hover:text-ink">{s.name}</span>
            </a>
            <button
              type="button"
              onClick={() => remove(s.url)}
              className="absolute right-1 top-1 rounded-full bg-abyss/90 p-1 text-ink-3 opacity-60 transition-opacity hover:text-signal group-hover:opacity-100 sm:opacity-0"
              aria-label={`Remove ${s.name}`}
              title="Remove"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Icon({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-white/[0.07]">
      {failed ? (
        <Globe className="h-5 w-5 text-ink-3" aria-hidden />
      ) : (
        <img src={faviconUrl(hostOf(url))} alt="" width={22} height={22} className="h-[22px] w-[22px]" onError={() => setFailed(true)} />
      )}
    </span>
  );
}
