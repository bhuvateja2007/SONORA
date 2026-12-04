import { AnimatePresence, motion } from 'motion/react';
import { MOTION_DURATIONS, MOTION_EASINGS } from '../utils/motionSystem';
import { ToastItem, ToastTone } from '../utils/stage2Foundation';
import { useMotionPreferences } from '../utils/useMotionPreferences';

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  hasMiniPlayer?: boolean;
  className?: string;
}

const TONE_META: Record<ToastTone, { icon: string; accentClass: string; borderClass: string }> = {
  info: {
    icon: 'info',
    accentClass: 'text-electric-orange',
    borderClass: 'border-outline-subtle',
  },
  success: {
    icon: 'check_circle',
    accentClass: 'text-success',
    borderClass: 'border-success/35',
  },
  warning: {
    icon: 'warning',
    accentClass: 'text-warning',
    borderClass: 'border-warning/35',
  },
  error: {
    icon: 'error',
    accentClass: 'text-error',
    borderClass: 'border-error/45',
  },
};

/**
 * Reusable accessible bottom toast stack.
 * Clears mobile bottom navigation + floating mini-player and the desktop playback bar
 * while respecting safe-area insets and reduced motion preferences.
 */
export function ToastStack({
  toasts,
  onDismiss,
  hasMiniPlayer = false,
  className = '',
}: ToastStackProps) {
  const { prefersReducedMotion } = useMotionPreferences();

  if (toasts.length === 0) return null;

  const mobileBottomOffset = hasMiniPlayer
    ? 'bottom-[calc(env(safe-area-inset-bottom,0px)+9.75rem)]'
    : 'bottom-[calc(env(safe-area-inset-bottom,0px)+5.25rem)]';

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      data-testid="sonora-toast-stack"
      className={`fixed inset-x-0 z-40 px-4 pointer-events-none flex justify-center md:bottom-24 ${mobileBottomOffset} ${className}`}
    >
      <div className="w-full max-w-md flex flex-col gap-2">
        <AnimatePresence initial={false}>
          {toasts.map((toast) => {
            const tone = toast.tone ?? 'info';
            const meta = TONE_META[tone];
            return (
              <motion.div
                key={toast.id}
                role={tone === 'error' ? 'alert' : 'status'}
                layout={!prefersReducedMotion}
                initial={prefersReducedMotion ? false : { opacity: 0, y: 14, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: 10, scale: 0.97 }}
                transition={{
                  duration: MOTION_DURATIONS.fast,
                  ease: MOTION_EASINGS.interaction,
                }}
                className={`pointer-events-auto rounded-xl bg-surface-elevated/95 backdrop-blur-md border ${meta.borderClass} px-3.5 py-2.5 shadow-2xl flex items-center justify-between gap-3`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span
                    className={`material-symbols-outlined text-[19px] shrink-0 ${meta.accentClass}`}
                    aria-hidden="true"
                  >
                    {meta.icon}
                  </span>
                  <span className="font-body text-body-sm text-on-surface break-words">
                    {toast.message}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {toast.actionLabel && toast.onAction && (
                    <button
                      type="button"
                      onClick={() => {
                        toast.onAction?.();
                        onDismiss(toast.id);
                      }}
                      className="px-2.5 py-1 rounded-full bg-surface-secondary text-electric-orange font-label text-label-sm hover:opacity-90 whitespace-nowrap"
                    >
                      {toast.actionLabel}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDismiss(toast.id)}
                    aria-label="Dismiss notification"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary transition-colors"
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      close
                    </span>
                  </button>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </div>
  );
}
