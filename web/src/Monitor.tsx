import { Box, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DockerInfo, Stats } from '../../shared/schema.ts';
import { api } from './api.ts';
import { useStore } from './store.ts';
import { Button, bytes, SectionTitle } from './ui.tsx';

export const rate = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB/s` : n >= 1e3 ? `${Math.round(n / 1e3)} KB/s` : `${Math.round(n)} B/s`;

function duration(s: number) {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

/** Rounds a max up to 1/2/5 × 10^n so the scale doesn't jitter every sample. */
function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 5, 10].find((m) => m * p >= v) ?? 10) * p;
}

/** Single-series sparkline with a crosshair readout. */
function Sparkline({ values, times, max, format, label }: { values: number[]; times: number[]; max: number; format: (n: number) => string; label: string }) {
  const W = 300;
  const H = 56;
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const n = values.length;
  const x = (i: number) => (n <= 1 ? W : (i / (n - 1)) * W);
  const y = (v: number) => H - 2 - (Math.min(v, max) / max) * (H - 4);
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const area = n > 1 ? `${line}L${W},${H}L0,${H}Z` : '';

  const onMove = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || n < 2) return;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1)))));
  };
  const hv = hover !== null ? values[hover] : null;

  return (
    <div ref={ref} className="relative mt-3 h-14 touch-none" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={`${label}, last ${Math.round(((times[n - 1] ?? 0) - (times[0] ?? 0)) / 1000)} seconds`}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} stroke="var(--line)" vectorEffect="non-scaling-stroke" />
        {area && <path d={area} fill="var(--c-blue-fg)" opacity="0.08" />}
        <path d={line} fill="none" stroke="var(--c-blue-fg)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1="0" y2={H} stroke="var(--line-strong)" vectorEffect="non-scaling-stroke" />}
      </svg>
      {hover !== null && hv !== null && (
        <>
          <span
            className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg"
            style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(hv) / H) * 100}%`, background: 'var(--c-blue-fg)' }}
          />
          <span
            className="pointer-events-none absolute -top-7 z-10 -translate-x-1/2 rounded bg-bg px-1.5 py-0.5 text-[11px] whitespace-nowrap shadow-popover"
            style={{ left: `${Math.min(85, Math.max(15, (x(hover) / W) * 100))}%` }}
          >
            <span className="font-medium tabular-nums">{format(hv)}</span>
            <span className="text-faint"> · {Math.round((Date.now() - times[hover]) / 1000)}s ago</span>
          </span>
        </>
      )}
    </div>
  );
}

function Tile({ title, value, sub, children }: { title: string; value: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line p-4">
      <div className="text-xs font-medium text-muted">{title}</div>
      <div className="mt-0.5 flex items-baseline gap-2">
        <span className="text-[22px] font-semibold tabular-nums">{value}</span>
        {sub && <span className="truncate text-xs text-faint">{sub}</span>}
      </div>
      {children}
    </div>
  );
}

function Docker() {
  const isHost = useStore((s) => s.session?.role === 'host');
  const notify = useStore((s) => s.notify);
  const [info, setInfo] = useState<DockerInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => api<DockerInfo>('/api/docker/containers').then(setInfo).catch(() => {}), []);

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 5000);
    return () => clearInterval(t);
  }, [load]);

  async function act(name: string, op: 'start' | 'stop' | 'restart') {
    setBusy(name);
    try {
      const r = await api<{ message: string }>(`/api/docker/containers/${encodeURIComponent(name)}`, { body: { op } });
      notify(r.message, 'ok');
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy(null);
      load();
    }
  }

  const running = info?.containers.filter((c) => c.state === 'running').length ?? 0;
  return (
    <>
      <SectionTitle
        right={
          <Button variant="ghost" size="sm" aria-label="Refresh containers" onClick={load}>
            <RefreshCw size={13} />
          </Button>
        }
      >
        Docker {info?.available && <span className="ml-1 font-normal text-faint">{running} of {info.containers.length} running</span>}
      </SectionTitle>
      {!info && <p className="py-3 text-sm text-faint">Loading…</p>}
      {info && !info.available && <p className="py-3 text-sm text-muted">{info.error}</p>}
      {info?.available && info.containers.length === 0 && <p className="py-3 text-sm text-faint">No containers.</p>}
      {info?.containers.map((c) => {
        const up = c.state === 'running';
        return (
          <div key={c.id} className="flex items-center gap-3 border-b border-line py-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md" style={up ? { background: 'var(--c-green-bg)', color: 'var(--c-green-fg)' } : { background: 'var(--hover)', color: 'var(--muted)' }}>
              <Box size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate font-medium">{c.name}</span>
                <span className="shrink-0 rounded px-1.5 text-[11px]" style={up ? { background: 'var(--c-green-bg)', color: 'var(--c-green-fg)' } : { background: 'var(--hover)', color: 'var(--muted)' }}>
                  {c.state}
                </span>
              </div>
              <div className="truncate text-xs text-muted">
                {c.image} · {c.status}
                {c.ports && <span className="font-mono"> · {c.ports}</span>}
              </div>
            </div>
            {isHost && (
              <div className="flex shrink-0 gap-1">
                {up && (
                  <Button variant="ghost" size="sm" disabled={busy === c.name} onClick={() => act(c.name, 'restart')}>
                    Restart
                  </Button>
                )}
                <Button size="sm" disabled={busy === c.name} onClick={() => act(c.name, up ? 'stop' : 'start')}>
                  {up ? 'Stop' : 'Start'}
                </Button>
              </div>
            )}
          </div>
        );
      })}
      {info?.available && !isHost && <p className="pt-2 text-xs text-faint">Add a Docker button to the deck to control containers from this device.</p>}
    </>
  );
}

export function Monitor() {
  const history = useStore((s) => s.history);
  const conn = useStore((s) => s.conn);
  const rtt = useStore((s) => s.rtt);
  const s: Stats | undefined = history.at(-1);
  const times = history.map((h) => h.ts);
  const netMax = niceMax(Math.max(1, ...history.map((h) => Math.max(h.netIn, h.netOut))));

  return (
    <div className="mx-auto w-full max-w-[960px] px-4 pt-5 pb-24 sm:px-10 sm:pt-12">
      <h1 className="mb-1 text-[28px] font-bold sm:text-[36px]">Monitor</h1>
      <p className="mb-8 text-muted">Live from your Mac, updated every 2 seconds.</p>

      {!s ? (
        <p className="py-6 text-sm text-faint">{conn === 'online' ? 'Waiting for the first sample…' : 'Not connected to the host.'}</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Tile title="CPU" value={`${s.cpu}%`} sub={`${s.cores} cores`}>
              <Sparkline label="CPU usage" values={history.map((h) => h.cpu)} times={times} max={100} format={(v) => `${v}%`} />
            </Tile>
            <Tile title="Memory" value={`${Math.round((s.memory / s.memoryTotal) * 100)}%`} sub={`${bytes(s.memory)} of ${bytes(s.memoryTotal)}`}>
              <Sparkline label="Memory used" values={history.map((h) => (h.memory / h.memoryTotal) * 100)} times={times} max={100} format={(v) => `${Math.round(v)}%`} />
            </Tile>
            <Tile title="Download" value={rate(s.netIn)} sub={`scale ${rate(netMax)}`}>
              <Sparkline label="Download rate" values={history.map((h) => h.netIn)} times={times} max={netMax} format={rate} />
            </Tile>
            <Tile title="Upload" value={rate(s.netOut)} sub={`scale ${rate(netMax)}`}>
              <Sparkline label="Upload rate" values={history.map((h) => h.netOut)} times={times} max={netMax} format={rate} />
            </Tile>
          </div>

          <SectionTitle>Host</SectionTitle>
          <dl className="grid grid-cols-1 text-sm sm:grid-cols-2 sm:gap-x-10">
            {[
              ['Connection', conn === 'online' ? `Connected${rtt !== null ? ` · ${rtt} ms round trip` : ''}` : 'Reconnecting…'],
              ['Uptime', duration(s.uptime)],
              ['Load average', s.load.join(' · ')],
              ['Storage', s.diskTotal ? `${bytes(s.diskFree)} free of ${bytes(s.diskTotal)}` : 'Unknown'],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 border-b border-line py-2">
                <dt className="text-muted">{k}</dt>
                <dd className="text-right tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          {s.diskTotal > 0 && (
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-hover" role="img" aria-label={`Storage ${Math.round((1 - s.diskFree / s.diskTotal) * 100)}% used`}>
              <div className="h-full rounded-full" style={{ width: `${(1 - s.diskFree / s.diskTotal) * 100}%`, background: 'var(--c-gray-fg)' }} />
            </div>
          )}
        </>
      )}

      <Docker />
    </div>
  );
}
