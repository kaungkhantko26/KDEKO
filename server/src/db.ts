import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ProfileSchema, type LogEntry, type Profile } from '../../shared/schema.ts';
import { defaultProfiles } from './seed.ts';

export const dataDir = process.env.KDEKO_DATA ?? join(homedir(), 'Library', 'Application Support', 'KDEKO');
mkdirSync(dataDir, { recursive: true, mode: 0o700 });

export const db = new DatabaseSync(join(dataDir, 'kdeko.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_seen INTEGER
  );
  CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    position INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    level TEXT NOT NULL,
    source TEXT NOT NULL,
    message TEXT NOT NULL
  );
`);

// ---------- settings ----------
export function getSetting<T>(key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as T) : fallback;
}
export function setSetting(key: string, value: unknown) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    JSON.stringify(value),
  );
}

// ---------- logs ----------
let logCount = 0;
export function log(level: LogEntry['level'], source: string, message: string) {
  db.prepare('INSERT INTO logs (ts, level, source, message) VALUES (?, ?, ?, ?)').run(Date.now(), level, source, message.slice(0, 2000));
  if (++logCount % 100 === 0) db.exec('DELETE FROM logs WHERE id <= (SELECT MAX(id) - 2000 FROM logs)');
  const line = `[${source}] ${message}`;
  if (level === 'error') console.error(line);
  else console.log(line);
}
export function recentLogs(limit = 300): LogEntry[] {
  return db.prepare('SELECT id, ts, level, source, message FROM logs ORDER BY id DESC LIMIT ?').all(limit) as LogEntry[];
}

// ---------- devices ----------
type DeviceRow = { id: string; name: string; created_at: number; last_seen: number | null };
export const devices = {
  list: () => db.prepare('SELECT id, name, created_at, last_seen FROM devices ORDER BY created_at').all() as DeviceRow[],
  byTokenHash: (hash: string) =>
    db.prepare('SELECT id, name, created_at, last_seen FROM devices WHERE token_hash = ?').get(hash) as DeviceRow | undefined,
  create: (id: string, name: string, tokenHash: string) =>
    db.prepare('INSERT INTO devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)').run(id, name, tokenHash, Date.now()),
  touch: (id: string) => db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(Date.now(), id),
  remove: (id: string) => db.prepare('DELETE FROM devices WHERE id = ?').run(id).changes > 0,
};

// ---------- profiles ----------
export const profiles = {
  list(): Profile[] {
    const rows = db.prepare('SELECT data FROM profiles ORDER BY position, rowid').all() as { data: string }[];
    return rows.map((r) => ProfileSchema.parse(JSON.parse(r.data)));
  },
  get(id: string): Profile | undefined {
    const row = db.prepare('SELECT data FROM profiles WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? ProfileSchema.parse(JSON.parse(row.data)) : undefined;
  },
  save(p: Profile) {
    const existing = db.prepare('SELECT position FROM profiles WHERE id = ?').get(p.id) as { position: number } | undefined;
    if (existing) {
      db.prepare('UPDATE profiles SET data = ? WHERE id = ?').run(JSON.stringify(p), p.id);
    } else {
      const { next } = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM profiles').get() as { next: number };
      db.prepare('INSERT INTO profiles (id, position, data) VALUES (?, ?, ?)').run(p.id, next, JSON.stringify(p));
    }
  },
  remove: (id: string) => db.prepare('DELETE FROM profiles WHERE id = ?').run(id).changes > 0,
};

if (profiles.list().length === 0) {
  for (const p of defaultProfiles()) profiles.save(p);
  setSetting('activeProfile', defaultProfiles()[0].id);
}
