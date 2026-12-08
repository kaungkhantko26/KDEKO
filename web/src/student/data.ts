import { useCallback, useEffect, useState } from 'react';
import type { AcademicProfile, Assignment, IntegrationInfo, StudyStats, Template } from '../../../shared/student.ts';
import { api } from '../api.ts';
import { onServer, useStore } from '../store.ts';

export type StudentData = {
  profiles: AcademicProfile[];
  active: string;
  templates: Template[];
};

/** Loads Student Mode data and refreshes whenever another device changes it. */
export function useStudent() {
  const notify = useStore((s) => s.notify);
  const [data, setData] = useState<StudentData | null>(null);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [stats, setStats] = useState<StudyStats | null>(null);

  const loadProfiles = useCallback(() => api<StudentData>('/api/student').then(setData).catch((e) => notify((e as Error).message, 'error')), []);
  const loadAssignments = useCallback(() => api<Assignment[]>('/api/student/assignments').then(setAssignments).catch(() => {}), []);
  const loadStats = useCallback(() => api<StudyStats>('/api/student/stats').then(setStats).catch(() => {}), []);

  useEffect(() => {
    loadProfiles();
    loadAssignments();
    loadStats();
    const off = onServer('student-changed', (m) => {
      const what = (m as { what: string }).what;
      if (what === 'profiles') loadProfiles();
      if (what === 'assignments') loadAssignments();
      if (what === 'stats') loadStats();
    });
    // After a reconnect, catch up on anything missed.
    const offHello = onServer('hello', () => {
      loadProfiles();
      loadAssignments();
      loadStats();
    });
    return () => {
      off();
      offHello();
    };
  }, []);

  const profile = data?.profiles.find((p) => p.id === data.active) ?? data?.profiles[0] ?? null;
  return { data, profile, assignments, stats, reload: loadProfiles, reloadAssignments: loadAssignments };
}

/** Calls the API and shows any error as a toast. Resolves to undefined on failure. */
export async function call<T>(path: string, body?: unknown, method?: string): Promise<T | undefined> {
  try {
    return await api<T>(path, { body: body ?? {}, method });
  } catch (e) {
    useStore.getState().notify((e as Error).message, 'error');
    return undefined;
  }
}

export const saveProfile = (p: AcademicProfile) => call<AcademicProfile>(`/api/student/profiles/${p.id}`, p, 'PUT');

export function useIntegrations() {
  const [list, setList] = useState<IntegrationInfo[] | null>(null);
  useEffect(() => {
    api<IntegrationInfo[]>('/api/student/integrations').then(setList).catch(() => setList([]));
  }, []);
  return list;
}

/** Re-renders every `ms` milliseconds. */
export function useNow(ms = 250) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

export const duration = (ms: number) => {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim();
};

/** "in 3 days", "in 5 h", "2 h overdue". */
export function timeLeft(dueAt: number, now: number) {
  const d = dueAt - now;
  const abs = Math.abs(d);
  const unit = abs >= 2 * 86_400_000 ? `${Math.round(abs / 86_400_000)} days` : abs >= 3_600_000 ? `${Math.round(abs / 3_600_000)} h` : `${Math.max(1, Math.round(abs / 60_000))} min`;
  return d >= 0 ? `in ${unit}` : `${unit} overdue`;
}
