import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { formatDuration, OUTPUT_DEVICES } from '../data/catalog';
import { OutputDevice, RepeatMode, Track } from '../types/music';
import {
  getTrackAccentPalette,
  MOTION_DURATIONS,
  MOTION_EASINGS,
  MOTION_SPRINGS,
} from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { ArtworkImage } from './ArtworkImage';
import { AudioReactiveCanvas } from './AudioReactiveCanvas';
import { PillTrackStepper } from './PillTrackStepper';

interface NowPlayingViewProps {
  track: Track;
  queue: Track[];
  isPlaying: boolean;
  currentTime: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  spatialOn: boolean;
  selectedOutput: OutputDevice;
  onMinimize: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleFavourite: (trackId: string) => void;
  onToggleOffline: (trackId: string) => void;
  onToggleSpatial: () => void;
  onVolumeChange: (vol: number) => void;
  onSelectOutput: (device: OutputDevice) => void;
  onPlayQueueTrack: (track: Track) => void;
  onClearQueue: () => void;
  onOpenStudio: () => void;
  onEditTrackArtwork?: (track: Track) => void;
}

export function NowPlayingView({
  track,
  queue,
  isPlaying,
  currentTime,
  shuffle,
  repeat,
  volume,
  spatialOn,
  selectedOutput,
  onMinimize,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onToggleFavourite,
  onToggleOffline,
  onToggleSpatial,
  onVolumeChange,
  onSelectOutput,
  onPlayQueueTrack,
  onClearQueue,
  onOpenStudio,
  onEditTrackArtwork,
}: NowPlayingViewProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  const [showLyrics, setShowLyrics] = useState(false);
  const [showOutputPicker, setShowOutputPicker] = useState(false);
  const [showMobileQueue, setShowMobileQueue] = useState(false);
  const [showMoreSheet, setShowMoreSheet] = useState(false);
  const [direction, setDirection] = useState<1 | -1>(1);

  const progressRatio =
    track.duration > 0 ? Math.min(1, Math.max(0, currentTime / track.duration)) : 0;
  const progressPct = progressRatio * 100;
  const remaining = Math.max(0, track.duration - currentTime);

  const activeLyricIndex = track.lyrics.reduce((acc, line, idx) => {
    return currentTime >= line.time ? idx : acc;
  }, 0);

  const upNextTracks = queue.filter((t) => t.id !== track.id);
  const palette = getTrackAccentPalette(track);
  const activeQueueIndex = Math.max(
    0,
    queue.findIndex((t) => t.id === track.id)
  );

  const handleDirectionalPrev = () => {
    setDirection(-1);
    onPrev();
  };

  const handleDirectionalNext = () => {
    setDirection(1);
    onNext();
  };

  return (
    <>
      {/* ================= DESKTOP NOW PLAYING (>= md) ================= */}
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={prefersReducedMotion ? undefined : { opacity: 0 }}
        transition={{ duration: MOTION_DURATIONS.standard, ease: MOTION_EASINGS.standard }}
        className="relative hidden md:flex flex-1 min-h-screen bg-surface overflow-hidden"
      >
        {/* Dynamic Ambient Background Color Adaptation */}
        <motion.div
          aria-hidden="true"
          animate={{ background: palette.ambientGlow }}
          transition={{
            duration: prefersReducedMotion ? 0 : MOTION_DURATIONS.cinematic,
            ease: MOTION_EASINGS.cinematic,
          }}
          className="pointer-events-none absolute inset-0 opacity-90"
        />

        {/* Center Immersive Playback Stage */}
        <main className="relative z-10 flex-1 min-w-0 px-10 py-8 flex flex-col justify-between">
          <header className="flex items-center justify-between gap-4">
            <motion.button
              type="button"
              whileHover={prefersReducedMotion ? undefined : { scale: 1.03 }}
              whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
              onClick={onMinimize}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-surface-elevated text-on-surface-muted hover:text-on-surface font-label text-label-md transition-colors duration-100"
            >
              <span className="material-symbols-outlined text-title-lg">keyboard_arrow_down</span>
              <span>Minimize</span>
            </motion.button>

            <div className="flex items-center gap-3">
              <PillTrackStepper
                totalTracks={queue.length}
                activeIndex={activeQueueIndex}
                playbackProgress={progressRatio}
                palette={palette}
                onPrev={handleDirectionalPrev}
                onNext={handleDirectionalNext}
                onSelectIndex={(idx) => {
                  const target = queue[idx];
                  if (target) onPlayQueueTrack(target);
                }}
                size="sm"
                ariaLabelPrefix="Now playing queue"
              />
              <span className="px-3 py-1.5 rounded-full bg-surface-elevated font-mono text-mono-sm text-on-surface-muted tabular-nums">
                {track.source} • {track.format}
              </span>
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                onClick={onToggleSpatial}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-label text-label-sm transition-colors duration-100 ${
                  spatialOn
                    ? 'bg-electric-orange-soft text-on-electric-orange-soft'
                    : 'bg-surface-elevated text-on-surface-muted hover:text-on-surface'
                }`}
              >
                <span
                  className={`material-symbols-outlined text-title-md ${
                    spatialOn ? 'text-electric-orange' : ''
                  }`}
                >
                  graphic_eq
                </span>
                <span>Studio: Spatial {spatialOn ? 'On' : 'Off'}</span>
              </motion.button>
            </div>
          </header>

          {/* Artwork & Controls */}
          <div className="max-w-lg w-full mx-auto flex flex-col gap-6 my-auto py-4">
            <AnimatePresence mode="wait" initial={false}>
              {showLyrics ? (
                <motion.div
                  key="lyrics-panel"
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 12, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0, y: -10, scale: 0.98 }}
                  transition={{ duration: MOTION_DURATIONS.standard, ease: MOTION_EASINGS.standard }}
                  className="w-full aspect-square max-w-sm mx-auto rounded-xl bg-surface-elevated/95 border border-outline-subtle/60 p-6 flex flex-col gap-4 overflow-y-auto"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                      Synchronized Lyrics
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowLyrics(false)}
                      className="font-label text-label-sm text-on-surface-muted hover:text-on-surface"
                    >
                      Artwork
                    </button>
                  </div>
                  <div className="flex flex-col gap-3 my-auto">
                    {track.lyrics.map((line, idx) => {
                      const active = idx === activeLyricIndex;
                      return (
                        <motion.button
                          key={`${line.time}-${idx}`}
                          type="button"
                          onClick={() => onSeek(line.time)}
                          animate={{
                            scale: active && !prefersReducedMotion ? 1.02 : 1,
                            x: active && !prefersReducedMotion ? 4 : 0,
                          }}
                          transition={MOTION_SPRINGS.snappy}
                          className={`text-left font-headline text-title-lg transition-colors duration-150 ${
                            active
                              ? 'text-on-surface'
                              : 'text-on-surface-muted/55 hover:text-on-surface-muted'
                          }`}
                        >
                          {line.text}
                        </motion.button>
                      );
                    })}
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key={`artwork-${track.id}`}
                  layoutId={prefersReducedMotion ? undefined : 'shared-now-playing-artwork-desktop'}
                  initial={
                    prefersReducedMotion
                      ? false
                      : { opacity: 0, x: direction * 24, scale: 0.95 }
                  }
                  animate={{
                    opacity: 1,
                    x: 0,
                    scale: isPlaying ? 1 : 0.97,
                  }}
                  exit={
                    prefersReducedMotion
                      ? undefined
                      : { opacity: 0, x: direction * -24, scale: 0.95 }
                  }
                  transition={MOTION_SPRINGS.artwork}
                  className="w-full aspect-square max-w-sm mx-auto rounded-xl overflow-hidden bg-surface-elevated shadow-2xl"
                >
                  <ArtworkImage
                    src={track.artwork}
                    alt={`${track.title} album artwork`}
                    fallbackHue={track.fallbackHue}
                    className="w-full h-full object-cover"
                  />
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={track.id}
                    initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                  >
                    <h1 className="font-headline text-headline-lg text-on-surface truncate">
                      {track.title}
                    </h1>
                    <p className="font-body text-body-lg text-on-surface-muted truncate mt-0.5">
                      {track.artist} — {track.album}
                      {track.year !== null ? ` (${track.year})` : ''}
                    </p>
                  </motion.div>
                </AnimatePresence>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onEditTrackArtwork && (
                  <motion.button
                    type="button"
                    data-testid="now-playing-edit-artwork"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                    onClick={() => onEditTrackArtwork(track)}
                    aria-label="Edit Artwork"
                    title="Customize song cover artwork"
                    className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                      track.hasCustomArtwork
                        ? 'bg-electric-orange-soft text-electric-orange'
                        : 'bg-surface-elevated text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    <span className="material-symbols-outlined text-headline-sm">image</span>
                  </motion.button>
                )}
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                  onClick={() => setShowLyrics((v) => !v)}
                  aria-label="Lyrics"
                  aria-pressed={showLyrics}
                  className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                    showLyrics
                      ? 'bg-electric-orange-soft text-electric-orange'
                      : 'bg-surface-elevated text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  <span className="material-symbols-outlined text-headline-sm">lyrics</span>
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.85 }}
                  animate={
                    track.isFavourite && !prefersReducedMotion
                      ? { scale: [1, 1.24, 1] }
                      : { scale: 1 }
                  }
                  transition={{ duration: 0.26 }}
                  onClick={() => onToggleFavourite(track.id)}
                  aria-label={track.isFavourite ? 'Favourited' : 'Add to favourites'}
                  className={`w-10 h-10 rounded-full bg-surface-elevated flex items-center justify-center transition-colors ${
                    track.isFavourite
                      ? 'text-electric-orange'
                      : 'text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  <span
                    className={`material-symbols-outlined text-headline-sm ${
                      track.isFavourite ? 'material-symbols-filled' : ''
                    }`}
                  >
                    favorite
                  </span>
                </motion.button>
              </div>
            </div>

            {/* Live Audio-Reactive Waveform & Interactive Scrubber */}
            <div className="flex flex-col gap-2">
              <AudioReactiveCanvas
                isPlaying={isPlaying}
                accentColor={palette.primary}
                mode="dual"
                height={34}
                className="rounded-md bg-surface-elevated/50 px-2 py-1"
              />
              <div className="relative w-full h-4 flex items-center group">
                <div className="relative w-full h-1.5 rounded-full bg-surface-secondary">
                  <div
                    className="h-full rounded-full bg-electric-orange relative transition-[width] duration-150"
                    style={{ width: `${progressPct}%` }}
                  >
                    <span className="w-3.5 h-3.5 rounded-full bg-electric-orange absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 transition-transform group-hover:scale-125" />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={track.duration}
                  value={Math.min(track.duration, Math.floor(currentTime))}
                  onChange={(e) => onSeek(Number(e.target.value))}
                  aria-label="Seek track position"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                  {formatDuration(currentTime)}
                </span>
                <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                  {formatDuration(track.duration)}
                </span>
              </div>
            </div>

            {/* Transport */}
            <div className="flex items-center justify-between">
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                onClick={onToggleShuffle}
                aria-label="Shuffle"
                aria-pressed={shuffle}
                className={`w-10 h-10 rounded-full hover:bg-surface-elevated flex items-center justify-center transition-colors ${
                  shuffle ? 'text-electric-orange' : 'text-on-surface-muted hover:text-on-surface'
                }`}
              >
                <span className="material-symbols-outlined text-headline-sm">shuffle</span>
              </motion.button>
              <div className="flex items-center gap-6">
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.88, x: -2 }}
                  onClick={handleDirectionalPrev}
                  aria-label="Previous"
                  className="w-11 h-11 rounded-full text-on-surface hover:bg-surface-elevated flex items-center justify-center transition-colors"
                >
                  <span className="material-symbols-outlined material-symbols-filled text-headline-lg">
                    skip_previous
                  </span>
                </motion.button>
                <motion.button
                  type="button"
                  whileHover={prefersReducedMotion ? undefined : { scale: 1.05 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                  onClick={onTogglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="w-14 h-14 rounded-full bg-electric-orange text-on-electric-orange flex items-center justify-center hover:opacity-90 transition-opacity"
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={isPlaying ? 'pause' : 'play'}
                      initial={prefersReducedMotion ? false : { scale: 0.65, rotate: -15, opacity: 0 }}
                      animate={{ scale: 1, rotate: 0, opacity: 1 }}
                      exit={prefersReducedMotion ? undefined : { scale: 0.65, rotate: 15, opacity: 0 }}
                      transition={{ duration: 0.14 }}
                      className="material-symbols-outlined material-symbols-filled text-headline-lg"
                    >
                      {isPlaying ? 'pause' : 'play_arrow'}
                    </motion.span>
                  </AnimatePresence>
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.88, x: 2 }}
                  onClick={handleDirectionalNext}
                  aria-label="Next"
                  className="w-11 h-11 rounded-full text-on-surface hover:bg-surface-elevated flex items-center justify-center transition-colors"
                >
                  <span className="material-symbols-outlined material-symbols-filled text-headline-lg">
                    skip_next
                  </span>
                </motion.button>
              </div>
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                onClick={onCycleRepeat}
                aria-label={`Repeat: ${repeat}`}
                className={`w-10 h-10 rounded-full hover:bg-surface-elevated flex items-center justify-center transition-colors ${
                  repeat !== 'off'
                    ? 'text-electric-orange'
                    : 'text-on-surface-muted hover:text-on-surface'
                }`}
              >
                <span className="material-symbols-outlined text-headline-sm">
                  {repeat === 'one' ? 'repeat_one' : 'repeat'}
                </span>
              </motion.button>
            </div>
          </div>

          {/* Bottom Output & Volume Bar */}
          <footer className="flex items-center justify-between gap-6 relative">
            <div className="relative">
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                onClick={() => setShowOutputPicker((v) => !v)}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-surface-elevated text-on-surface font-label text-label-md hover:bg-surface-secondary transition-colors"
              >
                <span className="material-symbols-outlined text-title-lg text-electric-orange">
                  {selectedOutput.icon}
                </span>
                <span>{selectedOutput.desktopName}</span>
              </motion.button>

              <AnimatePresence>
                {showOutputPicker && (
                  <motion.div
                    initial={prefersReducedMotion ? false : { opacity: 0, y: 8, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={prefersReducedMotion ? undefined : { opacity: 0, y: 8, scale: 0.96 }}
                    transition={{ duration: 0.16, ease: MOTION_EASINGS.standard }}
                    className="absolute bottom-12 left-0 w-72 rounded-lg bg-surface-elevated border border-outline-subtle p-2 flex flex-col gap-1 z-30 shadow-xl"
                  >
                    <span className="px-2.5 py-1 font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
                      Audio Output
                    </span>
                    {OUTPUT_DEVICES.map((device) => (
                      <button
                        key={device.id}
                        type="button"
                        onClick={() => {
                          onSelectOutput(device);
                          setShowOutputPicker(false);
                        }}
                        className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-DEFAULT text-left transition-colors ${
                          selectedOutput.id === device.id
                            ? 'bg-surface-secondary text-electric-orange'
                            : 'text-on-surface hover:bg-surface-secondary/60'
                        }`}
                      >
                        <span className="material-symbols-outlined text-title-lg">
                          {device.icon}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="font-label text-label-md truncate">
                            {device.desktopName}
                          </div>
                          <div className="font-mono text-mono-sm text-on-surface-muted truncate">
                            {device.detail}
                          </div>
                        </div>
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="flex items-center gap-3 w-48">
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
              <div className="relative flex-1 h-4 flex items-center">
                <div className="w-full h-1.5 rounded-full bg-surface-secondary overflow-hidden">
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
          </footer>
        </main>

        {/* Persistent Right-Side Queue Panel */}
        <aside className="relative z-10 w-80 shrink-0 min-h-screen bg-surface-elevated border-l border-outline-subtle/60 p-5 flex flex-col gap-5 sticky top-0 h-screen overflow-y-auto">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-title-lg text-on-surface">Up Next</h2>
            <button
              type="button"
              onClick={onClearQueue}
              className="font-label text-label-md text-on-surface-muted hover:text-on-surface"
            >
              Clear
            </button>
          </div>

          {/* Now Playing Highlight */}
          <div className="flex flex-col gap-2">
            <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
              Now Playing
            </span>
            <motion.div
              layout={!prefersReducedMotion}
              className="p-2.5 rounded-md bg-surface-secondary flex items-center gap-3"
            >
              <ArtworkImage
                src={track.artwork}
                alt={track.title}
                fallbackHue={track.fallbackHue}
                className="w-10 h-10 rounded-sm object-cover shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="font-title text-body-md text-electric-orange truncate">
                  {track.title}
                </div>
                <div className="font-body text-label-sm text-on-surface-muted truncate">
                  {track.artist} • {track.source === 'Google Drive' ? 'Drive' : 'Local'}
                </div>
              </div>
              <span className="material-symbols-outlined text-title-lg text-electric-orange">
                equalizer
              </span>
            </motion.div>
          </div>

          {/* Queue List */}
          <div className="flex flex-col gap-2 flex-1">
            <span className="font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
              Next in Queue
            </span>
            {upNextTracks.length === 0 ? (
              <p className="text-body-sm text-on-surface-muted py-4">
                Queue cleared. Select any track from Library or Home to add to queue.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {upNextTracks.map((item) => (
                  <motion.li key={item.id} layout={!prefersReducedMotion}>
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
                      onClick={() => onPlayQueueTrack(item)}
                      className="w-full p-2 rounded-md hover:bg-surface-secondary/60 flex items-center gap-3 text-left transition-colors duration-100"
                    >
                      <ArtworkImage
                        src={item.artwork}
                        alt={item.title}
                        fallbackHue={item.fallbackHue}
                        className="w-10 h-10 rounded-sm object-cover shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-title text-body-md text-on-surface truncate">
                          {item.title}
                        </div>
                        <div className="font-body text-label-sm text-on-surface-muted truncate">
                          {item.artist} • {item.source === 'Google Drive' ? 'Drive' : 'Local'}
                        </div>
                      </div>
                      <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                        {formatDuration(item.duration)}
                      </span>
                    </motion.button>
                  </motion.li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </motion.div>

      {/* ================= MOBILE NOW PLAYING (< md) ================= */}
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, y: 36 }}
        animate={{ opacity: 1, y: 0 }}
        exit={prefersReducedMotion ? undefined : { opacity: 0, y: 36 }}
        transition={MOTION_SPRINGS.fluid}
        className="md:hidden fixed inset-0 z-50 bg-surface flex flex-col justify-between px-6 py-6 overflow-y-auto"
      >
        {/* Dynamic Ambient Glow */}
        <motion.div
          aria-hidden="true"
          animate={{ background: palette.ambientGlow }}
          transition={{
            duration: prefersReducedMotion ? 0 : MOTION_DURATIONS.cinematic,
            ease: MOTION_EASINGS.cinematic,
          }}
          className="pointer-events-none absolute inset-0 opacity-85"
        />

        {/* Top Collapse & Audio Quality Bar */}
        <header className="relative z-10 flex items-center justify-between gap-3">
          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
            onClick={onMinimize}
            aria-label="Collapse to mini-player"
            className="w-10 h-10 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated transition-colors duration-100"
          >
            <span className="material-symbols-outlined text-headline-md">keyboard_arrow_down</span>
          </motion.button>

          <div className="flex flex-col items-center">
            <span className="font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
              {track.source}
            </span>
            <span className="font-mono text-mono-sm text-on-surface tabular-nums">
              {track.format}
            </span>
          </div>

          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
            onClick={() => setShowMoreSheet(true)}
            aria-label="More track options"
            className="w-10 h-10 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated transition-colors duration-100"
          >
            <span className="material-symbols-outlined text-headline-sm">more_horiz</span>
          </motion.button>
        </header>

        {/* Primary Album Artwork Focal Point */}
        <main className="relative z-10 flex flex-col gap-6 my-auto py-4">
          <AnimatePresence mode="wait" initial={false}>
            {showLyrics ? (
              <motion.div
                key="mobile-lyrics"
                initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, scale: 0.97 }}
                className="w-full aspect-square rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 flex flex-col gap-3 overflow-y-auto"
              >
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                    Lyrics
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowLyrics(false)}
                    className="font-label text-label-sm text-on-surface-muted"
                  >
                    Close
                  </button>
                </div>
                <div className="flex flex-col gap-3 my-auto">
                  {track.lyrics.map((line, idx) => (
                    <button
                      key={`${line.time}-${idx}`}
                      type="button"
                      onClick={() => onSeek(line.time)}
                      className={`text-left font-headline text-title-md transition-colors ${
                        idx === activeLyricIndex ? 'text-on-surface' : 'text-on-surface-muted/60'
                      }`}
                    >
                      {line.text}
                    </button>
                  ))}
                </div>
              </motion.div>
            ) : (
              <motion.div
                key={`mobile-artwork-${track.id}`}
                layoutId={prefersReducedMotion ? undefined : 'shared-now-playing-artwork-mobile'}
                initial={prefersReducedMotion ? false : { opacity: 0, x: direction * 20 }}
                animate={{ opacity: 1, x: 0, scale: isPlaying ? 1 : 0.96 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, x: direction * -20 }}
                transition={MOTION_SPRINGS.artwork}
                className="w-full aspect-square rounded-xl overflow-hidden bg-surface-elevated shadow-2xl"
              >
                <ArtworkImage
                  src={track.artwork}
                  alt={`${track.title} album artwork`}
                  fallbackHue={track.fallbackHue}
                  className="w-full h-full object-cover"
                />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Reference Pill Stepper on Mobile Stage */}
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 flex flex-col gap-1">
              <h1 className="font-headline text-headline-md text-on-surface truncate">
                {track.title}
              </h1>
              <p className="font-body text-body-lg text-on-surface-muted truncate">
                {track.artist} — {track.album}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <PillTrackStepper
                totalTracks={queue.length}
                activeIndex={activeQueueIndex}
                playbackProgress={progressRatio}
                palette={palette}
                onPrev={handleDirectionalPrev}
                onNext={handleDirectionalNext}
                size="sm"
                ariaLabelPrefix="Track"
              />
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.85 }}
                onClick={() => onToggleFavourite(track.id)}
                aria-label={track.isFavourite ? 'Remove from favourites' : 'Add to favourites'}
                className={`w-11 h-11 rounded-full flex items-center justify-center hover:bg-surface-elevated shrink-0 ${
                  track.isFavourite ? 'text-electric-orange' : 'text-on-surface-muted'
                }`}
              >
                <span
                  className={`material-symbols-outlined text-headline-md ${
                    track.isFavourite ? 'material-symbols-filled' : ''
                  }`}
                >
                  favorite
                </span>
              </motion.button>
            </div>
          </div>

          {/* Progress Scrubber + Audio Waveform */}
          <div className="flex flex-col gap-2">
            <AudioReactiveCanvas
              isPlaying={isPlaying}
              accentColor={palette.primary}
              mode="waveform"
              height={28}
              className="rounded bg-surface-elevated/40 px-1"
            />
            <div className="relative w-full h-5 flex items-center">
              <div className="relative w-full h-1.5 rounded-full bg-surface-secondary">
                <div
                  className="h-full rounded-full bg-electric-orange relative"
                  style={{ width: `${progressPct}%` }}
                >
                  <span className="w-3.5 h-3.5 rounded-full bg-electric-orange absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2" />
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={track.duration}
                value={Math.min(track.duration, Math.floor(currentTime))}
                onChange={(e) => onSeek(Number(e.target.value))}
                aria-label="Seek track position"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                {formatDuration(currentTime)}
              </span>
              <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                -{formatDuration(remaining)}
              </span>
            </div>
          </div>

          {/* Primary Transport Controls */}
          <div className="flex items-center justify-between px-2">
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
              onClick={onToggleShuffle}
              aria-label="Shuffle"
              className={`w-11 h-11 rounded-full flex items-center justify-center hover:bg-surface-elevated ${
                shuffle ? 'text-electric-orange' : 'text-on-surface-muted'
              }`}
            >
              <span className="material-symbols-outlined text-headline-sm">shuffle</span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.88 }}
              onClick={handleDirectionalPrev}
              aria-label="Previous track"
              className="w-12 h-12 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-elevated"
            >
              <span className="material-symbols-outlined material-symbols-filled text-headline-lg">
                skip_previous
              </span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause track' : 'Play track'}
              className="w-16 h-16 rounded-full bg-electric-orange text-on-electric-orange flex items-center justify-center hover:opacity-90 transition-opacity"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={isPlaying ? 'pause' : 'play'}
                  initial={prefersReducedMotion ? false : { scale: 0.65, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={prefersReducedMotion ? undefined : { scale: 0.65, opacity: 0 }}
                  transition={{ duration: 0.14 }}
                  className="material-symbols-outlined material-symbols-filled text-display-lg"
                >
                  {isPlaying ? 'pause' : 'play_arrow'}
                </motion.span>
              </AnimatePresence>
            </motion.button>
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.88 }}
              onClick={handleDirectionalNext}
              aria-label="Next track"
              className="w-12 h-12 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-elevated"
            >
              <span className="material-symbols-outlined material-symbols-filled text-headline-lg">
                skip_next
              </span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
              onClick={onCycleRepeat}
              aria-label="Repeat"
              className={`w-11 h-11 rounded-full flex items-center justify-center hover:bg-surface-elevated ${
                repeat !== 'off' ? 'text-electric-orange' : 'text-on-surface-muted'
              }`}
            >
              <span className="material-symbols-outlined text-headline-sm">
                {repeat === 'one' ? 'repeat_one' : 'repeat'}
              </span>
            </motion.button>
          </div>
        </main>

        {/* Bottom Utility Controls: Lyrics, Output, Queue */}
        <footer className="relative z-10 pt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowLyrics((v) => !v)}
            aria-label="Lyrics"
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-full ${
              showLyrics
                ? 'bg-electric-orange-soft text-electric-orange'
                : 'text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated'
            }`}
          >
            <span className="material-symbols-outlined text-title-lg">lyrics</span>
            <span className="font-label text-label-md">Lyrics</span>
          </button>

          <button
            type="button"
            onClick={() => setShowOutputPicker(true)}
            aria-label={`Audio output: ${selectedOutput.name}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-surface-elevated text-on-surface"
          >
            <span className="material-symbols-outlined text-title-lg text-electric-orange">
              {selectedOutput.icon}
            </span>
            <span className="font-label text-label-md">{selectedOutput.name}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowMobileQueue(true)}
            aria-label="Open Queue"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated"
          >
            <span className="material-symbols-outlined text-title-lg">queue_music</span>
            <span className="font-label text-label-md">Queue</span>
          </button>
        </footer>

        {/* Mobile Queue Bottom Sheet */}
        <AnimatePresence>
          {showMobileQueue && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/70 flex flex-col justify-end"
            >
              <motion.div
                initial={prefersReducedMotion ? false : { y: 120 }}
                animate={{ y: 0 }}
                exit={prefersReducedMotion ? undefined : { y: 120 }}
                transition={MOTION_SPRINGS.fluid}
                className="bg-surface-elevated rounded-t-xl border-t border-outline-subtle p-5 max-h-[75vh] flex flex-col gap-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-headline text-title-lg text-on-surface">Up Next</h2>
                  <button
                    type="button"
                    onClick={() => setShowMobileQueue(false)}
                    className="font-label text-label-md text-electric-orange"
                  >
                    Done
                  </button>
                </div>
                <ul className="flex flex-col gap-1 overflow-y-auto">
                  {upNextTracks.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onPlayQueueTrack(item);
                          setShowMobileQueue(false);
                        }}
                        className="w-full p-2 rounded-md hover:bg-surface-secondary flex items-center gap-3 text-left"
                      >
                        <ArtworkImage
                          src={item.artwork}
                          alt={item.title}
                          fallbackHue={item.fallbackHue}
                          className="w-10 h-10 rounded-sm object-cover shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-title text-body-md text-on-surface truncate">
                            {item.title}
                          </div>
                          <div className="font-body text-label-sm text-on-surface-muted truncate">
                            {item.artist} • {item.source}
                          </div>
                        </div>
                        <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                          {formatDuration(item.duration)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Mobile Output Device Sheet */}
        <AnimatePresence>
          {showOutputPicker && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/70 flex flex-col justify-end"
            >
              <motion.div
                initial={prefersReducedMotion ? false : { y: 120 }}
                animate={{ y: 0 }}
                exit={prefersReducedMotion ? undefined : { y: 120 }}
                transition={MOTION_SPRINGS.fluid}
                className="bg-surface-elevated rounded-t-xl border-t border-outline-subtle p-5 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-headline text-title-lg text-on-surface">Audio Output</h2>
                  <button
                    type="button"
                    onClick={() => setShowOutputPicker(false)}
                    className="font-label text-label-md text-electric-orange"
                  >
                    Done
                  </button>
                </div>
                {OUTPUT_DEVICES.map((device) => (
                  <button
                    key={device.id}
                    type="button"
                    onClick={() => {
                      onSelectOutput(device);
                      setShowOutputPicker(false);
                    }}
                    className={`w-full flex items-center gap-3 p-3 rounded-lg text-left ${
                      selectedOutput.id === device.id
                        ? 'bg-surface-secondary text-electric-orange'
                        : 'text-on-surface hover:bg-surface-secondary/60'
                    }`}
                  >
                    <span className="material-symbols-outlined text-headline-sm">{device.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="font-title text-body-md">{device.name}</div>
                      <div className="font-mono text-mono-sm text-on-surface-muted">
                        {device.detail}
                      </div>
                    </div>
                  </button>
                ))}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Mobile Track Options Sheet */}
        <AnimatePresence>
          {showMoreSheet && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/70 flex flex-col justify-end"
            >
              <motion.div
                initial={prefersReducedMotion ? false : { y: 120 }}
                animate={{ y: 0 }}
                exit={prefersReducedMotion ? undefined : { y: 120 }}
                transition={MOTION_SPRINGS.fluid}
                className="bg-surface-elevated rounded-t-xl border-t border-outline-subtle p-5 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between pb-2">
                  <span className="font-title text-title-md text-on-surface truncate">
                    {track.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMoreSheet(false)}
                    className="font-label text-label-md text-electric-orange"
                  >
                    Close
                  </button>
                </div>
                {onEditTrackArtwork && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreSheet(false);
                      onEditTrackArtwork(track);
                    }}
                    className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-surface-secondary text-left"
                  >
                    <span className="material-symbols-outlined text-title-lg text-electric-orange">
                      image
                    </span>
                    <span className="font-body text-body-md text-on-surface">
                      Edit song artwork
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onToggleOffline(track.id);
                    setShowMoreSheet(false);
                  }}
                  className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-surface-secondary text-left"
                >
                  <span className="material-symbols-outlined text-title-lg text-success">
                    {track.isOffline ? 'download_done' : 'download'}
                  </span>
                  <span className="font-body text-body-md text-on-surface">
                    {track.isOffline ? 'Remove offline copy' : 'Download for offline listening'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleSpatial();
                    setShowMoreSheet(false);
                  }}
                  className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-surface-secondary text-left"
                >
                  <span className="material-symbols-outlined text-title-lg text-electric-orange">
                    graphic_eq
                  </span>
                  <span className="font-body text-body-md text-on-surface">
                    Spatial Audio: {spatialOn ? 'On' : 'Off'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreSheet(false);
                    onMinimize();
                    onOpenStudio();
                  }}
                  className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-surface-secondary text-left"
                >
                  <span className="material-symbols-outlined text-title-lg text-on-surface-muted">
                    tune
                  </span>
                  <span className="font-body text-body-md text-on-surface">Open Studio EQ</span>
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </>
  );
}
