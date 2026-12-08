import { closestCenter, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Check, Loader2, Minus, Pencil, Plus, Square, X } from 'lucide-react';
import { useState } from 'react';
import type { DeckButton, Page, Profile } from '../../shared/schema.ts';
import { uid } from './api.ts';
import { ButtonEditor, typeLabel } from './ButtonEditor.tsx';
import { active, canEdit, useStore } from './store.ts';
import { NowPlayingTile } from './NowPlaying.tsx';
import { AppIcon, appIconName, Button, colorVars, Field, Icon, inputClass, Modal } from './ui.tsx';

function Tile({ b, editing, onEdit }: { b: DeckButton; editing: boolean; onEdit: () => void }) {
  const run = useStore((s) => s.runs[b.id]);
  const exec = useStore((s) => s.run);
  const stop = useStore((s) => s.stop);
  const running = run?.status === 'running';
  // Long work (commands, macros, Docker) can be stopped by tapping the button again.
  const stoppable = running && ['shell', 'macro', 'docker'].includes(b.action.type);
  const [confirming, setConfirming] = useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: b.id, disabled: !editing });

  const press = () => {
    if (editing) return onEdit();
    if (b.action.type === 'none') return;
    if (running) return stoppable ? stop(b.id) : undefined;
    if (b.confirm) setConfirming(true);
    else exec(b);
  };

  return (
    <>
      <button
        ref={setNodeRef}
        type="button"
        onClick={press}
        aria-label={`${b.label || typeLabel(b.action.type)}${editing ? ' (edit)' : stoppable ? ' (running, tap to stop)' : ''}`}
        {...(editing ? { ...attributes, ...listeners } : {})}
        style={{ transform: CSS.Transform.toString(transform), transition, gridColumn: b.size === 2 ? 'span 2' : undefined, zIndex: isDragging ? 10 : undefined }}
        className={`group relative flex min-w-0 flex-col justify-between overflow-hidden rounded-lg border bg-card p-3 text-left transition-[background,border-color,box-shadow] select-none sm:p-3.5 ${
          b.size === 2 ? 'aspect-[2/1]' : 'aspect-square'
        } ${isDragging ? 'border-line-strong shadow-popover' : 'border-line hover:bg-hover active:bg-press'} ${editing ? 'cursor-grab touch-none' : ''}`}
      >
        {appIconName(b.icon) ? (
          // Real app icons carry their own shape and colour.
          <span className="-m-0.5 flex h-10 w-10 items-center justify-center sm:h-11 sm:w-11">
            <AppIcon app={appIconName(b.icon)!} size={44} />
          </span>
        ) : (
          <span className="flex h-9 w-9 items-center justify-center rounded-md sm:h-10 sm:w-10" style={colorVars(b.color)}>
            <Icon name={b.icon} size={20} />
          </span>
        )}
        {stoppable && (
          <span className="absolute inset-x-3 bottom-3 flex items-center gap-1.5 bg-card text-xs text-muted sm:inset-x-3.5 sm:bottom-3.5">
            <Square size={10} fill="currentColor" />
            {run?.progress && run.progress.total > 0 ? `Step ${Math.max(1, run.progress.step)} of ${run.progress.total} · ` : ''}Stop
          </span>
        )}
        <span className="line-clamp-2 text-[13px] leading-snug font-medium [overflow-wrap:anywhere] sm:text-sm">{b.label}</span>

        <span className="absolute top-2.5 right-2.5">
          {editing ? (
            <Pencil size={13} className="text-faint" />
          ) : run?.status === 'running' ? (
            <Loader2 size={15} className="kd-spin text-muted" />
          ) : run?.status === 'ok' ? (
            <Check size={15} className="text-ok" />
          ) : run?.status === 'error' ? (
            <X size={15} className="text-danger" />
          ) : null}
        </span>
      </button>

      {confirming && (
        <Modal title={`Run “${b.label}”?`} onClose={() => setConfirming(false)} width={360}>
          <p className="px-5 pt-1.5 text-sm text-muted">{typeLabel(b.action.type)} on your Mac.</p>
          <div className="flex justify-end gap-2 p-5">
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              autoFocus
              onClick={() => {
                setConfirming(false);
                exec(b, true);
              }}
            >
              Run
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

function PageDialog({ page, canDelete, onSave, onDelete, onClose }: { page: Page; canDelete: boolean; onSave: (name: string) => void; onDelete: () => void; onClose: () => void }) {
  const [name, setName] = useState(page.name);
  return (
    <Modal title="Page" onClose={onClose} width={360}>
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSave(name.trim());
        }}
      >
        <Field label="Name">
          <input className={inputClass} value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          {canDelete && (
            <Button variant="danger" onClick={onDelete}>
              Delete page
            </Button>
          )}
          <div className="flex-1" />
          <Button variant="primary" type="submit">
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const newButton = (): DeckButton => ({ id: uid(), label: '', icon: 'Square', color: 'default', size: 1, confirm: false, action: { type: 'app.open', app: '' } });

export function Deck() {
  const s = useStore();
  const profile = active(s);
  const editable = canEdit(s);
  const [editingButton, setEditingButton] = useState<{ b: DeckButton; isNew: boolean } | null>(null);
  const [editingPage, setEditingPage] = useState<Page | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (!profile) return <div className="p-10 text-muted">No profiles yet.</div>;
  const page = profile.pages.find((p) => p.id === s.pageId) ?? profile.pages[0];

  const save = (p: Profile) => s.updateProfile(p).catch(() => {});
  const savePage = (pg: Page) => save({ ...profile, pages: profile.pages.map((x) => (x.id === pg.id ? pg : x)) });

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = page.buttons.findIndex((b) => b.id === e.active.id);
    const to = page.buttons.findIndex((b) => b.id === e.over!.id);
    savePage({ ...page, buttons: arrayMove(page.buttons, from, to) });
  };

  return (
    <div className="mx-auto w-full max-w-[960px] px-4 pt-5 pb-24 sm:px-10 sm:pt-12">
      {/* Title */}
      <div className="mb-4 flex items-start gap-3 sm:mb-6">
        {s.editing ? (
          <input
            className="min-w-0 flex-1 bg-transparent text-[28px] leading-tight font-bold outline-none sm:text-[36px]"
            defaultValue={profile.name}
            key={profile.id}
            aria-label="Profile name"
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== profile.name && save({ ...profile, name: e.target.value.trim() })}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        ) : (
          <h1 className="min-w-0 flex-1 truncate text-[28px] leading-tight font-bold sm:text-[36px]">{profile.name}</h1>
        )}
        {editable && (
          <Button variant={s.editing ? 'primary' : 'outline'} size="sm" className="mt-1.5 sm:mt-2.5" onClick={() => s.setEditing(!s.editing)}>
            {s.editing ? 'Done' : 'Edit'}
          </Button>
        )}
      </div>

      {/* Page tabs */}
      <div className="mb-5 flex items-center gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]">
        {profile.pages.map((pg) => {
          const on = pg.id === page.id;
          return (
            <button
              key={pg.id}
              type="button"
              onClick={() => (on && s.editing ? setEditingPage(pg) : s.setPage(pg.id))}
              className={`-mb-px flex shrink-0 items-center gap-1 border-b-2 px-2 py-1.5 text-sm transition-colors ${on ? 'border-fg font-medium text-fg' : 'border-transparent text-muted hover:text-fg'}`}
            >
              {pg.name}
              {on && s.editing && <Pencil size={11} className="text-faint" />}
            </button>
          );
        })}
        {s.editing && (
          <button
            type="button"
            aria-label="Add page"
            className="ml-1 rounded p-1 text-faint hover:bg-hover hover:text-fg"
            onClick={() => {
              const pg: Page = { id: uid(), name: `Page ${profile.pages.length + 1}`, buttons: [] };
              save({ ...profile, pages: [...profile.pages, pg] });
              s.setPage(pg.id);
            }}
          >
            <Plus size={15} />
          </button>
        )}
        <div className="flex-1" />
        {s.editing && (
          <div className="flex shrink-0 items-center gap-1 pb-1 text-xs text-muted">
            <span className="hidden sm:inline">Columns</span>
            <button type="button" aria-label="Fewer columns" className="rounded p-1 hover:bg-hover disabled:opacity-30" disabled={profile.columns <= 2} onClick={() => save({ ...profile, columns: profile.columns - 1 })}>
              <Minus size={13} />
            </button>
            <span className="w-3 text-center tabular-nums">{profile.columns}</span>
            <button type="button" aria-label="More columns" className="rounded p-1 hover:bg-hover disabled:opacity-30" disabled={profile.columns >= 8} onClick={() => save({ ...profile, columns: profile.columns + 1 })}>
              <Plus size={13} />
            </button>
          </div>
        )}
      </div>

      {/* Grid: columns scale down on narrow portrait phones */}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={page.buttons.map((b) => b.id)} strategy={rectSortingStrategy}>
          <div className="grid gap-2.5 sm:gap-3" style={{ gridTemplateColumns: `repeat(min(${profile.columns}, var(--deck-max-cols)), minmax(0, 1fr))` }}>
            {page.buttons.map((b) => (
              b.action.type === 'nowplaying' ? (
                <NowPlayingTile key={b.id} b={b} editing={s.editing} onEdit={() => setEditingButton({ b, isNew: false })} />
              ) : (
                <Tile key={b.id} b={b} editing={s.editing} onEdit={() => setEditingButton({ b, isNew: false })} />
              )
            ))}
            {s.editing && (
              <button
                type="button"
                onClick={() => setEditingButton({ b: newButton(), isNew: true })}
                className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line-strong text-sm text-faint hover:bg-hover hover:text-muted"
              >
                <Plus size={18} />
                New
              </button>
            )}
          </div>
        </SortableContext>
      </DndContext>

      {!s.editing && page.buttons.length === 0 && (
        <div className="py-16 text-center text-muted">
          This page is empty.{' '}
          {editable ? (
            <button type="button" className="underline underline-offset-2 hover:text-fg" onClick={() => s.setEditing(true)}>
              Add buttons
            </button>
          ) : (
            'Add buttons on your Mac.'
          )}
        </div>
      )}

      {editingButton && (
        <ButtonEditor
          initial={editingButton.b}
          isNew={editingButton.isNew}
          onClose={() => setEditingButton(null)}
          onSave={(b) => {
            const buttons = editingButton.isNew ? [...page.buttons, b] : page.buttons.map((x) => (x.id === b.id ? b : x));
            savePage({ ...page, buttons });
            setEditingButton(null);
          }}
          onDelete={() => {
            savePage({ ...page, buttons: page.buttons.filter((x) => x.id !== editingButton.b.id) });
            setEditingButton(null);
          }}
        />
      )}
      {editingPage && (
        <PageDialog
          page={editingPage}
          canDelete={profile.pages.length > 1}
          onClose={() => setEditingPage(null)}
          onSave={(name) => {
            savePage({ ...editingPage, name });
            setEditingPage(null);
          }}
          onDelete={() => {
            const pages = profile.pages.filter((x) => x.id !== editingPage.id);
            save({ ...profile, pages });
            s.setPage(pages[0].id);
            setEditingPage(null);
          }}
        />
      )}
    </div>
  );
}
