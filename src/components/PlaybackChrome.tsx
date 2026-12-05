import { TouchEvent, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { formatDuration } from '../data/catalog';
import { NavTab, RepeatMode, Track } from '../types/music';
import { MOTION_EASINGS, MOTION_SPRINGS } from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { ArtworkImage } from './ArtworkImage';
import { SonoraIcon } from './SonoraIcons';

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

export function PlaybackChrome({
  currentTrack,
  queue,
  isPlaying,
  currentTime,
  shuffle,
  repeat,
  volume,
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
  const [isMinimized, setIsMinimized] = useState(false);
  const [showQueuePopover, setShowQueuePopover] = useState(false);
  const touchStartX = useRef<number | null>(null);

  if (isNowPlayingOpen || !currentTrack) {
    return null;
  }

  const progressRatio =
    currentTrack.duration > 0 ? Math.min(1, Math.max(0, currentTime / currentTrack.duration)) : 0;
  const progressPct = progressRatio * 100;

  const handleTouchStart = (e: TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: TouchEvent) => {
    if (touchStartX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) > 48) {
      if (delta < 0) onNext();
      else onPrev();
    }
  };

  return (
    <>
      {/* Up Next Queue Popover / Sheet */}
      <AnimatePresence>
        {showQueuePopover && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowQueuePopover(false)}
              className="fixed inset-0 z-30 bg-black/40 md:bg-transparent"
              aria-hidden="true"
            />
            <motion.div
              role="dialog"
              aria-label="Up Next Queue"
              data-testid="global-player-queue-popover"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: 12, scale: 0.98 }}
              transition={{ duration: 0.18, ease: MOTION_EASINGS.standard }}
              className="fixed bottom-[82px] md:bottom-[92px] right-3 left-3 sm:left-auto sm:right-6 sm:w-80 max-h-[60vh] overflow-y-auto rounded-xl bg-surface-elevated border border-outline-subtle/80 p-4 z-40 shadow-2xl flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-headline text-title-md text-on-surface">
                  Up Next ({queue.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowQueuePopover(false)}
                  aria-label="Close queue"
                  className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary"
                >
                  <span className="material-symbols-outlined text-title-md">close</span>
                </button>
              </div>

              {queue.length === 0 ? (
                <p className="font-body text-body-sm text-on-surface-muted py-3">
                  Your playback queue is empty.
                </p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {queue.map((t) => {
                    const active = t.id === currentTrack.id;
                    return (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => {
                            onPlayQueueTrack(t);
                            setShowQueuePopover(false);
                          }}
                          className={`w-full min-h-[48px] flex items-center gap-3 p-2 rounded-lg text-left transition-colors ${
                            active ? 'bg-surface-secondary' : 'hover:bg-surface-secondary/50'
                          }`}
                        >
                          <ArtworkImage
                            src={t.artwork}
                            alt={t.title}
                            fallbackHue={t.fallbackHue}
                            className="w-9 h-9 rounded-md object-cover shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div
                              className={`font-title text-body-sm truncate ${
                                active ? 'text-electric-orange' : 'text-on-surface'
                              }`}
                            >
                              {t.title}
                            </div>
                            <div className="font-body text-label-sm text-on-surface-muted truncate">
                              {t.artist}
                            </div>
                          </div>
                          <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums shrink-0">
                            {t.duration > 0 ? formatDuration(t.duration) : '—:—'}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ================= DESKTOP & TABLET GLOBAL MUSIC PLAYER (>= md) ================= */}
      <footer
        aria-label="Global music player"
        data-testid="global-music-player-desktop"
        className="hidden md:flex fixed bottom-0 left-0 right-0 z-30 h-20 bg-surface-elevated/96 backdrop-blur-md border-t border-outline-subtle/70 px-4 lg:px-6 items-center gap-4 pb-safe pl-safe pr-safe"
      >
        {/* Left: Artwork + Track Info + Favourite */}
        <div className="flex items-center gap-3 w-[220px] lg:w-[290px] min-w-0 shrink-0">
          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.94 }}
            onClick={onOpenNowPlaying}
            aria-label="Open Now Playing"
            className="w-12 h-12 rounded-md overflow-hidden shrink-0 group relative border border-outline-subtle/40"
          >
            <ArtworkImage
              src={currentTrack.artwork}
              alt={currentTrack.title}
              fallbackHue={currentTrack.fallbackHue}
              className="w-full h-full object-cover"
            />
            <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
              <span className="material-symbols-outlined text-title-md text-white">
                open_in_full
              </span>
            </span>
          </motion.button>

          <button
            type="button"
            onClick={onOpenNowPlaying}
            className="min-w-0 flex-1 text-left"
          >
            <div className="font-title text-body-md text-on-surface truncate hover:text-electric-orange transition-colors">
              {currentTrack.title}
            </div>
            <div className="font-body text-label-md text-on-surface-muted truncate">
              {currentTrack.artist}
            </div>
          </button>

          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.86 }}
            onClick={() => onToggleFavourite(currentTrack.id)}
            aria-label={currentTrack.isFavourite ? 'Remove from favourites' : 'Add to favourites'}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors shrink-0 ${
              currentTrack.isFavourite
                ? 'text-electric-orange'
                : 'text-on-surface-muted hover:text-on-surface'
            }`}
          >
            <SonoraIcon
              name="favourite"
              size={18}
              active={currentTrack.isFavourite}
              filled={currentTrack.isFavourite}
            />
          </motion.button>
        </div>

        {/* Center: Single Unified Transport Controls (Shuffle, Previous, Play/Pause, Next, Repeat) + Progress */}
        <div className="flex-1 min-w-0 max-w-2xl mx-auto flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-3 sm:gap-4">
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
              onClick={onToggleShuffle}
              aria-label="Shuffle"
              aria-pressed={shuffle}
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                shuffle
                  ? 'text-electric-orange bg-electric-orange-soft/60'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">shuffle</span>
            </motion.button>

            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.88 }}
              onClick={onPrev}
              aria-label="Previous track"
              data-testid="player-prev-btn"
              className="w-9 h-9 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-secondary transition-colors"
            >
              <span className="material-symbols-outlined material-symbols-filled text-[24px]">
                skip_previous
              </span>
            </motion.button>

            <motion.button
              type="button"
              whileHover={prefersReducedMotion ? undefined : { scale: 1.04 }}
              whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              data-testid="player-play-btn"
              className="w-10 h-10 rounded-full bg-electric-orange text-on-electric-orange flex items-center justify-center hover:opacity-90 transition-opacity shrink-0"
            >
              <span className="material-symbols-outlined material-symbols-filled text-[24px]">
                {isPlaying ? 'pause' : 'play_arrow'}
              </span>
            </motion.button>

            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.88 }}
              onClick={onNext}
              aria-label="Next track"
              data-testid="player-next-btn"
              className="w-9 h-9 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-secondary transition-colors"
            >
              <span className="material-symbols-outlined material-symbols-filled text-[24px]">
                skip_next
              </span>
            </motion.button>

            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
              onClick={onCycleRepeat}
              aria-label={`Repeat: ${repeat}`}
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                repeat !== 'off'
                  ? 'text-electric-orange bg-electric-orange-soft/60'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">
                {repeat === 'one' ? 'repeat_one' : 'repeat'}
              </span>
            </motion.button>
          </div>

          <div className="w-full flex items-center gap-2.5">
            <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums w-10 text-right shrink-0">
              {formatDuration(currentTime)}
            </span>
            <div className="relative flex-1 h-4 flex items-center group">
              <div className="w-full h-1 rounded-full bg-surface-secondary overflow-hidden">
                <div
                  className="h-full bg-electric-orange rounded-full transition-[width] duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(1, currentTrack.duration)}
                value={Math.min(Math.max(1, currentTrack.duration), Math.floor(currentTime))}
                onChange={(e) => onSeek(Number(e.target.value))}
                aria-label="Seek track position"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </div>
            <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums w-10 shrink-0">
              {currentTrack.duration > 0 ? formatDuration(currentTrack.duration) : '—:—'}
            </span>
          </div>
        </div>

        {/* Right: Studio DSP Quick Link, Queue, Mute & Volume Slider */}
        <div className="flex items-center justify-end gap-2 lg:gap-3 w-[190px] lg:w-[270px] shrink-0">
          <button
            type="button"
            onClick={() => onSelectTab('studio')}
            title="Open Studio Equalizer & DSP"
            className="hidden xl:inline-flex items-center px-2.5 py-1 rounded-full bg-surface-secondary font-mono text-[11px] text-on-surface-muted hover:text-electric-orange transition-colors whitespace-nowrap"
          >
            {currentTrack.shortFormat}
          </button>

          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
            onClick={() => setShowQueuePopover((v) => !v)}
            aria-label="Queue"
            aria-expanded={showQueuePopover}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors shrink-0 ${
              showQueuePopover
                ? 'bg-electric-orange-soft text-electric-orange'
                : 'text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary'
            }`}
          >
            <span className="material-symbols-outlined text-[20px]">queue_music</span>
          </motion.button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onVolumeChange(volume > 0 ? 0 : 0.75)}
              aria-label={volume === 0 ? 'Unmute' : 'Mute'}
              className="w-9 h-9 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary transition-colors shrink-0"
            >
              <span className="material-symbols-outlined text-[20px]">
                {volume === 0 ? 'volume_off' : volume < 0.4 ? 'volume_down' : 'volume_up'}
              </span>
            </button>
            <div className="relative w-16 lg:w-24 h-4 flex items-center">
              <div className="w-full h-1 rounded-full bg-surface-secondary overflow-hidden">
                <div
                  className="h-full bg-on-surface rounded-full transition-[width] duration-100"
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
      </footer>

      {/* ================= MOBILE DOCKED GLOBAL MUSIC PLAYER (< md) ================= */}
      <div
        data-testid="global-music-player-mobile"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 pb-safe pl-safe pr-safe"
      >
        <AnimatePresence mode="wait">
          {isMinimized ? (
            <div className="px-3 pb-3 flex justify-end">
              <motion.div
                key="minimized-pill"
                initial={prefersReducedMotion ? false : { scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={prefersReducedMotion ? undefined : { scale: 0.9, opacity: 0 }}
                transition={MOTION_SPRINGS.snappy}
                className="rounded-full bg-surface-elevated/96 backdrop-blur-md border border-outline-subtle/80 shadow-2xl px-2 py-1.5 flex items-center gap-2"
              >
                <button
                  type="button"
                  onClick={() => setIsMinimized(false)}
                  aria-label="Expand mini-player"
                  className="flex items-center gap-2 min-w-0 pl-1"
                >
                  <ArtworkImage
                    src={currentTrack.artwork}
                    alt={currentTrack.title}
                    fallbackHue={currentTrack.fallbackHue}
                    className="w-8 h-8 rounded-full object-cover shrink-0"
                  />
                  <span className="font-title text-label-md text-on-surface max-w-[130px] truncate">
                    {currentTrack.title}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onTogglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="w-10 h-10 rounded-full bg-electric-orange text-on-electric-orange flex items-center justify-center shrink-0"
                >
                  <span className="material-symbols-outlined material-symbols-filled text-[20px]">
                    {isPlaying ? 'pause' : 'play_arrow'}
                  </span>
                </button>
              </motion.div>
            </div>
          ) : (
            <motion.div
              key="docked-mobile-player"
              initial={prefersReducedMotion ? false : { y: 16, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { y: 16, opacity: 0 }}
              transition={MOTION_SPRINGS.snappy}
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
              className="bg-surface-elevated/96 backdrop-blur-md border-t border-outline-subtle/75 shadow-2xl"
            >
              {/* Top Interactive Hairline Progress Track */}
              <div className="relative h-1 w-full bg-surface-secondary">
                <div
                  className="h-full bg-electric-orange transition-[width] duration-150"
                  style={{ width: `${progressPct}%` }}
                />
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, currentTrack.duration)}
                  value={Math.min(Math.max(1, currentTrack.duration), Math.floor(currentTime))}
                  onChange={(e) => onSeek(Number(e.target.value))}
                  aria-label="Seek track position"
                  className="absolute -top-2 inset-x-0 w-full h-5 opacity-0 cursor-pointer"
                />
              </div>

              <div className="px-2.5 py-2 flex items-center gap-1.5">
                {/* Artwork + Track Metadata (tap to expand Now Playing) */}
                <button
                  type="button"
                  onClick={onOpenNowPlaying}
                  aria-label={`Open Now Playing: ${currentTrack.title}`}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left py-0.5 pl-0.5"
                >
                  <ArtworkImage
                    src={currentTrack.artwork}
                    alt={currentTrack.title}
                    fallbackHue={currentTrack.fallbackHue}
                    className="w-11 h-11 rounded-md object-cover shrink-0 border border-outline-subtle/40"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-title text-body-md text-on-surface truncate leading-tight">
                      {currentTrack.title}
                    </div>
                    <div className="font-body text-label-sm text-on-surface-muted truncate mt-0.5">
                      {currentTrack.artist}
                    </div>
                  </div>
                </button>

                {/* Single Clean Touch-Friendly Transport Controls (>= 44x44px hit targets) */}
                <div className="flex items-center shrink-0">
                  <button
                    type="button"
                    onClick={onPrev}
                    aria-label="Previous track"
                    data-testid="mobile-player-prev-btn"
                    className="w-11 h-11 rounded-full flex items-center justify-center text-on-surface active:bg-surface-secondary"
                  >
                    <span className="material-symbols-outlined material-symbols-filled text-[22px]">
                      skip_previous
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={onTogglePlay}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    data-testid="mobile-player-play-btn"
                    className="w-11 h-11 rounded-full bg-electric-orange text-on-electric-orange flex items-center justify-center active:scale-95 transition-transform shrink-0"
                  >
                    <span className="material-symbols-outlined material-symbols-filled text-[22px]">
                      {isPlaying ? 'pause' : 'play_arrow'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={onNext}
                    aria-label="Next track"
                    data-testid="mobile-player-next-btn"
                    className="w-11 h-11 rounded-full flex items-center justify-center text-on-surface active:bg-surface-secondary"
                  >
                    <span className="material-symbols-outlined material-symbols-filled text-[22px]">
                      skip_next
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowQueuePopover((v) => !v)}
                    aria-label="Up next queue"
                    className={`w-10 h-11 rounded-full flex items-center justify-center ${
                      showQueuePopover ? 'text-electric-orange' : 'text-on-surface-muted'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[20px]">queue_music</span>
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
