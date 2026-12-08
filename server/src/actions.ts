import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Action, Container, DockerInfo } from '../../shared/schema.ts';
import { dataDir } from './db.ts';

// Launched from Finder or launchd, PATH may lack Homebrew and Docker Desktop.
for (const p of ['/opt/homebrew/bin', '/usr/local/bin', '/Applications/Docker.app/Contents/Resources/bin']) {
  if (!(process.env.PATH ?? '').split(':').includes(p)) process.env.PATH = `${process.env.PATH ?? '/usr/bin:/bin'}:${p}`;
}

export type RunContext = {
  signal: AbortSignal;
  onProgress?: (step: number, total: number) => void;
};

type Out = { stdout: string; stderr: string };
const MAX_OUT = 512 * 1024;

/**
 * Runs a process. With `group`, it gets its own process group so stopping it also stops
 * whatever it started (dev servers, watchers).
 */
function run(cmd: string, args: string[], opts: { timeout?: number; cwd?: string; signal?: AbortSignal; group?: boolean } = {}): Promise<Out> {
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
const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

async function osa(script: string, signal?: AbortSignal): Promise<string> {
  try {
    return (await run('osascript', ['-e', script], { signal })).stdout.trim();
  } catch (e) {
    const m = (e as Error).message;
    if (/not allowed|1002|-1719|-25211|assistive/i.test(m)) {
      throw new Error('macOS blocked this. Allow the app running KDEKO in System Settings → Privacy & Security → Accessibility.');
    }
    throw e;
  }
}

const expandHome = (p: string) => (p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p);

// ---------- keyboard ----------
const MODS: Record<string, string> = {
  cmd: 'command down', command: 'command down', '⌘': 'command down',
  shift: 'shift down', '⇧': 'shift down',
  opt: 'option down', option: 'option down', alt: 'option down', '⌥': 'option down',
  ctrl: 'control down', control: 'control down', '⌃': 'control down',
};
const KEY_CODES: Record<string, number> = {
  return: 36, enter: 76, tab: 48, space: 49, delete: 51, backspace: 51, forwarddelete: 117, escape: 53, esc: 53,
  left: 123, right: 124, down: 125, up: 126, home: 115, end: 119, pageup: 116, pagedown: 121,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
};

export function keysScript(combo: string): string {
  const parts = combo.toLowerCase().split('+').map((s) => s.trim()).filter(Boolean);
  const key = parts.pop();
  if (!key) throw new Error('Empty shortcut');
  const mods = parts.map((p) => {
    if (!MODS[p]) throw new Error(`Unknown modifier "${p}"`);
    return MODS[p];
  });
  const using = mods.length ? ` using {${[...new Set(mods)].join(', ')}}` : '';
  if (key in KEY_CODES) return `tell application "System Events" to key code ${KEY_CODES[key]}${using}`;
  if ([...key].length === 1) return `tell application "System Events" to keystroke ${q(key)}${using}`;
  throw new Error(`Unknown key "${key}"`);
}

// ---------- media keys (Swift helper) ----------
const MEDIA_KEY = { playpause: 16, next: 17, previous: 18 } as const;
const SWIFT_SRC = `import Cocoa
let key = Int(CommandLine.arguments[1])!
for down in [true, false] {
  let flags = NSEvent.ModifierFlags(rawValue: down ? 0xa00 : 0xb00)
  let data1 = (key << 16) | ((down ? 0xa : 0xb) << 8)
  let ev = NSEvent.otherEvent(with: .systemDefined, location: .zero, modifierFlags: flags, timestamp: 0,
    windowNumber: 0, context: nil, subtype: 8, data1: data1, data2: -1)
  ev?.cgEvent?.post(tap: .cghidEventTap)
}
`;
let helper: Promise<string | null> | null = null;
function mediaHelper(): Promise<string | null> {
  helper ??= (async () => {
    const dir = join(dataDir, 'bin');
    // The packaged app ships a prebuilt helper.
    const shipped = process.env.KDEKO_MEDIAKEY_BIN;
    if (shipped && existsSync(shipped)) return shipped;
    const bin = join(dir, 'kdeko-mediakey');
    if (existsSync(bin)) return bin;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'mediakey.swift'), SWIFT_SRC);
      await run('swiftc', ['-O', join(dir, 'mediakey.swift'), '-o', bin], { timeout: 120_000 });
      return bin;
    } catch {
      return null; // no Swift toolchain; fall back to AppleScript
    }
  })();
  return helper;
}

async function media(op: keyof typeof MEDIA_KEY): Promise<string> {
  const bin = await mediaHelper();
  if (bin) {
    await run(bin, [String(MEDIA_KEY[op])]);
    return '';
  }
  const verb = { playpause: 'playpause', next: 'next track', previous: 'previous track' }[op];
  for (const app of ['Spotify', 'Music']) {
    if ((await osa(`application ${q(app)} is running`)) === 'true') {
      await osa(`tell application ${q(app)} to ${verb}`);
      return app;
    }
  }
  throw new Error('No media player running (Spotify or Music), and the Swift toolchain is unavailable for system media keys.');
}

// ---------- Docker ----------
function dockerError(e: unknown): Error {
  const m = (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'Docker is not installed.' : (e as Error).message;
  if (/Cannot connect to the Docker daemon|docker daemon is not running|connect: no such file/i.test(m)) return new Error('Docker is not running. Start Docker Desktop.');
  return new Error(m);
}

export async function listContainers(): Promise<DockerInfo> {
  try {
    const { stdout } = await run('docker', ['ps', '-a', '--no-trunc', '--format', '{{json .}}'], { timeout: 8000 });
    const containers: Container[] = stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const c = JSON.parse(line) as Record<string, string>;
        return { id: c.ID.slice(0, 12), name: c.Names, image: c.Image, state: c.State, status: c.Status, ports: c.Ports ?? '' };
      })
      .sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running') || a.name.localeCompare(b.name));
    return { available: true, containers };
  } catch (e) {
    return { available: false, error: dockerError(e).message, containers: [] };
  }
}

export async function docker(op: 'start' | 'stop' | 'restart' | 'toggle', container: string, signal?: AbortSignal): Promise<string> {
  try {
    let verb = op;
    if (op === 'toggle') {
      const { stdout } = await run('docker', ['inspect', '-f', '{{.State.Running}}', '--', container], { signal });
      verb = stdout.trim() === 'true' ? 'stop' : 'start';
    }
    await run('docker', [verb, '--', container], { timeout: 60_000, signal });
    return `${{ start: 'Started', stop: 'Stopped', restart: 'Restarted', toggle: '' }[verb]} ${container}`;
  } catch (e) {
    if ((e as Error).message === 'Stopped') throw e;
    const err = dockerError(e);
    if (/No such (object|container)/i.test(err.message)) throw new Error(`No container named "${container}"`);
    throw err;
  }
}

// ---------- dispatcher ----------
export async function execute(action: Action, ctx: RunContext): Promise<string> {
  const { signal } = ctx;
  switch (action.type) {
    case 'none':
      return '';
    case 'app.open':
      await run('open', ['-a', action.app], { signal });
      return `Opened ${action.app}`;
    case 'app.quit':
      await osa(`tell application ${q(action.app)} to quit`, signal);
      return `Quit ${action.app}`;
    case 'app.focus':
      await osa(`tell application ${q(action.app)} to activate`, signal);
      return `Switched to ${action.app}`;
    case 'url.open':
      await run('open', [action.url], { signal });
      return 'Opened link';
    case 'path.open': {
      const p = expandHome(action.path);
      if (!existsSync(p)) throw new Error(`Not found: ${action.path}`);
      await run('open', [p], { signal });
      return `Opened ${action.path}`;
    }
    case 'keys':
      await osa(keysScript(action.combo), signal);
      return action.combo;
    case 'volume': {
      const cur = 'output volume of (get volume settings)';
      const script = {
        up: `set volume output volume ((${cur}) + 6)`,
        down: `set volume output volume ((${cur}) - 6)`,
        set: `set volume output volume ${action.value ?? 50}`,
        mute: 'set volume with output muted',
        unmute: 'set volume without output muted',
        toggle: 'set volume output muted (not (output muted of (get volume settings)))',
      }[action.op];
      await osa(script, signal);
      const [vol, muted] = (await osa('get {output volume, output muted} of (get volume settings)')).split(', ');
      return muted === 'true' ? 'Muted' : `Volume ${vol}%`;
    }
    case 'media':
      await media(action.op);
      return '';
    case 'brightness':
      await osa(`tell application "System Events" to key code ${action.op === 'up' ? 144 : 145}`, signal);
      return '';
    case 'system':
      if (action.op === 'lock') await osa('tell application "System Events" to keystroke "q" using {control down, command down}', signal);
      else if (action.op === 'sleep') await run('pmset', ['sleepnow'], { signal });
      else await run('pmset', ['displaysleepnow'], { signal });
      return '';
    case 'shell': {
      const cwd = action.cwd ? expandHome(action.cwd) : homedir();
      if (!existsSync(cwd)) throw new Error(`Folder not found: ${action.cwd}`);
      const { stdout, stderr } = await run('/bin/zsh', ['-lc', action.command], { cwd, timeout: 5 * 60_000, signal, group: true });
      return (stdout || stderr).trim().slice(-400);
    }
    case 'docker':
      return docker(action.op, action.container, signal);
    case 'macro': {
      const total = action.steps.length;
      let last = '';
      const failures: number[] = [];
      for (let i = 0; i < total; i++) {
        if (signal.aborted) throw new Error(`Stopped at step ${i + 1} of ${total}`);
        ctx.onProgress?.(i + 1, total);
        const step = action.steps[i];
        try {
          last = (await execute(step.action, { signal })) || last;
        } catch (e) {
          if (signal.aborted) throw new Error(`Stopped at step ${i + 1} of ${total}`);
          if (action.stopOnError) throw new Error(`Step ${i + 1} failed: ${(e as Error).message}`);
          failures.push(i + 1);
        }
        if (step.delayMs && i < total - 1) {
          try {
            await sleep(step.delayMs, undefined, { signal });
          } catch {
            throw new Error(`Stopped after step ${i + 1} of ${total}`);
          }
        }
      }
      if (failures.length) throw new Error(`Finished with ${failures.length} failed step${failures.length > 1 ? 's' : ''} (${failures.join(', ')})`);
      return last || `Ran ${total} steps`;
    }
  }
}
