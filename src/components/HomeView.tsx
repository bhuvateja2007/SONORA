import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { formatDuration, PRESERVED_ARTWORK_PRESETS, STITCH_IMAGES } from '../data/catalog';
import {
  LibraryFilter,
  NavTab,
  OwnerProfileSession,
  Playlist,
  SonoraNotification,
  Track,
} from '../types/music';
import {
  SECTION_ITEM_VARIANTS,
  SECTION_STAGGER_VARIANTS,
} from '../utils/motionSystem';
import { buildMusicSearchExamples } from '../utils/stage3bLogic';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { AnimatedPresetArtwork } from './AnimatedPresetArtwork';
import { AnimatedSearchInput } from './AnimatedSearchInput';
import { ArtworkImage } from './ArtworkImage';
import { CinematicSongCarousel } from './CinematicSongCarousel';
import { NotificationsPopover } from './NotificationsPopover';
import { SonoraIcon, SonoraIconButton } from './SonoraIcons';

let hasPlayedHomeEntrance = false;

interface HomeViewProps {
  tracks: Track[];
  recentlyPlayedTracks: Track[];
  playlists: Playlist[];
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onPlayTrack: (track: Track) => void;
  onTogglePlay: () => void;
  onOpenNowPlaying: () => void;
  onSelectSource: (filter: LibraryFilter) => void;
  onSelectTab: (tab: NavTab) => void;
  onOpenPlaylist: (playlistId: string) => void;
  onOpenUploads: () => void;
  onToggleFavourite: (trackId: string) => void;
  onImportFiles: (files: FileList) => void;
  notifications: SonoraNotification[];
  onMarkNotificationsRead: () => void;
  onDismissNotification: (id: string) => void;
  onClearAllNotifications: () => void;
  newUploadsCount: number;
  driveCount: number;
  localCount: number;
  offlineCount: number;
  offlineGbLabel: string;
  driveConnected: boolean;
  ownerProfile?: OwnerProfileSession | null;
}

export function HomeView({
  tracks,
  recentlyPlayedTracks,
  playlists,
  currentTrack,
  isPlaying,
  currentTime,
  searchQuery,
  onSearchChange,
  onPlayTrack,
  onTogglePlay,
  onOpenNowPlaying,
  onSelectSource,
  onSelectTab,
  onOpenPlaylist,
  onOpenUploads,
  onToggleFavourite,
  onImportFiles,
  notifications,
  onMarkNotificationsRead,
  onDismissNotification,
  onClearAllNotifications,
  newUploadsCount,
  driveCount,
  localCount,
  offlineCount,
  offlineGbLabel,
  driveConnected,
}: HomeViewProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  const [showNotifications, setShowNotifications] = useState(false);
  const [recentPage, setRecentPage] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const notifAnchorRef = useRef<HTMLDivElement | null>(null);
  const [shouldRunInitialStagger] = useState(() => {
    if (hasPlayedHomeEntrance) return false;
    hasPlayedHomeEntrance = true;
    return true;
  });

  useEffect(() => {
    if (!showNotifications) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (notifAnchorRef.current && !notifAnchorRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [showNotifications]);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const searchExamples = useMemo(() => buildMusicSearchExamples(tracks, 6), [tracks]);
  const favouritesCount = useMemo(
    () => tracks.filter((t) => t.isFavourite).length,
    [tracks]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const searchMatches = normalizedQuery
    ? tracks.filter(
        (t) =>
          t.title.toLowerCase().includes(normalizedQuery) ||
          t.artist.toLowerCase().includes(normalizedQuery) ||
          t.album.toLowerCase().includes(normalizedQuery) ||
          t.format.toLowerCase().includes(normalizedQuery)
      )
    : [];

  const recentlyPlayedAll = recentlyPlayedTracks.slice(0, 10);
  const recentPageSize = 5;
  const totalRecentPages = Math.max(1, Math.ceil(recentlyPlayedAll.length / recentPageSize));
  const safeRecentPage = Math.min(recentPage, totalRecentPages - 1);
  const recentlyPlayedSlice = recentlyPlayedAll.slice(
    safeRecentPage * recentPageSize,
    safeRecentPage * recentPageSize + recentPageSize
  );
  const recentlyAdded = tracks.slice(0, 5);

  const progressRatio =
    currentTrack && currentTrack.duration > 0
      ? Math.min(1, Math.max(0, currentTime / currentTrack.duration))
      : 0;
  const progressPct = progressRatio * 100;

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onImportFiles(e.target.files);
      e.target.value = '';
    }
  };

  const motionInitial = shouldRunInitialStagger && !prefersReducedMotion ? 'hidden' : false;

  return (
    <motion.div
      variants={SECTION_STAGGER_VARIANTS}
      initial={motionInitial}
      animate="visible"
      className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-6 pb-32 md:pb-28 flex flex-col gap-6 sm:gap-8 min-w-0"
    >
      {/* Hidden multi-file audio importer */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".mp3,.flac,.wav,.m4a,.aac,.ogg,.alac,.opus,.aiff,.aif,audio/*"
        multiple
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Refined Concise Home Header & Responsive Search / Actions */}
      <motion.header
        variants={SECTION_ITEM_VARIANTS}
        className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0"
      >
        <div className="min-w-0">
          <h1
            data-testid="home-heading"
            className="font-display text-2xl sm:text-3xl tracking-tight text-on-surface"
          >
            Doom can access this
          </h1>
          <p className="font-mono text-mono-sm text-on-surface-muted mt-1 tabular-nums truncate">
            {tracks.length} {tracks.length === 1 ? 'track' : 'tracks'} ·{' '}
            {driveConnected ? `${driveCount} Drive` : 'Drive Offline'} · {offlineCount} offline (
            {offlineGbLabel})
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 min-w-0 w-full lg:w-auto">
          <div className="flex-1 sm:flex-initial sm:w-72 lg:w-80 min-w-[200px]">
            <AnimatedSearchInput
              value={searchQuery}
              onChange={onSearchChange}
              examples={searchExamples}
              ariaLabel="Search personal library"
              roundedClassName="rounded-full"
              inputHeightClassName="h-11"
              testId="home-search-input"
            />
          </div>

          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <SonoraIcon name="add" size={16} />
            <span>Import</span>
          </motion.button>

          {newUploadsCount > 0 && (
            <button
              type="button"
              onClick={onOpenUploads}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-full bg-electric-orange-soft text-electric-orange border border-electric-orange/35 font-label text-label-md hover:opacity-90 whitespace-nowrap shrink-0"
            >
              <SonoraIcon name="drive" size={15} active />
              <span>{newUploadsCount} new</span>
            </button>
          )}

          <div ref={notifAnchorRef} className="relative shrink-0">
            <SonoraIconButton
              icon="notifications"
              label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
              active={showNotifications || unreadCount > 0}
              badgeCount={unreadCount}
              onClick={() => setShowNotifications((v) => !v)}
              className="w-11 h-11"
            />
            <AnimatePresence>
              {showNotifications && (
                <div className="fixed sm:absolute right-3 left-3 sm:left-auto sm:right-0 top-16 sm:top-13 z-40">
                  <NotificationsPopover
                    notifications={notifications}
                    onMarkAllRead={onMarkNotificationsRead}
                    onDismiss={onDismissNotification}
                    onClearAll={onClearAllNotifications}
                    onOpenSettings={() => {
                      setShowNotifications(false);
                      onSelectTab('settings');
                    }}
                    onClose={() => setShowNotifications(false)}
                  />
                </div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </motion.header>

      {/* Search Results View */}
      {normalizedQuery ? (
        <section aria-label="Search results" className="flex flex-col gap-3 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-headline text-title-lg text-on-surface truncate">
              Matches for &ldquo;{searchQuery}&rdquo; ({searchMatches.length})
            </h2>
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="font-label text-label-md text-electric-orange hover:underline shrink-0"
            >
              Clear search
            </button>
          </div>

          {searchMatches.length === 0 ? (
            <div className="rounded-xl bg-surface-elevated border border-outline-subtle/50 p-6 text-center text-body-md text-on-surface-muted">
              No personal tracks matched your search.
            </div>
          ) : (
            <ul className="flex flex-col divide-y divide-outline-subtle/50 rounded-xl bg-surface-elevated px-4 border border-outline-subtle/60">
              {searchMatches.map((track) => (
                <li key={track.id}>
                  <button
                    type="button"
                    onClick={() => onPlayTrack(track)}
                    className="w-full min-h-[60px] flex items-center justify-between gap-3 py-3 text-left hover:bg-surface-secondary/40 rounded-md px-2 -mx-2 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ArtworkImage
                        src={track.artwork}
                        alt={track.title}
                        fallbackHue={track.fallbackHue}
                        className="w-11 h-11 rounded-md object-cover shrink-0"
                      />
                      <div className="min-w-0">
                        <div
                          className={`font-title text-body-md truncate ${
                            currentTrack?.id === track.id
                              ? 'text-electric-orange'
                              : 'text-on-surface'
                          }`}
                        >
                          {track.title}
                        </div>
                        <div className="font-body text-body-sm text-on-surface-muted truncate">
                          {track.artist} — {track.album}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span
                        className={`hidden sm:inline-block font-mono text-[11px] px-2 py-0.5 rounded-full ${
                          track.isOffline
                            ? 'bg-success/15 text-success'
                            : 'bg-surface-secondary text-on-surface-muted'
                        }`}
                      >
                        {track.isOffline ? 'Offline' : track.source === 'Google Drive' ? 'Drive' : 'Local'}
                      </span>
                      <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                        {track.duration > 0 ? formatDuration(track.duration) : '—:—'}
                      </span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <>
          {/* Row 1: Continue Listening + Google Drive & Offline Library Status */}
          <motion.section
            variants={SECTION_ITEM_VARIANTS}
            aria-labelledby="continue-listening-heading"
            className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-w-0"
          >
            {/* Continue Listening Hero Card */}
            {currentTrack ? (
              <div className="lg:col-span-7 rounded-xl bg-surface-elevated p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4 border border-outline-subtle/60 min-w-0">
                <div className="flex items-center gap-4 min-w-0 flex-1">
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                    onClick={onOpenNowPlaying}
                    aria-label={`Open Now Playing for ${currentTrack.title}`}
                    className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-lg overflow-hidden shrink-0 group border border-outline-subtle/40"
                  >
                    <ArtworkImage
                      src={currentTrack.artwork}
                      alt={currentTrack.title}
                      fallbackHue={currentTrack.fallbackHue}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <span className="material-symbols-outlined text-white text-headline-sm">
                        open_in_full
                      </span>
                    </span>
                  </motion.button>

                  <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                    <div className="flex items-center flex-wrap gap-2">
                      <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                        Continue Listening
                      </span>
                      <span
                        className={`font-mono text-[10px] px-2 py-0.5 rounded-full ${
                          currentTrack.isOffline
                            ? 'bg-success/15 text-success'
                            : 'bg-surface-secondary text-on-surface-muted'
                        }`}
                      >
                        {currentTrack.isOffline
                          ? 'Offline Vault'
                          : currentTrack.source === 'Google Drive'
                            ? 'Drive Online'
                            : 'Local Device'}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={onOpenNowPlaying}
                      className="text-left min-w-0"
                    >
                      <h2
                        id="continue-listening-heading"
                        className="font-headline text-title-lg sm:text-headline-sm text-on-surface truncate hover:text-electric-orange transition-colors"
                      >
                        {currentTrack.title}
                      </h2>
                      <p className="font-body text-body-sm text-on-surface-muted truncate">
                        {currentTrack.artist} — {currentTrack.album}
                      </p>
                    </button>

                    <div className="flex items-center gap-2.5 pt-1">
                      <div className="flex-1 h-1.5 rounded-full bg-surface-secondary overflow-hidden">
                        <div
                          className="h-full bg-electric-orange rounded-full transition-[width] duration-200"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums shrink-0">
                        {formatDuration(currentTime)} /{' '}
                        {currentTrack.duration > 0 ? formatDuration(currentTrack.duration) : '—:—'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex sm:flex-col items-center justify-between sm:justify-center gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-outline-subtle/40">
                  <span className="font-mono text-mono-sm text-on-surface-muted sm:hidden">
                    {currentTrack.shortFormat}
                  </span>
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                    onClick={onTogglePlay}
                    aria-label={isPlaying ? 'Pause' : 'Resume playback'}
                    className="w-12 h-12 rounded-full bg-electric-orange text-on-electric-orange flex items-center justify-center hover:opacity-90 transition-opacity shrink-0"
                  >
                    <SonoraIcon name={isPlaying ? 'pause' : 'play'} size={20} filled />
                  </motion.button>
                </div>
              </div>
            ) : (
              <div className="lg:col-span-7 rounded-xl bg-surface-elevated p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center gap-4 border border-outline-subtle/60 min-w-0">
                <ArtworkImage
                  src={STITCH_IMAGES.solarisDrift}
                  alt="SONORA Studio Artwork"
                  className="w-20 h-20 sm:w-24 sm:h-24 rounded-lg object-cover shrink-0 border border-outline-subtle/40"
                />
                <div className="flex-1 min-w-0 flex flex-col gap-2">
                  <div>
                    <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                      Personal Audio Vault
                    </span>
                    <h2
                      id="continue-listening-heading"
                      className="font-headline text-title-lg sm:text-headline-sm text-on-surface mt-0.5"
                    >
                      Ready for your personal masters
                    </h2>
                    <p className="font-body text-body-sm text-on-surface-muted mt-1">
                      Connect your authorized Google Drive folder or import local FLAC, WAV, ALAC, or MP3 files.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90 transition-opacity"
                    >
                      <SonoraIcon name="add" size={16} />
                      <span>Import Local Audio</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectTab('settings')}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md hover:text-electric-orange transition-colors"
                    >
                      <SonoraIcon name="drive" size={16} />
                      <span>Google Drive Settings</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Google Drive & Offline Vault Source Status Cards */}
            <div className="lg:col-span-5 grid grid-cols-2 gap-3 sm:gap-4 min-w-0">
              <motion.button
                type="button"
                whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                onClick={() =>
                  driveConnected ? onSelectSource('drive') : onSelectTab('settings')
                }
                className="rounded-xl bg-surface-elevated p-4 flex flex-col justify-between gap-4 border border-outline-subtle/60 hover:bg-surface-secondary/70 transition-colors text-left min-w-0"
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <SonoraIcon name="drive" size={20} active={driveConnected} />
                  <span
                    className={`font-mono text-[11px] tabular-nums truncate ${
                      driveConnected ? 'text-success' : 'text-on-surface-muted'
                    }`}
                  >
                    {driveConnected ? 'Connected' : 'Configure'}
                  </span>
                </div>
                <div className="min-w-0">
                  <h3 className="font-title text-body-md sm:text-title-md text-on-surface truncate">
                    Google Drive
                  </h3>
                  <p className="font-body text-body-sm text-on-surface-muted tabular-nums truncate mt-0.5">
                    {driveConnected ? `${driveCount} cloud tracks` : 'Connect Drive'}
                  </p>
                </div>
              </motion.button>

              <motion.button
                type="button"
                whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                onClick={() => onSelectSource('offline')}
                className="rounded-xl bg-surface-elevated p-4 flex flex-col justify-between gap-4 border border-outline-subtle/60 hover:bg-surface-secondary/70 transition-colors text-left min-w-0"
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <SonoraIcon name="downloads" size={20} className="text-success" />
                  <span className="font-mono text-[11px] text-success tabular-nums truncate">
                    {offlineCount} {offlineCount === 1 ? 'saved' : 'saved'}
                  </span>
                </div>
                <div className="min-w-0">
                  <h3 className="font-title text-body-md sm:text-title-md text-on-surface truncate">
                    Offline Vault
                  </h3>
                  <p className="font-body text-body-sm text-on-surface-muted tabular-nums truncate mt-0.5">
                    {localCount} local · {offlineGbLabel}
                  </p>
                </div>
              </motion.button>
            </div>
          </motion.section>

          {/* Row 2: Featured Carousel OR Preserved Artwork Gallery */}
          <motion.div variants={SECTION_ITEM_VARIANTS} className="min-w-0">
            {tracks.length > 0 && currentTrack ? (
              <CinematicSongCarousel
                tracks={tracks}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                playbackProgress={progressRatio}
                onPlayTrack={onPlayTrack}
                onOpenNowPlaying={onOpenNowPlaying}
                onToggleFavourite={onToggleFavourite}
              />
            ) : (
              <section
                aria-label="Preserved SONORA Visual Artwork Collection"
                className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-4 sm:p-6 flex flex-col gap-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                      Visual Vault
                    </span>
                    <h2 className="font-headline text-title-lg text-on-surface">
                      Preserved SONORA Cover Artworks
                    </h2>
                  </div>
                  <span className="font-mono text-mono-sm text-on-surface-muted">
                    6 Cover Presets Ready
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
                  {PRESERVED_ARTWORK_PRESETS.map((preset) => (
                    <div
                      key={preset.id}
                      className="rounded-lg bg-surface-secondary/50 p-2.5 flex flex-col gap-2 border border-outline-subtle/40"
                    >
                      <AnimatedPresetArtwork
                        presetId={preset.id}
                        src={preset.artwork}
                        alt={preset.name}
                        fallbackHue={preset.fallbackHue}
                        className="w-full aspect-square rounded-md"
                      />
                      <span className="font-title text-label-md text-on-surface truncate">
                        {preset.name}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </motion.div>

          {/* Row 3: Recently Played */}
          <motion.section
            variants={SECTION_ITEM_VARIANTS}
            aria-labelledby="recent-heading"
            className="flex flex-col gap-4 min-w-0"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 id="recent-heading" className="font-headline text-headline-sm text-on-surface">
                Recently played
              </h2>
              {totalRecentPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeRecentPage === 0}
                    onClick={() => setRecentPage((p) => Math.max(0, p - 1))}
                    aria-label="Previous recently played page"
                    className="w-9 h-9 rounded-full bg-surface-elevated border border-outline-subtle/60 flex items-center justify-center text-on-surface-muted hover:text-on-surface disabled:opacity-35"
                  >
                    <SonoraIcon name="chevron_left" size={16} />
                  </button>
                  <button
                    type="button"
                    disabled={safeRecentPage >= totalRecentPages - 1}
                    onClick={() => setRecentPage((p) => Math.min(totalRecentPages - 1, p + 1))}
                    aria-label="Next recently played page"
                    className="w-9 h-9 rounded-full bg-surface-elevated border border-outline-subtle/60 flex items-center justify-center text-on-surface-muted hover:text-on-surface disabled:opacity-35"
                  >
                    <SonoraIcon name="chevron_right" size={16} />
                  </button>
                </div>
              )}
            </div>

            {recentlyPlayedSlice.length === 0 ? (
              <div className="rounded-xl bg-surface-elevated border border-outline-subtle/50 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex flex-col gap-1 min-w-0">
                  <span className="font-title text-title-md text-on-surface">
                    No recently played tracks yet
                  </span>
                  <p className="font-body text-body-sm text-on-surface-muted">
                    Start playing any song from Google Drive or your local library and it will appear here automatically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectTab('library')}
                  className="min-h-[40px] px-4 py-2 rounded-full bg-surface-secondary text-on-surface hover:text-electric-orange font-label text-label-md whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  Open Library
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
                {recentlyPlayedSlice.map((track) => {
                  const isCurrent = currentTrack?.id === track.id;
                  return (
                    <motion.button
                      key={track.id}
                      type="button"
                      whileHover={prefersReducedMotion ? undefined : { y: -3 }}
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                      onClick={() => onPlayTrack(track)}
                      className="group rounded-xl bg-surface-elevated p-3 flex flex-col gap-2.5 text-left border border-outline-subtle/40 hover:bg-surface-secondary/70 transition-colors min-w-0"
                    >
                      <div className="relative w-full aspect-square rounded-lg overflow-hidden bg-surface-secondary">
                        <ArtworkImage
                          src={track.artwork}
                          alt={track.title}
                          fallbackHue={track.fallbackHue}
                          className="w-full h-full object-cover"
                        />
                        {track.isOffline && (
                          <span
                            title="Available offline"
                            className="absolute bottom-2 right-2 w-6 h-6 rounded-full bg-surface/85 border border-success/40 text-success flex items-center justify-center"
                          >
                            <SonoraIcon name="downloads" size={12} />
                          </span>
                        )}
                      </div>
                      <div className="flex flex-col gap-0.5 min-w-0 w-full">
                        <h3
                          className={`font-title text-body-md sm:text-title-md truncate ${
                            isCurrent ? 'text-electric-orange' : 'text-on-surface'
                          }`}
                        >
                          {track.title}
                        </h3>
                        <p className="font-body text-body-sm text-on-surface-muted truncate">
                          {track.artist}
                        </p>
                      </div>
                    </motion.button>
                  );
                })}
              </div>
            )}
          </motion.section>

          {/* Row 4: Recently Added (7 cols) + Your Playlists (5 cols) */}
          <motion.div
            variants={SECTION_ITEM_VARIANTS}
            className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start min-w-0"
          >
            <section
              aria-labelledby="added-heading"
              className="lg:col-span-7 flex flex-col gap-3 min-w-0"
            >
              <div className="flex items-center justify-between gap-3">
                <h2 id="added-heading" className="font-headline text-headline-sm text-on-surface">
                  Recently added
                </h2>
                <button
                  type="button"
                  onClick={() => onSelectTab('library')}
                  className="font-label text-label-md text-electric-orange hover:underline shrink-0"
                >
                  All {tracks.length} tracks
                </button>
              </div>

              {recentlyAdded.length === 0 ? (
                <div className="rounded-xl bg-surface-elevated border border-outline-subtle/50 p-5 text-body-sm text-on-surface-muted">
                  No personal tracks imported yet. Use &ldquo;Import&rdquo; above or connect Google Drive in Settings.
                </div>
              ) : (
                <ul className="flex flex-col divide-y divide-outline-subtle/50 rounded-xl bg-surface-elevated px-3.5 sm:px-4 border border-outline-subtle/60">
                  {recentlyAdded.map((track) => (
                    <li key={track.id}>
                      <motion.button
                        type="button"
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.99 }}
                        onClick={() => onPlayTrack(track)}
                        className="w-full min-h-[60px] flex items-center justify-between gap-3 py-3 text-left hover:bg-surface-secondary/35 rounded-md px-2 -mx-2 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <ArtworkImage
                            src={track.artwork}
                            alt={track.title}
                            fallbackHue={track.fallbackHue}
                            className="w-11 h-11 rounded-md object-cover shrink-0"
                          />
                          <div className="min-w-0">
                            <div
                              className={`font-title text-body-md sm:text-title-md truncate ${
                                currentTrack?.id === track.id
                                  ? 'text-electric-orange'
                                  : 'text-on-surface'
                              }`}
                            >
                              {track.title}
                            </div>
                            <div className="font-body text-body-sm text-on-surface-muted truncate">
                              {track.artist} — {track.album}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span
                            className={`hidden sm:inline-block font-mono text-[11px] px-2 py-0.5 rounded-full ${
                              track.isOffline
                                ? 'bg-success/15 text-success'
                                : 'bg-surface-secondary text-on-surface-muted'
                            }`}
                          >
                            {track.isOffline
                              ? 'Offline'
                              : track.source === 'Google Drive'
                                ? 'Drive'
                                : 'Local'}{' '}
                            · {track.shortFormat}
                          </span>
                          <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums w-10 text-right">
                            {track.duration > 0 ? formatDuration(track.duration) : '—:—'}
                          </span>
                        </div>
                      </motion.button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section
              aria-labelledby="playlists-heading"
              className="lg:col-span-5 flex flex-col gap-3 min-w-0"
            >
              <div className="flex items-center justify-between gap-3">
                <h2
                  id="playlists-heading"
                  className="font-headline text-headline-sm text-on-surface"
                >
                  Your playlists
                </h2>
                <button
                  type="button"
                  onClick={() => onSelectTab('library')}
                  className="font-label text-label-md text-electric-orange hover:underline shrink-0"
                >
                  Manage
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
                {playlists.map((pl) => {
                  const count = pl.isFavouritesPlaylist
                    ? favouritesCount
                    : pl.trackIds.filter((id) => tracks.some((t) => t.id === id)).length;
                  return (
                    <motion.button
                      key={pl.id}
                      type="button"
                      whileHover={prefersReducedMotion ? undefined : { x: 2 }}
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
                      onClick={() => onOpenPlaylist(pl.id)}
                      className="rounded-xl bg-surface-elevated p-3 flex items-center gap-3.5 border border-outline-subtle/60 hover:bg-surface-secondary/70 transition-colors text-left min-w-0"
                    >
                      {pl.isFavouritesPlaylist ? (
                        <div className="w-12 h-12 rounded-lg bg-electric-orange-soft flex items-center justify-center shrink-0 text-electric-orange">
                          <SonoraIcon name="favourite" size={22} active filled />
                        </div>
                      ) : (
                        <ArtworkImage
                          src={pl.artwork}
                          alt={pl.title}
                          className="w-12 h-12 rounded-lg object-cover shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <h3 className="font-title text-body-md sm:text-title-md text-on-surface truncate">
                          {pl.title}
                        </h3>
                        <p className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                          {count} {count === 1 ? 'track' : 'tracks'}
                        </p>
                      </div>
                    </motion.button>
                  );
                })}
              </div>
            </section>
          </motion.div>
        </>
      )}
    </motion.div>
  );
}
