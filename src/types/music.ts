export type SourceType = 'Google Drive' | 'Local Device' | 'YouTube';

export type NavTab = 'home' | 'library' | 'discover' | 'profile' | 'studio' | 'settings';

export type LibraryFilter = 'all' | 'drive' | 'local' | 'offline' | 'favourites';

export type RepeatMode = 'off' | 'all' | 'one';

export interface LyricLine {
  time: number; // seconds
  text: string;
}

export interface TrackSynthProfile {
  baseFreq: number; // Hz
  scaleOffsets: number[]; // semitones
  bpm: number;
  warmth: number; // filter cutoff Hz
}

export type TrackUploadStatus =
  | 'local_only'
  | 'queued'
  | 'uploading'
  | 'saved_to_drive'
  | 'upload_failed'
  | 'upload_cancelled';

export type TrackOfflineStatus =
  | 'drive_only'
  | 'downloading'
  | 'available_offline'
  | 'download_failed';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  year: number | null;
  source: SourceType;
  duration: number; // seconds
  format: string;
  shortFormat: string;
  artwork: string;
  originalArtwork?: string;
  customArtworkId?: string | null;
  customArtworkUpdatedAt?: number | null;
  hasCustomArtwork?: boolean;
  fallbackHue: string;
  isFavourite: boolean;
  isOffline: boolean;
  sizeMb: number;
  fileSizeBytes?: number;
  fileName?: string;
  localFileId?: string;
  mimeType?: string;
  driveFileId?: string;
  driveFolderId?: string;
  driveModifiedTime?: string;
  md5Checksum?: string;
  untaggedMetadata?: boolean;
  isNewUpload?: boolean;
  sourceMissing?: boolean;
  uploadStatus?: TrackUploadStatus;
  offlineStatus?: TrackOfflineStatus;
  offlineProgress?: number;
  offlineError?: string | null;
  addedDaysAgo: number;
  addedTimestamp?: number;
  audioUrl?: string; // transient local Blob URL (never contains OAuth tokens)
  synthProfile: TrackSynthProfile;
  lyrics: LyricLine[];
}

export interface Playlist {
  id: string;
  title: string;
  subtitle: string;
  artwork?: string;
  isFavouritesPlaylist?: boolean;
  trackIds: string[];
}

export interface EQBand {
  id: string;
  frequency: number;
  label: string;
  gain: number; // -12 to +12 dB
}

export interface EQPreset {
  id: string;
  name: string;
  gains: [number, number, number, number, number];
}

export interface OutputDevice {
  id: string;
  name: string;
  desktopName: string;
  icon: string;
  detail: string;
}

export type PlaybackEventType =
  | 'started'
  | 'progress'
  | 'paused'
  | 'resumed'
  | 'completed'
  | 'track_changed'
  | 'interrupted'
  | 'source_changed';

export interface ListeningSessionRecord {
  sessionId: string;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  artwork: string;
  source: SourceType;
  startTimestamp: number; // epoch ms
  endTimestamp: number; // epoch ms
  actualListeningSeconds: number; // accumulated real unpaused playback duration
  trackDurationSeconds: number;
  completionState: 'in_progress' | 'completed' | 'skipped' | 'interrupted';
  lastEventId: string;
}

export interface PlaybackTelemetryEvent {
  eventId: string;
  sessionId: string;
  eventType: PlaybackEventType;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  artwork: string;
  source: SourceType;
  trackDurationSeconds: number;
  timestamp: number; // epoch ms
  deltaListenedSeconds: number; // strictly real elapsed active playback seconds since last checkpoint
  currentPositionSeconds: number;
}

export interface OwnerProfileSession {
  authenticated: boolean;
  email: string;
  displayName: string;
  avatarUrl: string;
  authMode: 'google_verified' | 'owner_passcode' | 'preview_owner';
  driveConnected: boolean;
  googleAccountEmail?: string | null;
  googleAccountName?: string | null;
  googleAccountPicture?: string | null;
  selectedDriveFolder: string;
  selectedDriveFolderId?: string;
  sessionId: string;
  expiresAt: number;
}

export interface SonoraNotification {
  id: string;
  title: string;
  detail: string;
  timestamp: number;
  category: 'sync' | 'security' | 'library' | 'analytics';
  read: boolean;
}

export interface AppSoundSettings {
  // 1. Music playback controls
  musicVolume: number; // 0..1
  gaplessPlayback: boolean;
  streamQuality: 'hires' | 'lossless' | 'aac';
  // 2. Application notification sounds (never mixed into music playlists)
  notificationSoundsEnabled: boolean;
  notificationVolume: number; // 0..1
  customNotificationSoundName?: string;
  customNotificationSoundDataUrl?: string;
  // 3. Interface interaction sounds
  interactionSoundsEnabled: boolean;
  interactionVolume: number; // 0..1
  customInteractionSoundName?: string;
  customInteractionSoundDataUrl?: string;
  // 4. Optional startup sound
  startupSoundEnabled: boolean;
  startupVolume: number; // 0..1
  customStartupSoundName?: string;
  customStartupSoundDataUrl?: string;
}

export type GoogleDriveStatus =
  | 'not_connected'
  | 'signing_in'
  | 'awaiting_permission'
  | 'authenticated'
  | 'checking_permissions'
  | 'authorizing_folder'
  | 'connected'
  | 'scanning'
  | 'syncing'
  | 'reauthorization_required'
  | 'connection_failed'
  | 'authorization_required'
  | 'connecting'
  | 'sync_failed';

export interface DriveAuthDiagnosticStep {
  step: number;
  label: string;
  status: 'pending' | 'in_progress' | 'ok' | 'failed' | 'skipped';
  detail: string;
  timestamp: number;
}

export interface DriveFailedFileRecord {
  fileId: string;
  name: string;
  reason: string;
}

export interface GoogleDriveFolderEntry {
  id: string;
  name: string;
  modifiedTime?: string;
  parents?: string[];
}

export interface GoogleDriveSyncState {
  status: GoogleDriveStatus;
  permissionScope: 'none' | 'drive.file' | 'drive.readonly' | 'drive.readonly+drive.file';
  grantedScopes: string[];
  canReadDrive: boolean;
  canUploadToDrive: boolean;
  driveApiVerified?: boolean;
  selectedFolderAccessible?: boolean | null;
  firebaseAuthenticatedEmail?: string | null;
  pickerAuthorizedFolderId: string | null;
  connectedAccountEmail: string | null;
  connectedAccountName: string | null;
  connectedAccountPicture: string | null;
  selectedFolderId: string;
  selectedFolderName: string;
  selectedFolderLocation: string;
  folderConfirmed: boolean;
  includeSubfolders: boolean;
  discoveredFilesCount: number;
  newUploadsDetectedCount: number;
  duplicatesSkippedCount: number;
  missingFilesCount: number;
  failedFilesCount: number;
  failedFiles: DriveFailedFileRecord[];
  pagesScanned: number;
  lastSyncTimestamp: number | null;
  errorMessage: string | null;
  diagnostics?: DriveAuthDiagnosticStep[];
}

export type DriveUploadTaskStatus =
  | 'queued'
  | 'uploading'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface DriveUploadTask {
  id: string;
  trackId: string;
  trackTitle: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  destinationFolderId: string;
  destinationFolderName: string;
  status: DriveUploadTaskStatus;
  bytesUploaded: number;
  progressPercent: number;
  speedBytesPerSec: number | null;
  etaSeconds: number | null;
  resumableSessionUri: string | null;
  driveFileId: string | null;
  errorMessage: string | null;
  retryCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface PlaybackNotice {
  type: 'unsupported_format' | 'reauth_required' | 'source_missing' | 'network_error';
  trackId: string;
  trackTitle: string;
  formatLabel: string;
  message: string;
  fallbackActionLabel?: string;
}
