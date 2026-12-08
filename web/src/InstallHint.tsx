import { Share, X } from 'lucide-react';
import { useState } from 'react';
import { Logo } from './ui.tsx';

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);
const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

function dismissed() {
  try {
    return localStorage.getItem('kdeko-install-hint') === 'hidden';
  } catch {
    return false;
  }
}

/** On iPhone, iPad and Android browsers, explains how to install KDEKO as a Home Screen app. */
export function InstallHint({ compact = false }: { compact?: boolean }) {
  const [hidden, setHidden] = useState(dismissed);
  if (standalone || hidden || !(isIOS || isAndroid)) return null;

  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem('kdeko-install-hint', 'hidden');
    } catch {}
  };

  return (
    <div className={`kd-in flex items-start gap-3 rounded-lg border border-line bg-card p-3 text-sm ${compact ? '' : 'mx-4 mt-3 sm:mx-10'}`} role="note">
      <Logo size={28} />
      <div className="min-w-0 flex-1">
        <div className="font-medium">Install KDEKO as an app</div>
        <div className="text-muted">
          {isIOS ? (
            <>
              Tap <Share size={13} className="mx-0.5 inline -translate-y-px" aria-label="Share" /> then <span className="font-medium text-fg">Add to Home Screen</span>.
            </>
          ) : (
            <>
              Open the browser menu and choose <span className="font-medium text-fg">Add to Home screen</span>.
            </>
          )}{' '}
          It opens full screen like an app. Pair once more inside it.
        </div>
      </div>
      <button type="button" aria-label="Dismiss" className="rounded p-1 text-faint hover:bg-hover hover:text-fg" onClick={hide}>
        <X size={14} />
      </button>
    </div>
  );
}
