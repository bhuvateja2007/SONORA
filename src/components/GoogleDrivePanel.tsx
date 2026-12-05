import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { STITCH_IMAGES } from '../data/catalog';
import {
  DriveUploadTask,
  GoogleDriveFolderEntry,
  GoogleDriveStatus,
  GoogleDriveSyncState,
  OwnerProfileSession,
} from '../types/music';
import {
  detectAudioOutputHardwareInfo,
  detectBrowserAudioCapabilities,
} from '../utils/audioCodecSupport';
import { getGoogleOAuthConfigSummary } from '../utils/googleAuth';
import {
  buildDriveDiagnosticSteps,
  DRIVE_STATUS_LABELS,
  explainDriveScopeCapability,
} from '../utils/googleDriveSync';
import { OfflineStorageEstimate } from '../utils/localMusicEngine';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { ArtworkImage } from './ArtworkImage';
import { DriveUploadManagerPanel } from './DriveUploadManagerPanel';
import { SonoraIcon } from './SonoraIcons';

interface BreadcrumbItem {
  id: string;
  name: string;
}

export interface GoogleDrivePanelProps {
  ownerProfile: OwnerProfileSession | null;
  driveSyncState: GoogleDriveSyncState;
  driveCount: number;
  localCount: number;
  offlineCount: number;
  uploadTasks: DriveUploadTask[];
  offlineStorageEstimate: OfflineStorageEstimate;
  onConnectGoogleDrive: (options?: {
    forceAccountSelect?: boolean;
    includeUploadScope?: boolean;
  }) => Promise<{ ok: boolean; message: string; folderConfirmed?: boolean }>;
  onAuthorizeFolderWithPicker: () => Promise<{ ok: boolean; message: string }>;
  onBrowseDriveFolders: (
    parentId: string,
    search?: string
  ) => Promise<{ ok: boolean; folders: GoogleDriveFolderEntry[]; error?: string }>;
  onConfirmDriveFolder: (
    folderId: string,
    folderName: string,
    includeSubfolders: boolean
  ) => Promise<{ ok: boolean; message: string }>;
  onSyncDriveFolder: (options?: {
    folderName?: string;
    folderId?: string;
    includeSubfolders?: boolean;
    retryFileIds?: string[];
  }) => Promise<{ ok: boolean; message: string }>;
  onRevokeDrive: () => Promise<void>;
  onCancelUpload: (taskId: string) => void;
  onRetryUpload: (taskId: string) => void;
  onClearFinishedUploads: () => void;
  onOpenDriveLibrary?: () => void;
}

function getStatusBadgeClasses(status: GoogleDriveStatus): string {
  switch (status) {
    case 'connected':
      return 'bg-success/15 text-success border-success/30';
    case 'signing_in':
    case 'connecting':
    case 'checking_permissions':
    case 'authorizing_folder':
    case 'scanning':
    case 'syncing':
      return 'bg-electric-orange-soft text-electric-orange border-electric-orange/40';
    case 'authenticated':
    case 'awaiting_permission':
    case 'reauthorization_required':
    case 'authorization_required':
      return 'bg-warning/15 text-warning border-warning/35';
    case 'connection_failed':
    case 'sync_failed':
      return 'bg-error/15 text-error border-error/35';
    default:
      return 'bg-surface-secondary text-on-surface-muted border-outline-subtle/60';
  }
}

function formatSyncTime(ts: number | null): string {
  if (!ts) return 'Never synced';
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Recently synced';
  }
}

function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function GoogleDrivePanel({
  ownerProfile,
  driveSyncState,
  driveCount,
  localCount,
  offlineCount,
  uploadTasks,
  offlineStorageEstimate,
  onConnectGoogleDrive,
  onAuthorizeFolderWithPicker,
  onBrowseDriveFolders,
  onConfirmDriveFolder,
  onSyncDriveFolder,
  onRevokeDrive,
  onCancelUpload,
  onRetryUpload,
  onClearFinishedUploads,
  onOpenDriveLibrary,
}: GoogleDrivePanelProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [isAuthorizing, setIsAuthorizing] = useState(false);
  const [isOpeningPicker, setIsOpeningPicker] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [showRevokeConfirm, setShowRevokeConfirm] = useState(false);

  // Interactive Drive folder browser state
  const [showFolderBrowser, setShowFolderBrowser] = useState(false);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: 'root', name: 'My Drive' },
  ]);
  const [folders, setFolders] = useState<GoogleDriveFolderEntry[]>([]);
  const [folderSearch, setFolderSearch] = useState('');
  const [isLoadingFolders, setIsLoadingFolders] = useState(false);
  const [folderBrowserError, setFolderBrowserError] = useState<string | null>(null);
  const [highlightedFolder, setHighlightedFolder] = useState<BreadcrumbItem | null>(null);
  const [includeSubfolders, setIncludeSubfolders] = useState(driveSyncState.includeSubfolders);
  const [showCodecMatrix, setShowCodecMatrix] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [copiedFolderId, setCopiedFolderId] = useState(false);

  const handleCopyFolderId = async () => {
    const idToCopy = driveSyncState.selectedFolderId || 'root';
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(idToCopy);
      }
      setCopiedFolderId(true);
      window.setTimeout(() => setCopiedFolderId(false), 2000);
    } catch {
      setCopiedFolderId(true);
      window.setTimeout(() => setCopiedFolderId(false), 2000);
    }
  };

  useEffect(() => {
    setIncludeSubfolders(driveSyncState.includeSubfolders);
  }, [driveSyncState.includeSubfolders]);

  const codecCapabilities = useMemo(() => detectBrowserAudioCapabilities(), []);
  const outputHardwareInfo = useMemo(() => detectAudioOutputHardwareInfo(), []);
  const oauthConfig = useMemo(() => getGoogleOAuthConfigSummary(), []);
  const scopeInfo = explainDriveScopeCapability(driveSyncState.permissionScope);
  const diagnosticSteps = useMemo(
    () =>
      driveSyncState.diagnostics && driveSyncState.diagnostics.length > 0
        ? driveSyncState.diagnostics
        : buildDriveDiagnosticSteps(),
    [driveSyncState.diagnostics]
  );

  const isConnected =
    driveSyncState.status === 'connected' ||
    driveSyncState.status === 'authorizing_folder' ||
    driveSyncState.status === 'scanning' ||
    driveSyncState.status === 'syncing';
  const isBusyAuthState =
    driveSyncState.status === 'signing_in' ||
    driveSyncState.status === 'awaiting_permission' ||
    driveSyncState.status === 'checking_permissions' ||
    driveSyncState.status === 'connecting';
  const needsReauth =
    driveSyncState.status === 'reauthorization_required' ||
    driveSyncState.status === 'authenticated';
  const statusLabel = DRIVE_STATUS_LABELS[driveSyncState.status] || 'Not Connected';
  const isPickerAuthorized =
    Boolean(driveSyncState.pickerAuthorizedFolderId) &&
    driveSyncState.pickerAuthorizedFolderId === driveSyncState.selectedFolderId;

  const loadFolderLevel = async (parentId: string, search = '') => {
    setIsLoadingFolders(true);
    setFolderBrowserError(null);
    try {
      const res = await onBrowseDriveFolders(parentId, search);
      if (!res.ok) {
        setFolderBrowserError(res.error || 'Could not load folders from Google Drive.');
        setFolders([]);
      } else {
        setFolders(res.folders);
      }
    } finally {
      setIsLoadingFolders(false);
    }
  };

  const handleOpenFolderBrowser = async () => {
    setShowFolderBrowser(true);
    setBreadcrumbs([{ id: 'root', name: 'My Drive' }]);
    setHighlightedFolder({
      id: driveSyncState.selectedFolderId || 'root',
      name: driveSyncState.selectedFolderName || 'My Drive',
    });
    setFolderSearch('');
    await loadFolderLevel('root', '');
  };

  const handleEnterFolder = async (folder: GoogleDriveFolderEntry) => {
    const nextTrail = [...breadcrumbs, { id: folder.id, name: folder.name }];
    setBreadcrumbs(nextTrail);
    setHighlightedFolder({ id: folder.id, name: folder.name });
    setFolderSearch('');
    await loadFolderLevel(folder.id, '');
  };

  const handleBreadcrumbClick = async (index: number) => {
    const target = breadcrumbs[index];
    if (!target) return;
    setBreadcrumbs(breadcrumbs.slice(0, index + 1));
    setHighlightedFolder(target);
    setFolderSearch('');
    await loadFolderLevel(target.id, '');
  };

  const handleSearchFolders = async () => {
    const currentParent = breadcrumbs[breadcrumbs.length - 1]?.id || 'root';
    await loadFolderLevel(currentParent, folderSearch);
  };

  const handleConnectClick = async (options?: {
    forceAccountSelect?: boolean;
    includeUploadScope?: boolean;
  }) => {
    if (isAuthorizing) return;
    setFeedback(null);
    setIsAuthorizing(true);
    try {
      const res = await onConnectGoogleDrive({
        forceAccountSelect: options?.forceAccountSelect,
        includeUploadScope: options?.includeUploadScope ?? true,
      });
      setFeedback({
        type: res.ok ? 'success' : 'error',
        text: res.message,
      });
      if (res.ok && !(res.folderConfirmed ?? driveSyncState.folderConfirmed)) {
        setShowFolderBrowser(true);
        setBreadcrumbs([{ id: 'root', name: 'My Drive' }]);
        await loadFolderLevel('root', '');
      }
    } finally {
      setIsAuthorizing(false);
    }
  };

  const handlePickerClick = async () => {
    if (isOpeningPicker || !isConnected) return;
    setFeedback(null);
    setIsOpeningPicker(true);
    try {
      const res = await onAuthorizeFolderWithPicker();
      setFeedback({
        type: res.ok ? 'success' : 'info',
        text: res.message,
      });
    } finally {
      setIsOpeningPicker(false);
    }
  };

  const handleConfirmSelectedFolder = async () => {
    const currentLevel = breadcrumbs[breadcrumbs.length - 1] || { id: 'root', name: 'My Drive' };
    const chosen = highlightedFolder || currentLevel;
    const pathLabel =
      chosen.id === 'root'
        ? 'My Drive'
        : breadcrumbs.some((b) => b.id === chosen.id)
          ? breadcrumbs.map((b) => b.name).join(' / ')
          : [...breadcrumbs.map((b) => b.name), chosen.name].join(' / ');

    const res = await onConfirmDriveFolder(chosen.id, pathLabel, includeSubfolders);
    setFeedback({
      type: res.ok ? 'success' : 'error',
      text: res.message,
    });
    if (res.ok) {
      setShowFolderBrowser(false);
    }
  };

  const handleSyncClick = async (retryFileIds?: string[]) => {
    if (isSyncing) return;
    setFeedback(null);
    setIsSyncing(true);
    try {
      const res = await onSyncDriveFolder({
        folderId: driveSyncState.selectedFolderId,
        folderName: driveSyncState.selectedFolderName,
        includeSubfolders,
        retryFileIds,
      });
      setFeedback({
        type: res.ok ? 'success' : 'error',
        text: res.message,
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleConfirmRevoke = async () => {
    setShowRevokeConfirm(false);
    setShowFolderBrowser(false);
    await onRevokeDrive();
    setFeedback({
      type: 'info',
      text: 'Google Drive disconnected and OAuth access revoked. Your original Google Drive files were never modified.',
    });
  };

  const activeDisplayName =
    driveSyncState.connectedAccountName ||
    ownerProfile?.googleAccountName ||
    ownerProfile?.displayName ||
    'Personal Library';
  const activeAvatar =
    driveSyncState.connectedAccountPicture ||
    ownerProfile?.googleAccountPicture ||
    ownerProfile?.avatarUrl ||
    STITCH_IMAGES.avatar;

  return (
    <section
      aria-label="Google Drive personal music integration"
      className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-4 sm:p-6 flex flex-col gap-5 overflow-hidden"
    >
      {/* Top Identity & Genuine Connection Status Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 sm:gap-4 min-w-0 flex-1">
          <ArtworkImage
            src={activeAvatar}
            alt={activeDisplayName}
            className="w-12 h-12 sm:w-14 sm:h-14 rounded-full object-cover shrink-0 border border-outline-subtle"
            icon="person"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-title text-title-md sm:text-title-lg text-on-surface">
                Google Drive Music Library
              </h2>
              <span
                data-testid="drive-status-badge"
                className={`px-2.5 py-0.5 rounded-full font-mono text-mono-sm border shrink-0 whitespace-nowrap ${getStatusBadgeClasses(
                  driveSyncState.status
                )}`}
              >
                {statusLabel}
              </span>
            </div>
            <p className="font-body text-body-sm text-on-surface-muted mt-1 break-words">
              {isConnected && driveSyncState.connectedAccountEmail
                ? `Connected as ${driveSyncState.connectedAccountName || driveSyncState.connectedAccountEmail} (${driveSyncState.connectedAccountEmail})`
                : driveSyncState.firebaseAuthenticatedEmail
                  ? `Signed into Google as ${driveSyncState.firebaseAuthenticatedEmail} · Click Reauthorize to activate Drive API access`
                  : `${driveCount} Google Drive tracks · ${localCount} local files · ${offlineCount} offline cached`}
            </p>
          </div>
        </div>

        {/* Primary OAuth / Sync Actions */}
        <div className="flex flex-wrap items-center gap-2.5 w-full xl:w-auto">
          {!isConnected ? (
            <button
              type="button"
              data-testid="google-signin-button"
              onClick={() =>
                void handleConnectClick({
                  forceAccountSelect: false,
                  includeUploadScope: true,
                })
              }
              disabled={isAuthorizing || isBusyAuthState || !oauthConfig.configured}
              className="gsi-material-button inline-flex items-center justify-center gap-3 px-4 py-2.5 min-h-[44px] w-full sm:w-auto rounded-full bg-white text-[#1F1F1F] font-label text-label-md font-medium shadow-sm hover:bg-neutral-100 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <svg
                version="1.1"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 48 48"
                className="w-5 h-5 shrink-0"
                aria-hidden="true"
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>
                {isAuthorizing || isBusyAuthState
                  ? `${statusLabel}...`
                  : needsReauth
                    ? 'Reauthorize with Google'
                    : driveSyncState.status === 'connection_failed'
                      ? 'Retry Google Sign-In'
                      : 'Sign in with Google'}
              </span>
            </button>
          ) : (
            <>
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                onClick={() => void handleSyncClick()}
                disabled={isSyncing}
                className="px-4 py-2.5 min-h-[44px] rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90 disabled:opacity-60 whitespace-nowrap"
              >
                {isSyncing
                  ? driveSyncState.status === 'scanning'
                    ? 'Scanning folder...'
                    : 'Synchronizing...'
                  : driveSyncState.lastSyncTimestamp
                    ? 'Sync Now / Check Uploads'
                    : 'Start Synchronization'}
              </motion.button>

              {!driveSyncState.canUploadToDrive && (
                <button
                  type="button"
                  onClick={() =>
                    void handleConnectClick({
                      forceAccountSelect: false,
                      includeUploadScope: true,
                    })
                  }
                  disabled={isAuthorizing || isSyncing}
                  className="px-3.5 py-2.5 min-h-[44px] rounded-full bg-electric-orange-soft text-electric-orange border border-electric-orange/40 font-label text-label-md hover:opacity-90 transition-opacity whitespace-nowrap"
                >
                  Grant Upload Scope (drive.file)
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  void handleConnectClick({
                    forceAccountSelect: true,
                    includeUploadScope: true,
                  })
                }
                disabled={isAuthorizing || isSyncing}
                className="px-3.5 py-2.5 min-h-[44px] rounded-full bg-surface-secondary text-on-surface hover:text-electric-orange font-label text-label-md transition-colors whitespace-nowrap"
              >
                Switch Account
              </button>

              <button
                type="button"
                onClick={() => setShowRevokeConfirm(true)}
                disabled={isSyncing}
                className="px-3.5 py-2.5 min-h-[44px] rounded-full bg-surface-secondary text-on-surface-muted hover:text-error font-label text-label-md transition-colors whitespace-nowrap"
              >
                Disconnect &amp; Revoke
              </button>
            </>
          )}
        </div>
      </div>

      {/* Transparent Pre-Consent & Verified Granted OAuth Scopes Explanation (Phase 2.1) */}
      <div
        data-testid="drive-permissions-panel"
        className="rounded-lg bg-surface-secondary/60 border border-outline-subtle/50 p-4 flex flex-col gap-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3">
          <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
            {scopeInfo.summary}
          </span>
          <span className="font-mono text-mono-sm text-on-surface-muted">
            Music-Only · Never Modifies or Deletes Originals
          </span>
        </div>

        <p className="font-body text-body-sm text-on-surface-muted leading-relaxed">
          {scopeInfo.detail}
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="rounded-md bg-surface-elevated/70 border border-outline-subtle/40 px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-mono text-[11px] text-on-surface font-medium truncate">
                drive.readonly
              </div>
              <div className="font-body text-[11px] text-on-surface-muted">
                Folder discovery &amp; lossless streaming
              </div>
            </div>
            <span
              className={`font-mono text-[10px] px-2.5 py-1 rounded-sm shrink-0 uppercase tracking-wider ${
                driveSyncState.canReadDrive
                  ? 'bg-success/15 text-success'
                  : 'bg-surface-secondary text-on-surface-muted'
              }`}
            >
              {driveSyncState.canReadDrive ? 'Verified' : 'Pending'}
            </span>
          </div>

          <div className="rounded-md bg-surface-elevated/70 border border-outline-subtle/40 px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-mono text-[11px] text-on-surface font-medium truncate">
                drive.file + Google Picker
              </div>
              <div className="font-body text-[11px] text-on-surface-muted">
                Scoped music uploads into authorized folder only
              </div>
            </div>
            <span
              className={`font-mono text-[10px] px-2.5 py-1 rounded-sm shrink-0 uppercase tracking-wider ${
                driveSyncState.canUploadToDrive
                  ? 'bg-success/15 text-success'
                  : 'bg-surface-secondary text-on-surface-muted'
              }`}
            >
              {driveSyncState.canUploadToDrive ? 'Verified' : 'Pending'}
            </span>
          </div>
        </div>
      </div>

      {/* Selected Music Folder & Workflow Status */}
      <div
        data-testid="selected-music-folder-card"
        className="rounded-lg bg-surface-secondary/40 border border-outline-subtle/50 p-4 sm:p-5 flex flex-col gap-4"
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2.5 min-w-0">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-surface-elevated border border-outline-subtle/60 flex items-center justify-center shrink-0 text-electric-orange mt-0.5">
                <SonoraIcon name="drive" size={20} active={isConnected} />
              </div>

              <div className="min-w-0 flex-1 flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
                    Selected Music Folder
                  </span>
                  {driveSyncState.folderConfirmed ? (
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded-sm bg-success/15 text-success">
                      Confirmed
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] text-on-surface-muted">
                      Not yet selected
                    </span>
                  )}
                  {isPickerAuthorized && (
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded-sm bg-success/15 text-success">
                      Picker Upload Authorized
                    </span>
                  )}
                </div>

                <div
                  data-testid="selected-folder-name"
                  title={driveSyncState.selectedFolderName || 'My Drive'}
                  className="font-title text-title-md text-on-surface truncate"
                >
                  {driveSyncState.selectedFolderName || 'My Drive'}
                </div>
              </div>
            </div>

            <div className="sm:pl-[52px] flex flex-col gap-1.5 min-w-0">
              <div className="flex flex-col lg:flex-row lg:items-center gap-1.5 lg:gap-3 font-mono text-[11px] text-on-surface-muted min-w-0">
                <span className="truncate shrink-0">
                  Location:{' '}
                  <span className="text-on-surface">
                    {driveSyncState.selectedFolderLocation || 'My Drive'}
                  </span>
                </span>
                <span className="hidden lg:inline text-outline-subtle">·</span>
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span className="shrink-0">Folder ID:</span>
                  <span
                    data-testid="selected-folder-id"
                    title={driveSyncState.selectedFolderId}
                    className="text-on-surface truncate min-w-0 flex-1 max-w-[260px] md:max-w-[360px]"
                  >
                    {driveSyncState.selectedFolderId}
                  </span>
                  <button
                    type="button"
                    data-testid="copy-folder-id-button"
                    onClick={() => void handleCopyFolderId()}
                    title="Copy Google Drive Folder ID"
                    className="px-2 py-0.5 rounded bg-surface-elevated border border-outline-subtle/70 text-[10px] font-mono text-on-surface-muted hover:text-electric-orange hover:border-electric-orange/60 shrink-0 transition-colors"
                  >
                    {copiedFolderId ? 'Copied' : 'Copy ID'}
                  </button>
                </div>
              </div>

              <div className="font-mono text-mono-sm text-on-surface-muted">
                Last sync: {formatSyncTime(driveSyncState.lastSyncTimestamp)}
                {driveSyncState.pagesScanned > 0
                  ? ` · ${driveSyncState.pagesScanned} API ${
                      driveSyncState.pagesScanned === 1 ? 'page' : 'pages'
                    } scanned`
                  : ''}
              </div>
            </div>
          </div>

          {/* Folder Actions Bar — Dedicated row prevents horizontal crushing of folder name and ID */}
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 pt-3 border-t border-outline-subtle/40">
            <button
              type="button"
              onClick={() => void handlePickerClick()}
              disabled={!isConnected || isSyncing || isOpeningPicker}
              title="Open Google Picker to explicitly authorize your music destination folder for drive.file uploads"
              className="px-4 py-2.5 min-h-[42px] rounded-full bg-electric-orange-soft text-electric-orange border border-electric-orange/40 hover:opacity-90 disabled:opacity-45 font-label text-label-sm transition-opacity text-center whitespace-nowrap"
            >
              {isOpeningPicker
                ? 'Opening Picker...'
                : isPickerAuthorized
                  ? 'Change Folder (Picker)'
                  : 'Authorize Folder (Google Picker)'}
            </button>

            <button
              type="button"
              onClick={() => void handleOpenFolderBrowser()}
              disabled={!isConnected || isSyncing}
              className="px-4 py-2.5 min-h-[42px] rounded-full bg-surface-elevated border border-outline-subtle text-on-surface hover:border-electric-orange disabled:opacity-45 font-label text-label-sm transition-colors text-center whitespace-nowrap"
            >
              {showFolderBrowser ? 'Refresh Folders' : 'Browse Drive Folders'}
            </button>

            {driveCount > 0 && onOpenDriveLibrary && (
              <button
                type="button"
                onClick={onOpenDriveLibrary}
                className="px-4 py-2.5 min-h-[42px] rounded-full bg-surface-elevated border border-outline-subtle text-on-surface hover:text-electric-orange font-label text-label-sm transition-colors text-center whitespace-nowrap"
              >
                Open {driveCount} Drive {driveCount === 1 ? 'Track' : 'Tracks'}
              </button>
            )}
          </div>
        </div>

        {/* Include Subfolders Option */}
        <label className="flex items-start sm:items-center justify-between gap-3 pt-2 border-t border-outline-subtle/40 cursor-pointer">
          <div className="min-w-0">
            <div className="font-label text-label-md text-on-surface">
              Include immediate album subfolders
            </div>
            <div className="font-body text-body-sm text-on-surface-muted">
              Scan one level of subfolders inside your confirmed music folder without scanning your
              entire Google Drive.
            </div>
          </div>
          <input
            type="checkbox"
            checked={includeSubfolders}
            onChange={(e) => setIncludeSubfolders(e.target.checked)}
            className="w-4 h-4 mt-1 sm:mt-0 accent-[#FF7138] cursor-pointer shrink-0"
          />
        </label>

        {/* Interactive Google Drive Folder Browser */}
        <AnimatePresence>
          {showFolderBrowser && isConnected && (
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
              className="rounded-lg bg-surface border border-outline-subtle p-4 flex flex-col gap-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-label-sm">
                  {breadcrumbs.map((crumb, idx) => (
                    <div key={crumb.id} className="inline-flex items-center gap-1.5">
                      {idx > 0 && <span className="text-on-surface-muted">/</span>}
                      <button
                        type="button"
                        onClick={() => void handleBreadcrumbClick(idx)}
                        className={`font-label hover:text-electric-orange transition-colors ${
                          idx === breadcrumbs.length - 1
                            ? 'text-on-surface font-semibold'
                            : 'text-on-surface-muted'
                        }`}
                      >
                        {crumb.name}
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="search"
                    value={folderSearch}
                    onChange={(e) => setFolderSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSearchFolders();
                      }
                    }}
                    placeholder="Find folder..."
                    aria-label="Search Google Drive folders"
                    className="px-3 py-1.5 rounded-full bg-surface-elevated border border-outline-subtle text-body-sm text-on-surface focus:outline-none focus:border-electric-orange w-40 sm:w-48"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSearchFolders()}
                    className="px-3 py-1.5 rounded-full bg-surface-secondary text-on-surface font-label text-label-sm hover:text-electric-orange"
                  >
                    Search
                  </button>
                </div>
              </div>

              {folderBrowserError && (
                <div
                  role="alert"
                  className="rounded-md bg-error/15 border border-error/40 px-3 py-2 text-body-sm text-error"
                >
                  {folderBrowserError}
                </div>
              )}

              {isLoadingFolders ? (
                <div className="py-6 text-center font-mono text-mono-sm text-on-surface-muted">
                  Loading accessible Google Drive folders...
                </div>
              ) : folders.length === 0 ? (
                <div className="py-5 text-center font-body text-body-sm text-on-surface-muted">
                  No subfolders found in this folder. You can confirm this folder as your music
                  directory below.
                </div>
              ) : (
                <ul className="max-h-56 overflow-y-auto divide-y divide-outline-subtle/40 rounded-md border border-outline-subtle/50 bg-surface-elevated">
                  {folders.map((folder) => {
                    const isSelected = highlightedFolder?.id === folder.id;
                    return (
                      <li
                        key={folder.id}
                        className={`px-3 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                          isSelected ? 'bg-electric-orange-soft/60' : 'hover:bg-surface-secondary/50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setHighlightedFolder({ id: folder.id, name: folder.name })
                          }
                          className="flex-1 min-w-0 text-left flex items-center gap-2.5"
                        >
                          <span className="material-symbols-outlined text-title-md text-electric-orange shrink-0">
                            folder
                          </span>
                          <span className="font-title text-body-md text-on-surface truncate">
                            {folder.name}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleEnterFolder(folder)}
                          aria-label={`Open subfolder ${folder.name}`}
                          className="px-2.5 py-1 rounded-full bg-surface-secondary text-on-surface-muted hover:text-on-surface font-label text-label-sm shrink-0"
                        >
                          Open
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-outline-subtle/40">
                <div className="font-body text-body-sm text-on-surface-muted truncate">
                  Target:{' '}
                  <span className="text-on-surface font-medium">
                    {highlightedFolder?.name ||
                      breadcrumbs[breadcrumbs.length - 1]?.name ||
                      'My Drive'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowFolderBrowser(false)}
                    className="px-3.5 py-1.5 rounded-full bg-surface-secondary text-on-surface-muted font-label text-label-sm"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmSelectedFolder()}
                    className="px-4 py-1.5 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-sm hover:opacity-90"
                  >
                    Confirm Selected Folder
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Live Discovery Telemetry (Truthful Counts Only) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-outline-subtle/40">
          <div className="rounded-lg bg-surface-elevated px-3 py-2.5">
            <span className="font-label text-label-sm text-on-surface-muted block">
              Drive Tracks
            </span>
            <span className="font-mono text-title-md text-on-surface tabular-nums">
              {driveCount}
            </span>
          </div>
          <div className="rounded-lg bg-surface-elevated px-3 py-2.5">
            <span className="font-label text-label-sm text-on-surface-muted block">
              New Uploads
            </span>
            <span className="font-mono text-title-md text-electric-orange tabular-nums">
              {driveSyncState.newUploadsDetectedCount}
            </span>
          </div>
          <div className="rounded-lg bg-surface-elevated px-3 py-2.5">
            <span className="font-label text-label-sm text-on-surface-muted block">
              Duplicates Skipped
            </span>
            <span className="font-mono text-title-md text-on-surface tabular-nums">
              {driveSyncState.duplicatesSkippedCount}
            </span>
          </div>
          <div className="rounded-lg bg-surface-elevated px-3 py-2.5">
            <span className="font-label text-label-sm text-on-surface-muted block">
              Missing / Failed
            </span>
            <span
              className={`font-mono text-title-md tabular-nums ${
                driveSyncState.missingFilesCount + driveSyncState.failedFilesCount > 0
                  ? 'text-warning'
                  : 'text-on-surface'
              }`}
            >
              {driveSyncState.missingFilesCount} / {driveSyncState.failedFilesCount}
            </span>
          </div>
        </div>

        {/* Retry Failed Files Control */}
        {driveSyncState.failedFiles.length > 0 && isConnected && (
          <div className="rounded-lg bg-error/10 border border-error/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-body-sm text-error">
              {driveSyncState.failedFiles.length}{' '}
              {driveSyncState.failedFiles.length === 1 ? 'file failed' : 'files failed'} during
              the last sync.
            </div>
            <button
              type="button"
              onClick={() =>
                void handleSyncClick(driveSyncState.failedFiles.map((f) => f.fileId))
              }
              disabled={isSyncing}
              className="px-3.5 py-1.5 rounded-full bg-error text-on-error font-label text-label-sm whitespace-nowrap"
            >
              Retry Failed Files
            </button>
          </div>
        )}
      </div>

      {/* Embedded Upload Manager when Upload Tasks Exist */}
      <DriveUploadManagerPanel
        tasks={uploadTasks}
        onCancelUpload={onCancelUpload}
        onRetryUpload={onRetryUpload}
        onClearFinished={onClearFinishedUploads}
        compact
      />

      {/* Genuine Sync / Error Feedback Banner */}
      <AnimatePresence>
        {(feedback || driveSyncState.errorMessage) && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            role="status"
            className={`rounded-lg px-4 py-3 text-body-sm border ${
              feedback?.type === 'success'
                ? 'bg-success/15 border-success/40 text-success'
                : feedback?.type === 'info'
                  ? 'bg-surface-secondary border-outline-subtle text-on-surface'
                  : 'bg-error/15 border-error/40 text-error'
            }`}
          >
            {feedback?.text || driveSyncState.errorMessage}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Phase 2.2: Safe Connection Diagnostics (Steps 1–12, Zero Tokens or Secrets) */}
      <div
        data-testid="drive-diagnostics-panel"
        className="border-t border-outline-subtle/40 pt-3 flex flex-col gap-3"
      >
        <button
          type="button"
          data-testid="toggle-drive-diagnostics"
          onClick={() => setShowDiagnostics((v) => !v)}
          aria-expanded={showDiagnostics}
          className="w-full flex items-center justify-between text-left py-1"
        >
          <span className="font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
            Connection Diagnostics (Steps 1–12)
          </span>
          <span className="font-mono text-mono-sm text-electric-orange">
            {showDiagnostics ? 'Hide Trace' : 'Inspect Connection Trace'}
          </span>
        </button>

        {showDiagnostics && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="rounded-lg bg-surface-secondary/50 border border-outline-subtle/40 p-2.5">
                <span className="font-label text-[10px] text-on-surface-muted uppercase block">
                  Firebase Project
                </span>
                <span className="font-mono text-[11px] text-on-surface break-all">
                  {oauthConfig.projectId}
                </span>
              </div>
              <div className="rounded-lg bg-surface-secondary/50 border border-outline-subtle/40 p-2.5">
                <span className="font-label text-[10px] text-on-surface-muted uppercase block">
                  Current Browser Host
                </span>
                <span className="font-mono text-[11px] text-on-surface break-all">
                  {oauthConfig.currentHostname || 'unknown'}
                </span>
              </div>
              <div className="rounded-lg bg-surface-secondary/50 border border-outline-subtle/40 p-2.5">
                <span className="font-label text-[10px] text-on-surface-muted uppercase block">
                  Drive API v3 Probe
                </span>
                <span
                  className={`font-mono text-[11px] ${
                    driveSyncState.driveApiVerified ? 'text-success' : 'text-on-surface-muted'
                  }`}
                >
                  {driveSyncState.driveApiVerified ? 'Verified Live' : 'Not Yet Verified'}
                </span>
              </div>
              <div className="rounded-lg bg-surface-secondary/50 border border-outline-subtle/40 p-2.5">
                <span className="font-label text-[10px] text-on-surface-muted uppercase block">
                  Auth Domain
                </span>
                <span className="font-mono text-[11px] text-on-surface break-all">
                  {oauthConfig.authDomain}
                </span>
              </div>
            </div>

            <ol className="rounded-lg bg-surface-secondary/40 border border-outline-subtle/40 divide-y divide-outline-subtle/30">
              {diagnosticSteps.map((item) => (
                <li
                  key={item.step}
                  className="px-3 py-2 flex items-start justify-between gap-3 text-[12px]"
                >
                  <div className="min-w-0 flex items-start gap-2.5">
                    <span className="font-mono text-[11px] text-on-surface-muted w-5 shrink-0 tabular-nums">
                      {item.step.toString().padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <div className="font-title text-[12px] text-on-surface">{item.label}</div>
                      <div className="font-body text-[11px] text-on-surface-muted break-words">
                        {item.detail}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`font-mono text-[10px] px-2 py-0.5 rounded-sm shrink-0 uppercase ${
                      item.status === 'ok'
                        ? 'bg-success/15 text-success'
                        : item.status === 'failed'
                          ? 'bg-error/15 text-error'
                          : item.status === 'in_progress'
                            ? 'bg-electric-orange-soft text-electric-orange'
                            : 'bg-surface-elevated text-on-surface-muted'
                    }`}
                  >
                    {item.status === 'in_progress' ? 'active' : item.status}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      {/* Browser Codec Support, Hardware Audio Path & Real Offline Quota Diagnostics */}
      <div className="border-t border-outline-subtle/40 pt-3 flex flex-col gap-3">
        <button
          type="button"
          onClick={() => setShowCodecMatrix((v) => !v)}
          aria-expanded={showCodecMatrix}
          className="w-full flex items-center justify-between text-left py-1"
        >
          <span className="font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
            Audio Codecs, Output Hardware &amp; Offline Storage Diagnostics
          </span>
          <span className="font-mono text-mono-sm text-electric-orange">
            {showCodecMatrix ? 'Hide Details' : 'Inspect Diagnostics'}
          </span>
        </button>

        {showCodecMatrix && (
          <div className="flex flex-col gap-3">
            {/* Truthful Distinction: Original Source Quality vs Actual Device Output Path */}
            <div className="rounded-lg bg-surface-secondary/50 border border-outline-subtle/40 p-3 flex flex-col gap-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-label text-label-sm text-on-surface">
                  Browser / OS Audio Output Path
                </span>
                <span className="font-mono text-[11px] text-electric-orange">
                  {outputHardwareInfo.sampleRateHz
                    ? `${(outputHardwareInfo.sampleRateHz / 1000).toFixed(1)} kHz Mixer`
                    : 'OS Default Output'}
                </span>
              </div>
              <p className="font-body text-[12px] text-on-surface-muted">
                {outputHardwareInfo.summary}
              </p>
              {offlineStorageEstimate.supported && (
                <p className="font-mono text-[11px] text-on-surface-muted pt-1">
                  Device Offline Quota: {formatStorageBytes(offlineStorageEstimate.usageBytes)} used
                  of {formatStorageBytes(offlineStorageEstimate.quotaBytes)} available
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {codecCapabilities.map((cap) => (
                <div
                  key={cap.format}
                  title={cap.note}
                  className="rounded-lg bg-surface-secondary/50 border border-outline-subtle/40 p-2.5 flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-mono-sm text-on-surface font-semibold">
                      {cap.format}
                    </span>
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded-sm ${
                        cap.support === 'probably'
                          ? 'bg-success/15 text-success'
                          : cap.support === 'maybe'
                            ? 'bg-warning/15 text-warning'
                            : 'bg-error/15 text-error'
                      }`}
                    >
                      {cap.support === 'probably'
                        ? 'Supported'
                        : cap.support === 'maybe'
                          ? 'Partial'
                          : 'Unsupported'}
                    </span>
                  </div>
                  <span className="font-body text-[11px] text-on-surface-muted leading-tight">
                    {cap.lossless ? 'Lossless preserved' : 'Original bitstream'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Disconnect & Revoke Confirmation Dialog */}
      <AnimatePresence>
        {showRevokeConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="revoke-drive-title"
              initial={prefersReducedMotion ? false : { scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { scale: 0.95, opacity: 0 }}
              className="w-full max-w-md rounded-xl bg-surface-elevated border border-outline-subtle p-6 flex flex-col gap-4 shadow-2xl"
            >
              <h3 id="revoke-drive-title" className="font-headline text-title-lg text-on-surface">
                Disconnect Google Drive &amp; Revoke Access?
              </h3>
              <p className="font-body text-body-md text-on-surface-muted">
                SONORA will revoke its Google Drive OAuth access token (both read and scoped upload
                permissions) and clear synced Drive entries from your active library index. Your
                original music files inside Google Drive will never be modified or deleted.
              </p>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRevokeConfirm(false)}
                  className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmRevoke()}
                  className="px-4 py-2 rounded-full bg-error text-on-error font-label text-label-md"
                >
                  Disconnect &amp; Revoke
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
