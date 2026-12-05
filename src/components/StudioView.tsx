import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { audioEngine } from '../audio/audioEngine';
import { EQ_PRESETS, OUTPUT_DEVICES } from '../data/catalog';
import { EQBand, OutputDevice, Track } from '../types/music';
import {
  AudioMetricsSnapshot,
  getTrackAccentPalette,
  MOTION_SPRINGS,
} from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { AudioReactiveCanvas } from './AudioReactiveCanvas';

interface StudioViewProps {
  currentTrack: Track | null;
  isPlaying: boolean;
  spatialOn: boolean;
  noiseReductionOn: boolean;
  bypassDsp: boolean;
  eqBands: EQBand[];
  activePresetId: string;
  selectedOutput: OutputDevice;
  onToggleSpatial: () => void;
  onToggleNoiseReduction: () => void;
  onToggleBypassDsp: () => void;
  onBandChange: (index: number, gain: number) => void;
  onApplyPreset: (presetId: string) => void;
  onSelectOutput: (device: OutputDevice) => void;
  onTogglePlay: () => void;
}

export function StudioView({
  currentTrack,
  isPlaying,
  spatialOn,
  noiseReductionOn,
  bypassDsp,
  eqBands,
  activePresetId,
  selectedOutput,
  onToggleSpatial,
  onToggleNoiseReduction,
  onToggleBypassDsp,
  onBandChange,
  onApplyPreset,
  onSelectOutput,
  onTogglePlay,
}: StudioViewProps) {
  const { shouldAnimate, prefersReducedMotion } = useMotionPreferences();
  const palette = getTrackAccentPalette(currentTrack);

  const [telemetry, setTelemetry] = useState<AudioMetricsSnapshot>(() =>
    audioEngine.getTelemetrySnapshot()
  );

  // Sample real Web Audio analyser telemetry at a throttled 10Hz cadence while visible and playing
  useEffect(() => {
    setTelemetry(audioEngine.getTelemetrySnapshot());
    if (!isPlaying || !shouldAnimate) return;

    const intervalId = window.setInterval(() => {
      setTelemetry(audioEngine.getTelemetrySnapshot());
    }, 100);

    return () => window.clearInterval(intervalId);
  }, [isPlaying, shouldAnimate, eqBands, spatialOn, noiseReductionOn, bypassDsp]);

  const lufsNormalizedPct = Math.max(
    6,
    Math.min(100, Math.round(((telemetry.lufs + 60) / 55) * 100))
  );

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24 }}
      className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-6 pb-32 md:pb-28 flex flex-col gap-7 min-w-0"
    >
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
            DSP &amp; Acoustics
          </span>
          <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface">
            Studio
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Play / Pause Current Reference Track */}
          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
            onClick={onTogglePlay}
            disabled={!currentTrack}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-surface-elevated border border-outline-subtle/60 text-on-surface font-label text-label-md hover:bg-surface-secondary disabled:opacity-50"
          >
            <span className="material-symbols-outlined material-symbols-filled text-title-lg text-electric-orange">
              {isPlaying ? 'pause' : 'play_arrow'}
            </span>
            <span className="truncate max-w-[150px]">
              {currentTrack ? currentTrack.title : 'No Track Loaded'}
            </span>
          </motion.button>

          {/* Before / After DSP Comparison Toggle */}
          <div
            role="group"
            aria-label="Before and after DSP comparison"
            className="inline-flex items-center p-1 rounded-full bg-surface-elevated border border-outline-subtle/60"
          >
            <button
              type="button"
              onClick={() => bypassDsp || onToggleBypassDsp()}
              aria-pressed={bypassDsp}
              className={`px-3 py-1 rounded-full font-label text-label-sm transition-colors ${
                bypassDsp
                  ? 'bg-surface-secondary text-on-surface'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
            >
              Before (Flat)
            </button>
            <button
              type="button"
              onClick={() => !bypassDsp || onToggleBypassDsp()}
              aria-pressed={!bypassDsp}
              className={`px-3 py-1 rounded-full font-label text-label-sm transition-colors ${
                !bypassDsp
                  ? 'bg-electric-orange text-on-electric-orange'
                  : 'text-on-surface-muted hover:text-on-surface'
              }`}
            >
              After (DSP Active)
            </button>
          </div>

          {/* Spatial Audio Switch */}
          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
            onClick={onToggleSpatial}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full font-label text-label-md transition-colors ${
              spatialOn && !bypassDsp
                ? 'bg-electric-orange text-on-electric-orange'
                : 'bg-surface-elevated text-on-surface-muted hover:text-on-surface'
            }`}
          >
            <span className="material-symbols-outlined text-title-lg">graphic_eq</span>
            <span>Spatial {spatialOn ? 'On' : 'Off'}</span>
          </motion.button>

          {/* Real Noise-Reduction Filter Switch */}
          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
            onClick={onToggleNoiseReduction}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full font-label text-label-md transition-colors ${
              noiseReductionOn && !bypassDsp
                ? 'bg-electric-orange-soft text-on-electric-orange-soft border border-electric-orange/40'
                : 'bg-surface-elevated text-on-surface-muted hover:text-on-surface'
            }`}
          >
            <span className="material-symbols-outlined text-title-lg">noise_control_off</span>
            <span>Noise Reduction {noiseReductionOn ? 'Active' : 'Off'}</span>
          </motion.button>
        </div>
      </header>

      {/* Clipping Warning Banner (Animated when headroom exceeds -0.3 dBFS or extreme EQ boost) */}
      <AnimatePresence>
        {telemetry.isClipping && (
          <motion.div
            role="alert"
            initial={prefersReducedMotion ? false : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
            className="rounded-lg bg-error/15 border border-error/50 px-4 py-3 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 text-error">
              <span className="material-symbols-outlined text-title-lg">warning</span>
              <span className="font-label text-label-md">
                Clipping Warning — Output peak at {telemetry.peakDb.toFixed(1)} dBFS. Reduce high
                EQ band gains or apply Flat Reference.
              </span>
            </div>
            <button
              type="button"
              onClick={() => onApplyPreset('flat')}
              className="px-3 py-1 rounded-full bg-error text-on-error font-label text-label-sm whitespace-nowrap shrink-0"
            >
              Reset Headroom
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Real-Time Spectrum Analyzer + Loudness & Spatial Stereo Telemetry */}
      <div className="grid grid-cols-12 gap-5 items-stretch">
        {/* Live Spectrum & Waveform Canvas */}
        <section className="col-span-12 lg:col-span-8 rounded-lg bg-surface-elevated border border-outline-subtle/50 p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
            <div className="min-w-0">
              <h2 className="font-headline text-title-lg text-on-surface">
                Real-Time Spectrum &amp; Waveform
              </h2>
              <p className="font-mono text-mono-sm text-on-surface-muted tabular-nums truncate">
                {currentTrack?.format || 'Standby Signal'} • {selectedOutput.desktopName} •{' '}
                {bypassDsp ? 'BYPASS (FLAT)' : '5-BAND DSP ACTIVE'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-mono-sm tabular-nums shrink-0">
              <span className="text-on-surface-muted">
                Bass {Math.round(telemetry.bassEnergy * 100)}%
              </span>
              <span className="text-on-surface-muted">
                Treble {Math.round(telemetry.trebleEnergy * 100)}%
              </span>
              <span className="text-electric-orange">
                {isPlaying ? 'LIVE ANALYSER' : 'STANDBY'}
              </span>
            </div>
          </div>

          <div className="rounded-md bg-surface/80 p-3 border border-outline-subtle/40">
            <AudioReactiveCanvas
              isPlaying={isPlaying}
              accentColor={bypassDsp ? '#92929B' : palette.primary}
              mode="dual"
              height={136}
            />
          </div>
        </section>

        {/* Loudness Meter + Spatial Stereo Field Indicator */}
        <section className="col-span-12 lg:col-span-4 rounded-lg bg-surface-elevated border border-outline-subtle/50 p-5 flex flex-col justify-between gap-4">
          {/* Loudness & Peak Meter */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-title-md text-on-surface">Loudness Meter</h2>
              <span
                className={`font-mono text-mono-sm tabular-nums ${
                  telemetry.isClipping ? 'text-error' : 'text-on-surface-muted'
                }`}
              >
                {isPlaying ? `${telemetry.lufs.toFixed(1)} LUFS` : '-60.0 LUFS'}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-surface-secondary overflow-hidden">
              <motion.div
                animate={{ width: `${isPlaying ? lufsNormalizedPct : 4}%` }}
                transition={{ duration: 0.12 }}
                className={`h-full rounded-full ${
                  telemetry.isClipping
                    ? 'bg-error'
                    : lufsNormalizedPct > 78
                      ? 'bg-warning'
                      : 'bg-success'
                }`}
              />
            </div>
            <div className="flex items-center justify-between font-mono text-mono-sm text-on-surface-muted tabular-nums">
              <span>Peak: {isPlaying ? `${telemetry.peakDb.toFixed(1)} dB` : '-∞ dB'}</span>
              <span>
                Noise Floor:{' '}
                {noiseReductionOn && !bypassDsp ? '-96 dB (Filtered)' : '-78 dB'}
              </span>
            </div>
          </div>

          {/* Spatial Stereo Direction & Width Vector */}
          <div className="flex flex-col gap-2.5 pt-2 border-t border-outline-subtle/40">
            <div className="flex items-center justify-between">
              <span className="font-title text-body-md text-on-surface">
                Spatial Stereo Stage
              </span>
              <span className="font-mono text-mono-sm text-electric-orange tabular-nums">
                Width {Math.round(telemetry.stereoWidth * 100)}%
              </span>
            </div>

            <div className="relative h-14 rounded-md bg-surface/80 border border-outline-subtle/40 flex items-center justify-center overflow-hidden px-4">
              {/* L / C / R Stage Markers */}
              <span className="absolute left-2.5 font-mono text-mono-sm text-on-surface-muted">
                L
              </span>
              <span className="absolute right-2.5 font-mono text-mono-sm text-on-surface-muted">
                R
              </span>
              {/* Animated Stereo Dispersion Halo */}
              <motion.div
                animate={{
                  width: `${Math.max(24, Math.round(telemetry.stereoWidth * 82))}%`,
                  x: telemetry.stereoBalance * 24,
                }}
                transition={MOTION_SPRINGS.snappy}
                className="h-6 rounded-full bg-electric-orange/25 border border-electric-orange/60 flex items-center justify-center"
              >
                <div className="w-2.5 h-2.5 rounded-full bg-electric-orange" />
              </motion.div>
            </div>
          </div>
        </section>
      </div>

      {/* 5-Band Parametric EQ */}
      <section className="rounded-lg bg-surface-elevated border border-outline-subtle/50 p-5 flex flex-col gap-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-headline text-title-lg text-on-surface">5-Band Equalizer</h2>
            <p className="font-body text-body-sm text-on-surface-muted">
              Adjust gain in real time across sub, body, vocal, presence, and air bands.
            </p>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {EQ_PRESETS.map((preset) => {
              const isSelected = activePresetId === preset.id;
              return (
                <motion.button
                  key={preset.id}
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                  onClick={() => onApplyPreset(preset.id)}
                  className={`px-3 py-1.5 rounded-full font-label text-label-sm whitespace-nowrap shrink-0 transition-colors ${
                    isSelected
                      ? 'bg-electric-orange-soft text-on-electric-orange-soft'
                      : 'bg-surface-secondary text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  {preset.name}
                </motion.button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3 sm:gap-5">
          {eqBands.map((band, idx) => {
            const effectiveGain = bypassDsp ? 0 : band.gain;
            const fillPct = Math.round(((effectiveGain + 12) / 24) * 100);
            return (
              <div
                key={band.id}
                className="flex flex-col items-center gap-3 p-3 rounded-md bg-surface-secondary/50"
              >
                <span className="font-mono text-mono-sm text-electric-orange tabular-nums">
                  {effectiveGain > 0
                    ? `+${effectiveGain.toFixed(1)}`
                    : effectiveGain.toFixed(1)}{' '}
                  dB
                </span>

                {/* Animated Vertical Level Bar Preview */}
                <div className="w-2 h-20 rounded-full bg-surface overflow-hidden flex items-end">
                  <motion.div
                    animate={{ height: `${fillPct}%` }}
                    transition={MOTION_SPRINGS.snappy}
                    className={`w-full rounded-full ${
                      bypassDsp ? 'bg-on-surface-muted/50' : 'bg-electric-orange'
                    }`}
                  />
                </div>

                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={band.gain}
                  onChange={(e) => onBandChange(idx, Number(e.target.value))}
                  aria-label={`${band.label} gain`}
                  className="w-full accent-[#FF7138] cursor-pointer"
                />
                <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                  {band.label}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Output Routing */}
      <section className="flex flex-col gap-3">
        <h2 className="font-headline text-title-lg text-on-surface">Output Routing</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {OUTPUT_DEVICES.map((device) => {
            const active = selectedOutput.id === device.id;
            return (
              <motion.button
                key={device.id}
                type="button"
                whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                onClick={() => onSelectOutput(device)}
                className={`rounded-lg p-4 border text-left flex flex-col gap-2 transition-colors ${
                  active
                    ? 'bg-surface-secondary border-electric-orange'
                    : 'bg-surface-elevated border-outline-subtle/50 hover:bg-surface-secondary/60'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`material-symbols-outlined text-headline-sm ${
                      active ? 'text-electric-orange' : 'text-on-surface-muted'
                    }`}
                  >
                    {device.icon}
                  </span>
                  {active && (
                    <span className="font-mono text-mono-sm text-electric-orange">ACTIVE</span>
                  )}
                </div>
                <div>
                  <div className="font-title text-title-md text-on-surface">
                    {device.desktopName}
                  </div>
                  <div className="font-mono text-mono-sm text-on-surface-muted mt-0.5">
                    {device.detail}
                  </div>
                </div>
              </motion.button>
            );
          })}
        </div>
      </section>
    </motion.div>
  );
}
