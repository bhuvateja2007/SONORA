import { useState } from 'react';
import { motion } from 'motion/react';
import { MOTION_DURATIONS, MOTION_EASINGS } from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';

interface ArtworkImageProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackHue?: string;
  icon?: string;
}

export function ArtworkImage({
  src,
  alt,
  className = '',
  fallbackHue = 'from-electric-orange/30 via-surface-secondary to-surface-elevated',
  icon = 'album',
}: ArtworkImageProps) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const { prefersReducedMotion } = useMotionPreferences();

  if (!src || failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`bg-gradient-to-br ${fallbackHue} flex items-center justify-center text-on-surface-muted select-none ${className}`}
      >
        <span className="material-symbols-outlined text-2xl opacity-75" aria-hidden="true">
          {icon}
        </span>
      </div>
    );
  }

  return (
    <motion.img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
      initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.985 }}
      animate={{ opacity: loaded ? 1 : 0.85, scale: 1 }}
      transition={{
        duration: MOTION_DURATIONS.standard,
        ease: MOTION_EASINGS.standard,
      }}
      className={className}
    />
  );
}
