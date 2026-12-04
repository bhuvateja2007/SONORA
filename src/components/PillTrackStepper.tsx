import { useState } from 'react';
import { motion } from 'motion/react';
import {
  computePillWindowSlots,
  getPillNavigationTheme,
  MOTION_SPRINGS,
  PillNavigationTheme,
  TrackAccentPalette,
} from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';

interface PillTrackStepperProps {
  totalTracks: number;
  activeIndex: number;
  playbackProgress: number; // 0..1
  palette?: TrackAccentPalette;
  theme?: PillNavigationTheme;
  wrapNavigation?: boolean;
  onPrev: () => void;
  onNext: () => void;
  onSelectIndex?: (trackIndex: number) => void;
  size?: 'sm' | 'md';
  ariaLabelPrefix?: string;
}

function paletteToPillTheme(palette: TrackAccentPalette): PillNavigationTheme {
  return {
    id: 'neutral',
    label: 'Adaptive',
    capsuleBg: palette.softSurface,
    capsuleBorder: palette.pillTrack,
    buttonBg: palette.buttonFill,
    buttonHoverBg: palette.buttonFill,
    buttonActiveBg: palette.buttonFill,
    arrowColor: palette.buttonIcon,
    dotInactiveBg: 'rgba(245, 245, 247, 0.28)',
    dotCompletedBg: palette.primary,
    activeTrackBg: palette.pillTrack,
    activeFillBg: palette.primary,
    focusRingColor: palette.primary,
    ambientGlow: palette.ambientGlow,
  };
}

/**
 * Animated color-shifting capsule navigation stepper.
 * Renders a compact pill container with circular prev/next buttons and a 4-slot
 * morphing progress/dot track. Supports smooth 6-theme color transitions
 * (Green, Blue, Teal, Lime, Yellow, Neutral White) across capsule, buttons,
 * arrows, indicator dots, active fill, hover, and pressed states.
 */
export function PillTrackStepper({
  totalTracks,
  activeIndex,
  playbackProgress,
  palette,
  theme,
  wrapNavigation = false,
  onPrev,
  onNext,
  onSelectIndex,
  size = 'md',
  ariaLabelPrefix = 'Queue',
}: PillTrackStepperProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  const [hoveredBtn, setHoveredBtn] = useState<'prev' | 'next' | null>(null);
  const [pressedBtn, setPressedBtn] = useState<'prev' | 'next' | null>(null);

  const resolvedTheme =
    theme ?? (palette ? paletteToPillTheme(palette) : getPillNavigationTheme(activeIndex));
  const slots = computePillWindowSlots(totalTracks, activeIndex, playbackProgress, 4);

  const isAtFirst = !wrapNavigation && activeIndex <= 0;
  const isAtLast = !wrapNavigation && activeIndex >= totalTracks - 1;

  const isSmall = size === 'sm';
  const btnDim = isSmall ? 'w-6 h-6' : 'w-7 h-7';
  const activeWidth = isSmall ? 26 : 34;
  const dotSize = isSmall ? 6 : 7;

  const colorTransition = prefersReducedMotion
    ? 'none'
    : 'background-color 420ms cubic-bezier(0.22, 1, 0.36, 1), border-color 420ms cubic-bezier(0.22, 1, 0.36, 1), color 320ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 420ms cubic-bezier(0.22, 1, 0.36, 1)';

  const resolveButtonBg = (which: 'prev' | 'next', atBoundary: boolean) => {
    if (atBoundary) return resolvedTheme.dotInactiveBg;
    if (pressedBtn === which) return resolvedTheme.buttonActiveBg;
    if (hoveredBtn === which) return resolvedTheme.buttonHoverBg;
    return resolvedTheme.buttonBg;
  };

  const resolveArrowColor = (atBoundary: boolean) => {
    if (atBoundary) return 'rgba(245, 245, 247, 0.65)';
    return resolvedTheme.arrowColor;
  };

  return (
    <motion.div
      layout={!prefersReducedMotion}
      transition={MOTION_SPRINGS.pill}
      data-pill-theme={resolvedTheme.id}
      data-active-index={activeIndex}
      style={{
        backgroundColor: resolvedTheme.capsuleBg,
        borderColor: resolvedTheme.capsuleBorder,
        transition: colorTransition,
      }}
      className={`inline-flex items-center ${
        isSmall ? 'gap-2 p-1' : 'gap-2.5 p-1.5'
      } rounded-full border backdrop-blur-sm select-none shadow-sm`}
      role="group"
      aria-label={`${ariaLabelPrefix} track stepper`}
    >
      {/* Left Circular Navigation Button */}
      <motion.button
        type="button"
        onClick={onPrev}
        onMouseEnter={() => setHoveredBtn('prev')}
        onMouseLeave={() => {
          setHoveredBtn((b) => (b === 'prev' ? null : b));
          setPressedBtn((b) => (b === 'prev' ? null : b));
        }}
        onMouseDown={() => setPressedBtn('prev')}
        onMouseUp={() => setPressedBtn((b) => (b === 'prev' ? null : b))}
        whileHover={prefersReducedMotion ? undefined : { scale: 1.08 }}
        whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
        transition={MOTION_SPRINGS.snappy}
        aria-label={`${ariaLabelPrefix} previous`}
        style={{
          backgroundColor: resolveButtonBg('prev', isAtFirst),
          color: resolveArrowColor(isAtFirst),
          outlineColor: resolvedTheme.focusRingColor,
          transition: colorTransition,
        }}
        className={`${btnDim} rounded-full flex items-center justify-center shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2`}
      >
        <span className="material-symbols-outlined text-[16px] leading-none font-semibold">
          chevron_left
        </span>
      </motion.button>

      {/* Center Morphing Progress Capsule & Dots */}
      <div className="flex items-center gap-1.5 px-1">
        {slots.map((slot) => (
          <motion.button
            key={slot.trackIndex}
            type="button"
            onClick={() => onSelectIndex?.(slot.trackIndex)}
            aria-label={`Jump to item ${slot.trackIndex + 1}`}
            aria-current={slot.isActive ? 'step' : undefined}
            whileHover={prefersReducedMotion ? undefined : { scale: 1.15 }}
            whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
            animate={{
              width: slot.isActive ? activeWidth : dotSize,
              height: dotSize,
            }}
            transition={prefersReducedMotion ? { duration: 0 } : MOTION_SPRINGS.pill}
            style={{
              backgroundColor: slot.isActive
                ? resolvedTheme.activeTrackBg
                : slot.isCompleted
                  ? resolvedTheme.dotCompletedBg
                  : resolvedTheme.dotInactiveBg,
              outlineColor: resolvedTheme.focusRingColor,
              transition: colorTransition,
            }}
            className="relative rounded-full overflow-hidden shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {slot.isActive && (
              <motion.span
                animate={{
                  width: `${Math.round(Math.max(22, slot.progress * 100))}%`,
                }}
                transition={
                  prefersReducedMotion
                    ? { duration: 0 }
                    : { duration: 0.24, ease: 'easeOut' }
                }
                style={{
                  backgroundColor: resolvedTheme.activeFillBg,
                  transition: colorTransition,
                }}
                className="block h-full rounded-full"
              />
            )}
          </motion.button>
        ))}
      </div>

      {/* Right Circular Navigation Button */}
      <motion.button
        type="button"
        onClick={onNext}
        onMouseEnter={() => setHoveredBtn('next')}
        onMouseLeave={() => {
          setHoveredBtn((b) => (b === 'next' ? null : b));
          setPressedBtn((b) => (b === 'next' ? null : b));
        }}
        onMouseDown={() => setPressedBtn('next')}
        onMouseUp={() => setPressedBtn((b) => (b === 'next' ? null : b))}
        whileHover={prefersReducedMotion ? undefined : { scale: 1.08 }}
        whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
        transition={MOTION_SPRINGS.snappy}
        aria-label={`${ariaLabelPrefix} next`}
        style={{
          backgroundColor: resolveButtonBg('next', isAtLast),
          color: resolveArrowColor(isAtLast),
          outlineColor: resolvedTheme.focusRingColor,
          transition: colorTransition,
        }}
        className={`${btnDim} rounded-full flex items-center justify-center shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2`}
      >
        <span className="material-symbols-outlined text-[16px] leading-none font-semibold">
          chevron_right
        </span>
      </motion.button>
    </motion.div>
  );
}
