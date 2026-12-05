import { useState } from 'react';
import { usePWAInstall } from '../utils/usePWAInstall';

interface PWAInstallButtonProps {
  /** Compact button for header/drawer vs full informational card for Settings */
  variant?: 'compact' | 'drawer' | 'settings';
  className?: string;
}

export function PWAInstallButton({ variant = 'compact', className = '' }: PWAInstallButtonProps) {
  const { canInstall, isInstalled, isIOS, isAndroid, promptInstall } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [installFeedback, setInstallFeedback] = useState<string | null>(null);

  const handleInstallClick = async () => {
    setInstallFeedback(null);
    if (canInstall) {
      const outcome = await promptInstall();
      if (outcome === 'accepted') {
        setInstallFeedback('SONORA installation started.');
      } else if (outcome === 'dismissed') {
        setInstallFeedback('Install prompt dismissed. You can install anytime from Settings or your browser menu.');
      }
      return;
    }
    setShowGuideModal(true);
  };

  if (variant === 'settings') {
    return (
      <section
        aria-label="Mobile App and PWA Installation"
        data-testid="pwa-install-settings-card"
        className={`rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 flex flex-col gap-4 ${className}`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
              Progressive Web App · Home Screen Install
            </span>
            <h2 className="font-title text-title-lg text-on-surface mt-0.5">
              Install SONORA on Mobile &amp; Desktop
            </h2>
            <p className="font-body text-body-sm text-on-surface-muted mt-1 max-w-2xl">
              {isInstalled
                ? 'SONORA is currently running in standalone app mode.'
                : 'Install SONORA for standalone full-screen playback, app icon launch, and offline access to your downloaded IndexedDB tracks. Supported on Android Chrome, Edge, Samsung Internet, desktop Chrome/Edge, and iOS Safari (via Share → Add to Home Screen).'}
            </p>
          </div>

          <div className="shrink-0">
            {isInstalled ? (
              <span className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-success/15 border border-success/35 text-success font-label text-label-md">
                <span className="material-symbols-outlined text-title-md">check_circle</span>
                <span>Installed</span>
              </span>
            ) : canInstall ? (
              <button
                type="button"
                data-testid="pwa-install-primary-btn"
                onClick={() => void handleInstallClick()}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90 transition-opacity whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-title-md">install_mobile</span>
                <span>Install SONORA App</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="pwa-install-guide-btn"
                onClick={() => setShowGuideModal(true)}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-full bg-surface-secondary border border-outline-subtle text-on-surface hover:border-electric-orange font-label text-label-md transition-colors whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-title-md text-electric-orange">
                  {isIOS ? 'ios_share' : 'install_mobile'}
                </span>
                <span>{isIOS ? 'Add to Home Screen' : 'How to Install'}</span>
              </button>
            )}
          </div>
        </div>

        {installFeedback && (
          <p className="font-body text-body-sm text-on-surface-muted">{installFeedback}</p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-outline-subtle/40 text-body-sm">
          <div className="rounded-lg bg-surface-secondary/50 p-3">
            <div className="font-title text-label-md text-on-surface">Android (Chrome / Edge)</div>
            <p className="font-body text-label-sm text-on-surface-muted mt-1">
              Tap &ldquo;Install SONORA App&rdquo; or browser menu (⋮) → &ldquo;Install app&rdquo; / &ldquo;Add to Home screen&rdquo;.
            </p>
          </div>
          <div className="rounded-lg bg-surface-secondary/50 p-3">
            <div className="font-title text-label-md text-on-surface">iOS / iPadOS Safari</div>
            <p className="font-body text-label-sm text-on-surface-muted mt-1">
              Tap the Safari Share icon, then choose &ldquo;Add to Home Screen&rdquo;.
            </p>
          </div>
          <div className="rounded-lg bg-surface-secondary/50 p-3">
            <div className="font-title text-label-md text-on-surface">Desktop Chrome / Edge</div>
            <p className="font-body text-label-sm text-on-surface-muted mt-1">
              Click the install icon in the browser address bar or &ldquo;Install SONORA App&rdquo;.
            </p>
          </div>
        </div>

        {showGuideModal && (
          <InstallGuideModal
            isIOS={isIOS}
            isAndroid={isAndroid}
            onClose={() => setShowGuideModal(false)}
          />
        )}
      </section>
    );
  }

  // Hide compact/drawer trigger when already running standalone
  if (isInstalled) return null;

  // In compact header mode, only show when native install prompt is ready or on iOS
  if (variant === 'compact' && !canInstall && !isIOS) {
    return null;
  }

  if (variant === 'drawer') {
    if (!canInstall && !isIOS && !isAndroid) return null;
    return (
      <>
        <button
          type="button"
          data-testid="drawer-pwa-install-btn"
          onClick={() => void handleInstallClick()}
          className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-electric-orange-soft border border-electric-orange/35 text-electric-orange hover:bg-electric-orange/20 font-label text-label-md transition-colors text-left ${className}`}
        >
          <span className="material-symbols-outlined text-title-lg shrink-0">
            {isIOS ? 'ios_share' : 'install_mobile'}
          </span>
          <span className="truncate">
            {canInstall ? 'Install SONORA App' : isIOS ? 'Add to Home Screen' : 'Install App'}
          </span>
        </button>
        {showGuideModal && (
          <InstallGuideModal
            isIOS={isIOS}
            isAndroid={isAndroid}
            onClose={() => setShowGuideModal(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        data-testid="header-pwa-install-btn"
        onClick={() => void handleInstallClick()}
        className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-full bg-electric-orange-soft border border-electric-orange/40 text-electric-orange hover:bg-electric-orange/20 font-label text-label-sm transition-colors whitespace-nowrap ${className}`}
      >
        <span className="material-symbols-outlined text-title-md">
          {isIOS ? 'ios_share' : 'install_mobile'}
        </span>
        <span className="hidden sm:inline">{canInstall ? 'Install App' : 'Add to Home'}</span>
      </button>
      {showGuideModal && (
        <InstallGuideModal
          isIOS={isIOS}
          isAndroid={isAndroid}
          onClose={() => setShowGuideModal(false)}
        />
      )}
    </>
  );
}

function InstallGuideModal({
  isIOS,
  isAndroid,
  onClose,
}: {
  isIOS: boolean;
  isAndroid: boolean;
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sonora-pwa-guide-title"
      onClick={onClose}
      className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl bg-surface-elevated border border-outline-subtle p-6 flex flex-col gap-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
              Install SONORA
            </span>
            <h3 id="sonora-pwa-guide-title" className="font-headline text-title-lg text-on-surface mt-0.5">
              {isIOS
                ? 'Add SONORA to iPhone / iPad'
                : isAndroid
                  ? 'Install SONORA on Android'
                  : 'Install SONORA Web App'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install instructions"
            className="w-9 h-9 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary"
          >
            <span className="material-symbols-outlined text-title-lg">close</span>
          </button>
        </div>

        {isIOS ? (
          <ol className="flex flex-col gap-2.5 text-body-sm text-on-surface-muted list-decimal list-inside">
            <li>Open SONORA in Safari on your iPhone or iPad.</li>
            <li>Tap the <strong className="text-on-surface">Share</strong> icon in Safari&apos;s toolbar.</li>
            <li>Scroll down and tap <strong className="text-on-surface">Add to Home Screen</strong>.</li>
            <li>Tap <strong className="text-on-surface">Add</strong> to launch SONORA in standalone mode.</li>
          </ol>
        ) : (
          <ol className="flex flex-col gap-2.5 text-body-sm text-on-surface-muted list-decimal list-inside">
            <li>Open SONORA over HTTPS in Chrome, Edge, or Samsung Internet.</li>
            <li>Tap your browser&apos;s menu (<strong className="text-on-surface">⋮</strong>) or address-bar install icon.</li>
            <li>Select <strong className="text-on-surface">Install app</strong> or <strong className="text-on-surface">Add to Home screen</strong>.</li>
            <li>Downloaded IndexedDB tracks stay playable even when you go offline.</li>
          </ol>
        )}

        <p className="font-mono text-[11px] text-on-surface-muted border-t border-outline-subtle/50 pt-3">
          Installation availability depends on browser support (HTTPS required in production).
        </p>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-5 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
