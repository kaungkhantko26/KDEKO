import { Pause, Play, RotateCcw, SkipForward } from 'lucide-react';
import type { AcademicProfile, StudyStats, TimerPhase } from '../../../shared/student.ts';
import { useStore } from '../store.ts';
import { Button } from '../ui.tsx';
import { call, clock, duration, useNow } from './data.ts';

const PHASE: Record<TimerPhase, { label: string; color: string }> = {
  focus: { label: 'Focus', color: 'var(--c-red-fg)' },
  shortBreak: { label: 'Short break', color: 'var(--c-green-fg)' },
  longBreak: { label: 'Long break', color: 'var(--c-blue-fg)' },
};

/** The shared study timer. Every device shows the same session; the Mac keeps time. */
export function TimerWidget({ profile }: { profile: AcademicProfile }) {
  const live = useStore((s) => s.student);
  const offset = useStore((s) => s.studentOffset);
  const now = useNow(250) + offset;
  if (!live) return null;
  const t = live.timer;
  const left = t.status === 'running' && t.endsAt ? Math.max(0, t.endsAt - now) : t.remainingMs;
  const progress = t.durationMs ? 1 - left / t.durationMs : 0;
  const phase = PHASE[t.phase];
  const op = (o: string) => call('/api/student/timer', { op: o });

  return (
    <div>
      <div className="flex items-center gap-2 text-sm">
        <span className="h-2 w-2 rounded-full" style={{ background: phase.color }} />
        <span className="font-medium">{phase.label}</span>
        <span className="text-faint">
          · {t.phase === 'focus' ? `session ${(t.completedFocus % profile.timer.longEvery) + 1} of ${profile.timer.longEvery}` : `${t.completedFocus % profile.timer.longEvery || profile.timer.longEvery} of ${profile.timer.longEvery} done`}
        </span>
        {t.status === 'paused' && <span className="rounded bg-hover px-1.5 text-xs text-muted">Paused</span>}
      </div>
      <div className="my-3 text-[56px] leading-none font-semibold tabular-nums sm:text-[72px]" role="timer" aria-live="off" aria-label={`${phase.label}, ${clock(left)} left`}>
        {clock(left)}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-hover" aria-hidden>
        <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${Math.min(100, progress * 100)}%`, background: phase.color }} />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {t.status === 'running' ? (
          <Button className="h-11 min-w-[120px] px-4 text-[15px]" onClick={() => op('pause')}>
            <Pause size={16} /> Pause
          </Button>
        ) : (
          <Button variant="primary" className="h-11 min-w-[120px] px-4 text-[15px]" onClick={() => op(t.status === 'paused' ? 'resume' : 'start')}>
            <Play size={16} /> {t.status === 'paused' ? 'Resume' : 'Start'}
          </Button>
        )}
        <Button className="h-11 px-4" onClick={() => op('reset')} aria-label="Reset session" title="Reset this session">
          <RotateCcw size={16} /> Reset
        </Button>
        <Button className="h-11 px-4" onClick={() => op('skip')} aria-label="Skip to next session" title="Skip to the next session">
          <SkipForward size={16} /> Skip
        </Button>
      </div>
      <p className="mt-3 text-xs text-faint">
        {profile.timer.focusMin} min focus · {profile.timer.shortBreakMin} min break · {profile.timer.longBreakMin} min long break every {profile.timer.longEvery}
        {profile.timer.autoStart ? ' · starts the next session by itself' : ''}
      </p>
    </div>
  );
}

const weekday = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' });

export function StatsWidget({ stats }: { stats: StudyStats | null }) {
  if (!stats) return <p className="text-sm text-muted">Loading…</p>;
  const max = Math.max(...stats.days.map((d) => d.focusMs), 60_000);
  return (
    <div>
      <div className="grid grid-cols-3 gap-3">
        <Figure label="Today" value={duration(stats.today.focusMs)} sub={`${stats.today.sessions} session${stats.today.sessions === 1 ? '' : 's'}`} />
        <Figure label="Last 7 days" value={duration(stats.week.focusMs)} sub={`${stats.week.sessions} sessions`} />
        <Figure label="Streak" value={`${stats.streak} day${stats.streak === 1 ? '' : 's'}`} sub="in a row" />
      </div>
      <div className="mt-5 flex h-28 items-end gap-2" role="img" aria-label={`Study time per day: ${stats.days.map((d) => `${weekday(d.date)} ${duration(d.focusMs)}`).join(', ')}`}>
        {stats.days.map((d, i) => (
          <div key={d.date} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <div
              className="w-full max-w-[36px] rounded-t-[3px]"
              title={`${weekday(d.date)}: ${duration(d.focusMs)}`}
              style={{ height: `${Math.max(d.focusMs ? 4 : 2, (d.focusMs / max) * 100)}%`, background: i === 6 ? 'var(--accent)' : d.focusMs ? 'var(--c-gray-fg)' : 'var(--line-strong, var(--hover))' }}
            />
            <span className={`text-[11px] ${i === 6 ? 'font-medium text-fg' : 'text-faint'}`}>{weekday(d.date)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Figure({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div>
      <div className="text-xs text-muted">{label}</div>
      <div className="text-lg font-semibold tabular-nums sm:text-xl">{value}</div>
      <div className="text-xs text-faint">{sub}</div>
    </div>
  );
}
