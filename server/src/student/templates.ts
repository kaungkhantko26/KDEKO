// Academic profile templates. Each is plain data: adding a discipline means adding an entry here.
import type { Template, TimerSettings } from '../../../shared/student.ts';

const pomodoro: TimerSettings = { focusMin: 25, shortBreakMin: 5, longBreakMin: 15, longEvery: 4, autoStart: false, notify: true };
const scholar = { id: 'scholar', label: 'Google Scholar', url: 'https://scholar.google.com/' };

export const TEMPLATES: Template[] = [
  {
    id: 'general',
    name: 'General Student',
    description: 'Timer, assignments, PDF and presentation controls for any course.',
    defaults: {
      color: 'blue',
      widgets: ['timer', 'assignments', 'stats', 'pdf', 'presentation', 'resources'],
      timer: pomodoro,
      pdfApp: 'Preview',
      presentationApp: 'Keynote',
      resources: [scholar],
      materials: [],
    },
  },
  {
    id: 'medical',
    name: 'Medical Student',
    description: 'Longer focus blocks for lectures and reading, with PubMed and medical references.',
    defaults: {
      color: 'red',
      widgets: ['timer', 'assignments', 'pdf', 'stats', 'resources', 'presentation'],
      timer: { ...pomodoro, focusMin: 50, shortBreakMin: 10, longBreakMin: 20, longEvery: 3 },
      pdfApp: 'Preview',
      presentationApp: 'Microsoft PowerPoint',
      resources: [
        { id: 'pubmed', label: 'PubMed', url: 'https://pubmed.ncbi.nlm.nih.gov/' },
        scholar,
        { id: 'medlineplus', label: 'MedlinePlus', url: 'https://medlineplus.gov/' },
        { id: 'bookshelf', label: 'NCBI Bookshelf', url: 'https://www.ncbi.nlm.nih.gov/books/' },
      ],
      materials: [],
    },
  },
  {
    id: 'cs',
    name: 'Computer Science Student',
    description: 'Deep-work timer, deadlines and documentation links for programming courses.',
    defaults: {
      color: 'green',
      widgets: ['timer', 'assignments', 'stats', 'resources', 'pdf', 'presentation'],
      timer: { ...pomodoro, focusMin: 45, shortBreakMin: 10, longBreakMin: 20 },
      pdfApp: 'Preview',
      presentationApp: 'Browser',
      resources: [
        { id: 'mdn', label: 'MDN Web Docs', url: 'https://developer.mozilla.org/' },
        { id: 'stackoverflow', label: 'Stack Overflow', url: 'https://stackoverflow.com/' },
        { id: 'github', label: 'GitHub', url: 'https://github.com/' },
        { id: 'arxiv', label: 'arXiv (CS)', url: 'https://arxiv.org/list/cs/recent' },
        scholar,
      ],
      materials: [],
    },
  },
  {
    id: 'custom',
    name: 'Custom Student',
    description: 'Start small and add only what you need.',
    defaults: {
      color: 'purple',
      widgets: ['timer', 'assignments'],
      timer: pomodoro,
      pdfApp: 'Preview',
      presentationApp: 'Keynote',
      resources: [],
      materials: [],
    },
  },
];

export const template = (id: string) => TEMPLATES.find((t) => t.id === id);
