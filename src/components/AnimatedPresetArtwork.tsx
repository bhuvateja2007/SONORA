import { useEffect, useRef, useState } from 'react';
import { PRESERVED_ARTWORK_PRESETS } from '../data/catalog';
import { normalizePreservedPresetId, PreservedPresetId } from '../utils/stage2Foundation';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { ArtworkImage } from './ArtworkImage';

interface AnimatedPresetArtworkProps {
  presetId?: string;
  src?: string;
  alt: string;
  fallbackHue?: string;
  className?: string;
  icon?: string;
  disableAnimation?: boolean;
}

const PRESET_MOTION_LAYERS: Record<
  PreservedPresetId,
  {
    animationClass: string;
    gradientStyle: string;
    ringBorder?: boolean;
  }
> = {
  solarisDrift: {
    animationClass: 'sonora-preset-orbit',
    gradientStyle:
      'radial-gradient(circle at 65% 30%, rgba(255, 113, 56, 0.32), transparent 56%)',
    ringBorder: true,
  },
  midnightFrequencies: {
    animationClass: 'sonora-preset-drift',
    gradientStyle:
      'linear-gradient(120deg, rgba(74, 140, 255, 0.04) 15%, rgba(147, 197, 253, 0.28) 50%, rgba(74, 140, 255, 0.04) 85%)',
  },
  echoesGlass: {
    animationClass: 'sonora-preset-sweep',
    gradientStyle:
      'linear-gradient(135deg, transparent 22%, rgba(110, 231, 183, 0.24) 50%, transparent 78%)',
  },
  velvetHorizon: {
    animationClass: 'sonora-preset-breathe',
    gradientStyle:
      'radial-gradient(circle at 50% 42%, rgba(252, 211, 77, 0.30), rgba(245, 158, 11, 0.08) 55%, transparent 75%)',
  },
  kineticPulse: {
    animationClass: 'sonora-preset-pulse',
    gradientStyle:
      'radial-gradient(circle at 50% 50%, rgba(255, 113, 56, 0.30), transparent 62%)',
    ringBorder: true,
  },
  ambientArchive: {
    animationClass: 'sonora-preset-lattice',
    gradientStyle:
      'linear-gradient(150deg, rgba(52, 211, 153, 0.22) 0%, transparent 45%, rgba(167, 243, 208, 0.22) 100%)',
  },
};

function detectPresetId(presetId?: string, src?: string): PreservedPresetId | null {
  const direct = normalizePreservedPresetId(presetId);
  if (direct) return direct;
  if (!src) return null;
  const matched = PRESERVED_ARTWORK_PRESETS.find((preset) => preset.artwork === src);
  return matched ? matched.id : null;
}

/**
 * Wraps the preserved SONORA SVG cover artwork with subtle CSS compositor-only
 * (`transform` and `opacity`) motion layers. Automatically pauses when offscreen
 * or when `prefers-reduced-motion` is enabled, and never mutates original SVG assets.
 */
export function AnimatedPresetArtwork({
  presetId,
  src,
  alt,
  fallbackHue,
  className = '',
  icon = 'album',
  disableAnimation = false,
}: AnimatedPresetArtworkProps) {
  const { shouldAnimate } = useMotionPreferences();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isInView, setIsInView] = useState(true);

  const resolvedId = detectPresetId(presetId, src);
  const motionSpec = resolvedId ? PRESET_MOTION_LAYERS[resolvedId] : null;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !motionSpec || disableAnimation || !shouldAnimate) return;
    if (typeof IntersectionObserver !== 'function') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setIsInView(entry.isIntersecting);
        }
      },
      { rootMargin: '40px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [motionSpec, disableAnimation, shouldAnimate]);

  const isPaused = disableAnimation || !shouldAnimate || !isInView;

  return (
    <div
      ref={containerRef}
      data-preset-id={resolvedId ?? undefined}
      className={`relative overflow-hidden ${className}`}
    >
      <ArtworkImage
        src={src}
        alt={alt}
        fallbackHue={fallbackHue}
        icon={icon}
        className="w-full h-full object-cover"
      />

      {motionSpec && shouldAnimate && !disableAnimation && (
        <div
          aria-hidden="true"
          data-paused={isPaused ? 'true' : 'false'}
          style={{ backgroundImage: motionSpec.gradientStyle }}
          className={`pointer-events-none absolute -inset-2 mix-blend-screen sonora-preset-layer ${motionSpec.animationClass}`}
        >
          {motionSpec.ringBorder && (
            <div className="absolute inset-6 rounded-full border border-white/15" />
          )}
        </div>
      )}
    </div>
  );
}
