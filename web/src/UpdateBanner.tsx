import { ArrowUpCircle, X } from 'lucide-react';
import { useState } from 'react';
import { useStore } from './store.ts';
import { Button } from './ui.tsx';

type MacBridge = { checkForUpdates(): void };

const dismissedFor = () => {
  try {
    return sessionStorage.getItem('kdeko-update-dismissed');
  } catch {
    return null;
  }
};

/** Shown on every device when the Mac app has found a newer KDEKO. The install is confirmed on the Mac. */
export function UpdateBanner() {
  const update = useStore((s) => s.update);
  const role = useStore((s) => s.session?.role);
  const requestUpdate = useStore((s) => s.requestUpdate);
  const [hidden, setHidden] = useState(dismissedFor);
  if (!update || hidden === update) return null;

  const mac = (window as { kdekoMac?: MacBridge }).kdekoMac;
  const hide = () => {
    setHidden(update);
    try {
      sessionStorage.setItem('kdeko-update-dismissed', update);
    } catch {}
  };

  return (
    <div className="kd-in mx-4 mt-3 flex items-center gap-3 rounded-lg p-3 text-sm sm:mx-10" style={{ background: 'var(--c-blue-bg)' }} role="status">
      <ArrowUpCircle size={20} style={{ color: 'var(--c-blue-fg)' }} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <span className="font-medium">KDEKO {update} is available.</span>{' '}
        <span className="text-muted">
          {mac ? 'It installs in a few seconds and keeps your settings.' : role === 'host' ? 'Install it from the KDEKO app on this Mac.' : 'It installs on your Mac; this device updates by itself afterwards.'}
        </span>
      </div>
      {mac ? (
        <Button variant="primary" size="sm" onClick={() => mac.checkForUpdates()}>
          Update
        </Button>
      ) : role === 'device' ? (
        <Button variant="primary" size="sm" onClick={requestUpdate}>
          Update on Mac
        </Button>
      ) : null}
      <button type="button" aria-label="Dismiss" className="rounded p-1 text-faint hover:bg-hover hover:text-fg" onClick={hide}>
        <X size={14} />
      </button>
    </div>
  );
}
