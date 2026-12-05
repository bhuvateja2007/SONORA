import { useEffect, useRef, useState } from 'react';
import { STITCH_IMAGES } from '../data/catalog';
import { LibraryFilter, NavTab, OwnerProfileSession } from '../types/music';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { ArtworkImage } from './ArtworkImage';
import { PWAInstallButton } from './PWAInstallButton';
import { SonoraIcon, SonoraIconName } from './SonoraIcons';

export interface DrawerNavItem {
  id: Exclude<NavTab, 'profile'>;
  label: string;
  icon: SonoraIconName;
}

/**
 * Exact primary navigation order for the SONORA slide-over Navigation Drawer.
 * Profile is deliberately anchored at the bottom footer of the drawer.
 */
export const DRAWER_NAV_ITEMS: readonly DrawerNavItem[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'discover', label: 'Discover', icon: 'discover' },
  { id: 'studio', label: 'Studio', icon: 'equalizer' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

const TAB_TITLES: Record<NavTab, string> = {
  home: 'Home',
  library: 'Library',
  discover: 'Discover',
  studio: 'Studio',
  settings: 'Settings',
  profile: 'Profile',
};

interface SidebarProps {
  activeTab: NavTab;
  isNowPlayingOpen: boolean;
  onSelectTab: (tab: NavTab) => void;
  onSelectSource: (filter: LibraryFilter) => void;
  driveCount: number;
  localCount: number;
  offlineGbLabel: string;
  ownerProfile?: OwnerProfileSession | null;
}

export function Sidebar({
  activeTab,
  isNowPlayingOpen,
  onSelectTab,
  onSelectSource,
  driveCount,
  localCount,
  offlineGbLabel,
  ownerProfile,
}: SidebarProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  // Close drawer on Escape & manage focus + scroll lock
  useEffect(() => {
    if (!isOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 30);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen]);

  // Close drawer automatically if full-screen Now Playing opens
  useEffect(() => {
    if (isNowPlayingOpen) {
      setIsOpen(false);
    }
  }, [isNowPlayingOpen]);

  const handleClose = () => {
    setIsOpen(false);
    window.setTimeout(() => triggerRef.current?.focus(), 20);
  };

  const handleNavigate = (tab: NavTab) => {
    onSelectTab(tab);
    setIsOpen(false);
  };

  const handleNavigateSource = (filter: LibraryFilter) => {
    onSelectSource(filter);
    setIsOpen(false);
  };

  const isProfileActive = !isNowPlayingOpen && activeTab === 'profile';

  return (
    <>
      {/* Compact Sticky Top Navigation Bar (All Breakpoints) */}
      {!isNowPlayingOpen && (
        <header
          data-testid="sonora-top-bar"
          className="sticky top-0 z-30 w-full bg-surface/92 backdrop-blur-md border-b border-outline-subtle/50 pt-safe pl-safe pr-safe"
        >
          <div className="max-w-7xl mx-auto h-14 px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
            {/* Left Zone: Compact Hamburger Trigger + Brand Wordmark */}
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                ref={triggerRef}
                type="button"
                data-testid="nav-drawer-trigger"
                aria-label={isOpen ? 'Close navigation menu' : 'Open navigation menu'}
                aria-expanded={isOpen}
                aria-controls="sonora-navigation-drawer"
                onClick={() => setIsOpen((open) => !open)}
                className="w-11 h-11 -ml-1.5 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-elevated active:scale-95 transition-all shrink-0"
              >
                <span className="material-symbols-outlined text-[24px]">
                  {isOpen ? 'close' : 'menu'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleNavigate('home')}
                aria-label="SONORA Home"
                className="flex items-center gap-2.5 text-left group min-w-0 py-1"
              >
                <span className="w-7 h-7 rounded-md bg-surface-elevated border border-outline-subtle/60 flex items-center justify-center shrink-0">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <rect x="3" y="10" width="2.6" height="4" rx="1.3" fill="#FF7138" fillOpacity="0.72" />
                    <rect x="7" y="7" width="2.6" height="10" rx="1.3" fill="#FF7138" fillOpacity="0.9" />
                    <rect x="11" y="4" width="2.6" height="16" rx="1.3" fill="#FF7138" />
                    <rect x="15" y="7.5" width="2.6" height="9" rx="1.3" fill="#FF7138" fillOpacity="0.9" />
                    <rect x="19" y="10" width="2.6" height="4" rx="1.3" fill="#FF7138" fillOpacity="0.72" />
                  </svg>
                </span>
                <span className="font-display text-[17px] tracking-tight text-on-surface group-hover:text-electric-orange transition-colors truncate">
                  SONORA
                </span>
              </button>
            </div>

            {/* Center Zone: Subtle Current Section Label */}
            <div className="hidden sm:flex items-center justify-center min-w-0">
              <span className="font-label text-label-md text-on-surface-muted truncate">
                {TAB_TITLES[activeTab]}
              </span>
            </div>

            {/* Right Zone: Install App (when eligible) + Active Status */}
            <div className="flex items-center gap-2 shrink-0">
              <PWAInstallButton variant="compact" />
              <span className="font-mono text-[11px] text-on-surface-muted tabular-nums px-2.5 py-1 rounded-full bg-surface-elevated border border-outline-subtle/50 hidden xs:inline-flex items-center gap-1.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    ownerProfile?.driveConnected ? 'bg-success' : 'bg-electric-orange'
                  }`}
                />
                <span>{ownerProfile?.driveConnected ? `Drive · ${driveCount}` : 'Personal Vault'}</span>
              </span>
            </div>
          </div>
        </header>
      )}

      {/* Slide-Over Navigation Drawer + Backdrop */}
      {isOpen && (
        <div className="fixed inset-0 z-50 flex">
          {/* Backdrop */}
          <div
            data-testid="nav-drawer-backdrop"
            onClick={handleClose}
            aria-hidden="true"
            className={`fixed inset-0 bg-black/70 backdrop-blur-[2px] ${
              prefersReducedMotion ? '' : 'sonora-backdrop-enter'
            }`}
          />

          {/* Drawer Surface */}
          <aside
            id="sonora-navigation-drawer"
            data-testid="nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            className={`relative z-10 w-[284px] sm:w-[304px] max-w-[85vw] h-[100dvh] bg-surface border-r border-outline-subtle/70 shadow-2xl flex flex-col pt-safe pb-safe pl-safe ${
              prefersReducedMotion ? '' : 'sonora-drawer-enter'
            }`}
          >
            {/* Drawer Header */}
            <div className="h-14 px-4 flex items-center justify-between border-b border-outline-subtle/50 shrink-0">
              <button
                type="button"
                onClick={() => handleNavigate('home')}
                className="flex items-center gap-2.5 text-left group"
              >
                <span className="w-7 h-7 rounded-md bg-surface-elevated border border-outline-subtle/60 flex items-center justify-center shrink-0">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <rect x="3" y="10" width="2.6" height="4" rx="1.3" fill="#FF7138" fillOpacity="0.72" />
                    <rect x="7" y="7" width="2.6" height="10" rx="1.3" fill="#FF7138" fillOpacity="0.9" />
                    <rect x="11" y="4" width="2.6" height="16" rx="1.3" fill="#FF7138" />
                    <rect x="15" y="7.5" width="2.6" height="9" rx="1.3" fill="#FF7138" fillOpacity="0.9" />
                    <rect x="19" y="10" width="2.6" height="4" rx="1.3" fill="#FF7138" fillOpacity="0.72" />
                  </svg>
                </span>
                <span className="font-display text-[17px] tracking-tight text-on-surface group-hover:text-electric-orange transition-colors">
                  SONORA
                </span>
              </button>

              <button
                ref={closeButtonRef}
                type="button"
                data-testid="nav-drawer-close"
                onClick={handleClose}
                aria-label="Close navigation menu"
                className="w-11 h-11 -mr-1.5 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated transition-colors"
              >
                <span className="material-symbols-outlined text-[22px]">close</span>
              </button>
            </div>

            {/* Scrollable Primary Navigation & Sources */}
            <div className="flex-1 overflow-y-auto px-3 py-4 flex flex-col gap-6">
              <nav aria-label="Primary navigation" className="flex flex-col gap-1">
                {DRAWER_NAV_ITEMS.map((item) => {
                  const active = !isNowPlayingOpen && activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`drawer-nav-${item.id}`}
                      onClick={() => handleNavigate(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`relative w-full min-h-[46px] flex items-center gap-3.5 px-3.5 py-2.5 rounded-lg text-left transition-colors duration-150 active:scale-[0.99] ${
                        active
                          ? 'bg-surface-elevated border border-outline-subtle/70 text-on-surface'
                          : 'text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated/70 border border-transparent'
                      }`}
                    >
                      <span className="flex items-center gap-3.5 min-w-0">
                        <SonoraIcon name={item.icon} size={20} active={active} />
                        <span className="font-label text-label-lg truncate">{item.label}</span>
                      </span>
                      {active && (
                        <span
                          aria-hidden="true"
                          className="ml-auto w-1.5 h-5 rounded-full bg-electric-orange"
                        />
                      )}
                    </button>
                  );
                })}
              </nav>

                {/* Personal Sources Quick Filters */}
                <div className="pt-4 border-t border-outline-subtle/50 flex flex-col gap-1">
                  <span className="px-3.5 pb-1 font-label text-label-sm uppercase tracking-wider text-on-surface-muted">
                    Sources
                  </span>
                  <button
                    type="button"
                    onClick={() => handleNavigateSource('drive')}
                    className="w-full min-h-[44px] flex items-center justify-between px-3.5 py-2 rounded-lg text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated/70 transition-colors"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <SonoraIcon name="drive" size={18} />
                      <span className="font-body text-body-md truncate">Google Drive</span>
                    </span>
                    <span className="font-mono text-mono-sm tabular-nums text-on-surface-muted">
                      {driveCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleNavigateSource('local')}
                    className="w-full min-h-[44px] flex items-center justify-between px-3.5 py-2 rounded-lg text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated/70 transition-colors"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <SonoraIcon name="local" size={18} />
                      <span className="font-body text-body-md truncate">Local Device</span>
                    </span>
                    <span className="font-mono text-mono-sm tabular-nums text-on-surface-muted">
                      {localCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleNavigateSource('offline')}
                    className="w-full min-h-[44px] flex items-center justify-between px-3.5 py-2 rounded-lg text-on-surface-muted hover:text-on-surface hover:bg-surface-elevated/70 transition-colors"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <SonoraIcon name="downloads" size={18} className="text-success" />
                      <span className="font-body text-body-md truncate">Offline Vault</span>
                    </span>
                    <span className="font-mono text-mono-sm tabular-nums text-success">
                      {offlineGbLabel}
                    </span>
                  </button>
                </div>

                {/* Contextual Mobile PWA Install CTA */}
                <PWAInstallButton variant="drawer" />
              </div>

              {/* Anchored Drawer Footer: Profile (Strictly Placed at Bottom of Navigation Drawer) */}
              <div
                data-testid="nav-drawer-profile-footer"
                className="p-3 border-t border-outline-subtle/60 bg-surface-elevated/35 shrink-0"
              >
                <button
                  type="button"
                  data-testid="drawer-nav-profile"
                  onClick={() => handleNavigate('profile')}
                  aria-current={isProfileActive ? 'page' : undefined}
                  className={`w-full min-h-[52px] flex items-center gap-3 p-2.5 rounded-xl border transition-colors text-left active:scale-[0.99] ${
                    isProfileActive
                      ? 'bg-surface-secondary border-electric-orange/70'
                      : 'bg-surface-elevated/80 border-outline-subtle/60 hover:bg-surface-secondary'
                  }`}
                >
                  <ArtworkImage
                    src={ownerProfile?.avatarUrl || STITCH_IMAGES.avatar}
                    alt={ownerProfile?.displayName || 'Profile'}
                    className="w-9 h-9 rounded-full object-cover shrink-0 border border-outline-subtle"
                    icon="person"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-title text-body-md text-on-surface truncate">
                      {ownerProfile?.authenticated ? ownerProfile.displayName : 'Profile'}
                    </div>
                    <div className="font-mono text-mono-sm text-on-surface-muted truncate">
                      {ownerProfile?.authenticated
                        ? ownerProfile.driveConnected
                          ? 'Owner · Drive Connected'
                          : 'Owner Session Active'
                        : 'Sign in · Owner Vault'}
                    </div>
                  </div>
                  <SonoraIcon
                    name="chevron_right"
                    size={16}
                    active={isProfileActive}
                    className="shrink-0 text-on-surface-muted"
                  />
                </button>
              </div>
            </aside>
          </div>
      )}
    </>
  );
}
