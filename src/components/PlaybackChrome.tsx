import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { formatDuration, STITCH_IMAGES } from '../data/catalog';
import { NavTab, RepeatMode, Track } from '../types/music';
import {
  getTrackAccentPalette,
  MOTION_SPRINGS,
} from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { ArtworkImage } from './ArtworkImage';
import { PillTrackStepper } from './PillTrackStepper';
import { SonoraIcon, SonoraIconName } from './SonoraIcons';

interface PlaybackChromeProps {
  currentTrack: Track | null;
  queue: Track[];
  isPlaying: boolean;
  currentTime: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  activeTab: NavTab;
  isNowPlayingOpen: boolean;
  onSelectTab: (tab: NavTab) => void;
  onOpenNowPlaying: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleFavourite: (trackId: string) => void;
  onVolumeChange: (vol: number) => void;
  onPlayQueueTrack: (track: Track) => void;
}

const MOBILE_NAV: { id: NavTab; label: string; icon: SonoraIconName }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'discover', label: 'Discover', icon: 'discover' },
  { id: 'profile', label: 'Profile', icon: 'profile' },
  { id: 'studio', label: 'Studio', icon: 'equalizer' },
];

export function PlaybackChrome({
  currentTrack,
  queue,
  isPlaying,
  currentTime,
  shuffle,
  repeat,
  volume,
  activeTab,
  isNowPlayingOpen,
  onSelectTab,
  onOpenNowPlaying,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onToggleFavourite,
  onVolumeChange,
  onPlayQueueTrack,
}: PlaybackChromeProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  const [miniDismissed, setMiniDismissed] = useState(false);

  const progressRatio =
    currentTrack && currentTrack.duration > 0
      ? Math.min(1, Math.max(0, currentTime / currentTrack.duration))
      : 0;
  const progressPct = progressRatio * 100;
  const palette = getTrackAccentPalette(currentTrack);
  const activeQueueIndex = Math.max(
    0,
    currentTrack ? queue.findIndex((t) => t.id === currentTrack.id) : 0
  );

  return (
    <>
      {/* Persistent Desktop Bottom Playback Bar (hidden when immersive Now Playing is open) */}
      <AnimatePresence>
        {!isNowPlayingOpen && (
          <motion.footer
            initial={prefersReducedMotion ? false : { y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={prefersReducedMotion ? undefined : { y: 80, opacity: 0 }}
            transition={MOTION_SPRINGS.fluid}
            className="hidden md:flex fixed bottom-0 inset-x-0 h-20 bg-surface-elevated/95 backdrop-blur-md border-t border-outline-subtle/60 px-4 lg:px-6 items-center justify-between gap-4 lg:gap-6 z-30"
          >
            {currentTrack ? (
              <div className="flex items-center gap-3 w-52 lg:w-64 xl:w-72 min-w-0 shrink-0">
                <button
                  type="button"
                  onClick={onOpenNowPlaying}
                  className="flex items-center gap-3 min-w-0 text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric-orange rounded-sm"
                >
                  <motion.div
                    layoutId={prefersReducedMotion ? undefined : 'shared-now-playing-artwork-desktop'}
                    className="w-12 h-12 rounded-sm overflow-hidden shrink-0"
                  >
                    <ArtworkImage
                      src={currentTrack.artwork}
                      alt={currentTrack.title}
                      fallbackHue={currentTrack.fallbackHue}
                      className="w-full h-full object-cover"
                    />
                  </motion.div>
                  <div className="min-w-0 flex flex-col">
                    <span className="font-title text-title-md text-on-surface truncate group-hover:text-electric-orange transition-colors">
                      {currentTrack.title}
                    </span>
                    <span className="font-body text-body-sm text-on-surface-muted truncate">
                      {currentTrack.artist} · {currentTrack.source}
                    </span>
                  </div>
                </button>
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.85 }}
                  onClick={() => onToggleFavourite(currentTrack.id)}
                  aria-label="Favourite"
                  className={`ml-0.5 w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors hover:bg-surface-secondary ${
                    currentTrack.isFavourite
                      ? 'text-electric-orange'
                      : 'text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  <span
                    className={`material-symbols-outlined text-title-lg ${
                      currentTrack.isFavourite ? 'material-symbols-filled' : ''
                    }`}
                  >
                    favorite
                  </span>
                </motion.button>
              </div>
            ) : (
              <div className="flex items-center gap-3 w-52 lg:w-64 xl:w-72 min-w-0 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectTab('library')}
                  className="flex items-center gap-3 min-w-0 text-left group"
                >
                  <div className="w-12 h-12 rounded-sm overflow-hidden shrink-0">
                    <ArtworkImage
                      src={STITCH_IMAGES.solarisDrift}
                      alt="Personal Audio Vault"
                      className="w-full h-full object-cover opacity-80"
                    />
                  </div>
                  <div className="min-w-0 flex flex-col">
                    <span className="font-title text-title-md text-on-surface truncate group-hover:text-electric-orange transition-colors">
                      No Track Loaded
                    </span>
                    <span className="font-body text-body-sm text-on-surface-muted truncate">
                      Open Library
                    </span>
                  </div>
                </button>
              </div>
            )}

            <div className="flex-1 max-w-xl flex flex-col items-center gap-1.5">
              <div className="flex items-center gap-5">
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                  onClick={onToggleShuffle}
                  aria-label="Shuffle"
                  className={`transition-colors ${
                    shuffle ? 'text-electric-orange' : 'text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  <span className="material-symbols-outlined text-title-lg">shuffle</span>
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                  onClick={onPrev}
                  disabled={!currentTrack}
                  aria-label="Previous"
                  className="text-on-surface hover:text-electric-orange disabled:opacity-40 transition-colors"
                >
                  <span className="material-symbols-outlined material-symbols-filled text-headline-sm">
                    skip_previous
                  </span>
                </motion.button>
                <motion.button
                  type="button"
                  whileHover={prefersReducedMotion ? undefined : { scale: 1.06 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                  onClick={() => {
                    if (currentTrack) {
                      onTogglePlay();
                    } else {
                      onSelectTab('library');
                    }
                  }}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="w-9 h-9 rounded-full bg-electric-orange text-on-electric-orange flex items-center justify-center hover:opacity-90 transition-opacity"
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={isPlaying ? 'pause' : 'play'}
                      initial={prefersReducedMotion ? false : { scale: 0.6, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={prefersReducedMotion ? undefined : { scale: 0.6, opacity: 0 }}
                      transition={{ duration: 0.12 }}
                      className="material-symbols-outlined material-symbols-filled text-headline-sm"
                    >
                      {isPlaying ? 'pause' : 'play_arrow'}
                    </motion.span>
                  </AnimatePresence>
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                  onClick={onNext}
                  disabled={!currentTrack}
                  aria-label="Next"
                  className="text-on-surface hover:text-electric-orange disabled:opacity-40 transition-colors"
                >
                  <span className="material-symbols-outlined material-symbols-filled text-headline-sm">
                    skip_next
                  </span>
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                  onClick={onCycleRepeat}
                  aria-label="Repeat"
                  className={`transition-colors ${
                    repeat !== 'off'
                      ? 'text-electric-orange'
                      : 'text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  <span className="material-symbols-outlined text-title-lg">
                    {repeat === 'one' ? 'repeat_one' : 'repeat'}
                  </span>
                </motion.button>
              </div>
              <div className="w-full flex items-center gap-3">
                <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                  {formatDuration(currentTrack ? currentTime : 0)}
                </span>
                <div className="relative flex-1 h-3 flex items-center">
                  <div className="w-full h-1 rounded-full bg-surface-secondary overflow-hidden">
                    <div
                      className="h-full bg-electric-orange rounded-full transition-[width] duration-150"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={currentTrack?.duration || 100}
                    disabled={!currentTrack}
                    value={
                      currentTrack
                        ? Math.min(currentTrack.duration, Math.floor(currentTime))
                        : 0
                    }
                    onChange={(e) => onSeek(Number(e.target.value))}
                    aria-label="Seek track position"
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                  />
                </div>
                <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                  {formatDuration(currentTrack?.duration || 0)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 lg:gap-3.5 w-auto lg:w-72 xl:w-80 shrink-0">
              <div className="hidden lg:inline-flex">
                <PillTrackStepper
                  totalTracks={Math.max(1, queue.length)}
                  activeIndex={activeQueueIndex}
                  playbackProgress={progressRatio}
                  palette={palette}
                  onPrev={onPrev}
                  onNext={onNext}
                  onSelectIndex={(idx) => {
                    const target = queue[idx];
                    if (target) onPlayQueueTrack(target);
                  }}
                  size="sm"
                  ariaLabelPrefix="Bottom player"
                />
              </div>
              <button
                type="button"
                onClick={() => onSelectTab('studio')}
                className="px-2 py-0.5 rounded-sm bg-surface-secondary font-mono text-mono-sm text-on-surface-muted hover:text-on-surface transition-colors"
              >
                {currentTrack?.shortFormat || 'PCM'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (currentTrack) onOpenNowPlaying();
                }}
                disabled={!currentTrack}
                aria-label="Queue and Now Playing"
                className="text-on-surface-muted hover:text-on-surface disabled:opacity-40 transition-colors"
              >
                <span className="material-symbols-outlined text-headline-sm">queue_music</span>
              </button>
              <div className="flex items-center gap-2 w-20">
                <button
                  type="button"
                  onClick={() => onVolumeChange(volume > 0 ? 0 : 0.75)}
                  aria-label={volume === 0 ? 'Unmute' : 'Mute'}
                  className="text-on-surface-muted hover:text-on-surface"
                >
                  <span className="material-symbols-outlined text-title-lg">
                    {volume === 0 ? 'volume_off' : volume < 0.4 ? 'volume_down' : 'volume_up'}
                  </span>
                </button>
                <div className="relative flex-1 h-3 flex items-center">
                  <div className="w-full h-1 rounded-full bg-surface-secondary overflow-hidden">
                    <div
                      className="h-full bg-on-surface rounded-full"
                      style={{ width: `${Math.round(volume * 100)}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(volume * 100)}
                    onChange={(e) => onVolumeChange(Number(e.target.value) / 100)}
                    aria-label="Volume"
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  />
                </div>
              </div>
            </div>
          </motion.footer>
        )}
      </AnimatePresence>

      {/* Persistent Mobile Floating Mini-Player + Bottom Navigation */}
      {!isNowPlayingOpen && (
        <div className="md:hidden fixed bottom-0 inset-x-0 z-30 flex flex-col">
          {currentTrack && (
            <AnimatePresence mode="wait">
              {miniDismissed ? (
                <motion.div
                  key="mini-restorer"
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 16 }}
                  className="mx-3 mb-2 flex justify-end"
                >
                  <button
                    type="button"
                    onClick={() => setMiniDismissed(false)}
                    aria-label="Restore mini-player"
                    style={{
                      backgroundColor: palette.softSurface,
                      borderColor: palette.pillTrack,
                    }}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-label-sm font-label text-on-surface shadow-lg"
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: palette.primary }}
                    />
                    <span className="truncate max-w-[140px]">{currentTrack.title}</span>
                    <span className="material-symbols-outlined text-title-md">expand_less</span>
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="mini-player"
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0, y: 24 }}
                  transition={MOTION_SPRINGS.fluid}
                  drag={prefersReducedMotion ? false : 'x'}
                  dragConstraints={{ left: 0, right: 0 }}
                  dragElastic={0.22}
                  onDragEnd={(_, info) => {
                    if (info.offset.x < -60) {
                      onNext();
                    } else if (info.offset.x > 60) {
                      onPrev();
                    }
                  }}
                  className="mx-3 mb-2 rounded-lg bg-surface-secondary border border-outline-subtle/70 overflow-hidden shadow-lg"
                >
                  <div className="h-0.5 w-full bg-surface-elevated">
                    <div
                      className="h-full transition-[width] duration-150"
                      style={{
                        width: `${progressPct}%`,
                        backgroundColor: palette.primary,
                      }}
                    />
                  </div>
                  <div className="px-3 py-2 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={onOpenNowPlaying}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <motion.div
                        layoutId={
                          prefersReducedMotion ? undefined : 'shared-now-playing-artwork-mobile'
                        }
                        className="w-10 h-10 rounded-sm overflow-hidden shrink-0"
                      >
                        <ArtworkImage
                          src={currentTrack.artwork}
                          alt={currentTrack.title}
                          fallbackHue={currentTrack.fallbackHue}
                          className="w-full h-full object-cover"
                        />
                      </motion.div>
                      <div className="min-w-0 flex flex-col">
                        <span className="font-title text-body-md text-on-surface truncate">
                          {currentTrack.title}
                        </span>
                        <span className="font-body text-label-sm text-on-surface-muted truncate">
                          {currentTrack.artist}
                        </span>
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <motion.button
                        type="button"
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                        onClick={onPrev}
                        aria-label="Previous track"
                        className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface"
                      >
                        <span className="material-symbols-outlined text-title-lg">
                          skip_previous
                        </span>
                      </motion.button>
                      <motion.button
                        type="button"
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                        onClick={onTogglePlay}
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                        className="w-9 h-9 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-elevated"
                      >
                        <span className="material-symbols-outlined material-symbols-filled text-headline-md">
                          {isPlaying ? 'pause' : 'play_arrow'}
                        </span>
                      </motion.button>
                      <motion.button
                        type="button"
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                        onClick={onNext}
                        aria-label="Next track"
                        className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface"
                      >
                        <span className="material-symbols-outlined text-headline-sm">skip_next</span>
                      </motion.button>
                      <button
                        type="button"
                        onClick={() => setMiniDismissed(true)}
                        aria-label="Minimize mini-player"
                        className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-muted/70 hover:text-on-surface"
                      >
                        <span className="material-symbols-outlined text-title-md">expand_more</span>
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          )}

          {/* Bottom Navigation Bar with spring active indicator & safe-area inset */}
          <nav
            aria-label="Primary Navigation"
            className="bg-surface-elevated/95 backdrop-blur-md border-t border-outline-subtle/60 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] grid grid-cols-5"
          >
            {MOBILE_NAV.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 py-1 rounded-DEFAULT transition-colors ${
                    active ? 'text-electric-orange' : 'text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId={prefersReducedMotion ? undefined : 'mobile-nav-indicator'}
                      transition={MOTION_SPRINGS.snappy}
                      className="absolute -top-1.5 w-6 h-0.5 rounded-full bg-electric-orange"
                    />
                  )}
                  <SonoraIcon name={item.icon} size={20} active={active} />
                  <span className="font-label text-label-sm leading-tight whitespace-nowrap">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>
      )}
    </>
  );
}
