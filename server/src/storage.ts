// What's using space in the user's home folder, and cleaning of things apps rebuild on their own.
// Only a fixed list of locations is ever measured or cleaned; nothing comes from the client.
import { existsSync, readdirSync, rmSync, statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { StorageInfo, StorageItem } from '../../shared/schema.ts';
import { log } from './db.ts';
import { osa, run } from './proc.ts';

const H = homedir();
const tilde = (p: string) => (p.startsWith(H) ? `~${p.slice(H.length)}` : p);

type Def = {
  id: string;
  name: string;
  description: string;
  paths: string[];
  clean: StorageItem['clean'];
  /** Show only when one of the paths exists. */
  optional?: boolean;
  cleaner?: () => Promise<void>;
};

/** Deletes everything inside a folder (not the folder itself), skipping anything in use or protected. */
function emptyFolder(dir: string): { removed: number; skipped: number } {
  let removed = 0;
  let skipped = 0;
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return { removed, skipped: 1 };
  }
  for (const e of entries) {
    try {
      // rmSync removes symlinks themselves, never what they point to.
      rmSync(join(dir, e), { recursive: true, force: true, maxRetries: 1 });
      removed++;
    } catch {
      skipped++;
    }
  }
  return { removed, skipped };
}

const DEFS: Def[] = [
  {
    id: 'trash',
    name: 'Trash',
    description: 'Files you moved to the Trash. Emptying deletes them permanently.',
    paths: [join(H, '.Trash')],
    clean: 'host',
    cleaner: async () => void (await osa('tell application "Finder" to empty trash')),
  },
  {
    id: 'caches',
    name: 'App caches',
    description: 'Temporary files apps recreate when needed. Quit apps first for the best result.',
    paths: [join(H, 'Library', 'Caches')],
    clean: 'any',
  },
  {
    id: 'logs',
    name: 'Logs',
    description: 'Diagnostic logs written by apps.',
    paths: [join(H, 'Library', 'Logs')],
    clean: 'any',
  },
  {
    id: 'xcode',
    name: 'Xcode build data',
    description: 'DerivedData and simulator caches. Xcode rebuilds them on the next build.',
    paths: [join(H, 'Library', 'Developer', 'Xcode', 'DerivedData'), join(H, 'Library', 'Developer', 'CoreSimulator', 'Caches')],
    clean: 'any',
    optional: true,
  },
  {
    id: 'npm',
    name: 'npm cache',
    description: 'Downloaded packages npm keeps for reuse.',
    paths: [join(H, '.npm', '_cacache')],
    clean: 'any',
    optional: true,
    cleaner: async () => void (await run('npm', ['cache', 'clean', '--force'], { timeout: 300_000 })),
  },
  {
    id: 'downloads',
    name: 'Downloads',
    description: "Files you downloaded. KDEKO doesn't delete these; review them in Finder.",
    paths: [join(H, 'Downloads')],
    clean: null,
  },
];

type State = { bytes: number | null; error?: string; scanning: boolean };
const state = new Map<string, State>();
let scannedAt: number | null = null;
let scanning: Promise<void> | null = null;

const visible = () => DEFS.filter((d) => !d.optional || d.paths.some(existsSync));

/** Size in bytes via du; null if the folder can't be read (e.g. Trash without Full Disk Access). */
async function measure(paths: string[]): Promise<number | null> {
  let total = 0;
  let readable = false;
  for (const p of paths) {
    if (!existsSync(p)) continue;
    // du exits non-zero for unreadable subfolders but still prints a total; "$1" keeps the path a single argument.
    const { stdout } = await run('/bin/sh', ['-c', 'du -skx "$1" 2>/dev/null; true', 'sh', p], { timeout: 180_000 });
    const kb = Number(stdout.trim().split(/\s+/)[0]);
    if (Number.isFinite(kb) && stdout.trim()) {
      total += kb * 1024;
      readable = true;
    }
  }
  return readable ? total : null;
}

async function scanOne(d: Def) {
  state.set(d.id, { ...(state.get(d.id) ?? { bytes: null }), scanning: true });
  try {
    const bytes = await measure(d.paths);
    state.set(d.id, { bytes, scanning: false, error: bytes === null ? (d.id === 'trash' ? 'Protected' : 'Unreadable') : undefined });
  } catch (e) {
    state.set(d.id, { bytes: null, scanning: false, error: (e as Error).message });
  }
}

/** Starts a background scan unless one is running or a recent one exists. */
export function scan(force = false) {
  if (scanning || (!force && scannedAt && Date.now() - scannedAt < 5 * 60_000)) return;
  for (const d of visible()) state.set(d.id, { ...(state.get(d.id) ?? { bytes: null }), scanning: true });
  scanning = (async () => {
    // One at a time, so a scan doesn't saturate the disk.
    for (const d of visible()) await scanOne(d);
    scannedAt = Date.now();
  })().finally(() => (scanning = null));
}

export function storageInfo(): StorageInfo {
  let total = 0;
  let free = 0;
  try {
    const fs = statfsSync(existsSync('/System/Volumes/Data') ? '/System/Volumes/Data' : '/');
    total = fs.blocks * fs.bsize;
    free = fs.bavail * fs.bsize;
  } catch {}
  const items = visible().map((d) => {
    const s = state.get(d.id) ?? { bytes: null, scanning: false };
    return { id: d.id, name: d.name, description: d.description, path: d.paths.map(tilde).join(', '), bytes: s.bytes, scanning: s.scanning, error: s.error, clean: d.clean };
  });
  return { total, free, items, scannedAt };
}

export const findItem = (id: string) => visible().find((d) => d.id === id);

/** Cleans one item and re-measures it. Returns bytes freed (best effort). */
export async function cleanItem(d: Def, who: string): Promise<{ freed: number; skipped: number }> {
  if (!d.clean) throw Object.assign(new Error("KDEKO doesn't clean this."), { status: 400 });
  const before = state.get(d.id)?.bytes ?? (await measure(d.paths)) ?? 0;
  let skipped = 0;
  if (d.cleaner) await d.cleaner();
  else for (const p of d.paths) if (existsSync(p)) skipped += emptyFolder(p).skipped;
  await scanOne(d);
  const after = state.get(d.id)?.bytes ?? 0;
  const freed = Math.max(0, before - after);
  log('info', 'storage', `${who} cleaned ${d.name}: freed ${(freed / 1e9).toFixed(2)} GB${skipped ? `, skipped ${skipped} in-use items` : ''}`);
  return { freed, skipped };
}

export async function reveal(d: Def) {
  const p = d.paths.find(existsSync);
  if (p) await run('open', [p]);
}
