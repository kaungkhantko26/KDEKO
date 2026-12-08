import { FolderOpen, Loader2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { StorageInfo, StorageItem } from '../../shared/schema.ts';
import { api } from './api.ts';
import { useStore } from './store.ts';
import { Button, Modal, SectionTitle } from './ui.tsx';

const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.round(n / 1e3)} KB`);

/** What's using space, and cleaning of things apps rebuild themselves. */
export function Storage() {
  const isHost = useStore((s) => s.session?.role === 'host');
  const notify = useStore((s) => s.notify);
  const setView = useStore((s) => s.setView);
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [confirm, setConfirm] = useState<StorageItem | null>(null);
  const [cleaning, setCleaning] = useState<string | null>(null);

  const load = useCallback((refresh = false) => api<StorageInfo>(`/api/storage${refresh ? '?refresh=1' : ''}`).then(setInfo).catch(() => {}), []);
  const scanning = !!info?.items.some((i) => i.scanning);

  useEffect(() => {
    load();
  }, [load]);
  // Poll while the scan is running in the background.
  useEffect(() => {
    if (!scanning) return;
    const t = setInterval(() => load(), 1500);
    return () => clearInterval(t);
  }, [scanning, load]);

  async function clean(item: StorageItem) {
    setCleaning(item.id);
    try {
      const r = await api<{ freed: number; skipped: number }>(`/api/storage/${item.id}/clean`, { body: { confirm: true } });
      notify(`${item.name}: freed ${size(r.freed)}${r.skipped ? ` (${r.skipped} in use, skipped)` : ''}`, 'ok');
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setCleaning(null);
      load();
    }
  }

  const used = info ? info.total - info.free : 0;
  const cleanable = info?.items.filter((i) => i.clean && i.bytes).reduce((n, i) => n + (i.bytes ?? 0), 0) ?? 0;

  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pt-5 pb-24 sm:px-10 sm:pt-12">
      <h1 className="mb-1 text-[28px] font-bold sm:text-[36px]">Storage</h1>
      <p className="mb-8 text-muted">
        Space on your Mac, and files that are safe to clean because apps recreate them. To free memory (RAM) instead, see{' '}
        <button type="button" className="underline underline-offset-2 hover:text-fg" onClick={() => setView('apps')}>
          Apps
        </button>
        .
      </p>

      {info && info.total > 0 && (
        <div className="mb-2">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[22px] font-semibold tabular-nums">{size(info.free)} free</span>
            <span className="text-sm text-muted tabular-nums">
              {size(used)} of {size(info.total)} used
            </span>
          </div>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-hover"
            role="img"
            aria-label={`${Math.round((used / info.total) * 100)}% of the disk is used`}
          >
            <div className="h-full rounded-full" style={{ width: `${(used / info.total) * 100}%`, background: info.free / info.total < 0.05 ? 'var(--c-red-fg)' : 'var(--c-gray-fg)' }} />
          </div>
          {info.free / info.total < 0.05 && <p className="mt-2 text-sm text-danger">Your disk is almost full. macOS and apps may slow down or fail to save.</p>}
          {cleanable > 0 && !scanning && <p className="mt-2 text-sm text-muted">Up to {size(cleanable)} can be cleaned below.</p>}
        </div>
      )}

      <SectionTitle
        right={
          <Button variant="ghost" size="sm" disabled={scanning} onClick={() => load(true)}>
            {scanning ? <Loader2 size={13} className="kd-spin" /> : <RefreshCw size={13} />}
            {scanning ? 'Scanning' : 'Rescan'}
          </Button>
        }
      >
        What's using space
      </SectionTitle>
      {!info && <p className="py-3 text-sm text-faint">Loading…</p>}
      {info?.items.map((item) => {
        const hostOnly = item.clean === 'host' && !isHost;
        return (
          <div key={item.id} className="flex flex-col gap-2 border-b border-line py-3 sm:flex-row sm:items-center sm:gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="shrink-0 font-medium">{item.name}</span>
                <span className="truncate font-mono text-[11px] text-faint">{item.path}</span>
              </div>
              <div className="text-xs text-muted">{item.description}</div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="w-20 text-right text-sm tabular-nums" title={item.id === 'trash' && item.error ? 'macOS hides the Trash size unless KDEKO has Full Disk Access. Emptying still works.' : item.error}>
                {item.scanning ? <Loader2 size={13} className="kd-spin ml-auto text-faint" /> : item.bytes !== null ? size(item.bytes) : <span className="text-xs text-faint">{item.error ?? '—'}</span>}
              </span>
              <Button variant="ghost" size="sm" aria-label={`Show ${item.name} in Finder`} title="Show in Finder on your Mac" onClick={() => api(`/api/storage/${item.id}/reveal`, { body: {} }).catch((e) => notify(e.message, 'error'))}>
                <FolderOpen size={14} />
              </Button>
              {item.clean ? (
                <Button
                  size="sm"
                  className="w-[84px]"
                  disabled={hostOnly || !!cleaning || item.scanning || item.bytes === 0}
                  title={hostOnly ? 'Only on your Mac' : undefined}
                  onClick={() => setConfirm(item)}
                >
                  {cleaning === item.id ? <Loader2 size={13} className="kd-spin" /> : item.id === 'trash' ? 'Empty' : 'Clean'}
                </Button>
              ) : (
                <span className="w-[84px] text-center text-xs text-faint">Review only</span>
              )}
            </div>
          </div>
        );
      })}
      {info?.items.some((i) => i.clean === 'host') && !isHost && <p className="pt-3 text-xs text-faint">Emptying the Trash is permanent, so it's only possible on your Mac.</p>}

      {confirm && (
        <Modal title={confirm.id === 'trash' ? 'Empty the Trash?' : `Clean ${confirm.name}?`} onClose={() => setConfirm(null)} width={400}>
          <p className="px-5 pt-1.5 text-sm text-muted">
            {confirm.id === 'trash'
              ? 'Everything in the Trash is deleted permanently. This can’t be undone.'
              : `Deletes ${confirm.bytes ? size(confirm.bytes) : 'the files'} in ${confirm.path}. Apps recreate what they need, but may be slower the first time. This can’t be undone.`}
          </p>
          <div className="flex justify-end gap-2 p-5">
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              className="!bg-[var(--c-red-fg)]"
              autoFocus
              onClick={() => {
                const item = confirm;
                setConfirm(null);
                clean(item);
              }}
            >
              {confirm.id === 'trash' ? 'Empty Trash' : 'Clean'}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
