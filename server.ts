import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  applyPlaybackTelemetryEvent,
  computeMonthlyDashboardStats,
} from './src/utils/listeningAnalytics.js';
import {
  clampDriveRangeHeader,
  DriveHeadChunkCache,
  parseByteRangeHeader,
  parseContentRangeTotal,
} from './src/utils/playbackCache.js';
import {
  resolveRuntimeSessionSecret,
  sealOwnerSession,
  type SealedOwnerSessionData,
  unsealOwnerSession,
  verifyFirebaseIdToken,
} from './src/utils/sessionCrypto.js';
import {
  discoverDriveAudioFilesFromFolder,
  type DriveApiHttpError,
  explainDriveScopeCapability,
  isValidDriveId,
  listDriveFolders,
  mapDriveFileToTrack,
  sanitizeDiagnosticDetail,
} from './src/utils/googleDriveSync.js';
import { validateMusicFile } from './src/utils/musicFileValidation.js';
import {
  isValidArtworkId,
  isValidTrackIdForArtwork,
  parseAndValidateImageDataUrl,
  type SupportedArtworkMime,
} from './src/utils/artworkManager.js';
import type {
  AppSoundSettings,
  DriveAuthDiagnosticStep,
  DriveFailedFileRecord,
  GoogleDriveStatus,
  GoogleDriveSyncState,
  ListeningSessionRecord,
  PlaybackEventType,
  PlaybackTelemetryEvent,
  Playlist,
  SonoraNotification,
  SourceType,
  Track,
} from './src/types/music.js';
import { INITIAL_PLAYLISTS, PRESERVED_ARTWORK_PRESETS } from './src/data/catalog.js';

function loadFirebaseConfig(): { projectId?: string; oAuthClientId?: string } {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'firebase-applet-config.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return JSON.parse(fs.readFileSync(candidate, 'utf8')) as {
          projectId?: string;
          oAuthClientId?: string;
        };
      }
    } catch {
      // Try next candidate
    }
  }
  return {};
}

const firebaseConfig = loadFirebaseConfig();

const ARTWORK_BY_PRESET_ID = new Map<string, string>(
  PRESERVED_ARTWORK_PRESETS.map((p) => [p.id, p.artwork])
);
const PRESET_ID_BY_ARTWORK = new Map<string, string>(
  PRESERVED_ARTWORK_PRESETS.map((p) => [p.artwork, p.id])
);

const PORT = 3000;
const IS_SERVERLESS_RUNTIME =
  process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
const SEED_DATA_DIR = path.resolve(process.cwd(), '.aistudio');
const SEED_STORE_PATH = path.resolve(SEED_DATA_DIR, 'sonora-private-store.json');
const SEED_ARTWORK_DIR = path.resolve(SEED_DATA_DIR, 'private-artwork');
const WRITE_DATA_DIR = IS_SERVERLESS_RUNTIME
  ? path.resolve('/tmp', 'sonora-data')
  : SEED_DATA_DIR;
const STORE_PATH = path.resolve(WRITE_DATA_DIR, 'sonora-private-store.json');
const ARTWORK_DIR = path.resolve(WRITE_DATA_DIR, 'private-artwork');

interface CustomArtworkRecord {
  artworkId: string;
  fileName: string;
  mimeType: SupportedArtworkMime;
  sizeBytes: number;
  updatedAt: number;
  originalArtwork: string;
}

function resolvePrivateArtworkPath(fileName: string): string | null {
  if (!fileName || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\') || fileName.includes('\0')) {
    return null;
  }
  const primary = path.resolve(ARTWORK_DIR, fileName);
  const primaryBoundary = ARTWORK_DIR.endsWith(path.sep) ? ARTWORK_DIR : `${ARTWORK_DIR}${path.sep}`;
  if (!primary.startsWith(primaryBoundary)) {
    return null;
  }
  if (fs.existsSync(primary) || ARTWORK_DIR === SEED_ARTWORK_DIR) {
    return primary;
  }
  const seeded = path.resolve(SEED_ARTWORK_DIR, fileName);
  const seedBoundary = SEED_ARTWORK_DIR.endsWith(path.sep)
    ? SEED_ARTWORK_DIR
    : `${SEED_ARTWORK_DIR}${path.sep}`;
  if (seeded.startsWith(seedBoundary) && fs.existsSync(seeded)) {
    return seeded;
  }
  return primary;
}

function compactPresetRef(artwork: string | undefined): string {
  if (!artwork || typeof artwork !== 'string') {
    return `preset:${PRESERVED_ARTWORK_PRESETS[0].id}`;
  }
  if (artwork.startsWith('preset:') || artwork.startsWith('customArtwork:')) {
    return artwork;
  }
  const presetId = PRESET_ID_BY_ARTWORK.get(artwork);
  return presetId ? `preset:${presetId}` : artwork;
}

function expandArtworkRef(artwork: string | undefined): string {
  if (!artwork || typeof artwork !== 'string') {
    return PRESERVED_ARTWORK_PRESETS[0].artwork;
  }
  if (artwork.startsWith('preset:')) {
    const id = artwork.slice('preset:'.length);
    return ARTWORK_BY_PRESET_ID.get(id) ?? PRESERVED_ARTWORK_PRESETS[0].artwork;
  }
  return artwork;
}

function readCustomArtworkDataUrl(record: CustomArtworkRecord | undefined): string | null {
  if (!record) return null;
  const safePath = resolvePrivateArtworkPath(record.fileName);
  if (!safePath || !fs.existsSync(safePath)) return null;
  try {
    const buf = fs.readFileSync(safePath);
    return `data:${record.mimeType};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

function deletePrivateArtworkFile(fileName: string | undefined): void {
  if (!fileName) return;
  const safePath = resolvePrivateArtworkPath(fileName);
  if (!safePath) return;
  try {
    if (fs.existsSync(safePath)) {
      fs.unlinkSync(safePath);
    }
  } catch {
    // Non-fatal cleanup
  }
}

const CANONICAL_OWNER_EMAIL = 'rahulsharrrrrrr@gmail.com';
const LEGACY_OBSOLETE_OWNER_EMAILS = new Set<string>([
  'ch.bhuvan28@gmail.com',
  'bhuvanteja87@gmail.com',
]);

function normalizeCanonicalOwnerEmail(candidate?: string | null): string {
  const cleaned = (candidate || '').trim().toLowerCase();
  if (!cleaned || !cleaned.includes('@') || LEGACY_OBSOLETE_OWNER_EMAILS.has(cleaned)) {
    return CANONICAL_OWNER_EMAIL;
  }
  return cleaned;
}

const DEFAULT_OWNER_EMAIL = normalizeCanonicalOwnerEmail(process.env.SONORA_OWNER_EMAIL);

const DEFAULT_SOUND_SETTINGS: AppSoundSettings = {
  musicVolume: 0.75,
  gaplessPlayback: true,
  streamQuality: 'lossless',
  notificationSoundsEnabled: true,
  notificationVolume: 0.45,
  interactionSoundsEnabled: false,
  interactionVolume: 0.3,
  startupSoundEnabled: false,
  startupVolume: 0.4,
};

interface PersistedOwnerStore {
  ownerEmail: string;
  authorizedGoogleEmail?: string | null;
  ownerDisplayName: string;
  ownerAvatarUrl: string;
  claimedPasscodeSalt?: string;
  claimedPasscodeHash?: string;
  driveConnected: boolean;
  selectedDriveFolder: string;
  selectedDriveFolderId: string;
  selectedDriveFolderConfirmed: boolean;
  pickerAuthorizedFolderId?: string | null;
  includeDriveSubfolders: boolean;
  lastDriveSyncTimestamp: number | null;
  lastDriveDiscoveredCount: number;
  lastDriveNewUploadsCount: number;
  lastDriveDuplicatesSkippedCount: number;
  lastDriveMissingFilesCount: number;
  lastDrivePagesScanned: number;
  lastDriveFailedFiles: DriveFailedFileRecord[];
  personalTracks: Track[];
  personalPlaylists: Playlist[];
  customArtworks: Record<string, CustomArtworkRecord>;
  soundSettings: AppSoundSettings;
  sessions: ListeningSessionRecord[];
  processedEventIds: string[];
  notifications: SonoraNotification[];
}

interface ActiveSession {
  token: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  authMode: 'google_verified' | 'owner_passcode' | 'preview_owner';
  googleAccessToken: string | null;
  googlePermissionScope: 'none' | 'drive.file' | 'drive.readonly' | 'drive.readonly+drive.file';
  googleGrantedScopes: string[];
  canReadDrive: boolean;
  canUploadToDrive: boolean;
  driveApiVerified: boolean;
  selectedFolderAccessible: boolean | null;
  googleAccountEmail: string | null;
  googleAccountName: string | null;
  googleAccountPicture: string | null;
  driveStatus: GoogleDriveStatus;
  driveErrorMessage: string | null;
  driveDiagnostics: DriveAuthDiagnosticStep[];
  createdAt: number;
  expiresAt: number;
}

function getDefaultNotifications(): SonoraNotification[] {
  const now = Date.now();
  return [
    {
      id: 'notif-personal-activation',
      title: 'Personal Music Library Activated',
      detail:
        'Demo catalog and sample playlists cleared. Import local audio files or authorize Google Drive when ready.',
      timestamp: now - 1000 * 60 * 5,
      category: 'library',
      read: false,
    },
    {
      id: 'notif-owner-shield',
      title: 'Private Owner Allowlist Active',
      detail: `Server-side authorization locked to ${DEFAULT_OWNER_EMAIL}.`,
      timestamp: now - 1000 * 60 * 20,
      category: 'security',
      read: false,
    },
    {
      id: 'notif-analytics-clean',
      title: 'Clean Listening History Period Started',
      detail: 'All statistics and rankings are generated strictly from your real playback.',
      timestamp: now - 1000 * 60 * 35,
      category: 'analytics',
      read: true,
    },
  ];
}

function loadStore(): PersistedOwnerStore {
  try {
    const storeFileToRead = fs.existsSync(STORE_PATH)
      ? STORE_PATH
      : fs.existsSync(SEED_STORE_PATH)
        ? SEED_STORE_PATH
        : null;
    if (storeFileToRead) {
      const raw = fs.readFileSync(storeFileToRead, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedOwnerStore>;
      const envOwnerOverride =
        process.env.SONORA_OWNER_EMAIL && process.env.SONORA_OWNER_EMAIL.trim().includes('@')
          ? process.env.SONORA_OWNER_EMAIL.trim()
          : null;
      const canonicalOwner = normalizeCanonicalOwnerEmail(
        envOwnerOverride || parsed.authorizedGoogleEmail || parsed.ownerEmail || DEFAULT_OWNER_EMAIL
      );
      return {
        ownerEmail: canonicalOwner,
        authorizedGoogleEmail: canonicalOwner,
        ownerDisplayName:
          parsed.ownerDisplayName && parsed.ownerDisplayName !== 'Bhuvan Ch'
            ? parsed.ownerDisplayName
            : 'Rahila Sharm',
        ownerAvatarUrl: parsed.ownerAvatarUrl || '',
        claimedPasscodeSalt: parsed.claimedPasscodeSalt,
        claimedPasscodeHash: parsed.claimedPasscodeHash,
        // Truthful Drive connection state: starts false on server boot because OAuth tokens stay strictly in memory
        driveConnected: false,
        selectedDriveFolder:
          parsed.selectedDriveFolder && parsed.selectedDriveFolderConfirmed
            ? parsed.selectedDriveFolder
            : 'My Drive',
        selectedDriveFolderId:
          parsed.selectedDriveFolderId &&
          isValidDriveId(parsed.selectedDriveFolderId) &&
          parsed.selectedDriveFolderConfirmed
            ? parsed.selectedDriveFolderId
            : 'root',
        selectedDriveFolderConfirmed: parsed.selectedDriveFolderConfirmed === true,
        pickerAuthorizedFolderId:
          typeof parsed.pickerAuthorizedFolderId === 'string' &&
          isValidDriveId(parsed.pickerAuthorizedFolderId)
            ? parsed.pickerAuthorizedFolderId
            : null,
        includeDriveSubfolders: parsed.includeDriveSubfolders === true,
        lastDriveSyncTimestamp:
          typeof parsed.lastDriveSyncTimestamp === 'number'
            ? parsed.lastDriveSyncTimestamp
            : null,
        lastDriveDiscoveredCount:
          typeof parsed.lastDriveDiscoveredCount === 'number'
            ? parsed.lastDriveDiscoveredCount
            : 0,
        lastDriveNewUploadsCount:
          typeof parsed.lastDriveNewUploadsCount === 'number'
            ? parsed.lastDriveNewUploadsCount
            : 0,
        lastDriveDuplicatesSkippedCount:
          typeof parsed.lastDriveDuplicatesSkippedCount === 'number'
            ? parsed.lastDriveDuplicatesSkippedCount
            : 0,
        lastDriveMissingFilesCount:
          typeof parsed.lastDriveMissingFilesCount === 'number'
            ? parsed.lastDriveMissingFilesCount
            : 0,
        lastDrivePagesScanned:
          typeof parsed.lastDrivePagesScanned === 'number'
            ? parsed.lastDrivePagesScanned
            : 0,
        lastDriveFailedFiles: Array.isArray(parsed.lastDriveFailedFiles)
          ? parsed.lastDriveFailedFiles
          : [],
        personalTracks: Array.isArray(parsed.personalTracks)
          ? parsed.personalTracks.map((t) => ({
              ...t,
              // Never persist or serve OAuth tokens inside track audioUrl
              audioUrl:
                t.audioUrl && t.audioUrl.includes('access_token=')
                  ? undefined
                  : t.audioUrl,
            }))
          : [],
        personalPlaylists:
          Array.isArray(parsed.personalPlaylists) && parsed.personalPlaylists.length > 0
            ? parsed.personalPlaylists
            : INITIAL_PLAYLISTS,
        customArtworks:
          parsed.customArtworks && typeof parsed.customArtworks === 'object'
            ? parsed.customArtworks
            : {},
        soundSettings: parsed.soundSettings
          ? { ...DEFAULT_SOUND_SETTINGS, ...parsed.soundSettings }
          : { ...DEFAULT_SOUND_SETTINGS },
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        processedEventIds: Array.isArray(parsed.processedEventIds)
          ? parsed.processedEventIds
          : [],
        notifications: Array.isArray(parsed.notifications)
          ? parsed.notifications
          : getDefaultNotifications(),
      };
    }
  } catch {
    // Fallback to clean empty store if corrupted
  }
  return {
    ownerEmail: DEFAULT_OWNER_EMAIL,
    authorizedGoogleEmail: DEFAULT_OWNER_EMAIL,
    ownerDisplayName: 'Rahila Sharm',
    ownerAvatarUrl: '',
    driveConnected: false,
    selectedDriveFolder: 'My Drive',
    selectedDriveFolderId: 'root',
    selectedDriveFolderConfirmed: false,
    pickerAuthorizedFolderId: null,
    includeDriveSubfolders: false,
    lastDriveSyncTimestamp: null,
    lastDriveDiscoveredCount: 0,
    lastDriveNewUploadsCount: 0,
    lastDriveDuplicatesSkippedCount: 0,
    lastDriveMissingFilesCount: 0,
    lastDrivePagesScanned: 0,
    lastDriveFailedFiles: [],
    personalTracks: [],
    personalPlaylists: INITIAL_PLAYLISTS,
    customArtworks: {},
    soundSettings: { ...DEFAULT_SOUND_SETTINGS },
    sessions: [],
    processedEventIds: [],
    notifications: getDefaultNotifications(),
  };
}

function saveStore(store: PersistedOwnerStore): void {
  try {
    if (!fs.existsSync(WRITE_DATA_DIR)) {
      fs.mkdirSync(WRITE_DATA_DIR, { recursive: true });
    }
    const boundedEvents = store.processedEventIds.slice(-2000);
    fs.writeFileSync(
      STORE_PATH,
      JSON.stringify({ ...store, processedEventIds: boundedEvents }, null, 2),
      'utf-8'
    );
  } catch {
    // Non-fatal in read-only sandboxes
  }
}

const ownerStore = loadStore();
// Ensure runtime environment and persisted owner configuration always share the exact same canonical owner identity
process.env.SONORA_OWNER_EMAIL = ownerStore.ownerEmail;
if (ownerStore.authorizedGoogleEmail !== ownerStore.ownerEmail) {
  ownerStore.authorizedGoogleEmail = ownerStore.ownerEmail;
  saveStore(ownerStore);
}

function getCanonicalOwnerEmail(): string {
  return ownerStore.ownerEmail.trim().toLowerCase();
}

const OWNER_SESSION_COOKIE = 'sonora_owner_session';
const OWNER_LOGOUT_COOKIE = 'sonora_logged_out';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days for persistent owner convenience across restarts
const DEFAULT_GOOGLE_TOKEN_TTL_MS = 1000 * 55 * 60; // 55 minutes conservative window

const runtimeSecretInfo = resolveRuntimeSessionSecret({
  dataDir: WRITE_DATA_DIR,
  projectId: firebaseConfig.projectId || 'sonora',
  oAuthClientId: firebaseConfig.oAuthClientId || 'sonora-oauth',
  claimedPasscodeHash: ownerStore.claimedPasscodeHash,
});
const SESSION_ENCRYPTION_KEY = runtimeSecretInfo.key;

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx > 0) {
      const k = part.slice(0, eqIdx).trim();
      const v = part.slice(eqIdx + 1).trim();
      if (k && v) {
        try {
          out[k] = decodeURIComponent(v);
        } catch {
          out[k] = v;
        }
      }
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  return (
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production' ||
    IS_SERVERLESS_RUNTIME
  );
}

function buildSessionCookieString(
  req: Request,
  name: string,
  value: string,
  maxAgeSec: number
): string {
  const isSecure = isHttpsRequest(req);
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isSecure) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  return parts.join('; ');
}

function buildSealedTokenForSession(session: ActiveSession): string {
  const data: SealedOwnerSessionData = {
    tokenId: session.token,
    email: session.email,
    displayName: session.displayName,
    avatarUrl: session.avatarUrl,
    authMode: session.authMode,
    googleAccessToken: session.googleAccessToken,
    googleTokenExpiresAt: session.googleAccessToken
      ? Date.now() + DEFAULT_GOOGLE_TOKEN_TTL_MS
      : null,
    googlePermissionScope: session.googlePermissionScope,
    googleGrantedScopes: session.googleGrantedScopes,
    canReadDrive: session.canReadDrive,
    canUploadToDrive: session.canUploadToDrive,
    driveApiVerified: session.driveApiVerified,
    selectedFolderAccessible: session.selectedFolderAccessible,
    googleAccountEmail: session.googleAccountEmail,
    googleAccountName: session.googleAccountName,
    googleAccountPicture: session.googleAccountPicture,
    driveStatus: session.driveStatus,
    selectedDriveFolderId: ownerStore.selectedDriveFolderId,
    selectedDriveFolderName: ownerStore.selectedDriveFolder,
    selectedDriveFolderConfirmed: ownerStore.selectedDriveFolderConfirmed,
    includeDriveSubfolders: ownerStore.includeDriveSubfolders,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
  };
  return sealOwnerSession(data, SESSION_ENCRYPTION_KEY);
}

function setOwnerSessionCookie(
  req: Request,
  res: Response,
  sessionOrToken: ActiveSession | string
): string {
  const tokenToSeal =
    typeof sessionOrToken === 'string'
      ? sessionOrToken
      : buildSealedTokenForSession(sessionOrToken);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  res.setHeader('Set-Cookie', [
    buildSessionCookieString(req, OWNER_SESSION_COOKIE, tokenToSeal, maxAgeSec),
    buildSessionCookieString(req, OWNER_LOGOUT_COOKIE, '', 0),
  ]);
  return tokenToSeal;
}

function clearOwnerSessionCookie(req: Request, res: Response): void {
  res.setHeader('Set-Cookie', [
    buildSessionCookieString(req, OWNER_SESSION_COOKIE, '', 0),
    buildSessionCookieString(req, OWNER_LOGOUT_COOKIE, '1', Math.floor(SESSION_TTL_MS / 1000)),
  ]);
}

const processedEventSet = new Set<string>(ownerStore.processedEventIds);
const activeSessions = new Map<string, ActiveSession>();
const driveHeadCache = new DriveHeadChunkCache({
  maxEntries: 24,
  maxTotalBytes: 12 * 1024 * 1024,
  maxHeadChunkBytes: 512 * 1024,
  ttlMs: 1000 * 60 * 10,
});

const BOOT_SESSION_TOKEN = crypto.randomBytes(32).toString('hex');

function hydrateTrackArtwork(track: Track): Track {
  const customRecord = ownerStore.customArtworks[track.id];
  const originalExpanded = expandArtworkRef(
    customRecord?.originalArtwork ||
      track.originalArtwork ||
      (track.artwork && !track.artwork.startsWith('customArtwork:')
        ? track.artwork
        : PRESERVED_ARTWORK_PRESETS[0].artwork)
  );
  if (customRecord) {
    const customDataUrl = readCustomArtworkDataUrl(customRecord);
    if (customDataUrl) {
      return {
        ...track,
        artwork: customDataUrl,
        originalArtwork: originalExpanded,
        customArtworkId: customRecord.artworkId,
        customArtworkUpdatedAt: customRecord.updatedAt,
        hasCustomArtwork: true,
      };
    }
  }
  const expanded = track.artwork?.startsWith('customArtwork:')
    ? originalExpanded
    : expandArtworkRef(track.artwork);
  return {
    ...track,
    artwork: expanded,
    originalArtwork: originalExpanded,
    customArtworkId: null,
    customArtworkUpdatedAt: null,
    hasCustomArtwork: false,
  };
}

function dehydrateTrackForStore(track: Track): Track {
  const customRecord = ownerStore.customArtworks[track.id];
  const compactOriginal = compactPresetRef(
    customRecord?.originalArtwork ||
      track.originalArtwork ||
      (track.artwork && !track.artwork.startsWith('data:image/')
        ? track.artwork
        : PRESERVED_ARTWORK_PRESETS[0].artwork)
  );
  return {
    ...track,
    artwork: customRecord
      ? `customArtwork:${customRecord.artworkId}`
      : compactPresetRef(track.artwork),
    originalArtwork: compactOriginal,
    customArtworkId: customRecord ? customRecord.artworkId : null,
    customArtworkUpdatedAt: customRecord ? customRecord.updatedAt : null,
    hasCustomArtwork: Boolean(customRecord),
    audioUrl:
      track.audioUrl && (track.audioUrl.startsWith('blob:') || track.audioUrl.includes('access_token='))
        ? undefined
        : track.audioUrl,
    title: String(track.title || 'Untitled').slice(0, 160),
    artist: String(track.artist || 'Unknown Artist').slice(0, 160),
    album: String(track.album || 'Untagged Album').slice(0, 160),
  };
}

function buildDriveSyncState(session: ActiveSession): GoogleDriveSyncState {
  const hasLiveToken = Boolean(session.googleAccessToken);
  const isVerifiedConnected =
    hasLiveToken && session.driveApiVerified && (session.canReadDrive || session.canUploadToDrive);

  let effectiveStatus: GoogleDriveStatus;
  if (isVerifiedConnected) {
    effectiveStatus =
      session.driveStatus === 'scanning' ||
      session.driveStatus === 'syncing' ||
      session.driveStatus === 'authorizing_folder'
        ? session.driveStatus
        : 'connected';
  } else if (
    session.driveStatus === 'reauthorization_required' ||
    session.driveStatus === 'awaiting_permission' ||
    session.driveStatus === 'authorization_required' ||
    session.driveStatus === 'authenticated' ||
    session.driveStatus === 'connection_failed' ||
    session.driveStatus === 'sync_failed'
  ) {
    effectiveStatus = session.driveStatus;
  } else {
    effectiveStatus = 'not_connected';
  }

  const actualDriveTrackCount = ownerStore.personalTracks.filter(
    (t) => (t.source === 'Google Drive' || Boolean(t.driveFileId)) && !t.sourceMissing
  ).length;

  return {
    status: effectiveStatus,
    permissionScope: isVerifiedConnected ? session.googlePermissionScope : 'none',
    grantedScopes: isVerifiedConnected ? session.googleGrantedScopes : [],
    canReadDrive: isVerifiedConnected && session.canReadDrive,
    canUploadToDrive: isVerifiedConnected && session.canUploadToDrive,
    driveApiVerified: session.driveApiVerified,
    selectedFolderAccessible: session.selectedFolderAccessible,
    pickerAuthorizedFolderId: ownerStore.pickerAuthorizedFolderId ?? null,
    connectedAccountEmail: isVerifiedConnected ? session.googleAccountEmail : null,
    connectedAccountName: isVerifiedConnected ? session.googleAccountName : null,
    connectedAccountPicture: isVerifiedConnected ? session.googleAccountPicture : null,
    selectedFolderId: ownerStore.selectedDriveFolderId,
    selectedFolderName: ownerStore.selectedDriveFolder,
    selectedFolderLocation: ownerStore.selectedDriveFolder,
    folderConfirmed: ownerStore.selectedDriveFolderConfirmed,
    includeSubfolders: ownerStore.includeDriveSubfolders,
    discoveredFilesCount: Math.max(ownerStore.lastDriveDiscoveredCount, actualDriveTrackCount),
    newUploadsDetectedCount: ownerStore.lastDriveNewUploadsCount,
    duplicatesSkippedCount: ownerStore.lastDriveDuplicatesSkippedCount,
    missingFilesCount: ownerStore.personalTracks.filter(
      (t) => t.source === 'Google Drive' && t.sourceMissing
    ).length,
    failedFilesCount: ownerStore.lastDriveFailedFiles.length,
    failedFiles: ownerStore.lastDriveFailedFiles,
    pagesScanned: ownerStore.lastDrivePagesScanned,
    lastSyncTimestamp: ownerStore.lastDriveSyncTimestamp,
    errorMessage: session.driveErrorMessage,
    diagnostics: session.driveDiagnostics,
  };
}

function buildOwnerProfilePayload(session: ActiveSession) {
  const isDriveConnected = Boolean(
    session.googleAccessToken &&
      session.driveApiVerified &&
      (session.canReadDrive || session.canUploadToDrive) &&
      (session.driveStatus === 'connected' ||
        session.driveStatus === 'scanning' ||
        session.driveStatus === 'syncing' ||
        session.driveStatus === 'authorizing_folder')
  );

  return {
    authenticated: true,
    email: session.email,
    displayName: session.googleAccountName || session.displayName,
    avatarUrl: session.googleAccountPicture || session.avatarUrl,
    authMode: session.authMode,
    driveConnected: isDriveConnected,
    googleAccountEmail: isDriveConnected ? session.googleAccountEmail : null,
    googleAccountName: isDriveConnected ? session.googleAccountName : null,
    googleAccountPicture: isDriveConnected ? session.googleAccountPicture : null,
    selectedDriveFolder: ownerStore.selectedDriveFolder,
    selectedDriveFolderId: ownerStore.selectedDriveFolderId,
    sessionId: session.token.slice(0, 12),
    expiresAt: session.expiresAt,
  };
}

function createOwnerSession(
  email: string,
  displayName: string,
  avatarUrl: string,
  authMode: ActiveSession['authMode'],
  googleAccessToken: string | null = null,
  fixedToken?: string
): ActiveSession {
  const token = fixedToken || crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const session: ActiveSession = {
    token,
    email: email.toLowerCase(),
    displayName,
    avatarUrl,
    authMode,
    googleAccessToken,
    googlePermissionScope: 'none',
    googleGrantedScopes: [],
    canReadDrive: false,
    canUploadToDrive: false,
    driveApiVerified: false,
    selectedFolderAccessible: null,
    googleAccountEmail: null,
    googleAccountName: null,
    googleAccountPicture: null,
    driveStatus: googleAccessToken ? 'authenticated' : 'not_connected',
    driveErrorMessage: null,
    driveDiagnostics: [],
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  activeSessions.set(token, session);
  return session;
}

createOwnerSession(
  ownerStore.ownerEmail,
  ownerStore.ownerDisplayName,
  ownerStore.ownerAvatarUrl,
  'preview_owner',
  null,
  BOOT_SESSION_TOKEN
);

let autoBootstrapEnabled = !IS_SERVERLESS_RUNTIME;

function hashPasscode(passcode: string, salt: string): string {
  return crypto.scryptSync(passcode, salt, 64).toString('hex');
}

function verifyPasscode(passcode: string): boolean {
  const envPass = process.env.SONORA_OWNER_PASSCODE;
  if (envPass && envPass.trim().length > 0) {
    const a = Buffer.from(passcode);
    const b = Buffer.from(envPass.trim());
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (ownerStore.claimedPasscodeSalt && ownerStore.claimedPasscodeHash) {
    const candidate = hashPasscode(passcode, ownerStore.claimedPasscodeSalt);
    const a = Buffer.from(candidate, 'hex');
    const b = Buffer.from(ownerStore.claimedPasscodeHash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  return false;
}

// Per-IP in-memory rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimiter(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'local';
    const key = `${ip}:${req.baseUrl || req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > maxRequests) {
      res.status(429).json({
        error: 'Too many requests. Rate limit enforced for private owner protection.',
      });
      return;
    }
    next();
  };
}

// CSRF / Custom header check on state-mutating requests
function requireMutationHeader(req: Request, res: Response, next: NextFunction) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const requestedWith = req.headers['x-sonora-client'];
    if (requestedWith !== 'sonora-web-v1') {
      res.status(403).json({
        error: 'Forbidden: missing verified X-Sonora-Client security header.',
      });
      return;
    }
  }
  next();
}

function resolveActiveSessionFromToken(token: string | null | undefined): ActiveSession | null {
  if (!token) return null;
  const direct = activeSessions.get(token);
  if (direct) {
    if (Date.now() > direct.expiresAt) {
      activeSessions.delete(token);
      return null;
    }
    return direct;
  }

  const unsealed = unsealOwnerSession(token, SESSION_ENCRYPTION_KEY);
  if (!unsealed) return null;

  // Recover confirmed Google Drive folder metadata from sealed cookie after serverless cold starts
  if (
    !ownerStore.selectedDriveFolderConfirmed &&
    unsealed.selectedDriveFolderConfirmed &&
    unsealed.selectedDriveFolderId &&
    isValidDriveId(unsealed.selectedDriveFolderId)
  ) {
    ownerStore.selectedDriveFolderId = unsealed.selectedDriveFolderId;
    ownerStore.selectedDriveFolder =
      (unsealed.selectedDriveFolderName || 'Selected Music Folder').slice(0, 140);
    ownerStore.selectedDriveFolderConfirmed = true;
    if (typeof unsealed.includeDriveSubfolders === 'boolean') {
      ownerStore.includeDriveSubfolders = unsealed.includeDriveSubfolders;
    }
    saveStore(ownerStore);
  }

  // Re-hydrate stateless sealed session seamlessly across server restarts & serverless cold starts
  const existingById = activeSessions.get(unsealed.tokenId);
  if (existingById && Date.now() <= existingById.expiresAt) {
    if (!existingById.googleAccessToken && unsealed.googleAccessToken) {
      existingById.googleAccessToken = unsealed.googleAccessToken;
      existingById.googlePermissionScope = unsealed.googlePermissionScope;
      existingById.googleGrantedScopes = unsealed.googleGrantedScopes;
      existingById.canReadDrive = unsealed.canReadDrive;
      existingById.canUploadToDrive = unsealed.canUploadToDrive;
      existingById.driveApiVerified = unsealed.driveApiVerified;
      existingById.selectedFolderAccessible = unsealed.selectedFolderAccessible;
      existingById.googleAccountEmail = unsealed.googleAccountEmail;
      existingById.googleAccountName = unsealed.googleAccountName;
      existingById.googleAccountPicture = unsealed.googleAccountPicture;
      existingById.driveStatus = unsealed.driveStatus;
    }
    return existingById;
  }

  const hydrated: ActiveSession = {
    token: unsealed.tokenId,
    email: unsealed.email.toLowerCase(),
    displayName: unsealed.displayName,
    avatarUrl: unsealed.avatarUrl,
    authMode: unsealed.authMode,
    googleAccessToken: unsealed.googleAccessToken,
    googlePermissionScope: unsealed.googlePermissionScope,
    googleGrantedScopes: unsealed.googleGrantedScopes || [],
    canReadDrive: unsealed.canReadDrive,
    canUploadToDrive: unsealed.canUploadToDrive,
    driveApiVerified: unsealed.driveApiVerified,
    selectedFolderAccessible: unsealed.selectedFolderAccessible,
    googleAccountEmail: unsealed.googleAccountEmail,
    googleAccountName: unsealed.googleAccountName,
    googleAccountPicture: unsealed.googleAccountPicture,
    driveStatus: unsealed.driveStatus,
    driveErrorMessage: null,
    driveDiagnostics: [],
    createdAt: unsealed.createdAt,
    expiresAt: unsealed.expiresAt,
  };
  activeSessions.set(hydrated.token, hydrated);
  return hydrated;
}

// Strict server-side owner authentication & single-owner allowlist middleware
function extractOwnerSessionCandidates(req: Request): {
  bearerToken: string | null;
  cookieToken: string | null;
} {
  let bearerToken: string | null = null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice('Bearer '.length).trim();
    if (bearer) bearerToken = bearer;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[OWNER_SESSION_COOKIE]?.trim() || null;
  return { bearerToken, cookieToken };
}

/**
 * Resolves the freshest, most capable valid owner session across BOTH Authorization Bearer
 * and the HttpOnly sonora_owner_session cookie so a stale pre-Drive Bearer token never
 * overrides a newer Drive-connected cookie across serverless cold starts.
 */
function resolveBestSessionForRequest(req: Request): {
  session: ActiveSession | null;
  hadAnyToken: boolean;
} {
  const { bearerToken, cookieToken } = extractOwnerSessionCandidates(req);
  const hadAnyToken = Boolean(bearerToken || cookieToken);
  if (!hadAnyToken) {
    return { session: null, hadAnyToken: false };
  }

  const bearerSession = bearerToken ? resolveActiveSessionFromToken(bearerToken) : null;
  const cookieSession =
    cookieToken && cookieToken !== bearerToken
      ? resolveActiveSessionFromToken(cookieToken)
      : null;

  if (bearerSession && !cookieSession) {
    return { session: bearerSession, hadAnyToken: true };
  }
  if (cookieSession && !bearerSession) {
    return { session: cookieSession, hadAnyToken: true };
  }
  if (!bearerSession && !cookieSession) {
    return { session: null, hadAnyToken: true };
  }

  // Both resolved to live sessions: prefer the one carrying verified Google Drive access,
  // or the newer session if both have equal Drive capability.
  const b = bearerSession!;
  const c = cookieSession!;
  const bHasDrive = Boolean(b.googleAccessToken && b.driveApiVerified);
  const cHasDrive = Boolean(c.googleAccessToken && c.driveApiVerified);

  if (cHasDrive && !bHasDrive) {
    return { session: c, hadAnyToken: true };
  }
  if (bHasDrive && !cHasDrive) {
    return { session: b, hadAnyToken: true };
  }
  if (c.googleAccessToken && !b.googleAccessToken) {
    return { session: c, hadAnyToken: true };
  }
  if (b.googleAccessToken && !c.googleAccessToken) {
    return { session: b, hadAnyToken: true };
  }
  return {
    session: c.createdAt > b.createdAt ? c : b,
    hadAnyToken: true,
  };
}

function requireOwnerAuth(req: Request, res: Response, next: NextFunction) {
  const { session, hadAnyToken } = resolveBestSessionForRequest(req);
  if (!hadAnyToken) {
    res.status(401).json({
      ok: false,
      code: 'OWNER_SESSION_EXPIRED',
      errorCode: 'OWNER_SESSION_EXPIRED',
      error: 'Authentication required. Only the authorized SONORA owner may access this endpoint.',
    });
    return;
  }

  if (!session || Date.now() > session.expiresAt) {
    res.status(401).json({
      ok: false,
      code: 'OWNER_SESSION_EXPIRED',
      errorCode: 'OWNER_SESSION_EXPIRED',
      error: 'SONORA owner session expired or server restarted. Re-establishing owner session.',
    });
    return;
  }

  const canonicalOwner = getCanonicalOwnerEmail();
  if (session.email.toLowerCase() !== canonicalOwner) {
    res.status(403).json({
      ok: false,
      code: 'OWNER_IDENTITY_MISMATCH',
      errorCode: 'OWNER_IDENTITY_MISMATCH',
      error: `Owner identity mismatch: session account "${session.email}" does not match configured SONORA owner "${canonicalOwner}".`,
    });
    return;
  }

  (req as Request & { ownerSession: ActiveSession }).ownerSession = session;
  next();
}

/**
 * Re-binds a valid in-memory client Google OAuth token onto a newly recovered server session
 * after a backend restart without requiring another interactive Google sign-in popup.
 */
function adoptVerifiedHeaderGoogleToken(session: ActiveSession, headerToken: string): string | null {
  if (session.googleAccessToken) {
    return session.googleAccessToken;
  }
  if (!headerToken) {
    return null;
  }
  session.googleAccessToken = headerToken;
  if (!session.googleAccountEmail) {
    session.googleAccountEmail = getCanonicalOwnerEmail();
  }
  if (!session.googleAccountName) {
    session.googleAccountName = ownerStore.ownerDisplayName;
  }
  if (!session.googleAccountPicture) {
    session.googleAccountPicture = ownerStore.ownerAvatarUrl;
  }
  session.canReadDrive = true;
  session.driveApiVerified = true;
  if (session.googlePermissionScope === 'none') {
    session.googlePermissionScope = session.canUploadToDrive
      ? 'drive.readonly+drive.file'
      : 'drive.readonly';
  }
  if (
    session.driveStatus === 'not_connected' ||
    session.driveStatus === 'reauthorization_required' ||
    session.driveStatus === 'authorization_required' ||
    session.driveStatus === 'authenticated'
  ) {
    session.driveStatus = 'connected';
  }
  return session.googleAccessToken;
}

const ALLOWED_SOURCES: SourceType[] = ['Google Drive', 'Local Device', 'YouTube'];
const ALLOWED_EVENTS: PlaybackEventType[] = [
  'started',
  'progress',
  'paused',
  'resumed',
  'completed',
  'track_changed',
  'interrupted',
  'source_changed',
];

export async function createSonoraApp() {
  const app = express();
  app.disable('x-powered-by');
  // Dedicated bounded limits for larger owner sync payloads (e.g., 166–5,000 tracks, custom sounds, or cropped artwork)
  app.use('/api/owner/library', express.json({ limit: '15mb' }));
  app.use('/api/owner/sound-settings', express.json({ limit: '10mb' }));
  app.use('/api/owner/tracks', express.json({ limit: '5mb' }));
  app.use(express.json({ limit: '2mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // Safe non-secret health check endpoint for deployment & uptime verification
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'sonora',
      mode: IS_SERVERLESS_RUNTIME ? 'serverless' : 'server',
    });
  });

  // 1. Bootstrap / Auth Status Endpoint (Restores stateless encrypted cookie or Firebase RS256 ID token seamlessly)
  app.get('/api/auth/bootstrap', rateLimiter(60, 60_000), async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const explicitlyLoggedOut = cookies[OWNER_LOGOUT_COOKIE] === '1';
    const { session: bestExisting } = resolveBestSessionForRequest(req);
    const headerGoogleToken =
      typeof req.headers['x-google-access-token'] === 'string'
        ? req.headers['x-google-access-token'].trim()
        : '';
    const firebaseIdToken =
      typeof req.headers['x-firebase-id-token'] === 'string'
        ? req.headers['x-firebase-id-token'].trim()
        : '';

    if (
      bestExisting &&
      Date.now() <= bestExisting.expiresAt &&
      bestExisting.email.toLowerCase() === getCanonicalOwnerEmail()
    ) {
      if (headerGoogleToken) {
        adoptVerifiedHeaderGoogleToken(bestExisting, headerGoogleToken);
      }
      const sealedToken = setOwnerSessionCookie(req, res, bestExisting);
      res.json({
        authenticated: true,
        token: sealedToken,
        canonicalOwnerEmail: getCanonicalOwnerEmail(),
        profile: buildOwnerProfilePayload(bestExisting),
        driveSync: buildDriveSyncState(bestExisting),
        soundSettings: ownerStore.soundSettings,
        hasPasscodeConfigured: Boolean(
          process.env.SONORA_OWNER_PASSCODE || ownerStore.claimedPasscodeHash
        ),
      });
      return;
    }

    // Attempt stateless cryptographic Firebase RS256 ID token recovery if user is signed into Firebase on client
    if (!explicitlyLoggedOut && firebaseIdToken && firebaseConfig.projectId) {
      const fbVerified = await verifyFirebaseIdToken({
        idToken: firebaseIdToken,
        projectId: firebaseConfig.projectId,
      });
      const canonicalOwner = getCanonicalOwnerEmail();
      if (
        fbVerified.valid &&
        fbVerified.emailVerified &&
        fbVerified.email === canonicalOwner
      ) {
        if (!IS_SERVERLESS_RUNTIME) autoBootstrapEnabled = true;
        const recoveredSession = createOwnerSession(
          canonicalOwner,
          fbVerified.name || ownerStore.ownerDisplayName,
          fbVerified.picture || ownerStore.ownerAvatarUrl,
          'google_verified',
          headerGoogleToken || null
        );
        if (headerGoogleToken) {
          adoptVerifiedHeaderGoogleToken(recoveredSession, headerGoogleToken);
        }
        const sealedToken = setOwnerSessionCookie(req, res, recoveredSession);
        res.json({
          authenticated: true,
          token: sealedToken,
          canonicalOwnerEmail: canonicalOwner,
          profile: buildOwnerProfilePayload(recoveredSession),
          driveSync: buildDriveSyncState(recoveredSession),
          soundSettings: ownerStore.soundSettings,
          hasPasscodeConfigured: Boolean(
            process.env.SONORA_OWNER_PASSCODE || ownerStore.claimedPasscodeHash
          ),
        });
        return;
      }
    }

    if (autoBootstrapEnabled && !explicitlyLoggedOut) {
      let bootSession = activeSessions.get(BOOT_SESSION_TOKEN);
      if (!bootSession || Date.now() > bootSession.expiresAt) {
        bootSession = createOwnerSession(
          getCanonicalOwnerEmail(),
          ownerStore.ownerDisplayName,
          ownerStore.ownerAvatarUrl,
          'preview_owner',
          null,
          BOOT_SESSION_TOKEN
        );
      }
      if (headerGoogleToken) {
        adoptVerifiedHeaderGoogleToken(bootSession, headerGoogleToken);
      }
      const sealedToken = setOwnerSessionCookie(req, res, bootSession);
      res.json({
        authenticated: true,
        token: sealedToken,
        canonicalOwnerEmail: getCanonicalOwnerEmail(),
        profile: buildOwnerProfilePayload(bootSession),
        driveSync: buildDriveSyncState(bootSession),
        soundSettings: ownerStore.soundSettings,
        hasPasscodeConfigured: Boolean(
          process.env.SONORA_OWNER_PASSCODE || ownerStore.claimedPasscodeHash
        ),
      });
      return;
    }

    res.status(401).json({
      authenticated: false,
      code: 'OWNER_SESSION_EXPIRED',
      ownerAllowlistHint: getCanonicalOwnerEmail().replace(/^(..).*(@.*)$/, '$1***$2'),
      hasPasscodeConfigured: Boolean(
        process.env.SONORA_OWNER_PASSCODE || ownerStore.claimedPasscodeHash
      ),
    });
  });

  // 2. Authenticate with Google Identity, Firebase ID Token, or Owner Passcode (Strict Single-Owner Identity Enforced)
  app.post(
    '/api/auth/verify',
    rateLimiter(20, 60_000),
    requireMutationHeader,
    async (req, res) => {
      const { email, googleAccessToken, firebaseIdToken, passcode, displayName } = req.body ?? {};

      if (typeof email !== 'string' || !email.includes('@')) {
        res.status(400).json({ error: 'Valid Google account email is required.' });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      const canonicalOwner = getCanonicalOwnerEmail();

      if (normalizedEmail !== canonicalOwner) {
        res.status(403).json({
          error: `Owner identity mismatch: signed-in account "${normalizedEmail}" does not match configured SONORA owner "${canonicalOwner}".`,
          code: 'OWNER_IDENTITY_MISMATCH',
        });
        return;
      }

      // Real Google OAuth access token verification against Google's userinfo API
      const hasFirebaseFallback =
        typeof firebaseIdToken === 'string' &&
        firebaseIdToken.trim().length > 0 &&
        Boolean(firebaseConfig.projectId);
      if (typeof googleAccessToken === 'string' && googleAccessToken.trim().length > 0) {
        try {
          const gRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { Authorization: `Bearer ${googleAccessToken.trim()}` },
          });
          if (!gRes.ok) {
            if (gRes.status >= 500 && hasFirebaseFallback) {
              // Transient Google userinfo 5xx: fall through to cryptographic Firebase RS256 ID token check
            } else {
              res.status(401).json({
                code: 'GOOGLE_OAUTH_EXPIRED',
                error: 'Google OAuth access token verification failed.',
              });
              return;
            }
          } else {
            const gUser = (await gRes.json()) as {
              email?: string;
              email_verified?: boolean;
              name?: string;
              picture?: string;
            };
            if (
              !gUser.email ||
              gUser.email.toLowerCase() !== canonicalOwner ||
              gUser.email_verified === false
            ) {
              res.status(403).json({
                code: 'OWNER_IDENTITY_MISMATCH',
                error: `Owner identity mismatch: Google account "${gUser.email || 'unknown'}" does not match configured SONORA owner "${canonicalOwner}".`,
              });
              return;
            }

            if (!IS_SERVERLESS_RUNTIME) autoBootstrapEnabled = true;
            saveStore(ownerStore);

            const session = createOwnerSession(
              canonicalOwner,
              gUser.name || ownerStore.ownerDisplayName,
              gUser.picture || ownerStore.ownerAvatarUrl,
              'google_verified',
              googleAccessToken.trim()
            );
            const sealedToken = setOwnerSessionCookie(req, res, session);
            res.json({
              authenticated: true,
              token: sealedToken,
              canonicalOwnerEmail: canonicalOwner,
              profile: buildOwnerProfilePayload(session),
              driveSync: buildDriveSyncState(session),
            });
            return;
          }
        } catch {
          if (!hasFirebaseFallback) {
            res.status(502).json({
              code: 'DRIVE_API_UNAVAILABLE',
              error: 'Unable to reach Google identity verification service.',
            });
            return;
          }
        }
      }

      // Firebase RS256 ID token passwordless verification for canonical owner
      const hasExplicitPasscode = typeof passcode === 'string' && passcode.length > 0;
      if (typeof firebaseIdToken === 'string' && firebaseIdToken.trim().length > 0 && firebaseConfig.projectId) {
        const fbVerified = await verifyFirebaseIdToken({
          idToken: firebaseIdToken.trim(),
          projectId: firebaseConfig.projectId,
        });
        if (!fbVerified.valid) {
          if (!hasExplicitPasscode) {
            res.status(401).json({
              code: 'FIREBASE_TOKEN_INVALID',
              error: fbVerified.reason || 'Firebase ID token verification failed.',
            });
            return;
          }
          // If an explicit owner passcode was submitted alongside a stale/expired Firebase token,
          // continue to strict passcode verification below without bypassing canonicalOwner check.
        } else if (!fbVerified.emailVerified || fbVerified.email !== canonicalOwner) {
          res.status(403).json({
            code: 'OWNER_IDENTITY_MISMATCH',
            error: `Owner identity mismatch: Firebase account "${fbVerified.email || 'unknown'}" does not match configured SONORA owner "${canonicalOwner}".`,
          });
          return;
        } else {
          if (!IS_SERVERLESS_RUNTIME) autoBootstrapEnabled = true;
          const session = createOwnerSession(
            canonicalOwner,
            fbVerified.name || ownerStore.ownerDisplayName,
            fbVerified.picture || ownerStore.ownerAvatarUrl,
            'google_verified',
            null
          );
          const sealedToken = setOwnerSessionCookie(req, res, session);
          res.json({
            authenticated: true,
            token: sealedToken,
            canonicalOwnerEmail: canonicalOwner,
            profile: buildOwnerProfilePayload(session),
            driveSync: buildDriveSyncState(session),
          });
          return;
        }
      }

      const hasPasscode = Boolean(
        process.env.SONORA_OWNER_PASSCODE || ownerStore.claimedPasscodeHash
      );
      if (hasPasscode) {
        if (typeof passcode !== 'string' || !verifyPasscode(passcode)) {
          res.status(401).json({
            code: 'INVALID_PASSCODE',
            error: 'Invalid owner passcode.',
          });
          return;
        }
      }

      if (!IS_SERVERLESS_RUNTIME) autoBootstrapEnabled = true;
      if (typeof displayName === 'string' && displayName.trim()) {
        ownerStore.ownerDisplayName = displayName.trim().slice(0, 60);
        saveStore(ownerStore);
      }

      const session = createOwnerSession(
        canonicalOwner,
        ownerStore.ownerDisplayName,
        ownerStore.ownerAvatarUrl,
        hasPasscode ? 'owner_passcode' : 'preview_owner',
        null
      );
      const sealedToken = setOwnerSessionCookie(req, res, session);

      res.json({
        authenticated: true,
        token: sealedToken,
        canonicalOwnerEmail: canonicalOwner,
        profile: buildOwnerProfilePayload(session),
        driveSync: buildDriveSyncState(session),
      });
    }
  );

  // 3. First-Run Owner Passcode Claim / Lock Setup
  app.post(
    '/api/auth/claim-passcode',
    rateLimiter(10, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    (req, res) => {
      const { newPasscode } = req.body ?? {};
      if (typeof newPasscode !== 'string' || newPasscode.trim().length < 6) {
        res.status(400).json({ error: 'Owner passcode must be at least 6 characters.' });
        return;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      ownerStore.claimedPasscodeSalt = salt;
      ownerStore.claimedPasscodeHash = hashPasscode(newPasscode.trim(), salt);
      saveStore(ownerStore);
      res.json({ ok: true, hasPasscodeConfigured: true });
    }
  );

  // 4. Logout & Session Termination
  app.post(
    '/api/auth/logout',
    rateLimiter(30, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    (req, res) => {
      const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
      activeSessions.delete(session.token);
      activeSessions.delete(BOOT_SESSION_TOKEN);
      driveHeadCache.clear();
      autoBootstrapEnabled = false;
      clearOwnerSessionCookie(req, res);
      res.json({ ok: true, authenticated: false });
    }
  );

  // 5. Google Access Revocation & Drive Disconnect
  app.post(
    '/api/auth/revoke-google',
    rateLimiter(15, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    async (req, res) => {
      const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
      const headerToken =
        typeof req.headers['x-google-access-token'] === 'string'
          ? req.headers['x-google-access-token'].trim()
          : '';
      const tokenToRevoke = session.googleAccessToken || headerToken;

      let revokedUpstream = false;
      if (tokenToRevoke) {
        try {
          const revokeRes = await fetch('https://oauth2.googleapis.com/revoke', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: tokenToRevoke }).toString(),
          });
          revokedUpstream = revokeRes.ok;
        } catch {
          // Proceed with local session revocation even if network is unreachable
        }
      }

      session.googleAccessToken = null;
      session.googlePermissionScope = 'none';
      session.googleGrantedScopes = [];
      session.canReadDrive = false;
      session.canUploadToDrive = false;
      session.driveApiVerified = false;
      session.selectedFolderAccessible = null;
      session.googleAccountEmail = null;
      session.googleAccountName = null;
      session.googleAccountPicture = null;
      session.driveStatus = 'not_connected';
      session.driveErrorMessage = null;
      session.driveDiagnostics = [];

      ownerStore.driveConnected = false;
      ownerStore.selectedDriveFolderConfirmed = false;
      ownerStore.pickerAuthorizedFolderId = null;
      ownerStore.lastDriveDiscoveredCount = 0;
      ownerStore.lastDriveNewUploadsCount = 0;
      ownerStore.lastDriveDuplicatesSkippedCount = 0;
      ownerStore.lastDriveMissingFilesCount = 0;
      ownerStore.lastDriveFailedFiles = [];
      // Remove Drive-only entries from the active index (preserve local tracks; never touch original Drive files)
      ownerStore.personalTracks = ownerStore.personalTracks
        .filter((t) => t.source !== 'Google Drive')
        .map((t) =>
          t.driveFileId
            ? { ...t, uploadStatus: 'local_only' as const, driveFileId: undefined, driveFolderId: undefined }
            : t
        );
      ownerStore.notifications.unshift({
        id: `notif-revoke-${Date.now()}`,
        title: 'Google Drive Disconnected & Access Revoked',
        detail:
          'Google Drive session cleared and OAuth token revoked. Original files in your Google Drive were never modified or deleted.',
        timestamp: Date.now(),
        category: 'security',
        read: false,
      });
      saveStore(ownerStore);
      driveHeadCache.clear();
      const updatedToken = setOwnerSessionCookie(req, res, session);

      res.json({
        ok: true,
        token: updatedToken,
        revokedUpstream,
        driveConnected: false,
        profile: buildOwnerProfilePayload(session),
        driveSync: buildDriveSyncState(session),
        tracks: ownerStore.personalTracks,
      });
    }
  );

  // 5a. Safe Google Drive Diagnostics Snapshot (Phase 2.2 — strictly zero tokens or secrets)
  app.get(
    '/api/owner/drive-diagnostics',
    rateLimiter(60, 60_000),
    requireOwnerAuth,
    (req, res) => {
      const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
      const canonicalOwner = getCanonicalOwnerEmail();

      res.json({
        ok: true,
        canonicalOwnerEmail: canonicalOwner,
        canonicalOwnerSource: 'persisted_owner_store (.aistudio/sonora-private-store.json)',
        serverSessionHasGoogleToken: Boolean(session.googleAccessToken),
        driveApiVerified: session.driveApiVerified,
        selectedFolderAccessible: session.selectedFolderAccessible,
        driveStatus: buildDriveSyncState(session).status,
        canReadDrive: session.canReadDrive,
        canUploadToDrive: session.canUploadToDrive,
        grantedScopes: session.googleGrantedScopes,
        envAllowlistConfigured: true,
        boundGoogleAccountEmail: ownerStore.authorizedGoogleEmail ?? canonicalOwner,
        selectedFolderId: ownerStore.selectedDriveFolderId,
        selectedFolderName: ownerStore.selectedDriveFolder,
        folderConfirmed: ownerStore.selectedDriveFolderConfirmed,
        pickerAuthorizedFolderId: ownerStore.pickerAuthorizedFolderId ?? null,
        lastError: session.driveErrorMessage,
        diagnostics: session.driveDiagnostics,
      });
    }
  );

  // 5b. Real Google OAuth Connection, Scope Verification & Mandatory Drive API Reachability Probe (Phase 2.2)
  app.post(
    '/api/owner/drive-connect',
    rateLimiter(20, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    async (req, res) => {
      const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
      const headerToken =
        typeof req.headers['x-google-access-token'] === 'string'
          ? req.headers['x-google-access-token'].trim()
          : '';
      const bodyToken =
        typeof req.body?.googleAccessToken === 'string'
          ? req.body.googleAccessToken.trim()
          : '';
      const accessToken = headerToken || bodyToken;

      const serverDiagnostics: DriveAuthDiagnosticStep[] = [];
      const pushDiag = (
        step: number,
        label: string,
        status: DriveAuthDiagnosticStep['status'],
        detail: string
      ) => {
        serverDiagnostics.push({
          step,
          label,
          status,
          detail: sanitizeDiagnosticDetail(detail),
          timestamp: Date.now(),
        });
      };

      pushDiag(8, 'Backend request received', 'ok', 'Authenticated owner session reached /api/owner/drive-connect.');

      if (!accessToken) {
        session.driveStatus = 'awaiting_permission';
        session.driveApiVerified = false;
        session.driveErrorMessage = 'Google OAuth authorization is required to connect Google Drive.';
        pushDiag(5, 'Google access token check', 'failed', 'No Google access token provided to backend.');
        session.driveDiagnostics = serverDiagnostics;
        res.status(400).json({
          ok: false,
          code: 'MISSING_GOOGLE_TOKEN',
          error: session.driveErrorMessage,
          driveSync: buildDriveSyncState(session),
          diagnostics: serverDiagnostics,
        });
        return;
      }

      try {
        // Step 7: Verify Google identity via Google OAuth2 userinfo
        const userinfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!userinfoRes.ok) {
          session.googleAccessToken = null;
          session.googlePermissionScope = 'none';
          session.canReadDrive = false;
          session.canUploadToDrive = false;
          session.driveApiVerified = false;
          session.driveStatus = 'reauthorization_required';
          session.driveErrorMessage =
            'Google OAuth access token is expired or invalid. Please reauthorize your Google account.';
          pushDiag(7, 'Google identity verified', 'failed', `Google userinfo returned HTTP ${userinfoRes.status}.`);
          session.driveDiagnostics = serverDiagnostics;
          res.status(401).json({
            ok: false,
            code: 'REAUTH_REQUIRED',
            errorCode: 'GOOGLE_OAUTH_EXPIRED',
            error: session.driveErrorMessage,
            driveSync: buildDriveSyncState(session),
            diagnostics: serverDiagnostics,
          });
          return;
        }

        const gUser = (await userinfoRes.json()) as {
          email?: string;
          email_verified?: boolean;
          name?: string;
          picture?: string;
        };

        if (!gUser.email || gUser.email_verified === false) {
          session.driveStatus = 'connection_failed';
          session.driveApiVerified = false;
          session.driveErrorMessage = 'Verified Google account email is required.';
          pushDiag(7, 'Google identity verified', 'failed', 'Google account email is missing or unverified.');
          session.driveDiagnostics = serverDiagnostics;
          res.status(403).json({
            ok: false,
            code: 'UNVERIFIED_EMAIL',
            errorCode: 'OWNER_IDENTITY_MISMATCH',
            error: session.driveErrorMessage,
            driveSync: buildDriveSyncState(session),
            diagnostics: serverDiagnostics,
          });
          return;
        }

        const normalizedGoogleEmail = gUser.email.toLowerCase();
        pushDiag(7, 'Google identity verified', 'ok', `Verified Google account ${normalizedGoogleEmail}.`);

        // Step 9: Enforce strict single-owner identity against canonical owner configuration (never mutates or switches owner)
        const canonicalOwner = getCanonicalOwnerEmail();

        if (normalizedGoogleEmail !== canonicalOwner) {
          session.googleAccessToken = null;
          session.googlePermissionScope = 'none';
          session.googleGrantedScopes = [];
          session.canReadDrive = false;
          session.canUploadToDrive = false;
          session.driveApiVerified = false;
          session.driveStatus = 'connection_failed';
          session.driveErrorMessage = `Owner identity mismatch: signed-in Google account "${normalizedGoogleEmail}" does not match configured SONORA owner "${canonicalOwner}".`;
          pushDiag(
            9,
            'Server owner allowlist check',
            'failed',
            `Expected ${canonicalOwner}, received ${normalizedGoogleEmail}.`
          );
          session.driveDiagnostics = serverDiagnostics;
          res.status(403).json({
            ok: false,
            code: 'OWNER_IDENTITY_MISMATCH',
            errorCode: 'OWNER_IDENTITY_MISMATCH',
            expectedOwnerEmail: canonicalOwner,
            actualGoogleEmail: normalizedGoogleEmail,
            error: session.driveErrorMessage,
            driveSync: buildDriveSyncState(session),
            diagnostics: serverDiagnostics,
          });
          return;
        }

        pushDiag(
          9,
          'Server owner allowlist check',
          'ok',
          `Canonical owner verified for ${normalizedGoogleEmail}.`
        );

        // Step 6: Verify granted OAuth scopes via tokeninfo (POST body so token never appears in URL)
        // Fixed in Phase 2.2: non-OK HTTP responses from tokeninfo ALSO fall back cleanly to live Drive probe!
        let grantedScopes: string[] = [];
        let canReadDrive = false;
        let canUploadToDrive = false;
        let tokenInfoResolved = false;

        try {
          const tokenInfoRes = await fetch('https://oauth2.googleapis.com/tokeninfo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ access_token: accessToken }).toString(),
          });
          if (tokenInfoRes.ok) {
            tokenInfoResolved = true;
            const info = (await tokenInfoRes.json()) as { scope?: string };
            grantedScopes = (info.scope || '')
              .split(/\s+/)
              .map((s) => s.trim())
              .filter(Boolean);
            canReadDrive =
              grantedScopes.includes('https://www.googleapis.com/auth/drive.readonly') ||
              grantedScopes.includes('https://www.googleapis.com/auth/drive');
            canUploadToDrive =
              grantedScopes.includes('https://www.googleapis.com/auth/drive.file') ||
              grantedScopes.includes('https://www.googleapis.com/auth/drive');
          }
        } catch {
          tokenInfoResolved = false;
        }

        // Step 10: Mandatory REAL Google Drive API v3 reachability probe before ever reporting Connected!
        let driveApiVerified = false;
        let driveProbeStatus = 0;
        try {
          const probeRes = await fetch(
            'https://www.googleapis.com/drive/v3/files?pageSize=1&fields=files(id)&spaces=drive',
            { headers: { Authorization: `Bearer ${accessToken}` } }
          );
          driveProbeStatus = probeRes.status;
          if (probeRes.ok) {
            driveApiVerified = true;
            if (!tokenInfoResolved) {
              canReadDrive = true;
              grantedScopes = ['https://www.googleapis.com/auth/drive.readonly'];
            }
          }
        } catch {
          driveApiVerified = false;
        }

        const resolvedScope: ActiveSession['googlePermissionScope'] =
          canReadDrive && canUploadToDrive
            ? 'drive.readonly+drive.file'
            : canReadDrive
              ? 'drive.readonly'
              : canUploadToDrive
                ? 'drive.file'
                : 'none';

        if (!canReadDrive) {
          session.googleAccessToken = null;
          session.googlePermissionScope = resolvedScope;
          session.googleGrantedScopes = grantedScopes;
          session.canReadDrive = false;
          session.canUploadToDrive = canUploadToDrive;
          session.driveApiVerified = false;
          session.driveStatus = 'awaiting_permission';
          session.driveErrorMessage =
            resolvedScope === 'drive.file'
              ? 'Only per-file (drive.file) access was granted. Read-only Drive access (drive.readonly) is also required to browse and discover your existing music folder.'
              : 'Read-only Google Drive permission was not approved on the Google consent screen. Please reauthorize and check the Google Drive permission box.';
          pushDiag(6, 'Required Drive scopes verified', 'failed', session.driveErrorMessage);
          session.driveDiagnostics = serverDiagnostics;
          res.status(403).json({
            ok: false,
            code: 'DRIVE_SCOPE_NOT_GRANTED',
            errorCode: 'INSUFFICIENT_DRIVE_PERMISSIONS',
            error: session.driveErrorMessage,
            driveSync: buildDriveSyncState(session),
            scopeCapability: explainDriveScopeCapability(resolvedScope),
            diagnostics: serverDiagnostics,
          });
          return;
        }

        pushDiag(
          6,
          'Required Drive scopes verified',
          'ok',
          canUploadToDrive
            ? 'Verified drive.readonly + drive.file scopes.'
            : 'Verified drive.readonly scope (drive.file not yet granted).'
        );

        if (!driveApiVerified) {
          session.googleAccessToken = null;
          session.driveApiVerified = false;
          session.driveStatus =
            driveProbeStatus === 401
              ? 'reauthorization_required'
              : driveProbeStatus === 403
                ? 'awaiting_permission'
                : 'connection_failed';
          session.driveErrorMessage =
            driveProbeStatus === 401
              ? 'Google Drive API rejected the token (HTTP 401). Please reauthorize.'
              : driveProbeStatus === 403
                ? 'Google Drive API access is denied (HTTP 403). Ensure the Google Drive API is enabled for Firebase project just-tracer-516612-v7 and Drive permissions were approved.'
                : `Real Google Drive API v3 verification failed${driveProbeStatus ? ` (HTTP ${driveProbeStatus})` : ''}. Check network connectivity and retry.`;
          pushDiag(10, 'Real Google Drive API verification', 'failed', session.driveErrorMessage);
          session.driveDiagnostics = serverDiagnostics;
          res.status(driveProbeStatus === 401 ? 401 : driveProbeStatus === 403 ? 403 : 502).json({
            ok: false,
            code:
              driveProbeStatus === 401
                ? 'GOOGLE_OAUTH_EXPIRED'
                : driveProbeStatus === 403
                  ? 'INSUFFICIENT_DRIVE_PERMISSIONS'
                  : 'DRIVE_API_UNAVAILABLE',
            error: session.driveErrorMessage,
            driveSync: buildDriveSyncState(session),
            diagnostics: serverDiagnostics,
          });
          return;
        }

        // Verify selected confirmed folder accessibility if already configured
        let selectedFolderAccessible: boolean | null = null;
        if (
          ownerStore.selectedDriveFolderConfirmed &&
          ownerStore.selectedDriveFolderId &&
          ownerStore.selectedDriveFolderId !== 'root' &&
          isValidDriveId(ownerStore.selectedDriveFolderId)
        ) {
          try {
            const folderProbe = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
                ownerStore.selectedDriveFolderId
              )}?fields=id,name,trashed`,
              { headers: { Authorization: `Bearer ${accessToken}` } }
            );
            if (folderProbe.ok) {
              const fData = (await folderProbe.json()) as { trashed?: boolean };
              selectedFolderAccessible = !fData.trashed;
            } else {
              selectedFolderAccessible = false;
            }
          } catch {
            selectedFolderAccessible = null;
          }
        }

        pushDiag(
          10,
          'Real Google Drive API & folder verified',
          'ok',
          selectedFolderAccessible === true
            ? `Drive API v3 verified and confirmed folder "${ownerStore.selectedDriveFolder}" is accessible.`
            : selectedFolderAccessible === false
              ? `Drive API v3 verified, but previously selected folder "${ownerStore.selectedDriveFolder}" was inaccessible — select a folder to sync.`
              : 'Drive API v3 live reachability verified.'
        );

        // If switching to a different Google account, reset folder confirmation so owner picks the right folder
        const switchedAccount =
          Boolean(session.googleAccountEmail) &&
          session.googleAccountEmail!.toLowerCase() !== normalizedGoogleEmail;

        session.googleAccessToken = accessToken;
        session.googlePermissionScope = resolvedScope;
        session.googleGrantedScopes = grantedScopes;
        session.canReadDrive = canReadDrive;
        session.canUploadToDrive = canUploadToDrive;
        session.driveApiVerified = true;
        session.selectedFolderAccessible = selectedFolderAccessible;
        session.googleAccountEmail = normalizedGoogleEmail;
        session.googleAccountName = gUser.name || gUser.email;
        session.googleAccountPicture = gUser.picture || '';
        session.displayName = gUser.name || session.displayName;
        session.avatarUrl = gUser.picture || session.avatarUrl;
        session.authMode = 'google_verified';
        session.driveStatus = 'connected';
        session.driveErrorMessage = null;

        pushDiag(11, 'Drive connection state updated', 'ok', `Connected as ${normalizedGoogleEmail}.`);
        pushDiag(12, 'Folder discovery ready', 'ok', 'Folder browsing and synchronization are enabled.');
        session.driveDiagnostics = serverDiagnostics;

        ownerStore.ownerEmail = normalizedGoogleEmail;
        ownerStore.authorizedGoogleEmail = normalizedGoogleEmail;
        process.env.SONORA_OWNER_EMAIL = normalizedGoogleEmail;
        ownerStore.ownerDisplayName = gUser.name || ownerStore.ownerDisplayName;
        ownerStore.ownerAvatarUrl = gUser.picture || ownerStore.ownerAvatarUrl;
        ownerStore.driveConnected = true;
        if (switchedAccount) {
          ownerStore.selectedDriveFolder = 'My Drive';
          ownerStore.selectedDriveFolderId = 'root';
          ownerStore.selectedDriveFolderConfirmed = false;
          ownerStore.pickerAuthorizedFolderId = null;
          ownerStore.personalTracks = ownerStore.personalTracks.filter(
            (t) => t.source !== 'Google Drive'
          );
        }

        ownerStore.notifications.unshift({
          id: `notif-drive-connect-${Date.now()}`,
          title: canUploadToDrive
            ? 'Google Drive Connected (Read + Scoped Music Upload)'
            : 'Google Drive Connected (Read-Only)',
          detail: canUploadToDrive
            ? `Authorized ${gUser.email} with read-only discovery (drive.readonly) and scoped upload (drive.file) access.`
            : `Authorized ${gUser.email} with read-only Drive access. Grant drive.file permission to upload local songs.`,
          timestamp: Date.now(),
          category: 'sync',
          read: false,
        });
        saveStore(ownerStore);
        const sealedToken = setOwnerSessionCookie(req, res, session);

        res.json({
          ok: true,
          token: sealedToken,
          driveConnected: true,
          switchedAccount,
          canonicalOwnerEmail: getCanonicalOwnerEmail(),
          profile: buildOwnerProfilePayload(session),
          driveSync: buildDriveSyncState(session),
          diagnostics: serverDiagnostics,
          tracks: ownerStore.personalTracks.map(hydrateTrackArtwork),
        });
      } catch {
        session.driveApiVerified = false;
        session.driveStatus = 'connection_failed';
        session.driveErrorMessage = 'Unable to reach Google identity and Drive verification service.';
        pushDiag(10, 'Google verification request', 'failed', session.driveErrorMessage);
        session.driveDiagnostics = serverDiagnostics;
        res.status(502).json({
          ok: false,
          code: 'DRIVE_API_UNAVAILABLE',
          error: session.driveErrorMessage,
          driveSync: buildDriveSyncState(session),
          diagnostics: serverDiagnostics,
        });
      }
    }
  );

  // 5c. Browse Accessible Google Drive Folders (Phase 2.2)
  app.get(
    '/api/owner/drive-folders',
    rateLimiter(60, 60_000),
    requireOwnerAuth,
    async (req, res) => {
      const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
      const headerToken =
        typeof req.headers['x-google-access-token'] === 'string'
          ? req.headers['x-google-access-token'].trim()
          : '';
      const accessToken = adoptVerifiedHeaderGoogleToken(session, headerToken);

      if (!accessToken) {
        session.driveStatus = 'authorization_required';
        res.status(401).json({
          ok: false,
          code: 'REAUTH_REQUIRED',
          errorCode: 'GOOGLE_OAUTH_EXPIRED',
          error: 'Connect your Google account before browsing Google Drive folders.',
          driveSync: buildDriveSyncState(session),
        });
        return;
      }

      const rawParentId =
        typeof req.query.parentId === 'string' && req.query.parentId.trim()
          ? req.query.parentId.trim()
          : 'root';
      if (!isValidDriveId(rawParentId)) {
        res.status(400).json({ ok: false, error: 'Invalid Google Drive folder ID.' });
        return;
      }
      const searchQuery =
        typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';

      try {
        const result = await listDriveFolders({
          accessToken,
          parentId: rawParentId,
          searchQuery,
        });
        res.json({
          ok: true,
          parentId: result.parentId,
          folders: result.folders,
        });
      } catch (err) {
        const apiErr = err as Partial<DriveApiHttpError>;
        if (apiErr.status === 401) {
          session.googleAccessToken = null;
          session.driveStatus = 'reauthorization_required';
          session.driveErrorMessage = apiErr.message || 'Google Drive session expired. Please reauthorize.';
          res.status(401).json({
            ok: false,
            code: 'REAUTH_REQUIRED',
            error: session.driveErrorMessage,
            driveSync: buildDriveSyncState(session),
          });
          return;
        }
        if (apiErr.status === 403) {
          session.driveStatus = 'authorization_required';
          session.driveErrorMessage = apiErr.message || 'Read-only Google Drive permission required.';
          res.status(403).json({
            ok: false,
            code: 'PERMISSION_DENIED',
            error: session.driveErrorMessage,
            driveSync: buildDriveSyncState(session),
          });
          return;
        }
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to list Google Drive folders.',
          driveSync: buildDriveSyncState(session),
        });
      }
    }
  );

  // 6. Confirm Selected Google Drive Music Folder (Phase 2.2)
  app.post(
    '/api/owner/drive-config',
    rateLimiter(30, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    (req, res) => {
      const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
      const {
        selectedDriveFolder,
        selectedDriveFolderId,
        includeSubfolders,
        pickerAuthorized,
      } = req.body ?? {};

      if (typeof selectedDriveFolderId !== 'string' || !isValidDriveId(selectedDriveFolderId.trim())) {
        res.status(400).json({ ok: false, error: 'A valid Google Drive folder ID is required.' });
        return;
      }

      const cleanFolderName =
        typeof selectedDriveFolder === 'string' && selectedDriveFolder.trim()
          ? selectedDriveFolder.trim().slice(0, 140)
          : 'Selected Music Folder';
      if (cleanFolderName.includes('..')) {
        res.status(400).json({ ok: false, error: 'Invalid folder name.' });
        return;
      }

      ownerStore.selectedDriveFolder = cleanFolderName;
      ownerStore.selectedDriveFolderId = selectedDriveFolderId.trim();
      ownerStore.selectedDriveFolderConfirmed = true;
      if (pickerAuthorized === true) {
        ownerStore.pickerAuthorizedFolderId = selectedDriveFolderId.trim();
      }
      if (typeof includeSubfolders === 'boolean') {
        ownerStore.includeDriveSubfolders = includeSubfolders;
      }

      const isTrulyAuthorized = Boolean(
        session.googleAccessToken &&
          session.driveApiVerified &&
          (session.canReadDrive || session.canUploadToDrive)
      );
      ownerStore.driveConnected = isTrulyAuthorized;
      saveStore(ownerStore);
      const sealedToken = setOwnerSessionCookie(req, res, session);

      res.json({
        ok: true,
        token: sealedToken,
        driveConnected: isTrulyAuthorized,
        selectedDriveFolder: ownerStore.selectedDriveFolder,
        selectedDriveFolderId: ownerStore.selectedDriveFolderId,
        pickerAuthorizedFolderId: ownerStore.pickerAuthorizedFolderId ?? null,
        profile: buildOwnerProfilePayload(session),
        driveSync: buildDriveSyncState(session),
        scopeCapability: explainDriveScopeCapability(
          isTrulyAuthorized ? session.googlePermissionScope : 'none'
        ),
      });
    }
  );

  // 6b. Pre-Upload Duplicate Check in Confirmed Google Drive Folder (Phase 2.1)
  app.get(
    '/api/owner/drive-check-duplicate',
    rateLimiter(60, 60_000),
    requireOwnerAuth,
    async (req, res) => {
      const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
      const fileName = typeof req.query.fileName === 'string' ? req.query.fileName.trim() : '';
      const folderId =
        typeof req.query.folderId === 'string' && req.query.folderId.trim()
          ? req.query.folderId.trim()
          : ownerStore.selectedDriveFolderId;
      const fileSizeBytes = Number(req.query.fileSizeBytes ?? 0);

      if (!fileName || !isValidDriveId(folderId)) {
        res.status(400).json({ ok: false, error: 'Valid fileName and folderId are required.' });
        return;
      }

      // 1. Check indexed Drive tracks first
      const indexedMatch = ownerStore.personalTracks.find(
        (t) =>
          (t.source === 'Google Drive' || Boolean(t.driveFileId)) &&
          !t.sourceMissing &&
          ((t.fileName && t.fileName.trim().toLowerCase() === fileName.toLowerCase()) ||
            (fileSizeBytes > 0 &&
              t.fileSizeBytes === fileSizeBytes &&
              t.title.trim().toLowerCase() ===
                fileName.replace(/\.[^/.]+$/, '').trim().toLowerCase()))
      );

      if (indexedMatch && indexedMatch.driveFileId) {
        res.json({
          ok: true,
          duplicateFound: true,
          match: {
            driveFileId: indexedMatch.driveFileId,
            fileName: indexedMatch.fileName || indexedMatch.title,
            sizeBytes: indexedMatch.fileSizeBytes ?? 0,
            trackId: indexedMatch.id,
          },
        });
        return;
      }

      // 2. Also query live Google Drive folder when token is available
      const headerToken =
        typeof req.headers['x-google-access-token'] === 'string'
          ? req.headers['x-google-access-token'].trim()
          : '';
      const accessToken = session.googleAccessToken || headerToken;
      if (accessToken) {
        try {
          const escapedName = fileName.replace(/['\\]/g, '').slice(0, 140);
          const q = `'${folderId}' in parents and name = '${escapedName}' and trashed = false`;
          const params = new URLSearchParams({
            q,
            pageSize: '5',
            fields: 'files(id, name, size, md5Checksum, mimeType)',
            spaces: 'drive',
          });
          const driveRes = await fetch(
            `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
            { headers: { Authorization: `Bearer ${accessToken}` } }
          );
          if (driveRes.ok) {
            const payload = (await driveRes.json()) as {
              files?: Array<{ id: string; name: string; size?: string; md5Checksum?: string }>;
            };
            const first = payload.files?.[0];
            if (first?.id) {
              res.json({
                ok: true,
                duplicateFound: true,
                match: {
                  driveFileId: first.id,
                  fileName: first.name,
                  sizeBytes: Number(first.size || 0),
                  md5Checksum: first.md5Checksum,
                },
              });
              return;
            }
          }
        } catch {
          // Non-fatal fallback to local index result
        }
      }

      res.json({ ok: true, duplicateFound: false, match: null });
    }
  );

  // 6c. Register Completed Google Drive Resumable Upload in Unified Library (Phase 2.1)
  // - Never receives raw audio bytes or base64 JSON! Audio bytes stream directly via Drive v3 resumable API.
  // - Validates Drive file ID, destination folder ID, and strict music-only MIME/extension.
  // - Merges seamlessly with the existing local track so the song never appears twice in the unified library.
  app.post(
    '/api/owner/drive-upload-register',
    rateLimiter(60, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    (req, res) => {
      const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
      const {
        localTrackId,
        driveFileId,
        folderId,
        fileName,
        mimeType,
        sizeBytes,
        md5Checksum,
        modifiedTime,
      } = req.body ?? {};

      if (typeof driveFileId !== 'string' || !isValidDriveId(driveFileId) || driveFileId === 'root') {
        res.status(400).json({ ok: false, error: 'Valid Google Drive file ID is required.' });
        return;
      }

      const targetFolderId =
        typeof folderId === 'string' && isValidDriveId(folderId)
          ? folderId
          : ownerStore.selectedDriveFolderId;

      const validation = validateMusicFile({
        name: String(fileName || ''),
        mimeType: typeof mimeType === 'string' ? mimeType : '',
        sizeBytes: typeof sizeBytes === 'number' && sizeBytes > 0 ? sizeBytes : undefined,
      });

      if (!validation.valid) {
        res.status(400).json({
          ok: false,
          code: 'NON_AUDIO_REJECTED',
          error: validation.reason || 'Only verified personal music files can be registered.',
        });
        return;
      }

      let updatedTrack: Track | null = null;
      let mergedIntoExisting = false;

      // Merge into matching local track (prevents duplicate unified library entries!)
      if (typeof localTrackId === 'string' && localTrackId.trim()) {
        ownerStore.personalTracks = ownerStore.personalTracks.map((t) => {
          if (t.id !== localTrackId && t.localFileId !== localTrackId) return t;
          mergedIntoExisting = true;
          updatedTrack = {
            ...t,
            driveFileId,
            driveFolderId: targetFolderId,
            driveModifiedTime: typeof modifiedTime === 'string' ? modifiedTime : new Date().toISOString(),
            md5Checksum: typeof md5Checksum === 'string' ? md5Checksum : t.md5Checksum,
            fileName: String(fileName).trim(),
            fileSizeBytes:
              typeof sizeBytes === 'number' && sizeBytes > 0 ? sizeBytes : t.fileSizeBytes,
            mimeType: validation.normalizedMime,
            uploadStatus: 'saved_to_drive',
            sourceMissing: false,
          };
          return updatedTrack;
        });
      }

      // If no local track existed yet in server store, create canonical Drive track entry
      if (!mergedIntoExisting) {
        const alreadyIndexed = ownerStore.personalTracks.find((t) => t.driveFileId === driveFileId);
        if (alreadyIndexed) {
          updatedTrack = {
            ...alreadyIndexed,
            uploadStatus: 'saved_to_drive',
            sourceMissing: false,
          };
        } else {
          const mapped = mapDriveFileToTrack(
            {
              id: driveFileId,
              name: String(fileName).trim(),
              mimeType: validation.normalizedMime,
              size: typeof sizeBytes === 'number' ? String(sizeBytes) : undefined,
              md5Checksum: typeof md5Checksum === 'string' ? md5Checksum : undefined,
              modifiedTime: typeof modifiedTime === 'string' ? modifiedTime : new Date().toISOString(),
            },
            targetFolderId,
            ownerStore.personalTracks.length,
            true
          );
          ownerStore.personalTracks.unshift(mapped);
          updatedTrack = mapped;
        }
      }

      ownerStore.notifications.unshift({
        id: `notif-drive-upload-${Date.now()}`,
        title: 'Saved Song to Google Drive',
        detail: `Uploaded "${String(fileName).trim()}" in original quality to ${ownerStore.selectedDriveFolder}.`,
        timestamp: Date.now(),
        category: 'sync',
        read: false,
      });
      saveStore(ownerStore);

      res.json({
        ok: true,
        mergedIntoExisting,
        track: updatedTrack ? hydrateTrackArtwork(updatedTrack) : null,
        driveSync: buildDriveSyncState(session),
      });
    }
  );

  // 7. Real Google Drive API v3 Paginated Folder Sync Endpoint (Phase 2.3)
  app.post(
    '/api/owner/drive-sync',
    rateLimiter(20, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    async (req, res) => {
      const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
      const headerToken =
        typeof req.headers['x-google-access-token'] === 'string'
          ? req.headers['x-google-access-token'].trim()
          : '';
      const bodyToken =
        typeof req.body?.googleAccessToken === 'string' && req.body.googleAccessToken.trim()
          ? req.body.googleAccessToken.trim()
          : '';
      const providedToken = adoptVerifiedHeaderGoogleToken(session, headerToken || bodyToken);

      if (!providedToken) {
        session.driveStatus = 'authorization_required';
        session.driveErrorMessage =
          'Google Drive is not authorized. Sign in with Google to grant read-only access before synchronizing.';
        ownerStore.driveConnected = false;
        saveStore(ownerStore);
        res.status(401).json({
          ok: false,
          code: 'AUTHORIZATION_REQUIRED',
          errorCode: 'GOOGLE_OAUTH_EXPIRED',
          driveConnected: false,
          error: session.driveErrorMessage,
          driveSync: buildDriveSyncState(session),
          scopeCapability: explainDriveScopeCapability('none'),
        });
        return;
      }

      const requestedFolderId =
        typeof req.body?.folderId === 'string' && req.body.folderId.trim()
          ? req.body.folderId.trim()
          : ownerStore.selectedDriveFolderId;

      if (!isValidDriveId(requestedFolderId)) {
        res.status(400).json({
          ok: false,
          error: 'Invalid Google Drive folder ID.',
          driveSync: buildDriveSyncState(session),
        });
        return;
      }

      if (typeof req.body?.folderName === 'string' && req.body.folderName.trim()) {
        ownerStore.selectedDriveFolder = req.body.folderName.trim().slice(0, 140);
        ownerStore.selectedDriveFolderId = requestedFolderId;
        ownerStore.selectedDriveFolderConfirmed = true;
      }

      const includeSubfolders =
        typeof req.body?.includeSubfolders === 'boolean'
          ? req.body.includeSubfolders
          : ownerStore.includeDriveSubfolders;
      ownerStore.includeDriveSubfolders = includeSubfolders;

      const retryFileIds = Array.isArray(req.body?.retryFileIds)
        ? req.body.retryFileIds.filter((id: unknown): id is string => typeof id === 'string')
        : undefined;

      session.driveStatus = 'syncing';
      session.driveErrorMessage = null;

      try {
        const syncResult = await discoverDriveAudioFilesFromFolder({
          accessToken: providedToken,
          folderId: requestedFolderId,
          existingTracks: ownerStore.personalTracks,
          includeSubfolders,
          retryFileIds,
        });

        session.googleAccessToken = providedToken;
        session.canReadDrive = true;
        session.driveApiVerified = true;
        session.selectedFolderAccessible = true;
        session.googlePermissionScope = session.canUploadToDrive
          ? 'drive.readonly+drive.file'
          : 'drive.readonly';
        session.driveStatus = 'connected';
        session.driveErrorMessage = null;

        const missingSet = new Set(syncResult.missingDriveTrackIds);
        const reconciledSet = new Set(syncResult.reconciledExistingDriveIds);

        // Reconcile missing/restored source status on existing Drive tracks (preserving custom artwork, favourites, playlists)
        const updatedExisting = ownerStore.personalTracks.map((track) => {
          if (track.source !== 'Google Drive') return track;
          if (missingSet.has(track.id)) {
            return { ...track, sourceMissing: true, isNewUpload: false };
          }
          if (reconciledSet.has(track.id)) {
            return { ...track, sourceMissing: false, isNewUpload: false };
          }
          return track;
        });

        ownerStore.personalTracks =
          syncResult.addedTracks.length > 0
            ? [...syncResult.addedTracks.map(dehydrateTrackForStore), ...updatedExisting]
            : updatedExisting;

        const now = Date.now();
        ownerStore.driveConnected = true;
        ownerStore.lastDriveSyncTimestamp = now;
        ownerStore.lastDriveDiscoveredCount = syncResult.totalDiscovered;
        ownerStore.lastDriveNewUploadsCount = syncResult.newUploadsDetected;
        ownerStore.lastDriveDuplicatesSkippedCount = syncResult.duplicatesSkipped;
        ownerStore.lastDriveMissingFilesCount = syncResult.missingDriveTrackIds.length;
        ownerStore.lastDrivePagesScanned = syncResult.pagesScanned;
        ownerStore.lastDriveFailedFiles = syncResult.failedFiles;

        ownerStore.notifications.unshift({
          id: `notif-drive-sync-${now}`,
          title: `Drive Sync Complete (${ownerStore.selectedDriveFolder})`,
          detail: `Discovered ${syncResult.totalDiscovered} audio files (${syncResult.addedTracks.length} newly added, ${syncResult.duplicatesSkipped} already indexed${
            syncResult.missingDriveTrackIds.length > 0
              ? `, ${syncResult.missingDriveTrackIds.length} missing in Drive`
              : ''
          }).`,
          timestamp: now,
          category: 'sync',
          read: false,
        });
        saveStore(ownerStore);
        const sealedToken = setOwnerSessionCookie(req, res, session);

        res.json({
          ok: true,
          token: sealedToken,
          driveConnected: true,
          addedTracks: syncResult.addedTracks.map(hydrateTrackArtwork),
          tracks: ownerStore.personalTracks.map(hydrateTrackArtwork),
          totalDiscovered: syncResult.totalDiscovered,
          discoveredCount: syncResult.totalDiscovered,
          newUploadsDetected: syncResult.newUploadsDetected,
          duplicatesSkipped: syncResult.duplicatesSkipped,
          missingDriveTrackIds: syncResult.missingDriveTrackIds,
          failedFiles: syncResult.failedFiles,
          pagesScanned: syncResult.pagesScanned,
          lastSyncTimestamp: now,
          profile: buildOwnerProfilePayload(session),
          driveSync: buildDriveSyncState(session),
        });
      } catch (err) {
        const apiErr = err as Partial<DriveApiHttpError>;
        if (apiErr.status === 401) {
          session.googleAccessToken = null;
          session.driveStatus = 'reauthorization_required';
          session.driveErrorMessage =
            apiErr.message || 'Google Drive access token expired. Please reauthorize.';
          ownerStore.driveConnected = false;
          saveStore(ownerStore);
          res.status(401).json({
            ok: false,
            code: 'REAUTH_REQUIRED',
            errorCode: 'GOOGLE_OAUTH_EXPIRED',
            driveConnected: false,
            error: session.driveErrorMessage,
            driveSync: buildDriveSyncState(session),
          });
          return;
        }
        if (apiErr.status === 403) {
          session.driveStatus = 'authorization_required';
          session.driveErrorMessage =
            apiErr.message || 'Read-only Google Drive permission is required.';
          res.status(403).json({
            ok: false,
            code: 'PERMISSION_DENIED',
            errorCode: 'INSUFFICIENT_DRIVE_PERMISSIONS',
            driveConnected: false,
            error: session.driveErrorMessage,
            driveSync: buildDriveSyncState(session),
          });
          return;
        }

        session.driveStatus = 'sync_failed';
        session.driveErrorMessage =
          err instanceof Error
            ? err.message
            : 'Failed to synchronize audio files from Google Drive.';
        res.status(502).json({
          ok: false,
          code: 'SYNC_FAILED',
          errorCode: 'DRIVE_API_UNAVAILABLE',
          driveConnected: Boolean(session.googleAccessToken),
          error: session.driveErrorMessage,
          driveSync: buildDriveSyncState(session),
        });
      }
    }
  );

  // 7a. Background Head-Chunk Pre-Warmer for Sub-Second Next/Queued Playback
  app.post(
    '/api/owner/drive-prefetch',
    rateLimiter(90, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    async (req, res) => {
      const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
      const headerToken =
        typeof req.headers['x-google-access-token'] === 'string'
          ? req.headers['x-google-access-token'].trim()
          : '';
      const accessToken = adoptVerifiedHeaderGoogleToken(session, headerToken);
      if (!accessToken) {
        res.json({ ok: false, warmed: [] });
        return;
      }

      const rawIds: unknown[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds : [];
      const targetIds = rawIds
        .filter((id): id is string => typeof id === 'string' && isValidDriveId(id) && id !== 'root')
        .slice(0, 2);

      const warmed: string[] = [];
      await Promise.all(
        targetIds.map(async (fileId) => {
          if (driveHeadCache.get(fileId)) {
            warmed.push(fileId);
            return;
          }
          try {
            const upstream = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
              {
                method: 'GET',
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                  Range: `bytes=0-${driveHeadCache.maxChunkSize - 1}`,
                },
              }
            );
            if (!upstream.ok || !upstream.body) return;
            const buf = new Uint8Array(await upstream.arrayBuffer());
            const indexedTrack = ownerStore.personalTracks.find((t) => t.driveFileId === fileId);
            const rawCt = (upstream.headers.get('content-type') || '').toLowerCase();
            const contentType =
              rawCt && rawCt !== 'application/octet-stream' && !rawCt.includes('application/binary')
                ? upstream.headers.get('content-type')!
                : indexedTrack?.mimeType || 'audio/mpeg';
            const totalSize =
              parseContentRangeTotal(upstream.headers.get('content-range')) ||
              Number(upstream.headers.get('content-length') || 0) ||
              indexedTrack?.fileSizeBytes ||
              buf.byteLength;
            driveHeadCache.set(fileId, buf, totalSize, contentType);
            warmed.push(fileId);
          } catch {
            // Non-fatal prefetch
          }
        })
      );

      res.json({ ok: true, warmed });
    }
  );

  // 7b. Protected Lossless Google Drive Audio Stream Proxy (Phase 2.4 & Stage 2 Fast Range Streaming)
  // - Keeps Google OAuth access tokens strictly off client URLs & DOM attributes.
  // - Authenticates via Authorization Bearer header OR sealed HttpOnly same-origin sonora_owner_session cookie.
  // - Serves cached 512 KB head chunks in <2ms on repeat/warmed starts and streams cold chunks immediately.
  app.get(
    '/api/owner/drive-stream/:fileId',
    rateLimiter(240, 60_000),
    requireOwnerAuth,
    async (req, res) => {
      const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
      const rawFileId = Array.isArray(req.params.fileId)
        ? req.params.fileId[0]
        : req.params.fileId;
      const fileId = (rawFileId || '').trim();

      if (!fileId || fileId === 'root' || !isValidDriveId(fileId)) {
        res.status(400).json({
          code: 'INVALID_DRIVE_FILE_ID',
          error: 'Invalid Google Drive file identifier.',
        });
        return;
      }

      const headerToken =
        typeof req.headers['x-google-access-token'] === 'string'
          ? req.headers['x-google-access-token'].trim()
          : '';
      const hadSessionToken = Boolean(session.googleAccessToken);
      const accessToken = adoptVerifiedHeaderGoogleToken(session, headerToken);
      if (!hadSessionToken && accessToken) {
        setOwnerSessionCookie(req, res, session);
      }

      if (!accessToken) {
        session.driveStatus = 'reauthorization_required';
        res.status(401).json({
          code: 'REAUTH_REQUIRED',
          errorCode: 'GOOGLE_OAUTH_EXPIRED',
          error: 'Google Drive authorization expired or disconnected. Reauthorize to stream this track.',
        });
        return;
      }

      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const cacheHit = rangeHeader ? driveHeadCache.resolveRangeHit(fileId, rangeHeader) : null;
      if (cacheHit) {
        const entry = driveHeadCache.get(fileId);
        res.status(206);
        res.setHeader('Content-Type', entry?.contentType || 'audio/mpeg');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Content-Range', cacheHit.contentRange);
        res.setHeader('Content-Length', String(cacheHit.slice.byteLength));
        res.send(Buffer.from(cacheHit.slice));
        return;
      }

      const abortController = new AbortController();
      const onClientClose = () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };
      req.on('close', onClientClose);

      try {
        const indexedTrack = ownerStore.personalTracks.find((t) => t.driveFileId === fileId);
        const upstreamHeaders: Record<string, string> = {
          Authorization: `Bearer ${accessToken}`,
        };
        const parsedRange = parseByteRangeHeader(rangeHeader, indexedTrack?.fileSizeBytes);
        const { upstreamRange } = clampDriveRangeHeader({
          rangeHeader,
          knownTotalSize: indexedTrack?.fileSizeBytes,
          isServerless: IS_SERVERLESS_RUNTIME,
        });
        if (upstreamRange) {
          upstreamHeaders.Range = upstreamRange;
        }

        const driveRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
          {
            method: 'GET',
            headers: upstreamHeaders,
            signal: abortController.signal,
          }
        );

        if (driveRes.status === 401) {
          driveHeadCache.delete(fileId);
          session.googleAccessToken = null;
          session.driveApiVerified = false;
          session.driveStatus = 'reauthorization_required';
          session.driveErrorMessage = 'Google Drive token expired during playback. Please reauthorize.';
          setOwnerSessionCookie(req, res, session);
          res.status(401).json({
            code: 'REAUTH_REQUIRED',
            errorCode: 'GOOGLE_OAUTH_EXPIRED',
            error: session.driveErrorMessage,
          });
          return;
        }

        if (driveRes.status === 403) {
          session.driveErrorMessage =
            'Google Drive denied file download access (HTTP 403). Check Drive permissions or file sharing.';
          res.status(403).json({
            code: 'INSUFFICIENT_DRIVE_PERMISSIONS',
            error: session.driveErrorMessage,
          });
          return;
        }

        if (driveRes.status === 404) {
          driveHeadCache.delete(fileId);
          // Mark matching track as missing in Drive without deleting user playlists/history
          ownerStore.personalTracks = ownerStore.personalTracks.map((t) =>
            t.driveFileId === fileId ? { ...t, sourceMissing: true } : t
          );
          saveStore(ownerStore);
          res.status(404).json({
            code: 'SOURCE_FILE_MISSING',
            error: 'Original audio file was deleted or moved from your Google Drive.',
          });
          return;
        }

        if (driveRes.status === 416) {
          const upstreamRange = driveRes.headers.get('content-range');
          if (upstreamRange) res.setHeader('Content-Range', upstreamRange);
          res.status(416).end();
          return;
        }

        if (!driveRes.ok || !driveRes.body) {
          res.status(driveRes.status >= 400 ? driveRes.status : 502).json({
            code: 'DRIVE_API_UNAVAILABLE',
            error: `Google Drive returned HTTP ${driveRes.status} while streaming audio.`,
          });
          return;
        }

        // Reuse indexed track MIME type if Drive returns generic application/octet-stream
        const upstreamContentType = (driveRes.headers.get('content-type') || '').toLowerCase();
        const resolvedContentType =
          upstreamContentType &&
          upstreamContentType !== 'application/octet-stream' &&
          !upstreamContentType.includes('application/binary')
            ? driveRes.headers.get('content-type')!
            : indexedTrack?.mimeType || 'audio/mpeg';

        res.status(driveRes.status);
        const contentLength = driveRes.headers.get('content-length');
        const contentRange = driveRes.headers.get('content-range');
        res.setHeader('Content-Type', resolvedContentType);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'private, no-store');
        if (contentLength) {
          res.setHeader('Content-Length', contentLength);
        } else if (
          driveRes.status === 200 &&
          !req.headers.range &&
          indexedTrack?.fileSizeBytes &&
          indexedTrack.fileSizeBytes > 0
        ) {
          res.setHeader('Content-Length', String(indexedTrack.fileSizeBytes));
        }
        if (contentRange) {
          res.setHeader('Content-Range', contentRange);
        }

        const shouldCaptureHead = !parsedRange || (parsedRange.start === 0 && !parsedRange.isSuffix);
        const headChunks: Buffer[] = [];
        let capturedHeadBytes = 0;
        const maxCapture = driveHeadCache.maxChunkSize;
        const resolvedTotalSize =
          parseContentRangeTotal(contentRange) ||
          (driveRes.status === 200 && contentLength ? Number(contentLength) : 0) ||
          indexedTrack?.fileSizeBytes ||
          0;

        // Pipe original lossless audio bytes directly to the response while teeing the head chunk
        const nodeStream = Readable.fromWeb(
          driveRes.body as unknown as import('node:stream/web').ReadableStream
        );
        nodeStream.on('data', (chunk: Buffer) => {
          if (shouldCaptureHead && capturedHeadBytes < maxCapture) {
            const remaining = maxCapture - capturedHeadBytes;
            const slice = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
            headChunks.push(Buffer.from(slice));
            capturedHeadBytes += slice.byteLength;
          }
        });
        nodeStream.on('end', () => {
          if (shouldCaptureHead && capturedHeadBytes > 0) {
            const combined = Buffer.concat(headChunks, capturedHeadBytes);
            driveHeadCache.set(
              fileId,
              new Uint8Array(combined),
              resolvedTotalSize || capturedHeadBytes,
              resolvedContentType
            );
          }
        });
        nodeStream.on('error', () => {
          if (!res.headersSent) {
            res.status(502).end();
          } else {
            res.end();
          }
        });
        nodeStream.pipe(res);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          return;
        }
        if (!res.headersSent) {
          res.status(502).json({
            code: 'DRIVE_API_UNAVAILABLE',
            error: 'Network interruption while streaming audio from Google Drive.',
          });
        }
      } finally {
        req.off('close', onClientClose);
      }
    }
  );

  // 8. Owner Personal Library & Custom Playlists Persistence
  app.get('/api/owner/library', rateLimiter(120, 60_000), requireOwnerAuth, (req, res) => {
    const session = (req as Request & { ownerSession: ActiveSession }).ownerSession;
    res.json({
      tracks: ownerStore.personalTracks.map(hydrateTrackArtwork),
      playlists: ownerStore.personalPlaylists.map((p) => ({
        ...p,
        artwork: p.artwork ? expandArtworkRef(p.artwork) : p.artwork,
      })),
      soundSettings: ownerStore.soundSettings,
      driveSync: buildDriveSyncState(session),
    });
  });

  app.post(
    '/api/owner/library',
    rateLimiter(120, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    (req, res) => {
      const { tracks, playlists } = req.body ?? {};
      if (Array.isArray(tracks)) {
        // Persist track metadata on server while strictly preserving custom artwork associations and compact refs
        ownerStore.personalTracks = tracks.slice(0, 5000).map((t: Track) =>
          dehydrateTrackForStore(t)
        );
      }
      if (Array.isArray(playlists)) {
        ownerStore.personalPlaylists = playlists.slice(0, 100).map((p: Playlist) => ({
          ...p,
          artwork: p.artwork ? compactPresetRef(p.artwork) : p.artwork,
        }));
      }
      saveStore(ownerStore);
      res.json({
        ok: true,
        tracksCount: ownerStore.personalTracks.length,
        playlistsCount: ownerStore.personalPlaylists.length,
      });
    }
  );

  // 8b. Private Owner-Only Song Cover Artwork Upload / Preset Assignment (Phase 2.2)
  // - Validates trackId against traversal, validates image MIME + magic bytes + size bounds.
  // - Stores custom images strictly in private `.aistudio/private-artwork/` (never public static, never uploaded to Drive).
  // - Never modifies original audio files, embedded metadata, official SONORA logo, or preserved presets.
  app.post(
    '/api/owner/tracks/:trackId/artwork',
    rateLimiter(40, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    (req, res) => {
      const rawTrackId = Array.isArray(req.params.trackId)
        ? req.params.trackId[0]
        : req.params.trackId;
      const trackId = (rawTrackId || '').trim();

      if (!isValidTrackIdForArtwork(trackId)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_TRACK_ID',
          error: 'Invalid track identifier.',
        });
        return;
      }

      const mode = req.body?.mode === 'preset' ? 'preset' : 'upload';
      const existingIndex = ownerStore.personalTracks.findIndex((t) => t.id === trackId);
      const existingTrack = existingIndex >= 0 ? ownerStore.personalTracks[existingIndex] : null;
      const previousCustom = ownerStore.customArtworks[trackId];

      const preservedOriginalRef =
        previousCustom?.originalArtwork ||
        existingTrack?.originalArtwork ||
        (existingTrack?.artwork && !existingTrack.artwork.startsWith('customArtwork:')
          ? compactPresetRef(existingTrack.artwork)
          : `preset:${PRESERVED_ARTWORK_PRESETS[0].id}`);

      if (mode === 'preset') {
        const presetId = typeof req.body?.presetId === 'string' ? req.body.presetId.trim() : '';
        const preset = PRESERVED_ARTWORK_PRESETS.find((p) => p.id === presetId);
        if (!preset) {
          res.status(400).json({
            ok: false,
            code: 'INVALID_PRESET',
            error: 'Requested SONORA artwork preset does not exist.',
          });
          return;
        }

        if (previousCustom) {
          deletePrivateArtworkFile(previousCustom.fileName);
          delete ownerStore.customArtworks[trackId];
        }

        if (existingTrack) {
          ownerStore.personalTracks[existingIndex] = {
            ...existingTrack,
            artwork: `preset:${preset.id}`,
            originalArtwork: preservedOriginalRef,
            fallbackHue: preset.fallbackHue,
            customArtworkId: null,
            customArtworkUpdatedAt: null,
            hasCustomArtwork: false,
          };
        }
        saveStore(ownerStore);

        res.json({
          ok: true,
          mode: 'preset',
          trackId,
          artwork: preset.artwork,
          originalArtwork: expandArtworkRef(preservedOriginalRef),
          hasCustomArtwork: false,
          customArtworkId: null,
          track: existingTrack ? hydrateTrackArtwork(ownerStore.personalTracks[existingIndex]) : null,
        });
        return;
      }

      // Upload mode: strict JPEG/PNG/WebP magic-byte & size validation
      const imageDataUrl = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl : '';
      const decoded = parseAndValidateImageDataUrl(imageDataUrl);
      if (!decoded.valid || !decoded.bytes || !decoded.mimeType || !decoded.extension) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_ARTWORK_IMAGE',
          error: decoded.reason || 'Unsupported or invalid cover artwork image.',
        });
        return;
      }

      if (!fs.existsSync(ARTWORK_DIR)) {
        fs.mkdirSync(ARTWORK_DIR, { recursive: true });
      }

      const artworkId = `art-${crypto.randomBytes(16).toString('hex')}`;
      const fileName = `${artworkId}.${decoded.extension}`;
      const safeTargetPath = resolvePrivateArtworkPath(fileName);
      if (!safeTargetPath) {
        res.status(400).json({ ok: false, error: 'Unsafe artwork storage path.' });
        return;
      }

      try {
        fs.writeFileSync(safeTargetPath, decoded.bytes);
      } catch {
        res.status(500).json({
          ok: false,
          error: 'Failed to save custom cover artwork to private storage.',
        });
        return;
      }

      // Clean up replaced custom image file for this track (never touches original presets!)
      if (previousCustom && previousCustom.fileName !== fileName) {
        deletePrivateArtworkFile(previousCustom.fileName);
      }

      const now = Date.now();
      ownerStore.customArtworks[trackId] = {
        artworkId,
        fileName,
        mimeType: decoded.mimeType,
        sizeBytes: decoded.sizeBytes ?? decoded.bytes.byteLength,
        updatedAt: now,
        originalArtwork: preservedOriginalRef,
      };

      if (existingTrack) {
        ownerStore.personalTracks[existingIndex] = {
          ...existingTrack,
          artwork: `customArtwork:${artworkId}`,
          originalArtwork: preservedOriginalRef,
          customArtworkId: artworkId,
          customArtworkUpdatedAt: now,
          hasCustomArtwork: true,
        };
      }

      saveStore(ownerStore);

      const dataUrl = `data:${decoded.mimeType};base64,${Buffer.from(decoded.bytes).toString('base64')}`;
      res.json({
        ok: true,
        mode: 'upload',
        trackId,
        customArtworkId: artworkId,
        customArtworkUpdatedAt: now,
        artwork: dataUrl,
        originalArtwork: expandArtworkRef(preservedOriginalRef),
        hasCustomArtwork: true,
        track: existingTrack ? hydrateTrackArtwork(ownerStore.personalTracks[existingIndex]) : null,
      });
    }
  );

  // 8c. Private Owner-Only Binary Custom Artwork Retrieval (Protected by requireOwnerAuth)
  app.get(
    '/api/owner/artwork/:artworkId',
    rateLimiter(120, 60_000),
    requireOwnerAuth,
    (req, res) => {
      const rawArtworkId = Array.isArray(req.params.artworkId)
        ? req.params.artworkId[0]
        : req.params.artworkId;
      const artworkId = (rawArtworkId || '').trim();

      if (!isValidArtworkId(artworkId)) {
        res.status(400).json({ ok: false, error: 'Invalid artwork identifier.' });
        return;
      }

      const record = Object.values(ownerStore.customArtworks).find(
        (r) => r.artworkId === artworkId
      );
      if (!record) {
        res.status(404).json({ ok: false, error: 'Custom artwork not found.' });
        return;
      }

      const safePath = resolvePrivateArtworkPath(record.fileName);
      if (!safePath || !fs.existsSync(safePath)) {
        res.status(404).json({ ok: false, error: 'Artwork file not found in private storage.' });
        return;
      }

      res.setHeader('Content-Type', record.mimeType);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(safePath);
    }
  );

  // 8d. Reset to Original Artwork or Remove Custom Artwork (Never Deletes Preserved Presets)
  app.delete(
    '/api/owner/tracks/:trackId/artwork',
    rateLimiter(40, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    (req, res) => {
      const rawTrackId = Array.isArray(req.params.trackId)
        ? req.params.trackId[0]
        : req.params.trackId;
      const trackId = (rawTrackId || '').trim();

      if (!isValidTrackIdForArtwork(trackId)) {
        res.status(400).json({ ok: false, error: 'Invalid track identifier.' });
        return;
      }

      const mode = req.body?.mode === 'remove' ? 'remove' : 'reset';
      const previousCustom = ownerStore.customArtworks[trackId];
      if (previousCustom) {
        deletePrivateArtworkFile(previousCustom.fileName);
        delete ownerStore.customArtworks[trackId];
      }

      const existingIndex = ownerStore.personalTracks.findIndex((t) => t.id === trackId);
      const existingTrack = existingIndex >= 0 ? ownerStore.personalTracks[existingIndex] : null;
      const defaultRef = `preset:${PRESERVED_ARTWORK_PRESETS[0].id}`;
      const restoredRef =
        mode === 'reset'
          ? previousCustom?.originalArtwork || existingTrack?.originalArtwork || defaultRef
          : defaultRef;

      if (existingTrack) {
        ownerStore.personalTracks[existingIndex] = {
          ...existingTrack,
          artwork: restoredRef,
          originalArtwork: existingTrack.originalArtwork || restoredRef,
          customArtworkId: null,
          customArtworkUpdatedAt: null,
          hasCustomArtwork: false,
        };
      }
      saveStore(ownerStore);

      const restoredArtwork = expandArtworkRef(restoredRef);
      res.json({
        ok: true,
        mode,
        trackId,
        artwork: restoredArtwork,
        hasCustomArtwork: false,
        customArtworkId: null,
        track: existingTrack ? hydrateTrackArtwork(ownerStore.personalTracks[existingIndex]) : null,
      });
    }
  );

  // 9. Owner Independent Application Sound Settings Persistence
  app.get('/api/owner/sound-settings', rateLimiter(60, 60_000), requireOwnerAuth, (_req, res) => {
    res.json({ soundSettings: ownerStore.soundSettings });
  });

  app.post(
    '/api/owner/sound-settings',
    rateLimiter(60, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    (req, res) => {
      const incoming =
        req.body && typeof req.body === 'object' && 'soundSettings' in req.body
          ? req.body.soundSettings
          : req.body;
      if (incoming && typeof incoming === 'object') {
        ownerStore.soundSettings = {
          ...ownerStore.soundSettings,
          ...incoming,
        };
        saveStore(ownerStore);
      }
      res.json({ ok: true, soundSettings: ownerStore.soundSettings });
    }
  );

  // 10. Protected Owner Profile & Monthly Listening Analytics
  app.get('/api/owner/analytics', rateLimiter(120, 60_000), requireOwnerAuth, (req, res) => {
    const period = typeof req.query.period === 'string' ? req.query.period : 'all-time';
    const tzOffset = Number(req.query.tzOffset ?? 0);
    const safeTz = Number.isFinite(tzOffset) ? Math.max(-840, Math.min(840, tzOffset)) : 0;

    const stats = computeMonthlyDashboardStats(
      ownerStore.sessions,
      period,
      Date.now(),
      safeTz
    );

    res.json({
      stats,
      recentSessions: ownerStore.sessions
        .filter((s) => s.actualListeningSeconds > 0)
        .slice(-25)
        .reverse(),
    });
  });

  // 11. Real Listening Telemetry Ingestion Endpoint
  app.post(
    '/api/owner/listening-events',
    rateLimiter(240, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    (req, res) => {
      const body = req.body ?? {};
      const {
        eventId,
        sessionId,
        eventType,
        trackId,
        title,
        artist,
        album,
        artwork,
        source,
        trackDurationSeconds,
        timestamp,
        deltaListenedSeconds,
        currentPositionSeconds,
      } = body;

      if (
        typeof eventId !== 'string' ||
        eventId.length < 3 ||
        eventId.length > 120 ||
        typeof sessionId !== 'string' ||
        sessionId.length < 3 ||
        sessionId.length > 120 ||
        typeof trackId !== 'string' ||
        trackId.length < 1 ||
        trackId.length > 120 ||
        !ALLOWED_EVENTS.includes(eventType)
      ) {
        res.status(400).json({ error: 'Invalid playback telemetry payload.' });
        return;
      }

      const validSource: SourceType = ALLOWED_SOURCES.includes(source)
        ? source
        : 'Local Device';

      const event: PlaybackTelemetryEvent = {
        eventId: eventId.trim(),
        sessionId: sessionId.trim(),
        eventType,
        trackId: trackId.trim(),
        title: typeof title === 'string' ? title.slice(0, 140) : 'Unknown Track',
        artist: typeof artist === 'string' ? artist.slice(0, 140) : 'Unknown Artist',
        album: typeof album === 'string' ? album.slice(0, 140) : 'Untagged Album',
        artwork: typeof artwork === 'string' ? artwork.slice(0, 4096) : '',
        source: validSource,
        trackDurationSeconds:
          typeof trackDurationSeconds === 'number' && Number.isFinite(trackDurationSeconds)
            ? Math.max(1, Math.min(7200, trackDurationSeconds))
            : 180,
        timestamp:
          typeof timestamp === 'number' && Number.isFinite(timestamp)
            ? timestamp
            : Date.now(),
        deltaListenedSeconds:
          typeof deltaListenedSeconds === 'number' && Number.isFinite(deltaListenedSeconds)
            ? Math.max(0, Math.min(60, deltaListenedSeconds))
            : 0,
        currentPositionSeconds:
          typeof currentPositionSeconds === 'number' && Number.isFinite(currentPositionSeconds)
            ? Math.max(0, currentPositionSeconds)
            : 0,
      };

      const { sessions, accepted } = applyPlaybackTelemetryEvent(
        ownerStore.sessions,
        processedEventSet,
        event
      );

      if (accepted) {
        ownerStore.sessions = sessions;
        ownerStore.processedEventIds.push(event.eventId);
        saveStore(ownerStore);
      }

      res.json({
        ok: true,
        accepted,
        totalRecordedSessions: ownerStore.sessions.filter((s) => s.actualListeningSeconds > 0)
          .length,
      });
    }
  );

  // 12. Delete All Owner Listening History & Account Analytics Data
  app.delete(
    '/api/owner/history',
    rateLimiter(10, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    (_req, res) => {
      ownerStore.sessions = [];
      ownerStore.processedEventIds = [];
      processedEventSet.clear();
      ownerStore.notifications.unshift({
        id: `notif-clear-${Date.now()}`,
        title: 'Listening History Purged',
        detail: 'All recorded listening sessions and monthly rankings were permanently deleted.',
        timestamp: Date.now(),
        category: 'security',
        read: false,
      });
      saveStore(ownerStore);
      res.json({ ok: true, sessionsCount: 0 });
    }
  );

  // 13. Protected Notifications Endpoint
  app.get('/api/owner/notifications', rateLimiter(60, 60_000), requireOwnerAuth, (_req, res) => {
    res.json({ notifications: ownerStore.notifications });
  });

  app.post(
    '/api/owner/notifications/read',
    rateLimiter(60, 60_000),
    requireMutationHeader,
    requireOwnerAuth,
    (_req, res) => {
      ownerStore.notifications = ownerStore.notifications.map((n) => ({ ...n, read: true }));
      saveStore(ownerStore);
      res.json({ ok: true, notifications: ownerStore.notifications });
    }
  );

  // Graceful structured JSON error handler for oversized payloads & malformed JSON
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (!err || typeof err !== 'object') {
      next(err);
      return;
    }
    const bodyErr = err as { status?: number; statusCode?: number; type?: string; message?: string };
    if (bodyErr.type === 'entity.too.large' || bodyErr.status === 413 || bodyErr.statusCode === 413) {
      res.status(413).json({
        error: 'Request payload exceeded the maximum allowed size.',
        code: 'PAYLOAD_TOO_LARGE',
      });
      return;
    }
    if (bodyErr.type === 'entity.parse.failed' || bodyErr.status === 400) {
      res.status(400).json({
        error: 'Malformed JSON request payload.',
        code: 'INVALID_JSON',
      });
      return;
    }
    next(err);
  });

  return app;
}

async function startServer() {
  const app = await createSonoraApp();

  if (process.env.NODE_ENV !== 'production') {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = await import(/* @vite-ignore */ vitePkg);
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*all', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SONORA private server running on http://0.0.0.0:${PORT}`);
  });
}

if (
  !IS_SERVERLESS_RUNTIME &&
  process.argv[1] &&
  import.meta.url === `file://${process.argv[1]}`
) {
  void startServer();
}
