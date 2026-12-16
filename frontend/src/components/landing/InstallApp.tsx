import { useState } from 'react';
import { Download, Share } from 'lucide-react';
import { promptInstall, useInstall } from '../../services/pwa';

/** "Install NEXUS" button on the home page; on iPhone a short Add to Home Screen hint instead. */
export function InstallApp() {
  const { canInstall, installed, ios } = useInstall();
  const [iosHint, setIosHint] = useState(false);
  if (installed) return null;
  if (!canInstall && !ios) return null;
  return (
    <div className="mt-6 flex flex-col items-center gap-2" data-testid="install-app">
      <button
        type="button"
        onClick={() => (canInstall ? void promptInstall() : setIosHint((v) => !v))}
        className="inline-flex items-center gap-2 border border-cyan/35 bg-cyan/[0.05] px-4 py-2 font-mono text-[10.5px] uppercase tracking-[0.18em] text-cyan transition-colors hover:bg-cyan/[0.12]"
      >
        <Download className="h-3.5 w-3.5" aria-hidden /> Install NEXUS app · works offline
      </button>
      {iosHint && (
        <p className="flex items-center gap-1.5 text-center text-xs text-ink-2">
          In Safari tap <Share className="inline h-3.5 w-3.5 text-cyan" aria-label="Share" /> Share, then “Add to Home Screen”.
        </p>
      )}
    </div>
  );
}
