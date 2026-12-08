import { Activity, AppWindow, Gamepad2, GraduationCap, HardDrive, LayoutGrid, Loader2, Menu, Settings as SettingsIcon, Smartphone } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Deck } from './Deck.tsx';
import { Apps } from './Apps.tsx';
import { Capture } from './Capture.tsx';
import { Student } from './student/Student.tsx';
import { Devices } from './Devices.tsx';
import { InstallHint } from './InstallHint.tsx';
import { UpdateBanner } from './UpdateBanner.tsx';
import { Storage } from './Storage.tsx';
import { Monitor, rate } from './Monitor.tsx';
import { Pair } from './Pair.tsx';
import { Settings } from './Settings.tsx';
import { active, useStore, type View } from './store.ts';
import { bytes, Logo } from './ui.tsx';

function useTheme() {
  const theme = useStore((s) => s.theme);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => (document.documentElement.dataset.theme = theme === 'system' ? (mq.matches ? 'dark' : 'light') : theme);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}

function NavItem({ icon, label, on, onClick, badge }: { icon: ReactNode; label: string; on?: boolean; onClick: () => void; badge?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors ${on ? 'bg-press font-medium text-fg' : 'text-muted hover:bg-hover'}`}
    >
      <span className="flex w-5 shrink-0 justify-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge}
    </button>
  );
}

function Status() {
  const conn = useStore((s) => s.conn);
  const stats = useStore((s) => s.stats);
  const watch = useStore((s) => s.watchStats);
  useEffect(() => {
    watch(true);
    return () => watch(false);
  }, []);
  const dot = conn === 'online' ? 'bg-ok' : conn === 'connecting' ? 'bg-[var(--c-yellow-fg)]' : 'bg-danger';
  return (
    <div className="space-y-2 px-2 text-xs text-muted">
      <div className="flex items-center gap-2" role="status">
        <span className={`h-2 w-2 rounded-full ${dot}`} />
        {conn === 'online' ? 'Connected to host' : conn === 'connecting' ? 'Connecting…' : 'Reconnecting…'}
      </div>
      {stats && conn === 'online' && (
        <div className="space-y-1.5">
          <Meter label="CPU" value={stats.cpu / 100} text={`${stats.cpu}%`} />
          <Meter label="Memory" value={stats.memory / stats.memoryTotal} text={`${bytes(stats.memory)} / ${bytes(stats.memoryTotal)}`} />
          {stats.diskTotal > 0 && <Meter label="Disk" value={1 - stats.diskFree / stats.diskTotal} text={`${bytes(stats.diskFree)} free`} />}
          <div className="flex justify-between">
            <span>Network</span>
            <span className="text-faint tabular-nums">↓ {rate(stats.netIn)} ↑ {rate(stats.netOut)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function Meter({ label, value, text }: { label: string; value: number; text: string }) {
  return (
    <div>
      <div className="flex justify-between">
        <span>{label}</span>
        <span className="text-faint tabular-nums">{text}</span>
      </div>
      <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-hover">
        <div className="h-full rounded-full bg-[var(--c-gray-fg)] transition-[width] duration-500" style={{ width: `${Math.round(Math.min(1, value) * 100)}%` }} />
      </div>
    </div>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const s = useStore();
  const go = (v: View) => {
    s.setView(v);
    onNavigate?.();
  };
  return (
    <nav className="flex h-full flex-col gap-4 bg-sidebar px-2 py-3" aria-label="Main">
      <div className="flex items-center gap-2 px-2 py-1">
        <Logo />
        <span className="font-semibold tracking-tight">KDEKO</span>
        <span className="ml-auto truncate text-xs text-faint">{s.session?.role === 'device' ? s.session.device.name : 'Host'}</span>
      </div>
      <div className="space-y-px">
        <div className="px-2 pb-1 text-xs font-medium text-faint">Profiles</div>
        {s.profiles.map((p) => (
          <NavItem
            key={p.id}
            icon={<LayoutGrid size={15} />}
            label={p.name}
            on={s.view === 'deck' && p.id === s.activeId}
            onClick={() => {
              s.setActive(p.id);
              onNavigate?.();
            }}
          />
        ))}
      </div>
      <div className="space-y-px">
        <NavItem icon={<GraduationCap size={15} />} label="Student" on={s.view === 'student'} onClick={() => go('student')} />
        <NavItem icon={<Activity size={15} />} label="Monitor" on={s.view === 'monitor'} onClick={() => go('monitor')} />
        <NavItem icon={<AppWindow size={15} />} label="Apps" on={s.view === 'apps'} onClick={() => go('apps')} />
        <NavItem icon={<HardDrive size={15} />} label="Storage" on={s.view === 'storage'} onClick={() => go('storage')} />
        <NavItem
          icon={<Gamepad2 size={15} />}
          label="Capture"
          on={s.view === 'capture'}
          onClick={() => go('capture')}
          badge={s.capture.live ? <span className="h-2 w-2 rounded-full bg-[var(--c-red-fg)]" aria-label="Live" /> : undefined}
        />
        {s.session?.role === 'host' && <NavItem icon={<Smartphone size={15} />} label="Devices" on={s.view === 'devices'} onClick={() => go('devices')} />}
        <NavItem icon={<SettingsIcon size={15} />} label="Settings" on={s.view === 'settings'} onClick={() => go('settings')} />
      </div>
      <div className="mt-auto">
        <Status />
      </div>
    </nav>
  );
}

function Toast() {
  const t = useStore((s) => s.toast);
  if (!t) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[60] flex justify-center px-4" aria-live="polite">
      <div key={t.id} className="kd-in max-w-[480px] rounded-md bg-bg px-3.5 py-2 text-sm shadow-popover">
        <span className={t.tone === 'error' ? 'text-danger' : ''}>{t.text}</span>
      </div>
    </div>
  );
}

export function App() {
  useTheme();
  const s = useStore();
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    s.loadSession();
  }, []);

  if (!s.session) {
    return (
      <div className="flex h-full items-center justify-center text-muted">
        <Loader2 className="kd-spin" size={20} />
      </div>
    );
  }
  if (!s.session.role) return <Pair />;

  const profile = active(s);
  const main = s.view === 'student' ? <Student /> : s.view === 'capture' ? <Capture /> : s.view === 'apps' ? <Apps /> : s.view === 'storage' ? <Storage /> : s.view === 'monitor' ? <Monitor /> : s.view === 'devices' ? <Devices /> : s.view === 'settings' ? <Settings /> : <Deck />;
  const dot = s.conn === 'online' ? 'bg-ok' : s.conn === 'connecting' ? 'bg-[var(--c-yellow-fg)]' : 'bg-danger';

  return (
    <div className="flex h-full">
      <aside className="hidden w-[240px] shrink-0 border-r border-line md:block">
        <Sidebar />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-2 md:hidden" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
          <button type="button" aria-label="Open menu" className="rounded-md p-1.5 text-muted hover:bg-hover" onClick={() => setMenu(true)}>
            <Menu size={18} />
          </button>
          <select
            aria-label="Profile"
            className="min-w-0 flex-1 truncate bg-transparent text-sm font-medium outline-none"
            value={profile?.id}
            onChange={(e) => s.setActive(e.target.value)}
          >
            {s.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <span className={`mr-2 h-2 w-2 rounded-full ${dot}`} role="status" aria-label={s.conn} />
        </header>

        <main className="min-h-0 flex-1 overflow-auto">
          <UpdateBanner />
          {s.session.role === 'device' && <InstallHint />}
          {main}
        </main>
      </div>

      {menu && (
        <div className="fixed inset-0 z-40 bg-black/30 md:hidden" onClick={() => setMenu(false)}>
          <div className="kd-in h-full w-[260px] shadow-popover" onClick={(e) => e.stopPropagation()}>
            <Sidebar onNavigate={() => setMenu(false)} />
          </div>
        </div>
      )}
      <Toast />
    </div>
  );
}
