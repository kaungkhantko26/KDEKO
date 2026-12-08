import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { OpenApp } from '../../shared/schema.ts';
import { api } from './api.ts';
import { useStore } from './store.ts';
import { AppIcon, Button, Modal, SectionTitle, timeAgo } from './ui.tsx';

/** The Mac's open apps, with switch, quit and force quit. */
export function Apps() {
  const notify = useStore((s) => s.notify);
  const [apps, setApps] = useState<OpenApp[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [forceQuit, setForceQuit] = useState<OpenApp | null>(null);

  const load = useCallback(
    () =>
      api<{ available: boolean; apps: OpenApp[] }>('/api/open-apps')
        .then((r) => {
          setAvailable(r.available);
          setApps(r.apps);
        })
        .catch(() => {}),
    [],
  );

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 3000);
    return () => clearInterval(t);
  }, [load]);

  async function act(app: OpenApp, op: 'activate' | 'quit' | 'forcequit') {
    setBusy(app.pid);
    try {
      await api(`/api/open-apps/${app.pid}`, { body: { op, confirm: op === 'forcequit' ? true : undefined } });
      if (op === 'quit') notify(`Asked ${app.name} to quit`, 'ok');
      if (op === 'forcequit') notify(`Force quit ${app.name}`, 'ok');
      // Give the app a moment to close before refreshing.
      setTimeout(load, op === 'activate' ? 200 : 1200);
    } catch (e) {
      notify((e as Error).message, 'error');
      load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pt-5 pb-24 sm:px-10 sm:pt-12">
      <h1 className="mb-1 text-[28px] font-bold sm:text-[36px]">Apps</h1>
      <p className="mb-8 text-muted">Apps open on your Mac. Quitting works like ⌘Q, so apps can still ask you to save.</p>

      <SectionTitle
        right={
          <Button variant="ghost" size="sm" aria-label="Refresh" onClick={load}>
            <RefreshCw size={13} />
          </Button>
        }
      >
        Open now {apps && <span className="ml-1 font-normal text-faint">{apps.length}</span>}
      </SectionTitle>

      {!apps && <p className="py-3 text-sm text-faint">Loading…</p>}
      {!available && <p className="py-3 text-sm text-muted">The open-apps helper isn't available. Running from source needs the Xcode Command Line Tools.</p>}
      {apps?.map((app) => (
        <div key={app.pid} className="flex items-center gap-3 border-b border-line py-2">
          <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => act(app, 'activate')} title={`Switch to ${app.name}`}>
            <span className="shrink-0">
              <AppIcon app={app.iconName} size={34} />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-2">
                <span className="truncate font-medium">{app.name}</span>
                {app.active && (
                  <span className="shrink-0 rounded px-1.5 text-[11px]" style={{ background: 'var(--c-blue-bg)', color: 'var(--c-blue-fg)' }}>
                    In front
                  </span>
                )}
                {app.hidden && <span className="shrink-0 rounded bg-hover px-1.5 text-[11px] text-muted">Hidden</span>}
              </span>
              <span className="block truncate text-xs text-muted">{app.launched ? `Opened ${timeAgo(app.launched).toLowerCase()}` : app.bundleId}</span>
            </span>
          </button>
          <div className="flex shrink-0 gap-1">
            <Button variant="ghost" size="sm" className="hidden sm:inline-flex" disabled={busy === app.pid || app.active} onClick={() => act(app, 'activate')}>
              Switch to
            </Button>
            <Button size="sm" disabled={busy === app.pid} onClick={() => act(app, 'quit')}>
              Quit
            </Button>
            <Button variant="ghost" size="sm" className="text-danger" aria-label={`Force quit ${app.name}`} title="Force quit" disabled={busy === app.pid} onClick={() => setForceQuit(app)}>
              Force
            </Button>
          </div>
        </div>
      ))}

      {forceQuit && (
        <Modal title={`Force quit ${forceQuit.name}?`} onClose={() => setForceQuit(null)} width={380}>
          <p className="px-5 pt-1.5 text-sm text-muted">Unsaved changes in {forceQuit.name} will be lost. Use Quit first if the app still responds.</p>
          <div className="flex justify-end gap-2 p-5">
            <Button variant="ghost" onClick={() => setForceQuit(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              className="!bg-[var(--c-red-fg)]"
              onClick={() => {
                const app = forceQuit;
                setForceQuit(null);
                act(app, 'forcequit');
              }}
            >
              Force quit
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
