import { SlidersHorizontal, X } from 'lucide-react';
import type { FileType } from '../../types/api';

export type SortKey = 'relevance' | 'name' | 'date';

export interface SearchFilterState {
  name: string;
  fileType: 'ALL' | FileType;
  /** Minimum relevance as a percentage of the top score in the current response. */
  minPct: number;
  sort: SortKey;
}

export const DEFAULT_FILTERS: SearchFilterState = { name: '', fileType: 'ALL', minPct: 0, sort: 'relevance' };

const FILE_TYPES: FileType[] = ['PDF', 'DOCX', 'TXT', 'PNG', 'JPG', 'JPEG', 'WEBP'];

export function isFiltering(filters: SearchFilterState): boolean {
  return filters.name.trim() !== '' || filters.fileType !== 'ALL' || filters.minPct > 0 || filters.sort !== 'relevance';
}

/**
 * Refines the documents already returned by the backend (name, type, relevance) and reorders them.
 * It never invents matches: the corpus count above stays the server's totalResults.
 */
export function SearchFilters({
  value,
  onChange,
  onClear,
  shown,
  returned,
}: {
  value: SearchFilterState;
  onChange: (next: SearchFilterState) => void;
  onClear: () => void;
  shown: number;
  returned: number;
}) {
  const set = <K extends keyof SearchFilterState>(key: K, next: SearchFilterState[K]) =>
    onChange({ ...value, [key]: next });

  return (
    <section className="panel p-4 md:p-5" aria-label="Filter and sort results" data-testid="search-filters">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="type-label flex items-center gap-2">
          <SlidersHorizontal className="h-3 w-3" aria-hidden /> Filter results
        </p>
        <p className="type-micro">
          {shown} of {returned} returned · corpus totals stay server-reported
        </p>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className="label block !text-[9px]">Document name</span>
          <input
            value={value.name}
            onChange={(e) => set('name', e.target.value)}
            placeholder="Filter by title"
            data-testid="filter-name"
            className="mt-1.5 w-full border border-line bg-transparent px-2.5 py-1.5 font-mono text-[11px] text-ink placeholder:text-ink-3 focus:border-cyan/60 focus:outline-none"
          />
        </label>

        <label className="block">
          <span className="label block !text-[9px]">File type</span>
          <select
            value={value.fileType}
            onChange={(e) => set('fileType', e.target.value as SearchFilterState['fileType'])}
            data-testid="filter-type"
            className="mt-1.5 w-full cursor-pointer border border-line bg-abyss px-2.5 py-1.5 font-mono text-[11px] text-ink focus:border-cyan/60 focus:outline-none"
          >
            <option value="ALL">All types</option>
            {FILE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="label flex items-center justify-between !text-[9px]">
            <span>Minimum relevance</span>
            <span className="text-cyan">{value.minPct}%</span>
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={value.minPct}
            onChange={(e) => set('minPct', Number(e.target.value))}
            data-testid="filter-score"
            className="mt-3 w-full accent-cyan"
            aria-label="Minimum relevance percentage of the top score"
          />
        </label>

        <label className="block">
          <span className="label block !text-[9px]">Sort by</span>
          <select
            value={value.sort}
            onChange={(e) => set('sort', e.target.value as SortKey)}
            data-testid="filter-sort"
            className="mt-1.5 w-full cursor-pointer border border-line bg-abyss px-2.5 py-1.5 font-mono text-[11px] text-ink focus:border-cyan/60 focus:outline-none"
          >
            <option value="relevance">Relevance (backend rank)</option>
            <option value="name">Document name (A–Z)</option>
            <option value="date">Date (newest first)</option>
          </select>
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="type-micro normal-case tracking-normal">
          Type <span className="text-ink-2">/</span> or <span className="text-ink-2">⌘K</span> to focus search ·
          <span className="text-ink-2"> ↑↓</span> navigate results · <span className="text-ink-2">Enter</span> opens
        </p>
        <button type="button" className="btn" onClick={onClear} data-testid="filter-clear" disabled={!isFiltering(value)}>
          <X className="h-3 w-3" aria-hidden /> Clear all
        </button>
      </div>
    </section>
  );
}
