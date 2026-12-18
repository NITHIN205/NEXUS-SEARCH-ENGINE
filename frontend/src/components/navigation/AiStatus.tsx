import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { BookOpen, Check, Cloud, Cpu, Download, LoaderCircle, Square, Trash2, Wifi, WifiOff } from 'lucide-react';
import { OfflineSetup } from '../landing/OfflineSetup';
import { PACKS, deleteWiki, downloadPack, refreshWikiCount, stopWikiDownload, useWiki } from '../../services/wikiPack';
import {
  NEEDED_BYTES,
  deleteEncyclopedia,
  freeSpace,
  refreshEncCount,
  startEncyclopedia,
  stopEncyclopedia,
  useEncyclopedia,
} from '../../services/encyclopedia';
import { setAiMode, useRouting, type AiMode } from '../../services/aiMode';
import { offlineSyncEnabled, setOfflineSyncEnabled, syncOfflineLibrary } from '../../services/offlineLibrary';
import { checkModels, initLocalAi, modelName, prepareModel, removeModel, selectModel, supportMessage, useLocalAi } from '../../services/localAi';

const MODES: { id: AiMode; label: string; hint: string }[] = [
  { id: 'auto', label: 'Auto', hint: 'Online when the internet and NEXUS server answer; local AI otherwise (and if cloud AI fails).' },
  { id: 'online', label: 'Online', hint: 'Web search and cloud AI only.' },
  { id: 'offline', label: 'Offline', hint: 'Only this device: local AI, saved library and saved pages. Nothing is sent out.' },
];

/** Download, pick and delete local models; shows progress while a model downloads or loads. */
export function ModelManager({ compact = false }: { compact?: boolean }) {
  const s = useLocalAi();
  const busy = s.status === 'downloading' || s.status === 'loading';
  useEffect(() => {
    initLocalAi();
    if (s.support === 'ok') void checkModels();
  }, [s.support]);

  if (s.support !== 'ok') {
    return <p className="text-xs leading-relaxed text-ink-2">{supportMessage(s.support)}</p>;
  }
  return (
    <div className="space-y-1.5" data-testid="model-manager">
      {s.models.map((m) => {
        const selected = s.model === m.id;
        const cached = !!s.cached[m.id];
        return (
          <div
            key={m.id}
            className={`flex items-center gap-2 border px-2.5 py-2 ${selected ? 'border-cyan/50 bg-cyan/[0.05]' : 'border-line/60'}`}
          >
            <button
              type="button"
              onClick={() => selectModel(m.id)}
              className="min-w-0 flex-1 text-left"
              aria-pressed={selected}
              title={`Use ${m.name} for local answers`}
            >
              <span className="flex items-center gap-1.5 text-[13px] text-ink">
                {selected && <Check className="h-3 w-3 text-cyan" aria-hidden />} {m.name}
                {cached && <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-cyan/80">· on device</span>}
              </span>
              {!compact && (
                <span className="block truncate text-[11px] text-ink-3">
                  {m.note}
                  {m.vramMB ? ` · needs ~${(m.vramMB / 1024).toFixed(1)} GB graphics memory` : ''}
                </span>
              )}
            </button>
            {cached ? (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Delete ${m.name} from this device? You can download it again later.`)) void removeModel(m.id);
                }}
                disabled={busy}
                className="p-1 text-ink-3 transition-colors hover:text-signal disabled:opacity-40"
                aria-label={`Delete ${m.name} from this device`}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  selectModel(m.id);
                  void prepareModel(m.id).catch(() => undefined);
                }}
                disabled={busy || !navigator.onLine}
                className="inline-flex items-center gap-1 border border-cyan/40 px-2 py-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-cyan transition-colors hover:bg-cyan/10 disabled:opacity-40"
                title={navigator.onLine ? `Download ${m.name}` : 'Connect to the internet to download'}
                data-testid={`download-${m.id}`}
              >
                <Download className="h-3 w-3" aria-hidden /> Get
              </button>
            )}
          </div>
        );
      })}
      {busy && (
        <div className="pt-1" data-testid="model-progress">
          <div className="h-1 w-full bg-line/40">
            <div className="h-1 bg-cyan transition-[width] duration-300" style={{ width: `${Math.round(s.progress * 100)}%` }} />
          </div>
          <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-ink-2">
            <LoaderCircle className="h-3 w-3 shrink-0 animate-spin text-cyan" aria-hidden />
            <span className="truncate">
              {s.status === 'downloading' ? 'Downloading' : 'Loading'} {modelName(s.model)} · {Math.round(s.progress * 100)}%
            </span>
          </p>
          {s.progressText && <p className="mt-0.5 truncate font-mono text-[9.5px] text-ink-3">{s.progressText}</p>}
        </div>
      )}
      {s.error && <p className="text-xs text-[#ff8aa0]">{s.error}</p>}
    </div>
  );
}

/** Offline Wikipedia packs: download (resumable), progress, delete. */
export function WikiManager() {
  const w = useWiki();
  useEffect(() => void refreshWikiCount(), []);
  const busy = w.status === 'listing' || w.status === 'downloading';
  return (
    <div className="space-y-1.5" data-testid="wiki-manager">
      <p className="text-[11.5px] leading-relaxed text-ink-3">
        {w.count > 0 ? `${w.count.toLocaleString()} articles on this device. ` : ''}Lets offline search and the local AI answer from real
        Wikipedia articles with no internet.
      </p>
      {PACKS.map((p) => {
        const done = w.done.includes(p.id);
        const active = busy && w.pack === p.id;
        return (
          <div key={p.id} className={`flex items-center gap-2 border px-2.5 py-2 ${done ? 'border-cyan/40' : 'border-line/60'}`}>
            <div className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-[13px] text-ink">
                {done && <Check className="h-3 w-3 text-cyan" aria-hidden />} {p.name}
              </span>
              <span className="block text-[11px] leading-snug text-ink-3">{p.note}</span>
            </div>
            {active ? (
              <button type="button" onClick={stopWikiDownload} className="inline-flex items-center gap-1 border border-line/60 px-2 py-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-2">
                <Square className="h-3 w-3" aria-hidden /> Stop
              </button>
            ) : (
              !done && (
                <button
                  type="button"
                  onClick={() => void downloadPack(p.id)}
                  disabled={busy || !navigator.onLine}
                  className="inline-flex items-center gap-1 border border-cyan/40 px-2 py-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-cyan transition-colors hover:bg-cyan/10 disabled:opacity-40"
                  data-testid={`wiki-get-${p.id}`}
                >
                  <Download className="h-3 w-3" aria-hidden /> Get
                </button>
              )
            )}
          </div>
        );
      })}
      {busy && (
        <div className="pt-1" data-testid="wiki-progress">
          <div className="h-1 w-full bg-line/40">
            <div className="h-1 bg-cyan transition-[width] duration-300" style={{ width: `${w.total ? Math.round((w.progress / w.total) * 100) : 0}%` }} />
          </div>
          <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-ink-2">
            <LoaderCircle className="h-3 w-3 animate-spin text-cyan" aria-hidden />
            {w.status === 'listing' ? 'Getting the article list…' : `Downloading articles · ${w.progress.toLocaleString()} / ${w.total.toLocaleString()}`}
          </p>
        </div>
      )}
      {w.status === 'indexing' && (
        <p className="flex items-center gap-1.5 font-mono text-[10px] text-ink-2">
          <LoaderCircle className="h-3 w-3 animate-spin text-cyan" aria-hidden /> Preparing offline Wikipedia for search…
        </p>
      )}
      {w.error && <p className="text-xs text-[#ff8aa0]">{w.error}</p>}
      <AllWikipedia />
      {w.count > 0 && !busy && (
        <button
          type="button"
          onClick={() => window.confirm('Delete all offline Wikipedia articles from this device?') && void deleteWiki()}
          className="inline-flex items-center gap-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3 hover:text-signal"
        >
          <Trash2 className="h-3 w-3" aria-hidden /> Delete offline Wikipedia
        </button>
      )}
    </div>
  );
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(bytes < 10 * 1024 ** 3 ? 1 : 0)} GB`;

/** "All of Wikipedia": the opening section of every English article, downloaded in the background. */
function AllWikipedia() {
  const e = useEncyclopedia();
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => void refreshEncCount(), []);
  const running = e.status === 'listing' || e.status === 'downloading' || e.status === 'stopping';
  const pct = Math.floor(e.progress * 1000) / 10;

  const start = async () => {
    setNote(null);
    const free = await freeSpace();
    if (free != null && free < NEEDED_BYTES && !e.partial) {
      const ok = window.confirm(
        `This browser can only give NEXUS about ${gb(free)} of space, and all of Wikipedia needs up to ${gb(NEEDED_BYTES)}. ` +
          'The download will stop when the space runs out (everything saved until then still works). Start anyway?',
      );
      if (!ok) return;
    }
    startEncyclopedia();
  };

  return (
    <div className={`border px-2.5 py-2 ${e.complete ? 'border-cyan/40' : 'border-line/60'}`} data-testid="all-wikipedia">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[13px] text-ink">
            {e.complete && <Check className="h-3 w-3 text-cyan" aria-hidden />} All of Wikipedia · every English article
          </span>
          <span className="block text-[11px] leading-snug text-ink-3">
            The opening section of all ~7.6 million articles, from Wikimedia&apos;s official dataset. Several GB to download and up to{' '}
            {gb(NEEDED_BYTES)} of space: best on a laptop. Runs in the background; stop and continue any time.
          </span>
        </div>
        {running ? (
          <button
            type="button"
            onClick={stopEncyclopedia}
            disabled={e.status === 'stopping'}
            className="inline-flex items-center gap-1 border border-line/60 px-2 py-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-2 disabled:opacity-40"
          >
            <Square className="h-3 w-3" aria-hidden /> {e.status === 'stopping' ? 'Stopping' : 'Stop'}
          </button>
        ) : (
          !e.complete && (
            <button
              type="button"
              onClick={() => void start()}
              disabled={!navigator.onLine}
              className="inline-flex items-center gap-1 border border-cyan/40 px-2 py-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-cyan transition-colors hover:bg-cyan/10 disabled:opacity-40"
              data-testid="all-wikipedia-get"
            >
              <Download className="h-3 w-3" aria-hidden /> {e.partial ? 'Continue' : 'Get'}
            </button>
          )
        )}
      </div>
      {(running || e.partial) && (
        <div className="pt-2" data-testid="all-wikipedia-progress">
          <div className="h-1 w-full bg-line/40">
            <div className="h-1 bg-cyan transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-ink-2">
            {running && <LoaderCircle className="h-3 w-3 animate-spin text-cyan" aria-hidden />}
            {e.status === 'listing'
              ? 'Finding the Wikipedia files…'
              : `${e.count.toLocaleString()} articles saved · ${pct}%${running ? '' : ' · paused'}`}
          </p>
        </div>
      )}
      {e.complete && (
        <p className="mt-1 font-mono text-[10px] text-ink-2">{e.count.toLocaleString()} articles on this device · text CC BY-SA 4.0</p>
      )}
      {e.error && <p className="mt-1 text-xs text-[#ff8aa0]">{e.error}</p>}
      {note && <p className="mt-1 text-xs text-ink-2">{note}</p>}
      {e.count > 0 && !running && (
        <button
          type="button"
          onClick={() =>
            window.confirm('Delete all of offline Wikipedia (every article opening) from this device?') &&
            void deleteEncyclopedia().then(() => setNote('Deleted.'))
          }
          className="mt-1.5 inline-flex items-center gap-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3 hover:text-signal"
        >
          <Trash2 className="h-3 w-3" aria-hidden /> Delete all of Wikipedia
        </button>
      )}
    </div>
  );
}

/** Small nav chip: current AI mode and engine; opens the mode switch and model manager. */
export function AiStatus() {
  const r = useRouting();
  const s = useLocalAi();
  const [open, setOpen] = useState(false);
  const [sync, setSync] = useState(offlineSyncEnabled);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => initLocalAi(), []);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const busy = s.status === 'downloading' || s.status === 'loading';
  const label =
    busy ? `${Math.round(s.progress * 100)}%` : r.ai === 'local' ? 'Local AI' : r.ai === 'cloud' ? 'Cloud AI' : r.deviceOnly ? 'Offline answers' : 'No AI';
  const color = r.ai === 'local' ? 'text-amber' : r.ai === 'cloud' ? 'text-cyan' : 'text-ink-3';
  const Icon = r.ai === 'local' ? Cpu : r.ai === 'cloud' ? Cloud : WifiOff;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={`AI mode: ${r.mode} · ${label}`}
        className={`flex items-center gap-1.5 border border-line/60 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.16em] transition-colors hover:border-cyan/50 sm:text-[9.5px] ${color}`}
        data-testid="ai-status"
      >
        {busy ? <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden /> : <Icon className="h-3 w-3" aria-hidden />}
        <span className="hidden lg:inline">{r.mode} ·</span> {label}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="glass absolute right-0 top-full z-50 mt-3 max-h-[calc(100vh-90px)] w-[min(92vw,380px)] overflow-y-auto border-cyan/25 !bg-[#080b0f]/97 p-4 scrollbar-thin"
            data-testid="ai-status-panel"
          >
            <div className="mb-4 border-b border-line/50 pb-4">
              <OfflineSetup compact />
            </div>
            <p className="label mb-2">AI mode</p>
            <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="AI mode">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={r.mode === m.id}
                  onClick={() => setAiMode(m.id)}
                  title={m.hint}
                  className={`px-2 py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] ${
                    r.mode === m.id ? 'bg-cyan text-void' : 'border border-line/60 text-ink-2 hover:text-ink'
                  }`}
                  data-testid={`ai-mode-${m.id}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11.5px] leading-relaxed text-ink-3">{MODES.find((m) => m.id === r.mode)?.hint}</p>

            <ul className="mt-3 space-y-1 border-t border-line/50 pt-3 font-mono text-[10.5px] text-ink-2">
              <li className="flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  {r.internet ? <Wifi className="h-3 w-3 text-cyan" aria-hidden /> : <WifiOff className="h-3 w-3 text-signal" aria-hidden />} Internet
                </span>
                <span className={r.internet ? 'text-cyan' : 'text-[#ff8aa0]'}>{r.internet ? 'connected' : 'offline'}</span>
              </li>
              <li className="flex items-center justify-between">
                <span>Web search + cloud AI (NEXUS server)</span>
                <span className={r.server === 'up' ? 'text-cyan' : r.server === 'down' ? 'text-[#ff8aa0]' : 'text-ink-3'}>
                  {r.server === 'up' ? 'available' : r.server === 'down' ? 'unavailable' : 'checking'}
                </span>
              </li>
              <li className="flex items-center justify-between">
                <span>Local model</span>
                <span className={r.localAvailable ? 'text-amber' : 'text-ink-3'}>
                  {r.localAvailable ? `${modelName(s.model)}${s.loaded === s.model ? ' · loaded' : ' · on device'}` : 'not downloaded'}
                </span>
              </li>
              <li className="flex items-center justify-between">
                <span>Answering now</span>
                <span className={color}>{r.ai === 'local' ? `Local · ${modelName(s.model)}` : r.ai === 'cloud' ? 'Cloud AI' : 'none'}</span>
              </li>
            </ul>

            <label className="mt-3 flex cursor-pointer items-start gap-2 text-[11.5px] leading-snug text-ink-2">
              <input
                type="checkbox"
                checked={sync}
                onChange={(e) => {
                  setSync(e.target.checked);
                  setOfflineSyncEnabled(e.target.checked);
                  if (e.target.checked) void syncOfflineLibrary(true).catch(() => undefined);
                }}
                className="mt-0.5 accent-[#00d9f5]"
                data-testid="offline-sync-toggle"
              />
              Keep a copy of the shared library on this device for offline search (your private documents are never copied)
            </label>

            <p className="label mb-2 mt-4">Local models (run on this device)</p>
            <ModelManager compact />

            <p className="label mb-2 mt-4 flex items-center gap-1.5">
              <BookOpen className="h-3 w-3" aria-hidden /> Offline knowledge (Wikipedia)
            </p>
            <WikiManager />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
