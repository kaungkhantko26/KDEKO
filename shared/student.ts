// Student Mode: academic profiles, study timer, assignments and document/presentation controllers.
// Shared by the server (validation) and the web app (types).
import { z } from 'zod';
import { COLORS } from './schema.ts';

const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .url()
  .refine((u) => /^https?:\/\//i.test(u), 'Only http(s) links are allowed');

/** Widgets a profile can show, in order. New widget types need a component in web/src/student. */
export const WIDGETS = ['timer', 'stats', 'assignments', 'pdf', 'presentation', 'resources'] as const;
export type Widget = (typeof WIDGETS)[number];

export const PDF_APPS = ['Preview', 'Adobe Acrobat', 'Skim', 'PDF Expert', 'Browser'] as const;
export type PdfApp = (typeof PDF_APPS)[number];
export const PRESENTATION_APPS = ['Keynote', 'Microsoft PowerPoint', 'Browser'] as const;
export type PresentationApp = (typeof PRESENTATION_APPS)[number];

export const TimerSettingsSchema = z.object({
  focusMin: z.number().int().min(1).max(180),
  shortBreakMin: z.number().int().min(1).max(60),
  longBreakMin: z.number().int().min(1).max(120),
  /** A long break after this many focus sessions. */
  longEvery: z.number().int().min(2).max(12),
  /** Start the next session automatically when one ends. */
  autoStart: z.boolean(),
  /** Mac notification with a sound when a session ends. */
  notify: z.boolean(),
});
export type TimerSettings = z.infer<typeof TimerSettingsSchema>;

export const ResourceSchema = z.object({ id, label: z.string().trim().min(1).max(60), url: httpUrl });
export type Resource = z.infer<typeof ResourceSchema>;

/** A local file or folder of study material. Only the Mac may add or change these (like file-path buttons). */
export const MaterialSchema = z.object({ id, label: z.string().trim().min(1).max(60), path: z.string().trim().min(1).max(1000) });
export type Material = z.infer<typeof MaterialSchema>;

export const AcademicProfileSchema = z.object({
  id,
  name: z.string().trim().min(1).max(60),
  /** Template it was created from (general, medical, cs, custom, or a future discipline). */
  template: z.string().min(1).max(40).regex(/^[a-z0-9-]+$/),
  color: z.enum(COLORS),
  widgets: z.array(z.enum(WIDGETS)).max(WIDGETS.length).refine((w) => new Set(w).size === w.length, 'Each widget once'),
  timer: TimerSettingsSchema,
  pdfApp: z.enum(PDF_APPS),
  presentationApp: z.enum(PRESENTATION_APPS),
  resources: z.array(ResourceSchema).max(50),
  materials: z.array(MaterialSchema).max(50),
});
export type AcademicProfile = z.infer<typeof AcademicProfileSchema>;

export type Template = {
  id: string;
  name: string;
  description: string;
  defaults: Omit<AcademicProfile, 'id' | 'name' | 'template'>;
};

// ---------- assignments ----------
export const PRIORITIES = ['low', 'medium', 'high'] as const;
export const AssignmentInputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  subject: z.string().trim().max(60),
  priority: z.enum(PRIORITIES),
  /** Due date and time, ms since epoch. */
  dueAt: z.number().int().min(0).max(8.64e15),
  notes: z.string().max(2000),
  done: z.boolean(),
  /** Remind this many minutes before the deadline; 0 = no reminder. Up to 2 weeks. */
  remindMinutes: z.number().int().min(0).max(20_160),
});
export type AssignmentInput = z.infer<typeof AssignmentInputSchema>;
export type Assignment = AssignmentInput & { id: string; createdAt: number; completedAt: number | null };

// ---------- timer ----------
export type TimerPhase = 'focus' | 'shortBreak' | 'longBreak';
export type TimerState = {
  phase: TimerPhase;
  status: 'idle' | 'running' | 'paused';
  /** When the running session ends (server clock). */
  endsAt: number | null;
  /** Left in the current session; authoritative while paused or idle. */
  remainingMs: number;
  durationMs: number;
  /** Focus sessions completed in this cycle. */
  completedFocus: number;
  profileId: string | null;
};
export const TimerOpSchema = z.object({ op: z.enum(['start', 'pause', 'resume', 'reset', 'skip']) });

export type StudyStats = {
  today: { focusMs: number; sessions: number };
  week: { focusMs: number; sessions: number };
  /** Last 7 days, oldest first, local dates (YYYY-MM-DD). */
  days: { date: string; focusMs: number }[];
  /** Consecutive days with any focus time, ending today or yesterday. */
  streak: number;
  recent: { profileId: string | null; startedAt: number; durationMs: number; completed: boolean }[];
};

// ---------- controllers ----------
export const PDF_OPS = ['next', 'previous', 'zoomIn', 'zoomOut', 'fullscreen', 'scrollUp', 'scrollDown', 'first', 'last'] as const;
export const PRESENTATION_OPS = ['start', 'end', 'next', 'previous'] as const;
export const ControlSchema = z.discriminatedUnion('target', [
  z.object({ target: z.literal('pdf'), op: z.enum(PDF_OPS), app: z.enum(PDF_APPS) }),
  z.object({ target: z.literal('presentation'), op: z.enum(PRESENTATION_OPS), app: z.enum(PRESENTATION_APPS) }),
]);
export type Control = z.infer<typeof ControlSchema>;

export const PresentationTimerSchema = z.object({ op: z.enum(['start', 'stop', 'reset']) });
export type PresentationTimer = { startedAt: number | null; elapsedMs: number };

export type IntegrationInfo = {
  id: string;
  name: string;
  description: string;
  platforms: string[];
  permissions: string[];
  actions: string[];
  /** Apps or services it works with, and whether each was found. */
  targets: { name: string; available: boolean }[];
  status: 'available' | 'partial' | 'unavailable';
  detail: string;
};

/** Live state pushed to every connected device. `now` is the server clock, for offset correction. */
export type StudentLive = { timer: TimerState; presentation: PresentationTimer; now: number };
