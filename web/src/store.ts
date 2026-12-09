import type { StudentLive } from '../../shared/student.ts';
import { create } from 'zustand';
import type { DeckButton, NowPlaying, Player, Profile, ServerMessage, Session, Stats } from '../../shared/schema.ts';
import { api, uid } from './api.ts';

export type View = 'deck' | 'music' | 'student' | 'monitor' | 'apps' | 'storage' | 'devices' | 'settings';
export type RunState = { status: 'running' | 'ok' | 'error'; message?: string; at: number; runId: string; progress?: { step: number; total: number } };
export type Theme = 'system' | 'light' | 'dark';

type State = {
  session: Session | undefined;
  profiles: Profile[];
  activeId: string;
  pageId: string;
  view: View;
  editing: boolean;
  conn: 'connecting' | 'online' | 'offline';
  stats: Stats | null;
  /** Recent samples for sparklines (newest last). */
  history: Stats[];
  /** WebSocket round trip to the host, in ms. */
  rtt: number | null;
  nowPlaying: NowPlaying | null;
  /** Every source found (Music, Spotify, YouTube), and the one chosen with the switcher. */
  nowPlayingAll: NowPlaying[];
  preferredPlayer: Player | null;
  /** Browsers that block KDEKO from reading YouTube (macOS Automation permission). */
  blockedBrowsers: string[];
  preferPlayer(app: Player | null): void;
  runs: Record<string, RunState>;
  toast: { text: string; tone: 'ok' | 'error' | 'info'; id: number } | null;
  theme: Theme;
  pairingVersion: number;
  /** A newer KDEKO the Mac app found, or null. */
  update: string | null;
  /** Student Mode live state (timer, presentation timer) and the host-minus-local clock offset. */
  student: StudentLive | null;
  studentOffset: number;

  loadSession(): Promise<void>;
  loadProfiles(): Promise<void>;
  setActive(id: string): void;
  setPage(id: string): void;
  setView(v: View): void;
  setEditing(on: boolean): void;
  updateProfile(p: Profile): Promise<void>;
  run(b: DeckButton, confirmed?: boolean): void;
  stop(buttonId: string): void;
  notify(text: string, tone?: 'ok' | 'error' | 'info'): void;
  setTheme(t: Theme): void;
  connect(): void;
  watchStats(on: boolean): void;
  requestUpdate(): void;
  /** Reference-counted: each Now Playing card on screen subscribes. */
  watchNowPlaying(on: boolean): void;
  player(app: Player, op: 'playpause' | 'next' | 'previous'): void;
  playerSet(app: Player, settings: { seek?: number; volume?: number; shuffle?: boolean; repeat?: 'off' | 'one' | 'all' }): void;
};

let ws: WebSocket | null = null;

// Low-level socket access for features with their own live messages (Student Mode).
type Listener = (msg: ServerMessage) => void;
const listeners = new Map<string, Set<Listener>>();
/** Subscribes to one server message type; returns an unsubscribe function. */
export function onServer(type: ServerMessage['type'], fn: Listener): () => void {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type)!.add(fn);
  return () => listeners.get(type)!.delete(fn);
}
/** Sends a message if connected; returns whether it was sent. */
export function wsSend(msg: unknown): boolean {
  if (ws?.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(msg));
  return true;
}
let retry = 0;
let wantStats = false;
let npWatchers = 0;

const storedTheme = (() => {
  try {
    return (localStorage.getItem('kdeko-theme') as Theme) || 'system';
  } catch {
    return 'system';
  }
})();

/** `#monitor`, `#devices` or `#settings` open that page (used by the menu bar app). */
const viewFromHash = (): View | null => {
  const h = location.hash.slice(1);
  return (['deck', 'music', 'student', 'monitor', 'apps', 'storage', 'devices', 'settings'] as const).find((v) => v === h) ?? null;
};

/** The host can always edit; devices only when the host allows it in Settings. */
export const canEdit = (s: Pick<State, 'session'>) => s.session?.role === 'host' || (s.session?.role === 'device' && s.session.canEdit);

/**
 * The Mac serves this page, so when it's updated the page should follow. Home Screen apps on iPhone
 * and iPad have no reload button and can stay open for days, so reload once when the versions differ.
 */
function reloadIfOutdated(serverVersion: string) {
  if (!serverVersion || serverVersion === __KDEKO_VERSION__) return;
  try {
    // Guard against a reload loop if the cached page somehow survives.
    if (sessionStorage.getItem('kdeko-reloaded-for') === serverVersion) return;
    sessionStorage.setItem('kdeko-reloaded-for', serverVersion);
  } catch {}
  location.reload();
}

export const active = (s: Pick<State, 'profiles' | 'activeId'>) => s.profiles.find((p) => p.id === s.activeId) ?? s.profiles[0];

export const useStore = create<State>((set, get) => ({
  session: undefined,
  profiles: [],
  activeId: '',
  pageId: '',
  view: viewFromHash() ?? 'deck',
  editing: false,
  conn: 'connecting',
  stats: null,
  history: [],
  rtt: null,
  nowPlaying: null,
  nowPlayingAll: [],
  preferredPlayer: null,
  blockedBrowsers: [],
  runs: {},
  toast: null,
  theme: storedTheme,
  pairingVersion: 0,
  update: null,
  student: null,
  studentOffset: 0,

  async loadSession() {
    const session = await api<Session>('/api/session').catch(() => ({ role: null }) as Session);
    set({ session });
    if (session.role) {
      await get().loadProfiles();
      get().connect();
    }
  },

  async loadProfiles() {
    const { profiles, active: serverActive } = await api<{ profiles: Profile[]; active: string }>('/api/profiles');
    const keep = profiles.some((p) => p.id === get().activeId) ? get().activeId : '';
    let local = '';
    try {
      local = localStorage.getItem('kdeko-profile') ?? '';
    } catch {}
    const activeId = keep || (profiles.some((p) => p.id === local) ? local : '') || serverActive || profiles[0]?.id || '';
    const prof = profiles.find((p) => p.id === activeId);
    const pageId = prof?.pages.some((pg) => pg.id === get().pageId) ? get().pageId : (prof?.pages[0]?.id ?? '');
    set({ profiles, activeId, pageId });
  },

  setActive(id) {
    const p = get().profiles.find((x) => x.id === id);
    if (!p) return;
    set({ activeId: id, pageId: p.pages[0]?.id ?? '', view: 'deck' });
    try {
      localStorage.setItem('kdeko-profile', id);
    } catch {}
    api('/api/active-profile', { method: 'PUT', body: { id } }).catch(() => {});
  },
  setPage: (pageId) => set({ pageId }),
  setView: (view) => set({ view }),
  setEditing: (editing) => set({ editing }),

  async updateProfile(p) {
    const prev = get().profiles;
    const exists = prev.some((x) => x.id === p.id);
    set({ profiles: exists ? prev.map((x) => (x.id === p.id ? p : x)) : [...prev, p] });
    try {
      await api(`/api/profiles/${p.id}`, { method: 'PUT', body: p });
    } catch (e) {
      set({ profiles: prev });
      get().notify((e as Error).message, 'error');
      throw e;
    }
  },

  run(b, confirmed) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return get().notify('Not connected to the host', 'error');
    const runId = uid();
    navigator.vibrate?.(8);
    set({ runs: { ...get().runs, [b.id]: { status: 'running', at: Date.now(), runId } } });
    ws.send(JSON.stringify({ type: 'run', runId, profileId: get().activeId, buttonId: b.id, confirmed }));
  },

  stop(buttonId) {
    const r = get().runs[buttonId];
    if (r?.status === 'running' && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop', runId: r.runId }));
  },

  notify(text, tone = 'info') {
    const id = Date.now();
    set({ toast: { text, tone, id } });
    setTimeout(() => get().toast?.id === id && set({ toast: null }), tone === 'error' ? 5000 : 2500);
  },

  setTheme(theme) {
    set({ theme });
    try {
      localStorage.setItem('kdeko-theme', theme);
    } catch {}
  },

  watchNowPlaying(on) {
    npWatchers = Math.max(0, npWatchers + (on ? 1 : -1));
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'nowplaying', on: npWatchers > 0 }));
  },

  player(app, op) {
    if (ws?.readyState !== WebSocket.OPEN) return get().notify('Not connected to the host', 'error');
    navigator.vibrate?.(8);
    // Optimistic play/pause so the button responds instantly; the next poll corrects it.
    const np = get().nowPlaying;
    if (op === 'playpause' && np?.app === app) {
      const now = Date.now();
      const position = np.state === 'playing' ? np.position + (now - np.at) / 1000 : np.position;
      set({ nowPlaying: { ...np, state: np.state === 'playing' ? 'paused' : 'playing', position, at: now } });
    }
    ws.send(JSON.stringify({ type: 'player', app, op }));
  },

  preferPlayer(app) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'player-prefer', app }));
  },

  playerSet(app, settings) {
    if (ws?.readyState !== WebSocket.OPEN) return get().notify('Not connected to the host', 'error');
    // Optimistic, so sliders and toggles don't jump back while waiting for the next poll.
    const np = get().nowPlaying;
    if (np?.app === app) {
      const { seek, ...rest } = settings;
      set({ nowPlaying: { ...np, ...rest, ...(seek !== undefined ? { position: seek, at: Date.now() } : {}) } });
    }
    ws.send(JSON.stringify({ type: 'player-set', app, ...settings }));
  },

  requestUpdate() {
    if (ws?.readyState !== WebSocket.OPEN) return get().notify('Not connected to the host', 'error');
    ws.send(JSON.stringify({ type: 'request-update' }));
    get().notify('Your Mac is showing the update. Confirm it there.', 'ok');
  },

  watchStats(on) {
    wantStats = on;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stats', on }));
  },

  connect() {
    if (ws && ws.readyState <= WebSocket.OPEN) return;
    set({ conn: retry ? 'offline' : 'connecting' });
    const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws = sock;
    let ping: ReturnType<typeof setInterval>;

    sock.onopen = () => {
      retry = 0;
      set({ conn: 'online' });
      if (wantStats) sock.send(JSON.stringify({ type: 'stats', on: true }));
      if (npWatchers > 0) sock.send(JSON.stringify({ type: 'nowplaying', on: true }));
      const sendPing = () => sock.readyState === WebSocket.OPEN && sock.send(JSON.stringify({ type: 'ping', t: performance.now() }));
      sendPing();
      ping = setInterval(sendPing, 10_000);
      get().loadProfiles().catch(() => {});
    };
    sock.onmessage = (ev) => {
      const msg = JSON.parse(ev.data) as ServerMessage;
      if (msg.type === 'student') set({ student: msg.live, studentOffset: msg.live.now - Date.now() });
      if (msg.type === 'student-reminder') get().notify(`Due soon: ${msg.title}`, 'ok');
      listeners.get(msg.type)?.forEach((fn) => fn(msg));
      switch (msg.type) {
        case 'result': {
          const entry: RunState = { status: msg.status, message: msg.message, at: Date.now(), runId: msg.runId, progress: msg.progress };
          set({ runs: { ...get().runs, [msg.buttonId]: entry } });
          if (msg.status === 'error') get().notify(msg.message || 'Action failed', 'error');
          else if (msg.status === 'ok' && msg.message) get().notify(msg.message, 'ok');
          if (msg.status !== 'running') {
            // Clear the check/cross badge unless a newer run replaced it.
            setTimeout(() => {
              if (get().runs[msg.buttonId] !== entry) return;
              const { [msg.buttonId]: _, ...rest } = get().runs;
              set({ runs: rest });
            }, 1400);
          }
          break;
        }
        case 'stats':
          set({ stats: msg.stats, history: [...get().history, msg.stats].slice(-90) });
          break;
        case 'nowplaying':
          // Re-base the position on our clock so progress animates smoothly despite clock skew.
          set({ nowPlaying: msg.np ? { ...msg.np, at: Date.now() } : null, nowPlayingAll: msg.all ?? (msg.np ? [msg.np] : []), preferredPlayer: msg.preferred ?? null, blockedBrowsers: msg.blocked ?? [] });
          break;
        case 'pong':
          if (msg.t !== undefined) set({ rtt: Math.round(performance.now() - msg.t) });
          break;
        case 'profiles-changed':
          get().loadProfiles().catch(() => {});
          break;
        case 'hello':
          set({ update: msg.update });
          reloadIfOutdated(msg.version);
          break;
        case 'update':
          set({ update: msg.available });
          break;
        case 'session-changed':
          api<Session>('/api/session')
            .then((session) => set({ session, editing: get().editing && canEdit({ session }) }))
            .catch(() => {});
          break;
        case 'pairing-changed':
          set({ pairingVersion: get().pairingVersion + 1 });
          break;
      }
    };
    sock.onclose = (ev) => {
      clearInterval(ping);
      if (ws === sock) ws = null;
      if (ev.code === 4401) {
        set({ session: { role: null }, conn: 'offline' });
        return;
      }
      set({ conn: 'offline' });
      retry++;
      setTimeout(() => get().connect(), Math.min(10_000, 500 * 2 ** Math.min(retry, 5)));
    };
  },
}));

// Reconnect promptly when a phone wakes up or the tab becomes visible.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && useStore.getState().session?.role) useStore.getState().connect();
});

window.addEventListener('hashchange', () => {
  const v = viewFromHash();
  if (v) useStore.getState().setView(v);
});
