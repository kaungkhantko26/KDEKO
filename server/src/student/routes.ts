// /api/student/*: behind KDEKO's network guard and pairing, like every other route.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ServerMessage, Session } from '../../../shared/schema.ts';
import { AcademicProfileSchema, AssignmentInputSchema, ControlSchema, PresentationTimerSchema, TimerOpSchema, type StudentLive } from '../../../shared/student.ts';
import { rateLimit } from '../auth.ts';
import { log, setSetting } from '../db.ts';
import { expandHome, run } from '../proc.ts';
import { integrationInfo } from './integrations.ts';
import { dryRun, notify, planFor, runPlan } from './native.ts';
import { activeStudentProfile, assignments, fromTemplate, stats, studentProfiles } from './store.ts';
import { TEMPLATES, template } from './templates.ts';
import { onTimerChange, presentationOp, presentationState, timerOp, timerSettingsChanged, timerState } from './timer.ts';

type Deps = {
  requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
  parse: <T>(schema: z.ZodType<T>, data: unknown, reply: FastifyReply) => T | undefined;
  broadcast: (msg: ServerMessage) => void;
  who: (s: Session) => string;
  actor: (s: Session) => string;
};

export const studentLive = (): StudentLive => ({ timer: timerState(), presentation: presentationState(), now: Date.now() });

export function registerStudent(app: FastifyInstance, { requireAuth, parse, broadcast, who, actor }: Deps) {
  const auth = { preHandler: requireAuth };
  const pushLive = () => broadcast({ type: 'student', live: studentLive() });
  const changed = (what: 'profiles' | 'assignments' | 'stats') => broadcast({ type: 'student-changed', what });
  onTimerChange(() => {
    pushLive();
    changed('stats');
  });

  // Deadline reminders, checked every 30 s while KDEKO runs.
  setInterval(() => {
    for (const a of assignments.takeDueReminders()) {
      const mins = Math.max(0, Math.round((a.dueAt - Date.now()) / 60_000));
      const when = mins >= 120 ? `in ${Math.round(mins / 60)} hours` : mins > 0 ? `in ${mins} min` : 'now';
      void notify(`Due ${when}: ${a.title}`, a.subject || 'Assignment');
      broadcast({ type: 'student-reminder', id: a.id, title: a.title, dueAt: a.dueAt });
    }
  }, Number(process.env.KDEKO_REMINDER_INTERVAL_MS) || 30_000).unref();

  // ---------- profiles ----------
  app.get('/api/student', auth, async () => ({
    profiles: studentProfiles.list(),
    active: activeStudentProfile().id,
    templates: TEMPLATES,
    live: studentLive(),
  }));

  /** Study materials are local file paths: only the Mac may add or change them (same rule as file-path buttons). */
  const materialsAllowed = (req: FastifyRequest, next: z.infer<typeof AcademicProfileSchema>, prev: z.infer<typeof AcademicProfileSchema> | undefined) =>
    req.session.role === 'host' || JSON.stringify(next.materials) === JSON.stringify(prev?.materials ?? []);

  app.post('/api/student/profiles', auth, async (req, reply) => {
    const body = parse(z.object({ template: z.string().max(40).optional(), duplicateOf: z.string().max(64).optional(), name: z.string().trim().max(60).optional() }), req.body, reply);
    if (!body) return;
    let p;
    if (body.duplicateOf) {
      const src = studentProfiles.get(body.duplicateOf);
      if (!src) return reply.code(404).send({ error: 'Unknown profile' });
      p = { ...structuredClone(src), id: randomUUID(), name: body.name || `${src.name} copy`.slice(0, 60) };
    } else {
      if (body.template && !template(body.template)) return reply.code(400).send({ error: 'Unknown template' });
      p = fromTemplate(body.template ?? 'custom', body.name);
    }
    if (studentProfiles.list().length >= 50) return reply.code(400).send({ error: 'Up to 50 profiles' });
    studentProfiles.save(p);
    log('info', 'student', `Profile "${p.name}" created by ${who(req.session)}`);
    changed('profiles');
    return p;
  });

  app.put('/api/student/profiles/:id', auth, async (req, reply) => {
    const p = parse(AcademicProfileSchema, req.body, reply);
    if (!p) return;
    if (p.id !== (req.params as { id: string }).id) return reply.code(400).send({ error: 'id mismatch' });
    const prev = studentProfiles.get(p.id);
    if (!prev) return reply.code(404).send({ error: 'Unknown profile' });
    if (!materialsAllowed(req, p, prev)) return reply.code(403).send({ error: 'Study materials (files on the Mac) can only be added or changed on the Mac.' });
    studentProfiles.save(p);
    if (p.id === activeStudentProfile().id) timerSettingsChanged();
    changed('profiles');
    return p;
  });

  app.delete('/api/student/profiles/:id', auth, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (studentProfiles.list().length <= 1) return reply.code(400).send({ error: 'Keep at least one profile' });
    const wasActive = activeStudentProfile().id === id;
    if (!studentProfiles.remove(id)) return reply.code(404).send({ error: 'Unknown profile' });
    if (wasActive) {
      setSetting('studentActiveProfile', studentProfiles.list()[0].id);
      timerSettingsChanged();
    }
    log('info', 'student', `Profile deleted by ${who(req.session)}`);
    changed('profiles');
    return { ok: true };
  });

  app.put('/api/student/active', auth, async (req, reply) => {
    const body = parse(z.object({ id: z.string().max(64) }), req.body, reply);
    if (!body) return;
    if (!studentProfiles.get(body.id)) return reply.code(404).send({ error: 'Unknown profile' });
    setSetting('studentActiveProfile', body.id);
    timerSettingsChanged();
    changed('profiles');
    return { ok: true };
  });

  // ---------- timer & stats ----------
  app.post('/api/student/timer', auth, async (req, reply) => {
    const body = parse(TimerOpSchema, req.body, reply);
    if (!body) return;
    if (!rateLimit(`timer:${actor(req.session)}`, 30, 10_000)) return reply.code(429).send({ error: 'Too many requests' });
    timerOp(body.op);
    return studentLive();
  });

  app.get('/api/student/stats', auth, async () => stats());

  app.post('/api/student/presentation-timer', auth, async (req, reply) => {
    const body = parse(PresentationTimerSchema, req.body, reply);
    if (!body) return;
    presentationOp(body.op);
    return studentLive();
  });

  // ---------- assignments ----------
  app.get('/api/student/assignments', auth, async () => assignments.list());

  app.post('/api/student/assignments', auth, async (req, reply) => {
    const a = parse(AssignmentInputSchema, req.body, reply);
    if (!a) return;
    if (assignments.list().length >= 1000) return reply.code(400).send({ error: 'Up to 1000 assignments' });
    const created = assignments.create(a);
    changed('assignments');
    return created;
  });

  app.put('/api/student/assignments/:id', auth, async (req, reply) => {
    const a = parse(AssignmentInputSchema, req.body, reply);
    if (!a) return;
    const updated = assignments.update((req.params as { id: string }).id, a);
    if (!updated) return reply.code(404).send({ error: 'Unknown assignment' });
    changed('assignments');
    return updated;
  });

  app.delete('/api/student/assignments/:id', auth, async (req, reply) => {
    if (!assignments.remove((req.params as { id: string }).id)) return reply.code(404).send({ error: 'Unknown assignment' });
    changed('assignments');
    return { ok: true };
  });

  // ---------- controllers ----------
  app.post('/api/student/control', auth, async (req, reply) => {
    const c = parse(ControlSchema, req.body, reply);
    if (!c) return;
    if (!rateLimit(`control:${actor(req.session)}`, 40, 10_000)) return reply.code(429).send({ error: 'Too many requests' });
    const plan = planFor(c);
    try {
      await runPlan(plan);
    } catch (e) {
      return reply.code(502).send({ error: (e as Error).message });
    }
    if (c.target === 'presentation' && (c.op === 'start' || c.op === 'end')) presentationOp(c.op === 'start' ? 'start' : 'stop');
    return dryRun() ? { ok: true, plan } : { ok: true };
  });

  app.post('/api/student/profiles/:profileId/materials/:materialId/open', auth, async (req, reply) => {
    const { profileId, materialId } = req.params as { profileId: string; materialId: string };
    const m = studentProfiles.get(profileId)?.materials.find((x) => x.id === materialId);
    if (!m) return reply.code(404).send({ error: 'Unknown material' });
    const path = expandHome(m.path);
    if (!existsSync(path)) return reply.code(404).send({ error: `Not found on the Mac: ${m.path}` });
    if (!dryRun()) await run('open', [path]);
    return { ok: true };
  });

  app.post('/api/student/profiles/:profileId/resources/:resourceId/open', auth, async (req, reply) => {
    const { profileId, resourceId } = req.params as { profileId: string; resourceId: string };
    const r = studentProfiles.get(profileId)?.resources.find((x) => x.id === resourceId);
    if (!r) return reply.code(404).send({ error: 'Unknown link' });
    if (!dryRun()) await run('open', [r.url]); // validated as http(s) when saved
    return { ok: true };
  });

  app.get('/api/student/integrations', auth, async () => integrationInfo());
}

export const studentHello = (): ServerMessage => ({ type: 'student', live: studentLive() });
