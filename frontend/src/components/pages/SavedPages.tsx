import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { BookmarkPlus, ChevronDown, ExternalLink, FolderInput, Globe, LoaderCircle, Search, Trash2 } from 'lucide-react';
import { describeError } from '../../services/api';
import {
  deletePage,
  listSavedPages,
  onPagesChanged,
  pageItem,
  savePage,
  searchOffline,
  updatePage,
  type SavedPage,
} from '../../services/offlineLibrary';
import { useOffline } from '../../services/offlineLibrary';

/**
 * Saved webpages: pages kept on this device (text only) to read and search with no internet.
 * Organised in folders; searched by the offline search and used by the local AI.
 */
export function SavedPages() {
  const [pages, setPages] = useState<SavedPage[] | null>(null);
  const [link, setLink] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [folder, setFolder] = useState('All');
  const [open, setOpen] = useState<string | null>(null);
  const offline = useOffline();

  const load = useCallback(() => void listSavedPages().then(setPages, () => setPages([])), []);
  useEffect(() => {
    load();
    return onPagesChanged(load);
  }, [load]);

  const folders = useMemo(() => ['All', ...new Set((pages ?? []).map((p) => p.folder || 'Saved'))], [pages]);
  const shown = useMemo(() => {
    const inFolder = (pages ?? []).filter((p) => folder === 'All' || (p.folder || 'Saved') === folder);
    if (!filter.trim()) return inFolder;
    const hits = searchOffline(inFolder.map(pageItem), filter, 200);
    return hits.map((h) => inFolder.find((p) => `page-${p.id}` === h.doc.key)!).filter(Boolean);
  }, [pages, folder, filter]);

  const add = (e: FormEvent) => {
    e.preventDefault();
    let url = link.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    setSaving(true);
    setError(null);
    savePage(url, folder === 'All' ? 'Saved' : folder)
      .then(() => setLink(''))
      .catch((err) => setError(describeError(err)))
      .finally(() => setSaving(false));
  };

  const move = (p: SavedPage) => {
    const name = window.prompt('Move to folder (type a new name to create one):', p.folder || 'Saved');
    if (name && name.trim()) void updatePage({ ...p, folder: name.trim().slice(0, 40) });
  };

  return (
    <section className="mt-10" data-testid="saved-pages" aria-label="Saved webpages">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
            <Globe className="h-3.5 w-3.5" aria-hidden /> Saved webpages · on this device
          </p>
          <p className="mt-1 text-[13px] text-ink-2">
            Read and search these without internet. The local AI uses them to answer offline. Live websites still need a connection.
          </p>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">{pages?.length ?? 0} saved</span>
      </div>

      <form onSubmit={add} className="flex flex-wrap gap-2">
        <input
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder={offline ? 'Connect to the internet to save new pages' : 'Paste a link to save it for offline reading'}
          disabled={offline}
          className="min-w-[220px] flex-1 border border-line bg-transparent px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-cyan/60 focus:outline-none"
          data-testid="save-link-input"
        />
        <button type="submit" disabled={saving || offline || !link.trim()} className="btn btn-primary">
          {saving ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <BookmarkPlus className="h-3.5 w-3.5" aria-hidden />}
          Save page
        </button>
      </form>
      {error && <p className="mt-2 text-xs text-[#ff8aa0]">{error}</p>}

      {pages && pages.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <label className="flex min-w-[200px] flex-1 items-center gap-2 border border-line/70 px-3 py-1.5">
            <Search className="h-3.5 w-3.5 text-ink-3" aria-hidden />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search saved pages"
              className="w-full bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none"
              aria-label="Search saved pages"
            />
          </label>
          <select
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            className="border border-line/70 bg-abyss px-2 py-1.5 font-mono text-xs text-ink"
            aria-label="Folder"
          >
            {folders.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </div>
      )}

      {pages && pages.length === 0 && (
        <p className="mt-4 border border-line/50 px-4 py-3 text-[13px] text-ink-3">
          Nothing saved yet. Use “Save offline” under any web result, or paste a link above.
        </p>
      )}

      <ul className="mt-3 divide-y divide-line/40 border-y border-line/40">
        {shown.map((p) => (
          <li key={p.id} className="py-3" data-testid="saved-page">
            <div className="flex items-start gap-3">
              <button
                type="button"
                onClick={() => setOpen((o) => (o === p.id ? null : p.id))}
                className="min-w-0 flex-1 text-left"
                aria-expanded={open === p.id}
              >
                <span className="flex items-center gap-2 text-[15px] text-ink hover:text-cyan">
                  <span className="min-w-0 truncate">{p.title}</span>
                  <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${open === p.id ? 'rotate-180' : ''}`} aria-hidden />
                </span>
                <span className="block truncate font-mono text-[11px] text-ink-3">
                  {p.folder || 'Saved'} · {p.site} · saved {new Date(p.savedAt).toLocaleDateString()}
                </span>
              </button>
              <div className="flex shrink-0 items-center gap-1">
                {!offline && (
                  <a href={p.url} target="_blank" rel="noopener noreferrer nofollow" className="p-1.5 text-ink-3 hover:text-cyan" aria-label="Open the live page" title="Open the live page (needs internet)">
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </a>
                )}
                <button type="button" onClick={() => move(p)} className="p-1.5 text-ink-3 hover:text-cyan" aria-label="Move to folder" title="Move to folder">
                  <FolderInput className="h-3.5 w-3.5" aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => window.confirm(`Remove “${p.title}” from this device?`) && void deletePage(p.id)}
                  className="p-1.5 text-ink-3 hover:text-signal"
                  aria-label="Remove saved page"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            </div>
            {open === p.id && (
              <article className="mt-3 max-h-[480px] overflow-y-auto whitespace-pre-line border border-line/60 bg-abyss/50 p-4 text-[13.5px] leading-relaxed text-ink-2 scrollbar-thin">
                {p.text}
              </article>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
