import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { PRIORITIES, type Assignment, type AssignmentInput } from '../../../shared/student.ts';
import { Button, Field, inputClass, Modal } from '../ui.tsx';
import { call, timeLeft, useNow } from './data.ts';

const PRIORITY = {
  high: { label: 'High', bg: 'var(--c-red-bg)', fg: 'var(--c-red-fg)' },
  medium: { label: 'Medium', bg: 'var(--c-yellow-bg)', fg: 'var(--c-yellow-fg)' },
  low: { label: 'Low', bg: 'var(--c-gray-bg)', fg: 'var(--c-gray-fg)' },
} as const;

const REMINDERS = [
  { label: 'No reminder', value: 0 },
  { label: '15 min before', value: 15 },
  { label: '1 hour before', value: 60 },
  { label: '3 hours before', value: 180 },
  { label: '1 day before', value: 1440 },
  { label: '2 days before', value: 2880 },
  { label: '1 week before', value: 10080 },
];

/** `datetime-local` value in local time. */
const toLocalInput = (ts: number) => {
  const d = new Date(ts - new Date(ts).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};

export function AssignmentsWidget({ assignments }: { assignments: Assignment[] }) {
  const now = useNow(30_000);
  const [editing, setEditing] = useState<Assignment | 'new' | null>(null);
  const [showDone, setShowDone] = useState(false);
  const open = assignments.filter((a) => !a.done).sort((a, b) => a.dueAt - b.dueAt);
  const done = assignments.filter((a) => a.done).sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));

  const toggle = (a: Assignment) => {
    const { id, createdAt, completedAt, ...input } = a;
    void id;
    void createdAt;
    void completedAt;
    call(`/api/student/assignments/${a.id}`, { ...input, done: !a.done }, 'PUT');
  };

  return (
    <div>
      {open.length === 0 && <p className="py-2 text-sm text-muted">Nothing due. Add your next assignment or exam.</p>}
      <ul className="divide-y divide-line">
        {open.map((a) => (
          <Row key={a.id} a={a} now={now} onToggle={() => toggle(a)} onEdit={() => setEditing(a)} />
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button onClick={() => setEditing('new')}>
          <Plus size={14} /> Add assignment
        </Button>
        {done.length > 0 && (
          <Button variant="ghost" onClick={() => setShowDone(!showDone)}>
            {showDone ? 'Hide' : 'Show'} completed ({done.length})
          </Button>
        )}
      </div>
      {showDone && (
        <ul className="mt-2 divide-y divide-line opacity-70">
          {done.map((a) => (
            <Row key={a.id} a={a} now={now} onToggle={() => toggle(a)} onEdit={() => setEditing(a)} />
          ))}
        </ul>
      )}
      {editing && <AssignmentEditor assignment={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Row({ a, now, onToggle, onEdit }: { a: Assignment; now: number; onToggle: () => void; onEdit: () => void }) {
  const p = PRIORITY[a.priority];
  const overdue = !a.done && a.dueAt < now;
  const soon = !a.done && !overdue && a.dueAt - now < 86_400_000;
  return (
    <li className="flex items-center gap-3 py-2.5">
      <button
        type="button"
        role="checkbox"
        aria-checked={a.done}
        aria-label={`Mark "${a.title}" ${a.done ? 'not done' : 'done'}`}
        onClick={onToggle}
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border ${a.done ? 'border-accent bg-accent text-white' : 'border-line-strong hover:bg-hover'}`}
      >
        {a.done && <Check size={14} />}
      </button>
      <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-left">
        <span className={`block truncate text-sm ${a.done ? 'text-muted line-through' : 'font-medium'}`}>{a.title}</span>
        <span className="block truncate text-xs text-muted">
          {a.subject && <>{a.subject} · </>}
          {new Date(a.dueAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
          {!a.done && <span className={`sm:hidden ${overdue ? 'font-medium text-danger' : soon ? 'font-medium text-fg' : ''}`}> · {timeLeft(a.dueAt, now)}</span>}
        </span>
      </button>
      {!a.done && (
        <span className={`hidden text-xs tabular-nums sm:inline ${overdue ? 'font-medium text-danger' : soon ? 'font-medium text-fg' : 'text-muted'}`}>{timeLeft(a.dueAt, now)}</span>
      )}
      <span className="rounded px-1.5 text-xs font-medium" style={{ background: p.bg, color: p.fg }}>
        {p.label}
      </span>
      <button type="button" aria-label={`Edit "${a.title}"`} onClick={onEdit} className="rounded p-1.5 text-faint hover:bg-hover hover:text-fg">
        <Pencil size={14} />
      </button>
    </li>
  );
}

function AssignmentEditor({ assignment, onClose }: { assignment: Assignment | null; onClose: () => void }) {
  const [form, setForm] = useState<AssignmentInput>(
    assignment
      ? { title: assignment.title, subject: assignment.subject, priority: assignment.priority, dueAt: assignment.dueAt, notes: assignment.notes, done: assignment.done, remindMinutes: assignment.remindMinutes }
      : { title: '', subject: '', priority: 'medium', dueAt: new Date().setHours(23, 59, 0, 0) + 86_400_000, notes: '', done: false, remindMinutes: 1440 },
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (patch: Partial<AssignmentInput>) => setForm((f) => ({ ...f, ...patch }));

  async function save() {
    const ok = assignment ? await call(`/api/student/assignments/${assignment.id}`, form, 'PUT') : await call('/api/student/assignments', form);
    if (ok) onClose();
  }
  async function remove() {
    if (assignment && (await call(`/api/student/assignments/${assignment.id}`, undefined, 'DELETE'))) onClose();
  }

  return (
    <Modal title={assignment ? 'Edit assignment' : 'New assignment'} onClose={onClose}>
      <form
        className="space-y-3 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Title">
          <input className={inputClass} autoFocus value={form.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Cardiology case write-up" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Subject">
            <input className={inputClass} value={form.subject} maxLength={60} onChange={(e) => set({ subject: e.target.value })} placeholder="e.g. Physiology" />
          </Field>
          <Field label="Priority">
            <select className={inputClass} value={form.priority} onChange={(e) => set({ priority: e.target.value as AssignmentInput['priority'] })}>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY[p].label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Due">
            <input
              type="datetime-local"
              className={inputClass}
              value={toLocalInput(form.dueAt)}
              onChange={(e) => e.target.value && set({ dueAt: new Date(e.target.value).getTime() })}
            />
          </Field>
          <Field label="Reminder" hint="A notification on your Mac and your devices.">
            <select className={inputClass} value={form.remindMinutes} onChange={(e) => set({ remindMinutes: Number(e.target.value) })}>
              {REMINDERS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Notes">
          <textarea className={`${inputClass} h-20 py-1.5`} value={form.notes} maxLength={2000} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        <div className="flex items-center gap-2 pt-2">
          {assignment &&
            (confirmDelete ? (
              <>
                <Button variant="danger" onClick={remove}>
                  <Trash2 size={14} /> Delete for good
                </Button>
                <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
                  Keep
                </Button>
              </>
            ) : (
              <Button variant="ghost" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={14} /> Delete
              </Button>
            ))}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!form.title.trim()}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
