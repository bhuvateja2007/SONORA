import { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';

/**
 * Tracks both OS/browser `prefers-reduced-motion` and Page Visibility (`document.hidden`)
 * so decorative requestAnimationFrame loops and continuous animations pause cleanly
 * when the browser tab is hidden or when reduced motion is requested.
 */
export function useMotionPreferences() {
  const motionReduced = Boolean(useReducedMotion());
  const [mediaReduced, setMediaReduced] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  const [isPageVisible, setIsPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden
  );

  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsPageVisible(!document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    let mediaQuery: MediaQueryList | null = null;
    const handleMediaChange = (event: MediaQueryListEvent) => {
      setMediaReduced(event.matches);
    };
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      setMediaReduced(mediaQuery.matches);
      mediaQuery.addEventListener('change', handleMediaChange);
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      mediaQuery?.removeEventListener('change', handleMediaChange);
    };
  }, []);

  const prefersReducedMotion = motionReduced || mediaReduced;

  return {
    prefersReducedMotion,
    isPageVisible,
    shouldAnimate: !prefersReducedMotion && isPageVisible,
  };
}
