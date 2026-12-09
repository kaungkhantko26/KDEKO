import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import type { WebSocket } from 'ws';
import QRCode from 'qrcode';
import { existsSync, readFileSync, statfsSync } from 'node:fs';
import { cpus, freemem, loadavg, totalmem, uptime } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { z } from 'zod';
import {
  ClientMessageSchema,
  approvalKeys,
  ContainerName,
  ProfileSchema,
  type DeviceInfo,
  type PairingInfo,
  type Player,
  type Profile,
  type ServerMessage,
  type Session,
  type Stats,
} from '../../shared/schema.ts';
import { claimRequest, createRequest, currentCode, decideRequest, pairWithCode, pendingRequests, rateLimit, resolveSession, rotateCode } from './auth.ts';
import { docker, execute, listContainers } from './actions.ts';
import { appCommand, appIcon, artwork, installedApps, memoryInfo, nowPlayingAll, openApps, playerControl, playerSet } from './apps.ts';
import { cleanItem, findItem, reveal, scan, storageInfo } from './storage.ts';
import { dataDir, devices, getSetting, log, profiles, recentLogs, setSetting } from './db.ts';
import pkg from '../../package.json' with { type: 'json' };
import { onAccessibilityBlocked } from './proc.ts';
import { registerStudent, studentHello } from './student/routes.ts';
import { addSpotifyPlaylist, MusicId, musicPlaylists, musicTracks, playMusic, playSpotify, removeSpotifyPlaylist, spotifyPlaylists } from './music.ts';
import { allowedHostnames, findPort, hostnameOf, isPrivateAddress, lanAddresses, normalizeIp } from './net.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// The packaged app ships the web build next to a bundled server and passes its location in.
// Absolute either way: @fastify/static rejects relative roots.
const webDist = resolve(process.env.KDEKO_WEB_DIR ?? join(root, 'web', 'dist'));
const supervised = process.env.KDEKO_SUPERVISED === '1';
const version = process.env.KDEKO_VERSION || pkg.version;
/** Newer version the Mac app's updater found (it tells us over stdin). */
let updateAvailable: string | null = null;
/** Whether the Mac app has Accessibility permission (null when not running inside the Mac app). */
let accessibility: boolean | null = null;

const preferredPort = Number(process.env.PORT) || getSetting('port', 8080);
const port = await findPort(preferredPort);
if (port !== preferredPort) log('warn', 'server', `Port ${preferredPort} is in use; using ${port} instead.`);

const app = Fastify({ logger: false, bodyLimit: 1024 * 1024, trustProxy: false });
await app.register(fastifyWebsocket, { options: { maxPayload: 16 * 1024 } });

declare module 'fastify' {
  interface FastifyRequest {
    session: Session;
  }
}

app.decorateRequest('session', null as never);

// ---------- network guard: private clients, known hostnames, same origin ----------
let hostnames = allowedHostnames();
setInterval(() => (hostnames = allowedHostnames()), 30_000).unref();

app.addHook('onRequest', async (req, reply) => {
  if (!isPrivateAddress(req.socket.remoteAddress)) return reply.code(403).send({ error: 'Only local network clients are allowed' });

  const host = req.headers.host ?? '';
  if (!hostnames.has(hostnameOf(host))) return reply.code(421).send({ error: 'Unrecognised host' }); // DNS rebinding

  const origin = req.headers.origin;
  if (origin) {
    let ok = false;
    try {
      ok = new URL(origin).host.toLowerCase() === host.toLowerCase();
    } catch {}
    if (!ok) return reply.code(403).send({ error: 'Cross-origin request refused' });
  }
  // Custom header forces a CORS preflight that we never answer, blocking cross-site form posts.
  if (req.url.startsWith('/api/') && req.method !== 'GET' && req.headers['x-kdeko'] !== '1') {
    return reply.code(403).send({ error: 'Missing X-KDEKO header' });
  }

  reply.header('x-content-type-options', 'nosniff');
  reply.header('referrer-policy', 'no-referrer');
  reply.header('x-frame-options', 'DENY');
  reply.header(
    'content-security-policy',
    `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://${host} wss://${host}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
  );
  req.session = resolveSession(req);
});

const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
  if (!req.session.role) return reply.code(401).send({ error: 'Not paired' });
  if (req.session.role === 'device') devices.touch(req.session.device.id);
};
const requireHost = async (req: FastifyRequest, reply: FastifyReply) => {
  if (req.session.role !== 'host') return reply.code(403).send({ error: 'Only available on the host computer' });
};

function parse<T>(schema: z.ZodType<T>, data: unknown, reply: FastifyReply): T | undefined {
  const r = schema.safeParse(data);
  if (!r.success) {
    reply.code(400).send({ error: r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') });
    return;
  }
  return r.data;
}

// ---------- realtime ----------
type Client = { id: string; ws: WebSocket; session: Session; stats: boolean; np: boolean };
const clients = new Set<Client>();
function send(c: Client, msg: ServerMessage) {
  if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(msg));
}
function broadcast(msg: ServerMessage, filter: (c: Client) => boolean = () => true) {
  for (const c of clients) if (filter(c)) send(c, msg);
}
const toHosts = (msg: ServerMessage) => broadcast(msg, (c) => c.session.role === 'host');

// ---------- session & pairing ----------
app.get('/api/session', async (req) => req.session);

const Name = z.string().trim().min(1).max(40);
app.post('/api/pair', async (req, reply) => {
  const ip = normalizeIp(req.socket.remoteAddress);
  if (!rateLimit(`pair:${ip}`, 5, 60_000)) return reply.code(429).send({ error: 'Too many attempts. Wait a minute.' });
  const body = parse(z.object({ code: z.string().regex(/^\d{6}$/), name: Name }), req.body, reply);
  if (!body) return;
  if (!pairWithCode(reply, body.code, body.name)) {
    log('warn', 'pairing', `Wrong pairing code from ${ip}`);
    return reply.code(403).send({ error: 'That code is wrong or expired.' });
  }
  toHosts({ type: 'pairing-changed' });
  return { ok: true };
});

app.post('/api/pair/request', async (req, reply) => {
  const ip = normalizeIp(req.socket.remoteAddress);
  if (!rateLimit(`req:${ip}`, 3, 60_000)) return reply.code(429).send({ error: 'Too many requests. Wait a minute.' });
  const body = parse(z.object({ name: Name }), req.body, reply);
  if (!body) return;
  try {
    const r = createRequest(body.name, ip);
    toHosts({ type: 'pairing-changed' });
    return { secret: r.secret };
  } catch (e) {
    return reply.code(429).send({ error: (e as Error).message });
  }
});

app.post('/api/pair/claim', async (req, reply) => {
  const body = parse(z.object({ secret: z.string().min(10).max(100) }), req.body, reply);
  if (!body) return;
  const status = claimRequest(reply, body.secret);
  if (status === 'approved') toHosts({ type: 'pairing-changed' });
  return { status };
});

app.post('/api/logout', { preHandler: requireAuth }, async (req, reply) => {
  if (req.session.role === 'device') {
    devices.remove(req.session.device.id);
    closeDevice(req.session.device.id);
  }
  reply.header('set-cookie', 'kdeko_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
  return { ok: true };
});

// ---------- host: pairing & devices ----------
app.get('/api/host/pairing', { preHandler: requireHost }, async (): Promise<PairingInfo> => {
  const { code, expiresAt } = currentCode();
  const urls = lanAddresses().map((ip) => `http://${ip}:${port}`);
  const qrTarget = urls[0] ? `${urls[0]}/#pair=${code}` : '';
  const qrSvg = qrTarget ? await QRCode.toString(qrTarget, { type: 'svg', margin: 0, color: { dark: '#37352f', light: '#00000000' } }) : '';
  return { code, expiresAt, urls, qrSvg, requests: pendingRequests() };
});
app.post('/api/host/pairing/rotate', { preHandler: requireHost }, async () => {
  rotateCode();
  return { ok: true };
});
app.post('/api/host/pairing/requests/:id', { preHandler: requireHost }, async (req, reply) => {
  const body = parse(z.object({ approve: z.boolean() }), req.body, reply);
  if (!body) return;
  if (!decideRequest((req.params as { id: string }).id, body.approve)) return reply.code(404).send({ error: 'Request expired' });
  toHosts({ type: 'pairing-changed' });
  return { ok: true };
});

function closeDevice(id: string) {
  for (const c of clients) if (c.session.role === 'device' && c.session.device.id === id) c.ws.close(4401, 'Access revoked');
}
app.get('/api/host/devices', { preHandler: requireHost }, async (): Promise<DeviceInfo[]> => {
  const online = new Set([...clients].flatMap((c) => (c.session.role === 'device' ? [c.session.device.id] : [])));
  return devices.list().map((d) => ({ id: d.id, name: d.name, createdAt: d.created_at, lastSeen: d.last_seen, online: online.has(d.id) }));
});
app.delete('/api/host/devices/:id', { preHandler: requireHost }, async (req, reply) => {
  const { id } = req.params as { id: string };
  if (!devices.remove(id)) return reply.code(404).send({ error: 'Unknown device' });
  closeDevice(id);
  log('info', 'pairing', `Device access revoked (${id.slice(0, 8)})`);
  toHosts({ type: 'pairing-changed' });
  return { ok: true };
});

app.get('/api/host/logs', { preHandler: requireHost }, async () => recentLogs());
app.get('/api/host/settings', { preHandler: requireHost }, async () => ({
  port: getSetting('port', 8080),
  activePort: port,
  dataDir,
  deviceEditing: getSetting('deviceEditing', false),
  // The Mac app passes its bundle version; from source, package.json's.
  version,
  accessibility,
}));

/** Asks the Mac app to show macOS's Accessibility prompt. */
function requestAccessibility() {
  if (!supervised || accessibility === true) return false;
  if (!rateLimit('accessibility-request', 1, 20_000)) return true;
  console.log('KDEKO_REQUEST_ACCESSIBILITY');
  return true;
}
onAccessibilityBlocked(() => {
  log('warn', 'permissions', 'A key press was blocked: Accessibility is not allowed yet');
  requestAccessibility();
});
/** Opens System Settings → Privacy & Security → Automation on the Mac, to allow KDEKO to read a browser. */
app.post('/api/host/permissions/automation', { preHandler: requireHost }, async () => {
  execFile('open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_Automation']);
  return { ok: true };
});
app.post('/api/host/permissions/accessibility', { preHandler: requireHost }, async (_req, reply) => {
  if (!supervised) return reply.code(400).send({ error: 'Open KDEKO as the Mac app to request this, or allow your terminal in System Settings → Privacy & Security → Accessibility.' });
  requestAccessibility();
  return { ok: true };
});
app.put('/api/host/settings', { preHandler: requireHost }, async (req, reply) => {
  const body = parse(z.object({ port: z.number().int().min(1024).max(65535).optional(), deviceEditing: z.boolean().optional() }), req.body, reply);
  if (!body) return;
  if (body.port !== undefined) {
    setSetting('port', body.port);
    log('info', 'settings', `Port set to ${body.port} (applies after restart)`);
  }
  if (body.deviceEditing !== undefined) {
    setSetting('deviceEditing', body.deviceEditing);
    log('info', 'settings', `Deck editing from devices turned ${body.deviceEditing ? 'on' : 'off'}`);
    broadcast({ type: 'session-changed' }, (c) => c.session.role === 'device');
  }
  return { ok: true };
});

// ---------- profiles ----------
/** Host-approved actions (shell commands, opening paths) that already exist anywhere, macro steps included. */
function approvedActions(): Set<string> {
  const s = new Set<string>();
  for (const p of profiles.list()) for (const pg of p.pages) for (const b of pg.buttons) for (const k of approvalKeys(b.action)) s.add(k);
  return s;
}
/** Paired devices can rearrange and reuse approved commands (also inside macros) but never introduce new ones. */
function checkDeviceEdit(req: FastifyRequest, reply: FastifyReply, list: Profile[]): boolean {
  if (req.session.role === 'host') return true;
  const approved = approvedActions();
  for (const p of list)
    for (const pg of p.pages)
      for (const b of pg.buttons)
        if (approvalKeys(b.action).some((k) => !approved.has(k))) {
          reply.code(403).send({ error: `"${b.label || 'Button'}": commands and file paths can only be added or changed on the host computer.` });
          return false;
        }
  return true;
}
function profilesChanged(by: string) {
  broadcast({ type: 'profiles-changed' });
  log('info', 'profiles', `Profiles changed by ${by}`);
}
/** For logs. Device names are chosen by the device, so the id is included to stop impersonation. */
const who = (s: Session) => (s.role === 'device' ? `"${s.device.name}" (${s.device.id.slice(0, 8)})` : 'host');
/** Stable identity for ownership and rate limits; never derived from a user-chosen name. */
const actor = (s: Session) => (s.role === 'device' ? `device:${s.device.id}` : 'host');

/**
 * Editing the deck is host-only unless turned on in Settings: a device that can edit buttons can
 * chain "open Terminal" with keystrokes, which amounts to running commands.
 */
const requireEditor = async (req: FastifyRequest, reply: FastifyReply) => {
  if (req.session.role === 'device' && !getSetting('deviceEditing', false)) {
    return reply.code(403).send({ error: 'Editing from devices is turned off. Turn it on in Settings on your Mac.' });
  }
};

registerStudent(app, { requireAuth, parse, broadcast, who, actor });

app.get('/api/profiles', { preHandler: requireAuth }, async () => ({ profiles: profiles.list(), active: getSetting('activeProfile', '') }));

app.put('/api/profiles/:id', { preHandler: [requireAuth, requireEditor] }, async (req, reply) => {
  const p = parse(ProfileSchema, req.body, reply);
  if (!p) return;
  if (p.id !== (req.params as { id: string }).id) return reply.code(400).send({ error: 'id mismatch' });
  if (!checkDeviceEdit(req, reply, [p])) return;
  profiles.save(p);
  profilesChanged(who(req.session));
  return p;
});

app.post('/api/profiles/import', { preHandler: [requireAuth, requireEditor] }, async (req, reply) => {
  const list = parse(z.array(ProfileSchema).min(1).max(50), req.body, reply);
  if (!list) return;
  if (!checkDeviceEdit(req, reply, list)) return;
  const existing = new Set(profiles.list().map((p) => p.id));
  for (const p of list) profiles.save(existing.has(p.id) ? { ...p, id: randomUUID() } : p);
  profilesChanged(who(req.session));
  return { imported: list.length };
});

app.delete('/api/profiles/:id', { preHandler: [requireAuth, requireEditor] }, async (req, reply) => {
  const { id } = req.params as { id: string };
  if (profiles.list().length <= 1) return reply.code(400).send({ error: 'Keep at least one profile' });
  if (!profiles.remove(id)) return reply.code(404).send({ error: 'Unknown profile' });
  if (getSetting('activeProfile', '') === id) setSetting('activeProfile', profiles.list()[0].id);
  profilesChanged(who(req.session));
  return { ok: true };
});

app.put('/api/active-profile', { preHandler: requireAuth }, async (req, reply) => {
  const body = parse(z.object({ id: z.string() }), req.body, reply);
  if (!body) return;
  if (!profiles.get(body.id)) return reply.code(404).send({ error: 'Unknown profile' });
  setSetting('activeProfile', body.id);
  return { ok: true };
});

// ---------- system stats (only computed while someone is watching) ----------
let lastCpu = cpus();
function sampleStats(): Stats {
  const now = cpus();
  let idle = 0, total = 0;
  now.forEach((c, i) => {
    const prev = lastCpu[i]?.times ?? { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 };
    const t = c.times;
    idle += t.idle - prev.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq - (prev.user + prev.nice + prev.sys + prev.idle + prev.irq);
  });
  lastCpu = now;
  let diskFree = 0, diskTotal = 0;
  try {
    const fs = statfsSync(existsSync('/System/Volumes/Data') ? '/System/Volumes/Data' : '/');
    diskFree = fs.bavail * fs.bsize;
    diskTotal = fs.blocks * fs.bsize;
  } catch {}
  return {
    ts: Date.now(),
    cpu: total ? Math.round((1 - idle / total) * 100) : 0,
    memory: memUsed,
    memoryTotal: totalmem(),
    diskFree,
    diskTotal,
    netIn: net.inRate,
    netOut: net.outRate,
    load: loadavg().map((n) => Math.round(n * 100) / 100),
    uptime: Math.round(uptime()),
    cores: now.length,
  };
}
// Byte counters per interface from `netstat -ib`; the <Link#> rows hold one total per interface.
const net = { in: 0, out: 0, at: 0, inRate: 0, outRate: 0 };
function refreshNetwork() {
  execFile('netstat', ['-ibn'], (err, out) => {
    if (err) return;
    let inB = 0, outB = 0;
    for (const line of out.split('\n').slice(1)) {
      const c = line.trim().split(/\s+/);
      if (c.length < 10 || !c[2]?.startsWith('<Link') || c[0].startsWith('lo')) continue;
      // Interfaces without a MAC address have one column fewer.
      const off = c.length >= 11 ? 0 : -1;
      inB += Number(c[6 + off]) || 0;
      outB += Number(c[9 + off]) || 0;
    }
    const now = Date.now();
    if (net.at) {
      const secs = (now - net.at) / 1000;
      net.inRate = Math.max(0, Math.round((inB - net.in) / secs));
      net.outRate = Math.max(0, Math.round((outB - net.out) / secs));
    }
    Object.assign(net, { in: inB, out: outB, at: now });
  });
}
refreshNetwork();
// os.freemem() on macOS counts file cache as used, so read "app + wired + compressed" from vm_stat like Activity Monitor.
let memUsed = totalmem() - freemem();
function refreshMemory() {
  execFile('vm_stat', (err, out) => {
    if (err) return;
    const page = Number(out.match(/page size of (\d+)/)?.[1] ?? 16384);
    const n = (label: string) => Number(out.match(new RegExp(`${label}:\\s+(\\d+)`))?.[1] ?? 0);
    const used = (n('Anonymous pages') - n('Pages purgeable') + n('Pages wired down') + n('Pages occupied by compressor')) * page;
    if (used > 0) memUsed = used;
  });
}
refreshMemory();
setInterval(() => {
  const watchers = [...clients].filter((c) => c.stats);
  if (!watchers.length) return;
  refreshMemory();
  refreshNetwork();
  const stats = sampleStats();
  for (const c of watchers) send(c, { type: 'stats', stats });
}, 2000).unref();

// ---------- installed apps ----------
app.get('/api/apps', { preHandler: requireAuth }, async () => installedApps().map((a) => ({ name: a.name })));
app.get('/api/apps/icon/:name', { preHandler: requireAuth }, async (req, reply) => {
  const file = await appIcon((req.params as { name: string }).name);
  if (!file) return reply.code(404).send({ error: 'No icon' });
  return reply.type('image/png').header('cache-control', 'private, max-age=86400').send(readFileSync(file));
});

// ---------- open apps ----------
const httpError = (reply: FastifyReply, e: unknown) => reply.code((e as { status?: number }).status ?? 500).send({ error: (e as Error).message });

app.get('/api/open-apps', { preHandler: requireAuth }, async () => {
  const [apps, memory] = await Promise.all([openApps().catch(() => null), memoryInfo().catch(() => null)]);
  return { available: apps !== null, apps: apps ?? [], memory };
});
app.post('/api/open-apps/:pid', { preHandler: requireAuth }, async (req, reply) => {
  const pid = parse(z.coerce.number().int().positive(), (req.params as { pid: string }).pid, reply);
  const body = parse(z.object({ op: z.enum(['activate', 'quit', 'forcequit']), confirm: z.boolean().optional() }), req.body, reply);
  if (pid === undefined || !body) return;
  if (body.op === 'forcequit' && body.confirm !== true) return reply.code(400).send({ error: 'Force quit needs confirmation' });
  if (!rateLimit(`apps:${actor(req.session)}`, 10, 10_000)) return reply.code(429).send({ error: 'Slow down' });
  try {
    const name = await appCommand(pid, body.op);
    if (body.op !== 'activate') log('info', 'apps', `${who(req.session)} ${body.op === 'quit' ? 'quit' : 'force quit'} ${name}`);
    return { name };
  } catch (e) {
    return httpError(reply, e);
  }
});

// ---------- storage ----------
app.get('/api/storage', { preHandler: requireAuth }, async (req) => {
  scan((req.query as { refresh?: string }).refresh === '1');
  return storageInfo();
});
let cleaning = false;
app.post('/api/storage/:id/clean', { preHandler: requireAuth }, async (req, reply) => {
  const item = findItem((req.params as { id: string }).id);
  if (!item) return reply.code(404).send({ error: 'Unknown item' });
  const body = parse(z.object({ confirm: z.literal(true) }), req.body, reply);
  if (!body) return;
  if (!item.clean) return reply.code(400).send({ error: "KDEKO doesn't clean this." });
  // Permanent deletions (the Trash) are only allowed from the Mac itself.
  if (item.clean === 'host' && req.session.role !== 'host') return reply.code(403).send({ error: `Empty the ${item.name} on your Mac.` });
  if (cleaning) return reply.code(409).send({ error: 'Already cleaning; try again in a moment.' });
  cleaning = true;
  try {
    return await cleanItem(item, who(req.session));
  } catch (e) {
    return httpError(reply, e);
  } finally {
    cleaning = false;
  }
});
app.post('/api/storage/:id/reveal', { preHandler: requireAuth }, async (req, reply) => {
  const item = findItem((req.params as { id: string }).id);
  if (!item) return reply.code(404).send({ error: 'Unknown item' });
  await reveal(item);
  return { ok: true };
});

// ---------- Now Playing (polled only while a card is on screen) ----------
let npBusy = false;
/** Source chosen with the switcher (Mac island or web); null shows whatever is playing. */
let preferredPlayer: Player | null = null;
async function pollNowPlaying() {
  const watchers = [...clients].filter((c) => c.np);
  if (!watchers.length || npBusy) return;
  npBusy = true;
  try {
    const { np, all, blocked } = await nowPlayingAll(preferredPlayer);
    for (const c of [...clients].filter((c) => c.np)) send(c, { type: 'nowplaying', np, all, preferred: preferredPlayer, blocked });
  } finally {
    npBusy = false;
  }
}
setInterval(pollNowPlaying, 1500).unref();
app.get('/api/nowplaying/artwork', { preHandler: requireAuth }, async (_req, reply) => {
  const art = artwork();
  if (!art) return reply.code(404).send({ error: 'No artwork' });
  return reply.type(art.type).header('cache-control', 'private, max-age=3600').send(art.data);
});

// ---------- Docker ----------
// ---------- Shortcuts ----------
let shortcutCache: { at: number; names: string[] } | null = null;
app.get('/api/shortcuts', { preHandler: requireAuth }, async () => {
  if (shortcutCache && Date.now() - shortcutCache.at < 30_000) return { available: true, names: shortcutCache.names };
  try {
    const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) =>
      execFile('shortcuts', ['list'], { timeout: 10_000 }, (err, stdout) => (err ? reject(err) : resolve({ stdout }))),
    );
    const names = stdout.split('\n').map((s) => s.trim()).filter(Boolean).sort((a, b) => a.localeCompare(b));
    shortcutCache = { at: Date.now(), names };
    return { available: true, names };
  } catch {
    return { available: false, names: [] };
  }
});

// ---------- playlists ----------
const musicError = (reply: FastifyReply, e: unknown) => reply.code(502).send({ error: (e as Error).message.split('\n')[0].slice(0, 300) });

app.get('/api/music/Music/playlists', { preHandler: requireAuth }, async (_req, reply) => {
  try {
    return { playlists: await musicPlaylists() };
  } catch (e) {
    return musicError(reply, e);
  }
});
app.get('/api/music/Music/playlists/:id/tracks', { preHandler: requireAuth }, async (req, reply) => {
  const id = parse(MusicId, (req.params as { id: string }).id, reply);
  if (!id) return;
  try {
    return { tracks: await musicTracks(id) };
  } catch (e) {
    return musicError(reply, e);
  }
});
app.get('/api/music/Spotify/playlists', { preHandler: requireAuth }, async () => ({ playlists: spotifyPlaylists() }));
app.post('/api/music/Spotify/playlists', { preHandler: requireAuth }, async (req, reply) => {
  const body = parse(z.object({ link: z.string().max(500), name: z.string().max(80) }), req.body, reply);
  if (!body) return;
  try {
    const p = addSpotifyPlaylist(body.link, body.name);
    log('info', 'music', `Spotify playlist "${p.name}" saved by ${who(req.session)}`);
    return p;
  } catch (e) {
    return reply.code(400).send({ error: (e as Error).message });
  }
});
app.delete('/api/music/Spotify/playlists/:id', { preHandler: requireAuth }, async (req, reply) => {
  if (!removeSpotifyPlaylist((req.params as { id: string }).id)) return reply.code(404).send({ error: 'Unknown playlist' });
  return { ok: true };
});
app.post('/api/music/play', { preHandler: requireAuth }, async (req, reply) => {
  const body = parse(
    z.discriminatedUnion('app', [
      z.object({ app: z.literal('Music'), playlist: MusicId, shuffle: z.boolean(), track: z.number().int().min(1).max(500).optional() }),
      z.object({ app: z.literal('Spotify'), playlist: z.string().max(64), shuffle: z.boolean() }),
    ]),
    req.body,
    reply,
  );
  if (!body) return;
  if (!rateLimit(`music:${actor(req.session)}`, 20, 10_000)) return reply.code(429).send({ error: 'Too many requests' });
  try {
    if (body.app === 'Music') await playMusic(body.playlist, { shuffle: body.shuffle, track: body.track });
    else await playSpotify(body.playlist, body.shuffle);
    return { ok: true };
  } catch (e) {
    return musicError(reply, e);
  }
});

app.get('/api/docker/containers', { preHandler: requireAuth }, async () => listContainers());
app.post('/api/docker/containers/:name', { preHandler: requireHost }, async (req, reply) => {
  const name = parse(ContainerName, (req.params as { name: string }).name, reply);
  const body = parse(z.object({ op: z.enum(['start', 'stop', 'restart']) }), req.body, reply);
  if (!name || !body) return;
  try {
    const message = await docker(body.op, name);
    log('info', 'docker', `host: ${message}`);
    return { message };
  } catch (e) {
    return reply.code(502).send({ error: (e as Error).message });
  }
});

// ---------- WebSocket ----------
/** In-flight runs, so a client can stop a long command or macro. */
const runs = new Map<string, { controller: AbortController; owner: string }>();

app.get('/ws', { websocket: true }, (ws, req) => {
  const session = req.session;
  if (!session.role) {
    ws.close(4401, 'Not paired');
    return;
  }
  const client: Client = { id: randomUUID(), ws, session, stats: false, np: false };
  clients.add(client);
  send(client, { type: 'hello', role: session.role, version, update: updateAvailable });
  send(client, studentHello());
  if (session.role === 'device') toHosts({ type: 'pairing-changed' });

  ws.on('message', async (raw) => {
    let data: unknown;
    try {
      data = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const parsed = ClientMessageSchema.safeParse(data);
    if (!parsed.success) return;
    const msg = parsed.data;
    if (msg.type === 'ping') return send(client, { type: 'pong', t: msg.t });
    if (msg.type === 'stats') {
      client.stats = msg.on;
      if (msg.on) send(client, { type: 'stats', stats: sampleStats() });
      return;
    }
    if (msg.type === 'nowplaying') {
      client.np = msg.on;
      if (msg.on) pollNowPlaying();
      return;
    }
    if (msg.type === 'player-prefer') {
      preferredPlayer = msg.app;
      setTimeout(pollNowPlaying, 50);
      return;
    }
    if (msg.type === 'player-set') {
      if (!rateLimit(`player-set:${actor(session)}`, 20, 1000)) return;
      try {
        const { type: _t, app: playerApp, ...settings } = msg;
        void _t;
        await playerSet(playerApp, settings);
      } catch (e) {
        send(client, { type: 'result', runId: 'player', buttonId: '', status: 'error', message: (e as Error).message });
      }
      setTimeout(pollNowPlaying, 250);
      return;
    }
    if (msg.type === 'player') {
      if (!rateLimit(`run:${actor(session)}`, 15, 1000)) return;
      try {
        await playerControl(msg.app, msg.op);
        log('info', 'action', `${who(session)}: ${msg.app} ${msg.op}`);
      } catch (e) {
        send(client, { type: 'result', runId: 'player', buttonId: '', status: 'error', message: (e as Error).message });
      }
      setTimeout(pollNowPlaying, 250);
      return;
    }
    if (msg.type === 'request-update') {
      // Shows the update prompt on the Mac; someone at the Mac still has to confirm it.
      if (!supervised || !updateAvailable) return;
      if (!rateLimit(`update:${actor(session)}`, 1, 30_000)) return;
      log('info', 'update', `${who(session)} asked the Mac to update to ${updateAvailable}`);
      console.log('KDEKO_REQUEST_UPDATE');
      return;
    }
    if (msg.type === 'stop') {
      const r = runs.get(msg.runId);
      // The owner (same device, even after reconnecting) or the host may stop a run.
      if (r && (session.role === 'host' || r.owner === actor(session))) r.controller.abort();
      return;
    }

    // run: the client names a button; the action itself always comes from stored config.
    const reply = (status: 'running' | 'ok' | 'error', message?: string, progress?: { step: number; total: number }) =>
      send(client, { type: 'result', runId: msg.runId, buttonId: msg.buttonId, status, message, progress });
    // Revoked devices must not keep executing on an open socket.
    if (session.role === 'device' && !devices.list().some((d) => d.id === session.device.id)) return ws.close(4401, 'Access revoked');
    if (!rateLimit(`run:${actor(session)}`, 15, 1000)) return reply('error', 'Slow down');
    const button = profiles.get(msg.profileId)?.pages.flatMap((p) => p.buttons).find((b) => b.id === msg.buttonId);
    if (!button) return reply('error', 'Button no longer exists');
    if (button.confirm && !msg.confirmed) return reply('error', 'Confirmation required');

    if (runs.has(msg.runId)) return;
    const controller = new AbortController();
    runs.set(msg.runId, { controller, owner: actor(session) });
    reply('running', undefined, button.action.type === 'macro' ? { step: 0, total: button.action.steps.length } : undefined);
    const started = Date.now();
    try {
      const out = await execute(button.action, {
        signal: controller.signal,
        onProgress: (step, total) => reply('running', undefined, { step, total }),
      });
      reply('ok', out);
      log('info', 'action', `${who(session)} ran "${button.label}" (${button.action.type}) in ${Date.now() - started}ms`);
    } catch (e) {
      const m = (e as Error).message;
      reply('error', m);
      log(controller.signal.aborted ? 'warn' : 'error', 'action', `${who(session)} ran "${button.label}" (${button.action.type}): ${m}`);
    } finally {
      runs.delete(msg.runId);
    }
  });
  ws.on('close', () => {
    clients.delete(client);
    if (session.role === 'device') toHosts({ type: 'pairing-changed' });
  });
});

// ---------- web app ----------
if (existsSync(webDist)) {
  // Wildcard mode looks files up per request, so rebuilding the web app needs no restart.
  await app.register(fastifyStatic, {
    root: webDist,
    // The page itself is always revalidated, so devices pick up a new version on reload;
    // hashed build files never change and can be cached for good.
    setHeaders(res, path) {
      if (/[\\/]assets[\\/]/.test(path)) res.header('cache-control', 'public, max-age=31536000, immutable');
      else res.header('cache-control', 'no-cache');
    },
  });
  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'Not found' });
  });
} else {
  app.get('/', async () => 'KDEKO server is running. Build the web app with `npm run build`, or use `npm run dev:web` for development.');
}

// Binds all interfaces so phones can connect; the onRequest guard rejects non-private clients.
await app.listen({ port, host: '0.0.0.0' });
log('info', 'server', `KDEKO is running on port ${port}`);
if (supervised) {
  // Machine-readable line for the menu bar app.
  console.log(`KDEKO_READY ${JSON.stringify({ port, urls: lanAddresses().map((ip) => `http://${ip}:${port}`) })}`);
  // The menu bar app holds our stdin open; if it goes away, so do we.
  process.stdin.on('end', () => process.exit(0));
  // One-line messages from the Mac app. Only known commands are accepted.
  let pending = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    pending += chunk;
    let nl: number;
    while ((nl = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, nl).trim();
      pending = pending.slice(nl + 1);
      const ax = line.match(/^KDEKO_ACCESSIBILITY ([01])$/);
      if (ax) {
        accessibility = ax[1] === '1';
        continue;
      }
      const m = line.match(/^KDEKO_UPDATE (\S*)$/);
      if (!m) continue;
      const next = /^\d+(\.\d+){0,3}$/.test(m[1]) ? m[1] : null;
      if (next !== updateAvailable) {
        updateAvailable = next;
        broadcast({ type: 'update', available: next });
      }
    }
  });
  process.stdin.resume();
} else {
  console.log(`\n  KDEKO  ·  Your device. Your control.\n\n  Host:    http://localhost:${port}`);
  for (const ip of lanAddresses()) console.log(`  Devices: http://${ip}:${port}`);
  console.log('');
}

const shutdown = () => app.close().finally(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
