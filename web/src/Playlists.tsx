import { ArrowLeft, ListMusic, Loader2, Play, Plus, Search, Shuffle, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Player } from '../../shared/schema.ts';
import { api } from './api.ts';
import { useStore } from './store.ts';
import { AppIcon, Button, inputClass, Modal } from './ui.tsx';

type Playlist = { id: string; name: string; count: number | null; smart: boolean };
type Track = { index: number; title: string; artist: string; duration: number };
type SpotifyPlaylist = { id: string; name: string; uri: string };

const APP_KEY = 'kdeko-music-app';
const SHUFFLE_KEY = 'kdeko-music-shuffle';
const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};
const mins = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Browse playlists in the chosen music app and play one, shuffled or from a track. */
export function PlaylistBrowser({ onClose, initialApp }: { onClose: () => void; initialApp?: Player }) {
  return (
    <Modal title="Playlists" onClose={onClose} width={520}>
      <div className="px-5 pt-3 pb-5">
        <PlaylistPanel initialApp={initialApp} onPlayed={onClose} />
      </div>
    </Modal>
  );
}

/** The playlist list itself, for the Music page and the Now Playing card's window. */
export function PlaylistPanel({ initialApp, onPlayed = () => {} }: { initialApp?: Player; onPlayed?: () => void }) {
  // Playlists exist for Music and Spotify only; a YouTube source falls back to the last choice.
  const remembered = store.get(APP_KEY) === 'Spotify' ? 'Spotify' : 'Music';
  const [app, setApp] = useState<Player>(initialApp === 'Music' || initialApp === 'Spotify' ? initialApp : remembered);
  const [shuffle, setShuffle] = useState(store.get(SHUFFLE_KEY) === '1');
  const choose = (a: Player) => {
    setApp(a);
    store.set(APP_KEY, a);
  };
  const toggleShuffle = () => {
    setShuffle(!shuffle);
    store.set(SHUFFLE_KEY, shuffle ? '0' : '1');
  };

  return (
    <div>
      <div className="flex items-center gap-2">
        <div className="flex rounded-md bg-hover p-0.5" role="tablist" aria-label="Music app">
          {(['Music', 'Spotify'] as const).map((a) => (
            <button
              key={a}
              type="button"
              role="tab"
              aria-selected={app === a}
              onClick={() => choose(a)}
              className={`flex h-7 items-center gap-1.5 rounded px-2.5 text-sm ${app === a ? 'bg-bg font-medium shadow-sm' : 'text-muted hover:text-fg'}`}
            >
              <AppIcon app={a} size={16} />
              {a}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <button
          type="button"
          aria-pressed={shuffle}
          onClick={toggleShuffle}
          className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-sm ${shuffle ? 'bg-[var(--c-blue-bg)] text-[var(--c-blue-fg)]' : 'text-muted hover:bg-hover'}`}
        >
          <Shuffle size={14} /> Shuffle
        </button>
      </div>
      <div className="pt-3">{app === 'Music' ? <MusicPlaylists shuffle={shuffle} onPlayed={onPlayed} /> : <SpotifyPlaylists shuffle={shuffle} onPlayed={onPlayed} />}</div>
    </div>
  );
}

async function play(body: object, onPlayed: () => void) {
  try {
    await api('/api/music/play', { body });
    onPlayed();
  } catch (e) {
    useStore.getState().notify((e as Error).message, 'error');
  }
}

function MusicPlaylists({ shuffle, onPlayed }: { shuffle: boolean; onPlayed: () => void }) {
  const [lists, setLists] = useState<Playlist[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Playlist | null>(null);

  useEffect(() => {
    api<{ playlists: Playlist[] }>('/api/music/Music/playlists')
      .then((r) => setLists(r.playlists))
      .catch((e) => setError((e as Error).message));
  }, []);

  if (open) return <MusicTracks playlist={open} shuffle={shuffle} onBack={() => setOpen(null)} onPlayed={onPlayed} />;
  if (error) return <p className="py-6 text-center text-sm text-muted">{error}</p>;
  if (!lists)
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
        <Loader2 size={16} className="kd-spin" /> Reading your playlists…
      </div>
    );
  const shown = lists.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <>
      {lists.length > 8 && (
        <div className="relative mb-2">
          <Search size={14} className="absolute top-2.5 left-2.5 text-faint" />
          <input className={`${inputClass} pl-8`} placeholder="Search playlists" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search playlists" />
        </div>
      )}
      {lists.length === 0 && <p className="py-6 text-center text-sm text-muted">No playlists in Music yet.</p>}
      <ul className="max-h-[55vh] divide-y divide-line overflow-auto">
        {shown.map((p) => (
          <li key={p.id} className="flex items-center gap-2">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left" onClick={() => setOpen(p)}>
              <ListMusic size={18} className="shrink-0 text-faint" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{p.name}</span>
                <span className="block text-xs text-faint">
                  {p.count ?? 0} song{p.count === 1 ? '' : 's'}
                  {p.smart ? ' · Smart playlist' : ''}
                </span>
              </span>
            </button>
            <button
              type="button"
              aria-label={`Play ${p.name}${shuffle ? ' shuffled' : ''}`}
              disabled={!p.count}
              onClick={() => play({ app: 'Music', playlist: p.id, shuffle }, onPlayed)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fg hover:bg-hover active:bg-press disabled:opacity-30"
            >
              {shuffle ? <Shuffle size={16} /> : <Play size={16} fill="currentColor" />}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function MusicTracks({ playlist, shuffle, onBack, onPlayed }: { playlist: Playlist; shuffle: boolean; onBack: () => void; onPlayed: () => void }) {
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api<{ tracks: Track[] }>(`/api/music/Music/playlists/${playlist.id}/tracks`)
      .then((r) => setTracks(r.tracks))
      .catch((e) => setError((e as Error).message));
  }, [playlist.id]);

  return (
    <>
      <div className="mb-2 flex items-center gap-2">
        <button type="button" aria-label="Back to playlists" onClick={onBack} className="rounded p-1.5 text-muted hover:bg-hover hover:text-fg">
          <ArrowLeft size={16} />
        </button>
        <span className="min-w-0 flex-1 truncate font-medium">{playlist.name}</span>
        <Button variant="primary" disabled={!playlist.count} onClick={() => play({ app: 'Music', playlist: playlist.id, shuffle }, onPlayed)}>
          {shuffle ? <Shuffle size={14} /> : <Play size={14} fill="currentColor" />} {shuffle ? 'Shuffle' : 'Play'}
        </Button>
      </div>
      {error && <p className="py-6 text-center text-sm text-muted">{error}</p>}
      {!tracks && !error && (
        <div className="flex justify-center py-8 text-muted">
          <Loader2 size={16} className="kd-spin" />
        </div>
      )}
      {tracks && tracks.length === 0 && <p className="py-6 text-center text-sm text-muted">This playlist is empty.</p>}
      <ol className="max-h-[55vh] overflow-auto">
        {tracks?.map((t) => (
          <li key={t.index}>
            <button
              type="button"
              onClick={() => play({ app: 'Music', playlist: playlist.id, shuffle, track: t.index }, onPlayed)}
              className="group flex w-full items-center gap-3 rounded-md px-1 py-1.5 text-left hover:bg-hover"
              aria-label={`Play ${t.title} by ${t.artist}`}
            >
              <span className="w-6 shrink-0 text-right text-xs text-faint tabular-nums group-hover:hidden">{t.index}</span>
              <Play size={12} fill="currentColor" className="hidden w-6 shrink-0 group-hover:block" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{t.title}</span>
                <span className="block truncate text-xs text-muted">{t.artist}</span>
              </span>
              {t.duration > 0 && <span className="text-xs text-faint tabular-nums">{mins(t.duration)}</span>}
            </button>
          </li>
        ))}
      </ol>
      {tracks && playlist.count !== null && playlist.count > tracks.length && <p className="mt-2 text-xs text-faint">Showing the first {tracks.length} songs.</p>}
    </>
  );
}

function SpotifyPlaylists({ shuffle, onPlayed }: { shuffle: boolean; onPlayed: () => void }) {
  const notify = useStore((s) => s.notify);
  const [lists, setLists] = useState<SpotifyPlaylist[] | null>(null);
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  const load = () => api<{ playlists: SpotifyPlaylist[] }>('/api/music/Spotify/playlists').then((r) => setLists(r.playlists));
  useEffect(() => {
    load().catch(() => setLists([]));
  }, []);

  async function add() {
    try {
      await api('/api/music/Spotify/playlists', { body: { link, name } });
      setLink('');
      setName('');
      load();
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }
  async function remove(p: SpotifyPlaylist) {
    await api(`/api/music/Spotify/playlists/${p.id}`, { method: 'DELETE' }).catch(() => {});
    load();
  }

  return (
    <>
      {lists?.length === 0 && <p className="py-2 text-sm text-muted">Spotify doesn’t let other apps read your playlists, so save the ones you want here once.</p>}
      <ul className="max-h-[45vh] divide-y divide-line overflow-auto">
        {lists?.map((p) => (
          <li key={p.id} className="flex items-center gap-2 py-1.5">
            <ListMusic size={18} className="shrink-0 text-faint" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{p.name}</span>
              <span className="block text-xs text-faint">{p.uri.startsWith('spotify:album') ? 'Album' : 'Playlist'}</span>
            </span>
            <button type="button" aria-label={`Remove ${p.name}`} onClick={() => remove(p)} className="rounded p-1.5 text-faint hover:bg-hover hover:text-danger">
              <Trash2 size={14} />
            </button>
            <button
              type="button"
              aria-label={`Play ${p.name}${shuffle ? ' shuffled' : ''}`}
              onClick={() => play({ app: 'Spotify', playlist: p.id, shuffle }, onPlayed)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fg hover:bg-hover active:bg-press"
            >
              {shuffle ? <Shuffle size={16} /> : <Play size={16} fill="currentColor" />}
            </button>
          </li>
        ))}
      </ul>
      <form
        className="mt-3 space-y-2 border-t border-line pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <div className="text-xs font-medium text-muted">Add a playlist or album</div>
        <input className={inputClass} placeholder="https://open.spotify.com/playlist/…" value={link} onChange={(e) => setLink(e.target.value)} aria-label="Spotify link" />
        <div className="flex gap-2">
          <input className={inputClass} placeholder="Name, e.g. Study focus" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label="Playlist name" />
          <Button type="submit" disabled={!link.trim()}>
            <Plus size={14} /> Save
          </Button>
        </div>
        <p className="text-xs text-faint">In Spotify: open the playlist → ••• → Share → Copy link.</p>
      </form>
    </>
  );
}
