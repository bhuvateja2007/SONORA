import { useOnlineStatus } from '../utils/useOnlineStatus';

interface OfflineIndicatorProps {
  offlineTrackCount: number;
  onOpenOfflineLibrary: () => void;
}

export function OfflineIndicator({
  offlineTrackCount,
  onOpenOfflineLibrary,
}: OfflineIndicatorProps) {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-3">
      <div
        role="status"
        aria-live="polite"
        data-testid="pwa-offline-banner"
        className="rounded-lg bg-surface-elevated border border-warning/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-body-sm"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="material-symbols-outlined text-title-md text-warning shrink-0">
            cloud_off
          </span>
          <span className="text-on-surface truncate">
            You&apos;re offline · {offlineTrackCount} downloaded{' '}
            {offlineTrackCount === 1 ? 'track' : 'tracks'} ready in local vault
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenOfflineLibrary}
          className="px-3 py-1 rounded-full bg-surface-secondary text-electric-orange font-label text-label-sm hover:opacity-90 whitespace-nowrap"
        >
          View Offline Tracks
        </button>
      </div>
    </div>
  );
}
