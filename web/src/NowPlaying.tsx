import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ListMusic, Music, Pause, Pencil, Play, SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DeckButton } from '../../shared/schema.ts';
import { PlaylistBrowser } from './Playlists.tsx';
import { useStore } from './store.ts';
import { AppIcon } from './ui.tsx';

const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

/** A live card for whatever Music or Spotify is playing, with transport controls. */
export function NowPlayingTile({ b, editing, onEdit }: { b: DeckButton; editing: boolean; onEdit: () => void }) {
  const np = useStore((s) => s.nowPlaying);
  const watch = useStore((s) => s.watchNowPlaying);
  const player = useStore((s) => s.player);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: b.id, disabled: !editing });
  const [, tick] = useState(0);
  const [artFailed, setArtFailed] = useState(false);
  const [browsing, setBrowsing] = useState(false);

  useEffect(() => {
    watch(true);
    return () => watch(false);
  }, [watch]);
  // Advance the progress bar locally between server updates.
  useEffect(() => {
    if (np?.state !== 'playing') return;
    const t = setInterval(() => tick((x) => x + 1), 500);
    return () => clearInterval(t);
  }, [np?.state, np?.key]);
  useEffect(() => setArtFailed(false), [np?.key]);

  const elapsed = np ? np.position + (np.state === 'playing' ? (Date.now() - np.at) / 1000 : 0) : 0;
  const pos = np?.duration ? Math.min(np.duration, elapsed) : elapsed;
  const pct = np?.duration ? (pos / np.duration) * 100 : 0;
  const playing = np?.state === 'playing';
  const ctl = 'flex items-center justify-center rounded-full text-fg transition-colors hover:bg-hover active:bg-press disabled:opacity-30 disabled:pointer-events-none';

  return (
    <div
      ref={setNodeRef}
      role="group"
      aria-label={np ? `Now playing: ${np.title} by ${np.artist} in ${np.app}` : 'Now Playing: nothing playing'}
      style={{ transform: CSS.Transform.toString(transform), transition, gridColumn: 'span 2', zIndex: isDragging ? 10 : undefined }}
      className={`relative flex aspect-[2/1] min-w-0 gap-3 overflow-hidden rounded-lg border bg-card p-2.5 select-none sm:gap-4 sm:p-3 ${isDragging ? 'border-line-strong shadow-popover' : 'border-line'}`}
    >
      {/* Cover art, or the player's icon when there's none */}
      <div className="flex aspect-square h-full shrink-0 items-center justify-center overflow-hidden rounded-md bg-hover">
        {np?.artwork && !artFailed ? (
          <img src={np.artwork} alt="" className="h-full w-full object-cover" draggable={false} onError={() => setArtFailed(true)} />
        ) : np ? (
          <AppIcon app={np.app} size={56} />
        ) : (
          <Music size={28} strokeWidth={1.5} className="text-faint" />
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Title block and the Playlists button share a row, so the button never covers the text. */}
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            <div className="hidden text-[11px] text-faint sm:block">{np ? `${np.app} · ${playing ? 'Playing' : 'Paused'}` : b.label || 'Now Playing'}</div>
            <div className="truncate text-[13px] leading-snug font-medium sm:text-sm">{np ? np.title : 'Nothing playing'}</div>
            <div className="truncate text-xs text-muted">{np ? np.artist || np.album : 'Choose a playlist'}</div>
          </div>
          {!editing && (
            <button
              type="button"
              aria-label="Playlists"
              title="Playlists"
              onClick={() => setBrowsing(true)}
              className="-mt-0.5 -mr-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-line text-fg hover:bg-hover active:bg-press"
            >
              <ListMusic size={18} />
            </button>
          )}
        </div>

        <div className="mt-auto">
          {np && np.duration > 0 && (
            <div className="mb-1">
              <div className="h-1 overflow-hidden rounded-full bg-hover" role="progressbar" aria-valuemin={0} aria-valuemax={Math.round(np.duration)} aria-valuenow={Math.round(pos)} aria-label="Track position">
                <div className="h-full rounded-full bg-[var(--muted)]" style={{ width: `${pct}%` }} />
              </div>
              <div className="mt-0.5 hidden justify-between text-[10px] text-faint tabular-nums sm:flex">
                <span>{clock(pos)}</span>
                <span>-{clock(np.duration - pos)}</span>
              </div>
            </div>
          )}
          <div className="flex items-center justify-center gap-1 sm:gap-2">
            <button type="button" aria-label="Previous track" disabled={!np || editing} onClick={() => np && player(np.app, 'previous')} className={`${ctl} h-8 w-8 sm:h-9 sm:w-9`}>
              <SkipBack size={17} fill="currentColor" strokeWidth={1.5} />
            </button>
            <button type="button" aria-label={playing ? 'Pause' : 'Play'} disabled={!np || editing} onClick={() => np && player(np.app, 'playpause')} className={`${ctl} h-9 w-9 sm:h-10 sm:w-10`}>
              {playing ? <Pause size={20} fill="currentColor" strokeWidth={1.5} /> : <Play size={20} fill="currentColor" strokeWidth={1.5} className="translate-x-px" />}
            </button>
            <button type="button" aria-label="Next track" disabled={!np || editing} onClick={() => np && player(np.app, 'next')} className={`${ctl} h-8 w-8 sm:h-9 sm:w-9`}>
              <SkipForward size={17} fill="currentColor" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </div>

      {/* Portal: the card's own layout (transforms, overflow) must not clip the window. */}
      {browsing && createPortal(<PlaylistBrowser initialApp={np?.app} onClose={() => setBrowsing(false)} />, document.body)}
      {editing && (
        <button
          type="button"
          aria-label={`${b.label || 'Now Playing'} (edit)`}
          className="absolute inset-0 cursor-grab touch-none rounded-lg hover:bg-hover"
          onClick={onEdit}
          {...attributes}
          {...listeners}
        >
          <Pencil size={13} className="absolute top-2.5 right-2.5 text-faint" />
        </button>
      )}
    </div>
  );
}
