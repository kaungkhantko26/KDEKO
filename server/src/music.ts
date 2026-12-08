// Playlists in Music and Spotify: list, browse tracks, play (optionally shuffled or from a track).
// Music's playlists are read through AppleScript. Spotify's AppleScript can't list playlists, so the
// user saves Spotify playlist links once and KDEKO plays them by URI.
// Only validated ids are ever put into AppleScript; names never are.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Player } from '../../shared/schema.ts';
import { isInstalled } from './apps.ts';
import { getSetting, setSetting } from './db.ts';
import { osa, q } from './proc.ts';

export type Playlist = { id: string; name: string; count: number | null; smart: boolean };
export type PlaylistTrack = { index: number; title: string; artist: string; duration: number };
export type SpotifyPlaylist = { id: string; name: string; uri: string };

/** Music persistent IDs are 16 hex digits. */
export const MusicId = z.string().regex(/^[0-9A-F]{16}$/i, 'Invalid playlist id');
const MAX_TRACKS = 500;

/** Tests set this so nothing is played or launched on the machine running them. */
const dryRun = () => process.env.KDEKO_NATIVE_DRY_RUN === '1';

function requireApp(app: Player) {
  if (!isInstalled(app)) throw new Error(`${app} isn't installed on this Mac.`);
}

// ---------- Music ----------
export async function musicPlaylists(): Promise<Playlist[]> {
  requireApp('Music');
  if (dryRun()) return [];
  const out = await osa(`tell application "Music"
  set out to {}
  repeat with p in (get user playlists)
    try
      if class of p is not folder playlist then
        set end of out to (persistent ID of p) & tab & (count of tracks of p) & tab & (smart of p) & tab & (name of p)
      end if
    end try
  end repeat
end tell
set AppleScript's text item delimiters to linefeed
return out as text`);
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [id, count, smart, ...name] = line.split('\t');
      return { id, name: name.join('\t'), count: Number(count) || 0, smart: smart === 'true' };
    })
    .filter((p) => MusicId.safeParse(p.id).success);
}

const musicPlaylistRef = (id: string) => `(first playlist whose persistent ID is ${q(MusicId.parse(id).toUpperCase())})`;

export async function musicTracks(id: string): Promise<PlaylistTrack[]> {
  requireApp('Music');
  if (dryRun()) return [];
  // One Apple event per property instead of one per track: fast even for long playlists.
  const out = await osa(`tell application "Music"
  set p to ${musicPlaylistRef(id)}
  set n to count of tracks of p
  if n is 0 then return ""
  if n > ${MAX_TRACKS} then set n to ${MAX_TRACKS}
  set ns to name of every track of p
  set ar to artist of every track of p
  set du to duration of every track of p
end tell
set out to {}
repeat with i from 1 to n
  set d to 0
  try
    set d to (item i of du) as integer
  end try
  set end of out to (d as text) & tab & (item i of ar) & tab & (item i of ns)
end repeat
set AppleScript's text item delimiters to linefeed
return out as text`);
  return out
    .split('\n')
    .filter(Boolean)
    .map((line, i) => {
      const [d, artist, ...title] = line.split('\t');
      return { index: i + 1, title: title.join('\t'), artist, duration: Number(d) || 0 };
    });
}

export async function playMusic(id: string, opts: { shuffle: boolean; track?: number }) {
  requireApp('Music');
  const p = musicPlaylistRef(id);
  const target = opts.track ? `track ${Math.floor(opts.track)} of p` : 'p';
  if (dryRun()) return;
  await osa(`tell application "Music"
  set p to ${p}
  set shuffle enabled to ${opts.shuffle ? 'true' : 'false'}
  play ${target}
end tell`);
}

// ---------- Spotify ----------
/** Accepts open.spotify.com links and spotify: URIs for playlists and albums. */
export function spotifyUri(link: string): string | null {
  const s = link.trim();
  const m =
    s.match(/^spotify:(playlist|album):([A-Za-z0-9]{10,40})$/) ??
    s.match(/^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(playlist|album)\/([A-Za-z0-9]{10,40})(?:[/?#].*)?$/);
  return m ? `spotify:${m[1]}:${m[2]}` : null;
}

export const spotifyPlaylists = () => getSetting<SpotifyPlaylist[]>('spotifyPlaylists', []);

export function addSpotifyPlaylist(link: string, name: string): SpotifyPlaylist {
  const uri = spotifyUri(link);
  if (!uri) throw new Error('Paste a Spotify playlist or album link (Share → Copy link).');
  const list = spotifyPlaylists();
  if (list.length >= 100) throw new Error('Up to 100 saved playlists');
  const existing = list.find((p) => p.uri === uri);
  if (existing) return existing;
  const p = { id: randomUUID(), name: name.trim() || (uri.startsWith('spotify:album') ? 'Album' : 'Playlist'), uri };
  setSetting('spotifyPlaylists', [...list, p]);
  return p;
}

export function removeSpotifyPlaylist(id: string): boolean {
  const list = spotifyPlaylists();
  const next = list.filter((p) => p.id !== id);
  setSetting('spotifyPlaylists', next);
  return next.length !== list.length;
}

export async function playSpotify(id: string, shuffle: boolean) {
  requireApp('Spotify');
  const p = spotifyPlaylists().find((x) => x.id === id);
  if (!p) throw new Error('Unknown playlist');
  const uri = spotifyUri(p.uri); // re-validated before it goes into AppleScript
  if (!uri) throw new Error('Invalid playlist link');
  if (dryRun()) return;
  await osa(`tell application "Spotify"
  set shuffling to ${shuffle ? 'true' : 'false'}
  play track ${q(uri)}
end tell`);
}
