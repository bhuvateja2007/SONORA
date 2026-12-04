import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { formatDuration } from '../data/catalog';
import { Track } from '../types/music';
import {
  getPillNavigationTheme,
  MOTION_DURATIONS,
  MOTION_EASINGS,
  MOTION_SPRINGS,
} from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { ArtworkImage } from './ArtworkImage';
import { PillTrackStepper } from './PillTrackStepper';
import { SonoraIcon } from './SonoraIcons';

interface CinematicSongCarouselProps {
  tracks: Track[];
  currentTrack: Track;
  isPlaying: boolean;
  playbackProgress: number; // 0..1
  onSelectAndInspectTrack?: (track: Track) => void;
  onPlayTrack: (track: Track) => void;
  onOpenNowPlaying: () => void;
  onToggleFavourite: (trackId: string) => void;
}

/**
 * SONORA Cinematic Horizontal Song Carousel (Phase 2.1 & 2.2)
 * Adapts the motion characteristics of `shotreel-carousel-flow-1280x720.mp4`:
 * - Rounded cinematic frame with split-screen visual composition
 * - Horizontal scene transitions where the active album artwork card commands focus
 *   while adjacent previous/next tracks sit layered in perspective with controlled scaling
 * - Touch and mouse drag support, keyboard & pill stepper navigation
 * - Selecting/browsing a card updates the focused carousel composition smoothly;
 *   actual audio playback starts when requested or when clicking the Play CTA,
 *   preserving actual track order without interfering with ongoing playback.
 */
export function CinematicSongCarousel({
  tracks,
  currentTrack,
  isPlaying,
  playbackProgress,
  onSelectAndInspectTrack,
  onPlayTrack,
  onOpenNowPlaying,
  onToggleFavourite,
}: CinematicSongCarouselProps) {
  const { prefersReducedMotion, isPageVisible } = useMotionPreferences();

  // Separate focused carousel browse index from active playback so browsing doesn't disrupt track order
  const [focusedIndex, setFocusedIndex] = useState<number>(() => {
    const idx = tracks.findIndex((t) => t.id === currentTrack.id);
    return idx >= 0 ? idx : 0;
  });
  const [direction, setDirection] = useState<1 | -1>(1);
  const [interactionNonce, setInteractionNonce] = useState(0);
  const [isPausedByPointer, setIsPausedByPointer] = useState(false);

  // Sync focused carousel card when currentTrack changes externally (e.g., Next/Prev transport)
  useEffect(() => {
    const idx = tracks.findIndex((t) => t.id === currentTrack.id);
    if (idx >= 0) {
      setFocusedIndex(idx);
    }
  }, [currentTrack.id, tracks]);

  // Independent showcase auto-rotation (does NOT alter audio playback or currentTrack; resets on manual navigation)
  useEffect(() => {
    if (tracks.length <= 1 || prefersReducedMotion || !isPageVisible || isPausedByPointer) {
      return;
    }
    const timerId = window.setInterval(() => {
      setDirection(1);
      setFocusedIndex((prev) => (prev + 1) % tracks.length);
    }, 4200);

    return () => window.clearInterval(timerId);
  }, [tracks.length, prefersReducedMotion, isPageVisible, isPausedByPointer, interactionNonce]);

  if (tracks.length === 0) return null;

  const safeIndex = Math.max(0, Math.min(tracks.length - 1, focusedIndex));
  const focusedTrack = tracks[safeIndex] ?? tracks[0];
  const prevTrack = safeIndex > 0 ? tracks[safeIndex - 1] : tracks[tracks.length - 1];
  const nextTrack = safeIndex < tracks.length - 1 ? tracks[safeIndex + 1] : tracks[0];

  const pillTheme = getPillNavigationTheme(safeIndex);
  const isFocusedPlaying = currentTrack.id === focusedTrack.id && isPlaying;
  const isFocusedCurrent = currentTrack.id === focusedTrack.id;

  const handleStepTo = (targetIndex: number) => {
    const wrapped = (targetIndex + tracks.length) % tracks.length;
    setDirection(targetIndex >= safeIndex ? 1 : -1);
    setFocusedIndex(wrapped);
    setInteractionNonce((n) => n + 1);
    const chosen = tracks[wrapped];
    if (chosen && onSelectAndInspectTrack) {
      onSelectAndInspectTrack(chosen);
    }
  };

  const handlePrevSlide = () => {
    handleStepTo(safeIndex - 1);
  };

  const handleNextSlide = () => {
    handleStepTo(safeIndex + 1);
  };

  return (
    <section
      aria-label="Cinematic Song Showcase Carousel"
      onMouseEnter={() => setIsPausedByPointer(true)}
      onMouseLeave={() => setIsPausedByPointer(false)}
      onFocusCapture={() => setIsPausedByPointer(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsPausedByPointer(false);
        }
      }}
      className="relative rounded-xl bg-surface-elevated border border-outline-subtle/60 overflow-hidden p-4 sm:p-6"
    >
      {/* Dynamic Adaptive Ambient Backdrop inside the Rounded Frame */}
      <motion.div
        aria-hidden="true"
        animate={{ background: pillTheme.ambientGlow }}
        transition={{
          duration: prefersReducedMotion ? 0 : MOTION_DURATIONS.cinematic,
          ease: MOTION_EASINGS.cinematic,
        }}
        className="pointer-events-none absolute inset-0 opacity-90"
      />

      {/* Top Showcase Header + Color-Shifting Pill Stepper */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-2.5">
          <span
            className="w-2 h-2 rounded-full transition-colors duration-300"
            style={{ backgroundColor: pillTheme.activeFillBg }}
          />
          <span className="font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
            Cinematic Showcase • {safeIndex + 1} of {tracks.length}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <PillTrackStepper
            totalTracks={tracks.length}
            activeIndex={safeIndex}
            playbackProgress={isFocusedCurrent ? playbackProgress : 0.35}
            theme={pillTheme}
            wrapNavigation
            onPrev={handlePrevSlide}
            onNext={handleNextSlide}
            onSelectIndex={handleStepTo}
            size="sm"
            ariaLabelPrefix="Cinematic carousel"
          />
        </div>
      </div>

      {/* Split-Screen Visual Composition: Left Layered Artwork Deck | Right Track Editorial & Controls */}
      <motion.div
        drag={prefersReducedMotion ? false : 'x'}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.18}
        onDragEnd={(_, info) => {
          if (info.offset.x < -50) {
            handleNextSlide();
          } else if (info.offset.x > 50) {
            handlePrevSlide();
          }
        }}
        className="relative z-10 grid grid-cols-12 gap-6 items-center cursor-grab active:cursor-grabbing"
      >
        {/* Left Zone: Layered Horizontal Artwork Deck with Adjacent Perspective Cards */}
        <div className="col-span-12 lg:col-span-7 relative h-64 sm:h-72 flex items-center justify-center select-none">
          {/* Previous Adjacent Artwork Card (Left Perspective Layer) */}
          {tracks.length > 1 && (
            <motion.button
              key={`prev-${prevTrack.id}`}
              type="button"
              onClick={handlePrevSlide}
              aria-label={`Focus previous song: ${prevTrack.title}`}
              initial={false}
              animate={
                prefersReducedMotion
                  ? { opacity: 0.45, x: -120, scale: 0.82 }
                  : {
                      opacity: 0.48,
                      x: -135,
                      scale: 0.82,
                      rotateY: 14,
                    }
              }
              whileHover={prefersReducedMotion ? undefined : { opacity: 0.72, scale: 0.85 }}
              transition={MOTION_SPRINGS.artwork}
              className="hidden sm:block absolute w-44 sm:w-52 aspect-square rounded-lg overflow-hidden border border-outline-subtle/50 shadow-xl z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric-orange"
            >
              <ArtworkImage
                src={prevTrack.artwork}
                alt={prevTrack.title}
                fallbackHue={prevTrack.fallbackHue}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-black/40" />
            </motion.button>
          )}

          {/* Active Prominent Center Artwork Card */}
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={`active-${focusedTrack.id}`}
              initial={
                prefersReducedMotion
                  ? false
                  : {
                      opacity: 0,
                      x: direction * 90,
                      scale: 0.88,
                    }
              }
              animate={{
                opacity: 1,
                x: 0,
                scale: 1,
              }}
              exit={
                prefersReducedMotion
                  ? undefined
                  : {
                      opacity: 0,
                      x: direction * -90,
                      scale: 0.88,
                    }
              }
              transition={MOTION_SPRINGS.artwork}
              className="relative z-20 w-56 sm:w-64 aspect-square rounded-xl overflow-hidden border border-white/15 shadow-2xl bg-surface-secondary group"
            >
              <ArtworkImage
                src={focusedTrack.artwork}
                alt={`${focusedTrack.title} album cover`}
                fallbackHue={focusedTrack.fallbackHue}
                className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent flex flex-col justify-end p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-mono-sm text-white/85 tabular-nums">
                    {focusedTrack.shortFormat} • {formatDuration(focusedTrack.duration)}
                  </span>
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlayTrack(focusedTrack);
                    }}
                    aria-label={
                      isFocusedPlaying
                        ? `Pause ${focusedTrack.title}`
                        : `Play ${focusedTrack.title}`
                    }
                    style={{
                      backgroundColor: pillTheme.buttonBg,
                      color: pillTheme.arrowColor,
                    }}
                    className="w-11 h-11 rounded-full flex items-center justify-center shadow-lg hover:opacity-95 transition-[background-color,opacity] duration-300"
                  >
                    <SonoraIcon
                      name={isFocusedPlaying ? 'pause' : 'play'}
                      size={20}
                      filled
                    />
                  </motion.button>
                </div>
              </div>
            </motion.div>
          </AnimatePresence>

          {/* Next Adjacent Artwork Card (Right Perspective Layer) */}
          {tracks.length > 1 && (
            <motion.button
              key={`next-${nextTrack.id}`}
              type="button"
              onClick={handleNextSlide}
              aria-label={`Focus next song: ${nextTrack.title}`}
              initial={false}
              animate={
                prefersReducedMotion
                  ? { opacity: 0.45, x: 120, scale: 0.82 }
                  : {
                      opacity: 0.48,
                      x: 135,
                      scale: 0.82,
                      rotateY: -14,
                    }
              }
              whileHover={prefersReducedMotion ? undefined : { opacity: 0.72, scale: 0.85 }}
              transition={MOTION_SPRINGS.artwork}
              className="hidden sm:block absolute w-44 sm:w-52 aspect-square rounded-lg overflow-hidden border border-outline-subtle/50 shadow-xl z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric-orange"
            >
              <ArtworkImage
                src={nextTrack.artwork}
                alt={nextTrack.title}
                fallbackHue={nextTrack.fallbackHue}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-black/40" />
            </motion.button>
          )}
        </div>

        {/* Right Zone: Split-Screen Editorial Details & Playback Controls */}
        <div className="col-span-12 lg:col-span-5 flex flex-col justify-between gap-5">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`details-${focusedTrack.id}`}
              initial={
                prefersReducedMotion
                  ? false
                  : { opacity: 0, x: direction * 20 }
              }
              animate={{ opacity: 1, x: 0 }}
              exit={
                prefersReducedMotion
                  ? undefined
                  : { opacity: 0, x: direction * -20 }
              }
              transition={{
                duration: MOTION_DURATIONS.standard,
                ease: MOTION_EASINGS.standard,
              }}
              className="flex flex-col gap-2.5"
            >
              <div className="flex items-center gap-2 text-mono-sm font-mono text-on-surface-muted">
                <span>{focusedTrack.source}</span>
                <span aria-hidden="true">·</span>
                <span>{focusedTrack.format}</span>
                <span aria-hidden="true">·</span>
                <span>{focusedTrack.year}</span>
              </div>

              <h2 className="font-display text-headline-md sm:text-headline-lg text-on-surface text-balance">
                {focusedTrack.title}
              </h2>

              <p className="font-body text-body-lg text-on-surface-muted">
                {focusedTrack.artist} — <span className="text-on-surface">{focusedTrack.album}</span>
              </p>

              {focusedTrack.lyrics[0] && (
                <p className="font-body text-body-sm text-on-surface-muted/80 italic pt-1 line-clamp-2">
                  &ldquo;{focusedTrack.lyrics[0].text}&rdquo;
                </p>
              )}
            </motion.div>
          </AnimatePresence>

          {/* Action Strip */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <motion.button
              type="button"
              whileHover={prefersReducedMotion ? undefined : { scale: 1.02 }}
              whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
              onClick={() => onPlayTrack(focusedTrack)}
              style={{
                backgroundColor: pillTheme.buttonBg,
                color: pillTheme.arrowColor,
              }}
              className="inline-flex items-center gap-2.5 px-5 py-2.5 rounded-full font-label text-label-lg shadow-md hover:opacity-95 transition-[background-color,opacity] duration-300 whitespace-nowrap shrink-0"
            >
              <SonoraIcon name={isFocusedPlaying ? 'pause' : 'play'} size={18} filled />
              <span>
                {isFocusedPlaying
                  ? 'Pause Master'
                  : isFocusedCurrent
                    ? 'Resume Master'
                    : 'Play Lossless'}
              </span>
            </motion.button>

            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
              onClick={() => {
                if (focusedTrack.id !== currentTrack.id) {
                  onPlayTrack(focusedTrack);
                }
                onOpenNowPlaying();
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-surface-secondary text-on-surface font-label text-label-md hover:bg-surface-secondary/80 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Open Stage</span>
            </motion.button>

            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.88 }}
              onClick={() => onToggleFavourite(focusedTrack.id)}
              aria-label={
                focusedTrack.isFavourite
                  ? `Remove ${focusedTrack.title} from favourites`
                  : `Add ${focusedTrack.title} to favourites`
              }
              className={`w-10 h-10 rounded-full bg-surface-secondary flex items-center justify-center transition-colors ${
                focusedTrack.isFavourite
                  ? 'text-electric-orange'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
            >
              <SonoraIcon
                name="favourite"
                size={18}
                active={focusedTrack.isFavourite}
                filled={focusedTrack.isFavourite}
              />
            </motion.button>
          </div>

          {/* Horizontal Thumbnail Strip for Direct Track Selection */}
          <div className="flex items-center gap-2 overflow-x-auto pt-2 pb-1">
            {tracks.slice(0, 7).map((item, idx) => {
              const isFocused = idx === safeIndex;
              return (
                <motion.button
                  key={item.id}
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.94 }}
                  onClick={() => handleStepTo(idx)}
                  aria-label={`Select ${item.title} in showcase`}
                  aria-current={isFocused ? 'true' : undefined}
                  style={
                    isFocused
                      ? { borderColor: pillTheme.activeFillBg }
                      : { borderColor: 'transparent' }
                  }
                  className={`relative w-11 h-11 rounded-md overflow-hidden shrink-0 border transition-all duration-200 ${
                    isFocused ? 'scale-105 opacity-100' : 'opacity-55 hover:opacity-85'
                  }`}
                >
                  <ArtworkImage
                    src={item.artwork}
                    alt={item.title}
                    fallbackHue={item.fallbackHue}
                    className="w-full h-full object-cover"
                  />
                </motion.button>
              );
            })}
          </div>
        </div>
      </motion.div>
    </section>
  );
}
