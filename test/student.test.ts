// Student Mode tests: a real server on a temporary data folder. Native actions run in dry-run mode
// (no keys pressed, no notifications) and a study "minute" is shortened so sessions finish quickly.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

const PORT = 20000 + Math.floor(Math.random() * 2000);
const HOST = `localhost:${PORT}`;
const LAN = `${hostname().toLowerCase().replace(/\.local$/, '')}.local:${PORT}`;
const dataDir = mkdtempSync(join(tmpdir(), 'kdeko-student-'));
const MINUTE = 100; // ms per study minute in these tests
let server: ChildProcess;
let device = '';

type Res = { status: number; json: any };
function http(path: string, opts: { method?: string; host?: string; cookie?: string; body?: unknown } = {}): Promise<Res> {
  const payload = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  const headers: Record<string, string> = { host: opts.host ?? HOST, 'x-kdeko': '1' };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (payload) headers['content-type'] = 'application/json';
  return new Promise((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port: PORT, path, method: opts.method ?? (payload ? 'POST' : 'GET'), headers }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => {
        let json: any;
        try {
          json = JSON.parse(body);
        } catch {}
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}
const host = (path: string, body?: unknown, method?: string) => http(path, { body, method });
const dev = (path: string, body?: unknown, method?: string) => http(path, { body, method, host: LAN, cookie: device });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function startServer(): Promise<void> {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
    env: {
      ...process.env,
      HOME: dataDir,
      PORT: String(PORT),
      KDEKO_DATA: dataDir,
      KDEKO_SUPERVISED: '1',
      KDEKO_NATIVE_DRY_RUN: '1',
      KDEKO_NOTIFY: '0',
      KDEKO_STUDENT_MINUTE_MS: String(MINUTE),
      KDEKO_REMINDER_INTERVAL_MS: '150',
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start')), 20_000);
    server.stdout!.on('data', (d) => {
      if (String(d).includes('KDEKO_READY')) {
        clearTimeout(t);
        resolve();
      }
    });
  });
}
async function restartServer() {
  const exited = new Promise((r) => server.once('exit', r));
  server.stdin!.end(); // supervised servers exit when the Mac app goes away
  await exited;
  await startServer();
}

/** A socket that records every message it receives. */
async function socket(h: string, cookie?: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { host: h, origin: `http://${h}`, ...(cookie ? { cookie } : {}) } });
  const got: any[] = [];
  ws.on('message', (d) => got.push(JSON.parse(String(d))));
  await new Promise((r) => ws.on('open', r));
  await wait(150);
  return { ws, got, last: (type: string) => [...got].reverse().find((m) => m.type === type) };
}

const assignment = (over: Record<string, unknown> = {}) => ({
  title: 'Anatomy essay',
  subject: 'Anatomy',
  priority: 'high',
  dueAt: Date.now() + 86_400_000,
  notes: '',
  done: false,
  remindMinutes: 0,
  ...over,
});

before(async () => {
  await startServer();
  const code = (await host('/api/host/pairing')).json.code;
  const r = await new Promise<string>((resolve, reject) => {
    const payload = JSON.stringify({ code, name: 'Test iPad' });
    const req = request(
      { host: '127.0.0.1', port: PORT, path: '/api/pair', method: 'POST', headers: { host: LAN, 'x-kdeko': '1', 'content-type': 'application/json' } },
      (res) => {
        const set = res.headers['set-cookie'];
        resolve((Array.isArray(set) ? set[0] : String(set)).split(';')[0]);
        res.resume();
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
  device = r;
});

after(() => {
  server?.kill();
  rmSync(dataDir, { recursive: true, force: true });
});

// ---------- profiles ----------

test('the four starting profiles and templates exist', async () => {
  const r = await host('/api/student');
  assert.equal(r.status, 200);
  assert.deepEqual(
    r.json.profiles.map((p: any) => p.template),
    ['general', 'medical', 'cs', 'custom'],
  );
  assert.deepEqual(
    r.json.templates.map((t: any) => t.id),
    ['general', 'medical', 'cs', 'custom'],
  );
  assert.equal(r.json.active, r.json.profiles[0].id);
  assert.equal(r.json.live.timer.status, 'idle');
});

test('profiles can be created from a template, duplicated, edited, switched and deleted', async () => {
  const made = await host('/api/student/profiles', { template: 'medical', name: 'Year 2 Medicine' });
  assert.equal(made.status, 200);
  assert.equal(made.json.name, 'Year 2 Medicine');
  assert.equal(made.json.timer.focusMin, 50);

  assert.equal((await host('/api/student/profiles', { template: 'astrology' })).status, 400);

  const copy = await host('/api/student/profiles', { duplicateOf: made.json.id });
  assert.equal(copy.json.name, 'Year 2 Medicine copy');
  assert.notEqual(copy.json.id, made.json.id);

  const edited = await host(`/api/student/profiles/${copy.json.id}`, { ...copy.json, name: 'Pharmacology', widgets: ['timer'] }, 'PUT');
  assert.equal(edited.status, 200);
  assert.equal(edited.json.name, 'Pharmacology');

  assert.equal((await host('/api/student/active', { id: copy.json.id }, 'PUT')).status, 200);
  assert.equal((await host('/api/student')).json.active, copy.json.id);
  // The idle timer follows the active profile's focus length (50 min here).
  assert.equal((await host('/api/student')).json.live.timer.durationMs, 50 * MINUTE);

  assert.equal((await host(`/api/student/profiles/${copy.json.id}`, undefined, 'DELETE')).status, 200);
  // Deleting the active profile falls back to another one.
  const after = (await host('/api/student')).json;
  assert.ok(after.profiles.every((p: any) => p.id !== copy.json.id));
  assert.ok(after.profiles.some((p: any) => p.id === after.active));
  await host(`/api/student/profiles/${made.json.id}`, undefined, 'DELETE');
  await host('/api/student/active', { id: after.profiles[0].id }, 'PUT');
});

test('invalid profiles are refused', async () => {
  const p = (await host('/api/student')).json.profiles[0];
  const bad = [
    { ...p, name: '' },
    { ...p, widgets: ['timer', 'timer'] },
    { ...p, widgets: ['shell'] },
    { ...p, timer: { ...p.timer, focusMin: 0 } },
    { ...p, pdfApp: 'Terminal' },
    { ...p, resources: [{ id: 'x', label: 'x', url: 'javascript:alert(1)' }] },
    { ...p, resources: [{ id: 'x', label: 'x', url: 'file:///etc/passwd' }] },
    { ...p, template: '../../etc' },
  ];
  for (const b of bad) assert.equal((await host(`/api/student/profiles/${p.id}`, b, 'PUT')).status, 400, JSON.stringify(b).slice(0, 120));
  assert.equal((await host(`/api/student/profiles/${p.id}`, { ...p, id: 'other' }, 'PUT')).status, 400);
  assert.equal((await host('/api/student/profiles/missing', { ...p, id: 'missing' }, 'PUT')).status, 404);
});

test('the last profile cannot be deleted', async () => {
  const ids = (await host('/api/student')).json.profiles.map((p: any) => p.id);
  for (const id of ids.slice(1)) assert.equal((await host(`/api/student/profiles/${id}`, undefined, 'DELETE')).status, 200);
  assert.equal((await host(`/api/student/profiles/${ids[0]}`, undefined, 'DELETE')).status, 400);
  // Restore the templates for the remaining tests.
  for (const t of ['medical', 'cs', 'custom']) await host('/api/student/profiles', { template: t });
});

// ---------- access ----------

test('Student Mode needs a paired device', async () => {
  const anon = (path: string, body?: unknown, method?: string) => http(path, { body, method, host: LAN });
  assert.equal((await anon('/api/student')).status, 401);
  assert.equal((await anon('/api/student/timer', { op: 'start' })).status, 401);
  assert.equal((await anon('/api/student/assignments', assignment())).status, 401);
  assert.equal((await anon('/api/student/control', { target: 'pdf', op: 'next', app: 'Preview' })).status, 401);
  assert.equal((await anon('/api/student/stats')).status, 401);
  assert.equal((await anon('/api/student/integrations')).status, 401);
  assert.equal((await http('/api/student', { host: LAN, cookie: 'kdeko_session=forged' })).status, 401);
});

test('paired devices can edit profiles but not study materials (files on the Mac)', async () => {
  const p = (await dev('/api/student')).json.profiles[0];
  assert.equal((await dev(`/api/student/profiles/${p.id}`, { ...p, name: 'Renamed on iPad' }, 'PUT')).status, 200);
  const sneaky = { ...p, materials: [{ id: 'm1', label: 'Secrets', path: '~/.ssh/id_ed25519' }] };
  assert.equal((await dev(`/api/student/profiles/${p.id}`, sneaky, 'PUT')).status, 403);

  // The Mac can add them, and then a device may open (but not change) them.
  writeFileSync(join(dataDir, 'notes.pdf'), '%PDF-1.4');
  const withFile = { ...p, materials: [{ id: 'm1', label: 'Lecture notes', path: join(dataDir, 'notes.pdf') }] };
  assert.equal((await host(`/api/student/profiles/${p.id}`, withFile, 'PUT')).status, 200);
  assert.equal((await dev(`/api/student/profiles/${p.id}/materials/m1/open`, {})).status, 200);
  assert.equal((await dev(`/api/student/profiles/${p.id}`, { ...withFile, name: 'Still fine' }, 'PUT')).status, 200);
  assert.equal((await dev(`/api/student/profiles/${p.id}`, { ...withFile, materials: [{ ...withFile.materials[0], path: '/etc/hosts' }] }, 'PUT')).status, 403);
  assert.equal((await dev(`/api/student/profiles/${p.id}/materials/nope/open`, {})).status, 404);
});

// ---------- timer ----------

test('the timer is shared live with every device and controlled from any of them', async () => {
  const mac = await socket(HOST);
  const ipad = await socket(LAN, device);
  assert.equal(ipad.last('student')?.live.timer.status, 'idle', 'sent on connect');

  assert.equal((await dev('/api/student/timer', { op: 'start' })).status, 200);
  await wait(100);
  assert.equal(mac.last('student').live.timer.status, 'running', 'the Mac sees the iPad start it');

  await host('/api/student/timer', { op: 'pause' });
  await wait(100);
  const paused = ipad.last('student').live.timer;
  assert.equal(paused.status, 'paused');
  assert.ok(paused.remainingMs > 0 && paused.remainingMs < paused.durationMs);
  await wait(300);
  assert.equal((await host('/api/student')).json.live.timer.remainingMs, paused.remainingMs, 'paused time stands still');

  await dev('/api/student/timer', { op: 'resume' });
  await host('/api/student/timer', { op: 'reset' });
  const reset = (await host('/api/student')).json.live.timer;
  assert.equal(reset.status, 'idle');
  assert.equal(reset.remainingMs, reset.durationMs);

  assert.equal((await dev('/api/student/timer', { op: 'explode' })).status, 400);
  assert.equal((await dev('/api/student/timer', {})).status, 400);
  mac.ws.close();
  ipad.ws.close();
});

test('a finished focus session is recorded and the timer moves to a break', async () => {
  const p = (await host('/api/student')).json;
  const profile = p.profiles.find((x: any) => x.id === p.active);
  await host(`/api/student/profiles/${profile.id}`, { ...profile, timer: { ...profile.timer, focusMin: 2, shortBreakMin: 1, autoStart: false } }, 'PUT');
  const before = (await host('/api/student/stats')).json.today.sessions;

  await host('/api/student/timer', { op: 'start' });
  await wait(2 * MINUTE + 300);
  const t = (await host('/api/student')).json.live.timer;
  assert.equal(t.phase, 'shortBreak');
  assert.equal(t.status, 'idle');
  assert.equal(t.completedFocus, 1);

  const s = (await host('/api/student/stats')).json;
  assert.equal(s.today.sessions, before + 1);
  assert.ok(s.today.focusMs >= 2 * MINUTE);
  assert.equal(s.days.length, 7);
  assert.ok(s.streak >= 1);

  // Skipping a break goes back to focus.
  await host('/api/student/timer', { op: 'skip' });
  assert.equal((await host('/api/student')).json.live.timer.phase, 'focus');
});

test('data and a paused timer survive a restart', async () => {
  const created = await host('/api/student/assignments', assignment({ title: 'Survives restart' }));
  await host('/api/student/timer', { op: 'start' });
  await wait(50);
  await host('/api/student/timer', { op: 'pause' });
  const pausedAt = (await host('/api/student')).json.live.timer.remainingMs;
  const active = (await host('/api/student')).json.active;

  await restartServer();

  const after = (await host('/api/student')).json;
  assert.equal(after.active, active);
  assert.equal(after.live.timer.status, 'paused');
  assert.equal(after.live.timer.remainingMs, pausedAt);
  assert.ok((await host('/api/student/assignments')).json.some((a: any) => a.id === created.json.id));
  assert.ok((await host('/api/student/stats')).json.today.sessions >= 1, 'history kept');
  await host('/api/student/timer', { op: 'reset' });
});

// ---------- assignments ----------

test('assignments can be added, completed, edited and deleted', async () => {
  const a = await dev('/api/student/assignments', assignment());
  assert.equal(a.status, 200);
  assert.equal(a.json.completedAt, null);

  const done = await dev(`/api/student/assignments/${a.json.id}`, { ...assignment(), done: true }, 'PUT');
  assert.ok(done.json.completedAt > 0);
  const undone = await dev(`/api/student/assignments/${a.json.id}`, { ...assignment(), done: false }, 'PUT');
  assert.equal(undone.json.completedAt, null);

  for (const bad of [assignment({ title: '' }), assignment({ priority: 'urgent' }), assignment({ dueAt: 'tomorrow' }), assignment({ remindMinutes: -5 }), assignment({ notes: 'x'.repeat(2001) })]) {
    assert.equal((await dev('/api/student/assignments', bad)).status, 400);
  }
  assert.equal((await dev('/api/student/assignments/missing', assignment(), 'PUT')).status, 404);
  assert.equal((await dev(`/api/student/assignments/${a.json.id}`, undefined, 'DELETE')).status, 200);
  assert.equal((await dev(`/api/student/assignments/${a.json.id}`, undefined, 'DELETE')).status, 404);
});

test('a reminder is sent once when it is due', async () => {
  const ipad = await socket(LAN, device);
  const soon = await host('/api/student/assignments', assignment({ title: 'Lab report', dueAt: Date.now() + 30 * 60_000, remindMinutes: 60 }));
  const later = await host('/api/student/assignments', assignment({ title: 'Thesis', dueAt: Date.now() + 10 * 86_400_000, remindMinutes: 60 }));
  await wait(600);
  const reminders = ipad.got.filter((m) => m.type === 'student-reminder');
  assert.deepEqual(reminders.map((m) => m.title), ['Lab report']);
  assert.ok(!reminders.some((m) => m.id === later.json.id));
  assert.equal(reminders[0].id, soon.json.id);
  ipad.ws.close();
});

// ---------- controllers ----------

test('controllers only run fixed commands', async () => {
  const next = await dev('/api/student/control', { target: 'pdf', op: 'next', app: 'Preview' });
  assert.equal(next.status, 200);
  assert.deepEqual(next.json.plan[0], ['tell application "Preview" to activate', 'tell application "System Events" to tell process "Preview" to click menu item "Next Page" of menu 1 of menu bar item "Go" of menu bar 1']);
  assert.match(next.json.plan[1][1], /key code 121/, 'falls back to Page Down');

  const keynote = await dev('/api/student/control', { target: 'presentation', op: 'next', app: 'Keynote' });
  assert.equal(keynote.json.plan[0][0], 'tell application "Keynote" to show next');
  const browser = await dev('/api/student/control', { target: 'presentation', op: 'previous', app: 'Browser' });
  assert.deepEqual(browser.json.plan, [['tell application "System Events" to key code 123']]);

  for (const bad of [
    { target: 'pdf', op: 'next', app: 'Terminal' },
    { target: 'pdf', op: 'next', app: 'Preview" to do shell script "rm -rf ~' },
    { target: 'pdf', op: 'do shell script', app: 'Preview' },
    { target: 'presentation', op: 'zoomIn', app: 'Keynote' },
    { target: 'shell', op: 'next', app: 'Preview' },
  ]) {
    assert.equal((await dev('/api/student/control', bad)).status, 400, JSON.stringify(bad));
  }
});

test('starting a presentation starts its timer', async () => {
  await dev('/api/student/control', { target: 'presentation', op: 'start', app: 'Keynote' });
  const started = (await host('/api/student')).json.live.presentation;
  assert.ok(started.startedAt > 0);
  await dev('/api/student/control', { target: 'presentation', op: 'end', app: 'Keynote' });
  const ended = (await host('/api/student')).json.live.presentation;
  assert.equal(ended.startedAt, null);
  assert.ok(ended.elapsedMs >= 0);
  await dev('/api/student/presentation-timer', { op: 'reset' });
  assert.equal((await host('/api/student')).json.live.presentation.elapsedMs, 0);
  assert.equal((await dev('/api/student/presentation-timer', { op: 'rewind' })).status, 400);
});

test('integrations report what is available without failing', async () => {
  const list = (await dev('/api/student/integrations')).json;
  assert.deepEqual(list.map((i: any) => i.id), ['pdf', 'presentation', 'notifications']);
  for (const i of list) {
    assert.ok(['available', 'partial', 'unavailable'].includes(i.status));
    assert.ok(i.permissions.length > 0 && i.actions.length > 0 && i.targets.length > 0);
  }
  // Preview and browser slides need no extra app, so they are always available on a Mac.
  if (process.platform === 'darwin') {
    assert.ok(list[0].targets.find((t: any) => t.name === 'Preview').available);
    assert.ok(list[1].targets.find((t: any) => t.name === 'Browser').available);
  }
});

test('the existing deck still works alongside Student Mode', async () => {
  const r = await host('/api/profiles');
  assert.equal(r.status, 200);
  assert.ok(r.json.profiles.length >= 1);
});
