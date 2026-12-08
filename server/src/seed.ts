import type { DeckButton, Profile } from '../../shared/schema.ts';

let n = 0;
const b = (label: string, icon: string, color: DeckButton['color'], action: DeckButton['action'], extra: Partial<DeckButton> = {}): DeckButton => ({
  id: `seed${++n}`,
  label,
  icon,
  color,
  size: 1,
  confirm: false,
  action,
  ...extra,
});

export function defaultProfiles(): Profile[] {
  n = 0;
  return [
    {
      id: 'development',
      name: 'Development',
      columns: 4,
      pages: [
        {
          id: 'main',
          name: 'Main',
          buttons: [
            b('VS Code', 'app:Visual Studio Code', 'blue', { type: 'app.open', app: 'Visual Studio Code' }),
            b('Terminal', 'app:Terminal', 'default', { type: 'app.open', app: 'Terminal' }),
            b('Safari', 'app:Safari', 'blue', { type: 'app.open', app: 'Safari' }),
            b('GitHub', 'Github', 'gray', { type: 'url.open', url: 'https://github.com' }),
            b('Disk space', 'HardDrive', 'orange', { type: 'shell', command: "df -h / | awk 'NR==2 {print $4 \" free of \" $2}'" }, { confirm: true }),
            b('Screenshot', 'Camera', 'purple', { type: 'keys', combo: 'cmd+shift+4' }),
            b('Mission Control', 'LayoutGrid', 'gray', { type: 'keys', combo: 'ctrl+up' }),
            b('Lock', 'Lock', 'red', { type: 'system', op: 'lock' }, { confirm: true }),
          ],
        },
        {
          id: 'media',
          name: 'Media',
          buttons: [
            b('Now Playing', 'Music', 'default', { type: 'nowplaying' }, { size: 2 }),
            b('Music', 'app:Music', 'red', { type: 'app.open', app: 'Music' }),
            b('Previous', 'SkipBack', 'default', { type: 'media', op: 'previous' }),
            b('Play / Pause', 'Play', 'green', { type: 'media', op: 'playpause' }),
            b('Next', 'SkipForward', 'default', { type: 'media', op: 'next' }),
            b('Mute', 'VolumeX', 'red', { type: 'volume', op: 'toggle' }),
            b('Volume down', 'Volume1', 'gray', { type: 'volume', op: 'down' }),
            b('Volume up', 'Volume2', 'gray', { type: 'volume', op: 'up' }),
            b('Brighter', 'SunMedium', 'yellow', { type: 'brightness', op: 'up' }),
            b('Dimmer', 'SunDim', 'yellow', { type: 'brightness', op: 'down' }),
          ],
        },
      ],
    },
    {
      id: 'productivity',
      name: 'Productivity',
      columns: 3,
      pages: [
        {
          id: 'main',
          name: 'Main',
          buttons: [
            b('Calendar', 'app:Calendar', 'red', { type: 'app.open', app: 'Calendar' }),
            b('Notes', 'app:Notes', 'yellow', { type: 'app.open', app: 'Notes' }),
            b('Mail', 'app:Mail', 'blue', { type: 'app.open', app: 'Mail' }),
            b('Downloads', 'FolderDown', 'brown', { type: 'path.open', path: '~/Downloads' }),
            b('Display sleep', 'MonitorOff', 'gray', { type: 'system', op: 'displaysleep' }),
            b('Sleep', 'Moon', 'purple', { type: 'system', op: 'sleep' }, { confirm: true }),
          ],
        },
      ],
    },
  ];
}
