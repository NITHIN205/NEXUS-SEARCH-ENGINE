import type { DashboardStats } from '../../types/api';
import { formatDateTime, formatMs } from '../../utils/format';
import { ChartPanel } from '../charts/ChartPanel';
import { SERIES } from '../charts/palette';

export function RecentSearches({ data, onRun }: { data: DashboardStats['recentSearches']; onRun: (query: string, algorithm: string) => void }) {
  return (
    <ChartPanel title="Recent searches" subtitle="Newest first, from the search history table" className="lg:col-span-2" testId="recent-searches">
      {data.length === 0 ? (
        <p className="py-10 text-center font-mono text-xs text-ink-3">No searches recorded yet.</p>
      ) : (
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full min-w-[520px] text-left">
            <thead>
              <tr className="border-b border-line">
                {['Query', 'Algorithm', 'Matches', 'Time', 'When'].map((h) => (
                  <th key={h} scope="col" className="label !text-[10px] py-2 pr-4 font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.id} className="border-b border-line/60 last:border-b-0">
                  <td className="max-w-[260px] py-2.5 pr-4">
                    <button
                      onClick={() => onRun(s.query, s.algorithm)}
                      className="block truncate text-left text-sm text-ink hover:text-cyan"
                      title="Run this search again"
                    >
                      {s.query}
                    </button>
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-xs text-ink-2">
                    <span className="mr-2 inline-block h-2 w-2" style={{ background: SERIES[s.algorithm] }} aria-hidden />
                    {s.algorithm}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-xs text-ink-2">{s.resultCount}</td>
                  <td className="py-2.5 pr-4 font-mono text-xs text-ink-2">{formatMs(s.executionTimeMs)}</td>
                  <td className="py-2.5 font-mono text-xs text-ink-3">{formatDateTime(s.searchedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </ChartPanel>
  );
}
