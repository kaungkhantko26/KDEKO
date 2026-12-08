import { createServer } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';

/** Strip IPv4-mapped IPv6 prefix. */
export function normalizeIp(ip: string | undefined): string {
  if (!ip) return '';
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

export function isLoopback(ip: string): boolean {
  return ip === '::1' || ip.startsWith('127.');
}

/** Loopback, RFC1918, link-local and IPv6 ULA/link-local. Anything else is rejected. */
export function isPrivateAddress(raw: string | undefined): boolean {
  const ip = normalizeIp(raw);
  if (isLoopback(ip)) return true;
  const v4 = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  const lower = ip.toLowerCase();
  return /^f[cd][0-9a-f]{2}:/.test(lower) || /^fe[89ab][0-9a-f]:/.test(lower);
}

/** IPv4 LAN addresses of this machine, for connection URLs. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal && isPrivateAddress(i.address)) out.push(i.address);
    }
  }
  return out;
}

/** Hostnames a browser may legitimately use to reach us. Anything else is treated as DNS rebinding. */
export function allowedHostnames(): Set<string> {
  const h = hostname().toLowerCase().replace(/\.local$/, '');
  const set = new Set(['localhost', '127.0.0.1', '[::1]', h, `${h}.local`]);
  for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) set.add(i.family === 'IPv6' ? `[${i.address}]` : i.address);
  return set;
}

export const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Hostname part of a Host header, lower-cased, with any port removed (keeps IPv6 brackets). */
export function hostnameOf(hostHeader: string | undefined): string {
  if (!hostHeader) return '';
  const h = hostHeader.toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0];
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '0.0.0.0', () => s.close(() => resolve(true)));
  });
}

/** Returns the preferred port if free, otherwise the next free one within 20 ports. */
export async function findPort(preferred: number): Promise<number> {
  for (let p = preferred; p < preferred + 20; p++) if (await portFree(p)) return p;
  throw new Error(`No free port between ${preferred} and ${preferred + 19}`);
}
