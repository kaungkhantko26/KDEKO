// Native macOS actions for the PDF and presentation controllers. Every script is built from fixed,
// validated values (enums); nothing from a request is interpolated into AppleScript except app
// names from a fixed list.
import type { Control, PDF_OPS, PdfApp, PresentationApp } from '../../../shared/student.ts';

type PdfOp = (typeof PDF_OPS)[number];
import { keysScript } from '../actions.ts';
import { osa, q } from '../proc.ts';

/** Alternatives, tried in order until one works. Each alternative is a list of scripts run in sequence. */
export type Plan = string[][];

const activate = (app: string) => `tell application ${q(app)} to activate`;
const menu = (proc: string, menuName: string, item: string) =>
  `tell application "System Events" to tell process ${q(proc)} to click menu item ${q(item)} of menu 1 of menu bar item ${q(menuName)} of menu bar 1`;
const key = (combo: string) => keysScript(combo);
const repeat = (combo: string, n: number) => Array.from({ length: n }, () => key(combo));

/** Keys that work in most PDF viewers. `Browser` sends them to whatever app is in front. */
const genericPdf: Record<PdfOp, string[]> = {
  next: [key('pagedown')],
  previous: [key('pageup')],
  zoomIn: [key('cmd+=')],
  zoomOut: [key('cmd+-')],
  fullscreen: [key('ctrl+cmd+f')],
  scrollUp: repeat('up', 4),
  scrollDown: repeat('down', 4),
  first: [key('home')],
  last: [key('end')],
};

const PREVIEW_MENU: Partial<Record<PdfOp, [string, string]>> = {
  next: ['Go', 'Next Page'],
  previous: ['Go', 'Previous Page'],
  first: ['Go', 'First Page'],
  last: ['Go', 'Last Page'],
  zoomIn: ['View', 'Zoom In'],
  zoomOut: ['View', 'Zoom Out'],
};

export function pdfPlan(app: PdfApp, op: PdfOp): Plan {
  const keys = genericPdf[op];
  if (app === 'Browser') return [keys];
  const front = activate(app);
  if (app === 'Preview') {
    const m = PREVIEW_MENU[op];
    // Menu items are exact (one page, not one screen); keys are the fallback for non-English menus.
    return m ? [[front, menu('Preview', m[0], m[1])], [front, ...keys]] : [[front, ...keys]];
  }
  if (app === 'Adobe Acrobat') {
    const acro: Partial<Record<PdfOp, string[]>> = { next: [key('right')], previous: [key('left')], fullscreen: [key('cmd+l')] };
    return [[front, ...(acro[op] ?? keys)]];
  }
  return [[front, ...keys]];
}

export function presentationPlan(app: PresentationApp, op: 'start' | 'end' | 'next' | 'previous'): Plan {
  const fallbackKeys = { start: [key('cmd+return')], end: [key('escape')], next: [key('right')], previous: [key('left')] }[op];
  if (app === 'Browser') return [fallbackKeys];
  if (app === 'Keynote') {
    const k = 'tell application "Keynote"';
    const script = {
      start: `${k}\nactivate\nstart front document\nend tell`,
      end: `${k} to stop front document`,
      next: `${k} to show next`,
      previous: `${k} to show previous`,
    }[op];
    return [[script], [activate('Keynote'), ...fallbackKeys]];
  }
  const p = 'tell application "Microsoft PowerPoint"';
  const view = 'slide show view of slide show window 1';
  const script = {
    start: `${p}\nactivate\nrun slide show slide show settings of active presentation\nend tell`,
    end: `${p} to exit slide show ${view}`,
    next: `${p} to go to next slide ${view}`,
    previous: `${p} to go to previous slide ${view}`,
  }[op];
  return [[script], [activate('Microsoft PowerPoint'), ...fallbackKeys]];
}

export function planFor(c: Control): Plan {
  return c.target === 'pdf' ? pdfPlan(c.app, c.op) : presentationPlan(c.app, c.op);
}

/** Tests set KDEKO_NATIVE_DRY_RUN=1 so no keys are pressed on the machine running them. */
export const dryRun = () => process.env.KDEKO_NATIVE_DRY_RUN === '1';

export async function runPlan(plan: Plan): Promise<void> {
  if (dryRun()) return;
  let last: unknown;
  for (const alternative of plan) {
    try {
      for (const script of alternative) await osa(script);
      return;
    } catch (e) {
      last = e;
      // Permission problems won't be fixed by the fallback; report them straight away.
      if (/Privacy & Security/.test((e as Error).message)) throw e;
    }
  }
  const m = (last as Error)?.message ?? 'Failed';
  if (/-1728|Can’t get|Can't get|Invalid index|-1719/i.test(m)) throw new Error('Nothing to control: open a document or presentation first.');
  if (/-600|isn’t running|isn't running/i.test(m)) throw new Error('That app isn’t running.');
  throw new Error(m.split('\n')[0].slice(0, 200));
}

export async function notify(title: string, body: string): Promise<void> {
  if (dryRun() || process.env.KDEKO_NOTIFY === '0') return;
  await osa(`display notification ${q(body)} with title ${q(title)} sound name "Glass"`).catch(() => {});
}
