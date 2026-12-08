import { useEffect, useRef, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { api } from './api.ts';
import { useStore } from './store.ts';
import { InstallHint } from './InstallHint.tsx';
import { Button, Field, inputClass, Logo } from './ui.tsx';

function guessName() {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  return 'Browser';
}

export function Pair() {
  const loadSession = useStore((s) => s.loadSession);
  const hashCode = (location.hash.match(/pair=(\d{6})/) ?? [])[1] ?? '';
  const [name, setName] = useState(guessName);
  const [code, setCode] = useState(hashCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState<string | null>(null);
  const auto = useRef(false);

  async function submitCode() {
    setBusy(true);
    setError('');
    try {
      await api('/api/pair', { body: { code, name: name.trim() || 'Device' } });
      history.replaceState(null, '', location.pathname);
      await loadSession();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function requestApproval() {
    setError('');
    try {
      const { secret } = await api<{ secret: string }>('/api/pair/request', { body: { name: name.trim() || 'Device' } });
      setWaiting(secret);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // QR codes carry a one-time code in the URL fragment: pair straight away.
  useEffect(() => {
    if (hashCode && !auto.current) {
      auto.current = true;
      submitCode();
    }
  }, []);

  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(async () => {
      const { status } = await api<{ status: string }>('/api/pair/claim', { body: { secret: waiting } }).catch(() => ({ status: 'pending' }));
      if (status === 'approved') {
        clearInterval(t);
        loadSession();
      } else if (status !== 'pending') {
        clearInterval(t);
        setWaiting(null);
        setError(status === 'denied' ? 'The host declined this device.' : 'The request expired. Try again.');
      }
    }, 1500);
    return () => clearInterval(t);
  }, [waiting]);

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-[360px]">
        <div className="mb-8 flex items-center gap-2.5">
          <Logo size={28} />
          <span className="text-lg font-semibold tracking-tight">KDEKO</span>
        </div>
        <div className="mb-6">
          <InstallHint compact />
        </div>
        <h1 className="text-[26px] leading-tight font-bold">Connect this device</h1>
        <p className="mt-1.5 mb-7 text-muted">Scan the QR code on your Mac, or enter the 6-digit code shown under Devices.</p>

        {waiting ? (
          <div className="rounded-lg border border-line p-5 text-center">
            <Loader2 className="kd-spin mx-auto mb-3 text-muted" size={22} />
            <div className="font-medium">Waiting for approval</div>
            <p className="mt-1 text-sm text-muted">
              Approve <span className="font-medium text-fg">{name}</span> on your Mac under Devices.
            </p>
            <Button variant="ghost" size="sm" className="mt-4" onClick={() => setWaiting(null)}>
              Cancel
            </Button>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              submitCode();
            }}
          >
            <Field label="Device name">
              <input className={inputClass} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Pairing code">
              <input
                className={`${inputClass} h-11 text-center font-mono text-xl tracking-[0.4em]`}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="000000"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </Field>
            {error && <p className="text-sm text-danger">{error}</p>}
            <Button variant="primary" className="h-10 w-full" type="submit" disabled={busy || code.length !== 6}>
              {busy ? <Loader2 size={16} className="kd-spin" /> : 'Connect'}
            </Button>
            <div className="flex items-center gap-3 py-1 text-xs text-faint">
              <div className="h-px flex-1 bg-line" />
              or
              <div className="h-px flex-1 bg-line" />
            </div>
            <Button className="h-10 w-full" onClick={requestApproval}>
              Ask the host to approve
            </Button>
          </form>
        )}

        <p className="mt-8 flex items-start gap-2 text-xs text-faint">
          <ShieldCheck size={14} className="mt-px shrink-0" />
          Everything stays on your local network. No account, no cloud.
        </p>
      </div>
    </div>
  );
}
