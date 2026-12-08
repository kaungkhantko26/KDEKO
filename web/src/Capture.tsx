import { Expand, Gamepad2, Loader2, Radio, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AppInfo, DeckButton, MacroStep, Page } from '../../shared/schema.ts';
import { api, uid } from './api.ts';
import { looksLikeCaptureAudio, looksLikeCaptureCard, MODES, sharer, watch, type WatchState } from './capture.ts';
import { active, canEdit, useStore } from './store.ts';
import { Button, inputClass, SectionTitle } from './ui.tsx';

/** The Mac shares a capture card; iPhone, iPad and other browsers watch it live. */
export function Capture() {
  const role = useStore((s) => s.session?.role);
  return (
    <div className="mx-auto w-full max-w-[960px] px-4 pt-5 pb-24 sm:px-10 sm:pt-12">
      <h1 className="mb-1 text-[28px] font-bold sm:text-[36px]">Capture</h1>
      <p className="mb-8 text-muted">
        {role === 'host'
          ? 'Show a capture card (like a PS5 through CapPS’s HDMI card) here, and share it live with your iPhone and iPad over Wi-Fi.'
          : 'Watch your Mac’s capture card (like a PS5) live over Wi-Fi.'}
      </p>
      {role === 'host' ? <Share /> : <Watch />}
      <CapPSControls />
    </div>
  );
}

// ---------------------------------------------------------------- Mac side

function Share() {
  const notify = useStore((s) => s.notify);
  // Re-render when the sharer's state changes (viewers connect, sharing toggles).
  useSyncExternalStore(
    (fn) => sharer.subscribe(fn),
    () => `${!!sharer.stream}:${sharer.sharing}:${sharer.viewers}:${sharer.peers.size}`,
  );
  const preview = useRef<HTMLVideoElement>(null);
  const [videos, setVideos] = useState<MediaDeviceInfo[]>([]);
  const [audios, setAudios] = useState<MediaDeviceInfo[]>([]);
  const [videoId, setVideoId] = useState('');
  const [audioId, setAudioId] = useState('');
  const [modeIndex, setModeIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [needsPermission, setNeedsPermission] = useState(false);

  async function listDevices() {
    const all = await navigator.mediaDevices.enumerateDevices();
    const v = all.filter((d) => d.kind === 'videoinput');
    const a = all.filter((d) => d.kind === 'audioinput');
    setVideos(v);
    setAudios(a);
    // Without camera permission, labels are empty.
    setNeedsPermission(v.length > 0 && v.every((d) => !d.label));
    setVideoId((cur) => cur || (v.find((d) => looksLikeCaptureCard(d.label)) ?? v.find((d) => !/facetime|iphone/i.test(d.label)) ?? v[0])?.deviceId || '');
    setAudioId((cur) => cur || a.find((d) => looksLikeCaptureAudio(d.label))?.deviceId || '');
  }

  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    listDevices();
    navigator.mediaDevices.addEventListener('devicechange', listDevices);
    return () => navigator.mediaDevices.removeEventListener('devicechange', listDevices);
  }, []);

  useEffect(() => {
    if (preview.current) preview.current.srcObject = sharer.stream;
  });

  async function start() {
    setBusy(true);
    try {
      const label = videos.find((d) => d.deviceId === videoId)?.label || 'Capture';
      await sharer.open(videoId, MODES[modeIndex], audioId || null, label);
      await listDevices(); // labels appear once permission is granted
    } catch (e) {
      const name = (e as DOMException).name;
      notify(name === 'NotAllowedError' ? 'Camera access was denied. Allow KDEKO in System Settings → Privacy & Security → Camera.' : name === 'NotReadableError' ? 'The capture card is busy in another app. Close it there, or check the card supports two apps at once.' : (e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function grant() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      s.getTracks().forEach((t) => t.stop());
      await listDevices();
    } catch {
      notify('Camera access was denied. Allow KDEKO in System Settings → Privacy & Security → Camera.', 'error');
    }
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    return <p className="text-sm text-muted">Open Capture in the KDEKO app on your Mac (or at http://localhost) to use a capture card.</p>;
  }

  const open = !!sharer.stream;
  const settings = sharer.stream?.getVideoTracks()[0]?.getSettings();

  return (
    <>
      <div className="overflow-hidden rounded-lg border border-line bg-black">
        <div className="relative aspect-video">
          <video ref={preview} className="absolute inset-0 h-full w-full object-contain" muted playsInline autoPlay />
          {!open && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-sm text-white/60">
              <Gamepad2 size={32} strokeWidth={1.5} />
              Choose your capture card below and press Start.
            </div>
          )}
          {sharer.sharing && (
            <span className="absolute top-3 left-3 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#df5452]" /> Sharing · {sharer.viewers} watching
            </span>
          )}
        </div>
      </div>
      {settings?.width && (
        <p className="mt-2 text-xs text-faint tabular-nums">
          {settings.width}×{settings.height} · {Math.round(settings.frameRate ?? 0)} FPS from the card
        </p>
      )}

      <SectionTitle>Source</SectionTitle>
      {needsPermission && (
        <div className="mb-3 flex items-center gap-3 rounded-md bg-hover p-3 text-sm">
          <span className="flex-1">KDEKO needs camera access to list capture cards (macOS treats them as cameras).</span>
          <Button size="sm" onClick={grant}>
            Allow
          </Button>
        </div>
      )}
      {videos.length === 0 ? (
        <p className="py-2 text-sm text-muted">No capture card found. Plug it in over USB; it appears here automatically.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-xs font-medium text-muted">
            Capture card
            <select className={`${inputClass} mt-1`} value={videoId} onChange={(e) => setVideoId(e.target.value)}>
              {videos.map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Camera ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-muted">
            Quality
            <select className={`${inputClass} mt-1`} value={modeIndex} onChange={(e) => setModeIndex(Number(e.target.value))}>
              {MODES.map((m, i) => (
                <option key={m.label} value={i}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-muted">
            Sound
            <select className={`${inputClass} mt-1`} value={audioId} onChange={(e) => setAudioId(e.target.value)}>
              <option value="">No sound</option>
              {audios.map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Microphone ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant={open ? 'outline' : 'primary'} disabled={busy || !videoId} onClick={start}>
          {busy ? <Loader2 size={14} className="kd-spin" /> : null}
          {open ? 'Apply' : 'Start'}
        </Button>
        {open && (
          <>
            <Button variant={sharer.sharing ? 'danger' : 'primary'} onClick={() => sharer.share(!sharer.sharing)}>
              <Radio size={14} />
              {sharer.sharing ? 'Stop sharing' : 'Share to devices'}
            </Button>
            <Button variant="ghost" onClick={() => sharer.close()}>
              Turn off
            </Button>
          </>
        )}
      </div>
      <p className="mt-3 text-xs text-faint">
        Video goes straight from this Mac to your devices over Wi-Fi and never leaves your network. Expect a short delay (about 0.1–0.2 s): great for watching, but play
        competitively in CapPS on the Mac. Keep this window open while sharing.
      </p>
    </>
  );
}

// ---------------------------------------------------------------- device side

function Watch() {
  const capture = useStore((s) => s.capture);
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<WatchState>('waiting');
  const [muted, setMuted] = useState(true);

  useEffect(() => {
    if (!video.current) return;
    return watch(video.current, setState);
  }, []);

  const fullscreen = () => {
    const v = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!v) return;
    if (v.requestFullscreen) v.requestFullscreen().catch(() => v.webkitEnterFullscreen?.());
    else v.webkitEnterFullscreen?.(); // iPhone
  };

  if (typeof RTCPeerConnection === 'undefined') {
    return <p className="text-sm text-muted">This browser can’t play live video from KDEKO. Try Safari or Chrome.</p>;
  }

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-black">
      <div className="relative aspect-video">
        <video ref={video} className="absolute inset-0 h-full w-full object-contain" muted={muted} playsInline autoPlay />
        {state !== 'live' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-sm text-white/70">
            {capture.live ? <Loader2 size={24} className="kd-spin" /> : <Gamepad2 size={32} strokeWidth={1.5} />}
            {state === 'failed'
              ? 'Couldn’t connect to your Mac. Make sure both are on the same Wi-Fi, then reopen this page.'
              : capture.live
                ? `Connecting to ${capture.label ?? 'your Mac'}…`
                : 'Your Mac isn’t sharing right now. On the Mac, open Capture and press Share to devices.'}
          </div>
        )}
        {state === 'live' && (
          <div className="absolute right-3 bottom-3 flex gap-2">
            <button type="button" aria-label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(!muted)} className="flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white">
              {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            <button type="button" aria-label="Full screen" onClick={fullscreen} className="flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white">
              <Expand size={18} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- CapPS deck buttons

const capps = (label: string, icon: string, color: DeckButton['color'], combo: string): DeckButton => {
  // Bring CapPS to the front first, since its shortcuts only work there.
  const steps: MacroStep[] = [
    { action: { type: 'app.focus', app: 'CapPS' }, delayMs: 250 },
    { action: { type: 'keys', combo }, delayMs: 0 },
  ];
  return { id: uid(), label, icon, color, size: 1, confirm: false, action: { type: 'macro', stopOnError: true, steps } };
};

function CapPSControls() {
  const s = useStore();
  const [installed, setInstalled] = useState<boolean | null>(null);
  useEffect(() => {
    api<AppInfo[]>('/api/apps')
      .then((list) => setInstalled(list.some((a) => a.name === 'CapPS')))
      .catch(() => setInstalled(false));
  }, []);
  if (!installed) return null;

  const profile = active(s);
  const existing = profile?.pages.find((p) => p.name === 'CapPS');

  async function add() {
    if (!profile) return;
    if (existing) {
      s.setView('deck');
      s.setPage(existing.id);
      return;
    }
    const page: Page = {
      id: uid(),
      name: 'CapPS',
      buttons: [
        { id: uid(), label: 'Open CapPS', icon: 'app:CapPS', color: 'green', size: 1, confirm: false, action: { type: 'app.open', app: 'CapPS' } },
        capps('Competitive', 'Zap', 'green', 'cmd+1'),
        capps('Balanced', 'Scale', 'blue', 'cmd+2'),
        capps('Quality', 'Sparkles', 'purple', 'cmd+3'),
        capps('Extreme', 'Flame', 'red', 'cmd+4'),
        capps('Full screen', 'Maximize', 'default', 'ctrl+cmd+f'),
        capps('Overlay', 'Gauge', 'gray', 'cmd+i'),
        capps('Controls', 'PanelsTopLeft', 'gray', 'cmd+\\'),
        capps('Screenshot', 'Camera', 'yellow', 'shift+cmd+s'),
      ],
    };
    await s.updateProfile({ ...profile, pages: [...profile.pages, page] }).catch(() => {});
    s.notify('CapPS controls added to your deck', 'ok');
    s.setView('deck');
    s.setPage(page.id);
  }

  return (
    <>
      <SectionTitle>CapPS</SectionTitle>
      <div className="flex flex-col gap-3 py-2 sm:flex-row sm:items-center">
        <p className="flex-1 text-sm text-muted">
          Control CapPS from your deck: open it, switch between Competitive, Balanced, Quality and Extreme, go full screen, show the overlay or take a screenshot.
        </p>
        {canEdit(s) ? (
          <Button onClick={add}>{existing ? 'Show CapPS controls' : 'Add CapPS controls'}</Button>
        ) : (
          <span className="text-xs text-faint">{existing ? 'On your deck' : 'Add them from your Mac'}</span>
        )}
      </div>
    </>
  );
}
