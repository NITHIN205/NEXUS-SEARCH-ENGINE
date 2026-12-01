import { Fragment } from 'react';
import type { Highlight } from '../../types/api';

/** Renders the server-generated snippet, marking the exact character ranges the server reported. */
export function HighlightedSnippet({ text, highlights }: { text: string; highlights: Highlight[] }) {
  const ordered = [...highlights]
    .filter((h) => h.start >= 0 && h.end <= text.length && h.end > h.start)
    .sort((a, b) => a.start - b.start);
  const parts: { text: string; hit: boolean }[] = [];
  let cursor = 0;
  for (const h of ordered) {
    if (h.start < cursor) continue;
    if (h.start > cursor) parts.push({ text: text.slice(cursor, h.start), hit: false });
    parts.push({ text: text.slice(h.start, h.end), hit: true });
    cursor = h.end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false });

  return (
    <p className="text-sm leading-relaxed text-ink-2">
      {parts.map((part, i) =>
        part.hit ? (
          <mark key={i} className="mark-hit">
            {part.text}
          </mark>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        ),
      )}
    </p>
  );
}
