// YouTube (and YouTube Music) playing in a browser tab, as a Now Playing source.
// Tab titles and URLs come from the browser's AppleScript dictionary. If the browser allows
// "JavaScript from Apple Events" (Safari: Develop menu; Chrome-based: View → Developer), KDEKO also
// reads play state, position and channel, and controls the video directly. Otherwise it falls back to
// the system media keys, which browsers route to the video that last played.
import type { NowPlaying } from '../../shared/schema.ts';
import { log } from './db.ts';
import { osa, q, run } from './proc.ts';

/** Browsers with an AppleScript dictionary that exposes tabs. `js` is how each runs JavaScript in a tab. */
const BROWSERS = [
  { app: 'Safari', proc: 'Safari', js: (code: string) => `do JavaScript ${q(code)} in t` },
  { app: 'Google Chrome', proc: 'Google Chrome', js: (code: string) => `execute t javascript ${q(code)}` },
  { app: 'Microsoft Edge', proc: 'Microsoft Edge', js: (code: string) => `execute t javascript ${q(code)}` },
  { app: 'Brave Browser', proc: 'Brave Browser', js: (code: string) => `execute t javascript ${q(code)}` },
  { app: 'Arc', proc: 'Arc', js: (code: string) => `execute t javascript ${q(code)}` },
] as const;
type Browser = (typeof BROWSERS)[number];

// No double quotes inside: the code goes into an AppleScript string.
const READ_JS = `(function(){var v=document.querySelector('video');if(!v)return '';var c=document.querySelector('#owner #channel-name a, ytd-video-owner-renderer #channel-name a, ytmusic-player-bar .byline a');return [v.paused?'paused':'playing',Math.round((v.duration||0)*1000),Math.round(v.currentTime*1000),Math.round(v.volume*100),(c&&c.textContent||'').trim()].join('|')})()`;

const isYouTube = `(URL of t contains "youtube.com/watch") or (URL of t contains "music.youtube.com/watch") or (URL of t contains "youtube.com/shorts/")`;

const running = (proc: string) =>
  run('pgrep', ['-x', proc], { timeout: 3000 }).then(
    () => true,
    () => false,
  );

/** The tab we're showing, so controls go to the same video. */
let current: { browser: Browser; url: string; js: boolean } | null = null;

function videoId(url: string) {
  return url.match(/[?&]v=([A-Za-z0-9_-]{6,20})/)?.[1] ?? url.match(/\/shorts\/([A-Za-z0-9_-]{6,20})/)?.[1] ?? null;
}

async function readBrowser(b: Browser): Promise<(NowPlaying & { url: string; js: boolean })[]> {
  const out = await osa(`set out to {}
tell application ${q(b.app)}
  repeat with w in windows
    -- Some windows (Settings, Downloads) have no tabs; skip them instead of failing the whole read.
    try
      repeat with t in tabs of w
        try
          if ${isYouTube} then
            set r to ""
            try
              set r to ${b.js(READ_JS)}
            end try
            set end of out to (URL of t) & tab & (name of t) & tab & r
          end if
        end try
      end repeat
    end try
  end repeat
end tell
set AppleScript's text item delimiters to linefeed
return out as text`.replace('(name of t)', b.app === 'Safari' ? '(name of t)' : '(title of t)'));
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [url, rawTitle = '', info = ''] = line.split('\t');
      const [state, dur, pos, vol, channel] = info.split('|');
      const js = info.includes('|');
      const id = videoId(url);
      const music = url.includes('music.youtube.com');
      return {
        app: 'YouTube' as const,
        state: state === 'playing' ? ('playing' as const) : ('paused' as const),
        title: rawTitle.replace(/^\(\d+\)\s*/, '').replace(/\s+-\s+YouTube( Music)?$/, '') || 'YouTube',
        artist: channel || (music ? 'YouTube Music' : b.app),
        album: '',
        duration: js ? Number(dur) / 1000 || 0 : 0,
        position: js ? Number(pos) / 1000 || 0 : 0,
        at: Date.now(),
        key: `YouTube:${id ?? url}`,
        artwork: null,
        thumbnail: id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : null,
        shuffle: null,
        repeat: null,
        volume: js && vol !== undefined ? Number(vol) : null,
        browser: b.app,
        limited: !js,
        url,
        js,
      };
    });
}

/** Browsers that refused KDEKO's request to read their tabs (macOS Automation permission), from the last check. */
export let blockedBrowsers: string[] = [];
const lastLogged = new Map<string, number>();

/** YouTube videos open in running browsers, playing ones first. */
export async function youtubeNowPlaying(): Promise<NowPlaying[]> {
  const blocked: string[] = [];
  const found: (NowPlaying & { url: string; js: boolean; _b: Browser })[] = [];
  for (const b of BROWSERS) {
    if (!(await running(b.proc))) continue;
    try {
      for (const v of await readBrowser(b)) found.push({ ...v, _b: b });
    } catch (e) {
      // Denied in System Settings → Automation: worth telling the user, since it looks like "no video".
      const m = (e as Error).message;
      if (/Automation|-1743|not authori[sz]ed/i.test(m)) blocked.push(b.app);
      // Anything else is logged (at most every 5 minutes per browser), so it never fails silently.
      else if (Date.now() - (lastLogged.get(b.app) ?? 0) > 5 * 60_000) {
        lastLogged.set(b.app, Date.now());
        log('warn', 'youtube', `Couldn't read ${b.app} tabs: ${m.split('\n')[0].slice(0, 200)}`);
      }
    }
  }
  blockedBrowsers = blocked;
  found.sort((a, b) => Number(b.state === 'playing') - Number(a.state === 'playing'));
  const best = found.find((f) => f.state === 'playing') ?? found[0];
  if (best) current = { browser: best._b, url: best.url, js: best.js };
  return found.map(({ url: _u, js: _j, _b: _br, ...np }) => np);
}

/** Runs JavaScript in the tab we're showing. Returns false when the browser doesn't allow it. */
async function inTab(code: string): Promise<boolean> {
  if (!current?.js) return false;
  const b = current.browser;
  const result = await osa(`tell application ${q(b.app)}
  repeat with w in windows
    repeat with t in tabs of w
      if (URL of t) is ${q(current.url)} then
        ${b.js(code)}
        return "ok"
      end if
    end repeat
  end repeat
end tell
return "missing"`).catch(() => 'error');
  return result === 'ok';
}

export async function youtubeControl(op: 'playpause' | 'next' | 'previous', mediaKey: (op: 'playpause' | 'next' | 'previous') => Promise<unknown>) {
  const code = {
    playpause: `(function(){var v=document.querySelector('video');if(v){v.paused?v.play():v.pause()}})()`,
    next: `(function(){var n=document.querySelector('.ytp-next-button, ytmusic-player-bar .next-button');if(n)n.click()})()`,
    previous: `(function(){var v=document.querySelector('video');var p=document.querySelector('ytmusic-player-bar .previous-button');if(v&&v.currentTime>3){v.currentTime=0}else if(p){p.click()}else{history.back()}})()`,
  }[op];
  if (await inTab(code)) return;
  // Without JavaScript access: system media keys reach the browser's active video.
  await mediaKey(op);
}

export async function youtubeSet(s: { seek?: number; volume?: number }) {
  if (!current?.js) throw new Error('Turn on “Allow JavaScript from Apple Events” in your browser to seek or change YouTube’s volume from KDEKO.');
  const parts: string[] = [];
  if (s.seek !== undefined) parts.push(`v.currentTime=${Math.max(0, Number(s.seek)).toFixed(1)}`);
  if (s.volume !== undefined) parts.push(`v.volume=${(Math.min(100, Math.max(0, Math.round(s.volume))) / 100).toFixed(2)}`);
  if (!parts.length) return;
  await inTab(`(function(){var v=document.querySelector('video');if(v){${parts.join(';')}}})()`);
}
