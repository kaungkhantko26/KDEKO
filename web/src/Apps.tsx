import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { MemoryInfo, OpenApp } from '../../shared/schema.ts';
import { api } from './api.ts';
import { useStore } from './store.ts';
import { AppIcon, Button, Modal, SectionTitle, timeAgo } from './ui.tsx';

const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);

const sorted = (apps: OpenApp[], by: 'memory' | 'name') =>
  [...apps].sort((a, b) => (by === 'memory' ? b.memory - a.memory : 0) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

const PRESSURE = {
  normal: { label: 'Normal', note: 'Your Mac has enough memory right now.', bg: 'var(--c-green-bg)', fg: 'var(--c-green-fg)' },
  warning: { label: 'High', note: 'Memory is tight, so your Mac is swapping to disk and may feel slow. Quitting a big app helps.', bg: 'var(--c-yellow-bg)', fg: 'var(--c-yellow-fg)' },
  critical: { label: 'Critical', note: 'Your Mac is out of memory. Quit apps you aren’t using now.', bg: 'var(--c-red-bg)', fg: 'var(--c-red-fg)' },
} as const;

/** Memory in use, how much pressure the Mac is under, and the biggest apps to quit to free some up. */
function MemorySummary({ memory, apps, busy, onQuit }: { memory: MemoryInfo; apps: OpenApp[]; busy: number | null; onQuit: (a: OpenApp) => void }) {
  const p = PRESSURE[memory.pressure];
  // Suggest the heaviest apps, but not the one in front (that's what you're using).
  const heavy = sorted(apps, 'memory').filter((a) => !a.active && a.memory >= 150e6).slice(0, 3);
  const pct = Math.min(100, (memory.used / memory.total) * 100);
  return (
    <>
      <SectionTitle>Memory</SectionTitle>
      <div className="pt-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-[22px] font-semibold tabular-nums">{gb(memory.used)} used</span>
          <span className="text-sm text-muted tabular-nums">of {gb(memory.total)}</span>
          <span className="rounded px-1.5 text-xs font-medium" style={{ background: p.bg, color: p.fg }}>
            Pressure: {p.label}
          </span>
          {memory.swapUsed > 50e6 && <span className="text-xs text-muted tabular-nums">{gb(memory.swapUsed)} swapped to disk</span>}
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-hover" role="img" aria-label={`${Math.round(pct)}% of memory used`}>
          <div className="h-full rounded-full" style={{ width: `${pct}%`, background: memory.pressure === 'normal' ? 'var(--c-gray-fg)' : p.fg }} />
        </div>
        <p className="mt-2 text-sm text-muted">{p.note}</p>
      </div>
      {heavy.length > 0 && (
        <div className="mt-3 rounded-lg border border-line p-3">
          <div className="mb-1 text-sm font-medium">Free up memory</div>
          <div className="mb-2 text-xs text-muted">The apps using the most memory. Quitting one frees most of what it uses.</div>
          {heavy.map((a) => (
            <div key={a.pid} className="flex items-center gap-3 py-1.5">
              <AppIcon app={a.iconName} size={26} />
              <span className="min-w-0 flex-1 truncate text-sm">{a.name}</span>
              <span className="text-sm text-muted tabular-nums">{gb(a.memory)}</span>
              <Button size="sm" disabled={busy === a.pid} onClick={() => onQuit(a)}>
                Quit
              </Button>
            </div>
          ))}
        </div>
      )}
      <p className="mt-2 text-xs text-faint">Sizes are approximate: they include each app’s helper processes, and memory shared between apps is counted in each.</p>
    </>
  );
}

/** The Mac's open apps, with switch, quit and force quit. */
export function Apps() {
  const notify = useStore((s) => s.notify);
  const [apps, setApps] = useState<OpenApp[] | null>(null);
  const [memory, setMemory] = useState<MemoryInfo | null>(null);
  const [sort, setSort] = useState<'memory' | 'name'>('memory');
  const [available, setAvailable] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [forceQuit, setForceQuit] = useState<OpenApp | null>(null);

  const load = useCallback(
    () =>
      api<{ available: boolean; apps: OpenApp[]; memory: MemoryInfo | null }>('/api/open-apps')
        .then((r) => {
          setAvailable(r.available);
          setApps(r.apps);
          setMemory(r.memory);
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
      <p className="mb-8 text-muted">Apps open on your Mac, and the memory they use. Quitting works like ⌘Q, so apps can still ask you to save.</p>

      {memory && <MemorySummary memory={memory} apps={apps ?? []} busy={busy} onQuit={(a) => act(a, 'quit')} />}

      <SectionTitle
        right={
          <Button variant="ghost" size="sm" aria-label="Refresh" onClick={load}>
            <RefreshCw size={13} />
          </Button>
        }
      >
        Open now {apps && <span className="ml-1 font-normal text-faint">{apps.length}</span>}
      </SectionTitle>
      {apps && apps.length > 1 && (
        <div className="flex justify-end gap-1 pb-1 text-xs text-muted" role="group" aria-label="Sort apps">
          Sort by
          {(['memory', 'name'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={sort === k} onClick={() => setSort(k)} className={`rounded px-1.5 ${sort === k ? 'bg-press text-fg' : 'hover:bg-hover'}`}>
              {k === 'memory' ? 'Memory' : 'Name'}
            </button>
          ))}
        </div>
      )}

      {!apps && <p className="py-3 text-sm text-faint">Loading…</p>}
      {!available && <p className="py-3 text-sm text-muted">The open-apps helper isn't available. Running from source needs the Xcode Command Line Tools.</p>}
      {apps && sorted(apps, sort).map((app) => (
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
              <span className="block truncate text-xs text-muted">
                {app.memory > 0 && <span className="text-fg tabular-nums">{gb(app.memory)}</span>}
                {app.memory > 0 && ' · '}
                {app.launched ? `opened ${timeAgo(app.launched).toLowerCase()}` : app.bundleId}
              </span>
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
