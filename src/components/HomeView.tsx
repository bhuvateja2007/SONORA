import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  formatDuration,
  PRESERVED_ARTWORK_PRESETS,
  STITCH_IMAGES,
} from '../data/catalog';
import {
  LibraryFilter,
  NavTab,
  Playlist,
  SonoraNotification,
  Track,
} from '../types/music';
import { buildMusicSearchExamples } from '../utils/stage3bLogic';
import {
  getTrackAccentPalette,
  MOTION_DURATIONS,
  MOTION_EASINGS,
  MOTION_SPRINGS,
  SECTION_ITEM_VARIANTS,
  SECTION_STAGGER_VARIANTS,
} from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { AnimatedPresetArtwork } from './AnimatedPresetArtwork';
import { AnimatedSearchInput } from './AnimatedSearchInput';
import { ArtworkImage } from './ArtworkImage';
import { CinematicSongCarousel } from './CinematicSongCarousel';
import { PillTrackStepper } from './PillTrackStepper';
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
  driveConnected: boolean;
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
}

export function HomeView({
  tracks,
  recentlyPlayedTracks,
  playlists,
  currentTrack,
  isPlaying,
  currentTime,
  searchQuery,
  driveConnected,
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
}: HomeViewProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  const [shouldRunInitialStagger] = useState(() => {
    if (hasPlayedHomeEntrance) return false;
    hasPlayedHomeEntrance = true;
    return true;
  });

  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [isSearchingSkeleton, setIsSearchingSkeleton] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [recentPage, setRecentPage] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const searchExamples = useMemo(() => buildMusicSearchExamples(tracks, 6), [tracks]);
  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    if (!searchQuery.trim()) {
      setIsSearchingSkeleton(false);
      return;
    }
    setIsSearchingSkeleton(true);
    const timer = window.setTimeout(() => setIsSearchingSkeleton(false), 160);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onImportFiles(e.target.files);
      e.target.value = '';
    }
  };

  const recentlyPlayedAll = recentlyPlayedTracks.slice(0, 8);
  const recentlyPlayedDesktop =
    recentPage === 0 ? recentlyPlayedAll.slice(0, 5) : recentlyPlayedAll.slice(2, 7);

  const recentlyAdded = [...tracks]
    .sort((a, b) => (b.addedTimestamp ?? 0) - (a.addedTimestamp ?? 0))
    .slice(0, 4);

  const progressRatio =
    currentTrack && currentTrack.duration > 0
      ? Math.min(1, Math.max(0, currentTime / currentTrack.duration))
      : 0;
  const progressPct = progressRatio * 100;
  const remaining = currentTrack ? Math.max(0, currentTrack.duration - currentTime) : 0;

  const currentPalette = getTrackAccentPalette(currentTrack ?? undefined);
  const activeCarouselIndex = Math.max(
    0,
    currentTrack ? recentlyPlayedAll.findIndex((t) => t.id === currentTrack.id) : 0
  );

  const handleStepRecentPrev = () => {
    if (recentlyPlayedAll.length === 0) return;
    const idx = Math.max(0, activeCarouselIndex - 1);
    const target = recentlyPlayedAll[idx];
    if (target) onPlayTrack(target);
    if (idx < 3) setRecentPage(0);
  };

  const handleStepRecentNext = () => {
    if (recentlyPlayedAll.length === 0) return;
    const idx = Math.min(recentlyPlayedAll.length - 1, activeCarouselIndex + 1);
    const target = recentlyPlayedAll[idx];
    if (target) onPlayTrack(target);
    if (idx >= 4) setRecentPage(1);
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const searchResults = normalizedQuery
    ? tracks.filter(
        (t) =>
          t.title.toLowerCase().includes(normalizedQuery) ||
          t.artist.toLowerCase().includes(normalizedQuery) ||
          t.album.toLowerCase().includes(normalizedQuery) ||
          t.source.toLowerCase().includes(normalizedQuery)
      )
    : [];

  const motionInitial = shouldRunInitialStagger && !prefersReducedMotion ? 'hidden' : false;
  const favouritesCount = tracks.filter((t) => t.isFavourite).length;

  return (
    <div className="relative w-full overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        multiple
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Subtle Ambient Background Artwork Adaptation */}
      <motion.div
        aria-hidden="true"
        animate={{ background: currentPalette.ambientGlow }}
        transition={{
          duration: prefersReducedMotion ? 0 : MOTION_DURATIONS.cinematic,
          ease: MOTION_EASINGS.cinematic,
        }}
        className="pointer-events-none absolute inset-x-0 top-0 h-96 opacity-75 -z-0"
      />

      {/* ================= MOBILE HOME (< md) ================= */}
      <motion.div
        variants={SECTION_STAGGER_VARIANTS}
        initial={motionInitial}
        animate="visible"
        className="relative z-10 md:hidden min-h-screen bg-transparent flex flex-col pb-40"
      >
        <motion.header
          variants={SECTION_ITEM_VARIANTS}
          className="px-4 pt-6 pb-4 flex items-center justify-between gap-3"
        >
          <div className="flex flex-col gap-0.5">
            <span className="font-label text-label-md text-on-surface-muted uppercase tracking-wider">
              SONORA
            </span>
            <h1 className="font-display text-display-lg-mobile text-on-surface text-balance">
              Good evening
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <SonoraIconButton
              icon="notifications"
              label="Notifications"
              active={showNotifications}
              badgeCount={unreadCount}
              onClick={() => {
                setShowNotifications((v) => !v);
                onMarkNotificationsRead();
              }}
            />
            <SonoraIconButton
              icon="settings"
              label="Open Settings"
              onClick={() => onSelectTab('settings')}
            />
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
              onClick={() => onSelectTab('profile')}
              aria-label="Owner Profile"
              className="w-10 h-10 rounded-full overflow-hidden border border-outline-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric-orange"
            >
              <ArtworkImage
                src={STITCH_IMAGES.avatar}
                alt="Listener profile"
                className="w-full h-full object-cover"
                icon="person"
              />
            </motion.button>
          </div>
        </motion.header>

        <main className="flex-1 flex flex-col gap-6 px-4">
          {/* Global Search */}
          <motion.div variants={SECTION_ITEM_VARIANTS}>
            <AnimatedSearchInput
              value={searchQuery}
              onChange={onSearchChange}
              onFocusChange={setIsSearchFocused}
              examples={searchExamples}
              ariaLabel="Search your personal music collection"
              roundedClassName="rounded-xl"
              inputHeightClassName="h-12"
              testId="home-search-mobile"
            />
          </motion.div>

          {/* Mobile Notifications Drawer */}
          <AnimatePresence>
            {showNotifications && (
              <motion.section
                aria-label="Notifications drawer"
                data-testid="mobile-notifications-drawer"
                initial={prefersReducedMotion ? false : { opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
                transition={{ duration: 0.16, ease: MOTION_EASINGS.standard }}
                className="rounded-xl bg-surface-elevated border border-outline-subtle p-4 flex flex-col gap-3 shadow-xl"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-headline text-title-md text-on-surface">
                    Notifications ({notifications.length})
                  </span>
                  <div className="flex items-center gap-3">
                    {notifications.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearAllNotifications}
                        className="font-label text-label-sm text-on-surface-muted hover:text-error"
                      >
                        Clear All
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowNotifications(false)}
                      className="font-label text-label-sm text-electric-orange"
                    >
                      Close
                    </button>
                  </div>
                </div>
                {notifications.length === 0 ? (
                  <p className="font-body text-body-sm text-on-surface-muted py-1">
                    No notifications.
                  </p>
                ) : (
                  <ul className="flex flex-col divide-y divide-outline-subtle/40 max-h-64 overflow-y-auto">
                    {notifications.map((n) => (
                      <li key={n.id} className="py-2.5 flex items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                          <div className="font-title text-body-md text-on-surface">{n.title}</div>
                          <div className="font-body text-body-sm text-on-surface-muted">
                            {n.detail}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onDismissNotification(n.id)}
                          aria-label={`Dismiss notification: ${n.title}`}
                          className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-error hover:bg-surface-secondary shrink-0"
                        >
                          <span className="material-symbols-outlined text-title-sm">close</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </motion.section>
            )}
          </AnimatePresence>

          {normalizedQuery ? (
            <section aria-label="Search results" className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-title-lg text-on-surface">
                  Results ({searchResults.length})
                </h2>
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  className="font-label text-label-md text-electric-orange"
                >
                  Clear
                </button>
              </div>
              {isSearchingSkeleton ? (
                <div className="flex flex-col gap-2 rounded-lg bg-surface-elevated p-3 border border-outline-subtle/40">
                  {[0, 1].map((i) => (
                    <div key={i} className="flex items-center gap-3 py-2 animate-pulse">
                      <div className="w-11 h-11 rounded-sm bg-surface-secondary shrink-0" />
                      <div className="flex-1 flex flex-col gap-2">
                        <div className="h-3.5 w-2/3 rounded bg-surface-secondary" />
                        <div className="h-2.5 w-1/2 rounded bg-surface-secondary/70" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : searchResults.length === 0 ? (
                <div className="rounded-lg bg-surface-elevated p-5 text-center text-body-md text-on-surface-muted border border-outline-subtle/50">
                  No matching personal tracks found.
                </div>
              ) : (
                <ul className="flex flex-col divide-y divide-outline-subtle/50 rounded-lg bg-surface-elevated px-3">
                  {searchResults.map((track) => (
                    <li key={track.id}>
                      <button
                        type="button"
                        onClick={() => onPlayTrack(track)}
                        className="w-full flex items-center justify-between gap-3 py-3 text-left"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <ArtworkImage
                            src={track.artwork}
                            alt={track.title}
                            fallbackHue={track.fallbackHue}
                            className="w-11 h-11 rounded-sm object-cover shrink-0"
                          />
                          <div className="min-w-0">
                            <div
                              className={`font-title text-title-md truncate ${
                                currentTrack?.id === track.id
                                  ? 'text-electric-orange'
                                  : 'text-on-surface'
                              }`}
                            >
                              {track.title}
                            </div>
                            <div className="font-body text-body-sm text-on-surface-muted truncate">
                              {track.artist} • {track.source}
                            </div>
                          </div>
                        </div>
                        <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                          {track.duration > 0 ? formatDuration(track.duration) : '—:—'}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : (
            <>
              {/* Quick Access Sources (Truthful Counts) */}
              <motion.section
                variants={SECTION_ITEM_VARIANTS}
                aria-labelledby="sources-heading"
                className="flex flex-col gap-3"
              >
                <div className="flex items-center justify-between">
                  <h2 id="sources-heading" className="font-headline text-title-lg text-on-surface">
                    Sources
                  </h2>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-electric-orange-soft text-on-electric-orange-soft font-label text-label-sm hover:opacity-90 transition-opacity"
                  >
                    <SonoraIcon name="add" size={14} active />
                    <span>Import Audio</span>
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    onClick={() =>
                      driveConnected ? onSelectSource('drive') : onSelectTab('settings')
                    }
                    className="rounded-lg bg-surface-elevated p-3 flex flex-col gap-2 text-left hover:bg-surface-secondary transition-colors duration-100"
                  >
                    <SonoraIcon
                      name="drive"
                      size={20}
                      active={driveConnected}
                    />
                    <div className="flex flex-col">
                      <span className="font-title text-label-lg text-on-surface">Drive</span>
                      <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                        {driveConnected ? `${driveCount} songs` : 'Not synced'}
                      </span>
                    </div>
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    onClick={() => onSelectSource('local')}
                    className="rounded-lg bg-surface-elevated p-3 flex flex-col gap-2 text-left hover:bg-surface-secondary transition-colors duration-100"
                  >
                    <SonoraIcon name="local" size={20} />
                    <div className="flex flex-col">
                      <span className="font-title text-label-lg text-on-surface">Local</span>
                      <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                        {localCount} {localCount === 1 ? 'file' : 'files'}
                      </span>
                    </div>
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    onClick={() => onSelectSource('offline')}
                    className="rounded-lg bg-surface-elevated p-3 flex flex-col gap-2 text-left hover:bg-surface-secondary transition-colors duration-100"
                  >
                    <SonoraIcon name="downloads" size={20} className="text-success" />
                    <div className="flex flex-col">
                      <span className="font-title text-label-lg text-on-surface">Offline</span>
                      <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                        {offlineGbLabel}
                      </span>
                    </div>
                  </motion.button>
                </div>
              </motion.section>

              {/* Continue Listening / Personal Activation Stage */}
              <motion.section
                variants={SECTION_ITEM_VARIANTS}
                aria-labelledby="continue-heading"
                className="flex flex-col gap-3"
              >
                <h2 id="continue-heading" className="font-headline text-title-lg text-on-surface">
                  {currentTrack ? 'Continue listening' : 'Personal Music Stage'}
                </h2>
                {currentTrack ? (
                  <div className="rounded-lg bg-surface-elevated p-3.5 flex items-center gap-3.5 border border-outline-subtle/50">
                    <button
                      type="button"
                      onClick={onOpenNowPlaying}
                      className="shrink-0 rounded-md overflow-hidden"
                      aria-label={`Open ${currentTrack.title}`}
                    >
                      <ArtworkImage
                        src={currentTrack.artwork}
                        alt={`${currentTrack.title} cover`}
                        fallbackHue={currentTrack.fallbackHue}
                        className="w-16 h-16 rounded-md object-cover"
                      />
                    </button>
                    <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={onOpenNowPlaying}
                          className="min-w-0 text-left"
                        >
                          <h3 className="font-title text-title-md text-on-surface truncate">
                            {currentTrack.title}
                          </h3>
                          <p className="font-body text-body-sm text-on-surface-muted truncate">
                            {currentTrack.artist} • {currentTrack.source}
                          </p>
                        </button>
                        <motion.button
                          type="button"
                          whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                          onClick={onTogglePlay}
                          aria-label={
                            isPlaying
                              ? `Pause ${currentTrack.title}`
                              : `Resume ${currentTrack.title}`
                          }
                          className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-electric-orange text-on-electric-orange shrink-0 hover:opacity-90 transition-opacity"
                        >
                          <SonoraIcon
                            name={isPlaying ? 'pause' : 'play'}
                            size={18}
                            filled
                          />
                        </motion.button>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1 rounded-full bg-surface-secondary overflow-hidden">
                          <div
                            className="h-full bg-electric-orange rounded-full transition-[width] duration-150"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                        <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                          {currentTrack.duration > 0
                            ? `${formatDuration(remaining)} left`
                            : 'Ready'}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg bg-surface-elevated p-4 flex items-center gap-3.5 border border-outline-subtle/50">
                    <ArtworkImage
                      src={STITCH_IMAGES.solarisDrift}
                      alt="Preserved SONORA cover artwork"
                      className="w-16 h-16 rounded-md object-cover shrink-0"
                    />
                    <div className="flex-1 min-w-0 flex flex-col gap-2">
                      <div>
                        <h3 className="font-title text-title-md text-on-surface">
                          Import your first track
                        </h3>
                        <p className="font-body text-body-sm text-on-surface-muted">
                          Demo catalog removed. Add local audio files to begin playback.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="self-start inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-sm"
                      >
                        <SonoraIcon name="add" size={14} />
                        <span>Import Local Audio</span>
                      </button>
                    </div>
                  </div>
                )}
              </motion.section>

              {/* 2.2 SONORA Cinematic Horizontal Song Carousel (Mobile) */}
              {tracks.length > 0 && currentTrack && (
                <motion.div variants={SECTION_ITEM_VARIANTS}>
                  <CinematicSongCarousel
                    tracks={tracks}
                    currentTrack={currentTrack}
                    isPlaying={isPlaying}
                    playbackProgress={progressRatio}
                    onPlayTrack={onPlayTrack}
                    onOpenNowPlaying={onOpenNowPlaying}
                    onToggleFavourite={onToggleFavourite}
                  />
                </motion.div>
              )}

              {/* Recently Played (Starts Empty & Populates Naturally from Real Playback) */}
              <motion.section
                variants={SECTION_ITEM_VARIANTS}
                aria-labelledby="recent-heading"
                className="flex flex-col gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 id="recent-heading" className="font-headline text-title-lg text-on-surface">
                    Recently played
                  </h2>
                  {recentlyPlayedAll.length > 0 && (
                    <PillTrackStepper
                      totalTracks={recentlyPlayedAll.length}
                      activeIndex={activeCarouselIndex}
                      playbackProgress={progressRatio}
                      palette={currentPalette}
                      onPrev={handleStepRecentPrev}
                      onNext={handleStepRecentNext}
                      onSelectIndex={(idx) => {
                        const t = recentlyPlayedAll[idx];
                        if (t) onPlayTrack(t);
                      }}
                      size="sm"
                      ariaLabelPrefix="Recently played"
                    />
                  )}
                </div>

                {recentlyPlayedAll.length === 0 ? (
                  <div className="rounded-lg bg-surface-elevated border border-outline-subtle/50 p-4 text-body-sm text-on-surface-muted">
                    No recently played songs yet. Tracks you listen to will appear here naturally.
                  </div>
                ) : (
                  <div className="flex gap-3 overflow-x-auto pb-1 -mx-4 px-4 scroll-smooth">
                    {recentlyPlayedAll.slice(0, 5).map((track) => (
                      <motion.button
                        key={track.id}
                        type="button"
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                        onClick={() => onPlayTrack(track)}
                        className="w-36 shrink-0 rounded-lg bg-surface-elevated p-2.5 flex flex-col gap-2.5 text-left hover:bg-surface-secondary transition-colors duration-100"
                      >
                        <ArtworkImage
                          src={track.artwork}
                          alt={`${track.title} cover`}
                          fallbackHue={track.fallbackHue}
                          className="w-full aspect-square rounded-md object-cover"
                        />
                        <div className="flex flex-col gap-0.5 min-w-0 w-full">
                          <h3
                            className={`font-title text-body-md truncate ${
                              currentTrack?.id === track.id
                                ? 'text-electric-orange'
                                : 'text-on-surface'
                            }`}
                          >
                            {track.title}
                          </h3>
                          <p className="font-body text-body-sm text-on-surface-muted truncate">
                            {track.artist}
                          </p>
                        </div>
                      </motion.button>
                    ))}
                  </div>
                )}
              </motion.section>

              {/* Your Playlists & Favourite Songs */}
              <motion.section
                variants={SECTION_ITEM_VARIANTS}
                aria-labelledby="playlists-heading"
                className="flex flex-col gap-3"
              >
                <div className="flex items-center justify-between">
                  <h2
                    id="playlists-heading"
                    className="font-headline text-title-lg text-on-surface"
                  >
                    Your playlists
                  </h2>
                  <button
                    type="button"
                    onClick={() => onSelectTab('library')}
                    className="font-label text-label-md text-electric-orange"
                  >
                    Manage
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {playlists.map((pl) => {
                    const count = pl.isFavouritesPlaylist
                      ? favouritesCount
                      : pl.trackIds.filter((id) => tracks.some((t) => t.id === id)).length;
                    return (
                      <motion.button
                        key={pl.id}
                        type="button"
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                        onClick={() => onOpenPlaylist(pl.id)}
                        className="rounded-lg bg-surface-elevated p-3 flex items-center gap-3 text-left hover:bg-surface-secondary transition-colors duration-100"
                      >
                        {pl.isFavouritesPlaylist ? (
                          <div className="w-11 h-11 rounded-md bg-electric-orange-soft flex items-center justify-center shrink-0 text-electric-orange">
                            <SonoraIcon name="favourite" size={20} active filled />
                          </div>
                        ) : (
                          <ArtworkImage
                            src={pl.artwork}
                            alt={pl.title}
                            className="w-11 h-11 rounded-md object-cover shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <h3 className="font-title text-body-md text-on-surface truncate">
                            {pl.title}
                          </h3>
                          <p className="font-mono text-mono-sm text-on-surface-muted tabular-nums truncate">
                            {count} {count === 1 ? 'track' : 'tracks'}
                          </p>
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              </motion.section>
            </>
          )}
        </main>
      </motion.div>

      {/* ================= DESKTOP HOME (>= md) ================= */}
      <motion.div
        variants={SECTION_STAGGER_VARIANTS}
        initial={motionInitial}
        animate="visible"
        className="relative z-10 hidden md:flex flex-col gap-8 px-8 py-7 pb-28"
      >
        <motion.header
          variants={SECTION_ITEM_VARIANTS}
          className="flex items-center justify-between gap-6 relative"
        >
          <h1 className="font-display text-display-lg text-on-surface">Good evening</h1>
          <div className="flex items-center gap-3">
            <div className="w-72 lg:w-80 shrink-0">
              <AnimatedSearchInput
                value={searchQuery}
                onChange={onSearchChange}
                onFocusChange={setIsSearchFocused}
                examples={searchExamples}
                ariaLabel="Search personal tracks, artists, albums"
                roundedClassName="rounded-full"
                inputHeightClassName="h-10"
                testId="home-search-desktop"
              />
            </div>

            <motion.button
              type="button"
              whileHover={prefersReducedMotion ? undefined : { scale: 1.02 }}
              whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-electric-orange-soft text-on-electric-orange-soft font-label text-label-md whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity"
            >
              <SonoraIcon name="add" size={16} active />
              <span>Import Local Audio</span>
            </motion.button>

            {newUploadsCount > 0 && (
              <motion.button
                type="button"
                whileHover={prefersReducedMotion ? undefined : { scale: 1.02 }}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                onClick={onOpenUploads}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-surface-elevated text-on-surface font-label text-label-md tabular-nums whitespace-nowrap shrink-0"
              >
                <span>{newUploadsCount} new Drive uploads</span>
              </motion.button>
            )}

            <SonoraIconButton
              icon="notifications"
              label="Notifications"
              active={showNotifications}
              badgeCount={unreadCount}
              onClick={() => {
                setShowNotifications((v) => !v);
                onMarkNotificationsRead();
              }}
            />

            <SonoraIconButton
              icon="profile"
              label="Open Owner Profile Dashboard"
              onClick={() => onSelectTab('profile')}
            />
          </div>

          {/* Notifications Popover Drawer */}
          <AnimatePresence>
            {showNotifications && (
              <motion.div
                data-testid="desktop-notifications-popover"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: 8, scale: 0.96 }}
                transition={{ duration: 0.16, ease: MOTION_EASINGS.standard }}
                className="absolute right-0 top-14 w-96 max-w-[calc(100vw-2rem)] rounded-xl bg-surface-elevated border border-outline-subtle p-4 flex flex-col gap-3 z-40 shadow-2xl"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-headline text-title-md text-on-surface">
                    Notifications ({notifications.length})
                  </span>
                  <div className="flex items-center gap-3">
                    {notifications.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearAllNotifications}
                        className="font-label text-label-sm text-on-surface-muted hover:text-error"
                      >
                        Clear All
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowNotifications(false)}
                      className="font-label text-label-sm text-electric-orange"
                    >
                      Close
                    </button>
                  </div>
                </div>
                {notifications.length === 0 ? (
                  <p className="font-body text-body-sm text-on-surface-muted py-2">
                    No notifications.
                  </p>
                ) : (
                  <ul className="flex flex-col divide-y divide-outline-subtle/40 max-h-64 overflow-y-auto">
                    {notifications.map((n) => (
                      <li key={n.id} className="py-2.5 flex items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                          <div className="font-title text-body-md text-on-surface">{n.title}</div>
                          <div className="font-body text-body-sm text-on-surface-muted">
                            {n.detail}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onDismissNotification(n.id)}
                          aria-label={`Dismiss notification: ${n.title}`}
                          className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-muted hover:text-error hover:bg-surface-secondary shrink-0"
                        >
                          <span className="material-symbols-outlined text-title-sm">close</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </motion.header>

        {normalizedQuery ? (
          <section aria-label="Search results" className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-headline-sm text-on-surface">
                Search results for &ldquo;{searchQuery}&rdquo; ({searchResults.length})
              </h2>
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="font-label text-label-md text-electric-orange hover:underline"
              >
                Clear search
              </button>
            </div>
            {isSearchingSkeleton ? (
              <div className="flex flex-col gap-2 rounded-lg bg-surface-elevated p-4 border border-outline-subtle/50">
                {[0, 1].map((i) => (
                  <div key={i} className="flex items-center gap-3 py-2.5 animate-pulse">
                    <div className="w-11 h-11 rounded-sm bg-surface-secondary shrink-0" />
                    <div className="flex-1 flex flex-col gap-2">
                      <div className="h-4 w-1/3 rounded bg-surface-secondary" />
                      <div className="h-3 w-1/4 rounded bg-surface-secondary/70" />
                    </div>
                  </div>
                ))}
              </div>
            ) : searchResults.length === 0 ? (
              <div className="rounded-lg bg-surface-elevated border border-outline-subtle/50 p-8 text-center text-body-md text-on-surface-muted">
                No personal tracks matched &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              <ul className="flex flex-col divide-y divide-outline-subtle/50 rounded-lg bg-surface-elevated px-4 border border-outline-subtle/50">
                {searchResults.map((track) => (
                  <li key={track.id}>
                    <button
                      type="button"
                      onClick={() => onPlayTrack(track)}
                      className="w-full flex items-center justify-between gap-4 py-3 text-left hover:bg-surface-secondary/30 rounded-sm px-2 -mx-2 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <ArtworkImage
                          src={track.artwork}
                          alt={track.title}
                          fallbackHue={track.fallbackHue}
                          className="w-11 h-11 rounded-sm object-cover shrink-0"
                        />
                        <div className="min-w-0">
                          <div
                            className={`font-title text-title-md truncate ${
                              currentTrack?.id === track.id
                                ? 'text-electric-orange'
                                : 'text-on-surface'
                            }`}
                          >
                            {track.title}
                          </div>
                          <div className="font-body text-body-sm text-on-surface-muted truncate">
                            {track.artist} — {track.album} • {track.source}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-4 shrink-0">
                        <span className="font-mono text-mono-sm text-on-surface-muted">
                          {track.shortFormat}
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
            {/* Continue Listening / Personal Activation Stage + Truthful Source Cards */}
            <motion.section
              variants={SECTION_ITEM_VARIANTS}
              aria-labelledby="continue-desktop-heading"
              className="grid grid-cols-12 gap-5 items-stretch"
            >
              {currentTrack ? (
                <div className="col-span-12 lg:col-span-7 rounded-xl bg-surface-elevated p-5 flex items-center gap-5 border border-outline-subtle/50">
                  <motion.button
                    type="button"
                    whileHover={prefersReducedMotion ? undefined : { scale: 1.03 }}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    onClick={onOpenNowPlaying}
                    className="shrink-0 rounded-md overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric-orange"
                    aria-label={`Open Now Playing for ${currentTrack.title}`}
                  >
                    <ArtworkImage
                      src={currentTrack.artwork}
                      alt={currentTrack.title}
                      fallbackHue={currentTrack.fallbackHue}
                      className="w-28 h-28 rounded-md object-cover"
                    />
                  </motion.button>
                  <div className="flex-1 min-w-0 flex flex-col justify-between h-full py-1">
                    <div className="flex items-start justify-between gap-4">
                      <button
                        type="button"
                        onClick={onOpenNowPlaying}
                        className="min-w-0 text-left"
                      >
                        <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                          Continue Listening
                        </span>
                        <h2
                          id="continue-desktop-heading"
                          className="font-headline text-headline-md text-on-surface truncate mt-0.5"
                        >
                          {currentTrack.title}
                        </h2>
                        <p className="font-body text-body-md text-on-surface-muted truncate">
                          {currentTrack.artist} — {currentTrack.album} • {currentTrack.source}
                        </p>
                      </button>
                      <motion.button
                        type="button"
                        whileHover={prefersReducedMotion ? undefined : { scale: 1.05 }}
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                        onClick={onTogglePlay}
                        aria-label={
                          isPlaying
                            ? `Pause ${currentTrack.title}`
                            : `Play ${currentTrack.title}`
                        }
                        className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-electric-orange text-on-electric-orange shrink-0 hover:opacity-90 transition-opacity"
                      >
                        <SonoraIcon
                          name={isPlaying ? 'pause' : 'play'}
                          size={22}
                          filled
                        />
                      </motion.button>
                    </div>
                    <div className="flex items-center gap-3 mt-3">
                      <div className="flex-1 h-1.5 rounded-full bg-surface-secondary overflow-hidden">
                        <div
                          className="h-full bg-electric-orange rounded-full transition-[width] duration-150"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                        {formatDuration(currentTime)} /{' '}
                        {currentTrack.duration > 0
                          ? formatDuration(currentTrack.duration)
                          : '—:—'}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="col-span-12 lg:col-span-7 rounded-xl bg-surface-elevated p-5 flex items-center gap-5 border border-outline-subtle/50">
                  <ArtworkImage
                    src={STITCH_IMAGES.solarisDrift}
                    alt="Preserved SONORA Visual Artwork"
                    className="w-28 h-28 rounded-md object-cover shrink-0 border border-outline-subtle/40"
                  />
                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
                    <div>
                      <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                        Personal Music Library Activated
                      </span>
                      <h2
                        id="continue-desktop-heading"
                        className="font-headline text-headline-md text-on-surface mt-0.5"
                      >
                        Ready for your personal audio masters
                      </h2>
                      <p className="font-body text-body-sm text-on-surface-muted mt-1">
                        All demo tracks, sample playlists, and placeholder stats have been removed
                        while preserving every SONORA visual artwork asset. Import local FLAC, WAV,
                        ALAC, or MP3 files to start listening.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90 transition-opacity"
                      >
                        <SonoraIcon name="add" size={16} />
                        <span>Import Local Audio Files</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectTab('settings')}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md hover:text-electric-orange transition-colors"
                      >
                        <SonoraIcon name="drive" size={16} />
                        <span>Google Drive Settings</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="col-span-12 lg:col-span-5 grid grid-cols-2 gap-4">
                <motion.button
                  type="button"
                  whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                  onClick={() =>
                    driveConnected ? onSelectSource('drive') : onSelectTab('settings')
                  }
                  className="rounded-xl bg-surface-elevated p-4 flex flex-col justify-between border border-outline-subtle/50 hover:bg-surface-secondary transition-colors duration-100 text-left"
                >
                  <div className="flex items-center justify-between w-full">
                    <SonoraIcon name="drive" size={22} active={driveConnected} />
                    <span
                      className={`font-mono text-mono-sm tabular-nums ${
                        driveConnected ? 'text-success' : 'text-on-surface-muted'
                      }`}
                    >
                      {driveConnected ? 'Authorized' : 'Not Connected'}
                    </span>
                  </div>
                  <div>
                    <h3 className="font-title text-title-md text-on-surface">Google Drive</h3>
                    <p className="font-body text-body-sm text-on-surface-muted tabular-nums">
                      {driveConnected
                        ? `${driveCount} personal tracks`
                        : '0 synced · Configure'}
                    </p>
                  </div>
                </motion.button>

                <motion.button
                  type="button"
                  whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                  onClick={() => onSelectSource('offline')}
                  className="rounded-xl bg-surface-elevated p-4 flex flex-col justify-between border border-outline-subtle/50 hover:bg-surface-secondary transition-colors duration-100 text-left"
                >
                  <div className="flex items-center justify-between w-full">
                    <SonoraIcon name="downloads" size={22} className="text-success" />
                    <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                      {offlineCount} {offlineCount === 1 ? 'file' : 'files'}
                    </span>
                  </div>
                  <div>
                    <h3 className="font-title text-title-md text-on-surface">
                      Local &amp; Offline
                    </h3>
                    <p className="font-body text-body-sm text-on-surface-muted tabular-nums">
                      {localCount} local · {offlineGbLabel}
                    </p>
                  </div>
                </motion.button>
              </div>
            </motion.section>

            {/* 2.2 SONORA Cinematic Horizontal Song Carousel OR Preserved Cover Art Gallery */}
            <motion.div variants={SECTION_ITEM_VARIANTS}>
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
                  className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-6 flex flex-col gap-4"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                        Strict Asset Preservation
                      </span>
                      <h2 className="font-headline text-title-lg text-on-surface">
                        Preserved SONORA Cover Artworks (Ready for Personal Customization)
                      </h2>
                    </div>
                    <span className="font-mono text-mono-sm text-on-surface-muted">
                      6 Cover Presets + 1 Avatar Intact
                    </span>
                  </div>
                  <div className="grid grid-cols-6 gap-4">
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

            {/* Recently Played (Starts Empty & Populates Naturally from Real Playback) */}
            <motion.section
              variants={SECTION_ITEM_VARIANTS}
              aria-labelledby="recent-desktop-heading"
              className="flex flex-col gap-4"
            >
              <div className="flex items-center justify-between">
                <h2
                  id="recent-desktop-heading"
                  className="font-headline text-headline-sm text-on-surface"
                >
                  Recently played
                </h2>
                {recentlyPlayedAll.length > 0 && (
                  <div className="flex items-center gap-3">
                    <PillTrackStepper
                      totalTracks={recentlyPlayedAll.length}
                      activeIndex={activeCarouselIndex}
                      playbackProgress={progressRatio}
                      palette={currentPalette}
                      onPrev={handleStepRecentPrev}
                      onNext={handleStepRecentNext}
                      onSelectIndex={(idx) => {
                        const t = recentlyPlayedAll[idx];
                        if (t) onPlayTrack(t);
                        setRecentPage(idx >= 4 ? 1 : 0);
                      }}
                      size="sm"
                      ariaLabelPrefix="Recently played carousel"
                    />
                  </div>
                )}
              </div>

              {recentlyPlayedDesktop.length === 0 ? (
                <div className="rounded-xl bg-surface-elevated border border-outline-subtle/50 p-6 flex items-center justify-between gap-4">
                  <div className="flex flex-col gap-1">
                    <span className="font-title text-title-md text-on-surface">
                      No recently played tracks yet
                    </span>
                    <p className="font-body text-body-sm text-on-surface-muted">
                      Your listening history starts clean. As soon as you play an imported or synced
                      song, it will populate here automatically.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface hover:text-electric-orange font-label text-label-md whitespace-nowrap shrink-0"
                  >
                    Import Audio File
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-5 gap-4">
                  {recentlyPlayedDesktop.map((track) => {
                    const isCurrent = currentTrack?.id === track.id;
                    return (
                      <motion.button
                        key={track.id}
                        type="button"
                        whileHover={prefersReducedMotion ? undefined : { y: -3 }}
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                        onClick={() => onPlayTrack(track)}
                        className="group rounded-lg bg-surface-elevated p-3 flex flex-col gap-3 text-left hover:bg-surface-secondary transition-colors duration-100"
                      >
                        <div className="relative w-full aspect-square rounded-md overflow-hidden">
                          <ArtworkImage
                            src={track.artwork}
                            alt={track.title}
                            fallbackHue={track.fallbackHue}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="flex flex-col gap-0.5 min-w-0 w-full">
                          <h3
                            className={`font-title text-title-md truncate ${
                              isCurrent ? 'text-electric-orange' : 'text-on-surface'
                            }`}
                          >
                            {track.title}
                          </h3>
                          <p className="font-body text-body-sm text-on-surface-muted truncate">
                            {track.artist} • {track.source}
                          </p>
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              )}
            </motion.section>

            {/* Bottom Split: Recently Added (7 cols) + Personal Playlists & Favourites (5 cols) */}
            <motion.div
              variants={SECTION_ITEM_VARIANTS}
              className="grid grid-cols-12 gap-6 items-start"
            >
              <section
                aria-labelledby="added-desktop-heading"
                className="col-span-12 lg:col-span-7 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between">
                  <h2
                    id="added-desktop-heading"
                    className="font-headline text-headline-sm text-on-surface"
                  >
                    Recently added
                  </h2>
                  <span className="font-label text-label-md text-on-surface-muted">
                    Personal Collection
                  </span>
                </div>

                {recentlyAdded.length === 0 ? (
                  <div className="rounded-xl bg-surface-elevated border border-outline-subtle/50 p-6 text-body-sm text-on-surface-muted">
                    No personal tracks imported yet. Click &ldquo;Import Local Audio&rdquo; to add
                    music from your device.
                  </div>
                ) : (
                  <ul className="flex flex-col divide-y divide-outline-subtle/50 rounded-xl bg-surface-elevated px-4 border border-outline-subtle/50">
                    {recentlyAdded.map((track) => (
                      <li key={track.id}>
                        <motion.button
                          type="button"
                          whileTap={prefersReducedMotion ? undefined : { scale: 0.99 }}
                          onClick={() => onPlayTrack(track)}
                          className="w-full flex items-center justify-between gap-4 py-3 text-left hover:bg-surface-secondary/30 rounded-sm px-2 -mx-2 transition-colors duration-100"
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <ArtworkImage
                              src={track.artwork}
                              alt={track.title}
                              fallbackHue={track.fallbackHue}
                              className="w-11 h-11 rounded-sm object-cover shrink-0"
                            />
                            <div className="min-w-0">
                              <div
                                className={`font-title text-title-md truncate ${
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
                          <div className="flex items-center gap-4 shrink-0">
                            <span className="font-mono text-mono-sm text-on-surface-muted">
                              {track.source} • {track.shortFormat}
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
                aria-labelledby="playlists-desktop-heading"
                className="col-span-12 lg:col-span-5 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between">
                  <h2
                    id="playlists-desktop-heading"
                    className="font-headline text-headline-sm text-on-surface"
                  >
                    Your playlists
                  </h2>
                  <button
                    type="button"
                    onClick={() => onSelectTab('library')}
                    className="font-label text-label-md text-electric-orange hover:underline"
                  >
                    Manage
                  </button>
                </div>
                <div className="flex flex-col gap-2.5">
                  {playlists.map((pl) => {
                    const count = pl.isFavouritesPlaylist
                      ? favouritesCount
                      : pl.trackIds.filter((id) => tracks.some((t) => t.id === id)).length;
                    return (
                      <motion.button
                        key={pl.id}
                        type="button"
                        whileHover={prefersReducedMotion ? undefined : { x: 3 }}
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
                        onClick={() => onOpenPlaylist(pl.id)}
                        className="rounded-xl bg-surface-elevated p-3 flex items-center gap-3.5 border border-outline-subtle/50 hover:bg-surface-secondary transition-colors duration-100 text-left"
                      >
                        {pl.isFavouritesPlaylist ? (
                          <div className="w-12 h-12 rounded-md bg-electric-orange-soft flex items-center justify-center shrink-0 text-electric-orange">
                            <SonoraIcon name="favourite" size={22} active filled />
                          </div>
                        ) : (
                          <ArtworkImage
                            src={pl.artwork}
                            alt={pl.title}
                            className="w-12 h-12 rounded-md object-cover shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <h3 className="font-title text-title-md text-on-surface truncate">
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
    </div>
  );
}
