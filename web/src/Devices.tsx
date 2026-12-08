import { RefreshCw, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { DeviceInfo, PairingInfo } from '../../shared/schema.ts';
import { api } from './api.ts';
import { useStore } from './store.ts';
import { Button, SectionTitle, timeAgo } from './ui.tsx';

export function Devices() {
  const version = useStore((s) => s.pairingVersion);
  const notify = useStore((s) => s.notify);
  const [pairing, setPairing] = useState<PairingInfo | null>(null);
  const [list, setList] = useState<DeviceInfo[]>([]);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    const [p, d] = await Promise.all([api<PairingInfo>('/api/host/pairing'), api<DeviceInfo[]>('/api/host/devices')]);
    setPairing(p);
    setList(d);
  }, []);

  useEffect(() => {
    load().catch((e) => notify(e.message, 'error'));
  }, [version, load]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  // The code rotates on the server once expired; fetch the new one.
  useEffect(() => {
    if (pairing && now > pairing.expiresAt) load().catch(() => {});
  }, [now > (pairing?.expiresAt ?? Infinity)]);

  const left = pairing ? Math.max(0, Math.round((pairing.expiresAt - now) / 1000)) : 0;

  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pt-5 pb-24 sm:px-10 sm:pt-12">
      <h1 className="mb-1 text-[28px] font-bold sm:text-[36px]">Devices</h1>
      <p className="mb-8 text-muted">Phones and tablets on your network that can use this deck.</p>

      <SectionTitle>Connect a device</SectionTitle>
      {pairing && (
        <div className="flex flex-col gap-6 py-3 sm:flex-row sm:items-start">
          <div className="w-[164px] shrink-0 rounded-lg border border-line p-3">
            {pairing.qrSvg ? (
              <div className="aspect-square w-full [&_svg]:h-full [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: pairing.qrSvg }} />
            ) : (
              <div className="flex aspect-square items-center justify-center text-center text-xs text-faint">Not connected to a local network</div>
            )}
          </div>
          <div className="min-w-0 space-y-4 text-sm">
            <div>
              <div className="text-xs font-medium text-muted">1. Open on your phone</div>
              {pairing.urls.length ? (
                pairing.urls.map((u) => (
                  <div key={u} className="font-mono text-[15px]">
                    {u}
                  </div>
                ))
              ) : (
                <div className="text-faint">No local network address found.</div>
              )}
              <div className="mt-0.5 text-xs text-faint">Or scan the QR code with the camera, which pairs automatically.</div>
            </div>
            <div>
              <div className="text-xs font-medium text-muted">2. Enter the pairing code</div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-[26px] font-semibold tracking-[0.25em]">{pairing.code}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="New code"
                  onClick={() => api('/api/host/pairing/rotate', { body: {} }).then(load)}
                >
                  <RefreshCw size={13} /> New code
                </Button>
              </div>
              <div className="text-xs text-faint">
                Single use · expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
              </div>
            </div>
          </div>
        </div>
      )}

      {!!pairing?.requests.length && (
        <>
          <SectionTitle>Waiting for approval</SectionTitle>
          {pairing.requests.map((r) => (
            <div key={r.id} className="kd-in flex items-center gap-3 border-b border-line py-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-md" style={{ background: 'var(--c-orange-bg)', color: 'var(--c-orange-fg)' }}>
                <Smartphone size={16} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{r.name}</div>
                <div className="text-xs text-muted">
                  {r.ip} · {timeAgo(r.createdAt)}
                </div>
              </div>
              <Button variant="ghost" size="sm" onClick={() => api(`/api/host/pairing/requests/${r.id}`, { body: { approve: false } }).then(load)}>
                Deny
              </Button>
              <Button variant="primary" size="sm" onClick={() => api(`/api/host/pairing/requests/${r.id}`, { body: { approve: true } }).then(load)}>
                Approve
              </Button>
            </div>
          ))}
        </>
      )}

      <SectionTitle>Paired devices</SectionTitle>
      {list.length === 0 && <p className="py-3 text-sm text-faint">No devices yet.</p>}
      {list.map((d) => (
        <div key={d.id} className="flex items-center gap-3 border-b border-line py-2.5">
          <span className="relative flex h-8 w-8 items-center justify-center rounded-md bg-hover text-muted">
            <Smartphone size={16} />
            <span className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-bg ${d.online ? 'bg-ok' : 'bg-faint'}`} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{d.name}</div>
            <div className="text-xs text-muted">
              {d.online ? 'Connected' : `Last seen ${timeAgo(d.lastSeen).toLowerCase()}`} · paired {new Date(d.createdAt).toLocaleDateString()}
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (confirm(`Revoke access for “${d.name}”? It will need to pair again.`)) api(`/api/host/devices/${d.id}`, { method: 'DELETE' }).then(load);
            }}
          >
            Revoke
          </Button>
        </div>
      ))}
    </div>
  );
}
