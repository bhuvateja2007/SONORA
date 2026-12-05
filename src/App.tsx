import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { audioEngine, DEFAULT_APP_SOUND_SETTINGS } from './audio/audioEngine';
import { DiscoverView } from './components/DiscoverView';
import { HomeView } from './components/HomeView';
import { LibraryView, LocalImportSummary } from './components/LibraryView';
import { NowPlayingView } from './components/NowPlayingView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PlaybackChrome } from './components/PlaybackChrome';
import { ProfileDashboardView } from './components/ProfileDashboardView';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { StudioView } from './components/StudioView';
import { TrackArtworkModal } from './components/TrackArtworkModal';
import {
  DEFAULT_EQ_BANDS,
  EQ_PRESETS,
  INITIAL_PLAYLISTS,
  INITIAL_TRACKS,
  OUTPUT_DEVICES,
  PRESERVED_ARTWORK_PRESETS,
} from './data/catalog';
import {
  AppSoundSettings,
  DriveAuthDiagnosticStep,
  DriveUploadTask,
  EQBand,
  GoogleDriveFolderEntry,
  GoogleDriveSyncState,
  LibraryFilter,
  ListeningSessionRecord,
  NavTab,
  OutputDevice,
  OwnerProfileSession,
  PlaybackEventType,
  PlaybackNotice,
  PlaybackTelemetryEvent,
  Playlist,
  RepeatMode,
  SonoraNotification,
  Track,
} from './types/music';
import { checkTrackPlaybackCompatibility } from './utils/audioCodecSupport';
import {
  describeAuthNetworkException,
  parseAuthApiResponse,
} from './utils/authDiagnostics';
import {
  DriveUploadError,
  MAX_CONCURRENT_DRIVE_UPLOADS,
  uploadAudioFileResumable,
} from './utils/driveUploadManager';
import {
  clearCachedGoogleAccessToken,
  getCachedGoogleAccessToken,
  getCurrentFirebaseUser,
  getFirebaseIdTokenSafe,
  GoogleOAuthError,
  initGoogleAuthListener,
  signInWithGoogleDrive,
  signOutGoogleAuth,
  trySilentGoogleDriveToken,
} from './utils/googleAuth';
import {
  buildDriveDiagnosticSteps,
  sanitizeDiagnosticDetail,
} from './utils/googleDriveSync';
import { openGoogleDriveFolderPicker } from './utils/googlePicker';
import {
  applyPlaybackTelemetryEvent,
  computeMonthlyDashboardStats,
  toLocalMonthKey,
} from './utils/listeningAnalytics';
import {
  buildTrackFromLocalFile,
  clearAllOfflineTracksFromDb,
  getOfflineStorageEstimate,
  getOfflineTrackBlobFromDb,
  isDuplicateTrack,
  loadAllOfflineTracksFromDb,
  OfflineStorageEstimate,
  parseAudioMetadataFromBytes,
  removeTrackFromOfflineDb,
  saveTrackToOfflineDb,
  updateOfflineTrackMetadataInDb,
} from './utils/localMusicEngine';
import {
  buildNonOverwritingCopyName,
  findDriveDuplicateForTrack,
  validateMusicFile,
} from './utils/musicFileValidation';
import {
  fetchDriveAudioBlobChunked,
  mergeDriveSyncTracksPreservingUserState,
  mergeServerTracksIntoClient,
  readClientLibrarySnapshot,
  writeClientLibrarySnapshot,
} from './utils/libraryPersistence';
import { pickAdjacentDrivePrefetchIds } from './utils/playbackCache';
import {
  dispatchNativePause,
  dispatchNativePlayTrack,
  dispatchNativeQueueSync,
  dispatchNativeResume,
  dispatchNativeSeek,
  getNativeOverlayPermissionStatus,
  isNativeAndroidShell,
  requestNativeOverlayPermission,
  resolvePlaybackTargetEngine,
  setNativeFloatingIslandEnabled,
  subscribeNativeAndroidEvents,
} from './utils/androidBridge';
import {
  buildMediaMetadataInit,
  DEFAULT_NOTIFICATION_PREFERENCES,
  deletePlaylistFromList,
  filterVisibleNotifications,
  NotificationPreferences,
  pickSteppedTrack,
  PlaybackQueueMode,
  removeTrackFromPlaylistInList,
  renamePlaylistInList,
  resolveActiveNavigationTracks,
} from './utils/stage3bLogic';

const DISMISSED_NOTIFICATIONS_KEY = 'sonora_dismissed_notifications_v1';
const CLEARED_NOTIFICATIONS_BEFORE_KEY = 'sonora_cleared_notifications_before_v1';
const NOTIFICATION_PREFS_KEY = 'sonora_notification_prefs_v1';

function readStoredDismissedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(DISMISSED_NOTIFICATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function readStoredClearedBefore(): number {
  try {
    const raw = window.localStorage.getItem(CLEARED_NOTIFICATIONS_BEFORE_KEY);
    const num = raw ? Number(raw) : 0;
    return Number.isFinite(num) && num > 0 ? num : 0;
  } catch {
    return 0;
  }
}

function readStoredNotificationPrefs(): NotificationPreferences {
  try {
    const raw = window.localStorage.getItem(NOTIFICATION_PREFS_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>;
    return { ...DEFAULT_NOTIFICATION_PREFERENCES, ...parsed };
  } catch {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
}

type SaveToDriveModalState =
  | { kind: 'needs_connection'; track: Track }
  | { kind: 'needs_upload_scope'; track: Track }
  | { kind: 'needs_folder'; track: Track }
  | {
      kind: 'duplicate_found';
      track: Track;
      existingDriveFile: { id: string; name: string; size?: string; md5Checksum?: string };
      destinationFolderId: string;
      destinationFolderName: string;
    }
  | {
      kind: 'confirm_upload';
      track: Track;
      fileNameToUpload: string;
      destinationFolderId: string;
      destinationFolderName: string;
    };

const MAX_IN_MEMORY_DRIVE_BLOBS = 5;

const PRESET_ID_BY_ARTWORK = new Map<string, string>(
  PRESERVED_ARTWORK_PRESETS.map((p) => [p.artwork, p.id])
);

function compactArtworkForSync(artwork: string | undefined): string | undefined {
  if (!artwork) return artwork;
  const presetId = PRESET_ID_BY_ARTWORK.get(artwork);
  return presetId ? `preset:${presetId}` : artwork;
}

export default function App() {
  const initialClientSnapshot = useRef(readClientLibrarySnapshot()).current;
  const [tracks, setTracks] = useState<Track[]>(() =>
    initialClientSnapshot?.tracks?.length ? initialClientSnapshot.tracks : INITIAL_TRACKS
  );
  const [customPlaylists, setCustomPlaylists] = useState<Playlist[]>(() =>
    initialClientSnapshot?.customPlaylists?.length
      ? initialClientSnapshot.customPlaylists.filter((p) => p.id !== 'favourites')
      : INITIAL_PLAYLISTS.filter((p) => p.id !== 'favourites')
  );

  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [isNowPlayingOpen, setIsNowPlayingOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Personal playback state — starts clean (no fake demo track or 102s offset)
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const [queueMode, setQueueMode] = useState<PlaybackQueueMode>('collection');
  const [activeQueuePlaylistId, setActiveQueuePlaylistId] = useState<string | null>(null);
  const [activeContextIds, setActiveContextIds] = useState<string[]>([]);
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [volume, setVolume] = useState(0.75);

  // Studio DSP state
  const [spatialOn, setSpatialOn] = useState(true);
  const [noiseReductionOn, setNoiseReductionOn] = useState(false);
  const [bypassDsp, setBypassDsp] = useState(false);
  const [eqBands, setEqBands] = useState<EQBand[]>(DEFAULT_EQ_BANDS);
  const [activePresetId, setActivePresetId] = useState<string>('studio-clarity');
  const [selectedOutput, setSelectedOutput] = useState<OutputDevice>(OUTPUT_DEVICES[0]);

  // 4 Independent Personal Audio & Application Sound Channels
  const [soundSettings, setSoundSettings] = useState<AppSoundSettings>(
    DEFAULT_APP_SOUND_SETTINGS
  );

  // Google Drive Sync state — truthfully starts Not connected until real OAuth succeeds,
  // while preserving previously confirmed folder metadata across reloads/cold starts
  const [driveSyncState, setDriveSyncState] = useState<GoogleDriveSyncState>(() => ({
    status: 'not_connected',
    permissionScope: 'none',
    grantedScopes: [],
    canReadDrive: false,
    canUploadToDrive: false,
    pickerAuthorizedFolderId: null,
    connectedAccountEmail: null,
    connectedAccountName: null,
    connectedAccountPicture: null,
    selectedFolderId: initialClientSnapshot?.driveFolder?.folderId || 'root',
    selectedFolderName: initialClientSnapshot?.driveFolder?.folderName || 'My Drive',
    selectedFolderLocation: initialClientSnapshot?.driveFolder?.folderName || 'My Drive',
    folderConfirmed: Boolean(initialClientSnapshot?.driveFolder?.folderConfirmed),
    includeSubfolders: Boolean(initialClientSnapshot?.driveFolder?.includeSubfolders),
    discoveredFilesCount: 0,
    newUploadsDetectedCount: 0,
    duplicatesSkippedCount: 0,
    missingFilesCount: 0,
    failedFilesCount: 0,
    failedFiles: [],
    pagesScanned: 0,
    lastSyncTimestamp: initialClientSnapshot?.driveFolder?.lastSyncTimestamp ?? null,
    errorMessage: null,
    driveApiVerified: false,
    selectedFolderAccessible: false,
    firebaseAuthenticatedEmail: null,
    diagnostics: buildDriveDiagnosticSteps(),
  }));
  const driveStatusRef = useRef<GoogleDriveSyncState['status']>('not_connected');
  useEffect(() => {
    driveStatusRef.current = driveSyncState.status;
  }, [driveSyncState.status]);

  // Persist non-sensitive owner library metadata snapshot locally so tracks & folder continuity
  // survive Vercel serverless cold starts and reloads (zero tokens, cookies, or blob URLs stored)
  useEffect(() => {
    if (tracks.length === 0 && customPlaylists.length === 0 && !driveSyncState.folderConfirmed) {
      return;
    }
    writeClientLibrarySnapshot({
      tracks,
      customPlaylists,
      driveFolder: driveSyncState.folderConfirmed
        ? {
            folderId: driveSyncState.selectedFolderId,
            folderName: driveSyncState.selectedFolderName,
            folderConfirmed: driveSyncState.folderConfirmed,
            includeSubfolders: driveSyncState.includeSubfolders,
            lastSyncTimestamp: driveSyncState.lastSyncTimestamp,
          }
        : undefined,
    });
  }, [
    tracks,
    customPlaylists,
    driveSyncState.folderConfirmed,
    driveSyncState.selectedFolderId,
    driveSyncState.selectedFolderName,
    driveSyncState.includeSubfolders,
    driveSyncState.lastSyncTimestamp,
  ]);

  // Phase 2.2: Active track ID open inside the Personal Song Artwork Editor Modal
  const [artworkEditingTrackId, setArtworkEditingTrackId] = useState<string | null>(null);

  // Phase 2.1: Resumable Google Drive Music Upload Queue & Confirmation/Duplicate Modal
  const [uploadTasks, setUploadTasks] = useState<DriveUploadTask[]>([]);
  const uploadTasksRef = useRef<DriveUploadTask[]>([]);
  useEffect(() => {
    uploadTasksRef.current = uploadTasks;
  }, [uploadTasks]);
  const uploadAbortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const activeUploadsCountRef = useRef<number>(0);
  const [saveToDriveModal, setSaveToDriveModal] = useState<SaveToDriveModalState | null>(null);
  const [offlineStorageEstimate, setOfflineStorageEstimate] = useState<OfflineStorageEstimate>({
    supported: false,
    usageBytes: 0,
    quotaBytes: 0,
    availableBytes: 0,
  });

  const refreshOfflineStorageEstimate = useCallback(async () => {
    const est = await getOfflineStorageEstimate();
    setOfflineStorageEstimate(est);
  }, []);

  useEffect(() => {
    void refreshOfflineStorageEstimate();
  }, [refreshOfflineStorageEstimate]);

  // Real playback codec/stream notice & Drive stream cache (bounded in-memory Blob URLs, zero tokens in URLs)
  const [playbackNotice, setPlaybackNotice] = useState<PlaybackNotice | null>(null);
  const [loadingDriveTrackId, setLoadingDriveTrackId] = useState<string | null>(null);
  const driveBlobUrlCacheRef = useRef<Map<string, string>>(new Map());
  const offlineBlobUrlCacheRef = useRef<Map<string, string>>(new Map());
  const prefetchedDriveIdsRef = useRef<Set<string>>(new Set());
  const driveFetchAbortRef = useRef<AbortController | null>(null);
  const driveCookieStreamBlockedRef = useRef<boolean>(false);
  const forceBlobFallbackTrackIdsRef = useRef<Set<string>>(new Set());
  const shuffleHistoryRef = useRef<string[]>([]);
  const playRequestSeqRef = useRef<number>(0);
  const currentTrackIdRef = useRef<string | null>(currentTrackId);
  useEffect(() => {
    currentTrackIdRef.current = currentTrackId;
  }, [currentTrackId]);
  const currentTimeRef = useRef<number>(currentTime);
  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);
  const tracksRef = useRef<Track[]>(tracks);
  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);
  const customPlaylistsRef = useRef<Playlist[]>(customPlaylists);
  useEffect(() => {
    customPlaylistsRef.current = customPlaylists;
  }, [customPlaylists]);

  // Private Owner Session & Native Android Companion Shell State
  const ownerTokenRef = useRef<string | null>(null);
  const explicitlyLoggedOutRef = useRef<boolean>(false);
  const silentRenewalAttemptedRef = useRef<boolean>(false);
  const firebaseAuthRecoveryAttemptedRef = useRef<boolean>(false);
  const isAndroidShell = useMemo(() => isNativeAndroidShell(), []);
  const [androidIslandEnabled, setAndroidIslandEnabled] = useState<boolean>(true);
  const [androidOverlayPermission, setAndroidOverlayPermission] = useState<boolean>(() =>
    getNativeOverlayPermissionStatus()
  );
  const [showOverlayConsentBanner, setShowOverlayConsentBanner] = useState<boolean>(
    () => isNativeAndroidShell() && !getNativeOverlayPermissionStatus()
  );
  const [ownerProfile, setOwnerProfile] = useState<OwnerProfileSession | null>(null);
  const [hasPasscodeConfigured, setHasPasscodeConfigured] = useState(false);
  const [notifications, setNotifications] = useState<SonoraNotification[]>([]);
  const [dismissedNotificationIds, setDismissedNotificationIds] = useState<string[]>(
    readStoredDismissedIds
  );
  const [clearedNotificationsBefore, setClearedNotificationsBefore] = useState<number>(
    readStoredClearedBefore
  );
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPreferences>(
    readStoredNotificationPrefs
  );

  // Real Listening History & Monthly Analytics state
  const [listeningSessions, setListeningSessions] = useState<ListeningSessionRecord[]>([]);
  const processedEventsRef = useRef<Set<string>>(new Set());
  const activeSessionIdRef = useRef<string | null>(null);
  const lastPlaybackCheckpointMsRef = useRef<number | null>(null);
  const [selectedAnalyticsPeriod, setSelectedAnalyticsPeriod] = useState<string>(() =>
    toLocalMonthKey(Date.now(), new Date().getTimezoneOffset())
  );

  // Synchronize Favourites playlist dynamically with actual owner track selections
  const playlists = useMemo<Playlist[]>(() => {
    const favIds = tracks.filter((t) => t.isFavourite).map((t) => t.id);
    const favBase: Playlist = INITIAL_PLAYLISTS.find((p) => p.id === 'favourites') ?? {
      id: 'favourites',
      title: 'Favourite Songs',
      subtitle: '0 tracks',
      isFavouritesPlaylist: true,
      trackIds: [],
    };
    const syncedFavourites: Playlist = {
      ...favBase,
      trackIds: favIds,
      subtitle: `${favIds.length} ${favIds.length === 1 ? 'track' : 'tracks'}`,
    };
    return [syncedFavourites, ...customPlaylists];
  }, [tracks, customPlaylists]);

  const currentTrack: Track | null = useMemo(() => {
    if (tracks.length === 0) return null;
    if (currentTrackId) {
      const found = tracks.find((t) => t.id === currentTrackId);
      if (found) return found;
    }
    return tracks[0];
  }, [tracks, currentTrackId]);

  const visibleNotifications = useMemo(
    () =>
      filterVisibleNotifications(
        notifications,
        new Set(dismissedNotificationIds),
        clearedNotificationsBefore,
        notificationPrefs
      ),
    [notifications, dismissedNotificationIds, clearedNotificationsBefore, notificationPrefs]
  );

  const navigationTracks = useMemo(
    () =>
      resolveActiveNavigationTracks({
        tracks,
        playlists,
        queueMode,
        activeContextIds,
        activePlaylistId: activeQueuePlaylistId,
        manualQueueIds: queueIds,
      }),
    [tracks, playlists, queueMode, activeContextIds, activeQueuePlaylistId, queueIds]
  );

  const queueTracks = navigationTracks;

  // Persist personal library metadata & custom playlists to protected server store
  const syncLibraryToServer = useCallback(
    async (
      nextTracks: Track[],
      nextCustomPlaylists: Playlist[],
      tokenOverride?: string | null
    ) => {
      const token = tokenOverride ?? ownerTokenRef.current;
      if (!token) return;
      try {
        await fetch('/api/owner/library', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Sonora-Client': 'sonora-web-v1',
          },
          body: JSON.stringify({
            tracks: nextTracks.map((t) => ({
              ...t,
              // Keep custom artwork pointers & preset tokens lightweight on sync
              artwork:
                t.hasCustomArtwork && t.customArtworkId
                  ? `customArtwork:${t.customArtworkId}`
                  : (compactArtworkForSync(t.artwork) ?? t.artwork),
              originalArtwork: compactArtworkForSync(t.originalArtwork) ?? t.originalArtwork,
              // Never send transient blob: object URLs to server
              audioUrl: t.audioUrl?.startsWith('blob:') ? undefined : t.audioUrl,
            })),
            playlists: nextCustomPlaylists.map((p) => ({
              ...p,
              artwork: compactArtworkForSync(p.artwork),
            })),
          }),
        });
      } catch {
        // Non-fatal offline fallback
      }
    },
    []
  );

  // Fetch initial owner session & persisted real listening records from server
  const syncAnalyticsFromServer = useCallback(
    async (periodKey: string, tokenOverride?: string | null) => {
      const token = tokenOverride ?? ownerTokenRef.current;
      if (!token) return;
      try {
        const tzOffset = new Date().getTimezoneOffset();
        const res = await fetch(
          `/api/owner/analytics?period=${encodeURIComponent(periodKey)}&tzOffset=${tzOffset}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            recentSessions?: ListeningSessionRecord[];
          };
          if (Array.isArray(data.recentSessions)) {
            setListeningSessions((prev) => {
              const mergedMap = new Map<string, ListeningSessionRecord>();
              for (const s of data.recentSessions!) mergedMap.set(s.sessionId, s);
              for (const s of prev) {
                const existing = mergedMap.get(s.sessionId);
                if (
                  !existing ||
                  s.actualListeningSeconds >= existing.actualListeningSeconds
                ) {
                  mergedMap.set(s.sessionId, s);
                }
              }
              return Array.from(mergedMap.values());
            });
          }
        }
      } catch {
        // Offline / local fallback preserves in-memory real sessions
      }
    },
    []
  );

  // Hydrate offline tracks stored in IndexedDB on startup + pre-warm Blob URLs for <20ms offline start
  useEffect(() => {
    let active = true;
    const offlineUrlCache = offlineBlobUrlCacheRef.current;
    const hydrateOfflineDb = async () => {
      try {
        const offlineSaved = await loadAllOfflineTracksFromDb();
        if (!active || offlineSaved.length === 0) return;
        const prewarmedMap = new Map<string, string>();
        const prewarmSubset = offlineSaved.slice(0, 16);
        await Promise.all(
          prewarmSubset.map(async (item) => {
            if (item.audioUrl && item.audioUrl.startsWith('blob:')) {
              offlineUrlCache.set(item.id, item.audioUrl);
              prewarmedMap.set(item.id, item.audioUrl);
              return;
            }
            const cached = offlineUrlCache.get(item.id);
            if (cached) {
              prewarmedMap.set(item.id, cached);
              return;
            }
            try {
              const blob = await getOfflineTrackBlobFromDb(item.id);
              if (blob && active) {
                const url = URL.createObjectURL(blob);
                offlineUrlCache.set(item.id, url);
                prewarmedMap.set(item.id, url);
              }
            } catch {
              // Ignore single entry hydration failure
            }
          })
        );
        if (!active) return;
        setTracks((prev) => {
          const merged = prev.map((existing) => {
            const warmed = prewarmedMap.get(existing.id);
            return warmed ? { ...existing, isOffline: true, audioUrl: warmed } : existing;
          });
          for (const item of offlineSaved) {
            const warmed = prewarmedMap.get(item.id);
            const enriched = warmed ? { ...item, audioUrl: warmed } : item;
            if (!isDuplicateTrack(merged, enriched)) {
              merged.push(enriched);
            }
          }
          return merged;
        });
      } catch {
        // Ignore IndexedDB error in restricted environments
      }
    };
    void hydrateOfflineDb();
    return () => {
      active = false;
    };
  }, []);

  // Automatically recover an expired SONORA owner session across server restarts/cold starts without clearing Google OAuth tokens
  const recoverOwnerSession = useCallback(async (): Promise<string | null> => {
    if (explicitlyLoggedOutRef.current) return null;
    try {
      const headers: Record<string, string> = {};
      const cachedGoogleToken = getCachedGoogleAccessToken();
      if (cachedGoogleToken) {
        headers['X-Google-Access-Token'] = cachedGoogleToken;
      }
      const fbIdToken = await getFirebaseIdTokenSafe();
      if (fbIdToken) {
        headers['X-Firebase-Id-Token'] = fbIdToken;
      }
      const res = await fetch('/api/auth/bootstrap', {
        credentials: 'same-origin',
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      });
      if (!res.ok) {
        try {
          const errData = (await res.json()) as { hasPasscodeConfigured?: boolean };
          if (typeof errData.hasPasscodeConfigured === 'boolean') {
            setHasPasscodeConfigured(errData.hasPasscodeConfigured);
          }
        } catch {
          // Non-JSON 401/5xx body
        }
        return null;
      }
      const data = (await res.json()) as {
        authenticated?: boolean;
        token?: string;
        profile?: OwnerProfileSession;
        driveSync?: GoogleDriveSyncState;
      };
      if (data.authenticated && data.token) {
        ownerTokenRef.current = data.token;
        if (data.profile) {
          setOwnerProfile((prev) =>
            prev?.driveConnected && !data.profile?.driveConnected ? prev : data.profile!
          );
        }
        if (data.driveSync) {
          setDriveSyncState((prev) =>
            prev.status === 'connected' ? prev : data.driveSync!
          );
        }
        return data.token;
      }
    } catch {
      // Ignore network errors during automatic recovery
    }
    return null;
  }, []);

  // Attempt one guarded silent GIS Drive token renewal when Firebase user is persisted & server token expired
  const attemptSilentDriveRenewal = useCallback(async (loginHint?: string): Promise<boolean> => {
    if (explicitlyLoggedOutRef.current || silentRenewalAttemptedRef.current) {
      return false;
    }
    silentRenewalAttemptedRef.current = true;
    const accessToken = await trySilentGoogleDriveToken({ loginHint });
    if (!accessToken) return false;

    const ownerToken = ownerTokenRef.current || (await recoverOwnerSession());
    if (!ownerToken) return false;

    try {
      const res = await fetch('/api/owner/drive-connect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
          'X-Sonora-Client': 'sonora-web-v1',
        },
        body: JSON.stringify({ googleAccessToken: accessToken }),
      });
      if (!res.ok) return false;
      const data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        profile?: OwnerProfileSession;
        driveSync?: GoogleDriveSyncState;
      };
      if (data.ok) {
        if (data.token) ownerTokenRef.current = data.token;
        if (data.profile) setOwnerProfile(data.profile);
        if (data.driveSync) setDriveSyncState(data.driveSync);
        setPlaybackNotice(null);
        return true;
      }
    } catch {
      // Non-fatal silent refresh fallback
    }
    return false;
  }, [recoverOwnerSession]);

  // Wire real AudioEngine duration resolution, truthful buffering & targeted error probe + Google Auth listener
  useEffect(() => {
    audioEngine.setPlaybackCallbacks({
      onDurationResolved: (trackId, durationSec) => {
        if (!Number.isFinite(durationSec) || durationSec <= 0) return;
        setTracks((prev) => {
          let changed = false;
          const next = prev.map((t) => {
            if (t.id === trackId && Math.abs(t.duration - durationSec) >= 1) {
              changed = true;
              return { ...t, duration: durationSec };
            }
            return t;
          });
          if (changed) {
            void syncLibraryToServer(next, customPlaylistsRef.current);
          }
          return changed ? next : prev;
        });
      },
      onBufferingChange: (trackId, buffering) => {
        if (trackId === currentTrackIdRef.current) {
          setLoadingDriveTrackId(buffering ? trackId : null);
        }
      },
      onPlaybackError: (trackId, reason) => {
        const failed = tracksRef.current.find((t) => t.id === trackId);
        // If direct cookie-backed <audio src="/api/owner/drive-stream/..."> failed, diagnose exact upstream cause once
        if (
          failed?.source === 'Google Drive' &&
          failed.driveFileId &&
          failed.audioUrl?.startsWith('/api/owner/drive-stream/') &&
          !forceBlobFallbackTrackIdsRef.current.has(trackId)
        ) {
          void (async () => {
            const ownerToken = ownerTokenRef.current || (await recoverOwnerSession());
            const streamEndpoint = `/api/owner/drive-stream/${encodeURIComponent(failed.driveFileId!)}`;
            const bearerHeaders: Record<string, string> = { Range: 'bytes=0-0' };
            if (ownerToken) bearerHeaders.Authorization = `Bearer ${ownerToken}`;
            const gTok = getCachedGoogleAccessToken();
            if (gTok) bearerHeaders['X-Google-Access-Token'] = gTok;

            try {
              // First verify cookie-only delivery (exact auth mechanism used by native <audio>)
              const cookieProbe = await fetch(streamEndpoint, {
                headers: { Range: 'bytes=0-0' },
              });

              let probe = cookieProbe;
              if (cookieProbe.status === 401 && ownerToken) {
                const bearerProbe = await fetch(streamEndpoint, { headers: bearerHeaders });
                if (bearerProbe.ok || bearerProbe.status === 206) {
                  // Cookie was blocked (e.g. strict third-party iframe), whereas Bearer Range works
                  driveCookieStreamBlockedRef.current = true;
                  forceBlobFallbackTrackIdsRef.current.add(trackId);
                  const clearedTrack: Track = { ...failed, audioUrl: undefined };
                  setTracks((prev) => prev.map((t) => (t.id === trackId ? clearedTrack : t)));
                  void resolveAndPlayTrackRef.current?.(clearedTrack, currentTimeRef.current);
                  return;
                }
                probe = bearerProbe;
              } else if (cookieProbe.ok || cookieProbe.status === 206) {
                // Cookie streaming works; fall back to chunked Blob strictly for this single track
                // (never poison driveCookieStreamBlockedRef for the rest of the session)
                forceBlobFallbackTrackIdsRef.current.add(trackId);
                const clearedTrack: Track = { ...failed, audioUrl: undefined };
                setTracks((prev) => prev.map((t) => (t.id === trackId ? clearedTrack : t)));
                void resolveAndPlayTrackRef.current?.(clearedTrack, currentTimeRef.current);
                return;
              }
              if (probe.status === 401) {
                const body = (await probe.json().catch(() => ({}))) as {
                  code?: string;
                  error?: string;
                };
                if (body.code !== 'OWNER_SESSION_EXPIRED') {
                  clearCachedGoogleAccessToken();
                  const silentOk = await attemptSilentDriveRenewal();
                  if (silentOk) {
                    void resolveAndPlayTrackRef.current?.(failed, currentTimeRef.current);
                    return;
                  }
                  setDriveSyncState((prev) => ({
                    ...prev,
                    status: 'reauthorization_required',
                    driveApiVerified: false,
                    errorMessage:
                      body.error ||
                      'Google Drive authorization expired. Reauthorize in Settings to stream original files.',
                  }));
                  setOwnerProfile((prev) =>
                    prev ? { ...prev, driveConnected: false } : null
                  );
                }
                setIsPlaying(false);
                setPlaybackNotice({
                  type: 'reauth_required',
                  trackId,
                  trackTitle: failed.title,
                  formatLabel: failed.format,
                  message:
                    body.error ||
                    'Google Drive access expired. Reauthorize your Google account to stream this track.',
                  fallbackActionLabel: 'Reauthorize Google Drive',
                });
                return;
              }
              if (probe.status === 404) {
                setTracks((prev) =>
                  prev.map((t) => (t.id === trackId ? { ...t, sourceMissing: true } : t))
                );
                setIsPlaying(false);
                setPlaybackNotice({
                  type: 'source_missing',
                  trackId,
                  trackTitle: failed.title,
                  formatLabel: failed.format,
                  message:
                    'The original audio file could not be found in Google Drive (moved or deleted).',
                  fallbackActionLabel: 'Open Drive Settings',
                });
                return;
              }
            } catch {
              // Fall through to generic playback notice below
            }

            setIsPlaying(false);
            setPlaybackNotice({
              type: 'unsupported_format',
              trackId,
              trackTitle: failed.title,
              formatLabel: failed.format || failed.shortFormat || 'Audio',
              message: reason,
              fallbackActionLabel: failed.driveFileId ? 'Download Original File' : undefined,
            });
          })();
          return;
        }

        setIsPlaying(false);
        setPlaybackNotice({
          type: 'unsupported_format',
          trackId,
          trackTitle: failed?.title || 'Audio Track',
          formatLabel: failed?.format || failed?.shortFormat || 'Audio',
          message: reason,
          fallbackActionLabel:
            failed?.source === 'Google Drive' && failed?.driveFileId
              ? 'Download Original File'
              : undefined,
        });
      },
    });

    const unsubscribeGoogle = initGoogleAuthListener(undefined, (user) => {
      if (!user) {
        setDriveSyncState((prev) =>
          prev.status === 'connected' && !getCachedGoogleAccessToken()
            ? {
                ...prev,
                firebaseAuthenticatedEmail: null,
              }
            : { ...prev, firebaseAuthenticatedEmail: null }
        );
      } else {
        setDriveSyncState((prev) => ({
          ...prev,
          firebaseAuthenticatedEmail: user.email || prev.firebaseAuthenticatedEmail,
        }));
        // Firebase restores persisted IndexedDB auth asynchronously after mount;
        // if initial /api/auth/bootstrap ran before Firebase hydrated, recover the
        // owner session now using the verified Firebase RS256 ID token.
        if (
          !ownerTokenRef.current &&
          !explicitlyLoggedOutRef.current &&
          !firebaseAuthRecoveryAttemptedRef.current
        ) {
          firebaseAuthRecoveryAttemptedRef.current = true;
          void (async () => {
            const recoveredToken = await recoverOwnerSession();
            if (!recoveredToken) return;
            void syncAnalyticsFromServer(initialAnalyticsPeriodRef.current, recoveredToken);
            const [notifRes, libRes] = await Promise.all([
              fetch('/api/owner/notifications', {
                credentials: 'same-origin',
                headers: { Authorization: `Bearer ${recoveredToken}` },
              }).catch(() => null),
              fetch('/api/owner/library', {
                credentials: 'same-origin',
                headers: { Authorization: `Bearer ${recoveredToken}` },
              }).catch(() => null),
            ]);
            if (notifRes?.ok) {
              const nData = (await notifRes.json()) as {
                notifications?: SonoraNotification[];
              };
              if (Array.isArray(nData.notifications)) {
                setNotifications(nData.notifications);
              }
            }
            if (libRes?.ok) {
              const lData = (await libRes.json()) as {
                tracks?: Track[];
                playlists?: Playlist[];
                soundSettings?: AppSoundSettings;
              };
              if (Array.isArray(lData.tracks) && lData.tracks.length > 0) {
                setTracks((prev) =>
                  mergeServerTracksIntoClient(prev, lData.tracks!, offlineBlobUrlCacheRef.current)
                );
              } else if (tracksRef.current.length > 0) {
                void syncLibraryToServer(tracksRef.current, customPlaylistsRef.current, recoveredToken);
              }
              if (Array.isArray(lData.playlists) && lData.playlists.length > 0) {
                setCustomPlaylists((prev) => {
                  const incoming = lData.playlists!.filter((p) => p.id !== 'favourites');
                  return incoming.length > 0 ? incoming : prev;
                });
              }
              if (lData.soundSettings) {
                setSoundSettings(lData.soundSettings);
                audioEngine.updateSoundSettings(lData.soundSettings);
              }
            }
          })();
        }
      }
    });

    return () => {
      unsubscribeGoogle();
      audioEngine.setPlaybackCallbacks({});
    };
  }, [attemptSilentDriveRenewal, recoverOwnerSession, syncAnalyticsFromServer, syncLibraryToServer]);

  const resolveAndPlayTrackRef = useRef<((track: Track, startAt?: number) => Promise<void>) | null>(
    null
  );

  // Revoke in-memory Drive & Offline Blob URLs on unmount
  useEffect(() => {
    const driveCache = driveBlobUrlCacheRef.current;
    const offlineCache = offlineBlobUrlCacheRef.current;
    return () => {
      for (const url of driveCache.values()) {
        URL.revokeObjectURL(url);
      }
      driveCache.clear();
      for (const url of offlineCache.values()) {
        URL.revokeObjectURL(url);
      }
      offlineCache.clear();
    };
  }, []);

  const initialAnalyticsPeriodRef = useRef<string>(selectedAnalyticsPeriod);

  // Mount-only owner bootstrap (preserves sealed HttpOnly cookie & Firebase identity across reloads/restarts/cold starts)
  useEffect(() => {
    let mounted = true;
    const mergeDriveSyncSafely = (
      prev: GoogleDriveSyncState,
      incoming: GoogleDriveSyncState
    ): GoogleDriveSyncState => {
      // Never downgrade an already-live or in-progress Drive session
      if (
        prev.status === 'connected' ||
        prev.status === 'signing_in' ||
        prev.status === 'checking_permissions' ||
        prev.status === 'authorizing_folder' ||
        prev.status === 'syncing'
      ) {
        return prev;
      }
      const fbUser = getCurrentFirebaseUser();
      // Preserve server-restored 'connected' state from sealed HttpOnly cookie!
      if (incoming.status === 'connected') {
        return {
          ...incoming,
          firebaseAuthenticatedEmail:
            fbUser?.email || incoming.connectedAccountEmail || incoming.firebaseAuthenticatedEmail || null,
        };
      }
      return {
        ...incoming,
        firebaseAuthenticatedEmail: fbUser?.email || incoming.firebaseAuthenticatedEmail || null,
      };
    };

    const bootstrapOwner = async () => {
      try {
        const headers: Record<string, string> = {};
        if (ownerTokenRef.current) {
          headers.Authorization = `Bearer ${ownerTokenRef.current}`;
        }
        const fbIdToken = await getFirebaseIdTokenSafe();
        if (fbIdToken) {
          headers['X-Firebase-Id-Token'] = fbIdToken;
        }
        const memGoogleToken = getCachedGoogleAccessToken();
        if (memGoogleToken) {
          headers['X-Google-Access-Token'] = memGoogleToken;
        }

        const res = await fetch('/api/auth/bootstrap', {
          credentials: 'same-origin',
          headers: Object.keys(headers).length > 0 ? headers : undefined,
        });
        if (!res.ok) {
          if (mounted) {
            setOwnerProfile(null);
            try {
              const errData = (await res.json()) as { hasPasscodeConfigured?: boolean };
              if (typeof errData.hasPasscodeConfigured === 'boolean') {
                setHasPasscodeConfigured(errData.hasPasscodeConfigured);
              }
            } catch {
              // Non-JSON error response
            }
          }
          return;
        }
        const data = (await res.json()) as {
          authenticated: boolean;
          token?: string;
          profile?: OwnerProfileSession;
          hasPasscodeConfigured?: boolean;
          driveSync?: GoogleDriveSyncState;
          soundSettings?: AppSoundSettings;
        };
        if (mounted && data.authenticated && data.token && data.profile) {
          ownerTokenRef.current = data.token;
          const activeToken = data.token;
          setOwnerProfile((prev) =>
            prev?.driveConnected && !data.profile?.driveConnected ? prev : data.profile!
          );
          setHasPasscodeConfigured(Boolean(data.hasPasscodeConfigured));
          if (data.driveSync) {
            setDriveSyncState((prev) => mergeDriveSyncSafely(prev, data.driveSync!));
          }
          if (data.soundSettings) {
            setSoundSettings(data.soundSettings);
            audioEngine.updateSoundSettings(data.soundSettings);
          }

          // If Firebase identity survived reload/cold start while sealed Google token expired, try ONE quiet silent renewal
          const currentFbUser = getCurrentFirebaseUser();
          if (
            currentFbUser?.email &&
            data.driveSync &&
            data.driveSync.status !== 'connected' &&
            data.driveSync.folderConfirmed &&
            !explicitlyLoggedOutRef.current
          ) {
            void attemptSilentDriveRenewal(currentFbUser.email);
          }

          void syncAnalyticsFromServer(initialAnalyticsPeriodRef.current, activeToken);

          const [notifRes, libRes] = await Promise.all([
            fetch('/api/owner/notifications', {
              headers: { Authorization: `Bearer ${activeToken}` },
            }),
            fetch('/api/owner/library', {
              headers: { Authorization: `Bearer ${activeToken}` },
            }),
          ]);

          if (notifRes.ok) {
            const nData = (await notifRes.json()) as {
              notifications?: SonoraNotification[];
            };
            if (mounted && Array.isArray(nData.notifications)) {
              setNotifications(nData.notifications);
            }
          }

          if (libRes.ok) {
            const lData = (await libRes.json()) as {
              tracks?: Track[];
              playlists?: Playlist[];
              driveSync?: GoogleDriveSyncState;
              soundSettings?: AppSoundSettings;
            };
            if (mounted) {
              if (Array.isArray(lData.tracks) && lData.tracks.length > 0) {
                setTracks((prev) =>
                  mergeServerTracksIntoClient(prev, lData.tracks!, offlineBlobUrlCacheRef.current)
                );
              } else if (tracksRef.current.length > 0) {
                // Serverless cold start returned empty memory store: re-hydrate server store non-destructively
                void syncLibraryToServer(tracksRef.current, customPlaylistsRef.current);
              }
              if (Array.isArray(lData.playlists) && lData.playlists.length > 0) {
                setCustomPlaylists((prev) => {
                  const incoming = lData.playlists!.filter((p) => p.id !== 'favourites');
                  return incoming.length > 0 ? incoming : prev;
                });
              }
              if (lData.driveSync) {
                setDriveSyncState((prev) => mergeDriveSyncSafely(prev, lData.driveSync!));
              }
              if (lData.soundSettings) {
                setSoundSettings(lData.soundSettings);
                audioEngine.updateSoundSettings(lData.soundSettings);
              }
            }
          }
        }
      } catch {
        // Ignore network errors on initial load
      }
    };
    void bootstrapOwner();
    return () => {
      mounted = false;
    };
  }, [attemptSilentDriveRenewal, syncAnalyticsFromServer]);

  // Dispatch a verified playback telemetry event (only counts real active playback duration)
  const recordPlaybackEvent = useCallback(
    (
      eventType: PlaybackEventType,
      track: Track | null,
      deltaSeconds: number,
      positionSeconds: number,
      forceNewSession = false
    ) => {
      if (!track) return;
      if (forceNewSession || !activeSessionIdRef.current) {
        activeSessionIdRef.current = `sess-${track.id}-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 7)}`;
      }
      const sessionId = activeSessionIdRef.current;
      const eventId = `evt-${sessionId}-${eventType}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 6)}`;

      const safeDelta = Number.isFinite(deltaSeconds)
        ? Math.max(0, Math.min(30, Number(deltaSeconds.toFixed(2))))
        : 0;

      const event: PlaybackTelemetryEvent = {
        eventId,
        sessionId,
        eventType,
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: track.artwork,
        source: track.source,
        trackDurationSeconds: track.duration,
        timestamp: Date.now(),
        deltaListenedSeconds: safeDelta,
        currentPositionSeconds: positionSeconds,
      };

      // Update local verified listening session state immediately
      setListeningSessions((prev) => {
        const { sessions } = applyPlaybackTelemetryEvent(
          prev,
          processedEventsRef.current,
          event
        );
        return sessions;
      });

      // Stream asynchronously to protected backend store
      const token = ownerTokenRef.current;
      if (token) {
        void fetch('/api/owner/listening-events', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Sonora-Client': 'sonora-web-v1',
          },
          body: JSON.stringify(event),
        }).catch(() => {
          // Non-fatal if offline
        });
      }
    },
    []
  );

  // Recover owner session helper (also respects explicit logout) — already hoisted above
  void 0;

  // Download original untouched audio file as a truthful fallback (never transcodes lossless files)
  const handleDownloadOriginalTrack = useCallback(
    async (trackId: string) => {
      const target = tracksRef.current.find((t) => t.id === trackId);
      if (!target) return;

      const triggerBrowserDownload = (blob: Blob, filename: string) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      };

      const ext = (target.shortFormat || 'audio').toLowerCase();
      const safeFilename = `${target.title.replace(/[^a-zA-Z0-9._ -]/g, '_')}.${ext}`;

      if (target.source === 'Google Drive' && target.driveFileId) {
        let token = ownerTokenRef.current;
        if (!token) {
          token = await recoverOwnerSession();
        }
        if (!token) return;
        const headers: Record<string, string> = {
          Authorization: `Bearer ${token}`,
        };
        const googleToken = getCachedGoogleAccessToken();
        if (googleToken) headers['X-Google-Access-Token'] = googleToken;

        try {
          const streamUrl = `/api/owner/drive-stream/${encodeURIComponent(target.driveFileId)}`;
          let chunkRes = await fetchDriveAudioBlobChunked({
            streamUrl,
            headers,
            fallbackMimeType: target.mimeType || 'audio/mpeg',
            expectedSizeBytes: target.fileSizeBytes,
          });
          if (
            !chunkRes.ok &&
            chunkRes.status === 401 &&
            (chunkRes.errorBody?.code === 'OWNER_SESSION_EXPIRED' ||
              chunkRes.errorBody?.errorCode === 'OWNER_SESSION_EXPIRED')
          ) {
            const recovered = await recoverOwnerSession();
            if (recovered) {
              headers.Authorization = `Bearer ${recovered}`;
              chunkRes = await fetchDriveAudioBlobChunked({
                streamUrl,
                headers,
                fallbackMimeType: target.mimeType || 'audio/mpeg',
                expectedSizeBytes: target.fileSizeBytes,
              });
            }
          }
          if (!chunkRes.ok || !chunkRes.blob) return;
          triggerBrowserDownload(chunkRes.blob, safeFilename);
        } catch {
          // Non-fatal download failure
        }
      } else if (target.audioUrl) {
        try {
          const res = await fetch(target.audioUrl);
          if (!res.ok) return;
          const blob = await res.blob();
          triggerBrowserDownload(blob, safeFilename);
        } catch {
          // Non-fatal
        }
      }
    },
    [recoverOwnerSession]
  );

  const queueTracksRef = useRef<Track[]>(queueTracks);
  useEffect(() => {
    queueTracksRef.current = queueTracks;
  }, [queueTracks]);

  const scheduleAdjacentDrivePrefetch = useCallback(
    (activeTrack: Track) => {
      const token = ownerTokenRef.current;
      const googleTok = getCachedGoogleAccessToken();
      if (!token || (!googleTok && driveStatusRef.current !== 'connected')) return;
      const ids = pickAdjacentDrivePrefetchIds({
        queueTracks: queueTracksRef.current,
        currentTrackId: activeTrack.id,
        limit: 2,
        alreadyWarmedIds: prefetchedDriveIdsRef.current,
      });
      if (ids.length === 0) return;
      for (const id of ids) {
        prefetchedDriveIdsRef.current.add(id);
      }
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Sonora-Client': 'sonora-web-v1',
      };
      if (googleTok) headers['X-Google-Access-Token'] = googleTok;
      void fetch('/api/owner/drive-prefetch', {
        method: 'POST',
        headers,
        body: JSON.stringify({ fileIds: ids }),
      }).catch(() => {});
    },
    []
  );

  const probeDriveMetadataInBackground = useCallback((track: Track) => {
    if (!track.untaggedMetadata || !track.driveFileId) return;
    const token = ownerTokenRef.current;
    const googleTok = getCachedGoogleAccessToken();
    if (!token || (!googleTok && driveStatusRef.current !== 'connected')) return;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Range: 'bytes=0-65535',
    };
    if (googleTok) headers['X-Google-Access-Token'] = googleTok;

    void fetch(`/api/owner/drive-stream/${encodeURIComponent(track.driveFileId)}`, { headers })
      .then(async (res) => {
        if (!res.ok && res.status !== 206) return;
        const mimeType =
          (res.headers.get('content-type') || track.mimeType || 'audio/mpeg')
            .split(';')[0]
            .trim() || 'audio/mpeg';
        const buf = await res.arrayBuffer();
        if (buf.byteLength === 0) return;
        const headerBytes = new Uint8Array(buf, 0, Math.min(65536, buf.byteLength));
        const parsed = parseAudioMetadataFromBytes(
          `${track.title}.${(track.shortFormat || 'mp3').toLowerCase()}`,
          mimeType,
          headerBytes
        );
        if (!parsed.untaggedMetadata) {
          setTracks((prev) =>
            prev.map((t) =>
              t.id === track.id
                ? {
                    ...t,
                    title: parsed.title || t.title,
                    artist: parsed.artist,
                    album: parsed.album,
                    year: parsed.year,
                    untaggedMetadata: false,
                  }
                : t
            )
          );
        }
      })
      .catch(() => {});
  }, []);

  // Resolve and start real audio with zero redundant pre-play round-trips and single active audio engine
  const resolveAndPlayTrack = useCallback(
    async (track: Track, startAt = 0) => {
      const requestId = ++playRequestSeqRef.current;
      driveFetchAbortRef.current?.abort();
      driveFetchAbortRef.current = null;
      setPlaybackNotice(null);

      if (track.sourceMissing) {
        audioEngine.pause();
        dispatchNativePause();
        setLoadingDriveTrackId(null);
        setIsPlaying(false);
        setPlaybackNotice({
          type: 'source_missing',
          trackId: track.id,
          trackTitle: track.title,
          formatLabel: track.format || track.shortFormat,
          message:
            'This file is no longer present in your selected Google Drive folder (it may have been moved or deleted in Drive). Re-sync your folder in Settings to refresh availability.',
          fallbackActionLabel: 'Open Drive Settings',
        });
        return;
      }

      const compat = checkTrackPlaybackCompatibility(track);
      if (!compat.playable) {
        audioEngine.pause();
        dispatchNativePause();
        setLoadingDriveTrackId(null);
        setIsPlaying(false);
        setPlaybackNotice({
          type: 'unsupported_format',
          trackId: track.id,
          trackTitle: track.title,
          formatLabel: compat.formatLabel,
          message: `${compat.reason} ${compat.fallbackSuggestion ?? ''}`.trim(),
          fallbackActionLabel:
            track.source === 'Google Drive' && track.driveFileId
              ? 'Download Original File'
              : undefined,
        });
        return;
      }

      let resolvedTrack: Track = track;

      // 3a. Synchronous memory lookup for pre-warmed IndexedDB offline Blob URLs (<5ms)
      if ((!resolvedTrack.audioUrl || !resolvedTrack.audioUrl.startsWith('blob:')) && resolvedTrack.isOffline) {
        const prewarmedUrl = offlineBlobUrlCacheRef.current.get(track.id);
        if (prewarmedUrl) {
          resolvedTrack = { ...resolvedTrack, audioUrl: prewarmedUrl };
        } else {
          const offlineBlob = await getOfflineTrackBlobFromDb(track.id);
          if (requestId !== playRequestSeqRef.current) return;
          if (offlineBlob) {
            const offlineUrl = URL.createObjectURL(offlineBlob);
            offlineBlobUrlCacheRef.current.set(track.id, offlineUrl);
            resolvedTrack = { ...track, audioUrl: offlineUrl };
            setTracks((prev) =>
              prev.map((t) => (t.id === track.id ? { ...t, audioUrl: offlineUrl } : t))
            );
          }
        }
      }

      // 4. Native Android Media3 Companion Delegation (Strictly single active audio engine!)
      if (resolvePlaybackTargetEngine(resolvedTrack) === 'android_native') {
        audioEngine.pause();
        let ownerToken = ownerTokenRef.current;
        if (!ownerToken) {
          ownerToken = await recoverOwnerSession();
        }
        if (requestId !== playRequestSeqRef.current) return;
        if (ownerToken && dispatchNativePlayTrack(resolvedTrack, startAt)) {
          setLoadingDriveTrackId(track.id);
          dispatchNativeQueueSync(queueTracksRef.current, repeat, shuffle);
          scheduleAdjacentDrivePrefetch(resolvedTrack);
          probeDriveMetadataInBackground(resolvedTrack);
          lastPlaybackCheckpointMsRef.current = Date.now();
          recordPlaybackEvent('started', resolvedTrack, 0, startAt, true);
          return;
        }
      } else {
        dispatchNativePause();
      }

      // 3b. Direct single-round-trip Google Drive HTTP Range streaming (no blocking pre-play fetch)
      const useBlobFallback =
        driveCookieStreamBlockedRef.current ||
        forceBlobFallbackTrackIdsRef.current.has(track.id);

      const hasReadyUrl =
        Boolean(resolvedTrack.audioUrl) &&
        (resolvedTrack.audioUrl!.startsWith('blob:') ||
          (!useBlobFallback && resolvedTrack.audioUrl!.startsWith('/api/owner/drive-stream/')));

      if (resolvedTrack.source === 'Google Drive' && !hasReadyUrl) {
        const cachedBlobUrl = driveBlobUrlCacheRef.current.get(track.id);
        if (cachedBlobUrl) {
          resolvedTrack = { ...track, audioUrl: cachedBlobUrl };
        } else if (track.driveFileId) {
          let ownerToken = ownerTokenRef.current;
          if (!ownerToken) {
            ownerToken = await recoverOwnerSession();
          }
          if (requestId !== playRequestSeqRef.current) return;
          if (!ownerToken) {
            setIsPlaying(false);
            setPlaybackNotice({
              type: 'reauth_required',
              trackId: track.id,
              trackTitle: track.title,
              formatLabel: track.format,
              message: 'Owner session required to stream private Google Drive audio.',
              fallbackActionLabel: 'Open Drive Settings',
            });
            return;
          }

          const streamEndpoint = `/api/owner/drive-stream/${encodeURIComponent(track.driveFileId)}`;

          if (!useBlobFallback) {
            // Fast path: assign stream URL directly -> HTMLAudioElement issues single Range: bytes=0-
            resolvedTrack = {
              ...track,
              audioUrl: streamEndpoint,
              sourceMissing: false,
            };
            setTracks((prev) =>
              prev.map((t) => (t.id === track.id ? resolvedTrack : t))
            );
          } else {
            // Iframe cookie-restricted Blob fallback path (bounded & abortable on rapid skip)
            const controller = new AbortController();
            driveFetchAbortRef.current = controller;
            setLoadingDriveTrackId(track.id);

            try {
              const buildHeaders = (tokenToUse: string): Record<string, string> => {
                const hdrs: Record<string, string> = {
                  Authorization: `Bearer ${tokenToUse}`,
                };
                const cachedGoogleToken = getCachedGoogleAccessToken();
                if (cachedGoogleToken) {
                  hdrs['X-Google-Access-Token'] = cachedGoogleToken;
                }
                return hdrs;
              };

              let chunkRes = await fetchDriveAudioBlobChunked({
                streamUrl: streamEndpoint,
                headers: buildHeaders(ownerToken),
                fallbackMimeType: track.mimeType || 'audio/mpeg',
                expectedSizeBytes: track.fileSizeBytes,
                signal: controller.signal,
              });

              if (
                !chunkRes.ok &&
                chunkRes.status === 401 &&
                (chunkRes.errorBody?.code === 'OWNER_SESSION_EXPIRED' ||
                  chunkRes.errorBody?.errorCode === 'OWNER_SESSION_EXPIRED')
              ) {
                const recoveredToken = await recoverOwnerSession();
                if (recoveredToken) {
                  chunkRes = await fetchDriveAudioBlobChunked({
                    streamUrl: streamEndpoint,
                    headers: buildHeaders(recoveredToken),
                    fallbackMimeType: track.mimeType || 'audio/mpeg',
                    expectedSizeBytes: track.fileSizeBytes,
                    signal: controller.signal,
                  });
                }
              }

              if (requestId !== playRequestSeqRef.current) return;

              if (!chunkRes.ok && chunkRes.status === 401) {
                const errBody = chunkRes.errorBody || {};
                clearCachedGoogleAccessToken();
                setDriveSyncState((prev) => ({
                  ...prev,
                  status: 'reauthorization_required',
                  driveApiVerified: false,
                  errorMessage:
                    errBody.error ||
                    'Google Drive authorization expired. Reauthorize in Settings to stream original files.',
                }));
                setOwnerProfile((prev) =>
                  prev ? { ...prev, driveConnected: false } : null
                );
                setIsPlaying(false);
                setPlaybackNotice({
                  type: 'reauth_required',
                  trackId: track.id,
                  trackTitle: track.title,
                  formatLabel: track.format,
                  message:
                    errBody.error ||
                    'Google Drive access expired. Reauthorize your Google account to stream this file.',
                  fallbackActionLabel: 'Reauthorize Google Drive',
                });
                return;
              }

              if (!chunkRes.ok && chunkRes.status === 404) {
                setTracks((prev) =>
                  prev.map((t) => (t.id === track.id ? { ...t, sourceMissing: true } : t))
                );
                setIsPlaying(false);
                setPlaybackNotice({
                  type: 'source_missing',
                  trackId: track.id,
                  trackTitle: track.title,
                  formatLabel: track.format,
                  message: 'The original audio file could not be found in Google Drive.',
                  fallbackActionLabel: 'Open Drive Settings',
                });
                return;
              }

              if (!chunkRes.ok || !chunkRes.blob) {
                setIsPlaying(false);
                setPlaybackNotice({
                  type: 'network_error',
                  trackId: track.id,
                  trackTitle: track.title,
                  formatLabel: track.format,
                  message: `Failed to stream original file from Google Drive (HTTP ${chunkRes.status}).`,
                });
                return;
              }

              if (requestId !== playRequestSeqRef.current) return;

              const blobUrl = URL.createObjectURL(chunkRes.blob);

              while (driveBlobUrlCacheRef.current.size >= MAX_IN_MEMORY_DRIVE_BLOBS) {
                const oldestKey = driveBlobUrlCacheRef.current.keys().next().value;
                if (!oldestKey) break;
                const oldUrl = driveBlobUrlCacheRef.current.get(oldestKey);
                if (oldUrl) URL.revokeObjectURL(oldUrl);
                driveBlobUrlCacheRef.current.delete(oldestKey);
              }
              driveBlobUrlCacheRef.current.set(track.id, blobUrl);

              resolvedTrack = {
                ...track,
                audioUrl: blobUrl,
                sourceMissing: false,
              };
              setTracks((prev) =>
                prev.map((t) => (t.id === track.id ? resolvedTrack : t))
              );
            } catch (err) {
              if ((err as { name?: string })?.name === 'AbortError') return;
              if (requestId !== playRequestSeqRef.current) return;
              setIsPlaying(false);
              setPlaybackNotice({
                type: 'network_error',
                trackId: track.id,
                trackTitle: track.title,
                formatLabel: track.format,
                message:
                  'Network error while fetching authorized audio from Google Drive. Check your connection and try again.',
              });
              return;
            } finally {
              if (driveFetchAbortRef.current === controller) {
                driveFetchAbortRef.current = null;
              }
              if (requestId === playRequestSeqRef.current) {
                setLoadingDriveTrackId(null);
              }
            }
          }
        }
      }

      if (requestId !== playRequestSeqRef.current) return;

      const playbackStarted = await audioEngine.startTrack(resolvedTrack, true, startAt);
      if (requestId !== playRequestSeqRef.current) return;
      if (!playbackStarted) {
        setIsPlaying(false);
        return;
      }
      const immediateDuration = audioEngine.getMediaDuration();
      if (immediateDuration && immediateDuration > 0 && resolvedTrack.duration !== immediateDuration) {
        resolvedTrack = { ...resolvedTrack, duration: immediateDuration };
        setTracks((prev) =>
          prev.map((t) => (t.id === resolvedTrack.id ? resolvedTrack : t))
        );
      }
      setIsPlaying(true);
      lastPlaybackCheckpointMsRef.current = Date.now();
      recordPlaybackEvent('started', resolvedTrack, 0, startAt, true);

      if (resolvedTrack.source === 'Google Drive') {
        scheduleAdjacentDrivePrefetch(resolvedTrack);
        probeDriveMetadataInBackground(resolvedTrack);
      }
    },
    [
      probeDriveMetadataInBackground,
      recordPlaybackEvent,
      recoverOwnerSession,
      repeat,
      scheduleAdjacentDrivePrefetch,
      shuffle,
    ]
  );

  useEffect(() => {
    resolveAndPlayTrackRef.current = resolveAndPlayTrack;
  }, [resolveAndPlayTrack]);

  // Sync audio engine when play state or track changes (preserves full collection or explicit playlist/queue scope)
  const playTrack = useCallback(
    (
      track: Track,
      startAt = 0,
      options?: {
        mode?: PlaybackQueueMode;
        playlistId?: string | null;
        contextTrackIds?: string[];
        skipHistoryPush?: boolean;
      }
    ) => {
      audioEngine.unlockOnUserGesture();

      if (isPlaying && currentTrack && lastPlaybackCheckpointMsRef.current !== null) {
        const elapsedSec = (Date.now() - lastPlaybackCheckpointMsRef.current) / 1000;
        if (elapsedSec > 0.1) {
          recordPlaybackEvent('track_changed', currentTrack, elapsedSec, currentTimeRef.current, false);
        }
      }

      if (!options?.skipHistoryPush && currentTrack && currentTrack.id !== track.id) {
        shuffleHistoryRef.current = [...shuffleHistoryRef.current.slice(-49), currentTrack.id];
      }

      if (options?.mode) {
        setQueueMode(options.mode);
        setActiveQueuePlaylistId(options.playlistId ?? null);
        setActiveContextIds(options.contextTrackIds ?? []);
      } else if (options?.playlistId) {
        setQueueMode('playlist');
        setActiveQueuePlaylistId(options.playlistId);
        setActiveContextIds([]);
      }

      setCurrentTrackId(track.id);
      currentTimeRef.current = startAt;
      setCurrentTime(startAt);
      void resolveAndPlayTrack(track, startAt);
    },
    [isPlaying, currentTrack, recordPlaybackEvent, resolveAndPlayTrack]
  );

  const handleTogglePlay = useCallback(() => {
    if (!currentTrack) return;
    const targetEngine = resolvePlaybackTargetEngine(currentTrack);
    if (isPlaying) {
      playRequestSeqRef.current += 1;
      driveFetchAbortRef.current?.abort();
      driveFetchAbortRef.current = null;
      setLoadingDriveTrackId(null);
      setIsPlaying(false);
      if (targetEngine === 'android_native') {
        dispatchNativePause();
      } else {
        audioEngine.pause();
      }
      if (lastPlaybackCheckpointMsRef.current !== null) {
        const elapsedSec = (Date.now() - lastPlaybackCheckpointMsRef.current) / 1000;
        recordPlaybackEvent('paused', currentTrack, elapsedSec, currentTimeRef.current, false);
      }
      lastPlaybackCheckpointMsRef.current = null;
    } else {
      const resumeAt = currentTimeRef.current;
      if (targetEngine === 'android_native') {
        audioEngine.pause();
        dispatchNativeResume();
        if (!activeSessionIdRef.current) {
          void resolveAndPlayTrack(currentTrack, resumeAt);
        } else {
          setIsPlaying(true);
          lastPlaybackCheckpointMsRef.current = Date.now();
          recordPlaybackEvent('resumed', currentTrack, 0, resumeAt, false);
        }
        return;
      }

      dispatchNativePause();
      audioEngine.unlockOnUserGesture();
      const isStreamReady =
        Boolean(currentTrack.audioUrl) &&
        (currentTrack.audioUrl!.startsWith('blob:') ||
          (!driveCookieStreamBlockedRef.current &&
            !forceBlobFallbackTrackIdsRef.current.has(currentTrack.id) &&
            currentTrack.audioUrl!.startsWith('/api/owner/drive-stream/')));

      if (currentTrack.source === 'Google Drive' && !isStreamReady) {
        void resolveAndPlayTrack(currentTrack, resumeAt);
      } else {
        const compat = checkTrackPlaybackCompatibility(currentTrack);
        if (!compat.playable) {
          setIsPlaying(false);
          setPlaybackNotice({
            type: 'unsupported_format',
            trackId: currentTrack.id,
            trackTitle: currentTrack.title,
            formatLabel: compat.formatLabel,
            message: `${compat.reason} ${compat.fallbackSuggestion ?? ''}`.trim(),
          });
          return;
        }
        void audioEngine.startTrack(currentTrack, true, resumeAt).then((started) => {
          if (!started) {
            setIsPlaying(false);
            return;
          }
          setIsPlaying(true);
          lastPlaybackCheckpointMsRef.current = Date.now();
          recordPlaybackEvent(
            activeSessionIdRef.current ? 'resumed' : 'started',
            currentTrack,
            0,
            resumeAt,
            !activeSessionIdRef.current
          );
        });
      }
    }
  }, [currentTrack, isPlaying, recordPlaybackEvent, resolveAndPlayTrack]);

  const handleNext = useCallback(() => {
    if (!currentTrack || navigationTracks.length === 0) return;
    const nextTrack = pickSteppedTrack({
      list: navigationTracks,
      currentTrackId: currentTrack.id,
      direction: 'next',
      shuffle,
    });
    if (nextTrack) {
      playTrack(nextTrack, 0, {
        mode: queueMode,
        playlistId: activeQueuePlaylistId,
        contextTrackIds: activeContextIds,
      });
    }
  }, [
    navigationTracks,
    currentTrack,
    shuffle,
    playTrack,
    queueMode,
    activeQueuePlaylistId,
    activeContextIds,
  ]);

  const handlePrev = useCallback(() => {
    if (!currentTrack || navigationTracks.length === 0) return;
    if (shuffle && shuffleHistoryRef.current.length > 0) {
      const prevId = shuffleHistoryRef.current[shuffleHistoryRef.current.length - 1];
      const historyTrack = navigationTracks.find((t) => t.id === prevId);
      if (historyTrack) {
        shuffleHistoryRef.current = shuffleHistoryRef.current.slice(0, -1);
        playTrack(historyTrack, 0, {
          mode: queueMode,
          playlistId: activeQueuePlaylistId,
          contextTrackIds: activeContextIds,
          skipHistoryPush: true,
        });
        return;
      }
    }
    const prevTrack = pickSteppedTrack({
      list: navigationTracks,
      currentTrackId: currentTrack.id,
      direction: 'prev',
      shuffle: false,
    });
    if (prevTrack) {
      playTrack(prevTrack, 0, {
        mode: queueMode,
        playlistId: activeQueuePlaylistId,
        contextTrackIds: activeContextIds,
        skipHistoryPush: true,
      });
    }
  }, [
    navigationTracks,
    currentTrack,
    shuffle,
    playTrack,
    queueMode,
    activeQueuePlaylistId,
    activeContextIds,
  ]);

  // Playback timer loop & real listening duration heartbeat
  useEffect(() => {
    if (!isPlaying || !currentTrack) return;
    if (lastPlaybackCheckpointMsRef.current === null) {
      lastPlaybackCheckpointMsRef.current = Date.now();
    }

    const id = window.setInterval(() => {
      const now = Date.now();
      const prevCheckpoint = lastPlaybackCheckpointMsRef.current ?? now;
      const realElapsedSec = Math.max(0, Math.min(5, (now - prevCheckpoint) / 1000));

      const mediaTime = audioEngine.getMediaCurrentTime();
      const liveMediaDuration = audioEngine.getMediaDuration();
      const effectiveDuration =
        liveMediaDuration && liveMediaDuration > 0
          ? liveMediaDuration
          : currentTrack.duration > 0
            ? currentTrack.duration
            : 0;

      if (
        liveMediaDuration &&
        liveMediaDuration > 0 &&
        Math.abs(currentTrack.duration - liveMediaDuration) >= 1
      ) {
        setTracks((prev) =>
          prev.map((t) =>
            t.id === currentTrack.id ? { ...t, duration: liveMediaDuration } : t
          )
        );
      }

      if (mediaTime !== null && Number.isFinite(mediaTime)) {
        currentTimeRef.current = mediaTime;
        setCurrentTime(mediaTime);
        if (
          effectiveDuration > 0 &&
          (audioEngine.isMediaEnded() || mediaTime >= effectiveDuration - 0.25)
        ) {
          lastPlaybackCheckpointMsRef.current = now;
          recordPlaybackEvent(
            'completed',
            currentTrack,
            realElapsedSec,
            effectiveDuration,
            false
          );
          if (repeat === 'one') {
            audioEngine.seek(0);
            currentTimeRef.current = 0;
            setCurrentTime(0);
            recordPlaybackEvent('started', currentTrack, 0, 0, true);
          } else {
            handleNext();
          }
        } else if (realElapsedSec >= 0.95) {
          lastPlaybackCheckpointMsRef.current = now;
          recordPlaybackEvent('progress', currentTrack, realElapsedSec, mediaTime, false);
        }
        return;
      }

      if (resolvePlaybackTargetEngine(currentTrack) === 'android_native') {
        if (realElapsedSec >= 0.95) {
          lastPlaybackCheckpointMsRef.current = now;
          recordPlaybackEvent('progress', currentTrack, realElapsedSec, currentTimeRef.current, false);
        }
        return;
      }

      if (realElapsedSec >= 0.95) {
        lastPlaybackCheckpointMsRef.current = now;
        setCurrentTime((prev) => {
          const nextPos = prev + 1;
          currentTimeRef.current = nextPos;
          if (effectiveDuration > 0 && nextPos >= effectiveDuration) {
            recordPlaybackEvent(
              'completed',
              currentTrack,
              realElapsedSec,
              effectiveDuration,
              false
            );
            if (repeat === 'one') {
              recordPlaybackEvent('started', currentTrack, 0, 0, true);
              return 0;
            }
            window.setTimeout(() => handleNext(), 0);
            return 0;
          }
          recordPlaybackEvent('progress', currentTrack, realElapsedSec, nextPos, false);
          return nextPos;
        });
      }
    }, 250);

    return () => window.clearInterval(id);
  }, [isPlaying, currentTrack, repeat, handleNext, recordPlaybackEvent]);

  // Subscribe to native Android Media3 playback & Liquid Glass Island events
  useEffect(() => {
    if (!isAndroidShell) return;
    const unsubscribe = subscribeNativeAndroidEvents((evt) => {
      if (typeof evt.hasOverlayPermission === 'boolean') {
        setAndroidOverlayPermission(evt.hasOverlayPermission);
        if (evt.hasOverlayPermission) {
          setShowOverlayConsentBanner(false);
        }
      }
      if (typeof evt.islandEnabled === 'boolean') {
        setAndroidIslandEnabled(evt.islandEnabled);
      }
      if (evt.trackId && evt.trackId !== currentTrackIdRef.current) {
        const matched = tracksRef.current.find((t) => t.id === evt.trackId);
        if (matched) {
          setCurrentTrackId(matched.id);
        }
      }
      setLoadingDriveTrackId(evt.isBuffering ? evt.trackId || currentTrackIdRef.current : null);
      setIsPlaying(evt.isPlaying);
      if (Number.isFinite(evt.positionMs)) {
        const nextSec = evt.positionMs / 1000;
        currentTimeRef.current = nextSec;
        setCurrentTime(nextSec);
      }
      if (evt.error) {
        setPlaybackNotice({
          type: 'network_error',
          trackId: evt.trackId || currentTrackIdRef.current || 'android-media3',
          trackTitle:
            tracksRef.current.find((t) => t.id === (evt.trackId || currentTrackIdRef.current))
              ?.title || 'Android Audio Stream',
          formatLabel: 'Media3',
          message: evt.error,
        });
      }
      if (evt.completedTrackId) {
        const completed = tracksRef.current.find((t) => t.id === evt.completedTrackId);
        if (completed) {
          recordPlaybackEvent(
            'completed',
            completed,
            1,
            evt.durationMs > 0 ? evt.durationMs / 1000 : completed.duration,
            false
          );
        }
      }
    });
    return unsubscribe;
  }, [isAndroidShell, recordPlaybackEvent]);

  useEffect(() => {
    if (!isAndroidShell) return;
    dispatchNativeQueueSync(queueTracks, repeat, shuffle);
  }, [isAndroidShell, queueTracks, repeat, shuffle]);

  // Handle page unload / suspension interruptions gracefully
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (isPlaying && currentTrack && lastPlaybackCheckpointMsRef.current !== null) {
        const elapsedSec = (Date.now() - lastPlaybackCheckpointMsRef.current) / 1000;
        if (elapsedSec > 0.1) {
          recordPlaybackEvent('interrupted', currentTrack, elapsedSec, currentTime, false);
        }
        lastPlaybackCheckpointMsRef.current = Date.now();
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isPlaying, currentTrack, currentTime, recordPlaybackEvent]);

  // Spacebar shortcut for play/pause when not typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space' && currentTrack) {
        e.preventDefault();
        handleTogglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, currentTrack]);

  const handleSeek = useCallback((seconds: number) => {
    if (!currentTrack) return;
    if (isPlaying && lastPlaybackCheckpointMsRef.current !== null) {
      const elapsedSec = (Date.now() - lastPlaybackCheckpointMsRef.current) / 1000;
      if (elapsedSec > 0.1) {
        recordPlaybackEvent('progress', currentTrack, elapsedSec, currentTimeRef.current, false);
      }
      lastPlaybackCheckpointMsRef.current = Date.now();
    }
    const maxDuration =
      audioEngine.getMediaDuration() ||
      (currentTrack.duration > 0 ? currentTrack.duration : Math.max(seconds, 0));
    const clamped =
      maxDuration > 0 ? Math.max(0, Math.min(maxDuration, seconds)) : Math.max(0, seconds);
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);
    if (resolvePlaybackTargetEngine(currentTrack) === 'android_native') {
      dispatchNativeSeek(clamped);
    } else {
      audioEngine.seek(clamped);
    }
  }, [currentTrack, isPlaying, recordPlaybackEvent]);

  // Android / Desktop Browser Media Session API integration
  const mediaHandlersRef = useRef({
    togglePlay: handleTogglePlay,
    next: handleNext,
    prev: handlePrev,
    seek: handleSeek,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
  });

  useEffect(() => {
    mediaHandlersRef.current = {
      togglePlay: handleTogglePlay,
      next: handleNext,
      prev: handlePrev,
      seek: handleSeek,
      isPlaying,
      currentTime,
      duration: currentTrack?.duration ?? 0,
    };
  }, [handleTogglePlay, handleNext, handlePrev, handleSeek, isPlaying, currentTime, currentTrack]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const safeRegister = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Unsupported action on current browser
      }
    };

    safeRegister('play', () => {
      if (!mediaHandlersRef.current.isPlaying) mediaHandlersRef.current.togglePlay();
    });
    safeRegister('pause', () => {
      if (mediaHandlersRef.current.isPlaying) mediaHandlersRef.current.togglePlay();
    });
    safeRegister('previoustrack', () => mediaHandlersRef.current.prev());
    safeRegister('nexttrack', () => mediaHandlersRef.current.next());
    safeRegister('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        mediaHandlersRef.current.seek(details.seekTime);
      }
    });
    safeRegister('seekbackward', (details) => {
      const offset = details.seekOffset ?? 10;
      mediaHandlersRef.current.seek(Math.max(0, mediaHandlersRef.current.currentTime - offset));
    });
    safeRegister('seekforward', (details) => {
      const offset = details.seekOffset ?? 10;
      mediaHandlersRef.current.seek(mediaHandlersRef.current.currentTime + offset);
    });

    return () => {
      safeRegister('play', null);
      safeRegister('pause', null);
      safeRegister('previoustrack', null);
      safeRegister('nexttrack', null);
      safeRegister('seekto', null);
      safeRegister('seekbackward', null);
      safeRegister('seekforward', null);
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!currentTrack) {
      ms.metadata = null;
      ms.playbackState = 'none';
      return;
    }

    if (typeof MediaMetadata !== 'undefined') {
      try {
        const meta = buildMediaMetadataInit(currentTrack, window.location.origin);
        ms.metadata = new MediaMetadata(meta);
      } catch {
        // Ignore invalid metadata environment
      }
    }
    ms.playbackState = isPlaying ? 'playing' : 'paused';

    const dur =
      audioEngine.getMediaDuration() ||
      (currentTrack.duration > 0 ? currentTrack.duration : 0);
    if (dur > 0 && typeof ms.setPositionState === 'function') {
      try {
        ms.setPositionState({
          duration: dur,
          playbackRate: 1,
          position: Math.max(0, Math.min(dur, currentTimeRef.current)),
        });
      } catch {
        // Ignore position-state clamp issues
      }
    }
  }, [currentTrack, isPlaying]);

  useEffect(() => {
    if (!isPlaying || !currentTrack) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (typeof ms.setPositionState !== 'function') return;

    const id = window.setInterval(() => {
      const dur =
        audioEngine.getMediaDuration() ||
        (currentTrack.duration > 0 ? currentTrack.duration : 0);
      if (dur > 0) {
        try {
          ms.setPositionState({
            duration: dur,
            playbackRate: 1,
            position: Math.max(0, Math.min(dur, currentTimeRef.current)),
          });
        } catch {
          // Non-fatal
        }
      }
    }, 2000);
    return () => window.clearInterval(id);
  }, [isPlaying, currentTrack]);

  const handleVolumeChange = (vol: number) => {
    setVolume(vol);
    audioEngine.setVolume(vol);
  };

  const handleToggleSpatial = () => {
    setSpatialOn((prev) => {
      const next = !prev;
      audioEngine.setSpatial(next);
      return next;
    });
  };

  const handleToggleNoiseReduction = () => {
    setNoiseReductionOn((prev) => {
      const next = !prev;
      audioEngine.setNoiseReduction(next);
      return next;
    });
  };

  const handleToggleBypassDsp = () => {
    setBypassDsp((prev) => {
      const next = !prev;
      audioEngine.setBypassDsp(next);
      return next;
    });
  };

  const handleBandChange = (index: number, gain: number) => {
    setEqBands((prev) =>
      prev.map((band, idx) => (idx === index ? { ...band, gain } : band))
    );
    setActivePresetId('custom');
    audioEngine.setEQBand(index, gain);
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = EQ_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePresetId(presetId);
    setEqBands((prev) =>
      prev.map((band, idx) => ({ ...band, gain: preset.gains[idx] ?? 0 }))
    );
    audioEngine.setAllEQBands(preset.gains);
  };

  const handleToggleFavourite = (trackId: string) => {
    audioEngine.playInteractionSound();
    setTracks((prev) => {
      const next = prev.map((t) =>
        t.id === trackId ? { ...t, isFavourite: !t.isFavourite } : t
      );
      void syncLibraryToServer(next, customPlaylists);
      return next;
    });
  };

  // Phase 2.1: Real Streamed Offline IndexedDB Download & Removal (never fakes offline completion!)
  const handleToggleOffline = async (trackId: string) => {
    const target = tracksRef.current.find((t) => t.id === trackId);
    if (!target) return;
    if (target.offlineStatus === 'downloading') return;

    // 1. Remove from offline IndexedDB vault
    if (target.isOffline) {
      await removeTrackFromOfflineDb(trackId);
      setTracks((prev) => {
        const next = prev.map((t) =>
          t.id === trackId
            ? {
                ...t,
                isOffline: false,
                offlineStatus:
                  t.source === 'Google Drive' ? ('drive_only' as const) : undefined,
                offlineProgress: undefined,
                offlineError: undefined,
              }
            : t
        );
        void syncLibraryToServer(next, customPlaylists);
        return next;
      });
      void refreshOfflineStorageEstimate();
      return;
    }

    // 2. Check browser storage quota before downloading large lossless audio
    const storageEst = await getOfflineStorageEstimate();
    setOfflineStorageEstimate(storageEst);
    if (
      storageEst.supported &&
      target.fileSizeBytes &&
      storageEst.availableBytes > 0 &&
      target.fileSizeBytes > storageEst.availableBytes
    ) {
      setTracks((prev) =>
        prev.map((t) =>
          t.id === trackId
            ? {
                ...t,
                isOffline: false,
                offlineStatus: 'download_failed',
                offlineProgress: undefined,
                offlineError:
                  'Insufficient browser offline storage quota for this audio file. Clear cached tracks first.',
              }
            : t
        )
      );
      return;
    }

    // 3. Local Device track: save active local Blob into IndexedDB vault
    if (target.source === 'Local Device') {
      if (!target.audioUrl) {
        setTracks((prev) =>
          prev.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  isOffline: false,
                  offlineStatus: 'download_failed',
                  offlineError: 'Local audio file bytes are no longer loaded. Re-import the file.',
                }
              : t
          )
        );
        return;
      }
      try {
        const res = await fetch(target.audioUrl);
        const blob = await res.blob();
        const saved = await saveTrackToOfflineDb(target, blob);
        if (!saved.ok) {
          setTracks((prev) =>
            prev.map((t) =>
              t.id === trackId
                ? {
                    ...t,
                    isOffline: false,
                    offlineStatus: 'download_failed',
                    offlineError: saved.error || 'Could not save to offline vault.',
                  }
                : t
            )
          );
          return;
        }
        setTracks((prev) => {
          const next = prev.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  isOffline: true,
                  offlineStatus: 'available_offline' as const,
                  offlineProgress: 100,
                  offlineError: undefined,
                }
              : t
          );
          void syncLibraryToServer(next, customPlaylists);
          return next;
        });
        void refreshOfflineStorageEstimate();
      } catch {
        setTracks((prev) =>
          prev.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  isOffline: false,
                  offlineStatus: 'download_failed',
                  offlineError: 'Failed to read local audio bytes for offline storage.',
                }
              : t
          )
        );
      }
      return;
    }

    // 4. Google Drive track: stream genuine raw bytes from /api/owner/drive-stream/:fileId into IndexedDB
    if (!target.driveFileId) return;
    const ownerToken = ownerTokenRef.current;
    if (!ownerToken) {
      setTracks((prev) =>
        prev.map((t) =>
          t.id === trackId
            ? {
                ...t,
                isOffline: false,
                offlineStatus: 'download_failed',
                offlineError: 'Owner session required to download private Google Drive tracks.',
              }
            : t
        )
      );
      return;
    }

    setTracks((prev) =>
      prev.map((t) =>
        t.id === trackId
          ? {
              ...t,
              offlineStatus: 'downloading',
              offlineProgress: 0,
              offlineError: undefined,
            }
          : t
      )
    );

    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${ownerToken}`,
      };
      const cachedGoogleToken = getCachedGoogleAccessToken();
      if (cachedGoogleToken) {
        headers['X-Google-Access-Token'] = cachedGoogleToken;
      }

      let lastReportedPct = 0;
      const streamUrl = `/api/owner/drive-stream/${encodeURIComponent(target.driveFileId)}`;
      let chunkRes = await fetchDriveAudioBlobChunked({
        streamUrl,
        headers,
        fallbackMimeType: target.mimeType || 'audio/flac',
        expectedSizeBytes: target.fileSizeBytes,
        onProgress: (_received, _total, pct) => {
          const clampedPct = Math.min(99, pct);
          if (clampedPct - lastReportedPct >= 5 || clampedPct === 99) {
            lastReportedPct = clampedPct;
            setTracks((prev) =>
              prev.map((t) =>
                t.id === trackId
                  ? { ...t, offlineStatus: 'downloading', offlineProgress: clampedPct }
                  : t
              )
            );
          }
        },
      });

      if (
        !chunkRes.ok &&
        chunkRes.status === 401 &&
        (chunkRes.errorBody?.code === 'OWNER_SESSION_EXPIRED' ||
          chunkRes.errorBody?.errorCode === 'OWNER_SESSION_EXPIRED')
      ) {
        const recovered = await recoverOwnerSession();
        if (recovered) {
          headers.Authorization = `Bearer ${recovered}`;
          chunkRes = await fetchDriveAudioBlobChunked({
            streamUrl,
            headers,
            fallbackMimeType: target.mimeType || 'audio/flac',
            expectedSizeBytes: target.fileSizeBytes,
          });
        }
      }

      if (!chunkRes.ok && chunkRes.status === 401) {
        clearCachedGoogleAccessToken();
        setDriveSyncState((prev) => ({
          ...prev,
          status: 'reauthorization_required',
          errorMessage:
            'Google Drive authorization expired. Reauthorize in Settings to download offline tracks.',
        }));
        setTracks((prev) =>
          prev.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  isOffline: false,
                  offlineStatus: 'download_failed',
                  offlineProgress: undefined,
                  offlineError: 'Google Drive authorization expired. Reauthorize in Settings.',
                }
              : t
          )
        );
        return;
      }

      if (!chunkRes.ok && chunkRes.status === 404) {
        setTracks((prev) =>
          prev.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  isOffline: false,
                  sourceMissing: true,
                  offlineStatus: 'download_failed',
                  offlineProgress: undefined,
                  offlineError: 'Original audio file was not found in Google Drive.',
                }
              : t
          )
        );
        return;
      }

      if (!chunkRes.ok || !chunkRes.blob) {
        setTracks((prev) =>
          prev.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  isOffline: false,
                  offlineStatus: 'download_failed',
                  offlineProgress: undefined,
                  offlineError: `Google Drive download failed (HTTP ${chunkRes.status}).`,
                }
              : t
          )
        );
        return;
      }

      const downloadedBlob = chunkRes.blob;
      const saveRes = await saveTrackToOfflineDb(target, downloadedBlob);
      if (!saveRes.ok) {
        setTracks((prev) =>
          prev.map((t) =>
            t.id === trackId
              ? {
                  ...t,
                  isOffline: false,
                  offlineStatus: 'download_failed',
                  offlineProgress: undefined,
                  offlineError: saveRes.error || 'Failed to persist audio bytes to IndexedDB vault.',
                }
              : t
          )
        );
        return;
      }

      const offlineUrl = URL.createObjectURL(downloadedBlob);
      setTracks((prev) => {
        const next = prev.map((t) =>
          t.id === trackId
            ? {
                ...t,
                isOffline: true,
                offlineStatus: 'available_offline' as const,
                offlineProgress: 100,
                offlineError: undefined,
                audioUrl: offlineUrl,
              }
            : t
        );
        void syncLibraryToServer(next, customPlaylists);
        return next;
      });
      void refreshOfflineStorageEstimate();
      audioEngine.playNotificationSound();
    } catch {
      setTracks((prev) =>
        prev.map((t) =>
          t.id === trackId
            ? {
                ...t,
                isOffline: false,
                offlineStatus: 'download_failed',
                offlineProgress: undefined,
                offlineError: 'Network error while downloading audio file for offline playback.',
              }
            : t
        )
      );
    }
  };

  const handleDeleteTrack = (trackId: string) => {
    void removeTrackFromOfflineDb(trackId);
    setTracks((prev) => {
      const next = prev.filter((t) => t.id !== trackId);
      void syncLibraryToServer(next, customPlaylists);
      return next;
    });
    setQueueIds((prev) => prev.filter((id) => id !== trackId));
    if (currentTrackId === trackId) {
      audioEngine.pause();
      setIsPlaying(false);
      setCurrentTrackId(null);
      setCurrentTime(0);
    }
    void refreshOfflineStorageEstimate();
  };

  const handleAddToQueue = (track: Track) => {
    setQueueMode('custom_queue');
    setActiveQueuePlaylistId(null);
    setQueueIds((prev) => {
      const base =
        prev.length === 0 && currentTrack && currentTrack.id !== track.id
          ? [currentTrack.id]
          : prev;
      return base.includes(track.id) ? base : [...base, track.id];
    });
  };

  const handleClearQueue = () => {
    setQueueIds([]);
    setQueueMode('collection');
    setActiveQueuePlaylistId(null);
    setActiveContextIds([]);
  };

  const handleSelectTab = (tab: NavTab) => {
    audioEngine.playInteractionSound();
    setIsNowPlayingOpen(false);
    setActiveTab(tab);
    if (tab !== 'library') {
      setSelectedPlaylistId(null);
    }
  };

  const handleSelectSource = (filter: LibraryFilter) => {
    audioEngine.playInteractionSound();
    setSelectedPlaylistId(null);
    setLibraryFilter(filter);
    setIsNowPlayingOpen(false);
    setActiveTab('library');
    recordPlaybackEvent('source_changed', currentTrack, 0, currentTime, false);
  };

  const handleOpenPlaylist = (playlistId: string) => {
    audioEngine.playInteractionSound();
    setSelectedPlaylistId(playlistId);
    setIsNowPlayingOpen(false);
    setActiveTab('library');
  };

  // Phase 2.1: Strict Music-Only Local Audio Import with ID3v2/FLAC tag parsing, duplicate detection & IndexedDB persistence
  const handleImportFiles = async (files: FileList): Promise<LocalImportSummary> => {
    const fileArray = Array.from(files);
    if (fileArray.length === 0) {
      return { importedCount: 0, duplicateCount: 0, rejectedFiles: [] };
    }

    const rejectedFiles: Array<{ name: string; reason: string }> = [];
    const importedTracks: Track[] = [];
    let duplicateCount = 0;

    const workingTracks = [...tracksRef.current];

    for (let idx = 0; idx < fileArray.length; idx++) {
      const file = fileArray[idx];
      const check = validateMusicFile({
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
      });
      if (!check.valid) {
        rejectedFiles.push({
          name: file.name,
          reason: check.reason || `"${file.name}" is not a supported audio format.`,
        });
        continue;
      }

      try {
        const builtTrack = await buildTrackFromLocalFile(file, workingTracks.length + idx);
        if (isDuplicateTrack(workingTracks, builtTrack)) {
          if (builtTrack.audioUrl) URL.revokeObjectURL(builtTrack.audioUrl);
          duplicateCount += 1;
          continue;
        }

        // Save original raw audio bytes in IndexedDB for offline playback & future Save-to-Drive upload
        const saved = await saveTrackToOfflineDb(builtTrack, file);
        const finalizedTrack: Track = saved.ok
          ? builtTrack
          : {
              ...builtTrack,
              isOffline: false,
              offlineStatus: 'download_failed',
              offlineError: saved.error,
            };

        workingTracks.unshift(finalizedTrack);
        importedTracks.push(finalizedTrack);
      } catch (err) {
        rejectedFiles.push({
          name: file.name,
          reason: err instanceof Error ? err.message : `Could not import "${file.name}".`,
        });
      }
    }

    if (importedTracks.length > 0) {
      setTracks((prev) => {
        const merged = [...prev];
        for (const candidate of importedTracks) {
          if (!isDuplicateTrack(merged, candidate)) {
            merged.unshift(candidate);
          }
        }
        void syncLibraryToServer(merged, customPlaylists);
        return merged;
      });
      void refreshOfflineStorageEstimate();
      audioEngine.playNotificationSound();
      playTrack(importedTracks[0], 0);
    }

    return {
      importedCount: importedTracks.length,
      duplicateCount,
      rejectedFiles,
    };
  };

  const handleCreatePlaylist = (title: string, artwork: string) => {
    const newPlaylist: Playlist = {
      id: `playlist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      subtitle: '0 tracks',
      artwork,
      trackIds: [],
    };
    setCustomPlaylists((prev) => {
      const next = [...prev, newPlaylist];
      void syncLibraryToServer(tracksRef.current, next);
      return next;
    });
  };

  const handleAddTrackToPlaylist = (playlistId: string, trackId: string) => {
    if (playlistId === 'favourites') {
      handleToggleFavourite(trackId);
      return;
    }
    setCustomPlaylists((prev) => {
      const next = prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const nextIds = pl.trackIds.includes(trackId)
          ? pl.trackIds
          : [...pl.trackIds, trackId];
        return {
          ...pl,
          trackIds: nextIds,
          subtitle: `${nextIds.length} ${nextIds.length === 1 ? 'track' : 'tracks'}`,
        };
      });
      void syncLibraryToServer(tracksRef.current, next);
      return next;
    });
  };

  const handleRenamePlaylist = (playlistId: string, title: string) => {
    setCustomPlaylists((prev) => {
      const next = renamePlaylistInList(prev, playlistId, title);
      void syncLibraryToServer(tracksRef.current, next);
      return next;
    });
  };

  const handleRemoveTrackFromPlaylist = (playlistId: string, trackId: string) => {
    if (playlistId === 'favourites') {
      handleToggleFavourite(trackId);
      return;
    }
    setCustomPlaylists((prev) => {
      const next = removeTrackFromPlaylistInList(prev, playlistId, trackId);
      void syncLibraryToServer(tracksRef.current, next);
      return next;
    });
  };

  const handleDeletePlaylist = (playlistId: string) => {
    if (playlistId === 'favourites') return;
    setCustomPlaylists((prev) => {
      const next = deletePlaylistFromList(prev, playlistId);
      void syncLibraryToServer(tracksRef.current, next);
      return next;
    });
    if (selectedPlaylistId === playlistId) {
      setSelectedPlaylistId(null);
      setLibraryFilter('all');
    }
    if (activeQueuePlaylistId === playlistId) {
      setQueueMode('collection');
      setActiveQueuePlaylistId(null);
    }
  };

  const handleUpdateTrackMetadata = (
    trackId: string,
    patch: {
      title: string;
      artist: string;
      album: string;
      artwork: string;
      fallbackHue: string;
    }
  ) => {
    setTracks((prev) => {
      const next = prev.map((t) =>
        t.id === trackId
          ? {
              ...t,
              title: patch.title,
              artist: patch.artist,
              album: patch.album,
              artwork: patch.artwork,
              fallbackHue: patch.fallbackHue,
              untaggedMetadata:
                patch.artist === 'Unknown Artist' &&
                patch.album === 'Untagged Album',
            }
          : t
      );
      void syncLibraryToServer(next, customPlaylists);
      return next;
    });
  };

  const handleUpdateSoundSettings = (partial: Partial<AppSoundSettings>) => {
    setSoundSettings((prev) => {
      const next = { ...prev, ...partial };
      audioEngine.updateSoundSettings(next);
      const token = ownerTokenRef.current;
      if (token) {
        void fetch('/api/owner/sound-settings', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Sonora-Client': 'sonora-web-v1',
          },
          body: JSON.stringify({ soundSettings: next }),
        }).catch(() => {});
      }
      return next;
    });
  };

  // Phase 2.2: Personal Song Artwork Customization Handlers (Private Server Storage + Offline Sync)
  const applyTrackArtworkUpdate = useCallback(
    (updatedTrack: Track) => {
      setTracks((prev) =>
        prev.map((t) =>
          t.id === updatedTrack.id
            ? {
                ...t,
                artwork: updatedTrack.artwork,
                originalArtwork: updatedTrack.originalArtwork,
                hasCustomArtwork: updatedTrack.hasCustomArtwork,
                customArtworkId: updatedTrack.customArtworkId,
                customArtworkUpdatedAt: updatedTrack.customArtworkUpdatedAt,
                fallbackHue: updatedTrack.fallbackHue || t.fallbackHue,
              }
            : t
        )
      );
      void updateOfflineTrackMetadataInDb(updatedTrack.id, {
        artwork: updatedTrack.artwork,
        originalArtwork: updatedTrack.originalArtwork,
        hasCustomArtwork: updatedTrack.hasCustomArtwork,
        customArtworkId: updatedTrack.customArtworkId,
        customArtworkUpdatedAt: updatedTrack.customArtworkUpdatedAt,
        fallbackHue: updatedTrack.fallbackHue,
      });
    },
    []
  );

  const handleSaveUploadedTrackArtwork = async (
    trackId: string,
    imageDataUrl: string
  ): Promise<{ ok: boolean; message: string }> => {
    const ownerToken = ownerTokenRef.current;
    if (!ownerToken) {
      return { ok: false, message: 'Owner session required to save custom song artwork.' };
    }
    try {
      const res = await fetch(`/api/owner/tracks/${encodeURIComponent(trackId)}/artwork`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
          'X-Sonora-Client': 'sonora-web-v1',
        },
        body: JSON.stringify({
          mode: 'upload',
          imageDataUrl,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        track?: Track;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.track) {
        return {
          ok: false,
          message: data.error || 'Failed to save custom song artwork.',
        };
      }
      applyTrackArtworkUpdate(data.track);
      audioEngine.playNotificationSound();
      return {
        ok: true,
        message: 'Custom song artwork saved privately in SONORA.',
      };
    } catch {
      return {
        ok: false,
        message: 'Network error while saving custom song artwork.',
      };
    }
  };

  const handleApplyPresetTrackArtwork = async (
    trackId: string,
    presetId: string
  ): Promise<{ ok: boolean; message: string }> => {
    const ownerToken = ownerTokenRef.current;
    if (!ownerToken) {
      return { ok: false, message: 'Owner session required to update song artwork.' };
    }
    try {
      const res = await fetch(`/api/owner/tracks/${encodeURIComponent(trackId)}/artwork`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
          'X-Sonora-Client': 'sonora-web-v1',
        },
        body: JSON.stringify({
          mode: 'preset',
          presetId,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        track?: Track;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.track) {
        return {
          ok: false,
          message: data.error || 'Failed to apply preserved SONORA preset.',
        };
      }
      applyTrackArtworkUpdate(data.track);
      audioEngine.playInteractionSound();
      return {
        ok: true,
        message: 'Applied preserved SONORA cover preset.',
      };
    } catch {
      return {
        ok: false,
        message: 'Network error while applying SONORA cover preset.',
      };
    }
  };

  const handleResetOrRemoveTrackArtwork = async (
    trackId: string,
    mode: 'reset' | 'remove'
  ): Promise<{ ok: boolean; message: string }> => {
    const ownerToken = ownerTokenRef.current;
    if (!ownerToken) {
      return { ok: false, message: 'Owner session required to reset song artwork.' };
    }
    try {
      const res = await fetch(
        `/api/owner/tracks/${encodeURIComponent(trackId)}/artwork?mode=${encodeURIComponent(mode)}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'X-Sonora-Client': 'sonora-web-v1',
          },
        }
      );
      const data = (await res.json()) as {
        ok?: boolean;
        track?: Track;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.track) {
        return {
          ok: false,
          message: data.error || 'Failed to reset song artwork.',
        };
      }
      applyTrackArtworkUpdate(data.track);
      audioEngine.playInteractionSound();
      return {
        ok: true,
        message:
          mode === 'remove'
            ? 'Custom artwork removed and default SONORA cover restored.'
            : 'Original song artwork restored.',
      };
    } catch {
      return {
        ok: false,
        message: 'Network error while resetting song artwork.',
      };
    }
  };

  // Phase 2.2: Real Google OAuth Connection via Firebase Auth + Step-by-Step Safe Diagnostics + Server Drive API v3 Verification
  // Also establishes a verified owner session in one step when ownerToken is absent (cold production load).
  const handleConnectGoogleDrive = async (options?: {
    forceAccountSelect?: boolean;
    forceConsent?: boolean;
    includeUploadScope?: boolean;
  }): Promise<{ ok: boolean; message: string; folderConfirmed?: boolean }> => {
    const steps: DriveAuthDiagnosticStep[] = buildDriveDiagnosticSteps();
    const updateStep = (
      stepNum: number,
      status: DriveAuthDiagnosticStep['status'],
      detail: string
    ) => {
      const idx = steps.findIndex((s) => s.step === stepNum);
      if (idx >= 0) {
        steps[idx] = {
          ...steps[idx],
          status,
          detail: sanitizeDiagnosticDetail(detail),
          timestamp: Date.now(),
        };
      }
    };

    const mergeServerSteps = (serverSteps?: DriveAuthDiagnosticStep[]) => {
      if (!Array.isArray(serverSteps) || serverSteps.length === 0) return [...steps];
      const byStep = new Map<number, DriveAuthDiagnosticStep>();
      for (const s of steps) byStep.set(s.step, s);
      for (const s of serverSteps) {
        if (s.step >= 6) {
          byStep.set(s.step, s);
        }
      }
      return Array.from(byStep.values()).sort((a, b) => a.step - b.step);
    };

    updateStep(1, 'ok', 'Owner clicked Sign in with Google.');
    updateStep(2, 'in_progress', 'Opening Google OAuth popup via Firebase Auth...');

    setDriveSyncState((prev) => ({
      ...prev,
      status: 'signing_in',
      errorMessage: null,
      diagnostics: [...steps],
    }));

    try {
      explicitlyLoggedOutRef.current = false;
      silentRenewalAttemptedRef.current = false;
      const signInResult = await signInWithGoogleDrive({
        forceAccountSelect: options?.forceAccountSelect,
        forceConsent: options?.forceConsent,
        includeUploadScope: options?.includeUploadScope ?? true,
        onStageChange: (stage) => {
          if (stage === 'signing_in') {
            updateStep(2, 'ok', 'Google sign-in popup opened.');
            updateStep(3, 'in_progress', 'Waiting for owner to choose Google account and approve scopes.');
            setDriveSyncState((prev) => ({
              ...prev,
              status: 'signing_in',
              diagnostics: [...steps],
            }));
          } else if (stage === 'awaiting_permission') {
            updateStep(2, 'ok', 'Google sign-in popup opened.');
            updateStep(3, 'in_progress', 'Awaiting Google Drive scope approval in popup.');
            setDriveSyncState((prev) => ({
              ...prev,
              status: 'awaiting_permission',
              diagnostics: [...steps],
            }));
          } else if (stage === 'authenticated') {
            updateStep(3, 'ok', 'Google account selected and consent submitted.');
            updateStep(4, 'ok', 'Firebase Auth verified Google sign-in.');
            updateStep(5, 'in_progress', 'Extracting in-memory Google OAuth access token.');
            setDriveSyncState((prev) => ({
              ...prev,
              status: 'authenticated',
              diagnostics: [...steps],
            }));
          }
        },
      });

      updateStep(3, 'ok', `Selected Google account ${signInResult.email}.`);
      updateStep(4, 'ok', 'Firebase authentication succeeded.');
      updateStep(5, 'ok', 'Google OAuth access token received in memory.');

      const establishVerifiedOwnerSession = async (): Promise<
        { ok: true; token: string } | { ok: false; error: string }
      > => {
        const fbIdToken = await getFirebaseIdTokenSafe(true);
        let verifyRes: Response;
        try {
          verifyRes = await fetch('/api/auth/verify', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              'X-Sonora-Client': 'sonora-web-v1',
            },
            body: JSON.stringify({
              email: signInResult.email,
              googleAccessToken: signInResult.accessToken,
              ...(fbIdToken ? { firebaseIdToken: fbIdToken } : {}),
            }),
          });
        } catch (netErr) {
          return {
            ok: false,
            error: describeAuthNetworkException(netErr, '/api/auth/verify'),
          };
        }
        const parsedVerify = await parseAuthApiResponse<{
          authenticated?: boolean;
          token?: string;
          profile?: OwnerProfileSession;
          driveSync?: GoogleDriveSyncState;
          error?: string;
          code?: string;
          errorCode?: string;
        }>(verifyRes, '/api/auth/verify');
        const verifyData = parsedVerify.data;
        if (
          !parsedVerify.ok ||
          !verifyData?.authenticated ||
          !verifyData.token ||
          !verifyData.profile
        ) {
          return {
            ok: false,
            error:
              parsedVerify.errorMessage ||
              verifyData?.error ||
              'Unauthorized Google account rejected by SONORA single-owner allowlist.',
          };
        }
        ownerTokenRef.current = verifyData.token;
        setOwnerProfile(verifyData.profile);
        return { ok: true, token: verifyData.token };
      };

      // If no server owner session existed yet, establish it strictly through /api/auth/verify first
      let ownerToken = ownerTokenRef.current;
      let justVerifiedOwner = false;
      if (!ownerToken) {
        const established = await establishVerifiedOwnerSession();
        if (!established.ok) {
          const rejectMsg = established.error;
          updateStep(6, 'failed', rejectMsg);
          setDriveSyncState((prev) => ({
            ...prev,
            status: 'connection_failed',
            driveApiVerified: false,
            firebaseAuthenticatedEmail: signInResult.email,
            errorMessage: rejectMsg,
            diagnostics: [...steps],
          }));
          return { ok: false, message: rejectMsg };
        }
        ownerToken = established.token;
        justVerifiedOwner = true;
      }

      updateStep(8, 'in_progress', 'Sending authorized verification request to /api/owner/drive-connect.');

      setDriveSyncState((prev) => ({
        ...prev,
        status: 'checking_permissions',
        firebaseAuthenticatedEmail: signInResult.email,
        diagnostics: [...steps],
      }));

      type DriveConnectPayload = {
        ok?: boolean;
        token?: string;
        profile?: OwnerProfileSession;
        driveSync?: GoogleDriveSyncState;
        tracks?: Track[];
        diagnostics?: DriveAuthDiagnosticStep[];
        error?: string;
        code?: string;
        errorCode?: string;
      };

      const postDriveConnect = async (tokenToUse: string) => {
        const rawRes = await fetch('/api/owner/drive-connect', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenToUse}`,
            'X-Sonora-Client': 'sonora-web-v1',
          },
          body: JSON.stringify({
            googleAccessToken: signInResult.accessToken,
          }),
        });
        const parsed = await parseAuthApiResponse<DriveConnectPayload>(
          rawRes,
          '/api/owner/drive-connect'
        );
        return { rawRes, parsed };
      };

      let connectAttempt = await postDriveConnect(ownerToken);
      let res = connectAttempt.rawRes;
      let parsedConnect = connectAttempt.parsed;
      let data: DriveConnectPayload = parsedConnect.data || {
        ok: false,
        error: parsedConnect.errorMessage,
      };

      if (
        res.status === 401 &&
        (data.code === 'OWNER_SESSION_EXPIRED' || data.errorCode === 'OWNER_SESSION_EXPIRED')
      ) {
        let retryToken = await recoverOwnerSession();
        if (!retryToken) {
          const established = await establishVerifiedOwnerSession();
          if (established.ok) {
            retryToken = established.token;
            justVerifiedOwner = true;
          } else {
            updateStep(6, 'failed', established.error);
            setDriveSyncState((prev) => ({
              ...prev,
              status: 'connection_failed',
              driveApiVerified: false,
              firebaseAuthenticatedEmail: signInResult.email,
              errorMessage: established.error,
              diagnostics: [...steps],
            }));
            return { ok: false, message: established.error };
          }
        }
        if (retryToken) {
          connectAttempt = await postDriveConnect(retryToken);
          res = connectAttempt.rawRes;
          parsedConnect = connectAttempt.parsed;
          data = parsedConnect.data || {
            ok: false,
            error: parsedConnect.errorMessage,
          };
        }
      }

      updateStep(8, 'ok', `Backend /api/owner/drive-connect responded with HTTP ${res.status}.`);

      const mergedDiagnostics = mergeServerSteps(data.diagnostics || data.driveSync?.diagnostics);

      if (!res.ok || !data.ok) {
        const failureStatus =
          data.driveSync?.status && data.driveSync.status !== 'connected'
            ? data.driveSync.status
            : res.status === 401
              ? 'reauthorization_required'
              : res.status === 403 &&
                  (data.code === 'DRIVE_SCOPE_NOT_GRANTED' ||
                    data.errorCode === 'INSUFFICIENT_DRIVE_PERMISSIONS')
                ? 'awaiting_permission'
                : 'connection_failed';
        setDriveSyncState((prev) => ({
          ...(data.driveSync || prev),
          status: failureStatus,
          driveApiVerified: false,
          firebaseAuthenticatedEmail: signInResult.email,
          errorMessage: data.error || 'Google Drive authorization failed.',
          diagnostics: mergedDiagnostics,
        }));
        return {
          ok: false,
          message: data.error || 'Google Drive authorization was not completed.',
        };
      }

      // Always refresh the active sealed session token so Drive credentials survive cold starts
      if (data.token) {
        ownerTokenRef.current = data.token;
      }
      if (data.profile) setOwnerProfile(data.profile);
      if (Array.isArray(data.tracks) && data.tracks.length > 0) {
        setTracks((prev) =>
          mergeServerTracksIntoClient(prev, data.tracks!, offlineBlobUrlCacheRef.current)
        );
      }
      if (data.driveSync) {
        setDriveSyncState({
          ...data.driveSync,
          firebaseAuthenticatedEmail: signInResult.email,
          diagnostics: mergedDiagnostics,
        });
      }
      setPlaybackNotice(null);
      audioEngine.playNotificationSound();

      if (justVerifiedOwner && ownerTokenRef.current) {
        void syncAnalyticsFromServer(selectedAnalyticsPeriod, ownerTokenRef.current);
      }

      // If library has no Drive tracks yet (e.g. fresh production cold start), auto-sync confirmed folder
      // or locate the owner's MUSIC folder automatically when Drive read permission is granted.
      const existingDriveCount =
        tracksRef.current.filter((t) => t.source === 'Google Drive').length +
        (Array.isArray(data.tracks) ? data.tracks.filter((t) => t.source === 'Google Drive').length : 0);
      if (existingDriveCount === 0 && data.driveSync?.canReadDrive) {
        if (data.driveSync.folderConfirmed && data.driveSync.selectedFolderId) {
          void handleSyncDriveFolder({
            folderId: data.driveSync.selectedFolderId,
            folderName: data.driveSync.selectedFolderName,
            includeSubfolders: data.driveSync.includeSubfolders,
          });
        } else {
          void (async () => {
            const rootBrowse = await handleBrowseDriveFolders('root');
            const musicFolder = rootBrowse.folders.find(
              (f) => f.name.trim().toLowerCase() === 'music'
            );
            if (musicFolder) {
              const confirmRes = await handleConfirmDriveFolder(
                musicFolder.id,
                `My Drive / ${musicFolder.name}`,
                true
              );
              if (confirmRes.ok) {
                await handleSyncDriveFolder({
                  folderId: musicFolder.id,
                  folderName: `My Drive / ${musicFolder.name}`,
                  includeSubfolders: true,
                });
              }
            }
          })();
        }
      }

      const scopeSummary = data.driveSync?.canUploadToDrive
        ? 'read-only discovery (drive.readonly) + scoped music upload (drive.file)'
        : 'read-only Google Drive access (drive.readonly)';

      return {
        ok: true,
        message: `Connected ${data.driveSync?.connectedAccountEmail || signInResult.email} with ${scopeSummary} (Drive API v3 verified).`,
        folderConfirmed: Boolean(data.driveSync?.folderConfirmed),
      };
    } catch (err) {
      const oauthErr = err instanceof GoogleOAuthError ? err : null;
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to complete Google Drive authorization.';

      if (oauthErr?.code === 'authorization_denied') {
        updateStep(3, 'failed', msg);
      } else if (
        oauthErr?.code === 'unauthorized_domain' ||
        oauthErr?.code === 'popup_blocked' ||
        oauthErr?.code === 'operation_not_allowed'
      ) {
        updateStep(2, 'failed', msg);
      } else if (oauthErr?.code === 'missing_token') {
        updateStep(5, 'failed', msg);
      } else {
        updateStep(4, 'failed', msg);
      }

      const nextStatus =
        oauthErr?.code === 'authorization_denied'
          ? ('awaiting_permission' as const)
          : ('connection_failed' as const);

      setDriveSyncState((prev) => ({
        ...prev,
        status: nextStatus,
        driveApiVerified: false,
        errorMessage: msg,
        diagnostics: [...steps],
      }));
      return { ok: false, message: msg };
    }
  };

  // Phase 2.1/2.2: Explicit Google Picker Folder Authorization for `drive.file` uploads
  const handleAuthorizeFolderWithPicker = async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    let ownerToken = ownerTokenRef.current;
    if (!ownerToken) {
      ownerToken = await recoverOwnerSession();
    }
    const googleToken = getCachedGoogleAccessToken();
    if (!ownerToken || !googleToken) {
      return {
        ok: false,
        message:
          'Active Google Drive authorization is required before opening Google Picker. Please sign in or reauthorize first.',
      };
    }

    const previousStatus = driveSyncState.status;
    setDriveSyncState((prev) => ({ ...prev, status: 'authorizing_folder' }));

    const picked = await openGoogleDriveFolderPicker(googleToken);
    if (!picked.picked) {
      setDriveSyncState((prev) => ({
        ...prev,
        status: previousStatus === 'connected' ? 'connected' : prev.status,
      }));
      return {
        ok: false,
        message: picked.cancelled
          ? 'Google Picker closed without changing your music folder.'
          : picked.error || 'Could not open Google Picker.',
      };
    }

    try {
      const postConfig = (tokenToUse: string) =>
        fetch('/api/owner/drive-config', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenToUse}`,
            'X-Google-Access-Token': googleToken,
            'X-Sonora-Client': 'sonora-web-v1',
          },
          body: JSON.stringify({
            selectedDriveFolderId: picked.folderId,
            selectedDriveFolder: picked.folderName,
            includeSubfolders: driveSyncState.includeSubfolders,
            pickerAuthorized: true,
          }),
        });

      let res = await postConfig(ownerToken);
      let data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        profile?: OwnerProfileSession;
        driveSync?: GoogleDriveSyncState;
        error?: string;
        code?: string;
        errorCode?: string;
      };
      if (
        res.status === 401 &&
        (data.code === 'OWNER_SESSION_EXPIRED' || data.errorCode === 'OWNER_SESSION_EXPIRED')
      ) {
        const recovered = await recoverOwnerSession();
        if (recovered) {
          res = await postConfig(recovered);
          data = (await res.json()) as typeof data;
        }
      }
      if (!res.ok || !data.ok) {
        setDriveSyncState((prev) => ({
          ...prev,
          status: previousStatus === 'connected' ? 'connected' : prev.status,
        }));
        return {
          ok: false,
          message: data.error || 'Failed to save Google Picker folder authorization.',
        };
      }
      if (data.token) ownerTokenRef.current = data.token;
      if (data.profile) setOwnerProfile(data.profile);
      if (data.driveSync) setDriveSyncState(data.driveSync);
      audioEngine.playNotificationSound();
      return {
        ok: true,
        message: `Authorized "${picked.folderName}" (${picked.folderId}) via Google Picker for SONORA music sync and uploads.`,
      };
    } catch {
      setDriveSyncState((prev) => ({
        ...prev,
        status: previousStatus === 'connected' ? 'connected' : prev.status,
      }));
      return {
        ok: false,
        message: 'Network error while saving Google Picker folder selection.',
      };
    }
  };

  // Phase 2.1: Resumable Google Drive Music Upload Queue Engine (MAX_CONCURRENT_DRIVE_UPLOADS = 2)
  const updateUploadTask = useCallback(
    (taskId: string, updater: (task: DriveUploadTask) => DriveUploadTask) => {
      setUploadTasks((prev) => prev.map((t) => (t.id === taskId ? updater(t) : t)));
    },
    []
  );

  const runSingleUploadTask = useCallback(
    async (taskSnapshot: DriveUploadTask, onSlotFinished: () => void) => {
      const controller = new AbortController();
      uploadAbortControllersRef.current.set(taskSnapshot.id, controller);

      updateUploadTask(taskSnapshot.id, (t) => ({
        ...t,
        status: 'uploading',
        updatedAt: Date.now(),
        errorMessage: null,
      }));

      setTracks((prev) =>
        prev.map((tr) =>
          tr.id === taskSnapshot.trackId
            ? { ...tr, uploadStatus: 'uploading' as const }
            : tr
        )
      );

      try {
        const googleToken = getCachedGoogleAccessToken();
        if (!googleToken) {
          throw new DriveUploadError(
            'REAUTH_REQUIRED',
            'Google Drive access token expired. Reauthorize Google Drive in Settings and click Resume Upload.',
            taskSnapshot.resumableSessionUri
          );
        }

        // Load genuine raw audio bytes from IndexedDB (never base64 JSON!)
        let audioBlob = await getOfflineTrackBlobFromDb(taskSnapshot.trackId);
        if (!audioBlob) {
          const track = tracksRef.current.find((tr) => tr.id === taskSnapshot.trackId);
          if (track?.audioUrl) {
            const blobRes = await fetch(track.audioUrl);
            if (blobRes.ok) {
              audioBlob = await blobRes.blob();
            }
          }
        }
        if (!audioBlob || audioBlob.size <= 0) {
          throw new DriveUploadError(
            'INVALID_FILE',
            'Original local audio bytes are unavailable on this device. Re-import the audio file before uploading.'
          );
        }

        const result = await uploadAudioFileResumable({
          accessToken: googleToken,
          fileBlob: audioBlob,
          fileName: taskSnapshot.fileName,
          mimeType: taskSnapshot.mimeType,
          destinationFolderId: taskSnapshot.destinationFolderId,
          existingSessionUri: taskSnapshot.resumableSessionUri,
          signal: controller.signal,
          onProgress: (prog) => {
            updateUploadTask(taskSnapshot.id, (t) => ({
              ...t,
              bytesUploaded: prog.bytesUploaded,
              fileSizeBytes: prog.totalBytes,
              progressPercent: prog.progressPercent,
              speedBytesPerSec: prog.speedBytesPerSec,
              etaSeconds: prog.etaSeconds,
              resumableSessionUri: prog.resumableSessionUri,
            }));
          },
        });

        // Register verified uploaded Drive file into unified personal library (zero duplicates!)
        const ownerToken = ownerTokenRef.current;
        if (ownerToken) {
          const regRes = await fetch('/api/owner/drive-upload-register', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${ownerToken}`,
              'X-Sonora-Client': 'sonora-web-v1',
            },
            body: JSON.stringify({
              localTrackId: taskSnapshot.trackId,
              driveFileId: result.file.id,
              folderId: taskSnapshot.destinationFolderId,
              fileName: result.file.name || taskSnapshot.fileName,
              mimeType: result.file.mimeType || taskSnapshot.mimeType,
              sizeBytes: Number(result.file.size) || audioBlob.size,
              md5Checksum: result.file.md5Checksum,
              modifiedTime: result.file.modifiedTime || result.file.createdTime,
            }),
          });
          if (regRes.ok) {
            const regData = (await regRes.json()) as {
              ok?: boolean;
              tracks?: Track[];
              driveSync?: GoogleDriveSyncState;
            };
            if (regData.driveSync) {
              setDriveSyncState(regData.driveSync);
            }
          }
        }

        // Merge verified Drive file ID directly onto the existing local track so it never duplicates
        setTracks((prev) =>
          prev.map((tr) =>
            tr.id === taskSnapshot.trackId
              ? {
                  ...tr,
                  driveFileId: result.file.id,
                  driveFolderId: taskSnapshot.destinationFolderId,
                  md5Checksum: result.file.md5Checksum || tr.md5Checksum,
                  uploadStatus: 'saved_to_drive' as const,
                }
              : tr
          )
        );

        updateUploadTask(taskSnapshot.id, (t) => ({
          ...t,
          status: 'completed',
          bytesUploaded: t.fileSizeBytes,
          progressPercent: 100,
          etaSeconds: 0,
          driveFileId: result.file.id,
          resumableSessionUri: null,
          errorMessage: null,
          updatedAt: Date.now(),
        }));

        audioEngine.playNotificationSound();
      } catch (err) {
        const uploadErr = err instanceof DriveUploadError ? err : null;
        if (uploadErr?.code === 'CANCELLED') {
          updateUploadTask(taskSnapshot.id, (t) => ({
            ...t,
            status: 'cancelled',
            speedBytesPerSec: null,
            etaSeconds: null,
            resumableSessionUri: null,
            errorMessage: 'Upload cancelled by owner.',
          }));
          setTracks((prev) =>
            prev.map((tr) =>
              tr.id === taskSnapshot.trackId
                ? { ...tr, uploadStatus: 'local_only' as const }
                : tr
            )
          );
        } else {
          if (uploadErr?.code === 'REAUTH_REQUIRED') {
            clearCachedGoogleAccessToken();
            setDriveSyncState((prev) => ({
              ...prev,
              status: 'reauthorization_required',
              errorMessage: uploadErr.message,
            }));
          }
          const errMsg =
            err instanceof Error
              ? err.message
              : 'Music upload to Google Drive failed.';
          updateUploadTask(taskSnapshot.id, (t) => ({
            ...t,
            status: 'failed',
            speedBytesPerSec: null,
            etaSeconds: null,
            resumableSessionUri: uploadErr?.resumableSessionUri ?? t.resumableSessionUri,
            errorMessage: errMsg,
          }));
          setTracks((prev) =>
            prev.map((tr) =>
              tr.id === taskSnapshot.trackId
                ? { ...tr, uploadStatus: 'upload_failed' as const }
                : tr
            )
          );
        }
      } finally {
        uploadAbortControllersRef.current.delete(taskSnapshot.id);
        activeUploadsCountRef.current = Math.max(0, activeUploadsCountRef.current - 1);
        onSlotFinished();
      }
    },
    [updateUploadTask]
  );

  const drainUploadQueue = useCallback(() => {
    while (activeUploadsCountRef.current < MAX_CONCURRENT_DRIVE_UPLOADS) {
      const nextQueued = uploadTasksRef.current.find((t) => t.status === 'queued');
      if (!nextQueued) break;
      activeUploadsCountRef.current += 1;
      // Immediately mark in ref so the while-loop won't pick the same queued task twice
      nextQueued.status = 'uploading';
      void runSingleUploadTask({ ...nextQueued }, () => {
        window.setTimeout(() => drainUploadQueue(), 0);
      });
    }
  }, [runSingleUploadTask]);

  const enqueueDriveUpload = useCallback(
    (
      track: Track,
      fileNameToUpload: string,
      destinationFolderId: string,
      destinationFolderName: string
    ) => {
      const taskId = `upload-${track.id}-${Date.now()}`;
      const now = Date.now();
      const newTask: DriveUploadTask = {
        id: taskId,
        trackId: track.id,
        trackTitle: track.title,
        fileName: fileNameToUpload,
        mimeType: track.mimeType || 'audio/mpeg',
        fileSizeBytes: track.fileSizeBytes || Math.round(track.sizeMb * 1024 * 1024),
        destinationFolderId,
        destinationFolderName,
        status: 'queued',
        bytesUploaded: 0,
        progressPercent: 0,
        speedBytesPerSec: null,
        etaSeconds: null,
        resumableSessionUri: null,
        driveFileId: null,
        errorMessage: null,
        retryCount: 0,
        createdAt: now,
        updatedAt: now,
      };

      const nextList = [newTask, ...uploadTasksRef.current];
      uploadTasksRef.current = nextList;
      setUploadTasks(nextList);
      setTracks((prev) =>
        prev.map((tr) =>
          tr.id === track.id ? { ...tr, uploadStatus: 'queued' as const } : tr
        )
      );
      drainUploadQueue();
    },
    [drainUploadQueue]
  );

  const handleCancelUpload = useCallback((taskId: string) => {
    const controller = uploadAbortControllersRef.current.get(taskId);
    if (controller) {
      controller.abort();
      return;
    }
    setUploadTasks((prev) =>
      prev.map((t) =>
        t.id === taskId && t.status === 'queued'
          ? { ...t, status: 'cancelled', errorMessage: 'Upload cancelled before starting.' }
          : t
      )
    );
  }, []);

  const handleRetryUpload = useCallback(
    (taskId: string) => {
      const nextList = uploadTasksRef.current.map((t) =>
        t.id === taskId && (t.status === 'failed' || t.status === 'cancelled')
          ? {
              ...t,
              status: 'queued' as const,
              retryCount: t.retryCount + 1,
              updatedAt: Date.now(),
              errorMessage: null,
            }
          : t
      );
      uploadTasksRef.current = nextList;
      setUploadTasks(nextList);
      drainUploadQueue();
    },
    [drainUploadQueue]
  );

  const handleClearFinishedUploads = useCallback(() => {
    setUploadTasks((prev) =>
      prev.filter((t) => t.status === 'uploading' || t.status === 'queued')
    );
  }, []);

  // Phase 2.1: Initiate Save to Google Drive with Connection, Scope, Folder & Duplicate Checks
  const handleRequestSaveTrackToDrive = async (track: Track) => {
    const originalFileName =
      track.fileName ||
      `${track.title.replace(/[^a-zA-Z0-9._ -]/g, '_')}.${(track.shortFormat || 'mp3').toLowerCase()}`;

    const validation = validateMusicFile({
      name: originalFileName,
      mimeType: track.mimeType,
      sizeBytes: track.fileSizeBytes,
    });
    if (!validation.valid) {
      setPlaybackNotice({
        type: 'unsupported_format',
        trackId: track.id,
        trackTitle: track.title,
        formatLabel: track.format,
        message: validation.reason || 'Only supported music files can be saved to Google Drive.',
      });
      return;
    }

    const googleToken = getCachedGoogleAccessToken();
    const isDriveConnected =
      driveSyncState.status === 'connected' && Boolean(googleToken);
    if (!isDriveConnected) {
      setSaveToDriveModal({ kind: 'needs_connection', track });
      return;
    }

    if (!driveSyncState.canUploadToDrive) {
      setSaveToDriveModal({ kind: 'needs_upload_scope', track });
      return;
    }

    if (!driveSyncState.folderConfirmed || !driveSyncState.selectedFolderId) {
      setSaveToDriveModal({ kind: 'needs_folder', track });
      return;
    }

    const folderId = driveSyncState.selectedFolderId;
    const folderName = driveSyncState.selectedFolderName || 'My Drive';

    // 1. Check local unified library for an existing Drive copy
    const localDup = findDriveDuplicateForTrack(track, tracksRef.current);
    if (localDup?.driveFileId) {
      setSaveToDriveModal({
        kind: 'duplicate_found',
        track,
        existingDriveFile: {
          id: localDup.driveFileId,
          name: localDup.fileName || localDup.title,
          size: localDup.fileSizeBytes ? String(localDup.fileSizeBytes) : undefined,
          md5Checksum: localDup.md5Checksum,
        },
        destinationFolderId: folderId,
        destinationFolderName: folderName,
      });
      return;
    }

    // 2. Live duplicate check inside the owner's selected Google Drive folder
    const ownerToken = ownerTokenRef.current;
    if (ownerToken && googleToken) {
      try {
        const params = new URLSearchParams({
          folderId,
          fileName: originalFileName,
          fileSizeBytes: String(track.fileSizeBytes || 0),
        });
        const dupRes = await fetch(`/api/owner/drive-check-duplicate?${params.toString()}`, {
          headers: {
            Authorization: `Bearer ${ownerToken}`,
            'X-Google-Access-Token': googleToken,
          },
        });
        if (dupRes.ok) {
          const dupData = (await dupRes.json()) as {
            ok?: boolean;
            duplicateFound?: boolean;
            match?: {
              driveFileId: string;
              fileName: string;
              sizeBytes?: number;
              md5Checksum?: string;
            } | null;
          };
          if (dupData.duplicateFound && dupData.match) {
            setSaveToDriveModal({
              kind: 'duplicate_found',
              track,
              existingDriveFile: {
                id: dupData.match.driveFileId,
                name: dupData.match.fileName,
                size: dupData.match.sizeBytes ? String(dupData.match.sizeBytes) : undefined,
                md5Checksum: dupData.match.md5Checksum,
              },
              destinationFolderId: folderId,
              destinationFolderName: folderName,
            });
            return;
          }
        }
      } catch {
        // Proceed to explicit confirmation modal if duplicate probe fails transiently
      }
    }

    setSaveToDriveModal({
      kind: 'confirm_upload',
      track,
      fileNameToUpload: originalFileName,
      destinationFolderId: folderId,
      destinationFolderName: folderName,
    });
  };

  // Link an already-existing Drive copy onto the local track without re-uploading or duplicating
  const handleKeepExistingDriveCopy = async (
    track: Track,
    existingDriveFile: { id: string; name: string; size?: string; md5Checksum?: string },
    folderId: string
  ) => {
    setSaveToDriveModal(null);
    const ownerToken = ownerTokenRef.current;
    if (ownerToken) {
      try {
        await fetch('/api/owner/drive-upload-register', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
            'X-Sonora-Client': 'sonora-web-v1',
          },
          body: JSON.stringify({
            localTrackId: track.id,
            driveFileId: existingDriveFile.id,
            folderId,
            fileName: existingDriveFile.name,
            mimeType: track.mimeType || 'audio/mpeg',
            sizeBytes: Number(existingDriveFile.size) || track.fileSizeBytes || 0,
            md5Checksum: existingDriveFile.md5Checksum,
          }),
        });
      } catch {
        // Non-fatal
      }
    }
    setTracks((prev) =>
      prev.map((tr) =>
        tr.id === track.id
          ? {
              ...tr,
              driveFileId: existingDriveFile.id,
              driveFolderId: folderId,
              md5Checksum: existingDriveFile.md5Checksum || tr.md5Checksum,
              uploadStatus: 'saved_to_drive' as const,
            }
          : tr
      )
    );
  };

  // Phase 2.2: Browse Accessible Google Drive Folders
  const handleBrowseDriveFolders = async (
    parentId: string,
    search?: string
  ): Promise<{ ok: boolean; folders: GoogleDriveFolderEntry[]; error?: string }> => {
    let ownerToken = ownerTokenRef.current;
    if (!ownerToken) {
      ownerToken = await recoverOwnerSession();
    }
    if (!ownerToken) {
      return {
        ok: false,
        folders: [],
        error: 'Owner session required to browse Google Drive folders.',
      };
    }

    const params = new URLSearchParams({ parentId: parentId || 'root' });
    if (search && search.trim()) {
      params.set('search', search.trim());
    }

    const buildHeaders = (tokenToUse: string): Record<string, string> => {
      const hdrs: Record<string, string> = {
        Authorization: `Bearer ${tokenToUse}`,
      };
      const cachedGoogleToken = getCachedGoogleAccessToken();
      if (cachedGoogleToken) {
        hdrs['X-Google-Access-Token'] = cachedGoogleToken;
      }
      return hdrs;
    };

    try {
      let res = await fetch(`/api/owner/drive-folders?${params.toString()}`, {
        headers: buildHeaders(ownerToken),
      });
      let data = (await res.json()) as {
        ok?: boolean;
        folders?: GoogleDriveFolderEntry[];
        driveSync?: GoogleDriveSyncState;
        error?: string;
        code?: string;
        errorCode?: string;
      };
      if (
        res.status === 401 &&
        (data.code === 'OWNER_SESSION_EXPIRED' || data.errorCode === 'OWNER_SESSION_EXPIRED')
      ) {
        const recovered = await recoverOwnerSession();
        if (recovered) {
          res = await fetch(`/api/owner/drive-folders?${params.toString()}`, {
            headers: buildHeaders(recovered),
          });
          data = (await res.json()) as typeof data;
        }
      }
      if (!res.ok || !data.ok) {
        if (data.driveSync) setDriveSyncState(data.driveSync);
        if (
          res.status === 401 &&
          data.code !== 'OWNER_SESSION_EXPIRED' &&
          data.errorCode !== 'OWNER_SESSION_EXPIRED'
        ) {
          clearCachedGoogleAccessToken();
          setOwnerProfile((prev) =>
            prev ? { ...prev, driveConnected: false } : null
          );
        }
        return {
          ok: false,
          folders: [],
          error: data.error || 'Could not list Google Drive folders.',
        };
      }
      return {
        ok: true,
        folders: Array.isArray(data.folders) ? data.folders : [],
      };
    } catch {
      return {
        ok: false,
        folders: [],
        error: 'Network error while browsing Google Drive folders.',
      };
    }
  };

  // Phase 2.2: Confirm Selected Personal Music Folder
  const handleConfirmDriveFolder = async (
    folderId: string,
    folderName: string,
    includeSubfolders: boolean
  ): Promise<{ ok: boolean; message: string }> => {
    let ownerToken = ownerTokenRef.current;
    if (!ownerToken) {
      ownerToken = await recoverOwnerSession();
    }
    if (!ownerToken) {
      return {
        ok: false,
        message: 'Owner session required to save folder selection.',
      };
    }

    try {
      const postConfirm = (tokenToUse: string) => {
        const hdrs: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenToUse}`,
          'X-Sonora-Client': 'sonora-web-v1',
        };
        const cachedGoogleToken = getCachedGoogleAccessToken();
        if (cachedGoogleToken) {
          hdrs['X-Google-Access-Token'] = cachedGoogleToken;
        }
        return fetch('/api/owner/drive-config', {
          method: 'POST',
          headers: hdrs,
          body: JSON.stringify({
            selectedDriveFolderId: folderId,
            selectedDriveFolder: folderName,
            includeSubfolders,
          }),
        });
      };

      let res = await postConfirm(ownerToken);
      let data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        profile?: OwnerProfileSession;
        driveSync?: GoogleDriveSyncState;
        error?: string;
        code?: string;
        errorCode?: string;
      };
      if (
        res.status === 401 &&
        (data.code === 'OWNER_SESSION_EXPIRED' || data.errorCode === 'OWNER_SESSION_EXPIRED')
      ) {
        const recovered = await recoverOwnerSession();
        if (recovered) {
          res = await postConfirm(recovered);
          data = (await res.json()) as typeof data;
        }
      }
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          message: data.error || 'Failed to confirm selected Google Drive folder.',
        };
      }
      if (data.token) ownerTokenRef.current = data.token;
      if (data.profile) setOwnerProfile(data.profile);
      if (data.driveSync) setDriveSyncState(data.driveSync);
      return {
        ok: true,
        message: `Confirmed music folder "${folderName}". Ready to synchronize.`,
      };
    } catch {
      return {
        ok: false,
        message: 'Network error while saving Google Drive folder selection.',
      };
    }
  };

  // Phase 2.3: Real Paginated Google Drive Folder Sync via /api/owner/drive-sync
  const handleSyncDriveFolder = async (options?: {
    folderName?: string;
    folderId?: string;
    includeSubfolders?: boolean;
    retryFileIds?: string[];
  }): Promise<{ ok: boolean; message: string }> => {
    let token = ownerTokenRef.current;
    if (!token) {
      token = await recoverOwnerSession();
    }
    if (!token) {
      return {
        ok: false,
        message: 'Owner session required before syncing Google Drive.',
      };
    }

    setDriveSyncState((prev) => ({
      ...prev,
      status: 'scanning',
      errorMessage: null,
    }));

    const syncStageTimer = window.setTimeout(() => {
      setDriveSyncState((prev) =>
        prev.status === 'scanning' ? { ...prev, status: 'syncing' } : prev
      );
    }, 350);

    try {
      const postSync = (tokenToUse: string) => {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenToUse}`,
          'X-Sonora-Client': 'sonora-web-v1',
        };
        const cachedGoogleToken = getCachedGoogleAccessToken();
        if (cachedGoogleToken) {
          headers['X-Google-Access-Token'] = cachedGoogleToken;
        }
        return fetch('/api/owner/drive-sync', {
          method: 'POST',
          headers,
          body: JSON.stringify(options ?? {}),
        });
      };

      let res = await postSync(token);
      window.clearTimeout(syncStageTimer);

      let data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        totalDiscovered?: number;
        newUploadsDetected?: number;
        duplicatesSkipped?: number;
        missingDriveTrackIds?: string[];
        failedFiles?: { fileId: string; name: string; reason: string }[];
        pagesScanned?: number;
        tracks?: Track[];
        driveSync?: GoogleDriveSyncState;
        error?: string;
        code?: string;
        errorCode?: string;
      };

      if (
        res.status === 401 &&
        (data.code === 'OWNER_SESSION_EXPIRED' || data.errorCode === 'OWNER_SESSION_EXPIRED')
      ) {
        const recovered = await recoverOwnerSession();
        if (recovered) {
          res = await postSync(recovered);
          data = (await res.json()) as typeof data;
        }
      }

      if (!res.ok || !data.ok) {
        if (data.driveSync) {
          setDriveSyncState(data.driveSync);
        } else {
          setDriveSyncState((prev) => ({
            ...prev,
            status: res.status === 401 ? 'reauthorization_required' : 'sync_failed',
            errorMessage: data.error || 'Google Drive sync failed.',
          }));
        }
        if (
          res.status === 401 &&
          data.code !== 'OWNER_SESSION_EXPIRED' &&
          data.errorCode !== 'OWNER_SESSION_EXPIRED'
        ) {
          clearCachedGoogleAccessToken();
          setOwnerProfile((prev) =>
            prev ? { ...prev, driveConnected: false } : null
          );
        }
        return {
          ok: false,
          message:
            data.error ||
            'Google Drive sync could not complete. Verify authorization and folder selection.',
        };
      }

      if (data.token) {
        ownerTokenRef.current = data.token;
      }
      if (data.driveSync) {
        setDriveSyncState(data.driveSync);
      }
      setOwnerProfile((prev) =>
        prev
          ? {
              ...prev,
              driveConnected: true,
              selectedDriveFolder:
                data.driveSync?.selectedFolderName || prev.selectedDriveFolder,
              selectedDriveFolderId:
                data.driveSync?.selectedFolderId || prev.selectedDriveFolderId,
            }
          : null
      );

      if (Array.isArray(data.tracks)) {
        setTracks((prev) => mergeDriveSyncTracksPreservingUserState(prev, data.tracks!));
      }

      audioEngine.playNotificationSound();
      const missingCount = data.missingDriveTrackIds?.length ?? 0;
      const failedCount = data.failedFiles?.length ?? 0;
      const discoveredCount = data.totalDiscovered ?? 0;
      const newUploads = data.newUploadsDetected ?? 0;

      const summaryParts = [
        `Synchronized ${discoveredCount} audio ${discoveredCount === 1 ? 'file' : 'files'} (${data.pagesScanned ?? 1} page${(data.pagesScanned ?? 1) === 1 ? '' : 's'})`,
      ];
      if (newUploads > 0) summaryParts.push(`${newUploads} new upload(s)`);
      if (missingCount > 0) summaryParts.push(`${missingCount} missing in Drive`);
      if (failedCount > 0) summaryParts.push(`${failedCount} failed (retry available)`);

      return {
        ok: true,
        message: `${summaryParts.join(' • ')}.`,
      };
    } catch {
      window.clearTimeout(syncStageTimer);
      setDriveSyncState((prev) => ({
        ...prev,
        status: 'sync_failed',
        errorMessage: 'Network error while contacting Google Drive sync endpoint.',
      }));
      return {
        ok: false,
        message: 'Network error while contacting Google Drive sync endpoint.',
      };
    }
  };

  // Owner Security & Auth Handlers
  const handleVerifyOwner = async (payload: {
    email: string;
    passcode?: string;
    googleAccessToken?: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    explicitlyLoggedOutRef.current = false;
    const fbIdToken = await getFirebaseIdTokenSafe();
    let res: Response;
    try {
      res = await fetch('/api/auth/verify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Sonora-Client': 'sonora-web-v1',
        },
        body: JSON.stringify({
          ...payload,
          ...(fbIdToken ? { firebaseIdToken: fbIdToken } : {}),
        }),
      });
    } catch (err) {
      return { ok: false, error: describeAuthNetworkException(err, '/api/auth/verify') };
    }

    const parsed = await parseAuthApiResponse<{
      authenticated?: boolean;
      token?: string;
      profile?: OwnerProfileSession;
      driveSync?: GoogleDriveSyncState;
      error?: string;
      code?: string;
      errorCode?: string;
    }>(res, '/api/auth/verify');

    const data = parsed.data;
    if (!parsed.ok || !data?.authenticated || !data.token || !data.profile) {
      return {
        ok: false,
        error:
          parsed.errorMessage ||
          data?.error ||
          'Unauthorized account rejected by server allowlist.',
      };
    }

    ownerTokenRef.current = data.token;
    setOwnerProfile(data.profile);
    if (data.driveSync) {
      setDriveSyncState(data.driveSync);
    }

    // Hydrate owner analytics, notifications, and library without failing an already-verified sign-in
    const verifiedToken = data.token;
    try {
      const [, notifRes, libRes] = await Promise.all([
        syncAnalyticsFromServer(selectedAnalyticsPeriod, verifiedToken),
        fetch('/api/owner/notifications', {
          credentials: 'same-origin',
          headers: { Authorization: `Bearer ${verifiedToken}` },
        }).catch(() => null),
        fetch('/api/owner/library', {
          credentials: 'same-origin',
          headers: { Authorization: `Bearer ${verifiedToken}` },
        }).catch(() => null),
      ]);
      if (notifRes?.ok) {
        const nData = (await notifRes.json()) as { notifications?: SonoraNotification[] };
        if (Array.isArray(nData.notifications)) {
          setNotifications(nData.notifications);
        }
      }
      if (libRes?.ok) {
        const lData = (await libRes.json()) as {
          tracks?: Track[];
          playlists?: Playlist[];
          driveSync?: GoogleDriveSyncState;
          soundSettings?: AppSoundSettings;
        };
        if (Array.isArray(lData.tracks) && lData.tracks.length > 0) {
          setTracks((prev) =>
            mergeServerTracksIntoClient(prev, lData.tracks!, offlineBlobUrlCacheRef.current)
          );
        }
        if (Array.isArray(lData.playlists) && lData.playlists.length > 0) {
          setCustomPlaylists((prev) => {
            const incoming = lData.playlists!.filter((p) => p.id !== 'favourites');
            return incoming.length > 0 ? incoming : prev;
          });
        }
        if (lData.driveSync) {
          setDriveSyncState(lData.driveSync);
        }
        if (lData.soundSettings) {
          setSoundSettings(lData.soundSettings);
          audioEngine.updateSoundSettings(lData.soundSettings);
        }
      }
    } catch {
      // Non-fatal post-login hydration error: owner session is already verified and active
    }
    return { ok: true };
  };

  const handleClaimPasscode = async (
    newPasscode: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const token = ownerTokenRef.current;
    if (!token) return { ok: false, error: 'Not authenticated as owner.' };
    try {
      const res = await fetch('/api/auth/claim-passcode', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Sonora-Client': 'sonora-web-v1',
        },
        body: JSON.stringify({ newPasscode }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to save passcode.' };
      }
      setHasPasscodeConfigured(true);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while saving passcode.' };
    }
  };

  const handleLogoutOwner = async () => {
    explicitlyLoggedOutRef.current = true;
    silentRenewalAttemptedRef.current = false;
    firebaseAuthRecoveryAttemptedRef.current = false;
    const token = ownerTokenRef.current;
    if (token) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Sonora-Client': 'sonora-web-v1',
          },
        });
      } catch {
        // Ignore network errors on logout
      }
    }
    await signOutGoogleAuth();
    ownerTokenRef.current = null;
    setOwnerProfile(null);
  };

  const handleRevokeGoogle = async () => {
    const token = ownerTokenRef.current;
    const cachedGoogleToken = getCachedGoogleAccessToken();

    // Revoke any in-memory Drive Blob URLs
    for (const url of driveBlobUrlCacheRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    driveBlobUrlCacheRef.current.clear();

    try {
      if (token) {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${token}`,
          'X-Sonora-Client': 'sonora-web-v1',
        };
        if (cachedGoogleToken) {
          headers['X-Google-Access-Token'] = cachedGoogleToken;
        }
        const res = await fetch('/api/auth/revoke-google', {
          method: 'POST',
          headers,
        });
        if (res.ok) {
          const data = (await res.json()) as {
            token?: string;
            profile?: OwnerProfileSession;
            driveSync?: GoogleDriveSyncState;
          };
          if (data.token) ownerTokenRef.current = data.token;
          if (data.profile) setOwnerProfile(data.profile);
          if (data.driveSync) setDriveSyncState(data.driveSync);
        }
      }
    } catch {
      // Fall through to client state cleanup
    } finally {
      await signOutGoogleAuth();
      setOwnerProfile((prev) =>
        prev
          ? {
              ...prev,
              driveConnected: false,
              googleAccountEmail: null,
              googleAccountName: null,
              googleAccountPicture: null,
            }
          : null
      );
      setDriveSyncState((prev) => ({
        ...prev,
        status: 'not_connected',
        permissionScope: 'none',
        grantedScopes: [],
        canReadDrive: false,
        canUploadToDrive: false,
        pickerAuthorizedFolderId: null,
        connectedAccountEmail: null,
        connectedAccountName: null,
        connectedAccountPicture: null,
        folderConfirmed: false,
        discoveredFilesCount: 0,
        newUploadsDetectedCount: 0,
        duplicatesSkippedCount: 0,
        missingFilesCount: 0,
        failedFilesCount: 0,
        failedFiles: [],
        pagesScanned: 0,
        errorMessage: null,
      }));
      // Remove Drive index from active session without modifying original Drive files
      setTracks((prev) => prev.filter((t) => t.source !== 'Google Drive'));
      if (currentTrack?.source === 'Google Drive') {
        audioEngine.pause();
        setIsPlaying(false);
        setCurrentTrackId(null);
        setCurrentTime(0);
      }
    }
  };

  const handleReconnectDrive = async () => {
    handleSelectTab('settings');
  };

  const handleDeleteAllHistory = async () => {
    const token = ownerTokenRef.current;
    setListeningSessions([]);
    processedEventsRef.current.clear();
    activeSessionIdRef.current = null;
    if (token) {
      try {
        await fetch('/api/owner/history', {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Sonora-Client': 'sonora-web-v1',
          },
        });
      } catch {
        // Local state cleared
      }
    }
  };

  const handleMarkNotificationsRead = () => {
    if (!notificationPrefs.autoMarkReadOnOpen) return;
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    const token = ownerTokenRef.current;
    if (token) {
      void fetch('/api/owner/notifications/read', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Sonora-Client': 'sonora-web-v1',
        },
      }).catch(() => {});
    }
  };

  const handleDismissNotification = (id: string) => {
    setDismissedNotificationIds((prev) => {
      const next = prev.includes(id) ? prev : [...prev, id];
      try {
        window.localStorage.setItem(DISMISSED_NOTIFICATIONS_KEY, JSON.stringify(next.slice(-500)));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  const handleClearAllNotifications = () => {
    const maxTs = notifications.reduce((m, n) => Math.max(m, n.timestamp), Date.now());
    setClearedNotificationsBefore(maxTs);
    setDismissedNotificationIds([]);
    try {
      window.localStorage.setItem(CLEARED_NOTIFICATIONS_BEFORE_KEY, String(maxTs));
      window.localStorage.removeItem(DISMISSED_NOTIFICATIONS_KEY);
    } catch {
      // Ignore storage error
    }
  };

  const handleUpdateNotificationPrefs = (patch: Partial<NotificationPreferences>) => {
    setNotificationPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(NOTIFICATION_PREFS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  // Compute monthly dashboard stats strictly from real recorded listening sessions
  const computedStats = computeMonthlyDashboardStats(
    listeningSessions,
    selectedAnalyticsPeriod,
    Date.now(),
    new Date().getTimezoneOffset()
  );

  const recentValidSessions = listeningSessions
    .filter((s) => s.actualListeningSeconds > 0)
    .slice(-25)
    .reverse();

  // Recently Played derived strictly from real recorded listening sessions matched against personal tracks
  const recentlyPlayedTracks = useMemo<Track[]>(() => {
    const seenIds = new Set<string>();
    const list: Track[] = [];
    for (const sess of recentValidSessions) {
      if (seenIds.has(sess.trackId)) continue;
      const found = tracks.find((t) => t.id === sess.trackId);
      if (found) {
        seenIds.add(found.id);
        list.push(found);
      }
    }
    return list;
  }, [recentValidSessions, tracks]);

  // Truthful personal library source counts (no fabricated 166/42/32/1.16 GB baselines)
  const driveCount = tracks.filter((t) => t.source === 'Google Drive').length;
  const localCount = tracks.filter((t) => t.source === 'Local Device').length;
  const offlineTracks = tracks.filter((t) => t.isOffline);
  const offlineCount = offlineTracks.length;
  const totalOfflineMb = offlineTracks.reduce((sum, t) => sum + t.sizeMb, 0);
  const offlineGbLabel =
    totalOfflineMb >= 1024
      ? `${(totalOfflineMb / 1024).toFixed(2)} GB`
      : `${totalOfflineMb.toFixed(1)} MB`;
  const newUploadsCount = tracks.filter((t) => t.isNewUpload).length;

  return (
    <div className="min-h-[100dvh] w-full flex flex-col bg-surface text-on-surface overflow-x-clip">
      {/* Compact Sticky Top Bar & Slide-Over Navigation Drawer */}
      <Sidebar
        activeTab={activeTab}
        isNowPlayingOpen={isNowPlayingOpen && Boolean(currentTrack)}
        onSelectTab={handleSelectTab}
        onSelectSource={handleSelectSource}
        driveCount={driveCount}
        localCount={localCount}
        offlineGbLabel={offlineGbLabel}
        ownerProfile={ownerProfile}
      />

      {/* Primary Viewport */}
      <div className="flex-1 min-w-0 w-full flex flex-col">
        {/* Offline Network Status Indicator (visible only when offline) */}
        <OfflineIndicator
          offlineTrackCount={offlineCount}
          onOpenOfflineLibrary={() => handleSelectSource('offline')}
        />

        {/* Real Playback / Codec / Drive Reauthorization Notice Banner */}
        {playbackNotice && (
          <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-4">
            <div
              role="alert"
              data-testid="playback-notice-banner"
              className="rounded-xl bg-surface-elevated border border-electric-orange/50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
            <div className="flex items-start gap-3 min-w-0">
              <span className="material-symbols-outlined text-title-md text-electric-orange shrink-0 mt-0.5">
                {playbackNotice.type === 'unsupported_format'
                  ? 'audio_file'
                  : playbackNotice.type === 'reauth_required'
                    ? 'lock_reset'
                    : 'warning'}
              </span>
              <div className="min-w-0">
                <div className="font-title text-body-md text-on-surface">
                  {playbackNotice.trackTitle} ({playbackNotice.formatLabel})
                </div>
                <p className="font-body text-body-sm text-on-surface-muted leading-relaxed">
                  {playbackNotice.message}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {playbackNotice.fallbackActionLabel === 'Download Original File' && (
                <button
                  type="button"
                  onClick={() => void handleDownloadOriginalTrack(playbackNotice.trackId)}
                  className="px-3.5 py-1.5 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-sm hover:opacity-90 transition-opacity"
                >
                  Download Original File
                </button>
              )}
              {(playbackNotice.fallbackActionLabel === 'Reauthorize Google Drive' ||
                playbackNotice.fallbackActionLabel === 'Open Drive Settings') && (
                <button
                  type="button"
                  onClick={() => {
                    setPlaybackNotice(null);
                    setIsNowPlayingOpen(false);
                    setActiveTab('settings');
                  }}
                  className="px-3.5 py-1.5 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-sm hover:opacity-90 transition-opacity"
                >
                  {playbackNotice.fallbackActionLabel}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPlaybackNotice(null)}
                aria-label="Dismiss playback notice"
                className="px-3 py-1.5 rounded-full bg-surface-secondary text-on-surface-muted hover:text-on-surface font-label text-label-sm"
              >
                Dismiss
              </button>
            </div>
            </div>
          </div>
        )}

        {isAndroidShell && showOverlayConsentBanner && !androidOverlayPermission && (
          <div
            role="region"
            aria-label="Android Liquid Glass Island permission"
            className="mx-4 md:mx-8 mt-4 rounded-xl bg-surface-elevated border border-electric-orange/40 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="font-title text-body-md text-on-surface">
                Enable Android Liquid Glass Floating Island
              </div>
              <p className="font-body text-body-sm text-on-surface-muted">
                Allow overlay access so SONORA can float compact playback controls when minimized. Notification controls remain active either way.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => requestNativeOverlayPermission()}
                className="px-3.5 py-1.5 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-sm hover:opacity-90"
              >
                Enable Overlay
              </button>
              <button
                type="button"
                onClick={() => setShowOverlayConsentBanner(false)}
                className="px-3 py-1.5 rounded-full bg-surface-secondary text-on-surface-muted hover:text-on-surface font-label text-label-sm"
              >
                Not Now
              </button>
            </div>
          </div>
        )}

        {loadingDriveTrackId && (
          <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-3">
            <div className="rounded-lg bg-surface-elevated border border-outline-subtle/50 px-4 py-2 flex items-center gap-2.5 text-body-sm text-on-surface-muted">
              <span className="material-symbols-outlined text-title-sm text-electric-orange animate-spin">
                progress_activity
              </span>
              <span>Buffering original master audio from Google Drive...</span>
            </div>
          </div>
        )}

        {isNowPlayingOpen && currentTrack ? (
          <NowPlayingView
            track={currentTrack}
            queue={queueTracks}
            isPlaying={isPlaying}
            currentTime={currentTime}
            shuffle={shuffle}
            repeat={repeat}
            volume={volume}
            spatialOn={spatialOn}
            selectedOutput={selectedOutput}
            onMinimize={() => setIsNowPlayingOpen(false)}
            onTogglePlay={handleTogglePlay}
            onPrev={handlePrev}
            onNext={handleNext}
            onSeek={handleSeek}
            onToggleShuffle={() => setShuffle((s) => !s)}
            onCycleRepeat={() =>
              setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
            }
            onToggleFavourite={handleToggleFavourite}
            onToggleOffline={handleToggleOffline}
            onToggleSpatial={handleToggleSpatial}
            onVolumeChange={handleVolumeChange}
            onSelectOutput={setSelectedOutput}
            onPlayQueueTrack={(t) => playTrack(t, 0)}
            onClearQueue={handleClearQueue}
            onOpenStudio={() => {
              setIsNowPlayingOpen(false);
              setActiveTab('studio');
            }}
            onEditTrackArtwork={(t) => setArtworkEditingTrackId(t.id)}
          />
        ) : (
          <>
            {activeTab === 'home' && (
              <HomeView
                tracks={tracks}
                recentlyPlayedTracks={recentlyPlayedTracks}
                playlists={playlists}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                currentTime={currentTime}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                onPlayTrack={(t) => {
                  if (currentTrack && t.id === currentTrack.id) {
                    handleTogglePlay();
                  } else {
                    playTrack(t, 0);
                  }
                }}
                onTogglePlay={handleTogglePlay}
                onOpenNowPlaying={() => {
                  if (currentTrack) setIsNowPlayingOpen(true);
                }}
                onSelectSource={handleSelectSource}
                onSelectTab={handleSelectTab}
                onOpenPlaylist={handleOpenPlaylist}
                onOpenUploads={() => handleSelectTab('discover')}
                onToggleFavourite={handleToggleFavourite}
                onImportFiles={(files) => void handleImportFiles(files)}
                notifications={visibleNotifications}
                onMarkNotificationsRead={handleMarkNotificationsRead}
                onDismissNotification={handleDismissNotification}
                onClearAllNotifications={handleClearAllNotifications}
                newUploadsCount={newUploadsCount}
                driveCount={driveCount}
                localCount={localCount}
                offlineCount={offlineCount}
                offlineGbLabel={offlineGbLabel}
                driveConnected={Boolean(ownerProfile?.driveConnected)}
              />
            )}

            {activeTab === 'library' && (
              <LibraryView
                tracks={tracks}
                playlists={playlists}
                activeFilter={libraryFilter}
                selectedPlaylistId={selectedPlaylistId}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                uploadTasks={uploadTasks}
                onFilterChange={(f) => {
                  setSelectedPlaylistId(null);
                  setLibraryFilter(f);
                }}
                onClearPlaylist={() => {
                  setSelectedPlaylistId(null);
                  setLibraryFilter('all');
                }}
                onSelectPlaylist={(playlistId) => setSelectedPlaylistId(playlistId)}
                onPlayTrack={(t, playOpts) => {
                  if (currentTrack && t.id === currentTrack.id && !playOpts?.playlistId) {
                    handleTogglePlay();
                  } else if (playOpts?.playlistId) {
                    playTrack(t, 0, { mode: 'playlist', playlistId: playOpts.playlistId });
                  } else {
                    playTrack(t, 0, { mode: 'collection' });
                  }
                }}
                onPlayPlaylist={(playlistId, startTrack) => {
                  const targetPlaylist = playlists.find((p) => p.id === playlistId);
                  const first =
                    startTrack ||
                    (targetPlaylist?.isFavouritesPlaylist
                      ? tracks.find((t) => t.isFavourite)
                      : tracks.find((t) => targetPlaylist?.trackIds.includes(t.id)));
                  if (first) {
                    playTrack(first, 0, { mode: 'playlist', playlistId });
                  }
                }}
                onAddToQueue={handleAddToQueue}
                onToggleFavourite={handleToggleFavourite}
                onToggleOffline={(id) => void handleToggleOffline(id)}
                onSaveTrackToDrive={(track) => void handleRequestSaveTrackToDrive(track)}
                onCancelUpload={handleCancelUpload}
                onRetryUpload={handleRetryUpload}
                onClearFinishedUploads={handleClearFinishedUploads}
                onDeleteTrack={handleDeleteTrack}
                onImportFiles={handleImportFiles}
                onCreatePlaylist={handleCreatePlaylist}
                onRenamePlaylist={handleRenamePlaylist}
                onDeletePlaylist={handleDeletePlaylist}
                onAddTrackToPlaylist={handleAddTrackToPlaylist}
                onRemoveTrackFromPlaylist={handleRemoveTrackFromPlaylist}
                onUpdateTrackMetadata={handleUpdateTrackMetadata}
                onEditTrackArtwork={(t) => setArtworkEditingTrackId(t.id)}
              />
            )}

            {activeTab === 'discover' && (
              <DiscoverView
                tracks={tracks}
                playlists={playlists}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                driveConnected={Boolean(ownerProfile?.driveConnected)}
                onPlayTrack={(t) => {
                  if (currentTrack && t.id === currentTrack.id) {
                    handleTogglePlay();
                  } else {
                    playTrack(t, 0);
                  }
                }}
                onOpenPlaylist={handleOpenPlaylist}
                onToggleOffline={handleToggleOffline}
                onSelectTab={handleSelectTab}
              />
            )}

            {activeTab === 'profile' && (
              <ProfileDashboardView
                ownerProfile={ownerProfile}
                hasPasscodeConfigured={hasPasscodeConfigured}
                stats={computedStats}
                recentSessions={recentValidSessions}
                selectedPeriod={selectedAnalyticsPeriod}
                tracks={tracks}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                onSelectPeriod={(period) => {
                  setSelectedAnalyticsPeriod(period);
                  void syncAnalyticsFromServer(period);
                }}
                onPlayTrack={(t) => {
                  if (currentTrack && t.id === currentTrack.id) {
                    handleTogglePlay();
                  } else {
                    playTrack(t, 0);
                  }
                }}
                onVerifyOwner={handleVerifyOwner}
                onGoogleOwnerSignIn={() => handleConnectGoogleDrive()}
                onClaimPasscode={handleClaimPasscode}
                onLogout={handleLogoutOwner}
                onRevokeGoogle={handleRevokeGoogle}
                onReconnectDrive={handleReconnectDrive}
                onDeleteAllHistory={handleDeleteAllHistory}
              />
            )}

            {activeTab === 'studio' && (
              <StudioView
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                spatialOn={spatialOn}
                noiseReductionOn={noiseReductionOn}
                bypassDsp={bypassDsp}
                eqBands={eqBands}
                activePresetId={activePresetId}
                selectedOutput={selectedOutput}
                onToggleSpatial={handleToggleSpatial}
                onToggleNoiseReduction={handleToggleNoiseReduction}
                onToggleBypassDsp={handleToggleBypassDsp}
                onBandChange={handleBandChange}
                onApplyPreset={handleApplyPreset}
                onSelectOutput={setSelectedOutput}
                onTogglePlay={handleTogglePlay}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsView
                ownerProfile={ownerProfile}
                driveCount={driveCount}
                localCount={localCount}
                offlineCount={offlineCount}
                offlineGbLabel={offlineGbLabel}
                offlineStorageEstimate={offlineStorageEstimate}
                uploadTasks={uploadTasks}
                spatialOn={spatialOn}
                driveSyncState={driveSyncState}
                soundSettings={soundSettings}
                notificationPrefs={notificationPrefs}
                notificationsCount={visibleNotifications.length}
                onUpdateNotificationPrefs={handleUpdateNotificationPrefs}
                onClearAllNotifications={handleClearAllNotifications}
                onToggleSpatial={handleToggleSpatial}
                onConnectGoogleDrive={handleConnectGoogleDrive}
                onAuthorizeFolderWithPicker={handleAuthorizeFolderWithPicker}
                onBrowseDriveFolders={handleBrowseDriveFolders}
                onConfirmDriveFolder={handleConfirmDriveFolder}
                onSyncDriveFolder={handleSyncDriveFolder}
                onRevokeDrive={handleRevokeGoogle}
                onCancelUpload={handleCancelUpload}
                onRetryUpload={handleRetryUpload}
                onClearFinishedUploads={handleClearFinishedUploads}
                onOpenDriveLibrary={() => handleSelectSource('drive')}
                onUpdateSoundSettings={handleUpdateSoundSettings}
                isAndroidShell={isAndroidShell}
                androidIslandEnabled={androidIslandEnabled}
                androidOverlayPermission={androidOverlayPermission}
                onToggleAndroidIsland={() => {
                  const next = !androidIslandEnabled;
                  setAndroidIslandEnabled(next);
                  setNativeFloatingIslandEnabled(next);
                }}
                onRequestAndroidOverlayPermission={() => requestNativeOverlayPermission()}
                onClearOfflineCache={() => {
                  void clearAllOfflineTracksFromDb();
                  for (const url of offlineBlobUrlCacheRef.current.values()) {
                    URL.revokeObjectURL(url);
                  }
                  offlineBlobUrlCacheRef.current.clear();
                  setTracks((prev) => {
                    const next = prev.map((t) => ({
                      ...t,
                      isOffline: false,
                      offlineStatus:
                        t.source === 'Google Drive' ? ('drive_only' as const) : undefined,
                      offlineProgress: undefined,
                      offlineError: undefined,
                    }));
                    void syncLibraryToServer(next, customPlaylists);
                    return next;
                  });
                  void refreshOfflineStorageEstimate();
                }}
              />
            )}
          </>
        )}
      </div>

      {/* Phase 2.1: Save to Google Drive — Connection, Scope, Folder, Duplicate & Confirmation Dialog */}
      {saveToDriveModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-to-drive-modal-title"
            data-testid="save-to-drive-modal"
            className="w-full max-w-md rounded-xl bg-surface-elevated border border-outline-subtle p-6 flex flex-col gap-4 shadow-2xl"
          >
            {saveToDriveModal.kind === 'needs_connection' && (
              <>
                <h3
                  id="save-to-drive-modal-title"
                  className="font-headline text-title-lg text-on-surface"
                >
                  Connect Google Drive to Save Music
                </h3>
                <p className="font-body text-body-md text-on-surface-muted">
                  &ldquo;{saveToDriveModal.track.title}&rdquo; is stored locally on your device.
                  Connect your authorized Google account first to save original music files into
                  your personal Google Drive music folder.
                </p>
                <div className="rounded-lg bg-surface-secondary/60 border border-outline-subtle/50 p-3 font-body text-body-sm text-on-surface-muted">
                  SONORA requests <span className="font-mono text-on-surface">drive.readonly</span>{' '}
                  (folder discovery &amp; playback) and{' '}
                  <span className="font-mono text-on-surface">drive.file</span> (music uploads into
                  your explicitly authorized folder). Unrestricted Drive access is never requested.
                </div>
                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setSaveToDriveModal(null)}
                    className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSaveToDriveModal(null);
                      setActiveTab('settings');
                    }}
                    className="px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90"
                  >
                    Open Drive Settings
                  </button>
                </div>
              </>
            )}

            {saveToDriveModal.kind === 'needs_upload_scope' && (
              <>
                <h3
                  id="save-to-drive-modal-title"
                  className="font-headline text-title-lg text-on-surface"
                >
                  Additional Permission Needed: Save Music to Drive
                </h3>
                <p className="font-body text-body-md text-on-surface-muted">
                  Your current Google session has read-only access (
                  <span className="font-mono text-on-surface">drive.readonly</span>). To upload
                  &ldquo;{saveToDriveModal.track.title}&rdquo;, SONORA needs Google&apos;s scoped{' '}
                  <span className="font-mono text-on-surface">drive.file</span> permission so it can
                  create music files inside your selected folder without unrestricted Drive access.
                </p>
                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setSaveToDriveModal(null)}
                    className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const trackToRetry = saveToDriveModal.track;
                      setSaveToDriveModal(null);
                      const res = await handleConnectGoogleDrive({ includeUploadScope: true });
                      if (res.ok) {
                        void handleRequestSaveTrackToDrive(trackToRetry);
                      }
                    }}
                    className="px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90"
                  >
                    Grant drive.file Permission
                  </button>
                </div>
              </>
            )}

            {saveToDriveModal.kind === 'needs_folder' && (
              <>
                <h3
                  id="save-to-drive-modal-title"
                  className="font-headline text-title-lg text-on-surface"
                >
                  Select Your Destination Music Folder First
                </h3>
                <p className="font-body text-body-md text-on-surface-muted">
                  Please confirm or authorize your SONORA music folder in Google Drive Settings via
                  Google Picker before saving &ldquo;{saveToDriveModal.track.title}&rdquo;.
                </p>
                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setSaveToDriveModal(null)}
                    className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSaveToDriveModal(null);
                      setActiveTab('settings');
                    }}
                    className="px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90"
                  >
                    Select Music Folder
                  </button>
                </div>
              </>
            )}

            {saveToDriveModal.kind === 'duplicate_found' && (
              <>
                <h3
                  id="save-to-drive-modal-title"
                  className="font-headline text-title-lg text-on-surface"
                >
                  Matching Track Already Exists in Google Drive
                </h3>
                <p className="font-body text-body-md text-on-surface-muted">
                  &ldquo;{saveToDriveModal.existingDriveFile.name}&rdquo; already exists in{' '}
                  <span className="text-on-surface font-medium">
                    {saveToDriveModal.destinationFolderName}
                  </span>
                  . SONORA will never overwrite your existing Google Drive file.
                </p>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setSaveToDriveModal(null)}
                    className="px-3.5 py-2 rounded-full bg-surface-secondary text-on-surface-muted font-label text-label-sm"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleKeepExistingDriveCopy(
                        saveToDriveModal.track,
                        saveToDriveModal.existingDriveFile,
                        saveToDriveModal.destinationFolderId
                      )
                    }
                    className="px-4 py-2 rounded-full bg-surface-secondary border border-outline-subtle text-on-surface hover:border-electric-orange font-label text-label-sm"
                  >
                    Keep Existing Drive Copy
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const copyName = buildNonOverwritingCopyName(
                        saveToDriveModal.track.fileName ||
                          `${saveToDriveModal.track.title}.${(
                            saveToDriveModal.track.shortFormat || 'mp3'
                          ).toLowerCase()}`
                      );
                      setSaveToDriveModal({
                        kind: 'confirm_upload',
                        track: saveToDriveModal.track,
                        fileNameToUpload: copyName,
                        destinationFolderId: saveToDriveModal.destinationFolderId,
                        destinationFolderName: saveToDriveModal.destinationFolderName,
                      });
                    }}
                    className="px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-sm hover:opacity-90"
                  >
                    Upload Another Copy
                  </button>
                </div>
              </>
            )}

            {saveToDriveModal.kind === 'confirm_upload' && (
              <>
                <h3
                  id="save-to-drive-modal-title"
                  className="font-headline text-title-lg text-on-surface"
                >
                  Save Original Music File to Google Drive?
                </h3>
                <div className="rounded-lg bg-surface-secondary/60 border border-outline-subtle/50 p-3.5 flex flex-col gap-1.5 text-body-sm">
                  <div className="font-title text-body-md text-on-surface truncate">
                    {saveToDriveModal.track.title}
                  </div>
                  <div className="font-mono text-[11px] text-on-surface-muted break-all">
                    File: {saveToDriveModal.fileNameToUpload} ({saveToDriveModal.track.sizeMb} MB ·{' '}
                    {saveToDriveModal.track.shortFormat})
                  </div>
                  <div className="font-mono text-[11px] text-on-surface-muted break-all">
                    Destination: {saveToDriveModal.destinationFolderName} (
                    {saveToDriveModal.destinationFolderId})
                  </div>
                </div>
                <p className="font-body text-body-sm text-on-surface-muted">
                  Uploads raw original audio bytes via resumable transfer without transcoding or
                  public sharing. You can cancel or resume at any time in the Upload Manager.
                </p>
                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setSaveToDriveModal(null)}
                    className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const m = saveToDriveModal;
                      setSaveToDriveModal(null);
                      enqueueDriveUpload(
                        m.track,
                        m.fileNameToUpload,
                        m.destinationFolderId,
                        m.destinationFolderName
                      );
                    }}
                    className="px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90"
                  >
                    Upload to Google Drive
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Phase 2.2: Personal Song Cover Artwork Customization Modal */}
      <TrackArtworkModal
        track={tracks.find((t) => t.id === artworkEditingTrackId) ?? null}
        onClose={() => setArtworkEditingTrackId(null)}
        onSaveUploadedArtwork={handleSaveUploadedTrackArtwork}
        onApplyPresetArtwork={handleApplyPresetTrackArtwork}
        onResetOrRemoveArtwork={handleResetOrRemoveTrackArtwork}
      />

      {/* Persistent Playback Chrome */}
      <PlaybackChrome
        currentTrack={currentTrack}
        queue={queueTracks}
        isPlaying={isPlaying}
        currentTime={currentTime}
        shuffle={shuffle}
        repeat={repeat}
        volume={volume}
        activeTab={activeTab}
        isNowPlayingOpen={isNowPlayingOpen && Boolean(currentTrack)}
        onSelectTab={handleSelectTab}
        onOpenNowPlaying={() => {
          if (currentTrack) setIsNowPlayingOpen(true);
        }}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={handleNext}
        onSeek={handleSeek}
        onToggleShuffle={() => setShuffle((s) => !s)}
        onCycleRepeat={() =>
          setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
        }
        onToggleFavourite={handleToggleFavourite}
        onVolumeChange={handleVolumeChange}
        onPlayQueueTrack={(t) => playTrack(t, 0)}
      />
    </div>
  );
}
