// Live capture over WebRTC. The Mac reads a capture card (macOS lists it as a camera) and sends it
// peer-to-peer to each watching device on the LAN; the KDEKO server only relays the signaling.
// No STUN/TURN servers: on a home network the devices reach each other directly.
import type { ServerMessage } from '../../shared/schema.ts';
import { api } from './api.ts';
import { onServer, wsSend } from './store.ts';

type Rtc = { sdp: RTCSessionDescriptionInit } | { candidate: RTCIceCandidateInit | null };
const RTC_CONFIG: RTCConfiguration = { iceServers: [], bundlePolicy: 'max-bundle' };

/** Capture cards show up as cameras with names like these. */
export const looksLikeCaptureCard = (label: string) => /usb video|capture|hdmi|cam ?link|elgato|avermedia|ugreen|ms2109|uvc/i.test(label);
export const looksLikeCaptureAudio = (label: string) => /usb digital audio|capture|hdmi|cam ?link|elgato|avermedia|ugreen/i.test(label);

export type Mode = { label: string; width: number; height: number; fps: number };
export const MODES: Mode[] = [
  { label: '720p · 60 FPS', width: 1280, height: 720, fps: 60 },
  { label: '1080p · 60 FPS', width: 1920, height: 1080, fps: 60 },
  { label: '1080p · 30 FPS', width: 1920, height: 1080, fps: 30 },
];

// ---------------------------------------------------------------- sharing (Mac)

type ShareListener = () => void;

/** Owns the capture stream and one peer connection per watching device. Lives outside React so it keeps running between pages. */
class Sharer {
  stream: MediaStream | null = null;
  sharing = false;
  label = '';
  readonly peers = new Map<string, RTCPeerConnection>();
  /** Signaling for each peer is applied strictly in order: an ICE candidate can't be added before the answer. */
  private queues = new Map<string, Promise<void>>();
  private listeners = new Set<ShareListener>();
  private wired = false;
  /** This Mac's LAN addresses, used to un-hide browser-obfuscated (mDNS) ICE candidates. */
  private lanIps: string[] = [];

  subscribe(fn: ShareListener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed() {
    this.listeners.forEach((fn) => fn());
  }

  private wire() {
    if (this.wired) return;
    this.wired = true;
    api<{ urls: string[] }>('/api/host/pairing')
      .then((r) => (this.lanIps = r.urls.map((u) => new URL(u).hostname)))
      .catch(() => {});
    onServer('capture-viewer', (m) => {
      const msg = m as Extract<ServerMessage, { type: 'capture-viewer' }>;
      if (msg.on) this.connect(msg.viewer);
      else this.disconnect(msg.viewer);
    });
    onServer('rtc', (m) => {
      const msg = m as Extract<ServerMessage, { type: 'rtc' }>;
      const next = (this.queues.get(msg.from) ?? Promise.resolve()).then(() => this.signal(msg));
      this.queues.set(msg.from, next);
    });
    // After a reconnect the server has forgotten us; announce again.
    onServer('hello', () => this.sharing && wsSend({ type: 'capture-share', on: true, label: this.label }));
  }

  /** Opens the capture card (asks macOS for camera access the first time). */
  async open(videoId: string, mode: Mode, audioId: string | null, label: string) {
    this.wire();
    const next = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: videoId }, width: { ideal: mode.width }, height: { ideal: mode.height }, frameRate: { ideal: mode.fps } },
      audio: audioId ? { deviceId: { exact: audioId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
    });
    const video = next.getVideoTracks()[0];
    if (video) video.contentHint = 'motion'; // favor smooth motion over sharp stills
    const old = this.stream;
    this.stream = next;
    this.label = label;
    // Swap tracks in live connections instead of renegotiating.
    for (const pc of this.peers.values()) {
      for (const sender of pc.getSenders()) {
        const track = next.getTracks().find((t) => t.kind === sender.track?.kind);
        if (track) await sender.replaceTrack(track).catch(() => {});
      }
    }
    old?.getTracks().forEach((t) => t.stop());
    if (this.sharing) wsSend({ type: 'capture-share', on: true, label });
    this.changed();
  }

  share(on: boolean) {
    this.wire();
    if (on && !this.stream) return;
    this.sharing = on;
    wsSend({ type: 'capture-share', on, label: this.label });
    if (!on) for (const id of [...this.peers.keys()]) this.disconnect(id);
    this.changed();
  }

  close() {
    this.share(false);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.changed();
  }

  private async connect(viewer: string) {
    if (!this.sharing || !this.stream) return;
    this.disconnect(viewer);
    const pc = new RTCPeerConnection(RTC_CONFIG);
    this.peers.set(viewer, pc);
    for (const track of this.stream.getTracks()) {
      const sender = pc.addTrack(track, this.stream);
      if (track.kind === 'video') {
        const p = sender.getParameters();
        p.encodings = [{ ...(p.encodings?.[0] ?? {}), maxBitrate: 12_000_000, maxFramerate: 60 }];
        (p as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference = 'maintain-framerate';
        sender.setParameters(p).catch(() => {});
      }
    }
    pc.onicecandidate = (e) => {
      const c = e.candidate?.toJSON() ?? null;
      wsSend({ type: 'rtc', to: viewer, data: { candidate: c } });
      // Browsers hide local addresses behind random ".local" names that other devices often can't resolve.
      // This code runs on the Mac, so the real address is one of the Mac's LAN IPs: offer those too.
      const hidden = c?.candidate?.match(/ ([0-9a-f-]{36}\.local) /i)?.[1];
      if (c && hidden) {
        for (const ip of this.lanIps) wsSend({ type: 'rtc', to: viewer, data: { candidate: { ...c, candidate: c.candidate!.replace(hidden, ip) } } });
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.disconnect(viewer);
      this.changed();
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    wsSend({ type: 'rtc', to: viewer, data: { sdp: { type: offer.type, sdp: offer.sdp } } });
    this.changed();
  }

  private disconnect(viewer: string) {
    const pc = this.peers.get(viewer);
    if (!pc) return;
    this.peers.delete(viewer);
    this.queues.delete(viewer);
    pc.close();
    this.changed();
  }

  private async signal(msg: { from: string; data: unknown }) {
    const pc = this.peers.get(msg.from);
    if (!pc) return;
    const data = msg.data as Rtc;
    try {
      if ('sdp' in data && data.sdp.type === 'answer') await pc.setRemoteDescription(data.sdp);
      else if ('candidate' in data && data.candidate) await pc.addIceCandidate(data.candidate);
    } catch {}
  }

  get viewers() {
    return [...this.peers.values()].filter((pc) => pc.connectionState === 'connected').length;
  }
}

export const sharer = new Sharer();

// ---------------------------------------------------------------- watching (iPad / iPhone / any browser)

export type WatchState = 'waiting' | 'connecting' | 'live' | 'failed';

/** Watches the Mac's capture. Call stop() when leaving the page. */
export function watch(video: HTMLVideoElement, onState: (s: WatchState) => void): () => void {
  let pc: RTCPeerConnection | null = null;
  const reset = () => {
    pc?.close();
    pc = null;
    video.srcObject = null;
  };

  // Apply signaling strictly in order: candidates often arrive while the offer is still being processed.
  let queue = Promise.resolve();
  const offRtc = onServer('rtc', (m) => {
    queue = queue.then(() => handle(m as Extract<ServerMessage, { type: 'rtc' }>));
  });
  async function handle(msg: Extract<ServerMessage, { type: 'rtc' }>) {
    if (msg.from !== 'host') return;
    const data = msg.data as Rtc;
    try {
      if ('sdp' in data && data.sdp.type === 'offer') {
        reset();
        onState('connecting');
        pc = new RTCPeerConnection(RTC_CONFIG);
        pc.ontrack = (e) => {
          // Play as soon as frames arrive; a small buffer keeps delay low.
          for (const r of pc!.getReceivers()) {
            const recv = r as RTCRtpReceiver & { playoutDelayHint?: number; jitterBufferTarget?: number };
            if ('jitterBufferTarget' in recv) recv.jitterBufferTarget = 0;
            if ('playoutDelayHint' in recv) recv.playoutDelayHint = 0;
          }
          video.srcObject = e.streams[0] ?? new MediaStream([e.track]);
          video.play().catch(() => {});
        };
        pc.onicecandidate = (e) => wsSend({ type: 'rtc', to: 'host', data: { candidate: e.candidate?.toJSON() ?? null } });
        pc.onconnectionstatechange = () => {
          if (pc?.connectionState === 'connected') onState('live');
          if (pc?.connectionState === 'failed') onState('failed');
        };
        await pc.setRemoteDescription(data.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        wsSend({ type: 'rtc', to: 'host', data: { sdp: { type: answer.type, sdp: answer.sdp } } });
      } else if ('candidate' in data && data.candidate && pc) {
        await pc.addIceCandidate(data.candidate);
      }
    } catch {
      onState('failed');
    }
  }
  const offState = onServer('capture-state', (m) => {
    if (!(m as Extract<ServerMessage, { type: 'capture-state' }>).live) {
      reset();
      onState('waiting');
    }
  });
  // Re-request after reconnecting (phones drop the socket when locked).
  const offHello = onServer('hello', () => wsSend({ type: 'capture-watch', on: true }));

  onState('waiting');
  wsSend({ type: 'capture-watch', on: true });
  return () => {
    wsSend({ type: 'capture-watch', on: false });
    offRtc();
    offState();
    offHello();
    reset();
  };
}
