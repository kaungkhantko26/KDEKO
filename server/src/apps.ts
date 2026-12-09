// Installed applications (for the app picker and real app icons) and Now Playing for Music / Spotify.
import { media } from './actions.ts';
import { blockedBrowsers, youtubeControl, youtubeNowPlaying, youtubeSet } from './youtube.ts';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { MemoryInfo, NowPlaying, OpenApp, Player } from '../../shared/schema.ts';
import { dataDir } from './db.ts';
import { osa, q, run, swiftHelper } from './proc.ts';

// ---------- installed apps ----------
const ROOTS = [
  '/Applications',
  '/Applications/Utilities',
  '/System/Applications',
  '/System/Applications/Utilities',
  join(homedir(), 'Applications'),
  // Safari and a few others live in the system cryptex on recent macOS.
  '/System/Volumes/Preboot/Cryptexes/App/System/Applications',
];

type App = { name: string; path: string };
let cache: { at: number; apps: App[] } | null = null;

function scan(dir: string, depth: number, out: Map<string, App>) {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.startsWith('.')) continue;
    const path = join(dir, e);
    if (e.endsWith('.app')) {
      const name = e.slice(0, -4);
      if (!out.has(name)) out.set(name, { name, path });
    } else if (depth > 0) {
      // Folders of apps, e.g. /Applications/Microsoft Office.
      try {
        if (statSync(path).isDirectory()) scan(path, depth - 1, out);
      } catch {}
    }
  }
}

/** Apps that `open -a <name>` can launch, by name. Cached for a minute. */
export function installedApps(): App[] {
  if (cache && Date.now() - cache.at < 60_000) return cache.apps;
  const found = new Map<string, App>();
  for (const root of ROOTS) scan(root, root === '/Applications' ? 1 : 0, found);
  const apps = [...found.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  cache = { at: Date.now(), apps };
  return apps;
}

// Open apps outside the scanned folders (e.g. run from Downloads) can still show their icons.
let openAppPaths: App[] = [];
const findApp = (name: string) => installedApps().find((a) => a.name === name) ?? openAppPaths.find((a) => a.name === name);
export const isInstalled = (name: string) => !!findApp(name);

const iconJobs = new Map<string, Promise<string | null>>();
/**
 * PNG of an installed app's icon, rendered once and cached on disk. Only names from the
 * installed-apps list are accepted, so callers can't point this at arbitrary paths.
 */
export function appIcon(name: string): Promise<string | null> {
  const app = findApp(name);
  if (!app) return Promise.resolve(null);
  let mtime = 0;
  try {
    mtime = statSync(app.path).mtimeMs;
  } catch {}
  const key = createHash('sha1').update(`${app.path}:${mtime}`).digest('hex').slice(0, 16);
  const file = join(dataDir, 'icons', `${key}.png`);
  if (existsSync(file)) return Promise.resolve(file);
  let job = iconJobs.get(file);
  if (!job) {
    job = (async () => {
      const bin = await swiftHelper('appicon');
      if (!bin) return null;
      try {
        mkdirSync(join(dataDir, 'icons'), { recursive: true });
        // Resolve symlinks (e.g. /Applications/Safari.app) so Finder doesn't add an alias badge.
        await run(bin, [realpathSync(app.path), file, '128'], { timeout: 15_000 });
        return existsSync(file) ? file : null;
      } catch {
        return null;
      } finally {
        iconJobs.delete(file);
      }
    })();
    iconJobs.set(file, job);
  }
  return job;
}

// ---------- open apps ----------
type RawOpenApp = { pid: number; name: string; bundleId: string; path: string; active: boolean; hidden: boolean; launched: number };

/** Apps open in the Dock, frontmost first. Null if the native helper is unavailable. */
export async function openApps(): Promise<OpenApp[] | null> {
  const bin = await swiftHelper('apps');
  if (!bin) return null;
  const raw = JSON.parse((await run(bin, ['list'], { timeout: 8000 })).stdout) as RawOpenApp[];
  openAppPaths = raw.filter((a) => a.path).map((a) => ({ name: basename(a.path, '.app'), path: a.path }));
  const memory = await memoryByApp(raw.map((a) => a.pid));
  return raw
    .map((a) => ({ pid: a.pid, name: a.name, iconName: a.path ? basename(a.path, '.app') : a.name, bundleId: a.bundleId, active: a.active, hidden: a.hidden, launched: Math.round(a.launched * 1000), memory: memory.get(a.pid) ?? 0 }))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/**
 * Switches to, quits or force-quits an open app. The pid must belong to an app in the current
 * list, so this can't be aimed at background processes.
 */
export async function appCommand(pid: number, op: 'activate' | 'quit' | 'forcequit'): Promise<string> {
  const apps = await openApps();
  if (!apps) throw Object.assign(new Error('The open-apps helper is unavailable (needs the Swift toolchain when running from source).'), { status: 503 });
  const app = apps.find((a) => a.pid === pid);
  if (!app) throw Object.assign(new Error("That isn't an open app (it may have quit)."), { status: 404 });
  const bin = (await swiftHelper('apps'))!;
  try {
    await run(bin, [op, String(pid)], { timeout: 8000 });
  } catch {
    throw Object.assign(new Error(`${app.name} didn't respond.`), { status: 409 });
  }
  return app.name;
}

// ---------- memory ----------
/**
 * Memory of each app including its helper processes (browser tabs, Electron renderers), by summing
 * the resident size of every process descended from the app's pid.
 */
async function memoryByApp(pids: number[]): Promise<Map<number, number>> {
  const result = new Map<number, number>();
  try {
    const { stdout } = await run('ps', ['-axo', 'pid=,ppid=,rss='], { timeout: 5000 });
    const children = new Map<number, number[]>();
    const rss = new Map<number, number>();
    for (const line of stdout.split('\n')) {
      const [pid, ppid, kb] = line.trim().split(/\s+/).map(Number);
      if (!pid) continue;
      rss.set(pid, (kb || 0) * 1024);
      if (!children.has(ppid)) children.set(ppid, []);
      children.get(ppid)!.push(pid);
    }
    for (const root of pids) {
      let total = 0;
      const stack = [root];
      const seen = new Set<number>();
      while (stack.length) {
        const p = stack.pop()!;
        if (seen.has(p)) continue;
        seen.add(p);
        total += rss.get(p) ?? 0;
        stack.push(...(children.get(p) ?? []));
      }
      result.set(root, total);
    }
  } catch {}
  return result;
}

export async function memoryInfo(): Promise<MemoryInfo> {
  const [sys, vm] = await Promise.all([
    run('sysctl', ['-n', 'hw.memsize', 'kern.memorystatus_vm_pressure_level', 'vm.swapusage'], { timeout: 5000 }).then((r) => r.stdout),
    run('vm_stat', [], { timeout: 5000 }).then((r) => r.stdout),
  ]);
  const [memsize, level, swap] = sys.trim().split('\n');
  const page = Number(vm.match(/page size of (\d+)/)?.[1] ?? 16384);
  const n = (label: string) => Number(vm.match(new RegExp(`${label}:\\s+(\\d+)`))?.[1] ?? 0);
  const used = (n('Anonymous pages') - n('Pages purgeable') + n('Pages wired down') + n('Pages occupied by compressor')) * page;
  const swapUsed = Number(swap?.match(/used = ([\d.]+)M/)?.[1] ?? 0) * 1024 * 1024;
  // kern.memorystatus_vm_pressure_level: 1 normal, 2 warning, 4 critical.
  const pressure = level === '4' ? 'critical' : level === '2' ? 'warning' : 'normal';
  return { total: Number(memsize), used, swapUsed, pressure };
}

// ---------- Now Playing ----------
const running = (proc: string) =>
  run('pgrep', ['-x', proc], { timeout: 3000 }).then(
    () => true,
    () => false,
  );

/** One tab-separated line: state, title, artist, album, duration ms, position ms, track id. */
const SCRIPTS: Record<'Music' | 'Spotify', string> = {
  Music: `tell application "Music"
  if player state is stopped then return ""
  set t to current track
  set d to 0
  try
    set d to ((duration of t) * 1000) as integer
  end try
  if player state is playing then
    set s to "playing"
  else
    set s to "paused"
  end if
  return s & tab & (name of t) & tab & (artist of t) & tab & (album of t) & tab & d & tab & (((player position) * 1000) as integer) & tab & (persistent ID of t) & tab & (shuffle enabled) & tab & (song repeat as text) & tab & (sound volume)
end tell`,
  Spotify: `tell application "Spotify"
  if player state is stopped then return ""
  set t to current track
  if player state is playing then
    set s to "playing"
  else
    set s to "paused"
  end if
  return s & tab & (name of t) & tab & (artist of t) & tab & (album of t) & tab & (duration of t) & tab & (((player position) * 1000) as integer) & tab & (id of t) & tab & shuffling & tab & repeating & tab & (sound volume)
end tell`,
};

const artFile = join(dataDir, 'nowplaying-artwork');
let artKey = '';
let artOk = false;

/** Saves Music's cover art for the current track (Spotify art is online only, so it isn't fetched). */
async function refreshArtwork(np: NowPlaying) {
  if (np.app !== 'Music') {
    artKey = np.key;
    artOk = false;
    return;
  }
  artKey = np.key;
  artOk = false;
  try {
    const result = await osa(`tell application "Music"
  set t to current track
  if (count of artworks of t) is 0 then return "none"
  set d to raw data of artwork 1 of t
end tell
set f to open for access (POSIX file ${q(artFile)}) with write permission
try
  set eof f to 0
  write d to f
  close access f
on error
  close access f
  return "none"
end try
return "ok"`);
    artOk = result === 'ok' && artKey === np.key;
  } catch {
    artOk = false;
  }
}

export function artwork(): { data: Buffer; type: string } | null {
  if (!artOk) return null;
  try {
    const data = readFileSync(artFile);
    const type = data[0] === 0x89 && data[1] === 0x50 ? 'image/png' : data[0] === 0xff && data[1] === 0xd8 ? 'image/jpeg' : null;
    return type ? { data, type } : null;
  } catch {
    return null;
  }
}

async function readPlayer(app: 'Music' | 'Spotify'): Promise<NowPlaying | null> {
  const line = await osa(SCRIPTS[app]);
  if (!line) return null;
  const [state, title, artist, album, dur, pos, id, shuffle, repeat, vol] = line.split('\t');
  if (!title) return null;
  return {
    app,
    state: state === 'playing' ? 'playing' : 'paused',
    title,
    artist: artist ?? '',
    album: album ?? '',
    duration: Math.max(0, Number(dur) / 1000) || 0,
    position: Math.max(0, Number(pos) / 1000) || 0,
    at: Date.now(),
    key: `${app}:${id ?? title}`,
    artwork: null,
    shuffle: shuffle === 'true' ? true : shuffle === 'false' ? false : null,
    repeat: repeat === 'one' ? 'one' : repeat === 'all' || repeat === 'true' ? 'all' : repeat === 'off' || repeat === 'false' ? 'off' : null,
    volume: vol !== undefined && vol !== '' && Number.isFinite(Number(vol)) ? Math.round(Number(vol)) : null,
  };
}

/**
 * What's playing in Music, Spotify or a YouTube tab. Shows the preferred source when it's open,
 * otherwise whichever is playing. Only asks apps that are running.
 */
export async function nowPlayingAll(preferred: Player | null = null): Promise<{ np: NowPlaying | null; all: NowPlaying[]; blocked: string[] }> {
  const players: ('Music' | 'Spotify')[] = [];
  for (const app of ['Spotify', 'Music'] as const) if (isInstalled(app) && (await running(app))) players.push(app);
  const found: NowPlaying[] = [];
  for (const app of players) {
    try {
      const np = await readPlayer(app);
      if (np) found.push(np);
    } catch {
      // Not permitted yet, or the player is busy; skip it this round.
    }
  }
  try {
    // One entry per source: the playing YouTube tab, or the first one.
    const yt = await youtubeNowPlaying();
    if (yt[0]) found.push(yt[0]);
  } catch {}
  const np = (preferred && found.find((f) => f.app === preferred)) || found.find((f) => f.state === 'playing') || found[0] || null;
  if (!np) return { np: null, all: found, blocked: blockedBrowsers };
  if (np.app !== 'YouTube') {
    if (np.key !== artKey) await refreshArtwork(np);
    np.artwork = artOk ? `/api/nowplaying/artwork?k=${encodeURIComponent(np.key)}` : null;
  }
  return { np, all: found, blocked: blockedBrowsers };
}

export async function nowPlaying(): Promise<NowPlaying | null> {
  return (await nowPlayingAll()).np;
}

export async function playerSet(app: Player, s: { seek?: number; volume?: number; shuffle?: boolean; repeat?: 'off' | 'one' | 'all' }) {
  if (app === 'YouTube') {
    if (s.shuffle !== undefined || s.repeat !== undefined) throw new Error('YouTube has no shuffle or repeat to control.');
    return youtubeSet(s);
  }
  if (!isInstalled(app)) throw new Error(`${app} isn't installed`);
  const lines: string[] = [];
  if (s.seek !== undefined) lines.push(`set player position to ${Math.max(0, Number(s.seek)).toFixed(1)}`);
  if (s.volume !== undefined) lines.push(`set sound volume to ${Math.round(Math.min(100, Math.max(0, s.volume)))}`);
  if (s.shuffle !== undefined) lines.push(app === 'Music' ? `set shuffle enabled to ${s.shuffle}` : `set shuffling to ${s.shuffle}`);
  if (s.repeat !== undefined) {
    const r = ({ off: 'off', one: 'one', all: 'all' } as const)[s.repeat];
    lines.push(app === 'Music' ? `set song repeat to ${r}` : `set repeating to ${r !== 'off'}`);
  }
  if (!lines.length) return;
  await osa(`tell application ${q(app)}
${lines.join('\n')}
end tell`);
}

export async function playerControl(app: Player, op: 'playpause' | 'next' | 'previous') {
  if (app === 'YouTube') return youtubeControl(op, media);
  if (!isInstalled(app)) throw new Error(`${app} isn't installed`);
  const verb = { playpause: 'playpause', next: 'next track', previous: 'previous track' }[op];
  await osa(`tell application ${q(app)} to ${verb}`);
}
