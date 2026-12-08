import { ChevronDown, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, ChevronUp, ExternalLink, FileText, Maximize, Monitor, Play, Plus, RotateCcw, Square, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { PDF_APPS, PRESENTATION_APPS, type AcademicProfile, type Control } from '../../../shared/student.ts';
import { uid } from '../api.ts';
import { useStore } from '../store.ts';
import { AppIcon, Button, inputClass } from '../ui.tsx';
import { call, clock, saveProfile, useNow } from './data.ts';

const send = (c: Control) => call('/api/student/control', c);

/** A large, touch-friendly control. */
function Pad({ label, icon, onClick, wide, primary }: { label: string; icon: ReactNode; onClick: () => void; wide?: boolean; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-lg border text-xs font-medium transition-colors active:scale-[0.98] ${
        primary ? 'border-transparent bg-[var(--c-blue-bg)] text-[var(--c-blue-fg)] hover:brightness-95' : 'border-line hover:bg-hover active:bg-press'
      } ${wide ? 'col-span-2 min-h-[72px] text-sm' : ''}`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function AppPicker<T extends string>({ value, options, onChange, label }: { value: T; options: readonly T[]; onChange: (v: T) => void; label: string }) {
  return (
    <label className="flex items-center gap-2 text-xs text-muted">
      {value !== 'Browser' && <AppIcon app={value} size={18} />}
      <span className="sr-only">{label}</span>
      <select className={`${inputClass} h-7 w-auto`} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {o === 'Browser' ? 'Browser (front window)' : o}
          </option>
        ))}
      </select>
    </label>
  );
}

export function PdfWidget({ profile }: { profile: AcademicProfile }) {
  const role = useStore((s) => s.session?.role);
  const app = profile.pdfApp;
  const op = (o: Extract<Control, { target: 'pdf' }>['op']) => send({ target: 'pdf', op: o, app });
  const [path, setPath] = useState('');
  const [label, setLabel] = useState('');

  async function addMaterial() {
    if (!path.trim()) return;
    const name = label.trim() || path.trim().split('/').filter(Boolean).pop() || 'Material';
    if (await saveProfile({ ...profile, materials: [...profile.materials, { id: uid(), label: name.slice(0, 60), path: path.trim() }] })) {
      setPath('');
      setLabel('');
    }
  }

  return (
    <div>
      <div className="mb-3 flex justify-end">
        <AppPicker label="PDF app" value={app} options={PDF_APPS} onChange={(v) => saveProfile({ ...profile, pdfApp: v })} />
      </div>
      <div className="grid grid-cols-4 gap-2">
        <Pad wide label="Previous page" icon={<ChevronLeft size={22} />} onClick={() => op('previous')} />
        <Pad wide primary label="Next page" icon={<ChevronRight size={22} />} onClick={() => op('next')} />
        <Pad label="Scroll up" icon={<ChevronUp size={18} />} onClick={() => op('scrollUp')} />
        <Pad label="Scroll down" icon={<ChevronDown size={18} />} onClick={() => op('scrollDown')} />
        <Pad label="Zoom out" icon={<ZoomOut size={18} />} onClick={() => op('zoomOut')} />
        <Pad label="Zoom in" icon={<ZoomIn size={18} />} onClick={() => op('zoomIn')} />
        <Pad label="First page" icon={<ChevronFirst size={18} />} onClick={() => op('first')} />
        <Pad label="Last page" icon={<ChevronLast size={18} />} onClick={() => op('last')} />
        <Pad label="Full screen" icon={<Maximize size={18} />} onClick={() => op('fullscreen')} />
      </div>

      <div className="mt-5 text-xs font-medium text-muted">Study materials</div>
      {profile.materials.length === 0 && (
        <p className="mt-1 text-xs text-faint">{role === 'host' ? 'Add PDFs or folders you open often.' : 'Add PDFs or folders from KDEKO on your Mac.'}</p>
      )}
      <ul className="mt-1 divide-y divide-line">
        {profile.materials.map((m) => (
          <li key={m.id} className="flex items-center gap-2 py-1.5">
            <FileText size={15} className="shrink-0 text-faint" />
            <span className="min-w-0 flex-1 truncate text-sm" title={m.path}>
              {m.label}
            </span>
            <Button size="sm" onClick={() => call(`/api/student/profiles/${profile.id}/materials/${m.id}/open`)}>
              Open on Mac
            </Button>
            {role === 'host' && (
              <button
                type="button"
                aria-label={`Remove ${m.label}`}
                className="rounded p-1 text-faint hover:bg-hover hover:text-danger"
                onClick={() => saveProfile({ ...profile, materials: profile.materials.filter((x) => x.id !== m.id) })}
              >
                <Trash2 size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {role === 'host' && (
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input className={inputClass} placeholder="~/Documents/Lectures/week3.pdf" value={path} onChange={(e) => setPath(e.target.value)} aria-label="File or folder path" />
          <input className={`${inputClass} sm:w-40`} placeholder="Name (optional)" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} aria-label="Name" />
          <Button onClick={addMaterial} disabled={!path.trim()}>
            <Plus size={14} /> Add
          </Button>
        </div>
      )}
    </div>
  );
}

export function PresentationWidget({ profile }: { profile: AcademicProfile }) {
  const live = useStore((s) => s.student);
  const offset = useStore((s) => s.studentOffset);
  const now = useNow(500) + offset;
  const app = profile.presentationApp;
  const op = (o: Extract<Control, { target: 'presentation' }>['op']) => send({ target: 'presentation', op: o, app });
  const p = live?.presentation;
  const elapsed = p ? p.elapsedMs + (p.startedAt ? now - p.startedAt : 0) : 0;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`text-2xl font-semibold tabular-nums ${p?.startedAt ? '' : 'text-muted'}`} role="timer" aria-label={`Presentation time ${clock(elapsed)}`}>
            {clock(elapsed)}
          </span>
          {p?.startedAt ? (
            <Button size="sm" onClick={() => call('/api/student/presentation-timer', { op: 'stop' })}>
              Pause
            </Button>
          ) : (
            <Button size="sm" onClick={() => call('/api/student/presentation-timer', { op: 'start' })}>
              Start timer
            </Button>
          )}
          <button type="button" aria-label="Reset presentation timer" className="rounded p-1.5 text-faint hover:bg-hover hover:text-fg" onClick={() => call('/api/student/presentation-timer', { op: 'reset' })}>
            <RotateCcw size={14} />
          </button>
        </div>
        <AppPicker label="Presentation app" value={app} options={PRESENTATION_APPS} onChange={(v) => saveProfile({ ...profile, presentationApp: v })} />
      </div>
      <div className="grid grid-cols-4 gap-2">
        <Pad wide label="Previous slide" icon={<ChevronLeft size={22} />} onClick={() => op('previous')} />
        <Pad wide primary label="Next slide" icon={<ChevronRight size={22} />} onClick={() => op('next')} />
        <Pad wide label="Start slide show" icon={<Play size={18} />} onClick={() => op('start')} />
        <Pad wide label="End slide show" icon={<Square size={16} />} onClick={() => op('end')} />
      </div>
      <p className="mt-2 text-xs text-faint">Starting the slide show also starts the timer. {app === 'Browser' ? 'Browser slides: keep the slides window in front on the Mac.' : `Open the presentation in ${app} on the Mac first.`}</p>
    </div>
  );
}

export function ResourcesWidget({ profile }: { profile: AcademicProfile }) {
  const role = useStore((s) => s.session?.role);
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  async function add() {
    const u = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
    if (await saveProfile({ ...profile, resources: [...profile.resources, { id: uid(), label: (label.trim() || new URL(u).hostname).slice(0, 60), url: u }] })) {
      setLabel('');
      setUrl('');
    }
  }
  return (
    <div>
      {profile.resources.length === 0 && <p className="py-1 text-sm text-muted">Save the journals, libraries and references you use.</p>}
      <ul className="divide-y divide-line">
        {profile.resources.map((r) => (
          <li key={r.id} className="flex items-center gap-2 py-1.5">
            <a href={r.url} target="_blank" rel="noreferrer noopener" className="min-w-0 flex-1 truncate text-sm hover:underline">
              {r.label}
              <span className="ml-2 text-xs text-faint">{new URL(r.url).hostname}</span>
            </a>
            {role === 'device' && (
              <Button size="sm" variant="ghost" onClick={() => call(`/api/student/profiles/${profile.id}/resources/${r.id}/open`)} title="Open on the Mac">
                <Monitor size={14} /> On Mac
              </Button>
            )}
            <a href={r.url} target="_blank" rel="noreferrer noopener" aria-label={`Open ${r.label}`} className="rounded p-1 text-faint hover:bg-hover hover:text-fg">
              <ExternalLink size={14} />
            </a>
            <button type="button" aria-label={`Remove ${r.label}`} className="rounded p-1 text-faint hover:bg-hover hover:text-danger" onClick={() => saveProfile({ ...profile, resources: profile.resources.filter((x) => x.id !== r.id) })}>
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="mt-2 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input className={`${inputClass} sm:w-40`} placeholder="Name" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} aria-label="Link name" />
        <input className={inputClass} placeholder="https://pubmed.ncbi.nlm.nih.gov" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Link address" />
        <Button type="submit" disabled={!url.trim()}>
          <Plus size={14} /> Add link
        </Button>
      </form>
      <p className="mt-2 text-xs text-faint">Links open only when you choose. Student Mode itself works offline.</p>
    </div>
  );
}
