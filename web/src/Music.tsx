import { Music as MusicIcon, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { NowPlaying } from '../../shared/schema.ts';
import { PlaylistPanel } from './Playlists.tsx';
import { useStore } from './store.ts';
import { AppIcon, Button, SectionTitle } from './ui.tsx';
import { api } from './api.ts';

const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

/** A full music controller: what's playing, seek, transport, shuffle, repeat, volume and playlists. */
export function Music() {
  const np = useStore((s) => s.nowPlaying);
  const watch = useStore((s) => s.watchNowPlaying);
  useEffect(() => {
    watch(true);
    return () => watch(false);
  }, [watch]);

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 pt-5 pb-24 sm:px-10 sm:pt-12">
      <h1 className="mb-1 text-[28px] font-bold sm:text-[36px]">Music</h1>
      <p className="mb-8 text-muted">Control Music or Spotify on your Mac from here or any paired device.</p>
      <Sources />
      <BlockedNotice />
      {np ? <Player np={np} /> : <Idle />}
      <SectionTitle>Playlists</SectionTitle>
      <div className="pt-2">
        <PlaylistPanel initialApp={np?.app} />
      </div>
    </div>
  );
}

/** A browser refused to let KDEKO read its tabs, so YouTube can't show up. */
function BlockedNotice() {
  const blocked = useStore((s) => s.blockedBrowsers);
  const role = useStore((s) => s.session?.role);
  const notify = useStore((s) => s.notify);
  if (!blocked.length) return null;
  const names = blocked.join(' and ');
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg p-3 text-sm" style={{ background: 'var(--c-yellow-bg)' }} role="status">
      <span className="min-w-0 flex-1">
        <span className="font-medium">KDEKO can’t see YouTube in {names}.</span>{' '}
        <span className="text-muted">On your Mac: System Settings → Privacy &amp; Security → Automation → KDEKO, turn on {names}.</span>
      </span>
      {role === 'host' && (
        <Button size="sm" onClick={() => api('/api/host/permissions/automation', { body: {} }).catch((e) => notify((e as Error).message, 'error'))}>
          Open Settings
        </Button>
      )}
    </div>
  );
}

/** Switch between Music, Spotify and YouTube when more than one is open. */
function Sources() {
  const all = useStore((s) => s.nowPlayingAll);
  const np = useStore((s) => s.nowPlaying);
  const prefer = useStore((s) => s.preferPlayer);
  if (all.length < 2) return null;
  return (
    <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Music source">
      {all.map((s) => (
        <button
          key={s.app}
          type="button"
          role="tab"
          aria-selected={s.app === np?.app}
          onClick={() => prefer(s.app)}
          className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm ${s.app === np?.app ? 'border-transparent bg-press font-medium' : 'border-line text-muted hover:bg-hover'}`}
        >
          {s.app !== 'YouTube' && <AppIcon app={s.app} size={16} />}
          {s.app}
          {s.state === 'playing' && <span className="h-1.5 w-1.5 rounded-full bg-[var(--c-green-fg)]" aria-label="playing" />}
        </button>
      ))}
    </div>
  );
}

function Idle() {
  return (
    <div className="flex items-center gap-4 rounded-lg border border-line p-4">
      <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md bg-hover">
        <MusicIcon size={28} strokeWidth={1.5} className="text-faint" />
      </div>
      <div>
        <div className="font-medium">Nothing playing</div>
        <div className="text-sm text-muted">Choose a playlist below, or start something in Music or Spotify.</div>
      </div>
    </div>
  );
}

function Player({ np }: { np: NowPlaying }) {
  const player = useStore((s) => s.player);
  const set = useStore((s) => s.playerSet);
  const [, tick] = useState(0);
  const [artFailed, setArtFailed] = useState(false);
  // While a slider is being dragged, show the drag value rather than live updates.
  const [seekDrag, setSeekDrag] = useState<number | null>(null);
  const [volDrag, setVolDrag] = useState<number | null>(null);

  useEffect(() => {
    if (np.state !== 'playing') return;
    const t = setInterval(() => tick((x) => x + 1), 500);
    return () => clearInterval(t);
  }, [np.state, np.key]);
  useEffect(() => setArtFailed(false), [np.key]);

  const playing = np.state === 'playing';
  const live = np.position + (playing ? (Date.now() - np.at) / 1000 : 0);
  const pos = seekDrag ?? (np.duration ? Math.min(np.duration, live) : live);
  const volume = volDrag ?? np.volume ?? 0;
  const commitSeek = () => {
    if (seekDrag !== null) set(np.app, { seek: seekDrag });
    setSeekDrag(null);
  };
  const commitVolume = () => {
    if (volDrag !== null) set(np.app, { volume: volDrag });
    setVolDrag(null);
  };
  // Spotify only has repeat on/off.
  const nextRepeat = np.app === 'Spotify' ? (np.repeat === 'off' ? 'all' : 'off') : np.repeat === 'off' ? 'all' : np.repeat === 'all' ? 'one' : 'off';
  const repeatLabel = { off: 'Repeat off', all: 'Repeat all', one: 'Repeat one' }[np.repeat ?? 'off'];
  const toggle = (on: boolean | null) => (on ? 'bg-[var(--c-blue-bg)] text-[var(--c-blue-fg)]' : 'text-muted hover:bg-hover');
  const VolIcon = volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;

  return (
    <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-stretch">
      <div className="flex aspect-square w-56 max-w-full shrink-0 items-center justify-center overflow-hidden rounded-xl bg-hover shadow-sm sm:w-52">
        {np.artwork && !artFailed ? (
          <img src={np.artwork} alt="" className="h-full w-full object-cover" draggable={false} onError={() => setArtFailed(true)} />
        ) : (
          <AppIcon app={np.app} size={88} />
        )}
      </div>

      <div className="flex w-full min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-1.5 text-xs text-faint">
          {np.app !== 'YouTube' && <AppIcon app={np.app} size={14} />} {np.app === 'YouTube' ? `YouTube · ${np.browser ?? 'Browser'}` : np.app}{np.limited ? '' : ` · ${playing ? 'Playing' : 'Paused'}`}
        </div>
        <div className="mt-1 truncate text-xl font-semibold">{np.title}</div>
        <div className="truncate text-sm text-muted">{[np.artist, np.album].filter(Boolean).join(' · ')}</div>
        {np.limited && (
          <p className="mt-2 text-xs text-faint">
            For play state, seeking and volume, turn on “Allow JavaScript from Apple Events” in {np.browser ?? 'your browser'} (Safari: Develop menu; Chrome: View → Developer).
          </p>
        )}

        {np.duration > 0 && (
          <div className="mt-5">
            <input
              type="range"
              aria-label="Position"
              min={0}
              max={Math.round(np.duration)}
              step={1}
              value={Math.round(pos)}
              onChange={(e) => setSeekDrag(Number(e.target.value))}
              onPointerUp={commitSeek}
              onKeyUp={commitSeek}
              onBlur={commitSeek}
              className="kd-range w-full"
            />
            <div className="mt-1 flex justify-between text-xs text-faint tabular-nums">
              <span>{clock(pos)}</span>
              <span>-{clock(np.duration - pos)}</span>
            </div>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between sm:justify-start sm:gap-3">
          <button type="button" aria-label="Shuffle" aria-pressed={!!np.shuffle} disabled={np.shuffle === null} onClick={() => set(np.app, { shuffle: !np.shuffle })} className={`flex h-10 w-10 items-center justify-center rounded-full disabled:opacity-30 ${toggle(np.shuffle)}`}>
            <Shuffle size={18} />
          </button>
          <button type="button" aria-label="Previous track" onClick={() => player(np.app, 'previous')} className="flex h-12 w-12 items-center justify-center rounded-full text-fg hover:bg-hover active:bg-press">
            <SkipBack size={22} fill="currentColor" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={() => player(np.app, 'playpause')}
            className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--fg)] text-[var(--bg)] hover:opacity-90 active:scale-95"
          >
            {playing ? <Pause size={24} fill="currentColor" strokeWidth={1.5} /> : <Play size={24} fill="currentColor" strokeWidth={1.5} className="translate-x-0.5" />}
          </button>
          <button type="button" aria-label="Next track" onClick={() => player(np.app, 'next')} className="flex h-12 w-12 items-center justify-center rounded-full text-fg hover:bg-hover active:bg-press">
            <SkipForward size={22} fill="currentColor" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            aria-label={repeatLabel}
            title={repeatLabel}
            disabled={np.repeat === null}
            onClick={() => set(np.app, { repeat: nextRepeat })}
            className={`flex h-10 w-10 items-center justify-center rounded-full disabled:opacity-30 ${toggle(np.repeat !== null && np.repeat !== 'off')}`}
          >
            {np.repeat === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}
          </button>
        </div>

        {np.volume !== null && (
          <div className="mt-5 flex items-center gap-3">
            <button type="button" aria-label={volume === 0 ? 'Unmute' : 'Mute'} onClick={() => set(np.app, { volume: volume === 0 ? 50 : 0 })} className="rounded p-1 text-muted hover:bg-hover hover:text-fg">
              <VolIcon size={18} />
            </button>
            <input
              type="range"
              aria-label={`${np.app} volume`}
              min={0}
              max={100}
              value={volume}
              onChange={(e) => setVolDrag(Number(e.target.value))}
              onPointerUp={commitVolume}
              onKeyUp={commitVolume}
              onBlur={commitVolume}
              className="kd-range flex-1"
            />
            <span className="w-8 text-right text-xs text-faint tabular-nums">{volume}</span>
          </div>
        )}
      </div>
    </div>
  );
}
