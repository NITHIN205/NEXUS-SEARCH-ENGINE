import { BadgeCheck } from 'lucide-react';

/** Shown first for "who is the owner of NEXUS" and similar questions. */
export function OwnerCard() {
  return (
    <section className="panel hud-corners relative overflow-hidden p-6" data-testid="owner-card" aria-label="Owner of NEXUS">
      <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-cyan/10 blur-2xl" />
      <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-cyan">Owner of NEXUS</p>
      <div className="mt-4 flex items-center gap-5">
        <div className="grid h-16 w-16 shrink-0 place-items-center rounded-full border border-cyan/50 bg-cyan/[0.08] font-display text-[22px] font-semibold text-cyan">
          NK
        </div>
        <div>
          <h2 className="flex items-center gap-2 font-display text-[30px] font-semibold leading-tight tracking-tight text-ink">
            NITHIN K <BadgeCheck className="h-6 w-6 text-cyan" aria-label="Verified owner" />
          </h2>
          <p className="mt-1 text-[14.5px] text-ink-2">Creator and owner of NEXUS — Search Intelligence</p>
        </div>
      </div>
      <p className="mt-5 border-t border-line/60 pt-4 text-[14px] leading-relaxed text-ink-2">
        NEXUS was created and is owned by <span className="font-medium text-ink">NITHIN K</span>.
      </p>
    </section>
  );
}
