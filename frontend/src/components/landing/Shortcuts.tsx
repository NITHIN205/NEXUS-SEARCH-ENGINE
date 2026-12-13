import { useState } from 'react';
import { Globe, Plus, X } from 'lucide-react';
import { faviconUrl } from '../../services/webService';
import { MAX_SHORTCUTS, hostOf, loadShortcuts, normalizeUrl, saveShortcuts, type Shortcut } from '../../utils/shortcuts';

/**
 * The user's own website shortcuts on the home page, like a browser's new-tab page. Each person adds and
 * removes their own; they are kept in this browser only.
 */
export function Shortcuts() {
  const [items, setItems] = useState<Shortcut[]>(() => loadShortcuts());
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);

  const update = (next: Shortcut[]) => {
    setItems(next);
    saveShortcuts(next);
  };

  const add = () => {
    const clean = normalizeUrl(url);
    if (!clean) {
      setError('Enter a website address, like youtube.com');
      return;
    }
    const label = name.trim() || prettyName(hostOf(clean));
    update([...items.filter((s) => s.url !== clean), { name: label.slice(0, 30), url: clean }]);
    setName('');
    setUrl('');
    setError(null);
    setAdding(false);
  };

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
              onClick={() => update(items.filter((x) => x.url !== s.url))}
              className="absolute right-1 top-1 rounded-full bg-abyss/90 p-1 text-ink-3 opacity-60 transition-opacity hover:text-signal group-hover:opacity-100 sm:opacity-0"
              aria-label={`Remove ${s.name}`}
              title="Remove"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </li>
        ))}
        {items.length < MAX_SHORTCUTS && !adding && (
          <li>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="flex w-[88px] flex-col items-center gap-2 rounded-lg px-2 py-3 text-ink-3 transition-colors hover:bg-white/[0.05] hover:text-ink"
              data-testid="shortcut-add"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full border border-dashed border-line-strong">
                <Plus className="h-4 w-4" aria-hidden />
              </span>
              <span className="text-[12px]">Add shortcut</span>
            </button>
          </li>
        )}
      </ul>

      {adding && (
        <form
          className="mx-auto mt-4 flex max-w-xl flex-col gap-2 border border-line/70 bg-abyss/70 p-4 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
          data-testid="shortcut-form"
        >
          <input
            className="field w-full !text-sm !tracking-normal sm:w-40"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name (optional)"
            maxLength={30}
            aria-label="Shortcut name"
          />
          <input
            className="field w-full flex-1 !text-sm !tracking-normal"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
            }}
            placeholder="Website, e.g. youtube.com"
            aria-label="Shortcut website"
            autoFocus
            data-testid="shortcut-url"
          />
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary" data-testid="shortcut-save">
              Add
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setAdding(false);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && <p className="mt-2 text-center text-xs text-signal">{error}</p>}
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

/** "mail.google.com" → "Google", "vtu.ac.in" → "Vtu", "irctc.co.in" → "Irctc". */
function prettyName(host: string): string {
  const parts = host.split('.');
  const secondLevel = ['ac', 'co', 'gov', 'org', 'edu', 'net', 'com', 'nic', 'res', 'gen', 'firm', 'ind'];
  const countryStyle = parts.length >= 3 && parts[parts.length - 1].length === 2 && secondLevel.includes(parts[parts.length - 2]);
  const base = (countryStyle ? parts[parts.length - 3] : parts[parts.length - 2]) ?? host;
  return base.charAt(0).toUpperCase() + base.slice(1);
}
