import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Download, LoaderCircle } from 'lucide-react';
import { faApple, faLinux, faWindows, type IconDefinition } from '@fortawesome/free-brands-svg-icons';

/** Official brand marks (Font Awesome Brands, CC BY 4.0), drawn in the current text colour. */
function BrandIcon({ icon, className }: { icon: IconDefinition; className?: string }) {
  const [w, h, , , path] = icon.icon;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={className} fill="currentColor" aria-hidden>
      {(Array.isArray(path) ? path : [path]).map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
import { PageHeader } from '../components/ui/PageHeader';

const REPO = 'NITHIN205/NEXUS-SEARCH-ENGINE';
const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/tags/desktop`;
const DOWNLOAD = `https://github.com/${REPO}/releases/download/desktop`;

type OsId = 'mac' | 'windows' | 'linux';
interface Item {
  label: string;
  file: string;
}
interface Column {
  os: OsId;
  title: string;
  icon: IconDefinition;
  items: Item[];
  tip: string;
}

const COLUMNS: Column[] = [
  {
    os: 'mac',
    title: 'macOS',
    icon: faApple,
    items: [
      { label: 'Mac (ARM64)', file: 'NEXUS-mac-arm64.dmg' },
      { label: 'Mac (x64)', file: 'NEXUS-mac-x64.dmg' },
      { label: 'Mac Universal', file: 'NEXUS-mac-universal.dmg' },
    ],
    tip: 'First open: right-click NEXUS → Open → Open. If macOS says it is damaged, run  xattr -cr /Applications/NEXUS.app  in Terminal.',
  },
  {
    os: 'windows',
    title: 'Windows',
    icon: faWindows,
    items: [
      { label: 'Windows (x64) (System)', file: 'NEXUS-win-x64-system.exe' },
      { label: 'Windows (x64) (User)', file: 'NEXUS-win-x64-user.exe' },
      { label: 'Windows (ARM64) (System)', file: 'NEXUS-win-arm64-system.exe' },
      { label: 'Windows (ARM64) (User)', file: 'NEXUS-win-arm64-user.exe' },
    ],
    tip: 'System installs for every user on the PC (asks for admin); User installs just for you. If SmartScreen appears: More info → Run anyway.',
  },
  {
    os: 'linux',
    title: 'Linux',
    icon: faLinux,
    items: [
      { label: 'Linux .deb (ARM64)', file: 'NEXUS-linux-arm64.deb' },
      { label: 'Linux .deb (x64)', file: 'NEXUS-linux-x64.deb' },
      { label: 'Linux RPM (ARM64)', file: 'NEXUS-linux-arm64.rpm' },
      { label: 'Linux RPM (x64)', file: 'NEXUS-linux-x64.rpm' },
      { label: 'Linux AppImage (ARM64)', file: 'NEXUS-linux-arm64.AppImage' },
      { label: 'Linux AppImage (x64)', file: 'NEXUS-linux-x64.AppImage' },
    ],
    tip: '.deb for Ubuntu/Debian, RPM for Fedora/openSUSE, AppImage for any distro (chmod +x, then run).',
  },
];

function thisOs(): OsId | null {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('windows')) return 'windows';
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'mac';
  if (ua.includes('linux') && !ua.includes('android')) return 'linux';
  return null;
}

/** Package tools name architectures differently (x86_64, amd64, aarch64): match them all. */
const norm = (name: string) => name.replace(/x86_64|amd64/g, 'x64').replace(/aarch64/g, 'arm64');

const size = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

/** Downloads: the NEXUS desktop app for macOS, Windows and Linux (its own window, works offline). */
export function DownloadsPage() {
  const [assets, setAssets] = useState<Record<string, { name: string; size: number }> | null>(null);
  const [published, setPublished] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const mine = typeof navigator !== 'undefined' ? thisOs() : null;

  useEffect(() => {
    let live = true;
    fetch(RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((rel: { assets: { name: string; size: number }[]; published_at?: string }) => {
        if (!live) return;
        setAssets(Object.fromEntries(rel.assets.map((a) => [norm(a.name), a])));
        setPublished(rel.published_at ?? null);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const columns = [...COLUMNS].sort((a, b) => Number(b.os === mine) - Number(a.os === mine));

  return (
    <div className="relative z-10 mx-auto w-full max-w-[1200px] px-4 pb-24 pt-10 md:px-8" data-testid="downloads">
      <PageHeader
        eyebrow="Desktop // downloads"
        title="Downloads"
        description="NEXUS as an app on your computer: its own window, its own icon, and it works offline after the first start. The library, Wikipedia knowledge, local AI, saved answers and voice recordings all stay on the device."
      />

      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-1 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">
        {mine && (
          <span>
            Detected · <span className="text-cyan">{COLUMNS.find((c) => c.os === mine)?.title}</span>
          </span>
        )}
        {published && <span>Latest build · {new Date(published).toLocaleString()}</span>}
        {!assets && !failed && (
          <span className="flex items-center gap-1.5">
            <LoaderCircle className="h-3 w-3 animate-spin text-cyan" aria-hidden /> Checking the latest builds…
          </span>
        )}
        {failed && <span className="text-amber">Could not check the builds (offline?). The links still work when the files exist.</span>}
      </div>

      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {columns.map(({ os, title, icon, items, tip }, ci) => (
          <motion.section
            key={os}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: ci * 0.06, ease: [0.22, 1, 0.36, 1] }}
            className={`panel hud-corners flex flex-col p-5 ${os === mine ? 'border-cyan/40 shadow-[0_0_60px_-30px_rgba(0,217,245,0.5)]' : ''}`}
            aria-label={`${title} downloads`}
          >
            <h2 className="flex items-center gap-2.5 text-[17px] font-medium text-ink">
              <BrandIcon icon={icon} className={`h-[18px] w-[18px] ${os === mine ? 'text-cyan' : 'text-ink'}`} /> {title}
              {os === mine && <span className="ml-auto font-mono text-[9px] uppercase tracking-[0.18em] text-cyan">Your system</span>}
            </h2>
            <ul className="mt-4 divide-y divide-line/60 border-t border-line/60">
              {items.map(({ label, file }) => {
                const asset = assets?.[file];
                const bytes = asset?.size;
                const ready = assets ? asset != null : true;
                return (
                  <li key={file}>
                    <a
                      href={ready ? `${DOWNLOAD}/${asset?.name ?? file}` : undefined}
                      aria-disabled={!ready}
                      className={`group flex items-center gap-3 py-3.5 text-[14.5px] transition-colors ${
                        ready ? 'text-ink-2 hover:text-cyan' : 'pointer-events-none text-ink-3/60'
                      }`}
                      data-testid="download-link"
                    >
                      <span className="flex-1">{label}</span>
                      <span className="font-mono text-[10px] text-ink-3">{bytes != null ? size(bytes) : assets ? 'building…' : ''}</span>
                      <Download className="h-4 w-4 shrink-0 transition-transform group-hover:translate-y-0.5" aria-hidden />
                    </a>
                  </li>
                );
              })}
            </ul>
            <p className="mt-auto pt-4 text-[12px] leading-relaxed text-ink-3">{tip}</p>
          </motion.section>
        ))}
      </div>

      <p className="mt-8 text-center font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">
        Needs internet once at the first start · then works offline · updates itself from nexus-search-six.vercel.app
      </p>
    </div>
  );
}
