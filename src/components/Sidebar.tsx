import { motion } from 'motion/react';
import { STITCH_IMAGES } from '../data/catalog';
import { LibraryFilter, NavTab, OwnerProfileSession } from '../types/music';
import { MOTION_SPRINGS } from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { ArtworkImage } from './ArtworkImage';
import { SonoraIcon, SonoraIconName } from './SonoraIcons';

interface SidebarProps {
  activeTab: NavTab;
  isNowPlayingOpen: boolean;
  onSelectTab: (tab: NavTab) => void;
  onSelectSource?: (filter: LibraryFilter) => void;
  driveCount?: number;
  localCount?: number;
  offlineGbLabel?: string;
  ownerProfile?: OwnerProfileSession | null;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: SonoraIconName }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'discover', label: 'Discover', icon: 'discover' },
  { id: 'profile', label: 'Profile', icon: 'profile' },
  { id: 'studio', label: 'Studio', icon: 'equalizer' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

export function Sidebar({
  activeTab,
  isNowPlayingOpen,
  onSelectTab,
  ownerProfile,
}: SidebarProps) {
  const { prefersReducedMotion } = useMotionPreferences();

  return (
    <aside
      aria-label="Primary sidebar"
      className="hidden md:flex w-60 shrink-0 min-h-screen bg-surface-elevated border-r border-outline-subtle/60 flex-col justify-between p-5 sticky top-0 h-screen z-20 select-none"
    >
      <div className="flex flex-col gap-7">
        {/* Brand Mark */}
        <motion.button
          type="button"
          whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
          onClick={() => onSelectTab('home')}
          className="flex items-center gap-3 px-2.5 py-1.5 text-left rounded-DEFAULT transition-colors hover:bg-surface-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric-orange"
        >
          <div className="w-8 h-8 rounded-md bg-electric-orange flex items-center justify-center text-on-electric-orange shrink-0 shadow-sm">
            <SonoraIcon name="equalizer" size={18} />
          </div>
          <span className="font-display text-title-lg tracking-tight text-on-surface whitespace-nowrap">
            SONORA
          </span>
        </motion.button>

        {/* Primary Navigation with animated active indicator pill & crisp icon alignment */}
        <nav aria-label="Main menu">
          <ul className="flex flex-col gap-1.5">
            {NAV_ITEMS.map((item) => {
              const isActive = !isNowPlayingOpen && activeTab === item.id;
              return (
                <li key={item.id} className="relative">
                  {isActive && (
                    <motion.div
                      layoutId={prefersReducedMotion ? undefined : 'desktop-sidebar-active-pill'}
                      transition={MOTION_SPRINGS.snappy}
                      className="absolute inset-0 rounded-DEFAULT bg-surface-secondary border border-outline-subtle/50"
                    />
                  )}
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
                    onClick={() => onSelectTab(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative z-10 w-full min-h-[42px] flex items-center gap-3 px-3 py-2.5 rounded-DEFAULT font-label text-label-lg transition-colors duration-150 ease-out whitespace-nowrap ${
                      isActive
                        ? 'text-on-surface'
                        : 'text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary/40'
                    }`}
                  >
                    <span className="w-5 h-5 flex items-center justify-center shrink-0">
                      <SonoraIcon name={item.icon} size={20} active={isActive} />
                    </span>
                    <span className="truncate">{item.label}</span>
                  </motion.button>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>

      {/* Owner Profile Footer Button */}
      <motion.button
        type="button"
        whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
        onClick={() => onSelectTab('profile')}
        aria-current={!isNowPlayingOpen && activeTab === 'profile' ? 'page' : undefined}
        className={`w-full min-h-[48px] flex items-center gap-3 p-2.5 rounded-DEFAULT border transition-colors duration-150 text-left ${
          !isNowPlayingOpen && activeTab === 'profile'
            ? 'bg-surface-secondary border-outline-subtle/60'
            : 'border-transparent hover:bg-surface-secondary/60'
        }`}
      >
        <ArtworkImage
          src={ownerProfile?.avatarUrl || STITCH_IMAGES.avatar}
          alt="Owner profile avatar"
          className="w-9 h-9 rounded-full object-cover shrink-0 border border-outline-subtle/60"
          icon="person"
        />
        <div className="min-w-0 flex flex-col">
          <span className="font-label text-label-lg text-on-surface truncate">
            {ownerProfile?.authenticated ? ownerProfile.displayName : 'Owner Locked'}
          </span>
          <span className="font-body text-label-sm text-on-surface-muted truncate">
            {ownerProfile?.authenticated
              ? ownerProfile.driveConnected
                ? 'Owner · Drive Connected'
                : 'Owner · Personal Vault'
              : 'Sign in required'}
          </span>
        </div>
      </motion.button>
    </aside>
  );
}
