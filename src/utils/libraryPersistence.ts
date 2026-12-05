import type { Playlist, Track } from '../types/music.js';
import { isDuplicateTrack } from './localMusicEngine.js';
import { DEFAULT_SERVERLESS_MAX_RANGE_BYTES, parseContentRangeTotal } from './playbackCache.js';

/**
 * SONORA — Non-Destructive Library Snapshot Persistence & Chunked Serverless Audio Fetch
 * - Caches strictly non-sensitive library metadata (tracks without blob: URLs or tokens,
 *   custom playlists, and confirmed Drive folder metadata) in browser localStorage so the
 *   owner's real music library survives Vercel serverless cold starts and page reloads.
 * - Never stores OAuth tokens, cookies, passcodes, or private secrets.
 * - Provides pure merge utilities that preserve favourites, offline availability, duration,
 *   custom cover artwork, and manual metadata edits across Drive re-syncs.
 * - Provides chunked HTTP Range downloads so lossless FLAC/WAV files > 4.5 MB download
 *   reliably through Vercel serverless functions without hitting payload limits.
 */

export const OWNER_LIBRARY_SNAPSHOT_KEY = 'sonora_owner_library_snapshot_v1';

export interface PersistedClientLibrarySnapshot {
  version: 1;
  savedAt: number;
  tracks: Track[];
  customPlaylists: Playlist[];
  driveFolder?: {
    folderId: string;
    folderName: string;
    folderConfirmed: boolean;
    includeSubfolders: boolean;
    lastSyncTimestamp: number | null;
  };
}

export function sanitizeTrackForClientSnapshot(track: Track): Track {
  const safeAudioUrl =
    track.audioUrl &&
    !track.audioUrl.startsWith('blob:') &&
    !track.audioUrl.includes('access_token=')
      ? track.audioUrl
      : undefined;

  // Avoid storing large custom base64 artwork inside localStorage quota; custom artwork lives on server/IDB
  const safeArtwork =
    track.artwork && track.artwork.startsWith('data:image/') && track.artwork.length > 16_384
      ? track.originalArtwork || ''
      : track.artwork;

  return {
    ...track,
    artwork: safeArtwork,
    audioUrl: safeAudioUrl,
    offlineProgress: track.isOffline ? 100 : undefined,
    offlineError: undefined,
  };
}

export function readClientLibrarySnapshot(): PersistedClientLibrarySnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(OWNER_LIBRARY_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedClientLibrarySnapshot>;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.tracks)) {
      return null;
    }
    return {
      version: 1,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      tracks: parsed.tracks,
      customPlaylists: Array.isArray(parsed.customPlaylists) ? parsed.customPlaylists : [],
      driveFolder: parsed.driveFolder,
    };
  } catch {
    return null;
  }
}

export function writeClientLibrarySnapshot(snapshot: {
  tracks: Track[];
  customPlaylists: Playlist[];
  driveFolder?: PersistedClientLibrarySnapshot['driveFolder'];
}): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    const payload: PersistedClientLibrarySnapshot = {
      version: 1,
      savedAt: Date.now(),
      tracks: snapshot.tracks.slice(0, 5000).map(sanitizeTrackForClientSnapshot),
      customPlaylists: snapshot.customPlaylists.slice(0, 100),
      driveFolder: snapshot.driveFolder,
    };
    window.localStorage.setItem(OWNER_LIBRARY_SNAPSHOT_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * Merges a freshly synced list of Google Drive tracks with existing client tracks while preserving
 * local tracks, offline blobs/status, favourites, resolved durations, custom artwork, and metadata edits.
 */
export function mergeDriveSyncTracksPreservingUserState(
  prevTracks: Track[],
  syncedDriveTracks: Track[]
): Track[] {
  const localTracks = prevTracks.filter((t) => t.source !== 'Google Drive');
  const prevById = new Map<string, Track>();
  const prevByDriveId = new Map<string, Track>();

  for (const t of prevTracks) {
    prevById.set(t.id, t);
    if (t.driveFileId) {
      prevByDriveId.set(t.driveFileId, t);
    }
  }

  const reconciledDriveTracks = syncedDriveTracks
    .filter((t) => t.source === 'Google Drive')
    .map((incoming) => {
      const existing =
        prevById.get(incoming.id) ||
        (incoming.driveFileId ? prevByDriveId.get(incoming.driveFileId) : undefined);
      if (!existing) return incoming;

      const preserveCustomMeta = !existing.untaggedMetadata && incoming.untaggedMetadata;
      const preserveCustomArt = existing.hasCustomArtwork && !incoming.hasCustomArtwork;

      return {
        ...incoming,
        title: preserveCustomMeta ? existing.title : incoming.title,
        artist: preserveCustomMeta ? existing.artist : incoming.artist,
        album: preserveCustomMeta ? existing.album : incoming.album,
        year: preserveCustomMeta ? existing.year : incoming.year,
        untaggedMetadata: preserveCustomMeta ? false : incoming.untaggedMetadata,
        duration: incoming.duration > 0 ? incoming.duration : existing.duration,
        isFavourite: incoming.isFavourite || existing.isFavourite,
        isOffline: existing.isOffline || incoming.isOffline,
        offlineStatus: existing.isOffline ? 'available_offline' : incoming.offlineStatus,
        audioUrl: existing.audioUrl || incoming.audioUrl,
        artwork: preserveCustomArt ? existing.artwork : incoming.artwork,
        originalArtwork: preserveCustomArt
          ? existing.originalArtwork
          : incoming.originalArtwork || existing.originalArtwork,
        hasCustomArtwork: incoming.hasCustomArtwork || existing.hasCustomArtwork,
        customArtworkId: incoming.customArtworkId || existing.customArtworkId,
        customArtworkUpdatedAt: incoming.customArtworkUpdatedAt || existing.customArtworkUpdatedAt,
      };
    });

  return [...reconciledDriveTracks, ...localTracks];
}

/**
 * Non-destructively merges server library tracks into current client/IndexedDB tracks.
 * Never erases existing local or cached tracks when a cold serverless instance returns an empty array.
 */
export function mergeServerTracksIntoClient(
  prevTracks: Track[],
  serverTracks: Track[],
  offlineUrlMap?: Map<string, string>
): Track[] {
  if (!Array.isArray(serverTracks) || serverTracks.length === 0) {
    return prevTracks;
  }

  const merged = [...prevTracks];
  for (const serverTrack of serverTracks) {
    const existingIdx = merged.findIndex(
      (m) =>
        m.id === serverTrack.id ||
        (serverTrack.driveFileId && m.driveFileId === serverTrack.driveFileId) ||
        (serverTrack.localFileId && m.localFileId === serverTrack.localFileId)
    );

    if (existingIdx >= 0) {
      const existing = merged[existingIdx];
      const warmedOfflineUrl = offlineUrlMap?.get(existing.id) || offlineUrlMap?.get(serverTrack.id);
      const keepExistingMeta = !existing.untaggedMetadata && serverTrack.untaggedMetadata;
      const keepExistingArt = existing.hasCustomArtwork && !serverTrack.hasCustomArtwork;

      merged[existingIdx] = {
        ...existing,
        ...serverTrack,
        title: keepExistingMeta ? existing.title : serverTrack.title,
        artist: keepExistingMeta ? existing.artist : serverTrack.artist,
        album: keepExistingMeta ? existing.album : serverTrack.album,
        year: keepExistingMeta ? existing.year : serverTrack.year,
        untaggedMetadata: keepExistingMeta ? false : serverTrack.untaggedMetadata,
        duration: serverTrack.duration > 0 ? serverTrack.duration : existing.duration,
        isFavourite: existing.isFavourite || serverTrack.isFavourite,
        isOffline: existing.isOffline || serverTrack.isOffline,
        offlineStatus: existing.isOffline ? 'available_offline' : serverTrack.offlineStatus,
        artwork: keepExistingArt ? existing.artwork : serverTrack.artwork,
        hasCustomArtwork: existing.hasCustomArtwork || serverTrack.hasCustomArtwork,
        audioUrl: warmedOfflineUrl || existing.audioUrl || serverTrack.audioUrl,
      };
    } else if (!isDuplicateTrack(merged, serverTrack)) {
      const warmedOfflineUrl = offlineUrlMap?.get(serverTrack.id);
      merged.push(
        warmedOfflineUrl
          ? { ...serverTrack, isOffline: true, offlineStatus: 'available_offline', audioUrl: warmedOfflineUrl }
          : serverTrack
      );
    }
  }
  return merged;
}

export interface ChunkedDriveFetchResult {
  ok: boolean;
  status: number;
  blob?: Blob;
  mimeType?: string;
  totalBytes?: number;
  errorBody?: { code?: string; errorCode?: string; error?: string };
}

/**
 * Fetches an entire Google Drive audio file via bounded 2 MB HTTP Range slices so downloads
 * (offline IndexedDB caching, Download Original, or cookie-blocked fallback) never exceed
 * Vercel's 4.5 MB serverless function response payload limit, even for 50+ MB lossless FLACs.
 */
export async function fetchDriveAudioBlobChunked(options: {
  streamUrl: string;
  headers: Record<string, string>;
  fallbackMimeType?: string;
  expectedSizeBytes?: number;
  chunkSizeBytes?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onProgress?: (receivedBytes: number, totalBytes: number, percent: number) => void;
}): Promise<ChunkedDriveFetchResult> {
  const {
    streamUrl,
    headers,
    fallbackMimeType = 'audio/mpeg',
    expectedSizeBytes = 0,
    chunkSizeBytes = DEFAULT_SERVERLESS_MAX_RANGE_BYTES,
    signal,
    fetchImpl = fetch,
    onProgress,
  } = options;

  const chunks: Uint8Array[] = [];
  let offset = 0;
  let totalSize = expectedSizeBytes > 0 ? expectedSizeBytes : 0;
  let resolvedMime = fallbackMimeType;
  let chunkGuard = 0;

  while (chunkGuard < 512) {
    chunkGuard += 1;
    const endByte = offset + chunkSizeBytes - 1;
    const res = await fetchImpl(streamUrl, {
      method: 'GET',
      headers: {
        ...headers,
        Range: `bytes=${offset}-${endByte}`,
      },
      signal,
    });

    if (!res.ok && res.status !== 206) {
      let errorBody: { code?: string; errorCode?: string; error?: string } | undefined;
      try {
        errorBody = (await res.clone().json()) as {
          code?: string;
          errorCode?: string;
          error?: string;
        };
      } catch {
        errorBody = undefined;
      }
      return { ok: false, status: res.status, errorBody };
    }

    const ct = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (ct && ct !== 'application/octet-stream') {
      resolvedMime = ct;
    }

    const contentRangeTotal = parseContentRangeTotal(res.headers.get('content-range'));
    if (contentRangeTotal > 0) {
      totalSize = contentRangeTotal;
    } else if (res.status === 200) {
      const cl = Number(res.headers.get('content-length') || 0);
      if (cl > 0) totalSize = cl;
    }

    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength === 0) {
      break;
    }

    chunks.push(buf);
    offset += buf.byteLength;

    if (totalSize > 0) {
      const pct = Math.min(100, Math.round((offset / totalSize) * 100));
      onProgress?.(offset, totalSize, pct);
    }

    // Complete if server returned full 200 OK, we reached totalSize, or server didn't provide totalSize and returned a short tail
    if (
      res.status === 200 ||
      (totalSize > 0 && offset >= totalSize) ||
      (totalSize === 0 && buf.byteLength < chunkSizeBytes)
    ) {
      break;
    }
  }

  const blobParts: BlobPart[] = chunks.map((chunk) => {
    const copy = new Uint8Array(chunk.byteLength);
    copy.set(chunk);
    return copy.buffer;
  });
  const blob = new Blob(blobParts, { type: resolvedMime || fallbackMimeType });
  return {
    ok: true,
    status: 200,
    blob,
    mimeType: resolvedMime || fallbackMimeType,
    totalBytes: totalSize || offset,
  };
}
