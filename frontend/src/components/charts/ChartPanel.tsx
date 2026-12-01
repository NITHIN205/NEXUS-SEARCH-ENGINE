import type { ReactNode } from 'react';

export function ChartPanel({
  title,
  subtitle,
  children,
  className = '',
  testId,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <section className={`panel flex flex-col p-5 md:p-6 ${className}`} data-testid={testId}>
      <header className="relative mb-4">
        <h2 className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink">{title}</h2>
        {subtitle && <p className="mt-1.5 font-mono text-[9.5px] uppercase tracking-[0.1em] text-ink-3">{subtitle}</p>}
      </header>
      <div className="relative min-h-0 flex-1">{children}</div>
    </section>
  );
}
