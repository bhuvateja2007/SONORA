import { DriveUploadTask } from '../types/music';
import { isValidDriveId } from './googleDriveSync';
import { validateMusicFile } from './musicFileValidation';

/**
 * SONORA — Real Google Drive API v3 Resumable Audio Upload Engine (Phase 2.1)
 * - Strictly enforces SONORA's music-only file policy before sending any byte.
 * - Uses official Google Drive API v3 resumable uploads (`uploadType=resumable`) in 2 MB binary chunks
 *   (multiples of 256 KB per Google Drive specification) — never base64 JSON!
 * - Preserves original exact filename, original raw audio bytes, MIME type, embedded tags, and quality.
 * - Supports real byte-level progress, smoothed upload speed, ETA, cancellation (`AbortController` +
 *   session DELETE), and interruption recovery via `308 Resume Incomplete` range probing.
 * - Never creates public sharing permissions and never overwrites existing Drive files.
 */

// 2 MB chunk size (exact multiple of 256 KB required by Google Drive resumable upload protocol)
export const RESUMABLE_CHUNK_SIZE_BYTES = 2 * 1024 * 1024;
export const MAX_CONCURRENT_DRIVE_UPLOADS = 2;

export interface UploadedDriveFileMetadata {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  md5Checksum?: string;
  parents?: string[];
  createdTime?: string;
  modifiedTime?: string;
}

export interface ResumableUploadProgress {
  bytesUploaded: number;
  totalBytes: number;
  progressPercent: number;
  speedBytesPerSec: number | null;
  etaSeconds: number | null;
  resumableSessionUri: string | null;
}

export interface ResumableUploadOptions {
  accessToken: string;
  fileBlob: Blob;
  fileName: string;
  mimeType: string;
  destinationFolderId: string;
  existingSessionUri?: string | null;
  chunkSizeBytes?: number;
  signal?: AbortSignal;
  onProgress?: (progress: ResumableUploadProgress) => void;
  fetchImpl?: typeof fetch;
}

export class DriveUploadError extends Error {
  public readonly code:
    | 'INVALID_FILE'
    | 'INVALID_FOLDER'
    | 'REAUTH_REQUIRED'
    | 'SCOPE_REQUIRED'
    | 'CANCELLED'
    | 'NETWORK_INTERRUPTED'
    | 'UPLOAD_FAILED';
  public readonly resumableSessionUri: string | null;

  constructor(
    code: DriveUploadError['code'],
    message: string,
    resumableSessionUri: string | null = null
  ) {
    super(message);
    this.name = 'DriveUploadError';
    this.code = code;
    this.resumableSessionUri = resumableSessionUri;
  }
}

/**
 * Parses Google Drive's `Range: bytes=0-1048575` header from a `308 Resume Incomplete` response
 * and returns the next byte offset to upload.
 */
export function parseDriveResumeByteOffset(rangeHeader: string | null): number {
  if (!rangeHeader) return 0;
  const match = /bytes=\d+-(\d+)/i.exec(rangeHeader);
  if (!match) return 0;
  const lastByte = Number(match[1]);
  return Number.isFinite(lastByte) && lastByte >= 0 ? lastByte + 1 : 0;
}

/**
 * Initiates a Google Drive API v3 resumable upload session (`files.create`, `uploadType=resumable`).
 * Returns the unique Google-hosted `Location` session URI.
 */
export async function initiateResumableDriveUpload(options: {
  accessToken: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  destinationFolderId: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const {
    accessToken,
    fileName,
    mimeType,
    fileSizeBytes,
    destinationFolderId,
    signal,
    fetchImpl = fetch,
  } = options;

  const validation = validateMusicFile({
    name: fileName,
    mimeType,
    sizeBytes: fileSizeBytes,
  });
  if (!validation.valid) {
    throw new DriveUploadError(
      'INVALID_FILE',
      validation.reason || 'File rejected by SONORA music-only upload policy.'
    );
  }

  if (!isValidDriveId(destinationFolderId)) {
    throw new DriveUploadError(
      'INVALID_FOLDER',
      'A valid Google Drive destination folder must be confirmed before uploading.'
    );
  }

  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: validation.normalizedMime,
  };
  if (destinationFolderId !== 'root') {
    metadata.parents = [destinationFolderId];
  }

  const initUrl =
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,md5Checksum,parents,createdTime,modifiedTime';

  const res = await fetchImpl(initUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': validation.normalizedMime,
      'X-Upload-Content-Length': String(fileSizeBytes),
    },
    body: JSON.stringify(metadata),
    signal,
  });

  if (res.status === 401) {
    throw new DriveUploadError(
      'REAUTH_REQUIRED',
      'Google Drive authorization expired. Reauthorize your Google account to upload music.'
    );
  }
  if (res.status === 403) {
    throw new DriveUploadError(
      'SCOPE_REQUIRED',
      'Google Drive upload permission (drive.file) or folder authorization via Google Picker is required before saving files to this folder.'
    );
  }
  if (!res.ok) {
    throw new DriveUploadError(
      'UPLOAD_FAILED',
      `Google Drive could not start upload session (HTTP ${res.status}).`
    );
  }

  const sessionUri = res.headers.get('location') || res.headers.get('Location');
  if (!sessionUri) {
    throw new DriveUploadError(
      'UPLOAD_FAILED',
      'Google Drive did not return a resumable upload session URI.'
    );
  }

  return sessionUri;
}

/**
 * Queries an existing resumable upload session URI (`Content-Range: bytes * / <total>`)
 * to recover the exact committed byte offset after a network interruption.
 */
export async function queryResumableUploadOffset(options: {
  sessionUri: string;
  totalBytes: number;
  accessToken: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{
  status: 'resume' | 'completed' | 'expired';
  nextByteOffset: number;
  completedFile?: UploadedDriveFileMetadata;
}> {
  const { sessionUri, totalBytes, accessToken, signal, fetchImpl = fetch } = options;
  const res = await fetchImpl(sessionUri, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Range': `bytes */${totalBytes}`,
    },
    signal,
  });

  if (res.status === 200 || res.status === 201) {
    const file = (await res.json()) as UploadedDriveFileMetadata;
    return { status: 'completed', nextByteOffset: totalBytes, completedFile: file };
  }
  if (res.status === 308) {
    const offset = parseDriveResumeByteOffset(res.headers.get('range') || res.headers.get('Range'));
    return { status: 'resume', nextByteOffset: offset };
  }
  return { status: 'expired', nextByteOffset: 0 };
}

/**
 * Cancels an in-flight Google Drive resumable upload session cleanly.
 */
export async function abortResumableUploadSession(
  sessionUri: string,
  accessToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  try {
    await fetchImpl(sessionUri, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
  } catch {
    // Best-effort cleanup of incomplete Drive session
  }
}

/**
 * Uploads an audio Blob to Google Drive using chunked resumable uploads with:
 * - Music-only validation
 * - Automatic resume from last committed chunk when `existingSessionUri` is provided
 * - Real progress, throughput speed, and ETA reporting
 * - Cancellation support via AbortSignal
 * - Verified Drive file ID return
 */
export async function uploadAudioFileResumable(
  options: ResumableUploadOptions
): Promise<{
  file: UploadedDriveFileMetadata;
  sessionUri: string;
}> {
  const {
    accessToken,
    fileBlob,
    fileName,
    mimeType,
    destinationFolderId,
    existingSessionUri = null,
    chunkSizeBytes = RESUMABLE_CHUNK_SIZE_BYTES,
    signal,
    onProgress,
    fetchImpl = fetch,
  } = options;

  const totalBytes = fileBlob.size;
  const validation = validateMusicFile({
    name: fileName,
    mimeType,
    sizeBytes: totalBytes,
  });
  if (!validation.valid) {
    throw new DriveUploadError(
      'INVALID_FILE',
      validation.reason || 'File rejected by SONORA music-only upload policy.'
    );
  }

  if (signal?.aborted) {
    throw new DriveUploadError('CANCELLED', 'Upload cancelled by owner.');
  }

  let sessionUri = existingSessionUri;
  let offset = 0;

  // 1. Resume existing session if available (recovers seamlessly from network drop!)
  if (sessionUri) {
    try {
      const probe = await queryResumableUploadOffset({
        sessionUri,
        totalBytes,
        accessToken,
        signal,
        fetchImpl,
      });
      if (probe.status === 'completed' && probe.completedFile?.id) {
        onProgress?.({
          bytesUploaded: totalBytes,
          totalBytes,
          progressPercent: 100,
          speedBytesPerSec: null,
          etaSeconds: 0,
          resumableSessionUri: sessionUri,
        });
        return { file: probe.completedFile, sessionUri };
      }
      if (probe.status === 'resume') {
        offset = Math.min(probe.nextByteOffset, totalBytes);
      } else {
        sessionUri = null;
        offset = 0;
      }
    } catch (err) {
      if (signal?.aborted) {
        throw new DriveUploadError('CANCELLED', 'Upload cancelled by owner.', sessionUri);
      }
      sessionUri = null;
      offset = 0;
    }
  }

  // 2. Initiate a fresh resumable upload session if not resuming
  if (!sessionUri) {
    sessionUri = await initiateResumableDriveUpload({
      accessToken,
      fileName,
      mimeType: validation.normalizedMime,
      fileSizeBytes: totalBytes,
      destinationFolderId,
      signal,
      fetchImpl,
    });
  }

  onProgress?.({
    bytesUploaded: offset,
    totalBytes,
    progressPercent: totalBytes > 0 ? Math.round((offset / totalBytes) * 100) : 0,
    speedBytesPerSec: null,
    etaSeconds: null,
    resumableSessionUri: sessionUri,
  });

  // 3. Stream binary chunks sequentially with real speed & ETA measurement
  const safeChunkSize = Math.max(256 * 1024, chunkSizeBytes);
  const startTimeMs = Date.now();
  const initialOffset = offset;

  while (offset < totalBytes) {
    if (signal?.aborted) {
      await abortResumableUploadSession(sessionUri, accessToken, fetchImpl);
      throw new DriveUploadError('CANCELLED', 'Upload cancelled by owner.', null);
    }

    const endExclusive = Math.min(offset + safeChunkSize, totalBytes);
    const chunkBlob = fileBlob.slice(offset, endExclusive, validation.normalizedMime);
    const contentRange = `bytes ${offset}-${endExclusive - 1}/${totalBytes}`;

    let res: Response;
    try {
      res = await fetchImpl(sessionUri, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': validation.normalizedMime,
          'Content-Range': contentRange,
        },
        body: chunkBlob,
        signal,
      });
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        await abortResumableUploadSession(sessionUri, accessToken, fetchImpl);
        throw new DriveUploadError('CANCELLED', 'Upload cancelled by owner.', null);
      }
      throw new DriveUploadError(
        'NETWORK_INTERRUPTED',
        'Network connection interrupted during upload. Retry will resume from the last uploaded chunk.',
        sessionUri
      );
    }

    if (res.status === 401) {
      throw new DriveUploadError(
        'REAUTH_REQUIRED',
        'Google Drive authorization expired mid-upload. Reauthorize and click Retry to resume.',
        sessionUri
      );
    }

    if (res.status === 403) {
      throw new DriveUploadError(
        'SCOPE_REQUIRED',
        'Google Drive rejected the upload (HTTP 403). Ensure drive.file permission is granted and authorize the destination folder via Google Picker.',
        null
      );
    }

    if (res.status === 308) {
      const serverNextOffset = parseDriveResumeByteOffset(
        res.headers.get('range') || res.headers.get('Range')
      );
      offset = serverNextOffset > 0 ? serverNextOffset : endExclusive;
      const elapsedSec = Math.max(0.05, (Date.now() - startTimeMs) / 1000);
      const sessionBytes = Math.max(0, offset - initialOffset);
      const speedBytesPerSec = sessionBytes > 0 ? sessionBytes / elapsedSec : null;
      const remainingBytes = Math.max(0, totalBytes - offset);
      const etaSeconds =
        speedBytesPerSec && speedBytesPerSec > 0
          ? Math.ceil(remainingBytes / speedBytesPerSec)
          : null;

      onProgress?.({
        bytesUploaded: offset,
        totalBytes,
        progressPercent: Math.min(99, Math.round((offset / totalBytes) * 100)),
        speedBytesPerSec,
        etaSeconds,
        resumableSessionUri: sessionUri,
      });
      continue;
    }

    if (res.status === 200 || res.status === 201) {
      const uploaded = (await res.json()) as UploadedDriveFileMetadata;
      if (!uploaded?.id || !isValidDriveId(uploaded.id)) {
        throw new DriveUploadError(
          'UPLOAD_FAILED',
          'Google Drive returned an invalid file ID after upload.',
          null
        );
      }
      const elapsedSec = Math.max(0.05, (Date.now() - startTimeMs) / 1000);
      const speedBytesPerSec = (totalBytes - initialOffset) / elapsedSec;
      onProgress?.({
        bytesUploaded: totalBytes,
        totalBytes,
        progressPercent: 100,
        speedBytesPerSec,
        etaSeconds: 0,
        resumableSessionUri: sessionUri,
      });
      return { file: uploaded, sessionUri };
    }

    throw new DriveUploadError(
      res.status >= 500 || res.status === 429 ? 'NETWORK_INTERRUPTED' : 'UPLOAD_FAILED',
      `Google Drive chunk upload failed with HTTP ${res.status}.`,
      res.status >= 500 || res.status === 429 ? sessionUri : null
    );
  }

  throw new DriveUploadError(
    'UPLOAD_FAILED',
    'Upload loop ended without receiving Drive file confirmation.',
    sessionUri
  );
}

/**
 * Pure helper to format upload throughput & ETA cleanly for UI display.
 */
export function formatUploadSpeed(bytesPerSec: number | null): string {
  if (!bytesPerSec || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '—';
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${Math.round(bytesPerSec / 1024)} KB/s`;
}

export function formatUploadEta(etaSeconds: number | null): string {
  if (etaSeconds === null || !Number.isFinite(etaSeconds) || etaSeconds < 0) return '—';
  if (etaSeconds === 0) return 'Done';
  if (etaSeconds < 60) return `${etaSeconds}s left`;
  const mins = Math.floor(etaSeconds / 60);
  const secs = etaSeconds % 60;
  return `${mins}m ${secs}s left`;
}

export function summarizeUploadQueue(tasks: DriveUploadTask[]): {
  uploading: number;
  queued: number;
  completed: number;
  failed: number;
  cancelled: number;
} {
  return tasks.reduce(
    (acc, t) => {
      acc[t.status] += 1;
      return acc;
    },
    { uploading: 0, queued: 0, completed: 0, failed: 0, cancelled: 0 }
  );
}
