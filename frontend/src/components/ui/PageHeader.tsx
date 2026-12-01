import type { ReactNode } from 'react';
import { motion } from 'framer-motion';

interface Props {
  eyebrow: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}

export function PageHeader({ eyebrow, title, description, actions }: Props) {
  return (
    <motion.header
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between"
    >
      <div>
        <p className="label flex items-center gap-3">
          <span className="h-px w-8 bg-cyan/60" aria-hidden />
          {eyebrow}
        </p>
        <h1 className="mt-4 font-display text-4xl font-light uppercase tracking-tight text-ink md:text-6xl">{title}</h1>
        {description && <p className="mt-4 max-w-xl text-sm leading-relaxed text-ink-2 md:text-base">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-3">{actions}</div>}
    </motion.header>
  );
}
