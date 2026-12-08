import { Copy, Download, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { LogEntry, Profile } from '../../shared/schema.ts';
import { api, download, uid } from './api.ts';
import { canEdit, useStore, type Theme } from './store.ts';
import { Button, inputClass, SectionTitle } from './ui.tsx';

function Row({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-b border-line py-3 sm:flex-row sm:items-center sm:gap-6">
      <div className="min-w-0 flex-1">
        <div className="text-sm">{title}</div>
        {desc && <div className="text-xs text-muted">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** Fresh ids so a duplicate never collides with the source profile. */
const cloneProfile = (p: Profile, name: string): Profile => ({
  ...p,
  id: uid(),
  name,
  pages: p.pages.map((pg) => ({ ...pg, id: uid(), buttons: pg.buttons.map((b) => ({ ...b, id: uid() })) })),
});

export function Settings() {
  const s = useStore();
  const isHost = s.session?.role === 'host';
  const editable = canEdit(s);
  const [deviceEditing, setDeviceEditing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [port, setPort] = useState('');
  const [activePort, setActivePort] = useState(0);
  const [dataDir, setDataDir] = useState('');
  const [version, setVersion] = useState('');
  const [accessibility, setAccessibility] = useState<boolean | null>(null);
  const mac = (window as { kdekoMac?: { version: string; checkForUpdates(): void } }).kdekoMac;
  const [logs, setLogs] = useState<LogEntry[]>([]);

  // Re-checked every few seconds so the row updates as soon as it's allowed in System Settings.
  useEffect(() => {
    if (!isHost) return;
    const check = () => api<{ accessibility: boolean | null }>('/api/host/settings').then((r) => setAccessibility(r.accessibility)).catch(() => {});
    const t = setInterval(check, 3000);
    return () => clearInterval(t);
  }, [isHost]);

  useEffect(() => {
    if (!isHost) return;
    api<{ port: number; activePort: number; dataDir: string; deviceEditing: boolean; version: string; accessibility: boolean | null }>('/api/host/settings').then((r) => {
      setAccessibility(r.accessibility);
      setPort(String(r.port));
      setActivePort(r.activePort);
      setDataDir(r.dataDir);
      setDeviceEditing(r.deviceEditing);
      setVersion(r.version);
    });
    api<LogEntry[]>('/api/host/logs').then(setLogs);
  }, [isHost]);

  async function importFile(f: File) {
    try {
      const data = JSON.parse(await f.text());
      const list = Array.isArray(data) ? data : [data];
      const r = await api<{ imported: number }>('/api/profiles/import', { body: list });
      await s.loadProfiles();
      s.notify(`Imported ${r.imported} profile${r.imported === 1 ? '' : 's'}`, 'ok');
    } catch (e) {
      s.notify(`Import failed: ${(e as Error).message}`, 'error');
    }
  }

  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pt-5 pb-24 sm:px-10 sm:pt-12">
      <h1 className="mb-8 text-[28px] font-bold sm:text-[36px]">Settings</h1>

      <SectionTitle
        right={
          editable && <Button variant="ghost" size="sm" onClick={() => s.updateProfile({ id: uid(), name: 'Untitled', columns: 4, pages: [{ id: uid(), name: 'Main', buttons: [] }] }).then(() => s.notify('Profile created', 'ok')).catch(() => {})}>
            + New profile
          </Button>
        }
      >
        Profiles
      </SectionTitle>
      {s.profiles.map((p) => (
        <div key={p.id} className="group flex items-center gap-2 border-b border-line py-2">
          <button type="button" className="min-w-0 flex-1 truncate text-left text-sm hover:underline" onClick={() => s.setActive(p.id)}>
            {p.name}
            {p.id === s.activeId && <span className="ml-2 rounded px-1.5 py-0.5 text-[11px]" style={{ background: 'var(--c-blue-bg)', color: 'var(--c-blue-fg)' }}>Active</span>}
          </button>
          <span className="text-xs text-faint">{p.pages.reduce((n, pg) => n + pg.buttons.length, 0)} buttons</span>
          {editable && <Button variant="ghost" size="sm" aria-label={`Duplicate ${p.name}`} title="Duplicate" onClick={() => s.updateProfile(cloneProfile(p, `${p.name} copy`)).catch(() => {})}>
            <Copy size={14} />
          </Button>}
          <Button variant="ghost" size="sm" aria-label={`Export ${p.name}`} title="Export" onClick={() => download(`kdeko-${p.name.toLowerCase().replace(/\W+/g, '-')}.json`, p)}>
            <Download size={14} />
          </Button>
          {editable && <Button
            variant="ghost"
            size="sm"
            aria-label={`Delete ${p.name}`}
            title="Delete"
            disabled={s.profiles.length <= 1}
            onClick={() => {
              if (!confirm(`Delete the profile “${p.name}”? This can't be undone.`)) return;
              api(`/api/profiles/${p.id}`, { method: 'DELETE' })
                .then(() => s.loadProfiles())
                .catch((e) => s.notify(e.message, 'error'));
            }}
          >
            <Trash2 size={14} />
          </Button>}
        </div>
      ))}
      <div className="flex gap-2 pt-3">
        <Button size="sm" onClick={() => download('kdeko-profiles.json', s.profiles)}>
          Export all
        </Button>
        {editable && (
          <Button size="sm" onClick={() => fileRef.current?.click()}>
            Import…
          </Button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) importFile(f);
            e.target.value = '';
          }}
        />
      </div>

      <SectionTitle>Appearance</SectionTitle>
      <Row title="Reload" desc={`Shows the newest version from your Mac. This page is KDEKO ${__KDEKO_VERSION__}.`}>
        <Button onClick={() => location.reload()}>Reload</Button>
      </Row>
      <Row title="Theme" desc="Stored on this device only.">
        <select className={inputClass.replace('w-full', 'w-44')} value={s.theme} onChange={(e) => s.setTheme(e.target.value as Theme)}>
          <option value="system">Use system setting</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </Row>

      {isHost && (
        <>
          <SectionTitle>About</SectionTitle>
          <Row
            title={`KDEKO ${mac?.version || version}`}
            desc={mac ? 'Updates download from GitHub Releases, are checked against their checksum and signature, and install with one click.' : 'To update, use Check for Updates in the KDEKO app on your Mac.'}
          >
            {mac && <Button onClick={() => mac.checkForUpdates()}>Check for Updates</Button>}
          </Row>

          <SectionTitle>Permissions</SectionTitle>
          <Row
            title="Accessibility"
            desc="Lets buttons press keys and use menus: brightness, keyboard shortcuts, lock screen, and PDF and slide controls. macOS asks once; it may ask again after an update because KDEKO isn't signed with an Apple Developer ID."
          >
            {accessibility === true ? (
              <span className="flex items-center gap-1.5 text-sm text-[var(--c-green-fg)]">
                <span className="h-2 w-2 rounded-full bg-[var(--c-green-fg)]" /> Allowed
              </span>
            ) : (
              <Button
                variant="primary"
                onClick={() =>
                  api('/api/host/permissions/accessibility', { body: {} })
                    .then(() => s.notify('In System Settings, turn on KDEKO under Accessibility.', 'ok'))
                    .catch((e) => s.notify((e as Error).message, 'error'))
                }
              >
                Allow…
              </Button>
            )}
          </Row>

          <SectionTitle>Security</SectionTitle>
          <Row
            title="Let paired devices edit the deck"
            desc="Off: devices can only press buttons. On: they can add and change buttons, and since buttons can open apps and type keystrokes, that's close to full control of this Mac. Terminal commands and file paths still need this Mac either way."
          >
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[var(--accent)]"
                checked={deviceEditing}
                onChange={(e) => {
                  const on = e.target.checked;
                  api('/api/host/settings', { method: 'PUT', body: { deviceEditing: on } })
                    .then(() => {
                      setDeviceEditing(on);
                      s.notify(on ? 'Paired devices can now edit the deck' : 'Paired devices can no longer edit the deck', 'ok');
                    })
                    .catch((err) => s.notify(err.message, 'error'));
                }}
              />
              {deviceEditing ? 'On' : 'Off'}
            </label>
          </Row>

          <SectionTitle>Server</SectionTitle>
          <Row title="Port" desc={`Running on ${activePort}. Changes apply after restarting KDEKO. If the port is taken, the next free one is used.`}>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                api('/api/host/settings', { method: 'PUT', body: { port: Number(port) } })
                  .then(() => s.notify('Port saved. Restart KDEKO to apply.', 'ok'))
                  .catch((err) => s.notify(err.message, 'error'));
              }}
            >
              <input className={`${inputClass.replace('w-full', 'w-24')} tabular-nums`} inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))} />
              <Button type="submit">Save</Button>
            </form>
          </Row>
          <Row title="Data folder" desc="Profiles, devices and logs. Nothing leaves this Mac.">
            <span className="font-mono text-xs break-all text-muted">{dataDir}</span>
          </Row>

          <SectionTitle right={<Button variant="ghost" size="sm" onClick={() => api<LogEntry[]>('/api/host/logs').then(setLogs)}>Refresh</Button>}>Activity log</SectionTitle>
          <div className="max-h-[420px] overflow-auto font-mono text-xs">
            {logs.length === 0 && <p className="py-3 font-sans text-faint">Nothing yet.</p>}
            {logs.map((l) => (
              <div key={l.id} className="flex gap-3 border-b border-line py-1.5">
                <span className="shrink-0 text-faint tabular-nums">{new Date(l.ts).toLocaleTimeString()}</span>
                <span className="w-16 shrink-0 text-muted">{l.source}</span>
                <span className={l.level === 'error' ? 'text-danger' : l.level === 'warn' ? 'text-[var(--c-orange-fg)]' : ''}>{l.message}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {s.session?.role === 'device' && (
        <>
          <SectionTitle>This device</SectionTitle>
          <Row title={s.session.device.name} desc="Disconnecting removes this device's access. You'll need to pair again.">
            <Button
              variant="danger"
              onClick={() => {
                if (confirm('Disconnect this device?')) api('/api/logout', { body: {} }).then(() => location.reload());
              }}
            >
              Disconnect
            </Button>
          </Row>
        </>
      )}
    </div>
  );
}
