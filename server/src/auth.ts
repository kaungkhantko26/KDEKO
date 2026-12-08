import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PairRequestInfo, Session } from '../../shared/schema.ts';
import { devices, getSetting, log } from './db.ts';
import { hostnameOf, isLoopback, LOOPBACK_HOSTNAMES, normalizeIp } from './net.ts';

export const COOKIE = 'kdeko_session';
const CODE_TTL = 10 * 60_000;
const REQUEST_TTL = 5 * 60_000;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// ---------- session resolution ----------
function readCookie(req: FastifyRequest, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
}

/**
 * The host is a browser on this Mac reaching us through a loopback hostname.
 * Everyone else needs a device token issued by pairing.
 * (Host and Origin headers are already validated in the onRequest hook.)
 */
export function resolveSession(req: FastifyRequest): Session {
  const hostname = hostnameOf(req.headers.host);
  if (isLoopback(normalizeIp(req.socket.remoteAddress)) && LOOPBACK_HOSTNAMES.has(hostname)) return { role: 'host', hostname };
  const token = readCookie(req, COOKIE);
  if (token && /^[A-Za-z0-9_-]{20,100}$/.test(token)) {
    const d = devices.byTokenHash(sha256(token));
    if (d) return { role: 'device', hostname, device: { id: d.id, name: d.name }, canEdit: getSetting('deviceEditing', false) };
  }
  return { role: null };
}

function issueDevice(reply: FastifyReply, name: string): string {
  const token = randomBytes(32).toString('base64url');
  const id = randomUUID();
  devices.create(id, name, sha256(token));
  reply.header('set-cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`);
  log('info', 'pairing', `Device paired: ${name}`);
  return id;
}

// ---------- pairing code ----------
let pairing = { code: '', expiresAt: 0 };
export function currentCode() {
  if (Date.now() > pairing.expiresAt) rotateCode();
  return pairing;
}
export function rotateCode() {
  pairing = { code: String(randomInt(0, 1_000_000)).padStart(6, '0'), expiresAt: Date.now() + CODE_TTL };
}

export function pairWithCode(reply: FastifyReply, code: string, name: string): boolean {
  const current = currentCode();
  const a = Buffer.from(code.padEnd(6).slice(0, 6));
  const b = Buffer.from(current.code);
  if (!timingSafeEqual(a, b)) return false;
  rotateCode(); // single use
  issueDevice(reply, name);
  return true;
}

// ---------- approval requests ----------
type PendingRequest = PairRequestInfo & { secret: string; status: 'pending' | 'approved' | 'denied' };
const requests = new Map<string, PendingRequest>();

function sweep() {
  for (const [k, r] of requests) if (Date.now() - r.createdAt > REQUEST_TTL) requests.delete(k);
}

export function createRequest(name: string, ip: string) {
  sweep();
  if ([...requests.values()].filter((r) => r.status === 'pending').length >= 10) throw new Error('Too many pending requests');
  const r: PendingRequest = { id: randomUUID(), secret: randomBytes(24).toString('base64url'), name, ip, createdAt: Date.now(), status: 'pending' };
  requests.set(r.id, r);
  log('info', 'pairing', `Access requested by "${name}" from ${ip}`);
  return r;
}

export function pendingRequests(): PairRequestInfo[] {
  sweep();
  return [...requests.values()].filter((r) => r.status === 'pending').map(({ id, name, ip, createdAt }) => ({ id, name, ip, createdAt }));
}

export function decideRequest(id: string, approve: boolean): boolean {
  const r = requests.get(id);
  if (!r || r.status !== 'pending') return false;
  r.status = approve ? 'approved' : 'denied';
  log('info', 'pairing', `${approve ? 'Approved' : 'Denied'} "${r.name}"`);
  return true;
}

/** Polled by the requesting browser with its secret. Issues the device cookie once approved. */
export function claimRequest(reply: FastifyReply, secret: string): 'pending' | 'approved' | 'denied' | 'expired' {
  sweep();
  const r = [...requests.values()].find((x) => x.secret.length === secret.length && timingSafeEqual(Buffer.from(x.secret), Buffer.from(secret)));
  if (!r) return 'expired';
  if (r.status === 'approved') {
    requests.delete(r.id);
    issueDevice(reply, r.name);
  } else if (r.status === 'denied') requests.delete(r.id);
  return r.status;
}

// ---------- rate limiting ----------
const buckets = new Map<string, { count: number; reset: number }>();
/** Fixed-window limiter. Returns false when the key exceeded `max` hits within `windowMs`. */
export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now > b.reset) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    if (buckets.size > 5000) for (const [k, v] of buckets) if (now > v.reset) buckets.delete(k);
    return true;
  }
  return ++b.count <= max;
}
