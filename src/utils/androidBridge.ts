import { RepeatMode, Track } from '../types/music';

/**
 * SONORA — Typed Android WebView Native Media3 & Liquid Glass Island Bridge
 * - Strictly enforces a SINGLE active audio source: when running inside the Android
 *   companion WebView shell (`window.SonoraAndroidBridge`), Media3 ExoPlayer owns playback
 *   and web HTMLAudioElement / Web Audio stays paused/bypassed so two players NEVER overlap.
 * - Never serializes OAuth tokens, cookies, or secrets into track URLs or bridge payloads.
 */

export interface NativeTrackPayload {
  id: string;
  title: string;
  artist: string;
  album: string;
  streamUrl: string;
  artworkUrl: string;
  durationMs: number;
  source: Track['source'];
  format: string;
  startPositionMs: number;
  accentHex?: string;
}

export interface NativePlaybackEvent {
  trackId: string | null;
  isPlaying: boolean;
  isBuffering: boolean;
  positionMs: number;
  durationMs: number;
  hasOverlayPermission?: boolean;
  islandEnabled?: boolean;
  error?: string | null;
  completedTrackId?: string | null;
}

export interface SonoraAndroidBridgeNative {
  isAndroidApp?: () => boolean;
  playTrack?: (payloadJson: string) => void;
  pause?: () => void;
  resume?: () => void;
  seekTo?: (positionMs: number) => void;
  next?: () => void;
  previous?: () => void;
  setQueue?: (queueJson: string) => void;
  setRepeatShuffle?: (repeatMode: string, shuffle: boolean) => void;
  setIslandEnabled?: (enabled: boolean) => void;
  hasOverlayPermission?: () => boolean;
  requestOverlayPermission?: () => void;
  getPlaybackState?: () => string;
}

declare global {
  interface Window {
    SonoraAndroidBridge?: SonoraAndroidBridgeNative;
    __sonoraReceiveNativeEvent?: (raw: unknown) => void;
  }
}

export function sanitizeNativeStreamUrl(rawUrl: string | undefined, origin: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
    return '';
  }
  // Never pass tokens or query auth secrets across bridge URLs
  if (/access_token=|token=|authorization=/i.test(trimmed)) {
    return '';
  }
  try {
    const resolved = trimmed.startsWith('/')
      ? new URL(trimmed, origin)
      : new URL(trimmed);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') {
      return '';
    }
    return resolved.toString();
  } catch {
    return '';
  }
}

export function sanitizeNativeArtworkUrl(rawArtwork: string | undefined, origin: string): string {
  if (!rawArtwork || typeof rawArtwork !== 'string') return '';
  const trimmed = rawArtwork.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) {
    return trimmed.length <= 262_144 ? trimmed : '';
  }
  try {
    const resolved = trimmed.startsWith('/')
      ? new URL(trimmed, origin)
      : new URL(trimmed);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') {
      return '';
    }
    return resolved.toString();
  } catch {
    return '';
  }
}

export function isNativeAndroidShell(win: Partial<Window> | undefined = typeof window !== 'undefined' ? window : undefined): boolean {
  if (!win) return false;
  const bridge = win.SonoraAndroidBridge;
  if (!bridge || typeof bridge !== 'object') return false;
  if (typeof bridge.isAndroidApp === 'function') {
    try {
      return Boolean(bridge.isAndroidApp());
    } catch {
      return false;
    }
  }
  return typeof bridge.playTrack === 'function';
}

export function isNativeAndroidPlaybackActive(
  win: Partial<Window> | undefined = typeof window !== 'undefined' ? window : undefined
): boolean {
  if (!isNativeAndroidShell(win)) return false;
  const bridge = win?.SonoraAndroidBridge;
  return Boolean(
    bridge &&
      typeof bridge.playTrack === 'function' &&
      typeof bridge.pause === 'function' &&
      typeof bridge.seekTo === 'function'
  );
}

/**
 * Resolves whether a given track should play on Android Media3 or Web HTMLAudioElement.
 * Note: Local device Blob URLs (`blob:`) live solely inside WebView memory and cannot be read
 * by Android Media3 directly unless backed by HTTP URLs, so `blob:` tracks still enforce
 * single-source playback (pausing native Media3 if needed while using WebView audio).
 */
export function resolvePlaybackTargetEngine(
  track: Track | null,
  win: Partial<Window> | undefined = typeof window !== 'undefined' ? window : undefined
): 'android_native' | 'web_audio' {
  if (!isNativeAndroidPlaybackActive(win)) return 'web_audio';
  if (!track) return 'android_native';
  if (track.source === 'Local Device' && (!track.audioUrl || track.audioUrl.startsWith('blob:'))) {
    return 'web_audio';
  }
  if (track.audioUrl?.startsWith('blob:')) {
    return 'web_audio';
  }
  return 'android_native';
}

export function buildNativeTrackPayload(
  track: Track,
  origin: string,
  startPositionSec = 0
): NativeTrackPayload {
  const rawStreamUrl =
    track.source === 'Google Drive' && track.driveFileId
      ? `/api/owner/drive-stream/${encodeURIComponent(track.driveFileId)}`
      : track.audioUrl || '';

  return {
    id: String(track.id).slice(0, 128),
    title: String(track.title || 'Untitled').slice(0, 160),
    artist: String(track.artist || 'Unknown Artist').slice(0, 160),
    album: String(track.album || 'SONORA Vault').slice(0, 160),
    streamUrl: sanitizeNativeStreamUrl(rawStreamUrl, origin),
    artworkUrl: sanitizeNativeArtworkUrl(track.artwork, origin),
    durationMs: Math.max(0, Math.round((track.duration || 0) * 1000)),
    source: track.source,
    format: String(track.shortFormat || track.format || 'AUDIO').slice(0, 32),
    startPositionMs: Math.max(0, Math.round(startPositionSec * 1000)),
    accentHex: track.fallbackHue || '#FF7138',
  };
}

export function buildNativeQueuePayload(
  tracks: Track[],
  origin: string,
  maxItems = 80
): NativeTrackPayload[] {
  return tracks
    .filter((t) => !t.sourceMissing && (t.source === 'Google Drive' ? Boolean(t.driveFileId) : Boolean(t.audioUrl && !t.audioUrl.startsWith('blob:'))))
    .slice(0, maxItems)
    .map((t) => buildNativeTrackPayload(t, origin, 0));
}

export function parseNativePlaybackEvent(raw: unknown): NativePlaybackEvent | null {
  try {
    const obj =
      typeof raw === 'string'
        ? (JSON.parse(raw) as Record<string, unknown>)
        : raw && typeof raw === 'object'
          ? (raw as Record<string, unknown>)
          : null;
    if (!obj) return null;

    const positionMs =
      typeof obj.positionMs === 'number' && Number.isFinite(obj.positionMs)
        ? Math.max(0, obj.positionMs)
        : 0;
    const durationMs =
      typeof obj.durationMs === 'number' && Number.isFinite(obj.durationMs)
        ? Math.max(0, obj.durationMs)
        : 0;

    return {
      trackId: typeof obj.trackId === 'string' && obj.trackId.length > 0 ? obj.trackId : null,
      isPlaying: Boolean(obj.isPlaying),
      isBuffering: Boolean(obj.isBuffering),
      positionMs,
      durationMs,
      hasOverlayPermission:
        typeof obj.hasOverlayPermission === 'boolean' ? obj.hasOverlayPermission : undefined,
      islandEnabled: typeof obj.islandEnabled === 'boolean' ? obj.islandEnabled : undefined,
      error: typeof obj.error === 'string' ? obj.error : null,
      completedTrackId:
        typeof obj.completedTrackId === 'string' ? obj.completedTrackId : null,
    };
  } catch {
    return null;
  }
}

export function dispatchNativePlayTrack(track: Track, startPositionSec = 0): boolean {
  if (!isNativeAndroidPlaybackActive()) return false;
  const payload = buildNativeTrackPayload(track, window.location.origin, startPositionSec);
  if (!payload.streamUrl) return false;
  try {
    window.SonoraAndroidBridge?.playTrack?.(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function dispatchNativePause(): void {
  if (!isNativeAndroidPlaybackActive()) return;
  try {
    window.SonoraAndroidBridge?.pause?.();
  } catch {
    // Non-fatal bridge guard
  }
}

export function dispatchNativeResume(): void {
  if (!isNativeAndroidPlaybackActive()) return;
  try {
    window.SonoraAndroidBridge?.resume?.();
  } catch {
    // Non-fatal bridge guard
  }
}

export function dispatchNativeSeek(seconds: number): void {
  if (!isNativeAndroidPlaybackActive()) return;
  try {
    window.SonoraAndroidBridge?.seekTo?.(Math.max(0, Math.round(seconds * 1000)));
  } catch {
    // Non-fatal
  }
}

export function dispatchNativeQueueSync(tracks: Track[], repeat: RepeatMode, shuffle: boolean): void {
  if (!isNativeAndroidPlaybackActive()) return;
  try {
    const queue = buildNativeQueuePayload(tracks, window.location.origin);
    window.SonoraAndroidBridge?.setQueue?.(JSON.stringify(queue));
    window.SonoraAndroidBridge?.setRepeatShuffle?.(repeat, shuffle);
  } catch {
    // Non-fatal
  }
}

export function getNativeOverlayPermissionStatus(): boolean {
  if (!isNativeAndroidShell()) return false;
  try {
    return Boolean(window.SonoraAndroidBridge?.hasOverlayPermission?.());
  } catch {
    return false;
  }
}

export function requestNativeOverlayPermission(): void {
  if (!isNativeAndroidShell()) return;
  try {
    window.SonoraAndroidBridge?.requestOverlayPermission?.();
  } catch {
    // Non-fatal
  }
}

export function setNativeFloatingIslandEnabled(enabled: boolean): void {
  if (!isNativeAndroidShell()) return;
  try {
    window.SonoraAndroidBridge?.setIslandEnabled?.(enabled);
  } catch {
    // Non-fatal
  }
}

export function subscribeNativeAndroidEvents(
  listener: (event: NativePlaybackEvent) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleCustom = (ev: Event) => {
    const detail = (ev as CustomEvent).detail;
    const parsed = parseNativePlaybackEvent(detail);
    if (parsed) listener(parsed);
  };

  window.addEventListener('sonora-native-playback-event', handleCustom);
  window.__sonoraReceiveNativeEvent = (raw: unknown) => {
    const parsed = parseNativePlaybackEvent(raw);
    if (parsed) listener(parsed);
  };

  return () => {
    window.removeEventListener('sonora-native-playback-event', handleCustom);
    if (window.__sonoraReceiveNativeEvent) {
      delete window.__sonoraReceiveNativeEvent;
    }
  };
}
