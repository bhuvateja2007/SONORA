import type { Track } from '../types/music.js';

/**
 * SONORA — Strict Music-Only Validation, Deterministic Local Identifiers & Duplicate Detection (Phase 2.1)
 * - Enforces SONORA's strict music-only policy across local imports, Drive discovery, and Drive uploads.
 * - Explicitly rejects images, videos, PDFs, documents, executables, archives, and unrecognized files.
 * - Generates deterministic stable local identifiers and detects Drive duplicates before upload.
 */

export const MAX_AUDIO_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB per lossless master

export const SUPPORTED_MUSIC_EXTENSIONS = new Set([
  'mp3',
  'flac',
  'wav',
  'm4a',
  'aac',
  'ogg',
  'alac',
  'opus',
  'aiff',
  'aif',
]);

export const EXTENSION_TO_MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  alac: 'audio/mp4',
  opus: 'audio/opus',
  aiff: 'audio/aiff',
  aif: 'audio/aiff',
};

export const SUPPORTED_MUSIC_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/flac',
  'audio/x-flac',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/aacp',
  'audio/ogg',
  'audio/vorbis',
  'audio/opus',
  'audio/alac',
  'audio/aiff',
  'audio/x-aiff',
]);

const REJECTED_CATEGORY_BY_EXT: Record<string, string> = {
  // Images
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  gif: 'image',
  webp: 'image',
  svg: 'image',
  bmp: 'image',
  heic: 'image',
  ico: 'image',
  // Videos
  mp4: 'video',
  mov: 'video',
  mkv: 'video',
  avi: 'video',
  wmv: 'video',
  flv: 'video',
  webm: 'video',
  m4v: 'video',
  // Documents & PDFs
  pdf: 'PDF document',
  doc: 'document',
  docx: 'document',
  xls: 'spreadsheet',
  xlsx: 'spreadsheet',
  ppt: 'presentation',
  pptx: 'presentation',
  txt: 'text document',
  md: 'text document',
  rtf: 'document',
  csv: 'document',
  json: 'data file',
  html: 'document',
  // Executables & Scripts
  exe: 'executable',
  msi: 'executable',
  dmg: 'executable',
  pkg: 'executable',
  apk: 'executable',
  ipa: 'executable',
  app: 'executable',
  sh: 'script',
  bat: 'script',
  cmd: 'script',
  ps1: 'script',
  dll: 'executable',
  js: 'script',
  // Archives
  zip: 'archive',
  rar: 'archive',
  '7z': 'archive',
  tar: 'archive',
  gz: 'archive',
  bz2: 'archive',
  iso: 'disk image',
};

export interface MusicFileValidationResult {
  valid: boolean;
  extension: string;
  normalizedMime: string;
  reason?: string;
}

export function validateMusicFile(input: {
  name: string;
  mimeType?: string;
  sizeBytes?: number;
}): MusicFileValidationResult {
  const cleanName = (input.name || '').trim();
  const mime = (input.mimeType || '').toLowerCase().trim();
  const ext = cleanName.includes('.') ? (cleanName.split('.').pop() || '').toLowerCase() : '';

  if (!cleanName) {
    return {
      valid: false,
      extension: '',
      normalizedMime: '',
      reason: 'File name is missing.',
    };
  }

  if (typeof input.sizeBytes === 'number') {
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
      return {
        valid: false,
        extension: ext,
        normalizedMime: '',
        reason: `"${cleanName}" is empty (0 bytes) and cannot be imported or uploaded.`,
      };
    }
    if (input.sizeBytes > MAX_AUDIO_UPLOAD_BYTES) {
      return {
        valid: false,
        extension: ext,
        normalizedMime: '',
        reason: `"${cleanName}" exceeds the 500 MB per-track lossless audio limit.`,
      };
    }
  }

  // Explicitly reject disallowed MIME prefixes (image/, video/, text/, application/pdf, etc.)
  if (
    mime.startsWith('image/') ||
    mime.startsWith('video/') ||
    mime.startsWith('text/') ||
    mime === 'application/pdf' ||
    mime.includes('zip') ||
    mime.includes('executable') ||
    mime.includes('msword') ||
    mime.includes('officedocument')
  ) {
    return {
      valid: false,
      extension: ext,
      normalizedMime: '',
      reason: `SONORA accepts personal music files only. "${cleanName}" (${mime}) was rejected.`,
    };
  }

  if (ext && REJECTED_CATEGORY_BY_EXT[ext]) {
    return {
      valid: false,
      extension: ext,
      normalizedMime: '',
      reason: `SONORA accepts audio files only. "${cleanName}" is a ${REJECTED_CATEGORY_BY_EXT[ext]} and was rejected.`,
    };
  }

  const extSupported = SUPPORTED_MUSIC_EXTENSIONS.has(ext);
  const mimeSupported = SUPPORTED_MUSIC_MIMES.has(mime);

  if (!extSupported && !mimeSupported) {
    return {
      valid: false,
      extension: ext,
      normalizedMime: '',
      reason: `"${cleanName}" is not a recognized audio format. Supported formats: MP3, FLAC, WAV, M4A, AAC, OGG, ALAC, OPUS, AIFF.`,
    };
  }

  // Reject mismatch where extension is missing/unrecognized and MIME is generic binary
  if (
    !extSupported &&
    (mime === '' || mime === 'application/octet-stream' || mime === 'binary/octet-stream')
  ) {
    return {
      valid: false,
      extension: ext,
      normalizedMime: '',
      reason: `"${cleanName}" has an unrecognized file extension and generic binary MIME type.`,
    };
  }

  const normalizedMime =
    (mimeSupported ? mime : EXTENSION_TO_MIME[ext]) || 'audio/mpeg';

  return {
    valid: true,
    extension: ext,
    normalizedMime,
  };
}

/**
 * Generates a deterministic, stable local file identifier from filename, byte size, and modified timestamp.
 * Re-importing the exact same local file yields the same identifier to prevent duplicates.
 */
export function computeStableLocalFileId(input: {
  name: string;
  sizeBytes: number;
  lastModified?: number;
}): string {
  const canonical = `${input.name.trim().toLowerCase()}|${input.sizeBytes}|${input.lastModified ?? 0}`;
  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  return `local-${hex}-${input.sizeBytes}`;
}

/**
 * Checks whether a local track already has an equivalent file in Google Drive.
 */
export function findDriveDuplicateForTrack(
  candidate: Pick<Track, 'driveFileId' | 'md5Checksum' | 'fileName' | 'title' | 'artist' | 'fileSizeBytes'>,
  existingTracks: Track[]
): Track | null {
  const driveTracks = existingTracks.filter(
    (t) => t.source === 'Google Drive' || Boolean(t.driveFileId)
  );

  for (const existing of driveTracks) {
    if (candidate.driveFileId && existing.driveFileId === candidate.driveFileId) {
      return existing;
    }
    if (candidate.md5Checksum && existing.md5Checksum && candidate.md5Checksum === existing.md5Checksum) {
      return existing;
    }
    if (
      candidate.fileName &&
      existing.fileName &&
      candidate.fileName.trim().toLowerCase() === existing.fileName.trim().toLowerCase() &&
      candidate.fileSizeBytes &&
      existing.fileSizeBytes &&
      candidate.fileSizeBytes === existing.fileSizeBytes
    ) {
      return existing;
    }
    if (
      candidate.title &&
      candidate.fileSizeBytes &&
      existing.fileSizeBytes &&
      candidate.title.trim().toLowerCase() === existing.title.trim().toLowerCase() &&
      candidate.fileSizeBytes === existing.fileSizeBytes
    ) {
      return existing;
    }
  }
  return null;
}

/**
 * Builds a non-overwriting copy filename (e.g., `Master.flac` -> `Master (Copy 2).flac`).
 */
export function buildNonOverwritingCopyName(originalFileName: string, copyNumber = 2): string {
  const trimmed = originalFileName.trim();
  const dotIdx = trimmed.lastIndexOf('.');
  if (dotIdx <= 0) {
    return `${trimmed} (Copy ${copyNumber})`;
  }
  const base = trimmed.slice(0, dotIdx);
  const ext = trimmed.slice(dotIdx);
  return `${base} (Copy ${copyNumber})${ext}`;
}
