// Student Mode persistence: new tables in KDEKO's local SQLite database.
import { randomUUID } from 'node:crypto';
import { AcademicProfileSchema, type AcademicProfile, type Assignment, type AssignmentInput, type StudyStats } from '../../../shared/student.ts';
import { db, getSetting, setSetting } from '../db.ts';
import { TEMPLATES, template } from './templates.ts';

db.exec(`
  CREATE TABLE IF NOT EXISTS student_profiles (id TEXT PRIMARY KEY, position INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS study_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id TEXT,
    started_at INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    completed INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS study_sessions_started ON study_sessions (started_at);
  CREATE TABLE IF NOT EXISTS assignments (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    due_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    completed_at INTEGER,
    reminded INTEGER NOT NULL DEFAULT 0
  );
`);

// ---------- academic profiles ----------
export const studentProfiles = {
  list(): AcademicProfile[] {
    const rows = db.prepare('SELECT data FROM student_profiles ORDER BY position, rowid').all() as { data: string }[];
    // A row that no longer validates (e.g. edited by hand) is skipped rather than breaking the dashboard.
    return rows.flatMap((r) => {
      const p = AcademicProfileSchema.safeParse(JSON.parse(r.data));
      return p.success ? [p.data] : [];
    });
  },
  get(id: string): AcademicProfile | undefined {
    return studentProfiles.list().find((p) => p.id === id);
  },
  save(p: AcademicProfile) {
    const existing = db.prepare('SELECT 1 FROM student_profiles WHERE id = ?').get(p.id);
    if (existing) db.prepare('UPDATE student_profiles SET data = ? WHERE id = ?').run(JSON.stringify(p), p.id);
    else {
      const { next } = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM student_profiles').get() as { next: number };
      db.prepare('INSERT INTO student_profiles (id, position, data) VALUES (?, ?, ?)').run(p.id, next, JSON.stringify(p));
    }
  },
  remove: (id: string) => db.prepare('DELETE FROM student_profiles WHERE id = ?').run(id).changes > 0,
};

export function fromTemplate(templateId: string, name?: string): AcademicProfile {
  const t = template(templateId) ?? TEMPLATES[0];
  return structuredClone({ id: randomUUID(), name: name?.trim() || t.name, template: t.id, ...t.defaults });
}

export function activeStudentProfile(): AcademicProfile {
  const list = studentProfiles.list();
  return list.find((p) => p.id === getSetting('studentActiveProfile', '')) ?? list[0];
}

// The four starting profiles, created once.
if (!getSetting('studentSeeded', false)) {
  if (studentProfiles.list().length === 0) for (const t of TEMPLATES) studentProfiles.save(fromTemplate(t.id));
  setSetting('studentActiveProfile', studentProfiles.list()[0].id);
  setSetting('studentSeeded', true);
}

// ---------- study history ----------
export function recordSession(profileId: string | null, startedAt: number, durationMs: number, completed: boolean) {
  if (durationMs <= 0) return;
  db.prepare('INSERT INTO study_sessions (profile_id, started_at, duration_ms, completed) VALUES (?, ?, ?, ?)').run(profileId, startedAt, Math.round(durationMs), completed ? 1 : 0);
}

const localDate = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function stats(now = Date.now()): StudyStats {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const weekStart = startOfToday.getTime() - 6 * 86_400_000;
  const rows = db
    .prepare('SELECT profile_id, started_at, duration_ms, completed FROM study_sessions WHERE started_at >= ? ORDER BY started_at DESC')
    .all(startOfToday.getTime() - 400 * 86_400_000) as { profile_id: string | null; started_at: number; duration_ms: number; completed: number }[];

  const byDay = new Map<string, number>();
  for (const r of rows) byDay.set(localDate(r.started_at), (byDay.get(localDate(r.started_at)) ?? 0) + r.duration_ms);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = localDate(weekStart + i * 86_400_000 + 12 * 3_600_000); // noon avoids DST edges
    return { date, focusMs: byDay.get(date) ?? 0 };
  });
  const sum = (from: number) => {
    const r = rows.filter((x) => x.started_at >= from);
    return { focusMs: r.reduce((a, x) => a + x.duration_ms, 0), sessions: r.filter((x) => x.completed).length };
  };
  // Streak: consecutive days with study, ending today (or yesterday if nothing yet today).
  let streak = 0;
  const day = new Date(startOfToday);
  if (!byDay.get(localDate(day.getTime()))) day.setDate(day.getDate() - 1);
  while (byDay.get(localDate(day.getTime()))) {
    streak++;
    day.setDate(day.getDate() - 1);
  }
  return {
    today: sum(startOfToday.getTime()),
    week: sum(weekStart),
    days,
    streak,
    recent: rows.slice(0, 10).map((r) => ({ profileId: r.profile_id, startedAt: r.started_at, durationMs: r.duration_ms, completed: !!r.completed })),
  };
}

// ---------- assignments ----------
type Row = { id: string; data: string; created_at: number; completed_at: number | null };
const toAssignment = (r: Row): Assignment => ({ ...(JSON.parse(r.data) as AssignmentInput), id: r.id, createdAt: r.created_at, completedAt: r.completed_at });

export const assignments = {
  list: (): Assignment[] =>
    (db.prepare('SELECT id, data, created_at, completed_at FROM assignments ORDER BY due_at').all() as Row[]).map(toAssignment),
  get(id: string): Assignment | undefined {
    const r = db.prepare('SELECT id, data, created_at, completed_at FROM assignments WHERE id = ?').get(id) as Row | undefined;
    return r && toAssignment(r);
  },
  create(a: AssignmentInput): Assignment {
    const id = randomUUID();
    const now = Date.now();
    db.prepare('INSERT INTO assignments (id, data, due_at, created_at, completed_at) VALUES (?, ?, ?, ?, ?)').run(id, JSON.stringify(a), a.dueAt, now, a.done ? now : null);
    return assignments.get(id)!;
  },
  update(id: string, a: AssignmentInput): Assignment | undefined {
    const old = assignments.get(id);
    if (!old) return;
    const completedAt = a.done ? (old.completedAt ?? Date.now()) : null;
    // A new deadline or reminder time gets a fresh reminder.
    const resetReminder = old.dueAt !== a.dueAt || old.remindMinutes !== a.remindMinutes;
    db.prepare(`UPDATE assignments SET data = ?, due_at = ?, completed_at = ?${resetReminder ? ', reminded = 0' : ''} WHERE id = ?`).run(JSON.stringify(a), a.dueAt, completedAt, id);
    return assignments.get(id);
  },
  remove: (id: string) => db.prepare('DELETE FROM assignments WHERE id = ?').run(id).changes > 0,
  /** Assignments whose reminder time has come and that haven't been reminded yet; marks them reminded. */
  takeDueReminders(now = Date.now()): Assignment[] {
    const due = (db.prepare('SELECT id, data, created_at, completed_at FROM assignments WHERE reminded = 0 AND completed_at IS NULL').all() as Row[])
      .map(toAssignment)
      .filter((a) => a.remindMinutes > 0 && a.dueAt - a.remindMinutes * 60_000 <= now && a.dueAt > now - 60 * 60_000);
    for (const a of due) db.prepare('UPDATE assignments SET reminded = 1 WHERE id = ?').run(a.id);
    return due;
  },
};
