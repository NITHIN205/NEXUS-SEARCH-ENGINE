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
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
      className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between"
    >
      <div>
        <p className="label flex items-center gap-3 !text-[10px]">
          <span className="h-px w-7 bg-cyan/60" aria-hidden />
          {eyebrow}
        </p>
        <h1 className="type-page-title mt-3 uppercase text-ink">{title}</h1>
        {description && <p className="type-snippet mt-3 max-w-2xl">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
    </motion.header>
  );
}
