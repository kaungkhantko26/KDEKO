// The study timer. The Mac holds the one true state and pushes it to every device, so phones,
// tablets and the Mac window always agree. State is saved so a restart doesn't lose a session.
import type { PresentationTimer, TimerPhase, TimerSettings, TimerState } from '../../../shared/student.ts';
import { getSetting, log, setSetting } from '../db.ts';
import { notify } from './native.ts';
import { activeStudentProfile, recordSession } from './store.ts';

/** Length of one "minute". Tests shorten it; never set in normal use. */
const MINUTE = Number(process.env.KDEKO_STUDENT_MINUTE_MS) || 60_000;
/** Partial focus shorter than this isn't worth recording. */
const MIN_RECORD = MINUTE;

const minutes = (s: TimerSettings, phase: TimerPhase) =>
  ({ focus: s.focusMin, shortBreak: s.shortBreakMin, longBreak: s.longBreakMin })[phase] * MINUTE;

const LABEL: Record<TimerPhase, string> = { focus: 'Focus', shortBreak: 'Short break', longBreak: 'Long break' };

type Saved = { state: TimerState; startedAt: number | null };

let listeners: (() => void)[] = [];
export const onTimerChange = (fn: () => void) => listeners.push(fn);
const changed = () => {
  setSetting('studentTimer', { state, startedAt } satisfies Saved);
  for (const fn of listeners) fn();
};

const settings = () => activeStudentProfile().timer;

function fresh(phase: TimerPhase = 'focus', completedFocus = 0): TimerState {
  const d = minutes(settings(), phase);
  return { phase, status: 'idle', endsAt: null, remainingMs: d, durationMs: d, completedFocus, profileId: activeStudentProfile().id };
}

const saved = getSetting<Saved | null>('studentTimer', null);
let state: TimerState = saved?.state ?? fresh();
/** When the current focus session first started, for history. */
let startedAt: number | null = saved?.startedAt ?? null;
let tick: NodeJS.Timeout | null = null;

const elapsed = (now = Date.now()) => state.durationMs - remaining(now);
function remaining(now = Date.now()) {
  return state.status === 'running' && state.endsAt ? Math.max(0, state.endsAt - now) : state.remainingMs;
}

function schedule() {
  if (tick) clearTimeout(tick);
  tick = null;
  if (state.status === 'running' && state.endsAt) tick = setTimeout(complete, Math.max(0, state.endsAt - Date.now()));
}

function recordFocus(completed: boolean, now = Date.now()) {
  if (state.phase !== 'focus') return;
  const ms = completed ? state.durationMs : elapsed(now);
  if (completed || ms >= MIN_RECORD) recordSession(state.profileId, startedAt ?? now - ms, ms, completed);
}

function nextPhase(completedFocus: number, from: TimerPhase): TimerPhase {
  if (from !== 'focus') return 'focus';
  return completedFocus > 0 && completedFocus % settings().longEvery === 0 ? 'longBreak' : 'shortBreak';
}

/** The running session reached zero. */
function complete({ fromRestart = false } = {}) {
  const s = settings();
  const ended = state.phase;
  recordFocus(true);
  const done = ended === 'focus' ? state.completedFocus + 1 : ended === 'longBreak' ? 0 : state.completedFocus;
  const phase = nextPhase(done, ended);
  state = fresh(phase, done);
  startedAt = null;
  if (s.autoStart && !fromRestart) start();
  else changed();
  if (s.notify && !fromRestart) {
    void notify(ended === 'focus' ? 'Focus session done' : 'Break over', ended === 'focus' ? `Time for a ${LABEL[phase].toLowerCase()}.` : 'Ready for the next focus session?');
  }
  log('info', 'student', `${LABEL[ended]} finished`);
}

function start(now = Date.now()) {
  if (state.status === 'running') return;
  if (state.phase === 'focus' && startedAt === null) startedAt = now;
  state = { ...state, status: 'running', endsAt: now + state.remainingMs };
  schedule();
  changed();
}

export function timerOp(op: 'start' | 'pause' | 'resume' | 'reset' | 'skip', now = Date.now()) {
  switch (op) {
    case 'start':
    case 'resume':
      start(now);
      break;
    case 'pause':
      if (state.status !== 'running') return;
      state = { ...state, status: 'paused', remainingMs: remaining(now), endsAt: null };
      schedule();
      changed();
      break;
    case 'reset':
      recordFocus(false, now);
      state = fresh(state.phase, state.completedFocus);
      startedAt = null;
      schedule();
      changed();
      break;
    case 'skip': {
      recordFocus(false, now);
      const done = state.phase === 'longBreak' ? 0 : state.completedFocus;
      state = fresh(nextPhase(done, state.phase), done);
      startedAt = null;
      schedule();
      changed();
      break;
    }
  }
}

/** The active profile or its timer settings changed: an idle timer picks up the new durations. */
export function timerSettingsChanged() {
  const profileId = activeStudentProfile().id;
  if (state.status === 'idle') {
    state = fresh(state.phase, profileId === state.profileId ? state.completedFocus : 0);
    changed();
  } else if (state.profileId !== profileId) {
    state = { ...state, profileId };
    changed();
  }
}

export const timerState = (): TimerState => ({ ...state, remainingMs: remaining() });

// After a restart: a session that ended while KDEKO was closed counts as completed, without auto-starting the next.
if (state.status === 'running' && state.endsAt && state.endsAt <= Date.now()) complete({ fromRestart: true });
else schedule();

// ---------- presentation timer ----------
let presentation: PresentationTimer = { startedAt: null, elapsedMs: 0 };
export function presentationOp(op: 'start' | 'stop' | 'reset', now = Date.now()) {
  if (op === 'start' && presentation.startedAt === null) presentation = { ...presentation, startedAt: now };
  if (op === 'stop' && presentation.startedAt !== null) presentation = { startedAt: null, elapsedMs: presentation.elapsedMs + now - presentation.startedAt };
  if (op === 'reset') presentation = { startedAt: op === 'reset' && presentation.startedAt !== null ? now : null, elapsedMs: 0 };
  for (const fn of listeners) fn();
}
export const presentationState = () => presentation;
