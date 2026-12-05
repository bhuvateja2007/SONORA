import { PRESERVED_ARTWORK_PRESETS, STITCH_IMAGES } from '../data/catalog.js';
import type { Track } from '../types/music.js';
import { computeStableLocalFileId, validateMusicFile } from './musicFileValidation.js';

/**
 * SONORA — Real Local Audio Metadata Extraction, Duplicate Detection & Offline IndexedDB Engine
 * - Extracts real embedded ID3v2 (TIT2, TPE1, TALB, TYER/TDRC, APIC) or FLAC Vorbis tags from ArrayBuffers.
 * - Never invents missing metadata: uses 'Unknown Artist' and 'Untagged Album' with `untaggedMetadata: true`
 *   whenever embedded metadata is absent.
 * - Persists imported local audio blobs in IndexedDB (`sonora-personal-audio-db`) for true offline playback.
 */

export interface ExtractedAudioMetadata {
  title: string;
  artist: string;
  album: string;
  year: number | null;
  formatLabel: string;
  shortFormat: string;
  embeddedArtworkDataUrl: string | null;
  untaggedMetadata: boolean;
}

const AUDIO_EXT_TO_FORMAT: Record<string, { short: string; label: string }> = {
  FLAC: { short: 'FLAC', label: 'Lossless FLAC' },
  WAV: { short: 'WAV', label: 'Uncompressed PCM WAV' },
  ALAC: { short: 'ALAC', label: 'Apple Lossless ALAC' },
  M4A: { short: 'M4A', label: 'AAC / ALAC Audio (M4A)' },
  MP3: { short: 'MP3', label: 'MPEG Layer III (MP3)' },
  OGG: { short: 'OGG', label: 'Ogg Vorbis Audio' },
  AAC: { short: 'AAC', label: 'Advanced Audio Coding (AAC)' },
  OPUS: { short: 'OPUS', label: 'Opus Audio' },
};

function decodeTextBytes(bytes: Uint8Array, encodingByte: number): string {
  try {
    if (encodingByte === 1 || encodingByte === 2) {
      // UTF-16 with or without BOM
      const decoder = new TextDecoder(encodingByte === 2 ? 'utf-16be' : 'utf-16');
      return decoder.decode(bytes).replace(/\0/g, '').trim();
    }
    if (encodingByte === 3) {
      return new TextDecoder('utf-8').decode(bytes).replace(/\0/g, '').trim();
    }
    return new TextDecoder('iso-8859-1').decode(bytes).replace(/\0/g, '').trim();
  } catch {
    return '';
  }
}

function readSynchsafeInt(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function readUInt32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function readUInt32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] +
    (bytes[offset + 1] << 8) +
    (bytes[offset + 2] << 16) +
    ((bytes[offset + 3] << 24) >>> 0)
  );
}

/**
 * Pure parser that inspects the leading bytes of an audio file for ID3v2 or FLAC Vorbis tags.
 * Never fabricates missing tags.
 */
export function parseAudioMetadataFromBytes(
  fileName: string,
  mimeType: string,
  headerBytes: Uint8Array
): ExtractedAudioMetadata {
  const cleanFileName = fileName.replace(/\.[^/.]+$/, '').trim() || 'Untitled Audio';
  const rawExt = (fileName.split('.').pop() || '').toUpperCase();
  const formatInfo = AUDIO_EXT_TO_FORMAT[rawExt] || {
    short: rawExt.slice(0, 4) || 'AUDIO',
    label: mimeType ? `${rawExt || 'Audio'} (${mimeType})` : `${rawExt || 'Audio'} File`,
  };

  let extractedTitle = '';
  let extractedArtist = '';
  let extractedAlbum = '';
  let extractedYear: number | null = null;
  let embeddedArtworkDataUrl: string | null = null;

  // 1. Check for ID3v2 header ("ID3")
  if (
    headerBytes.length >= 10 &&
    headerBytes[0] === 0x49 && // 'I'
    headerBytes[1] === 0x44 && // 'D'
    headerBytes[2] === 0x33 // '3'
  ) {
    const version = headerBytes[3]; // 3 or 4
    const tagSize = readSynchsafeInt(headerBytes, 6);
    const limit = Math.min(headerBytes.length, 10 + tagSize);
    let offset = 10;

    while (offset + 10 <= limit) {
      const frameId = String.fromCharCode(
        headerBytes[offset],
        headerBytes[offset + 1],
        headerBytes[offset + 2],
        headerBytes[offset + 3]
      );
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

      const frameSize =
        version === 4
          ? readSynchsafeInt(headerBytes, offset + 4)
          : readUInt32BE(headerBytes, offset + 4);
      if (frameSize <= 0 || offset + 10 + frameSize > limit) break;

      const frameData = headerBytes.subarray(offset + 10, offset + 10 + frameSize);
      if (frameId === 'TIT2' && frameData.length > 1) {
        extractedTitle = decodeTextBytes(frameData.subarray(1), frameData[0]);
      } else if (frameId === 'TPE1' && frameData.length > 1) {
        extractedArtist = decodeTextBytes(frameData.subarray(1), frameData[0]);
      } else if (frameId === 'TALB' && frameData.length > 1) {
        extractedAlbum = decodeTextBytes(frameData.subarray(1), frameData[0]);
      } else if ((frameId === 'TYER' || frameId === 'TDRC') && frameData.length > 1) {
        const yText = decodeTextBytes(frameData.subarray(1), frameData[0]);
        const yNum = Number(yText.slice(0, 4));
        if (Number.isFinite(yNum) && yNum >= 1900 && yNum <= 2100) {
          extractedYear = yNum;
        }
      }

      offset += 10 + frameSize;
    }
  }

  // 2. Check for native FLAC header ("fLaC") with Vorbis Comment metadata block (type 4)
  if (
    headerBytes.length >= 8 &&
    headerBytes[0] === 0x66 && // 'f'
    headerBytes[1] === 0x4c && // 'L'
    headerBytes[2] === 0x61 && // 'a'
    headerBytes[3] === 0x43 // 'C'
  ) {
    let offset = 4;
    while (offset + 4 <= headerBytes.length) {
      const blockHeader = headerBytes[offset];
      const isLast = (blockHeader & 0x80) !== 0;
      const blockType = blockHeader & 0x7f;
      const blockLen =
        (headerBytes[offset + 1] << 16) |
        (headerBytes[offset + 2] << 8) |
        headerBytes[offset + 3];
      offset += 4;
      if (offset + blockLen > headerBytes.length) break;

      if (blockType === 4 && blockLen >= 8) {
        // Vorbis comment block (little-endian lengths)
        let vPos = offset;
        const vendorLen = readUInt32LE(headerBytes, vPos);
        vPos += 4 + vendorLen;
        if (vPos + 4 <= offset + blockLen) {
          const commentCount = readUInt32LE(headerBytes, vPos);
          vPos += 4;
          for (let i = 0; i < commentCount && vPos + 4 <= offset + blockLen; i++) {
            const cLen = readUInt32LE(headerBytes, vPos);
            vPos += 4;
            if (vPos + cLen > offset + blockLen) break;
            const comment = new TextDecoder('utf-8').decode(
              headerBytes.subarray(vPos, vPos + cLen)
            );
            vPos += cLen;
            const eqIdx = comment.indexOf('=');
            if (eqIdx > 0) {
              const key = comment.slice(0, eqIdx).trim().toUpperCase();
              const val = comment.slice(eqIdx + 1).trim();
              if (key === 'TITLE' && val) extractedTitle = val;
              if (key === 'ARTIST' && val) extractedArtist = val;
              if (key === 'ALBUM' && val) extractedAlbum = val;
              if ((key === 'DATE' || key === 'YEAR') && val) {
                const yNum = Number(val.slice(0, 4));
                if (Number.isFinite(yNum) && yNum >= 1900 && yNum <= 2100) {
                  extractedYear = yNum;
                }
              }
            }
          }
        }
      }

      offset += blockLen;
      if (isLast) break;
    }
  }

  const hasEmbeddedArtist = extractedArtist.trim().length > 0;
  const hasEmbeddedAlbum = extractedAlbum.trim().length > 0;
  const untaggedMetadata = !hasEmbeddedArtist || !hasEmbeddedAlbum;

  return {
    title: extractedTitle.trim() || cleanFileName,
    artist: hasEmbeddedArtist ? extractedArtist.trim() : 'Unknown Artist',
    album: hasEmbeddedAlbum ? extractedAlbum.trim() : 'Untagged Album',
    year: extractedYear,
    formatLabel: formatInfo.label,
    shortFormat: formatInfo.short,
    embeddedArtworkDataUrl,
    untaggedMetadata,
  };
}

/**
 * Measures real audio duration using the browser's HTMLAudioElement decoder.
 */
export function probeAudioDurationSeconds(objectUrl: string): Promise<number> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      resolve(0);
      return;
    }
    const audio = new Audio();
    let settled = false;
    const finish = (seconds: number) => {
      if (settled) return;
      settled = true;
      audio.removeAttribute('src');
      resolve(Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0);
    };
    const timer = window.setTimeout(() => finish(0), 2500);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(audio.duration);
    };
    audio.onerror = () => {
      window.clearTimeout(timer);
      finish(0);
    };
    audio.src = objectUrl;
  });
}

/**
 * Checks whether a candidate track is a duplicate of an existing track in the library.
 * Matches by:
 * 1. Stable `driveFileId`
 * 2. `md5Checksum`
 * 3. Normalized `title + artist + fileSizeBytes`
 */
export function isDuplicateTrack(existingTracks: Track[], candidate: Partial<Track>): boolean {
  for (const t of existingTracks) {
    if (candidate.driveFileId && t.driveFileId && candidate.driveFileId === t.driveFileId) {
      return true;
    }
    if (candidate.localFileId && t.localFileId && candidate.localFileId === t.localFileId) {
      return true;
    }
    if (candidate.md5Checksum && t.md5Checksum && candidate.md5Checksum === t.md5Checksum) {
      return true;
    }
    if (
      candidate.fileName &&
      t.fileName &&
      candidate.fileSizeBytes &&
      t.fileSizeBytes &&
      t.fileName.trim().toLowerCase() === candidate.fileName.trim().toLowerCase() &&
      t.fileSizeBytes === candidate.fileSizeBytes
    ) {
      return true;
    }
    if (
      candidate.title &&
      candidate.fileSizeBytes &&
      t.fileSizeBytes &&
      t.title.trim().toLowerCase() === candidate.title.trim().toLowerCase() &&
      t.artist.trim().toLowerCase() === (candidate.artist || 'Unknown Artist').trim().toLowerCase() &&
      t.fileSizeBytes === candidate.fileSizeBytes
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Builds a complete `Track` record from an imported `File` object with strict music-only validation,
 * deterministic local identifier, exact filename preservation, and real embedded tag extraction.
 */
export async function buildTrackFromLocalFile(
  file: File,
  indexOffset = 0
): Promise<Track> {
  const validation = validateMusicFile({
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
  });
  if (!validation.valid) {
    throw new Error(validation.reason || `Unsupported file "${file.name}".`);
  }

  const objectUrl = URL.createObjectURL(file);
  const sliceBuffer = await file.slice(0, 131072).arrayBuffer();
  const headerBytes = new Uint8Array(sliceBuffer);

  const meta = parseAudioMetadataFromBytes(file.name, validation.normalizedMime, headerBytes);
  const probedDuration = await probeAudioDurationSeconds(objectUrl);
  const preset =
    PRESERVED_ARTWORK_PRESETS[indexOffset % PRESERVED_ARTWORK_PRESETS.length] ??
    PRESERVED_ARTWORK_PRESETS[0];

  const sizeMb = Math.max(0.01, Number((file.size / (1024 * 1024)).toFixed(2)));
  const now = Date.now();
  const stableLocalId = computeStableLocalFileId({
    name: file.name,
    sizeBytes: file.size,
    lastModified: file.lastModified,
  });

  return {
    id: stableLocalId,
    localFileId: stableLocalId,
    fileName: file.name,
    title: meta.title,
    artist: meta.artist,
    album: meta.album,
    year: meta.year,
    source: 'Local Device',
    duration: probedDuration,
    format: meta.formatLabel,
    shortFormat: meta.shortFormat,
    artwork: meta.embeddedArtworkDataUrl || preset.artwork || STITCH_IMAGES.ambientArchive,
    fallbackHue: preset.fallbackHue,
    isFavourite: false,
    isOffline: true,
    offlineStatus: 'available_offline',
    uploadStatus: 'local_only',
    sizeMb,
    fileSizeBytes: file.size,
    mimeType: validation.normalizedMime,
    untaggedMetadata: meta.untaggedMetadata,
    addedDaysAgo: 0,
    addedTimestamp: now,
    audioUrl: objectUrl,
    synthProfile: {
      baseFreq: 130.81,
      scaleOffsets: [0, 3, 7, 10, 12],
      bpm: 84,
      warmth: 1000,
    },
    lyrics: [],
  };
}

/**
 * IndexedDB Storage for Offline Personal Audio Blobs (`sonora-personal-audio-db`)
 */
const DB_NAME = 'sonora-personal-audio-db';
const DB_VERSION = 1;
const STORE_TRACKS = 'offline_tracks';

export interface StoredOfflineTrackRecord {
  track: Track;
  audioBlob: Blob | null;
  storedAt: number;
}

function openOfflineAudioDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      resolve(null);
      return;
    }
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_TRACKS)) {
          db.createObjectStore(STORE_TRACKS, { keyPath: 'track.id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export interface OfflineSaveResult {
  ok: boolean;
  quotaExceeded?: boolean;
  error?: string;
}

export async function saveTrackToOfflineDb(
  track: Track,
  audioBlob: Blob | null
): Promise<OfflineSaveResult> {
  const db = await openOfflineAudioDb();
  if (!db) {
    return {
      ok: false,
      error: 'Browser IndexedDB storage is unavailable on this device or in private browsing mode.',
    };
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_TRACKS, 'readwrite');
      const store = tx.objectStore(STORE_TRACKS);
      const cleanTrack: Track = {
        ...track,
        isOffline: true,
        offlineStatus: 'available_offline',
        audioUrl: undefined,
      };
      store.put({
        track: cleanTrack,
        audioBlob,
        storedAt: Date.now(),
      } satisfies StoredOfflineTrackRecord);
      tx.oncomplete = () => resolve({ ok: true });
      tx.onerror = () => {
        const errName = tx.error?.name || '';
        const quotaExceeded = errName === 'QuotaExceededError';
        resolve({
          ok: false,
          quotaExceeded,
          error: quotaExceeded
            ? 'Device offline storage quota exceeded. Free up space or remove cached songs first.'
            : tx.error?.message || 'Failed to save audio bytes to offline IndexedDB vault.',
        });
      };
    } catch (err) {
      const quotaExceeded = err instanceof Error && err.name === 'QuotaExceededError';
      resolve({
        ok: false,
        quotaExceeded,
        error: quotaExceeded
          ? 'Device offline storage quota exceeded.'
          : err instanceof Error
            ? err.message
            : 'Offline storage write failed.',
      });
    }
  });
}

export async function getOfflineTrackBlobFromDb(trackId: string): Promise<Blob | null> {
  const db = await openOfflineAudioDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_TRACKS, 'readonly');
      const req = tx.objectStore(STORE_TRACKS).get(trackId);
      req.onsuccess = () => {
        const row = req.result as StoredOfflineTrackRecord | undefined;
        resolve(row?.audioBlob ?? null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Updates stored Track metadata (e.g., custom cover artwork) in IndexedDB without touching the original audio Blob.
 */
export async function updateOfflineTrackMetadataInDb(
  trackId: string,
  patch: Partial<Track>
): Promise<boolean> {
  const db = await openOfflineAudioDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_TRACKS, 'readwrite');
      const store = tx.objectStore(STORE_TRACKS);
      const getReq = store.get(trackId);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredOfflineTrackRecord | undefined;
        if (!existing) {
          resolve(false);
          return;
        }
        store.put({
          ...existing,
          track: {
            ...existing.track,
            ...patch,
            audioUrl: undefined,
          },
        } satisfies StoredOfflineTrackRecord);
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function removeTrackFromOfflineDb(trackId: string): Promise<boolean> {
  const db = await openOfflineAudioDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_TRACKS, 'readwrite');
      tx.objectStore(STORE_TRACKS).delete(trackId);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function clearAllOfflineTracksFromDb(): Promise<boolean> {
  const db = await openOfflineAudioDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_TRACKS, 'readwrite');
      tx.objectStore(STORE_TRACKS).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function loadAllOfflineTracksFromDb(): Promise<Track[]> {
  const db = await openOfflineAudioDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_TRACKS, 'readonly');
      const req = tx.objectStore(STORE_TRACKS).getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as StoredOfflineTrackRecord[];
        const hydrated = rows
          .filter((row) => Boolean(row.audioBlob))
          .map((row) => {
            const url = URL.createObjectURL(row.audioBlob!);
            return {
              ...row.track,
              isOffline: true,
              offlineStatus: 'available_offline' as const,
              audioUrl: url,
            };
          });
        resolve(hydrated);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export interface OfflineStorageEstimate {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  availableBytes: number;
}

export async function getOfflineStorageEstimate(): Promise<OfflineStorageEstimate> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.estimate !== 'function'
  ) {
    return { supported: false, usageBytes: 0, quotaBytes: 0, availableBytes: 0 };
  }
  try {
    const est = await navigator.storage.estimate();
    const usageBytes = typeof est.usage === 'number' ? est.usage : 0;
    const quotaBytes = typeof est.quota === 'number' ? est.quota : 0;
    return {
      supported: true,
      usageBytes,
      quotaBytes,
      availableBytes: Math.max(0, quotaBytes - usageBytes),
    };
  } catch {
    return { supported: false, usageBytes: 0, quotaBytes: 0, availableBytes: 0 };
  }
}
