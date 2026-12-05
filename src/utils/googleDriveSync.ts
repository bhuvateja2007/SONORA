import { PRESERVED_ARTWORK_PRESETS } from '../data/catalog.js';
import type {
  DriveFailedFileRecord,
  GoogleDriveFolderEntry,
  GoogleDriveStatus,
  Track,
} from '../types/music.js';
import { isDuplicateTrack } from './localMusicEngine.js';

/**
 * SONORA — Real Google Drive API v3 Folder Browser, Paginated Discovery & Sync Engine (Phase 2)
 * - Strictly read-only Google Drive API v3 calls (never modifies, moves, or deletes Drive files).
 * - Validates Drive folder IDs & file IDs to prevent query injection.
 * - Supports interactive folder browsing (root + subfolders + search).
 * - Supports full pagination (`nextPageToken`), MIME-type & extension verification,
 *   stable Drive file IDs, duplicate detection, newly uploaded file detection,
 *   missing/deleted source-file detection, and exponential backoff retry (only for transient 429/5xx).
 * - Never embeds Google OAuth tokens in URLs or invents missing track metadata.
 */

export interface GoogleDriveApiFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  md5Checksum?: string;
  createdTime?: string;
  modifiedTime?: string;
  description?: string;
  parents?: string[];
  trashed?: boolean;
}

export interface DriveApiHttpError extends Error {
  status: number;
  code: 'REAUTH_REQUIRED' | 'PERMISSION_DENIED' | 'NOT_FOUND' | 'RATE_LIMITED' | 'API_ERROR';
}

export function createDriveApiError(status: number, message: string): DriveApiHttpError {
  const err = new Error(message) as DriveApiHttpError;
  err.name = 'DriveApiHttpError';
  err.status = status;
  if (status === 401) {
    err.code = 'REAUTH_REQUIRED';
  } else if (status === 403) {
    err.code = 'PERMISSION_DENIED';
  } else if (status === 404) {
    err.code = 'NOT_FOUND';
  } else if (status === 429) {
    err.code = 'RATE_LIMITED';
  } else {
    err.code = 'API_ERROR';
  }
  return err;
}

const SUPPORTED_AUDIO_MIMES = new Set([
  'audio/flac',
  'audio/x-flac',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/ogg',
  'audio/vorbis',
  'audio/opus',
  'audio/alac',
  'audio/aiff',
  'audio/x-aiff',
  'audio/webm',
]);

const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  'flac',
  'wav',
  'alac',
  'm4a',
  'mp3',
  'ogg',
  'aac',
  'opus',
  'aiff',
  'aif',
]);

const EXT_FORMAT_LABELS: Record<string, string> = {
  FLAC: 'Lossless FLAC',
  WAV: 'Uncompressed PCM WAV',
  ALAC: 'Apple Lossless ALAC',
  M4A: 'M4A Audio',
  MP3: 'MP3 Audio',
  AAC: 'AAC Audio',
  OGG: 'Ogg Vorbis / Opus',
  OPUS: 'Opus Audio',
  AIFF: 'Lossless AIFF',
  AIF: 'Lossless AIFF',
};

export const DRIVE_STATUS_LABELS: Record<GoogleDriveStatus, string> = {
  not_connected: 'Not Connected',
  signing_in: 'Signing In',
  awaiting_permission: 'Awaiting Permission',
  authenticated: 'Authenticated',
  checking_permissions: 'Checking Drive Permissions',
  authorizing_folder: 'Authorizing Folder',
  connected: 'Connected',
  scanning: 'Synchronizing',
  syncing: 'Synchronizing',
  reauthorization_required: 'Reauthorization Required',
  connection_failed: 'Connection Failed',
  authorization_required: 'Awaiting Permission',
  connecting: 'Signing In',
  sync_failed: 'Connection Failed',
};

/**
 * Redacts any accidental bearer token or Google OAuth access token pattern from diagnostic strings.
 */
export function sanitizeDiagnosticDetail(detail: string): string {
  return String(detail || '')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, '[redacted-token]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/access_token=[^&\s]+/gi, 'access_token=[redacted]')
    .slice(0, 260);
}

export function buildDriveDiagnosticSteps(): import('../types/music.js').DriveAuthDiagnosticStep[] {
  const now = Date.now();
  return [
    { step: 1, label: 'Sign-in initiated', status: 'pending', detail: 'Waiting for owner action.', timestamp: now },
    { step: 2, label: 'Google popup opened', status: 'pending', detail: 'Firebase Auth GoogleAuthProvider popup.', timestamp: now },
    { step: 3, label: 'Google account selected', status: 'pending', detail: 'Awaiting account & scope consent.', timestamp: now },
    { step: 4, label: 'Firebase authentication', status: 'pending', detail: 'Verifying Firebase Auth credential.', timestamp: now },
    { step: 5, label: 'Google access token obtained', status: 'pending', detail: 'Held strictly in memory (never stored in localStorage).', timestamp: now },
    { step: 6, label: 'Required Drive scopes verified', status: 'pending', detail: 'Checking drive.readonly / drive.file scopes.', timestamp: now },
    { step: 7, label: 'Authenticated owner identity checked', status: 'pending', detail: 'Verifying verified Google email.', timestamp: now },
    { step: 8, label: 'Backend request sent', status: 'pending', detail: 'Sending authorized token to /api/owner/drive-connect.', timestamp: now },
    { step: 9, label: 'Server owner allowlist verified', status: 'pending', detail: 'Checking server-side owner allowlist.', timestamp: now },
    { step: 10, label: 'Selected folder & Drive API verified', status: 'pending', detail: 'Testing real Google Drive API v3 reachability.', timestamp: now },
    { step: 11, label: 'Drive connection state updated', status: 'pending', detail: 'Connected only after real Drive API check succeeds.', timestamp: now },
    { step: 12, label: 'Folder discovery available', status: 'pending', detail: 'Ready to browse & sync selected music folder.', timestamp: now },
  ];
}

/**
 * Validates that a Google Drive file or folder ID is safe to interpolate into Drive API queries/URLs.
 */
export function isValidDriveId(id: string): boolean {
  if (!id || typeof id !== 'string') return false;
  if (id === 'root') return true;
  return /^[A-Za-z0-9_-]{8,128}$/.test(id);
}

/**
 * Verifies whether a Google Drive file record is a supported audio file by MIME type or extension.
 */
export function isVerifiedDriveAudioFile(file: GoogleDriveApiFile): boolean {
  if (!file || !file.id || !file.name) return false;
  if (file.trashed) return false;
  const mime = (file.mimeType || '').toLowerCase().trim();
  if (mime === 'application/vnd.google-apps.folder') return false;
  if (mime.startsWith('application/vnd.google-apps.')) return false;
  if (mime.startsWith('audio/') || SUPPORTED_AUDIO_MIMES.has(mime)) return true;

  // Some Drive uploads arrive as application/octet-stream with a real audio extension
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (
    SUPPORTED_AUDIO_EXTENSIONS.has(ext) &&
    (mime === '' || mime === 'application/octet-stream' || mime === 'binary/octet-stream')
  ) {
    return true;
  }

  return false;
}

/**
 * Explains the exact permission trade-off between `drive.file` and `drive.readonly`
 * before requesting read-only Google Drive access.
 */
export function explainDriveScopeCapability(
  scope: 'none' | 'drive.file' | 'drive.readonly' | 'drive.readonly+drive.file'
): {
  canAutoDiscoverFolderUploads: boolean;
  canUploadNewMusic: boolean;
  summary: string;
  detail: string;
} {
  if (scope === 'drive.readonly+drive.file') {
    return {
      canAutoDiscoverFolderUploads: true,
      canUploadNewMusic: true,
      summary: 'Read-Only Discovery + Scoped Music Uploads Active (drive.readonly + drive.file)',
      detail:
        'SONORA has read-only access (drive.readonly) to discover and stream existing music in your selected folder, plus scoped file creation access (drive.file) to save locally imported songs into your explicitly authorized Google Picker folder without unrestricted Drive write access.',
    };
  }
  if (scope === 'drive.readonly') {
    return {
      canAutoDiscoverFolderUploads: true,
      canUploadNewMusic: false,
      summary: 'Read-Only Folder Discovery Active (drive.readonly)',
      detail:
        'SONORA can browse, sync, and stream existing music in your selected folder. To save locally imported music to Google Drive, approve the minimal drive.file upload permission and authorize your destination folder via Google Picker.',
    };
  }
  if (scope === 'drive.file') {
    return {
      canAutoDiscoverFolderUploads: false,
      canUploadNewMusic: true,
      summary: 'Scoped Upload Permission Only (drive.file)',
      detail:
        'The drive.file scope allows saving new songs to a Picker-authorized folder, but cannot automatically discover existing songs across a folder. Read-only Drive access (drive.readonly) is also required for automatic folder discovery.',
    };
  }
  return {
    canAutoDiscoverFolderUploads: false,
    canUploadNewMusic: false,
    summary: 'Google Drive Permissions Explained (Minimum Required)',
    detail:
      'SONORA requests two minimal permissions: drive.readonly (to discover and stream existing songs in your selected music folder) and drive.file (plus Google Picker folder authorization to save locally imported music files without unrestricted Drive write access). SONORA never modifies, shares publicly, or deletes original Drive files.',
  };
}

/**
 * Retries an async operation with exponential backoff ONLY for transient failures (429, 5xx, network).
 * Never retries 401 (expired token), 403 (permission denied), or 404 (not found).
 */
export async function withExponentialRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = 3,
  baseDelayMs = 240
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      const status = (err as Partial<DriveApiHttpError>)?.status;
      if (status === 401 || status === 403 || status === 404 || status === 400) {
        throw err;
      }
      if (attempt === maxAttempts) break;
      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastError;
}

/**
 * Lists folders inside a given parent folder (defaults to `root` = My Drive) so the owner
 * can interactively browse and select their personal music folder without scanning all of Drive.
 */
export async function listDriveFolders(options: {
  accessToken: string;
  parentId?: string;
  searchQuery?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  folders: GoogleDriveFolderEntry[];
  parentId: string;
}> {
  const { accessToken, parentId = 'root', searchQuery = '', fetchImpl = fetch } = options;
  if (!accessToken || !accessToken.trim()) {
    throw createDriveApiError(401, 'Google OAuth access token is required to browse Drive folders.');
  }

  const safeParentId = isValidDriveId(parentId) ? parentId : 'root';
  const cleanSearch = searchQuery.trim().replace(/['\\]/g, '').slice(0, 80);

  const clauses = [
    `mimeType = 'application/vnd.google-apps.folder'`,
    `trashed = false`,
  ];
  if (cleanSearch) {
    clauses.push(`name contains '${cleanSearch}'`);
  } else {
    clauses.push(`'${safeParentId}' in parents`);
  }

  const folders: GoogleDriveFolderEntry[] = [];
  let pageToken: string | undefined;
  let pageGuard = 0;

  do {
    pageGuard += 1;
    const params = new URLSearchParams({
      q: clauses.join(' and '),
      pageSize: '100',
      fields: 'nextPageToken, files(id, name, modifiedTime, parents)',
      orderBy: 'name',
      spaces: 'drive',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const pageData = await withExponentialRetry(async () => {
      const res = await fetchImpl(
        `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      );
      if (!res.ok) {
        if (res.status === 401) {
          throw createDriveApiError(
            401,
            'Google Drive authorization expired. Please reauthorize your Google account.'
          );
        }
        if (res.status === 403) {
          throw createDriveApiError(
            403,
            'Google Drive read-only permission was not granted or Drive API access is restricted.'
          );
        }
        throw createDriveApiError(
          res.status,
          `Google Drive folder listing failed with HTTP ${res.status}.`
        );
      }
      return (await res.json()) as {
        nextPageToken?: string;
        files?: GoogleDriveFolderEntry[];
      };
    });

    if (Array.isArray(pageData.files)) {
      folders.push(...pageData.files);
    }
    pageToken = pageData.nextPageToken;
  } while (pageToken && pageGuard < 5);

  return {
    folders,
    parentId: safeParentId,
  };
}

/**
 * Converts a verified Google Drive audio file record into a SONORA `Track`.
 * - Never embeds OAuth tokens in `audioUrl` (playback streams securely via Authorization Bearer header).
 * - Never invents missing metadata: uses cleaned filename as title, 'Unknown Artist', 'Untagged Album',
 *   and `duration: 0` until actual file header/metadata is decoded upon playback.
 */
export function mapDriveFileToTrack(
  file: GoogleDriveApiFile,
  folderId: string,
  indexOffset = 0,
  isNewUpload = false
): Track {
  const cleanTitle = file.name.replace(/\.[^/.]+$/, '').trim() || file.name;
  const rawExt = (file.name.split('.').pop() || '').toUpperCase();
  const shortFormat = (rawExt || 'AUDIO').slice(0, 4);
  const formatLabel =
    EXT_FORMAT_LABELS[rawExt] ||
    (file.mimeType ? `${shortFormat} (${file.mimeType})` : `${shortFormat} Audio`);

  const sizeBytes = Number(file.size || 0);
  const sizeMb =
    Number.isFinite(sizeBytes) && sizeBytes > 0
      ? Math.max(0.01, Number((sizeBytes / (1024 * 1024)).toFixed(2)))
      : 0;

  const preset =
    PRESERVED_ARTWORK_PRESETS[indexOffset % PRESERVED_ARTWORK_PRESETS.length] ??
    PRESERVED_ARTWORK_PRESETS[0];

  const createdMs = file.createdTime ? Date.parse(file.createdTime) : Date.now();
  const safeCreatedMs = Number.isFinite(createdMs) ? createdMs : Date.now();
  const addedDaysAgo = Math.max(
    0,
    Math.floor((Date.now() - safeCreatedMs) / (1000 * 60 * 60 * 24))
  );

  return {
    id: `drive-${file.id}`,
    driveFileId: file.id,
    driveFolderId: folderId,
    driveModifiedTime: file.modifiedTime,
    md5Checksum: file.md5Checksum,
    fileName: file.name,
    mimeType: file.mimeType,
    fileSizeBytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : undefined,
    title: cleanTitle,
    artist: 'Unknown Artist',
    album: 'Untagged Album',
    year: null,
    source: 'Google Drive',
    duration: 0, // Populated from actual audio header/decoder on load; never fabricated
    format: formatLabel,
    shortFormat,
    artwork: preset.artwork,
    fallbackHue: preset.fallbackHue,
    isFavourite: false,
    isOffline: false,
    offlineStatus: 'drive_only',
    uploadStatus: 'saved_to_drive',
    untaggedMetadata: true,
    isNewUpload,
    sourceMissing: false,
    sizeMb,
    addedDaysAgo,
    addedTimestamp: safeCreatedMs,
    // Strictly NO access_token in URL! Streamed on demand via authenticated Bearer fetch.
    audioUrl: undefined,
    synthProfile: {
      baseFreq: 130.81,
      scaleOffsets: [0, 3, 7, 10, 12],
      bpm: 84,
      warmth: 1000,
    },
    lyrics: [],
  };
}

export interface DriveDiscoveryResult {
  addedTracks: Track[];
  reconciledExistingDriveIds: string[];
  missingDriveTrackIds: string[];
  totalDiscovered: number;
  newUploadsDetected: number;
  duplicatesSkipped: number;
  failedFiles: DriveFailedFileRecord[];
  pagesScanned: number;
}

/**
 * Discovers all audio files inside the confirmed Google Drive folder (and optional child subfolders)
 * using paginated Google Drive API v3 calls.
 * - Deduplicates against existing tracks (by driveFileId, md5Checksum, or title+artist+fileSizeBytes).
 * - Detects newly uploaded tracks since the previous sync.
 * - Detects previously indexed Drive tracks whose source file was deleted or moved out of the folder.
 * - Captures per-file failures so the owner can retry failed items without rebuilding the library.
 */
export async function discoverDriveAudioFilesFromFolder(options: {
  accessToken: string;
  folderId: string;
  existingTracks: Track[];
  includeSubfolders?: boolean;
  retryFileIds?: string[];
  fetchImpl?: typeof fetch;
}): Promise<DriveDiscoveryResult> {
  const {
    accessToken,
    folderId,
    existingTracks,
    includeSubfolders = false,
    retryFileIds,
    fetchImpl = fetch,
  } = options;

  if (!accessToken || !accessToken.trim()) {
    throw createDriveApiError(
      401,
      'Real Google OAuth access token is required for Google Drive synchronization.'
    );
  }

  if (!isValidDriveId(folderId)) {
    throw createDriveApiError(400, 'Selected Google Drive folder ID is invalid.');
  }

  const allDriveFiles: GoogleDriveApiFile[] = [];
  const failedFiles: DriveFailedFileRecord[] = [];
  let pagesScanned = 0;

  // Retry-only mode: fetch specific failed Drive file IDs directly
  if (Array.isArray(retryFileIds) && retryFileIds.length > 0) {
    for (const fileId of retryFileIds) {
      if (!isValidDriveId(fileId)) continue;
      try {
        const fileData = await withExponentialRetry(async () => {
          const params = new URLSearchParams({
            fields:
              'id, name, mimeType, size, md5Checksum, createdTime, modifiedTime, description, parents, trashed',
          });
          const res = await fetchImpl(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${params.toString()}`,
            {
              headers: { Authorization: `Bearer ${accessToken}` },
            }
          );
          if (!res.ok) {
            throw createDriveApiError(res.status, `HTTP ${res.status} fetching file ${fileId}`);
          }
          return (await res.json()) as GoogleDriveApiFile;
        });
        allDriveFiles.push(fileData);
        pagesScanned += 1;
      } catch (err) {
        failedFiles.push({
          fileId,
          name: fileId,
          reason: err instanceof Error ? err.message : 'Retry failed',
        });
      }
    }
  } else {
    // Scoped folder scan (never scans the entire Drive unless user explicitly chose 'root')
    const folderIdsToScan: string[] = [folderId];
    const visitedFolders = new Set<string>([folderId]);

    if (includeSubfolders) {
      // Discover 1 level of subfolders inside the selected music folder
      const { folders } = await listDriveFolders({
        accessToken,
        parentId: folderId,
        fetchImpl,
      });
      for (const sub of folders.slice(0, 40)) {
        if (isValidDriveId(sub.id) && !visitedFolders.has(sub.id)) {
          visitedFolders.add(sub.id);
          folderIdsToScan.push(sub.id);
        }
      }
    }

    for (const targetFolderId of folderIdsToScan) {
      let pageToken: string | undefined;
      let pageGuard = 0;
      const query = `'${targetFolderId}' in parents and trashed = false`;

      do {
        pageGuard += 1;
        const params = new URLSearchParams({
          q: query,
          pageSize: '100',
          fields:
            'nextPageToken, files(id, name, mimeType, size, md5Checksum, createdTime, modifiedTime, description, parents, trashed)',
          orderBy: 'createdTime desc',
          spaces: 'drive',
        });
        if (pageToken) {
          params.set('pageToken', pageToken);
        }

        const pageData = await withExponentialRetry(async () => {
          const res = await fetchImpl(
            `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
            {
              headers: {
                Authorization: `Bearer ${accessToken}`,
              },
            }
          );
          if (!res.ok) {
            if (res.status === 401) {
              throw createDriveApiError(
                401,
                'Google Drive access token expired. Please reauthorize your Google account.'
              );
            }
            if (res.status === 403) {
              throw createDriveApiError(
                403,
                'Google Drive read-only permission is missing or denied.'
              );
            }
            if (res.status === 404) {
              throw createDriveApiError(
                404,
                'The selected Google Drive folder was not found or is no longer accessible.'
              );
            }
            throw createDriveApiError(
              res.status,
              `Google Drive API returned HTTP ${res.status}`
            );
          }
          return (await res.json()) as {
            nextPageToken?: string;
            files?: GoogleDriveApiFile[];
          };
        });

        pagesScanned += 1;
        if (Array.isArray(pageData.files)) {
          allDriveFiles.push(...pageData.files);
        }
        pageToken = pageData.nextPageToken;
      } while (pageToken && pageGuard < 50);
    }
  }

  const existingDriveTracksInFolder = existingTracks.filter(
    (t) =>
      t.source === 'Google Drive' &&
      (!t.driveFolderId || t.driveFolderId === folderId)
  );
  const hadPriorSyncInFolder = existingDriveTracksInFolder.length > 0;

  const addedTracks: Track[] = [];
  const combinedTracks = [...existingTracks];
  const discoveredDriveFileIds = new Set<string>();
  let totalDiscovered = 0;
  let duplicatesSkipped = 0;

  allDriveFiles.forEach((file, idx) => {
    if (!isVerifiedDriveAudioFile(file)) return;
    totalDiscovered += 1;
    discoveredDriveFileIds.add(file.id);

    try {
      const candidate = mapDriveFileToTrack(
        file,
        folderId,
        existingTracks.length + idx,
        hadPriorSyncInFolder
      );
      if (isDuplicateTrack(combinedTracks, candidate)) {
        duplicatesSkipped += 1;
      } else {
        addedTracks.push(candidate);
        combinedTracks.push(candidate);
      }
    } catch (err) {
      failedFiles.push({
        fileId: file.id,
        name: file.name || file.id,
        reason: err instanceof Error ? err.message : 'Metadata mapping failed',
      });
    }
  });

  // Detect previously synced Drive tracks from this folder that were deleted/trashed/moved
  const missingDriveTrackIds: string[] = [];
  const reconciledExistingDriveIds: string[] = [];

  if (!retryFileIds) {
    for (const existing of existingDriveTracksInFolder) {
      if (!existing.driveFileId) continue;
      if (discoveredDriveFileIds.has(existing.driveFileId)) {
        reconciledExistingDriveIds.push(existing.id);
      } else {
        missingDriveTrackIds.push(existing.id);
      }
    }
  }

  return {
    addedTracks,
    reconciledExistingDriveIds,
    missingDriveTrackIds,
    totalDiscovered,
    newUploadsDetected: hadPriorSyncInFolder ? addedTracks.length : 0,
    duplicatesSkipped,
    failedFiles,
    pagesScanned,
  };
}
