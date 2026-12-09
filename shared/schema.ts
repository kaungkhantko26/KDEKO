import { z } from 'zod';

/** Notion's muted palette names. The web UI maps each to light/dark tokens. */
export const COLORS = ['default', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;
export type ColorName = (typeof COLORS)[number];

const app = z.string().trim().min(1).max(200);

/** Docker names/ids; the leading character rule stops values being read as CLI flags. */
export const ContainerName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/, 'Invalid container name');

const baseActions = [
  z.object({ type: z.literal('none') }),
  z.object({ type: z.literal('app.open'), app }),
  z.object({ type: z.literal('app.quit'), app }),
  z.object({ type: z.literal('app.focus'), app }),
  z.object({
    type: z.literal('url.open'),
    url: z
      .string()
      .trim()
      .max(2000)
      .url()
      .refine((u) => /^https?:\/\//i.test(u), 'Only http(s) URLs are allowed'),
  }),
  z.object({ type: z.literal('path.open'), path: z.string().trim().min(1).max(1000) }),
  z.object({ type: z.literal('keys'), combo: z.string().trim().min(1).max(100) }),
  z.object({
    type: z.literal('volume'),
    op: z.enum(['up', 'down', 'mute', 'unmute', 'toggle', 'set']),
    value: z.number().int().min(0).max(100).optional(),
  }),
  z.object({ type: z.literal('media'), op: z.enum(['playpause', 'next', 'previous']) }),
  z.object({ type: z.literal('brightness'), op: z.enum(['up', 'down']) }),
  z.object({ type: z.literal('system'), op: z.enum(['lock', 'sleep', 'displaysleep']) }),
  z.object({
    type: z.literal('shell'),
    command: z.string().min(1).max(4000),
    cwd: z.string().max(1000).optional(),
  }),
  z.object({ type: z.literal('docker'), op: z.enum(['start', 'stop', 'restart', 'toggle']), container: ContainerName }),
  /** Runs a shortcut from the Shortcuts app, e.g. one that sets a Focus (shared to iPhone and iPad). */
  z.object({ type: z.literal('shortcut'), name: z.string().trim().min(1).max(200) }),
] as const;

/** Any single action; a macro step can be one of these but not another macro. */
export const StepActionSchema = z.discriminatedUnion('type', [...baseActions]);
export type StepAction = z.infer<typeof StepActionSchema>;

export const MacroStepSchema = z.object({ action: StepActionSchema, delayMs: z.number().int().min(0).max(60_000) });
export type MacroStep = z.infer<typeof MacroStepSchema>;

export const ActionSchema = z.discriminatedUnion('type', [
  ...baseActions,
  z.object({ type: z.literal('macro'), steps: z.array(MacroStepSchema).min(1).max(30), stopOnError: z.boolean() }),
  /** A live Now Playing card for Music or Spotify rather than a button. */
  z.object({ type: z.literal('nowplaying') }),
]);
export type Action = z.infer<typeof ActionSchema>;
export type ActionType = Action['type'];

/** Every host-approved action inside an action, including macro steps. */
export function approvalKeys(a: Action): string[] {
  if (a.type === 'macro') return a.steps.flatMap((s) => approvalKeys(s.action));
  return HOST_APPROVED_TYPES.includes(a.type) ? [JSON.stringify(a)] : [];
}

/** Action types a paired device may not create or change; only the host can approve them. */
// A shortcut can run scripts, so it's treated like a terminal command.
export const HOST_APPROVED_TYPES: ActionType[] = ['shell', 'path.open', 'shortcut'];

const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);

export const ButtonSchema = z.object({
  id,
  label: z.string().max(60),
  /** A Lucide icon name, or `app:<Application name>` for that app's real icon. */
  icon: z.string().max(200),
  color: z.enum(COLORS),
  size: z.union([z.literal(1), z.literal(2)]),
  confirm: z.boolean(),
  action: ActionSchema,
});
export type DeckButton = z.infer<typeof ButtonSchema>;

export const PageSchema = z.object({
  id,
  name: z.string().trim().min(1).max(40),
  buttons: z.array(ButtonSchema).max(200),
});
export type Page = z.infer<typeof PageSchema>;

export const ProfileSchema = z.object({
  id,
  name: z.string().trim().min(1).max(60),
  columns: z.number().int().min(2).max(8),
  pages: z.array(PageSchema).min(1).max(20),
});
export type Profile = z.infer<typeof ProfileSchema>;

/** Music apps KDEKO can show and control. YouTube means a YouTube tab in a browser. */
export const PLAYERS = ['Music', 'Spotify', 'YouTube'] as const;
export type Player = (typeof PLAYERS)[number];

export const ClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('run'),
    runId: z.string().max(64),
    profileId: id,
    buttonId: id,
    confirmed: z.boolean().optional(),
  }),
  z.object({ type: z.literal('stop'), runId: z.string().max(64) }),
  z.object({ type: z.literal('stats'), on: z.boolean() }),
  z.object({ type: z.literal('nowplaying'), on: z.boolean() }),
  z.object({ type: z.literal('player'), app: z.enum(PLAYERS), op: z.enum(['playpause', 'next', 'previous']) }),
  /** Which source to show when several are playing (null: whichever is playing). */
  z.object({ type: z.literal('player-prefer'), app: z.enum(PLAYERS).nullable() }),
  /** Seek, player volume, shuffle and repeat. Only these typed values ever reach AppleScript. */
  z.object({
    type: z.literal('player-set'),
    app: z.enum(PLAYERS),
    seek: z.number().min(0).max(86_400).optional(),
    volume: z.number().int().min(0).max(100).optional(),
    shuffle: z.boolean().optional(),
    repeat: z.enum(['off', 'one', 'all']).optional(),
  }),
  z.object({ type: z.literal('ping'), t: z.number().optional() }),
  /** Asks the Mac app to show its update prompt; the update is confirmed on the Mac. */
  z.object({ type: z.literal('request-update') }),
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

export type Stats = {
  ts: number;
  cpu: number;
  memory: number;
  memoryTotal: number;
  diskFree: number;
  diskTotal: number;
  /** Bytes per second across non-loopback interfaces. */
  netIn: number;
  netOut: number;
  load: number[];
  uptime: number;
  cores: number;
};

export type AppInfo = { name: string };

/** An app open in the Dock. `iconName` is its bundle name, for /api/apps/icon. */
export type OpenApp = {
  pid: number;
  name: string;
  iconName: string;
  bundleId: string;
  active: boolean;
  hidden: boolean;
  launched: number;
  /** Resident memory of the app and its helper processes, in bytes (approximate; shared memory is counted per process). */
  memory: number;
};

export type MemoryInfo = {
  total: number;
  /** App memory + wired + compressed, like Activity Monitor's "Memory Used". */
  used: number;
  swapUsed: number;
  pressure: 'normal' | 'warning' | 'critical';
};

export type StorageItem = {
  id: string;
  name: string;
  description: string;
  /** Display path, with ~ for the home folder. */
  path: string;
  bytes: number | null;
  scanning: boolean;
  error?: string;
  /** Who may clean it: any paired device, only the Mac, or nobody (info only). */
  clean: 'any' | 'host' | null;
};
export type StorageInfo = { total: number; free: number; items: StorageItem[]; scannedAt: number | null };

export type NowPlaying = {
  app: Player;
  state: 'playing' | 'paused';
  title: string;
  artist: string;
  album: string;
  /** Seconds. 0 for live streams. */
  duration: number;
  /** Seconds, as of `at`. */
  position: number;
  at: number;
  /** Changes when the track changes. */
  key: string;
  /** URL of the cover art served by KDEKO, or null to show the player's app icon. */
  artwork: string | null;
  shuffle: boolean | null;
  /** Spotify only has on/off, reported as 'all' or 'off'. */
  repeat: 'off' | 'one' | 'all' | null;
  /** The player's own volume, 0–100. */
  volume: number | null;
  /** YouTube: video thumbnail (an i.ytimg.com URL, loaded by the Mac app only). */
  thumbnail?: string | null;
  /** YouTube: which browser it's playing in. */
  browser?: string;
  /** YouTube without JavaScript access: title only; play state, seeking and volume unavailable. */
  limited?: boolean;
};

export type Container = { id: string; name: string; image: string; state: string; status: string; ports: string };
export type DockerInfo = { available: boolean; error?: string; containers: Container[] };

import type { StudentLive } from './student.ts';

export type ServerMessage =
  | { type: 'hello'; role: Role; version: string; update: string | null }
  /** A newer KDEKO the Mac app found, or null. */
  | { type: 'update'; available: string | null }
  | {
      type: 'result';
      runId: string;
      buttonId: string;
      status: 'running' | 'ok' | 'error';
      message?: string;
      progress?: { step: number; total: number };
    }
  | { type: 'stats'; stats: Stats }
  | { type: 'profiles-changed' }
  | { type: 'pairing-changed' }
  | { type: 'pong'; t?: number }
  | { type: 'session-changed' }
  /** `np` is the one to show (the chosen source, else whatever is playing); `all` lists every source found. */
  | { type: 'nowplaying'; np: NowPlaying | null; all?: NowPlaying[]; preferred?: Player | null; blocked?: string[] }
  // Student Mode
  | { type: 'student'; live: StudentLive }
  | { type: 'student-changed'; what: 'profiles' | 'assignments' | 'stats' }
  | { type: 'student-reminder'; id: string; title: string; dueAt: number };

export type Role = 'host' | 'device';

export type Session =
  | { role: null }
  | { role: 'host'; hostname: string }
  | { role: 'device'; hostname: string; device: { id: string; name: string }; canEdit: boolean };

export type DeviceInfo = { id: string; name: string; createdAt: number; lastSeen: number | null; online: boolean };
export type PairRequestInfo = { id: string; name: string; ip: string; createdAt: number };
export type PairingInfo = {
  code: string;
  expiresAt: number;
  urls: string[];
  qrSvg: string;
  requests: PairRequestInfo[];
};
export type LogEntry = { id: number; ts: number; level: 'info' | 'warn' | 'error'; source: string; message: string };
export type HostSettings = { port: number; activePort: number };
