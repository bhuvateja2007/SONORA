import type { Transition, Variants } from 'motion/react';
import { Track } from '../types/music';

/**
 * SONORA Global Motion System
 * Defines reusable durations, cubic-bezier curves, spring presets, and reduced-motion utilities.
 */
export const MOTION_DURATIONS = {
  fast: 0.14, // 140ms micro-interactions, button presses, hover feedback
  standard: 0.28, // 280ms view transitions, modal sheets, dropdowns
  cinematic: 0.48, // 480ms shared-element player expansion, ambient glow shifts
} as const;

export const MOTION_EASINGS = {
  interaction: [0.16, 1, 0.3, 1] as [number, number, number, number],
  standard: [0.2, 0, 0, 1] as [number, number, number, number],
  exit: [0.3, 0, 1, 1] as [number, number, number, number],
  cinematic: [0.22, 1, 0.36, 1] as [number, number, number, number],
};

export const MOTION_SPRINGS: Record<'snappy' | 'fluid' | 'pill' | 'artwork', Transition> = {
  snappy: {
    type: 'spring',
    stiffness: 460,
    damping: 34,
    mass: 0.8,
  },
  fluid: {
    type: 'spring',
    stiffness: 320,
    damping: 30,
    mass: 0.9,
  },
  pill: {
    type: 'spring',
    stiffness: 420,
    damping: 32,
    mass: 0.75,
  },
  artwork: {
    type: 'spring',
    stiffness: 280,
    damping: 28,
    mass: 1,
  },
};

export const SECTION_STAGGER_VARIANTS: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.055,
      delayChildren: 0.02,
    },
  },
};

export const SECTION_ITEM_VARIANTS: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: MOTION_DURATIONS.standard,
      ease: MOTION_EASINGS.standard,
    },
  },
};

export interface TrackAccentPalette {
  primary: string;
  softSurface: string;
  pillTrack: string;
  buttonFill: string;
  buttonIcon: string;
  ambientGlow: string;
}

const TRACK_PALETTES: Record<string, TrackAccentPalette> = {
  'solaris-drift': {
    primary: '#FF7138',
    softSurface: 'rgba(255, 113, 56, 0.16)',
    pillTrack: 'rgba(255, 113, 56, 0.28)',
    buttonFill: '#FF7138',
    buttonIcon: '#0B0B0D',
    ambientGlow: 'radial-gradient(circle at 50% 22%, rgba(255, 113, 56, 0.22), rgba(56, 13, 0, 0.08) 52%, transparent 78%)',
  },
  'midnight-frequencies': {
    primary: '#4A8CFF',
    softSurface: 'rgba(74, 140, 255, 0.16)',
    pillTrack: 'rgba(74, 140, 255, 0.28)',
    buttonFill: '#4A8CFF',
    buttonIcon: '#0B0B0D',
    ambientGlow: 'radial-gradient(circle at 50% 22%, rgba(74, 140, 255, 0.22), rgba(20, 36, 76, 0.10) 52%, transparent 78%)',
  },
  'smoked-glass': {
    primary: '#30D158',
    softSurface: 'rgba(48, 209, 88, 0.15)',
    pillTrack: 'rgba(48, 209, 88, 0.26)',
    buttonFill: '#30D158',
    buttonIcon: '#0B0B0D',
    ambientGlow: 'radial-gradient(circle at 50% 22%, rgba(48, 209, 88, 0.18), rgba(16, 44, 24, 0.10) 52%, transparent 78%)',
  },
  'velvet-horizon': {
    primary: '#F59E0B',
    softSurface: 'rgba(245, 158, 11, 0.16)',
    pillTrack: 'rgba(245, 158, 11, 0.28)',
    buttonFill: '#F59E0B',
    buttonIcon: '#0B0B0D',
    ambientGlow: 'radial-gradient(circle at 50% 22%, rgba(245, 158, 11, 0.20), rgba(56, 30, 6, 0.10) 52%, transparent 78%)',
  },
  'kinetic-pulse': {
    primary: '#FF7138',
    softSurface: 'rgba(255, 113, 56, 0.17)',
    pillTrack: 'rgba(255, 113, 56, 0.30)',
    buttonFill: '#FF7138',
    buttonIcon: '#0B0B0D',
    ambientGlow: 'radial-gradient(circle at 50% 22%, rgba(255, 113, 56, 0.23), rgba(56, 13, 0, 0.09) 52%, transparent 78%)',
  },
  'modular-study-iv': {
    primary: '#34D399',
    softSurface: 'rgba(52, 211, 153, 0.15)',
    pillTrack: 'rgba(52, 211, 153, 0.26)',
    buttonFill: '#34D399',
    buttonIcon: '#0B0B0D',
    ambientGlow: 'radial-gradient(circle at 50% 22%, rgba(52, 211, 153, 0.19), rgba(14, 46, 34, 0.10) 52%, transparent 78%)',
  },
  'glass-meridian': {
    primary: '#60A5FA',
    softSurface: 'rgba(96, 165, 250, 0.16)',
    pillTrack: 'rgba(96, 165, 250, 0.28)',
    buttonFill: '#60A5FA',
    buttonIcon: '#0B0B0D',
    ambientGlow: 'radial-gradient(circle at 50% 22%, rgba(96, 165, 250, 0.20), rgba(18, 34, 58, 0.10) 52%, transparent 78%)',
  },
};

export type PillThemeId = 'green' | 'blue' | 'teal' | 'lime' | 'yellow' | 'neutral';

export interface PillNavigationTheme {
  id: PillThemeId;
  label: string;
  capsuleBg: string;
  capsuleBorder: string;
  buttonBg: string;
  buttonHoverBg: string;
  buttonActiveBg: string;
  arrowColor: string;
  dotInactiveBg: string;
  dotCompletedBg: string;
  activeTrackBg: string;
  activeFillBg: string;
  focusRingColor: string;
  ambientGlow: string;
}

export const PILL_NAVIGATION_THEMES: readonly PillNavigationTheme[] = [
  {
    id: 'green',
    label: 'Green',
    capsuleBg: 'rgba(48, 209, 88, 0.16)',
    capsuleBorder: 'rgba(48, 209, 88, 0.34)',
    buttonBg: '#30D158',
    buttonHoverBg: '#4ADE80',
    buttonActiveBg: '#22C55E',
    arrowColor: '#0B0B0D',
    dotInactiveBg: 'rgba(48, 209, 88, 0.34)',
    dotCompletedBg: 'rgba(48, 209, 88, 0.78)',
    activeTrackBg: 'rgba(48, 209, 88, 0.28)',
    activeFillBg: '#30D158',
    focusRingColor: '#30D158',
    ambientGlow:
      'radial-gradient(circle at 50% 22%, rgba(48, 209, 88, 0.20), rgba(14, 46, 26, 0.10) 52%, transparent 78%)',
  },
  {
    id: 'blue',
    label: 'Blue',
    capsuleBg: 'rgba(96, 165, 250, 0.17)',
    capsuleBorder: 'rgba(96, 165, 250, 0.36)',
    buttonBg: '#60A5FA',
    buttonHoverBg: '#93C5FD',
    buttonActiveBg: '#3B82F6',
    arrowColor: '#0B0B0D',
    dotInactiveBg: 'rgba(96, 165, 250, 0.34)',
    dotCompletedBg: 'rgba(96, 165, 250, 0.80)',
    activeTrackBg: 'rgba(96, 165, 250, 0.28)',
    activeFillBg: '#60A5FA',
    focusRingColor: '#60A5FA',
    ambientGlow:
      'radial-gradient(circle at 50% 22%, rgba(96, 165, 250, 0.21), rgba(18, 34, 68, 0.11) 52%, transparent 78%)',
  },
  {
    id: 'teal',
    label: 'Teal',
    capsuleBg: 'rgba(45, 212, 191, 0.16)',
    capsuleBorder: 'rgba(45, 212, 191, 0.34)',
    buttonBg: '#2DD4BF',
    buttonHoverBg: '#5EEAD4',
    buttonActiveBg: '#14B8A6',
    arrowColor: '#0B0B0D',
    dotInactiveBg: 'rgba(45, 212, 191, 0.34)',
    dotCompletedBg: 'rgba(45, 212, 191, 0.78)',
    activeTrackBg: 'rgba(45, 212, 191, 0.28)',
    activeFillBg: '#2DD4BF',
    focusRingColor: '#2DD4BF',
    ambientGlow:
      'radial-gradient(circle at 50% 22%, rgba(45, 212, 191, 0.20), rgba(14, 48, 44, 0.10) 52%, transparent 78%)',
  },
  {
    id: 'lime',
    label: 'Lime',
    capsuleBg: 'rgba(163, 230, 53, 0.15)',
    capsuleBorder: 'rgba(163, 230, 53, 0.34)',
    buttonBg: '#A3E635',
    buttonHoverBg: '#BEF264',
    buttonActiveBg: '#84CC16',
    arrowColor: '#0B0B0D',
    dotInactiveBg: 'rgba(163, 230, 53, 0.32)',
    dotCompletedBg: 'rgba(163, 230, 53, 0.78)',
    activeTrackBg: 'rgba(163, 230, 53, 0.28)',
    activeFillBg: '#A3E635',
    focusRingColor: '#A3E635',
    ambientGlow:
      'radial-gradient(circle at 50% 22%, rgba(163, 230, 53, 0.19), rgba(34, 48, 14, 0.10) 52%, transparent 78%)',
  },
  {
    id: 'yellow',
    label: 'Yellow',
    capsuleBg: 'rgba(250, 204, 21, 0.15)',
    capsuleBorder: 'rgba(250, 204, 21, 0.34)',
    buttonBg: '#FACC15',
    buttonHoverBg: '#FDE047',
    buttonActiveBg: '#EAB308',
    arrowColor: '#0B0B0D',
    dotInactiveBg: 'rgba(250, 204, 21, 0.32)',
    dotCompletedBg: 'rgba(250, 204, 21, 0.78)',
    activeTrackBg: 'rgba(250, 204, 21, 0.28)',
    activeFillBg: '#FACC15',
    focusRingColor: '#FACC15',
    ambientGlow:
      'radial-gradient(circle at 50% 22%, rgba(250, 204, 21, 0.19), rgba(52, 40, 10, 0.10) 52%, transparent 78%)',
  },
  {
    id: 'neutral',
    label: 'Neutral White',
    capsuleBg: 'rgba(245, 245, 247, 0.13)',
    capsuleBorder: 'rgba(245, 245, 247, 0.28)',
    buttonBg: '#F5F5F7',
    buttonHoverBg: '#FFFFFF',
    buttonActiveBg: '#D4D4D8',
    arrowColor: '#0B0B0D',
    dotInactiveBg: 'rgba(245, 245, 247, 0.32)',
    dotCompletedBg: 'rgba(245, 245, 247, 0.78)',
    activeTrackBg: 'rgba(245, 245, 247, 0.26)',
    activeFillBg: '#F5F5F7',
    focusRingColor: '#F5F5F7',
    ambientGlow:
      'radial-gradient(circle at 50% 22%, rgba(245, 245, 247, 0.16), rgba(38, 38, 44, 0.10) 52%, transparent 78%)',
  },
] as const;

export function getPillNavigationTheme(index: number): PillNavigationTheme {
  const count = PILL_NAVIGATION_THEMES.length;
  const normalized = ((Math.trunc(index) % count) + count) % count;
  return PILL_NAVIGATION_THEMES[normalized]!;
}

export function getTrackAccentPalette(track?: Pick<Track, 'id'> | null): TrackAccentPalette {
  return (
    (track ? TRACK_PALETTES[track.id] : undefined) ?? {
      primary: '#FF7138',
      softSurface: 'rgba(255, 113, 56, 0.16)',
      pillTrack: 'rgba(255, 113, 56, 0.28)',
      buttonFill: '#FF7138',
      buttonIcon: '#0B0B0D',
      ambientGlow:
        'radial-gradient(circle at 50% 22%, rgba(255, 113, 56, 0.20), rgba(56, 13, 0, 0.08) 52%, transparent 78%)',
    }
  );
}

/**
 * Pure helper for the reference-inspired pill stepper indicator:
 * Maps an arbitrarily sized list of items into a compact window of `slotCount` slots
 * (default 4 slots, matching the 4-indicator layout in the reference video) and computes
 * each slot's fill ratio [0..1] based on current playback progress [0..1].
 */
export interface PillSlotState {
  slotIndex: number;
  trackIndex: number;
  isActive: boolean;
  isCompleted: boolean;
  progress: number; // 0..1 fill inside the elongated active capsule
}

export function computePillWindowSlots(
  totalItems: number,
  activeIndex: number,
  playbackProgress: number,
  slotCount = 4
): PillSlotState[] {
  const safeTotal = Math.max(1, totalItems);
  const count = Math.min(slotCount, safeTotal);
  const clampedActive = Math.max(0, Math.min(safeTotal - 1, activeIndex));
  const clampedProgress = Math.max(0, Math.min(1, Number.isFinite(playbackProgress) ? playbackProgress : 0));

  // Keep activeIndex visible inside a contiguous window of size `count`
  const maxStart = Math.max(0, safeTotal - count);
  const windowStart = Math.max(0, Math.min(maxStart, clampedActive - Math.floor((count - 1) / 2)));

  return Array.from({ length: count }, (_, slotIndex) => {
    const trackIndex = windowStart + slotIndex;
    const isActive = trackIndex === clampedActive;
    const isCompleted = trackIndex < clampedActive;
    return {
      slotIndex,
      trackIndex,
      isActive,
      isCompleted,
      progress: isActive ? clampedProgress : isCompleted ? 1 : 0,
    };
  });
}

export interface AudioMetricsSnapshot {
  rms: number; // 0..1
  lufs: number; // -60..-4 LUFS
  peakDb: number; // -60..+3 dB
  bassEnergy: number; // 0..1
  midEnergy: number; // 0..1
  trebleEnergy: number; // 0..1
  stereoBalance: number; // -1..+1
  stereoWidth: number; // 0..1
  isClipping: boolean;
}

/**
 * Pure DSP analysis helper that converts raw frequency & time-domain byte buffers
 * plus EQ/Spatial/Noise-Reduction settings into calibrated studio telemetry.
 */
export function computeAudioTelemetry(
  freqData: Uint8Array,
  timeData: Uint8Array,
  options: {
    isPlaying: boolean;
    eqGains: number[];
    spatialOn: boolean;
    noiseReductionOn: boolean;
    bypassDsp: boolean;
  }
): AudioMetricsSnapshot {
  if (!options.isPlaying || freqData.length === 0 || timeData.length === 0) {
    return {
      rms: 0,
      lufs: -60,
      peakDb: -60,
      bassEnergy: 0,
      midEnergy: 0,
      trebleEnergy: 0,
      stereoBalance: 0,
      stereoWidth: options.spatialOn && !options.bypassDsp ? 0.65 : 0.25,
      isClipping: false,
    };
  }

  let sumSquares = 0;
  let maxAbsSample = 0;
  for (let i = 0; i < timeData.length; i++) {
    const centered = (timeData[i] - 128) / 128;
    const abs = Math.abs(centered);
    sumSquares += centered * centered;
    if (abs > maxAbsSample) maxAbsSample = abs;
  }

  const rawRms = Math.sqrt(sumSquares / timeData.length);

  // Compute frequency band energies (bass: bins 0..3, mid: bins 4..11, treble: bins 12..23)
  const third = Math.max(1, Math.floor(freqData.length / 3));
  let bassSum = 0;
  let midSum = 0;
  let trebleSum = 0;

  for (let i = 0; i < freqData.length; i++) {
    const norm = freqData[i] / 255;
    if (i < third) bassSum += norm;
    else if (i < third * 2) midSum += norm;
    else trebleSum += norm;
  }

  const bassEnergy = Math.min(1, bassSum / third);
  const midEnergy = Math.min(1, midSum / third);
  const trebleEnergy = Math.min(1, trebleSum / Math.max(1, freqData.length - third * 2));

  // Factor in active EQ boost so before/after bypass and slider peaks reflect accurately
  const avgEqBoostDb = options.bypassDsp
    ? 0
    : options.eqGains.reduce((acc, g) => acc + g, 0) / Math.max(1, options.eqGains.length);
  const maxEqBandDb = options.bypassDsp
    ? 0
    : options.eqGains.reduce((acc, g) => Math.max(acc, g), 0);

  const noiseFloorOffset = options.noiseReductionOn && !options.bypassDsp ? -1.8 : 0;

  const effectiveRms = Math.max(0.002, Math.min(1, rawRms * Math.pow(10, avgEqBoostDb / 40)));
  const lufs = Math.max(
    -58,
    Math.min(-5, Number((20 * Math.log10(effectiveRms) - 6 + noiseFloorOffset).toFixed(1)))
  );
  const peakDb = Math.max(
    -54,
    Math.min(2.5, Number((20 * Math.log10(Math.max(0.004, maxAbsSample)) + maxEqBandDb * 0.45).toFixed(1)))
  );

  const isClipping = peakDb >= -0.3 || maxEqBandDb >= 9.5;
  const stereoWidth = options.spatialOn && !options.bypassDsp
    ? Math.min(1, Number((0.68 + trebleEnergy * 0.28).toFixed(2)))
    : Math.min(1, Number((0.28 + midEnergy * 0.18).toFixed(2)));
  const stereoBalance = Number(((trebleEnergy - bassEnergy) * (options.spatialOn ? 0.35 : 0.12)).toFixed(2));

  return {
    rms: Number(effectiveRms.toFixed(3)),
    lufs,
    peakDb,
    bassEnergy: Number(bassEnergy.toFixed(3)),
    midEnergy: Number(midEnergy.toFixed(3)),
    trebleEnergy: Number(trebleEnergy.toFixed(3)),
    stereoBalance,
    stereoWidth,
    isClipping,
  };
}
