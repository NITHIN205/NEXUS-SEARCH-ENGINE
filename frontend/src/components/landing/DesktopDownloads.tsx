import { Apple, Monitor, Terminal } from 'lucide-react';

const BASE = 'https://github.com/NITHIN205/NEXUS-SEARCH-ENGINE/releases/latest/download';
const APPS = [
  { os: 'windows', label: 'Windows', file: 'NEXUS-win-x64.exe', note: '.exe · Windows 10/11', Icon: Monitor },
  { os: 'mac', label: 'Mac', file: 'NEXUS-mac-universal.dmg', note: '.dmg · Apple Silicon & Intel', Icon: Apple },
  { os: 'linux', label: 'Linux', file: 'NEXUS-linux-x86_64.AppImage', note: '.AppImage · x64', Icon: Terminal },
] as const;

function thisOs(): string {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('windows')) return 'windows';
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'mac';
  if (ua.includes('linux') && !ua.includes('android')) return 'linux';
  return '';
}

/** Desktop app downloads (NEXUS in its own window, works offline). Hidden inside the app and on phones. */
export function DesktopDownloads() {
  if (typeof navigator === 'undefined' || /electron/i.test(navigator.userAgent) || /android|iphone|ipad|ipod/i.test(navigator.userAgent)) return null;
  const mine = thisOs();
  const ordered = [...APPS].sort((a, b) => Number(b.os === mine) - Number(a.os === mine));
  return (
    <div className="mt-6 flex flex-col items-center gap-2.5" data-testid="desktop-downloads">
      <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-3">Download the NEXUS desktop app · own window · works offline</p>
      <div className="flex flex-wrap justify-center gap-2">
        {ordered.map(({ os, label, file, note, Icon }) => (
          <a
            key={os}
            href={`${BASE}/${file}`}
            className={`inline-flex items-center gap-2 border px-3.5 py-2 transition-colors ${
              os === mine ? 'border-cyan/50 bg-cyan/[0.08] text-cyan hover:bg-cyan/[0.15]' : 'border-line/60 text-ink-2 hover:border-cyan/40 hover:text-ink'
            }`}
            title={note}
          >
            <Icon className="h-4 w-4" aria-hidden />
            <span className="flex flex-col items-start leading-tight">
              <span className="font-mono text-[10.5px] uppercase tracking-[0.16em]">{label}</span>
              <span className="text-[10.5px] text-ink-3">{note}</span>
            </span>
          </a>
        ))}
      </div>
    </div>
  );
}
