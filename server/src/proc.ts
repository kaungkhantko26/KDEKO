// Process helpers shared by actions, the app list and Now Playing.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDir } from './db.ts';

// Launched from Finder or launchd, PATH may lack Homebrew and Docker Desktop.
for (const p of ['/opt/homebrew/bin', '/usr/local/bin', '/Applications/Docker.app/Contents/Resources/bin']) {
  if (!(process.env.PATH ?? '').split(':').includes(p)) process.env.PATH = `${process.env.PATH ?? '/usr/bin:/bin'}:${p}`;
}

type Out = { stdout: string; stderr: string };
const MAX_OUT = 512 * 1024;

/**
 * Runs a process. With `group`, it gets its own process group so stopping it also stops
 * whatever it started (dev servers, watchers).
 */
export function run(cmd: string, args: string[], opts: { timeout?: number; cwd?: string; signal?: AbortSignal; group?: boolean } = {}): Promise<Out> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new Error('Stopped'));
    const child = spawn(cmd, args, { cwd: opts.cwd, detached: !!opts.group, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let reason: 'stopped' | 'timeout' | null = null;
    child.stdout.on('data', (d) => (stdout = (stdout + d).slice(-MAX_OUT)));
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-MAX_OUT)));

    const kill = (why: 'stopped' | 'timeout') => {
      reason = why;
      try {
        if (opts.group && child.pid) process.kill(-child.pid, 'SIGTERM');
        else child.kill('SIGTERM');
      } catch {}
    };
    const timer = setTimeout(() => kill('timeout'), opts.timeout ?? 10_000);
    const onAbort = () => kill('stopped');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const done = () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    };

    child.on('error', (e) => {
      done();
      reject(e);
    });
    child.on('close', (code) => {
      done();
      if (reason === 'stopped') reject(new Error('Stopped'));
      else if (reason === 'timeout') reject(new Error('Timed out'));
      else if (code !== 0) reject(new Error((stderr || stdout || `Exited with code ${code}`).trim().slice(-500)));
      else resolve({ stdout, stderr });
    });
  });
}

/** AppleScript string literal. */
export const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** Called when macOS blocks key presses or menus because Accessibility isn't allowed. */
let accessibilityBlocked: (() => void) | null = null;
export const onAccessibilityBlocked = (fn: () => void) => (accessibilityBlocked = fn);

export async function osa(script: string, signal?: AbortSignal): Promise<string> {
  try {
    return (await run('osascript', ['-e', script], { signal })).stdout.replace(/\n$/, '');
  } catch (e) {
    const m = (e as Error).message;
    if (/-1743|not authori[sz]ed to send Apple events/i.test(m)) {
      throw new Error('macOS blocked this. Allow KDEKO under System Settings → Privacy & Security → Automation.');
    }
    if (/not allowed|1002|-1719|-25211|assistive/i.test(m)) {
      accessibilityBlocked?.();
      // Inside the Mac app, KDEKO asks macOS straight away (see Permissions.swift).
      throw new Error(
        process.env.KDEKO_SUPERVISED === '1'
          ? 'KDEKO needs Accessibility permission to press keys. Your Mac is showing where to allow it: turn on KDEKO, then try again.'
          : 'macOS blocked this. Allow the app running KDEKO in System Settings → Privacy & Security → Accessibility.',
      );
    }
    throw e;
  }
}

export const expandHome = (p: string) => (p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p);

// ---------- small native helpers (macos/*.swift) ----------
const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'macos');
const helpers = new Map<string, Promise<string | null>>();

/**
 * Path to a compiled helper. The packaged app ships them in KDEKO_BIN_DIR; from source they are
 * compiled on first use into the data folder (needs the Swift toolchain). Null if unavailable.
 */
export function swiftHelper(name: 'mediakey' | 'appicon' | 'apps'): Promise<string | null> {
  let p = helpers.get(name);
  if (!p) {
    p = (async () => {
      const candidates = [process.env.KDEKO_BIN_DIR && join(process.env.KDEKO_BIN_DIR, `kdeko-${name}`), name === 'mediakey' && process.env.KDEKO_MEDIAKEY_BIN];
      for (const c of candidates) if (c && existsSync(c)) return c;
      const src = join(srcDir, `${name}.swift`);
      const bin = join(dataDir, 'bin', `kdeko-${name}`);
      const fresh = existsSync(bin) && (!existsSync(src) || statSync(bin).mtimeMs >= statSync(src).mtimeMs);
      if (fresh) return bin;
      if (!existsSync(src)) return null;
      try {
        mkdirSync(dirname(bin), { recursive: true });
        await run('swiftc', ['-O', src, '-o', bin], { timeout: 180_000 });
        return bin;
      } catch {
        helpers.delete(name); // allow a retry later, e.g. after installing Xcode tools
        return null;
      }
    })();
    helpers.set(name, p);
  }
  return p;
}
