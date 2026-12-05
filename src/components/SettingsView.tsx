import { ChangeEvent } from 'react';
import { motion } from 'motion/react';
import { audioEngine } from '../audio/audioEngine';
import { PRESERVED_ARTWORK_PRESETS } from '../data/catalog';
import {
  AppSoundSettings,
  DriveUploadTask,
  GoogleDriveFolderEntry,
  GoogleDriveSyncState,
  OwnerProfileSession,
} from '../types/music';
import { OfflineStorageEstimate } from '../utils/localMusicEngine';
import { NotificationPreferences } from '../utils/stage3bLogic';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { AnimatedPresetArtwork } from './AnimatedPresetArtwork';
import { GoogleDrivePanel } from './GoogleDrivePanel';
import { PWAInstallButton } from './PWAInstallButton';
import { SonoraIcon } from './SonoraIcons';

interface SettingsViewProps {
  ownerProfile: OwnerProfileSession | null;
  driveSyncState: GoogleDriveSyncState;
  driveCount: number;
  localCount: number;
  offlineCount: number;
  offlineGbLabel: string;
  offlineStorageEstimate: OfflineStorageEstimate;
  uploadTasks: DriveUploadTask[];
  spatialOn: boolean;
  soundSettings: AppSoundSettings;
  notificationPrefs: NotificationPreferences;
  notificationsCount: number;
  onUpdateNotificationPrefs: (patch: Partial<NotificationPreferences>) => void;
  onClearAllNotifications: () => void;
  onToggleSpatial: () => void;
  onUpdateSoundSettings: (patch: Partial<AppSoundSettings>) => void;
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
  onOpenDriveLibrary: () => void;
  onClearOfflineCache: () => void;
  isAndroidShell?: boolean;
  androidIslandEnabled?: boolean;
  androidOverlayPermission?: boolean;
  onToggleAndroidIsland?: () => void;
  onRequestAndroidOverlayPermission?: () => void;
}

const STREAM_QUALITIES: {
  id: AppSoundSettings['streamQuality'];
  label: string;
  note: string;
}[] = [
  { id: 'hires', label: '24-bit / 96 kHz Hi-Res FLAC', note: 'Direct bit-perfect decoding' },
  { id: 'lossless', label: '24-bit / 48 kHz Lossless', note: 'Recommended for personal masters' },
  { id: 'aac', label: 'Original Source Stream', note: 'Never silently transcodes lossless files' },
];

export function SettingsView({
  ownerProfile,
  driveSyncState,
  driveCount,
  localCount,
  offlineCount,
  offlineGbLabel,
  offlineStorageEstimate,
  uploadTasks,
  spatialOn,
  soundSettings,
  notificationPrefs,
  notificationsCount,
  onUpdateNotificationPrefs,
  onClearAllNotifications,
  onToggleSpatial,
  onUpdateSoundSettings,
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
  onClearOfflineCache,
  isAndroidShell = false,
  androidIslandEnabled = true,
  androidOverlayPermission = false,
  onToggleAndroidIsland,
  onRequestAndroidOverlayPermission,
}: SettingsViewProps) {
  const { prefersReducedMotion } = useMotionPreferences();

  const handleCustomSoundUpload = (
    channel: 'notification' | 'interaction' | 'startup',
    e: ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : undefined;
      if (!dataUrl) return;
      if (channel === 'notification') {
        onUpdateSoundSettings({
          customNotificationSoundName: file.name,
          customNotificationSoundDataUrl: dataUrl,
          notificationSoundsEnabled: true,
        });
      } else if (channel === 'interaction') {
        onUpdateSoundSettings({
          customInteractionSoundName: file.name,
          customInteractionSoundDataUrl: dataUrl,
          interactionSoundsEnabled: true,
        });
      } else {
        onUpdateSoundSettings({
          customStartupSoundName: file.name,
          customStartupSoundDataUrl: dataUrl,
          startupSoundEnabled: true,
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24 }}
      className="w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-6 pb-36 md:pb-32 flex flex-col gap-8 min-w-0"
    >
      <header>
        <span className="font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
          Personal Ecosystem, Drive &amp; Sound Channels
        </span>
        <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface">
          Settings
        </h1>
      </header>

      {/* 1. Real Google Drive OAuth, Picker Folder Authorization, Discovery & Upload Manager */}
      <GoogleDrivePanel
        ownerProfile={ownerProfile}
        driveSyncState={driveSyncState}
        driveCount={driveCount}
        localCount={localCount}
        offlineCount={offlineCount}
        uploadTasks={uploadTasks}
        offlineStorageEstimate={offlineStorageEstimate}
        onConnectGoogleDrive={onConnectGoogleDrive}
        onAuthorizeFolderWithPicker={onAuthorizeFolderWithPicker}
        onBrowseDriveFolders={onBrowseDriveFolders}
        onConfirmDriveFolder={onConfirmDriveFolder}
        onSyncDriveFolder={onSyncDriveFolder}
        onRevokeDrive={onRevokeDrive}
        onCancelUpload={onCancelUpload}
        onRetryUpload={onRetryUpload}
        onClearFinishedUploads={onClearFinishedUploads}
        onOpenDriveLibrary={onOpenDriveLibrary}
      />

      {/* 1b. Mobile App & Progressive Web App (PWA) Installation */}
      <PWAInstallButton variant="settings" />

      {/* 2. Personal Audio & Independent Application Sound Controls (Phase 3 Requirement) */}
      <section className="flex flex-col gap-4">
        <div>
          <h2 className="font-headline text-title-lg text-on-surface">
            Personal Audio &amp; Application Sounds
          </h2>
          <p className="font-body text-body-sm text-on-surface-muted">
            Separate controls for music playback, notification alerts, interface interactions, and
            startup audio. Application sounds are strictly isolated and never mixed into your music
            playlists or listening analytics.
          </p>
        </div>

        <div className="rounded-xl bg-surface-elevated border border-outline-subtle/60 divide-y divide-outline-subtle/50">
          {/* Channel 1: Music Playback */}
          <div className="p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                  Channel 01 · Music Engine
                </span>
                <div className="font-title text-title-md text-on-surface">
                  Master Music Playback Volume
                </div>
                <div className="font-body text-body-sm text-on-surface-muted">
                  Routed through 5-band parametric EQ, noise reduction, and spatial stereo stage
                </div>
              </div>
              <span className="font-mono text-mono-md text-on-surface tabular-nums">
                {Math.round(soundSettings.musicVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(soundSettings.musicVolume * 100)}
              onChange={(e) =>
                onUpdateSoundSettings({ musicVolume: Number(e.target.value) / 100 })
              }
              aria-label="Master music playback volume"
              className="w-full accent-[#FF7138] cursor-pointer"
            />
          </div>

          {/* Channel 2: Application Notification Sounds */}
          <div className="p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                  Channel 02 · Alerts
                </span>
                <div className="font-title text-title-md text-on-surface">
                  Application Notification Sounds
                </div>
                <div className="font-body text-body-sm text-on-surface-muted">
                  {soundSettings.customNotificationSoundName
                    ? `Custom approved file: ${soundSettings.customNotificationSoundName}`
                    : 'Subtle studio acoustic chime for library sync & security notices'}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => audioEngine.playNotificationSound()}
                  disabled={!soundSettings.notificationSoundsEnabled}
                  className="px-3 py-1.5 rounded-full bg-surface-secondary text-on-surface font-label text-label-sm hover:text-electric-orange disabled:opacity-40"
                >
                  Test Alert
                </button>
                <label className="px-3 py-1.5 rounded-full bg-surface-secondary text-on-surface-muted hover:text-on-surface font-label text-label-sm cursor-pointer">
                  <span>Upload Sound</span>
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={(e) => handleCustomSoundUpload('notification', e)}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  role="switch"
                  aria-checked={soundSettings.notificationSoundsEnabled}
                  onClick={() =>
                    onUpdateSoundSettings({
                      notificationSoundsEnabled: !soundSettings.notificationSoundsEnabled,
                    })
                  }
                  className={`px-3.5 py-1.5 rounded-full font-label text-label-md transition-colors ${
                    soundSettings.notificationSoundsEnabled
                      ? 'bg-electric-orange text-on-electric-orange'
                      : 'bg-surface-secondary text-on-surface-muted'
                  }`}
                >
                  {soundSettings.notificationSoundsEnabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="font-mono text-mono-sm text-on-surface-muted w-24 tabular-nums">
                Level {Math.round(soundSettings.notificationVolume * 100)}%
              </span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(soundSettings.notificationVolume * 100)}
                onChange={(e) =>
                  onUpdateSoundSettings({ notificationVolume: Number(e.target.value) / 100 })
                }
                aria-label="Application notification sound volume"
                className="flex-1 accent-[#FF7138] cursor-pointer"
              />
            </div>
          </div>

          {/* Channel 3: Interface Interaction Sounds */}
          <div className="p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                  Channel 03 · Tactile UI
                </span>
                <div className="font-title text-title-md text-on-surface">
                  Interface Interaction Sounds
                </div>
                <div className="font-body text-body-sm text-on-surface-muted">
                  {soundSettings.customInteractionSoundName
                    ? `Custom approved file: ${soundSettings.customInteractionSoundName}`
                    : 'Micro-tactile feedback on navigation and transport interactions'}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => audioEngine.playInteractionSound()}
                  disabled={!soundSettings.interactionSoundsEnabled}
                  className="px-3 py-1.5 rounded-full bg-surface-secondary text-on-surface font-label text-label-sm hover:text-electric-orange disabled:opacity-40"
                >
                  Test Click
                </button>
                <label className="px-3 py-1.5 rounded-full bg-surface-secondary text-on-surface-muted hover:text-on-surface font-label text-label-sm cursor-pointer">
                  <span>Upload Sound</span>
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={(e) => handleCustomSoundUpload('interaction', e)}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  role="switch"
                  aria-checked={soundSettings.interactionSoundsEnabled}
                  onClick={() =>
                    onUpdateSoundSettings({
                      interactionSoundsEnabled: !soundSettings.interactionSoundsEnabled,
                    })
                  }
                  className={`px-3.5 py-1.5 rounded-full font-label text-label-md transition-colors ${
                    soundSettings.interactionSoundsEnabled
                      ? 'bg-electric-orange text-on-electric-orange'
                      : 'bg-surface-secondary text-on-surface-muted'
                  }`}
                >
                  {soundSettings.interactionSoundsEnabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="font-mono text-mono-sm text-on-surface-muted w-24 tabular-nums">
                Level {Math.round(soundSettings.interactionVolume * 100)}%
              </span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(soundSettings.interactionVolume * 100)}
                onChange={(e) =>
                  onUpdateSoundSettings({ interactionVolume: Number(e.target.value) / 100 })
                }
                aria-label="Interface interaction sound volume"
                className="flex-1 accent-[#FF7138] cursor-pointer"
              />
            </div>
          </div>

          {/* Channel 4: Optional Startup Sound */}
          <div className="p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                  Channel 04 · Startup
                </span>
                <div className="font-title text-title-md text-on-surface">
                  Optional Startup Sound
                </div>
                <div className="font-body text-body-sm text-on-surface-muted">
                  {soundSettings.customStartupSoundName
                    ? `Custom approved file: ${soundSettings.customStartupSoundName}`
                    : 'Warm studio resonance chord when SONORA initializes (Off by default)'}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => audioEngine.playStartupSound()}
                  disabled={!soundSettings.startupSoundEnabled}
                  className="px-3 py-1.5 rounded-full bg-surface-secondary text-on-surface font-label text-label-sm hover:text-electric-orange disabled:opacity-40"
                >
                  Test Startup
                </button>
                <label className="px-3 py-1.5 rounded-full bg-surface-secondary text-on-surface-muted hover:text-on-surface font-label text-label-sm cursor-pointer">
                  <span>Upload Sound</span>
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={(e) => handleCustomSoundUpload('startup', e)}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  role="switch"
                  aria-checked={soundSettings.startupSoundEnabled}
                  onClick={() =>
                    onUpdateSoundSettings({
                      startupSoundEnabled: !soundSettings.startupSoundEnabled,
                    })
                  }
                  className={`px-3.5 py-1.5 rounded-full font-label text-label-md transition-colors ${
                    soundSettings.startupSoundEnabled
                      ? 'bg-electric-orange text-on-electric-orange'
                      : 'bg-surface-secondary text-on-surface-muted'
                  }`}
                >
                  {soundSettings.startupSoundEnabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="font-mono text-mono-sm text-on-surface-muted w-24 tabular-nums">
                Level {Math.round(soundSettings.startupVolume * 100)}%
              </span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(soundSettings.startupVolume * 100)}
                onChange={(e) =>
                  onUpdateSoundSettings({ startupVolume: Number(e.target.value) / 100 })
                }
                aria-label="Startup sound volume"
                className="flex-1 accent-[#FF7138] cursor-pointer"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 3. Streaming & Audio Quality + DSP Toggles */}
      <section className="flex flex-col gap-3">
        <h2 className="font-headline text-title-lg text-on-surface">
          Decoding Quality &amp; Playback Engine
        </h2>
        <div className="rounded-xl bg-surface-elevated border border-outline-subtle/60 divide-y divide-outline-subtle/50">
          {STREAM_QUALITIES.map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => onUpdateSoundSettings({ streamQuality: q.id })}
              className="w-full px-4 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-surface-secondary/40 transition-colors"
            >
              <div>
                <div className="font-title text-title-md text-on-surface">{q.label}</div>
                <div className="font-body text-body-sm text-on-surface-muted">{q.note}</div>
              </div>
              <span
                className={`material-symbols-outlined text-headline-sm ${
                  soundSettings.streamQuality === q.id
                    ? 'text-electric-orange'
                    : 'text-on-surface-muted'
                }`}
              >
                {soundSettings.streamQuality === q.id
                  ? 'radio_button_checked'
                  : 'radio_button_unchecked'}
              </span>
            </button>
          ))}

          <div className="px-4 py-3.5 flex items-center justify-between gap-4">
            <div>
              <div className="font-title text-title-md text-on-surface">Spatial Audio Stage</div>
              <div className="font-body text-body-sm text-on-surface-muted">
                Stereo cross-feed and room acoustics processor
              </div>
            </div>
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.94 }}
              role="switch"
              aria-checked={spatialOn}
              onClick={onToggleSpatial}
              className={`px-3.5 py-1.5 rounded-full font-label text-label-md transition-colors ${
                spatialOn
                  ? 'bg-electric-orange text-on-electric-orange'
                  : 'bg-surface-secondary text-on-surface-muted'
              }`}
            >
              {spatialOn ? 'On' : 'Off'}
            </motion.button>
          </div>

          <div className="px-4 py-3.5 flex items-center justify-between gap-4">
            <div>
              <div className="font-title text-title-md text-on-surface">Gapless Playback</div>
              <div className="font-body text-body-sm text-on-surface-muted">
                Seamless album transitions without buffer pauses
              </div>
            </div>
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.94 }}
              role="switch"
              aria-checked={soundSettings.gaplessPlayback}
              onClick={() =>
                onUpdateSoundSettings({ gaplessPlayback: !soundSettings.gaplessPlayback })
              }
              className={`px-3.5 py-1.5 rounded-full font-label text-label-md transition-colors ${
                soundSettings.gaplessPlayback
                  ? 'bg-electric-orange text-on-electric-orange'
                  : 'bg-surface-secondary text-on-surface-muted'
              }`}
            >
              {soundSettings.gaplessPlayback ? 'On' : 'Off'}
            </motion.button>
          </div>
        </div>
      </section>

      {/* 3b. Notification Preferences */}
      <section
        aria-label="Notification Preferences"
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-headline text-headline-sm text-on-surface">
              Notification Preferences
            </h2>
            <p className="font-body text-body-sm text-on-surface-muted">
              Choose which activity categories appear in your SONORA notification center ({notificationsCount} active).
            </p>
          </div>
          <button
            type="button"
            disabled={notificationsCount === 0}
            onClick={onClearAllNotifications}
            className="px-3.5 py-1.5 rounded-full bg-surface-secondary text-on-surface-muted hover:text-error disabled:opacity-40 font-label text-label-sm transition-colors whitespace-nowrap"
          >
            Clear All Notifications
          </button>
        </div>

        <div className="rounded-xl bg-surface-elevated border border-outline-subtle/60 divide-y divide-outline-subtle/50">
          {(
            [
              {
                key: 'syncEnabled',
                label: 'Google Drive Sync Alerts',
                desc: 'Folder scans, new music file discoveries, and Drive reconnection prompts',
              },
              {
                key: 'libraryEnabled',
                label: 'Library & Upload Notices',
                desc: 'Local imports, offline vault updates, and resumable Drive uploads',
              },
              {
                key: 'securityEnabled',
                label: 'Security & Session Notices',
                desc: 'Owner sign-in verification and Drive token revocation events',
              },
              {
                key: 'analyticsEnabled',
                label: 'Listening Summary Notices',
                desc: 'Listening history updates and collection activity digests',
              },
              {
                key: 'autoMarkReadOnOpen',
                label: 'Mark Read on Open',
                desc: 'Automatically clear the unread badge when opening Notifications',
              },
            ] as const
          ).map((item) => {
            const enabled = notificationPrefs[item.key];
            return (
              <div
                key={item.key}
                className="px-4 py-3.5 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="font-title text-title-md text-on-surface">{item.label}</div>
                  <div className="font-body text-body-sm text-on-surface-muted">{item.desc}</div>
                </div>
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.94 }}
                  role="switch"
                  aria-checked={enabled}
                  aria-label={item.label}
                  onClick={() => onUpdateNotificationPrefs({ [item.key]: !enabled })}
                  className={`px-3.5 py-1.5 rounded-full font-label text-label-md transition-colors shrink-0 ${
                    enabled
                      ? 'bg-electric-orange text-on-electric-orange'
                      : 'bg-surface-secondary text-on-surface-muted'
                  }`}
                >
                  {enabled ? 'On' : 'Off'}
                </motion.button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. Preserved SONORA Artwork & Visual Assets Vault */}
      <section className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
              Asset Preservation Verified
            </span>
            <h2 className="font-title text-title-lg text-on-surface">
              Preserved SONORA Cover Artworks &amp; Visual Compositions
            </h2>
            <p className="font-body text-body-sm text-on-surface-muted">
              All 7 original visual artworks and backgrounds remain untouched at their original
              identifiers for assigning to your personal tracks and custom playlists.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
          {PRESERVED_ARTWORK_PRESETS.map((preset) => (
            <div key={preset.id} className="flex flex-col gap-1.5">
              <AnimatedPresetArtwork
                presetId={preset.id}
                src={preset.artwork}
                alt={preset.name}
                fallbackHue={preset.fallbackHue}
                className="w-full aspect-square rounded-md border border-outline-subtle/50"
              />
              <span className="font-mono text-[11px] text-on-surface-muted truncate">
                {preset.name}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* 5. Real Offline IndexedDB Storage */}
      <section className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-title text-title-lg text-on-surface">Offline Device Storage</h2>
          <p className="font-mono text-mono-sm text-on-surface-muted tabular-nums mt-0.5 break-words">
            {offlineCount} stored offline {offlineCount === 1 ? 'file' : 'files'} • {offlineGbLabel}{' '}
            in local IndexedDB vault
          </p>
        </div>
        <motion.button
          type="button"
          whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
          onClick={onClearOfflineCache}
          disabled={offlineCount === 0}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-surface-secondary text-on-surface-muted hover:text-error disabled:opacity-40 font-label text-label-md transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
        >
          <SonoraIcon name="delete" size={16} />
          <span>Clear Offline Vault</span>
        </motion.button>
      </section>

      {/* 6. Android Companion Liquid Glass Floating Island (shown only inside Android WebView shell) */}
      {isAndroidShell && (
        <section
          aria-label="Android Liquid Glass Island"
          className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                Android Companion · Media3 + Overlay
              </span>
              <h2 className="font-title text-title-lg text-on-surface">
                Liquid Glass Floating Island
              </h2>
              <p className="font-body text-body-sm text-on-surface-muted">
                {androidOverlayPermission
                  ? 'Overlay permission granted. Displays background Media3 playback pill and expandable controls.'
                  : 'Permission optional: notification media controls remain active even if overlay access is declined.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={androidIslandEnabled}
              onClick={onToggleAndroidIsland}
              className={`px-3.5 py-1.5 rounded-full font-label text-label-md transition-colors shrink-0 ${
                androidIslandEnabled
                  ? 'bg-electric-orange text-on-electric-orange'
                  : 'bg-surface-secondary text-on-surface-muted'
              }`}
            >
              {androidIslandEnabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          {!androidOverlayPermission && onRequestAndroidOverlayPermission && (
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-outline-subtle/40">
              <span className="font-body text-body-sm text-on-surface-muted">
                Android &ldquo;Display over other apps&rdquo; access is required for floating capsule presentation.
              </span>
              <button
                type="button"
                onClick={onRequestAndroidOverlayPermission}
                className="px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-sm hover:opacity-90 shrink-0"
              >
                Grant Overlay Access
              </button>
            </div>
          )}
        </section>
      )}
    </motion.div>
  );
}
