import { motion } from 'motion/react';
import { SonoraNotification } from '../types/music';
import { MOTION_EASINGS } from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';

interface NotificationsPopoverProps {
  notifications: SonoraNotification[];
  onMarkAllRead: () => void;
  onDismiss: (id: string) => void;
  onClearAll: () => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

export function NotificationsPopover({
  notifications,
  onMarkAllRead,
  onDismiss,
  onClearAll,
  onOpenSettings,
  onClose,
}: NotificationsPopoverProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <motion.div
      role="dialog"
      aria-label="Notifications"
      data-testid="notifications-popover"
      initial={prefersReducedMotion ? false : { opacity: 0, y: -8, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8, scale: 0.97 }}
      transition={{ duration: 0.16, ease: MOTION_EASINGS.standard }}
      className="w-full sm:w-96 max-h-[70vh] rounded-xl bg-surface-elevated border border-outline-subtle/80 shadow-2xl flex flex-col overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-outline-subtle/50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-headline text-title-md text-on-surface">Notifications</span>
          {unreadCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-electric-orange-soft text-electric-orange font-mono text-[10px] tabular-nums">
              {unreadCount} new
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="font-label text-label-sm text-electric-orange hover:underline"
            >
              Mark read
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-outline-subtle/40">
        {notifications.length === 0 ? (
          <div className="px-4 py-8 text-center flex flex-col gap-1">
            <span className="font-title text-body-md text-on-surface">All caught up</span>
            <span className="font-body text-body-sm text-on-surface-muted">
              Drive sync updates, imports, and security notices appear here.
            </span>
          </div>
        ) : (
          notifications.map((n) => (
            <div
              key={n.id}
              className={`px-4 py-3 flex items-start justify-between gap-3 ${
                n.read ? 'opacity-75' : 'bg-surface-secondary/25'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  {!n.read && (
                    <span className="w-1.5 h-1.5 rounded-full bg-electric-orange shrink-0" />
                  )}
                  <span className="font-title text-body-sm text-on-surface truncate">
                    {n.title}
                  </span>
                </div>
                <p className="font-body text-label-md text-on-surface-muted mt-0.5 break-words">
                  {n.detail}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onDismiss(n.id)}
                aria-label={`Dismiss notification: ${n.title}`}
                className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          ))
        )}
      </div>

      <div className="px-4 py-2.5 border-t border-outline-subtle/50 flex items-center justify-between gap-2 bg-surface/50">
        <button
          type="button"
          onClick={onOpenSettings}
          className="font-label text-label-sm text-on-surface-muted hover:text-on-surface"
        >
          Notification settings
        </button>
        {notifications.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="font-label text-label-sm text-on-surface-muted hover:text-error"
          >
            Clear all
          </button>
        )}
      </div>
    </motion.div>
  );
}
