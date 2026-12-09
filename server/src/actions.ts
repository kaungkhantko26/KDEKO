import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Action, Container, DockerInfo } from '../../shared/schema.ts';
import { expandHome, osa, q, run, swiftHelper } from './proc.ts';

export type RunContext = {
  signal: AbortSignal;
  onProgress?: (step: number, total: number) => void;
};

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
export async function media(op: keyof typeof MEDIA_KEY): Promise<string> {
  const bin = await swiftHelper('mediakey');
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
    case 'shortcut':
      try {
        // execFile with an argument list: the name is never parsed by a shell.
        await run('shortcuts', ['run', action.name], { timeout: 2 * 60_000, signal });
      } catch (e) {
        const m = (e as Error).message;
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('The Shortcuts app needs macOS 12 or later.');
        if (/couldn.t find|not find|no shortcut/i.test(m)) throw new Error(`No shortcut named "${action.name}" in the Shortcuts app.`);
        throw e;
      }
      return `Ran ${action.name}`;
    case 'nowplaying':
      return ''; // a live card; its controls use their own messages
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
