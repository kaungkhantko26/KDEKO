import { icons } from 'lucide-react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { COLORS, HOST_APPROVED_TYPES, type Action, type AppInfo, type ActionType, type ColorName, type DeckButton, type DockerInfo, type MacroStep, type StepAction } from '../../shared/schema.ts';
import { api } from './api.ts';
import { useStore } from './store.ts';
import { AppIcon, appIconName, Button, colorVars, Field, Icon, inputClass, Modal } from './ui.tsx';

const TYPES: { type: ActionType; label: string }[] = [
  { type: 'app.open', label: 'Open app' },
  { type: 'app.focus', label: 'Switch to app' },
  { type: 'app.quit', label: 'Quit app' },
  { type: 'url.open', label: 'Open link' },
  { type: 'path.open', label: 'Open file or folder' },
  { type: 'keys', label: 'Keyboard shortcut' },
  { type: 'volume', label: 'Volume' },
  { type: 'media', label: 'Media playback' },
  { type: 'brightness', label: 'Brightness' },
  { type: 'system', label: 'System' },
  { type: 'shell', label: 'Terminal command' },
  { type: 'docker', label: 'Docker container' },
  { type: 'shortcut', label: 'Run Shortcut (Focus and more)' },
  { type: 'macro', label: 'Macro (several steps)' },
  { type: 'nowplaying', label: 'Now Playing card' },
  { type: 'none', label: 'Nothing (label only)' },
];

export const typeLabel = (t: ActionType) => TYPES.find((x) => x.type === t)?.label ?? t;

function defaults(type: ActionType): Action {
  switch (type) {
    case 'app.open':
    case 'app.focus':
    case 'app.quit':
      return { type, app: '' };
    case 'url.open':
      return { type, url: 'https://' };
    case 'path.open':
      return { type, path: '~/' };
    case 'keys':
      return { type, combo: '' };
    case 'volume':
      return { type, op: 'up' };
    case 'media':
      return { type, op: 'playpause' };
    case 'brightness':
      return { type, op: 'up' };
    case 'system':
      return { type, op: 'lock' };
    case 'shell':
      return { type, command: '' };
    case 'docker':
      return { type, op: 'toggle', container: '' };
    case 'shortcut':
      return { type, name: '' };
    case 'macro':
      return { type, stopOnError: true, steps: [{ action: { type: 'app.open', app: '' }, delayMs: 0 }] };
    case 'nowplaying':
    case 'none':
      return { type };
  }
}

// ---------- icon picker ----------
const ICON_NAMES = Object.keys(icons);

function IconPicker({ value, color, app, onChange }: { value: string; color: ColorName; app?: string; onChange: (v: string) => void }) {
  const [q, setQ] = useState('');
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (s ? ICON_NAMES.filter((n) => n.toLowerCase().includes(s)) : ICON_NAMES).slice(0, 48);
  }, [q]);
  return (
    <div className="rounded-md border border-line-strong">
      <input className="h-8 w-full border-b border-line bg-transparent px-2.5 text-sm outline-none placeholder:text-faint" placeholder="Search icons…" value={q} onChange={(e) => setQ(e.target.value)} />
      {app && (
        <button
          type="button"
          onClick={() => onChange(`app:${app}`)}
          className={`flex w-full items-center gap-2.5 border-b border-line px-2.5 py-1.5 text-left text-sm hover:bg-hover ${value === `app:${app}` ? 'font-medium' : 'text-muted'}`}
        >
          <AppIcon app={app} size={22} />
          Use the {app} icon
          {value === `app:${app}` && <span className="ml-auto text-xs text-accent">Selected</span>}
        </button>
      )}
      <div className="grid max-h-36 grid-cols-8 gap-0.5 overflow-auto p-1.5">
        {matches.map((n) => (
          <button
            key={n}
            type="button"
            title={n}
            aria-label={n}
            onClick={() => onChange(n)}
            className="flex aspect-square items-center justify-center rounded hover:bg-hover"
            style={n === value ? colorVars(color) : undefined}
          >
            <Icon name={n} size={17} />
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- installed apps ----------
let appsCache: Promise<string[]> | null = null;
const loadApps = () =>
  (appsCache ??= api<AppInfo[]>('/api/apps')
    .then((list) => list.map((a) => a.name))
    .catch(() => {
      appsCache = null;
      return [];
    }));

/** Searchable list of the Mac's installed apps, with their real icons. Free text still works. */
function AppPicker({ value, onChange, onPick }: { value: string; onChange: (v: string) => void; onPick: (name: string) => void }) {
  const [apps, setApps] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  useEffect(() => {
    loadApps().then(setApps);
  }, []);
  const exact = apps.includes(value);
  const matches = useMemo(() => {
    const s = value.trim().toLowerCase();
    if (!s || exact) return apps.slice(0, 50);
    const hits = apps.filter((n) => n.toLowerCase().includes(s));
    return hits.sort((x, y) => Number(!x.toLowerCase().startsWith(s)) - Number(!y.toLowerCase().startsWith(s))).slice(0, 50);
  }, [apps, value, exact]);
  const pick = (n: string) => {
    onPick(n);
    setOpen(false);
  };

  return (
    <div className="relative">
      {exact && (
        <span className="pointer-events-none absolute top-1.5 left-2">
          <AppIcon app={value} size={20} />
        </span>
      )}
      <input
        className={`${inputClass} ${exact ? 'pl-9' : ''}`}
        value={value}
        placeholder="Search your apps…"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        required
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (!open || !matches.length) return;
          if (e.key === 'ArrowDown') (e.preventDefault(), setActive((i) => Math.min(matches.length - 1, i + 1)));
          else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((i) => Math.max(0, i - 1)));
          else if (e.key === 'Enter') (e.preventDefault(), pick(matches[active]));
          else if (e.key === 'Escape') (e.stopPropagation(), setOpen(false));
        }}
      />
      {open && matches.length > 0 && (
        <ul role="listbox" className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-md bg-bg p-1 shadow-popover">
          {matches.map((n, i) => (
            <li key={n}>
              <button
                type="button"
                role="option"
                aria-selected={n === value}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(n)}
                className={`flex w-full items-center gap-2.5 rounded px-2 py-1 text-left text-sm ${i === active ? 'bg-hover' : ''}`}
              >
                <AppIcon app={n} size={22} />
                <span className="truncate">{n}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {apps.length > 0 && value.trim() && !exact && !open && (
        <span className="mt-1 block text-xs text-[var(--c-orange-fg)]">Not found in your Applications folders. It still works if the name is exact.</span>
      )}
    </div>
  );
}

// ---------- Docker container names, fetched once per editor ----------
function useContainers(enabled: boolean) {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    if (!enabled) return;
    api<DockerInfo>('/api/docker/containers')
      .then((d) => setNames(d.containers.map((c) => c.name)))
      .catch(() => {});
  }, [enabled]);
  return names;
}

// ---------- shortcuts from the Shortcuts app, fetched once per editor ----------
function useShortcuts(enabled: boolean) {
  const [names, setNames] = useState<string[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    api<{ available: boolean; names: string[] }>('/api/shortcuts')
      .then((r) => setNames(r.names))
      .catch(() => setNames([]));
  }, [enabled]);
  return names;
}

// ---------- action fields (shared by buttons and macro steps) ----------
function ActionFields({ action, onChange, allowMacro, onAppChosen }: { action: Action; onChange: (a: Action) => void; allowMacro: boolean; onAppChosen?: (name: string) => void }) {
  const role = useStore((s) => s.session?.role);
  const containers = useContainers(action.type === 'docker');
  const shortcuts = useShortcuts(action.type === 'shortcut');
  const a = action;
  const set = (patch: Partial<Action>) => onChange({ ...a, ...patch } as Action);
  // Paired devices cannot write or change commands and file paths; the server enforces this too.
  const locked = role !== 'host' && HOST_APPROVED_TYPES.includes(a.type);
  const listId = useMemo(() => `containers-${Math.random().toString(36).slice(2)}`, []);

  return (
    <div className="space-y-3">
      <select className={inputClass} aria-label="Action" value={a.type} onChange={(e) => onChange(defaults(e.target.value as ActionType))}>
        {TYPES.filter((t) => allowMacro || (t.type !== 'macro' && t.type !== 'nowplaying')).map((t) => (
          <option key={t.type} value={t.type} disabled={role !== 'host' && HOST_APPROVED_TYPES.includes(t.type) && t.type !== a.type}>
            {t.label}
          </option>
        ))}
      </select>

      {(a.type === 'app.open' || a.type === 'app.focus' || a.type === 'app.quit') && (
        <Field label="App">
          <AppPicker
            value={a.app}
            onChange={(app) => set({ app })}
            onPick={(app) => {
              set({ app });
              onAppChosen?.(app);
            }}
          />
        </Field>
      )}
      {a.type === 'url.open' && (
        <Field label="URL">
          <input className={inputClass} type="url" value={a.url} onChange={(e) => set({ url: e.target.value })} required />
        </Field>
      )}
      {a.type === 'path.open' && (
        <Field label="Path" hint={locked ? 'Only the host computer can change file paths.' : 'Use ~ for your home folder.'}>
          <input className={inputClass} value={a.path} disabled={locked} onChange={(e) => set({ path: e.target.value })} required />
        </Field>
      )}
      {a.type === 'keys' && (
        <Field label="Shortcut" hint="Modifiers cmd, shift, opt, ctrl joined with +. Keys: letters, return, space, tab, esc, arrows, f1–f12.">
          <input className={`${inputClass} font-mono`} value={a.combo} placeholder="cmd+shift+4" onChange={(e) => set({ combo: e.target.value })} required />
        </Field>
      )}
      {a.type === 'volume' && (
        <div className="flex gap-3">
          <Field label="Operation">
            <select className={inputClass} value={a.op} onChange={(e) => set({ op: e.target.value as typeof a.op })}>
              <option value="up">Up</option>
              <option value="down">Down</option>
              <option value="toggle">Toggle mute</option>
              <option value="mute">Mute</option>
              <option value="unmute">Unmute</option>
              <option value="set">Set level</option>
            </select>
          </Field>
          {a.op === 'set' && (
            <Field label="Level (0–100)">
              <input className={inputClass} type="number" min={0} max={100} value={a.value ?? 50} onChange={(e) => set({ value: Math.max(0, Math.min(100, Number(e.target.value))) })} />
            </Field>
          )}
        </div>
      )}
      {a.type === 'media' && (
        <Field label="Operation">
          <select className={inputClass} value={a.op} onChange={(e) => set({ op: e.target.value as typeof a.op })}>
            <option value="playpause">Play / pause</option>
            <option value="next">Next track</option>
            <option value="previous">Previous track</option>
          </select>
        </Field>
      )}
      {a.type === 'brightness' && (
        <Field label="Operation" hint="Works on built-in and Apple displays.">
          <select className={inputClass} value={a.op} onChange={(e) => set({ op: e.target.value as typeof a.op })}>
            <option value="up">Brighter</option>
            <option value="down">Dimmer</option>
          </select>
        </Field>
      )}
      {a.type === 'system' && (
        <Field label="Operation">
          <select className={inputClass} value={a.op} onChange={(e) => set({ op: e.target.value as typeof a.op })}>
            <option value="lock">Lock screen</option>
            <option value="displaysleep">Turn display off</option>
            <option value="sleep">Sleep</option>
          </select>
        </Field>
      )}
      {a.type === 'shell' && (
        <>
          <Field label="Command" hint={locked ? 'Only the host computer can add or change commands.' : 'Runs with zsh as your user. Times out after 5 minutes; tap the running button to stop it.'}>
            <textarea className={`${inputClass} h-20 py-1.5 font-mono text-[13px]`} value={a.command} disabled={locked} onChange={(e) => set({ command: e.target.value })} required />
          </Field>
          <Field label="Working folder (optional)">
            <input className={`${inputClass} font-mono text-[13px]`} value={a.cwd ?? ''} disabled={locked} placeholder="~/projects/app" onChange={(e) => set({ cwd: e.target.value || undefined })} />
          </Field>
        </>
      )}
      {a.type === 'docker' && (
        <div className="flex gap-3">
          <Field label="Container" hint={containers.length ? undefined : 'Docker not reachable; type the container name.'}>
            <input
              className={`${inputClass} font-mono text-[13px]`}
              list={listId}
              value={a.container}
              placeholder="postgres"
              pattern="[A-Za-z0-9][A-Za-z0-9_.\-]*"
              onChange={(e) => set({ container: e.target.value.trim() })}
              required
            />
            <datalist id={listId}>
              {containers.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </Field>
          <Field label="Operation">
            <select className={inputClass} value={a.op} onChange={(e) => set({ op: e.target.value as typeof a.op })}>
              <option value="toggle">Start / stop</option>
              <option value="start">Start</option>
              <option value="stop">Stop</option>
              <option value="restart">Restart</option>
            </select>
          </Field>
        </div>
      )}
      {a.type === 'shortcut' && (
        <>
          <Field label="Shortcut" hint={locked ? 'Only the host computer can choose shortcuts.' : shortcuts && shortcuts.length === 0 ? 'No shortcuts found. Create one in the Shortcuts app first.' : 'From the Shortcuts app on this Mac.'}>
            <select className={inputClass} value={a.name} disabled={locked} onChange={(e) => set({ name: e.target.value })} required>
              <option value="" disabled>
                {shortcuts === null ? 'Loading…' : 'Choose a shortcut'}
              </option>
              {a.name && !shortcuts?.includes(a.name) && <option value={a.name}>{a.name} (not found)</option>}
              {shortcuts?.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
          <details className="rounded-md bg-hover px-3 py-2 text-xs text-muted">
            <summary className="cursor-pointer font-medium text-fg">Make a Focus button for Mac, iPhone and iPad</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-4">
              <li>Open the Shortcuts app on this Mac and make a new shortcut, e.g. “Focus On”.</li>
              <li>Add the <b>Set Focus</b> action and choose a Focus (Do Not Disturb, Work, Study…) and Turn On, Turn Off or Toggle.</li>
              <li>In System Settings → Focus, turn on <b>Share across devices</b> so your iPhone and iPad follow the Mac.</li>
              <li>Pick the shortcut here. Pressing the button on any paired device switches Focus everywhere.</li>
            </ol>
          </details>
        </>
      )}
      {a.type === 'macro' && <MacroSteps macro={a} onChange={onChange} />}
    </div>
  );
}

function MacroSteps({ macro, onChange }: { macro: Extract<Action, { type: 'macro' }>; onChange: (a: Action) => void }) {
  const steps = macro.steps;
  const setSteps = (next: MacroStep[]) => onChange({ ...macro, steps: next });
  const update = (i: number, patch: Partial<MacroStep>) => setSteps(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...steps];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setSteps(next);
  };

  return (
    <div className="space-y-2">
      {steps.map((s, i) => (
        <div key={i} className="rounded-md border border-line p-3">
          <div className="mb-2 flex items-center gap-1">
            <span className="flex-1 text-xs font-medium text-muted">Step {i + 1}</span>
            <button type="button" aria-label="Move step up" disabled={i === 0} onClick={() => move(i, -1)} className="rounded p-1 text-faint hover:bg-hover hover:text-fg disabled:opacity-30">
              <ArrowUp size={13} />
            </button>
            <button type="button" aria-label="Move step down" disabled={i === steps.length - 1} onClick={() => move(i, 1)} className="rounded p-1 text-faint hover:bg-hover hover:text-fg disabled:opacity-30">
              <ArrowDown size={13} />
            </button>
            <button type="button" aria-label="Remove step" disabled={steps.length === 1} onClick={() => setSteps(steps.filter((_, j) => j !== i))} className="rounded p-1 text-faint hover:bg-hover hover:text-danger disabled:opacity-30">
              <Trash2 size={13} />
            </button>
          </div>
          <ActionFields action={s.action} allowMacro={false} onChange={(a) => update(i, { action: a as StepAction })} />
          {i < steps.length - 1 && (
            <label className="mt-3 flex items-center gap-2 text-xs text-muted">
              Then wait
              <input
                className={`${inputClass.replace('w-full', 'w-20')} h-7 tabular-nums`}
                type="number"
                min={0}
                max={60}
                step={0.1}
                value={s.delayMs / 1000}
                onChange={(e) => update(i, { delayMs: Math.round(Math.max(0, Math.min(60, Number(e.target.value) || 0)) * 1000) })}
              />
              seconds
            </label>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Button size="sm" variant="ghost" disabled={steps.length >= 30} onClick={() => setSteps([...steps, { action: { type: 'app.open', app: '' }, delayMs: 0 }])}>
          <Plus size={14} /> Add step
        </Button>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-[var(--accent)]" checked={macro.stopOnError} onChange={(e) => onChange({ ...macro, stopOnError: e.target.checked })} />
          Stop if a step fails
        </label>
      </div>
    </div>
  );
}

// ---------- editor ----------
export function ButtonEditor({ initial, isNew, onSave, onDelete, onClose }: { initial: DeckButton; isNew: boolean; onSave: (b: DeckButton) => void; onDelete: () => void; onClose: () => void }) {
  const [b, setB] = useState<DeckButton>(initial);
  const [apps, setApps] = useState<string[]>([]);
  useEffect(() => {
    loadApps().then(setApps);
  }, []);
  const chosenApp = 'app' in b.action && apps.includes(b.action.app) ? b.action.app : undefined;

  return (
    <Modal title={isNew ? 'New button' : 'Edit button'} onClose={onClose} width={520}>
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(b);
        }}
      >
        <div className="flex items-end gap-3">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg" style={appIconName(b.icon) ? undefined : colorVars(b.color)}>
            <Icon name={b.icon} size={24} />
          </div>
          <Field label="Label">
            <input className={inputClass} value={b.label} maxLength={60} autoFocus={isNew} onChange={(e) => setB({ ...b, label: e.target.value })} />
          </Field>
        </div>

        <Field label="Color">
          <div className="flex flex-wrap gap-1.5">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={c}
                title={c}
                onClick={() => setB({ ...b, color: c })}
                className={`h-7 w-7 rounded-md border ${b.color === c ? 'border-accent ring-1 ring-accent' : 'border-line'}`}
                style={{ background: `var(--c-${c}-bg)` }}
              >
                <span className="mx-auto block h-2.5 w-2.5 rounded-full" style={{ background: `var(--c-${c}-fg)` }} />
              </button>
            ))}
          </div>
        </Field>

        <Field label="Icon">
          <IconPicker value={b.icon} color={b.color} app={chosenApp} onChange={(icon) => setB({ ...b, icon })} />
        </Field>

        <div>
          <span className="mb-1 block text-xs font-medium text-muted">Action</span>
          <ActionFields
            action={b.action}
            allowMacro
            onChange={(action) =>
              setB({
                ...b,
                action,
                confirm: action.type !== b.action.type ? ['shell', 'system'].includes(action.type) || b.confirm : b.confirm,
                // The Now Playing card needs the width.
                ...(action.type === 'nowplaying' && b.action.type !== 'nowplaying' ? { size: 2 as const, label: b.label || 'Now Playing', icon: 'Music' } : {}),
              })
            }
            onAppChosen={(name) =>
              // Picking an app fills in the label and uses the app's own icon, unless you've chosen your own.
              setB((prev) => ({
                ...prev,
                // Keep a custom label; replace an empty one or one that's just another app's name.
                label: prev.label.trim() && !apps.includes(prev.label) ? prev.label : name,
                icon: prev.icon === 'Square' || prev.icon.startsWith('app:') ? `app:${name}` : prev.icon,
              }))
            }
          />
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-[var(--accent)]" checked={b.confirm} onChange={(e) => setB({ ...b, confirm: e.target.checked })} />
            Ask before running
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-[var(--accent)]" checked={b.size === 2} onChange={(e) => setB({ ...b, size: e.target.checked ? 2 : 1 })} />
            Wide button
          </label>
        </div>

        <div className="flex items-center gap-2 border-t border-line pt-4">
          {!isNew && (
            <Button variant="danger" onClick={onDelete}>
              Delete
            </Button>
          )}
          <div className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit">
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
