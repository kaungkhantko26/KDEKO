import { ArrowDown, ArrowUp, Copy, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { COLORS } from '../../../shared/schema.ts';
import { WIDGETS, type AcademicProfile, type Template, type Widget } from '../../../shared/student.ts';
import { Button, colorVars, Field, inputClass, Modal, SectionTitle } from '../ui.tsx';
import { AssignmentsWidget } from './Assignments.tsx';
import { PdfWidget, PresentationWidget, ResourcesWidget } from './Controllers.tsx';
import { call, saveProfile, useIntegrations, useStudent } from './data.ts';
import { StatsWidget, TimerWidget } from './Timer.tsx';

export const WIDGET_NAMES: Record<Widget, string> = {
  timer: 'Study timer',
  stats: 'Study statistics',
  assignments: 'Assignments',
  pdf: 'PDF and documents',
  presentation: 'Presentation',
  resources: 'Research links',
};

/** Student Mode: an academic profile's dashboard. */
export function Student() {
  const s = useStudent();
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!s.data || !s.profile) {
    return (
      <div className="flex h-64 items-center justify-center text-muted">
        <Loader2 className="kd-spin" size={18} />
      </div>
    );
  }
  const { data, profile } = s;
  const template = data.templates.find((t) => t.id === profile.template);

  const widget = (w: Widget): ReactNode => {
    switch (w) {
      case 'timer':
        return <TimerWidget profile={profile} />;
      case 'stats':
        return <StatsWidget stats={s.stats} />;
      case 'assignments':
        return <AssignmentsWidget assignments={s.assignments} />;
      case 'pdf':
        return <PdfWidget profile={profile} />;
      case 'presentation':
        return <PresentationWidget profile={profile} />;
      case 'resources':
        return <ResourcesWidget profile={profile} />;
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 pt-5 pb-24 sm:px-10 sm:pt-12">
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <h1 className="text-[28px] font-bold sm:text-[36px]">Student</h1>
        <span className="rounded px-1.5 py-0.5 text-xs font-medium" style={colorVars(profile.color)}>
          {template?.name ?? 'Custom'}
        </span>
      </div>
      <p className="mb-6 text-muted">Your study space. The timer and controls work from any paired device, and everything stays on your Mac.</p>

      <div className="mb-8 flex flex-wrap items-center gap-2">
        <label className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
          <span className="text-xs font-medium text-muted">Profile</span>
          <select
            className={`${inputClass} h-9 min-w-0 flex-1 sm:w-64 sm:flex-none`}
            value={profile.id}
            onChange={(e) => call('/api/student/active', { id: e.target.value }, 'PUT')}
            aria-label="Academic profile"
          >
            {data.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <Button onClick={() => setEditing(true)}>
          <Pencil size={14} /> Customize
        </Button>
        <Button onClick={() => call('/api/student/profiles', { duplicateOf: profile.id })}>
          <Copy size={14} /> Duplicate
        </Button>
        <Button onClick={() => setCreating(true)}>
          <Plus size={14} /> New profile
        </Button>
        {data.profiles.length > 1 &&
          (confirmDelete ? (
            <span className="flex items-center gap-1 text-sm">
              Delete “{profile.name}”?
              <Button
                variant="danger"
                size="sm"
                onClick={async () => {
                  await call(`/api/student/profiles/${profile.id}`, undefined, 'DELETE');
                  setConfirmDelete(false);
                }}
              >
                Delete
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
            </span>
          ) : (
            <Button variant="ghost" onClick={() => setConfirmDelete(true)} aria-label="Delete profile">
              <Trash2 size={14} />
            </Button>
          ))}
      </div>

      {profile.widgets.length === 0 && <p className="text-sm text-muted">This profile shows nothing yet. Choose widgets with Customize.</p>}
      {/* Two columns on wide screens: widgets keep their order, filling left then right. */}
      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-2">
        {profile.widgets.map((w) => (
          <section key={w} className="min-w-0" aria-label={WIDGET_NAMES[w]}>
            <SectionTitle>{WIDGET_NAMES[w]}</SectionTitle>
            <div className="pt-2">{widget(w)}</div>
          </section>
        ))}
      </div>

      <div className="mt-10">
        <Integrations />
      </div>

      {editing && <ProfileEditor profile={profile} onClose={() => setEditing(false)} />}
      {creating && <NewProfile templates={data.templates} onClose={() => setCreating(false)} />}
    </div>
  );
}

function Integrations() {
  const list = useIntegrations();
  const [open, setOpen] = useState(false);
  return (
    <>
      <SectionTitle
        right={
          <Button size="sm" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Hide' : 'Show'}
          </Button>
        }
      >
        Integrations
      </SectionTitle>
      {open && (
        <div className="divide-y divide-line">
          {list === null && <p className="py-2 text-sm text-muted">Checking…</p>}
          {list?.map((i) => {
            const badge = { available: ['green', 'Ready'], partial: ['yellow', 'Partly available'], unavailable: ['gray', 'Not available'] }[i.status] as [never, string];
            return (
              <div key={i.id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{i.name}</span>
                  <span className="rounded px-1.5 text-xs font-medium" style={colorVars(badge[0])}>
                    {badge[1]}
                  </span>
                </div>
                <p className="mt-0.5 text-sm text-muted">{i.description}</p>
                <p className="mt-1 text-xs text-faint">
                  Works with: {i.targets.map((t) => `${t.name}${t.available ? '' : ' (not installed)'}`).join(', ')}
                </p>
                <p className="text-xs text-faint">macOS permissions: {i.permissions.join('; ')}</p>
              </div>
            );
          })}
          <p className="py-3 text-xs text-faint">Anki, OSCE stations, IDE, Git and more are planned for later phases of Student Mode and aren’t available yet.</p>
        </div>
      )}
    </>
  );
}

function NewProfile({ templates, onClose }: { templates: Template[]; onClose: () => void }) {
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? 'custom');
  const [name, setName] = useState('');
  async function create() {
    const p = await call<AcademicProfile>('/api/student/profiles', { template: templateId, name: name.trim() || undefined });
    if (p) {
      await call('/api/student/active', { id: p.id }, 'PUT');
      onClose();
    }
  }
  return (
    <Modal title="New academic profile" onClose={onClose} width={480}>
      <div className="space-y-3 p-5">
        <div role="radiogroup" aria-label="Template" className="space-y-1.5">
          {templates.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={templateId === t.id}
              onClick={() => setTemplateId(t.id)}
              className={`w-full rounded-md border p-3 text-left transition-colors ${templateId === t.id ? 'border-accent shadow-[0_0_0_1px_var(--accent)]' : 'border-line hover:bg-hover'}`}
            >
              <div className="text-sm font-medium">{t.name}</div>
              <div className="text-xs text-muted">{t.description}</div>
            </button>
          ))}
        </div>
        <Field label="Name" hint="For example your course or year.">
          <input className={inputClass} value={name} maxLength={60} placeholder={templates.find((t) => t.id === templateId)?.name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={create}>
            Create
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function ProfileEditor({ profile, onClose }: { profile: AcademicProfile; onClose: () => void }) {
  const [p, setP] = useState(profile);
  const set = (patch: Partial<AcademicProfile>) => setP((x) => ({ ...x, ...patch }));
  const timer = (patch: Partial<AcademicProfile['timer']>) => setP((x) => ({ ...x, timer: { ...x.timer, ...patch } }));
  const move = (w: Widget, d: -1 | 1) => {
    const list = [...p.widgets];
    const i = list.indexOf(w);
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    set({ widgets: list });
  };
  const toggle = (w: Widget) => set({ widgets: p.widgets.includes(w) ? p.widgets.filter((x) => x !== w) : [...p.widgets, w] });
  const num = (v: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(v) || min)));

  return (
    <Modal title="Customize profile" onClose={onClose} width={520}>
      <form
        className="space-y-4 p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await saveProfile(p)) onClose();
        }}
      >
        <div className="grid grid-cols-[1fr_auto] gap-3">
          <Field label="Name">
            <input className={inputClass} value={p.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label="Color">
            <div className="flex h-8 items-center gap-1">
              {COLORS.filter((c) => c !== 'default').map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={c}
                  aria-pressed={p.color === c}
                  onClick={() => set({ color: c })}
                  className={`h-5 w-5 rounded-full ${p.color === c ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg)]' : ''}`}
                  style={{ background: `var(--c-${c}-fg)` }}
                />
              ))}
            </div>
          </Field>
        </div>

        <div>
          <div className="mb-1 text-xs font-medium text-muted">Widgets</div>
          <ul className="divide-y divide-line rounded-md border border-line">
            {[...p.widgets, ...WIDGETS.filter((w) => !p.widgets.includes(w))].map((w) => {
              const on = p.widgets.includes(w);
              return (
                <li key={w} className="flex items-center gap-2 px-3 py-1.5">
                  <input type="checkbox" id={`w-${w}`} checked={on} onChange={() => toggle(w)} className="h-4 w-4 accent-[var(--accent)]" />
                  <label htmlFor={`w-${w}`} className={`flex-1 text-sm ${on ? '' : 'text-muted'}`}>
                    {WIDGET_NAMES[w]}
                  </label>
                  {on && (
                    <>
                      <button type="button" aria-label={`Move ${WIDGET_NAMES[w]} up`} className="rounded p-1 text-faint hover:bg-hover" onClick={() => move(w, -1)}>
                        <ArrowUp size={14} />
                      </button>
                      <button type="button" aria-label={`Move ${WIDGET_NAMES[w]} down`} className="rounded p-1 text-faint hover:bg-hover" onClick={() => move(w, 1)}>
                        <ArrowDown size={14} />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        <div>
          <div className="mb-1 text-xs font-medium text-muted">Study timer (minutes)</div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Focus">
              <input type="number" inputMode="numeric" className={inputClass} min={1} max={180} value={p.timer.focusMin} onChange={(e) => timer({ focusMin: num(e.target.value, 1, 180) })} />
            </Field>
            <Field label="Short break">
              <input type="number" inputMode="numeric" className={inputClass} min={1} max={60} value={p.timer.shortBreakMin} onChange={(e) => timer({ shortBreakMin: num(e.target.value, 1, 60) })} />
            </Field>
            <Field label="Long break">
              <input type="number" inputMode="numeric" className={inputClass} min={1} max={120} value={p.timer.longBreakMin} onChange={(e) => timer({ longBreakMin: num(e.target.value, 1, 120) })} />
            </Field>
            <Field label="Long break every">
              <input type="number" inputMode="numeric" className={inputClass} min={2} max={12} value={p.timer.longEvery} onChange={(e) => timer({ longEvery: num(e.target.value, 2, 12) })} />
            </Field>
          </div>
          <label className="mt-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={p.timer.autoStart} onChange={(e) => timer({ autoStart: e.target.checked })} className="h-4 w-4 accent-[var(--accent)]" />
            Start the next session automatically
          </label>
          <label className="mt-1 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={p.timer.notify} onChange={(e) => timer({ notify: e.target.checked })} className="h-4 w-4 accent-[var(--accent)]" />
            Notify on the Mac when a session ends
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!p.name.trim()}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
