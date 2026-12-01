import { useMemo } from 'react';

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Highlights whole-word query terms in arbitrary text using the existing cyan `mark-hit` style.
 * The original text is preserved exactly; only `<mark>` wrappers are added.
 */
export function HighlightedText({
  text,
  terms,
  className,
}: {
  text: string;
  terms: string[];
  className?: string;
}) {
  const parts = useMemo(() => {
    const unique = [...new Set(terms.map((t) => t.trim()).filter((t) => t.length > 1))].sort(
      (a, b) => b.length - a.length,
    );
    if (unique.length === 0) return [text];
    const pattern = new RegExp(`\\b(${unique.map(escapeRegExp).join('|')})\\b`, 'gi');
    return text.split(pattern);
  }, [text, terms]);

  if (parts.length === 1) return <span className={className}>{text}</span>;

  return (
    <span className={className}>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="mark-hit">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </span>
  );
}
