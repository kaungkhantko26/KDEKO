// Integration registry. Each integration declares what it needs and can do, checks its own
// availability without throwing, and only runs actions from its fixed list.
import { PDF_APPS, PDF_OPS, PRESENTATION_APPS, PRESENTATION_OPS, type IntegrationInfo } from '../../../shared/student.ts';
import { installedApps } from '../apps.ts';

export type Integration = {
  id: string;
  name: string;
  description: string;
  platforms: ('macos')[];
  permissions: string[];
  actions: readonly string[];
  /** Apps it works with. `null` means always available (built into macOS or any browser). */
  apps: { name: string; bundle: string | null }[];
};

const INTEGRATIONS: Integration[] = [
  {
    id: 'pdf',
    name: 'PDF and documents',
    description: 'Turn pages, zoom, scroll and go full screen in the PDF app on your Mac, and open your study materials.',
    platforms: ['macos'],
    permissions: ['Accessibility (to press keys and use menus)'],
    actions: PDF_OPS,
    apps: PDF_APPS.map((name) => ({ name, bundle: name === 'Browser' || name === 'Preview' ? null : name })),
  },
  {
    id: 'presentation',
    name: 'Presentations',
    description: 'Start and end slide shows, move between slides, and time your talk.',
    platforms: ['macos'],
    permissions: ['Automation for Keynote or PowerPoint', 'Accessibility (browser slides)'],
    actions: PRESENTATION_OPS,
    apps: PRESENTATION_APPS.map((name) => ({ name, bundle: name === 'Browser' ? null : name })),
  },
  {
    id: 'notifications',
    name: 'Mac notifications',
    description: 'Alerts when a study session ends and before deadlines.',
    platforms: ['macos'],
    permissions: ['Notifications'],
    actions: ['notify'],
    apps: [{ name: 'Notification Center', bundle: null }],
  },
];

export function integrationInfo(): IntegrationInfo[] {
  let installed: Set<string>;
  try {
    installed = new Set(installedApps().map((a) => a.name));
  } catch {
    installed = new Set();
  }
  const onMac = process.platform === 'darwin';
  return INTEGRATIONS.map((i) => {
    const targets = i.apps.map((a) => ({ name: a.name, available: onMac && (a.bundle === null || installed.has(a.bundle)) }));
    const found = targets.filter((t) => t.available).length;
    const status = !onMac || found === 0 ? 'unavailable' : found === targets.length ? 'available' : 'partial';
    const missing = targets.filter((t) => !t.available).map((t) => t.name);
    return {
      id: i.id,
      name: i.name,
      description: i.description,
      platforms: i.platforms,
      permissions: i.permissions,
      actions: [...i.actions],
      targets,
      status,
      detail: !onMac ? 'Needs macOS.' : missing.length ? `Not installed: ${missing.join(', ')}.` : 'Ready.',
    };
  });
}
