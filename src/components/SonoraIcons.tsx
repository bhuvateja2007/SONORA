import { SVGProps } from 'react';
import { motion } from 'motion/react';
import { useMotionPreferences } from '../utils/useMotionPreferences';

/**
 * SONORA — Custom SVG Icon System (Phase 2.6 & 2.7)
 * Includes the 5 primary normalized custom SVG icons:
 * 1. NotificationBellIcon (Notification bell)
 * 2. HomeIcon (Home)
 * 3. ProfileIcon (Profile)
 * 4. SearchIcon (Search)
 * 5. TrashDeleteIcon (Delete / Trash)
 * Plus a unified stroke-coherent icon language for the entire SONORA ecosystem.
 */

export type SonoraIconName =
  | 'home'
  | 'library'
  | 'discover'
  | 'profile'
  | 'notifications'
  | 'search'
  | 'settings'
  | 'drive'
  | 'local'
  | 'downloads'
  | 'play'
  | 'pause'
  | 'prev'
  | 'next'
  | 'shuffle'
  | 'repeat'
  | 'repeat_one'
  | 'favourite'
  | 'queue'
  | 'lyrics'
  | 'volume'
  | 'volume_mute'
  | 'output'
  | 'equalizer'
  | 'spatial'
  | 'noise_reduction'
  | 'playlist'
  | 'add'
  | 'remove'
  | 'delete'
  | 'share'
  | 'shield'
  | 'chevron_left'
  | 'chevron_right'
  | 'chevron_down';

export interface SonoraIconProps extends SVGProps<SVGSVGElement> {
  name: SonoraIconName;
  size?: number;
  active?: boolean;
  filled?: boolean;
  strokeWidth?: number;
}

export function NotificationBellIcon({
  size = 20,
  active = false,
  strokeWidth = 1.85,
  className = '',
  ...rest
}: Omit<SonoraIconProps, 'name'>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`transition-colors duration-150 ${
        active ? 'text-electric-orange' : 'text-current'
      } ${className}`}
      {...rest}
    >
      <path
        d="M18 8.4C18 5.08629 15.3137 2.4 12 2.4C8.68629 2.4 6 5.08629 6 8.4C6 15.1 3.3 16.9 3.3 16.9H20.7C20.7 16.9 18 15.1 18 8.4Z"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.16 : 0}
      />
      <path
        d="M13.73 20.4C13.5542 20.7031 13.3019 20.9547 12.9982 21.1295C12.6946 21.3044 12.3504 21.3965 12 21.3965C11.6496 21.3965 11.3054 21.3044 11.0018 21.1295C10.6982 20.9547 10.4458 20.7031 10.27 20.4"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function HomeSvgIcon({
  size = 20,
  active = false,
  strokeWidth = 1.85,
  className = '',
  ...rest
}: Omit<SonoraIconProps, 'name'>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`transition-colors duration-150 ${
        active ? 'text-electric-orange' : 'text-current'
      } ${className}`}
      {...rest}
    >
      <path
        d="M3.5 10.2L12 3.2L20.5 10.2V19.6C20.5 20.3732 19.8732 21 19.1 21H4.9C4.1268 21 3.5 20.3732 3.5 19.6V10.2Z"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.16 : 0}
      />
      <path
        d="M9.2 21V13.6C9.2 13.0477 9.64772 12.6 10.2 12.6H13.8C14.3523 12.6 14.8 13.0477 14.8 13.6V21"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ProfileSvgIcon({
  size = 20,
  active = false,
  strokeWidth = 1.85,
  className = '',
  ...rest
}: Omit<SonoraIconProps, 'name'>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`transition-colors duration-150 ${
        active ? 'text-electric-orange' : 'text-current'
      } ${className}`}
      {...rest}
    >
      <circle
        cx="12"
        cy="7.8"
        r="4.1"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.18 : 0}
      />
      <path
        d="M4.5 20.4C4.5 16.8654 7.85786 14.2 12 14.2C16.1421 14.2 19.5 16.8654 19.5 20.4"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SearchSvgIcon({
  size = 20,
  active = false,
  strokeWidth = 1.85,
  className = '',
  ...rest
}: Omit<SonoraIconProps, 'name'>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`transition-colors duration-150 ${
        active ? 'text-electric-orange' : 'text-current'
      } ${className}`}
      {...rest}
    >
      <circle
        cx="11"
        cy="11"
        r="7.2"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M20.4 20.4L16.35 16.35"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TrashDeleteSvgIcon({
  size = 20,
  active = false,
  strokeWidth = 1.85,
  className = '',
  ...rest
}: Omit<SonoraIconProps, 'name'>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`transition-colors duration-150 ${
        active ? 'text-error' : 'text-current'
      } ${className}`}
      {...rest}
    >
      <path
        d="M3.8 6.4H20.2"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8.6 6.4V4.4C8.6 3.73726 9.13726 3.2 9.8 3.2H14.2C14.8627 3.2 15.4 3.73726 15.4 4.4V6.4M18.2 6.4V19.4C18.2 20.2837 17.4837 21 16.6 21H7.4C6.51634 21 5.8 20.2837 5.8 19.4V6.4H18.2Z"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M10 11.2V16.4M14 11.2V16.4"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Unified SONORA Icon Renderer for all 29 required application icons.
 */
export function SonoraIcon({
  name,
  size = 20,
  active = false,
  filled = false,
  strokeWidth = 1.85,
  className = '',
  ...rest
}: SonoraIconProps) {
  if (name === 'notifications') {
    return (
      <NotificationBellIcon
        size={size}
        active={active}
        strokeWidth={strokeWidth}
        className={className}
        {...rest}
      />
    );
  }
  if (name === 'home') {
    return (
      <HomeSvgIcon
        size={size}
        active={active}
        strokeWidth={strokeWidth}
        className={className}
        {...rest}
      />
    );
  }
  if (name === 'profile') {
    return (
      <ProfileSvgIcon
        size={size}
        active={active}
        strokeWidth={strokeWidth}
        className={className}
        {...rest}
      />
    );
  }
  if (name === 'search') {
    return (
      <SearchSvgIcon
        size={size}
        active={active}
        strokeWidth={strokeWidth}
        className={className}
        {...rest}
      />
    );
  }
  if (name === 'delete') {
    return (
      <TrashDeleteSvgIcon
        size={size}
        active={active}
        strokeWidth={strokeWidth}
        className={className}
        {...rest}
      />
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`transition-colors duration-150 ${
        active ? 'text-electric-orange' : 'text-current'
      } ${className}`}
      {...rest}
    >
      {name === 'library' && (
        <>
          <path
            d="M4.5 5.5V18.5M9 5.5V18.5M13.8 6L19.5 18.2"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="3.5"
            y="4"
            width="17"
            height="16"
            rx="2.5"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            fill={active ? 'currentColor' : 'none'}
            fillOpacity={active ? 0.14 : 0}
          />
        </>
      )}

      {name === 'discover' && (
        <>
          <circle
            cx="12"
            cy="12"
            r="8.5"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            fill={active ? 'currentColor' : 'none'}
            fillOpacity={active ? 0.14 : 0}
          />
          <polygon
            points="15.8,8.2 13.6,13.6 8.2,15.8 10.4,10.4"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
            fill={active ? 'currentColor' : 'none'}
          />
        </>
      )}

      {name === 'settings' && (
        <>
          <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth={strokeWidth} />
          <path
            d="M19.4 15A1.65 1.65 0 0 0 19.73 16.82L19.79 16.88A2 2 0 1 1 16.96 19.71L16.9 19.65A1.65 1.65 0 0 0 15.08 19.32A1.65 1.65 0 0 0 14 20.83V21A2 2 0 1 1 10 21V20.91A1.65 1.65 0 0 0 8.92 19.4A1.65 1.65 0 0 0 7.1 19.73L7.04 19.79A2 2 0 1 1 4.21 16.96L4.27 16.9A1.65 1.65 0 0 0 4.6 15.08A1.65 1.65 0 0 0 3.09 14H3A2 2 0 1 1 3 10H3.09A1.65 1.65 0 0 0 4.6 8.92A1.65 1.65 0 0 0 4.27 7.1L4.21 7.04A2 2 0 1 1 7.04 4.21L7.1 4.27A1.65 1.65 0 0 0 8.92 4.6H9A1.65 1.65 0 0 0 10 3.09V3A2 2 0 1 1 14 3V3.09A1.65 1.65 0 0 0 15.08 4.6A1.65 1.65 0 0 0 16.9 4.27L16.96 4.21A2 2 0 1 1 19.79 7.04L19.73 7.1A1.65 1.65 0 0 0 19.4 8.92V9A1.65 1.65 0 0 0 20.91 10H21A2 2 0 1 1 21 14H20.91A1.65 1.65 0 0 0 19.4 15Z"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {name === 'drive' && (
        <path
          d="M6.8 18.5H17.6C19.7 18.5 21.4 16.8 21.4 14.7C21.4 12.8 19.9 11.2 18 11C17.3 7.8 14.5 5.5 11.2 5.5C7.4 5.5 4.3 8.6 4.3 12.4C3.2 13.1 2.5 14.3 2.5 15.7C2.5 17.3 3.8 18.5 5.4 18.5H6.8Z"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {name === 'local' && (
        <>
          <rect
            x="3"
            y="4.5"
            width="18"
            height="12"
            rx="2"
            stroke="currentColor"
            strokeWidth={strokeWidth}
          />
          <path
            d="M8 19.5H16M12 16.5V19.5"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </>
      )}

      {name === 'downloads' && (
        <path
          d="M12 4.5V15M12 15L7.8 10.8M12 15L16.2 10.8M5 19.2H19"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {name === 'play' && (
        <polygon
          points="7,5 19,12 7,19"
          fill={filled || active ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinejoin="round"
        />
      )}

      {name === 'pause' && (
        <>
          <rect
            x="6.5"
            y="5"
            width="3.6"
            height="14"
            rx="1"
            fill={filled || active ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth={strokeWidth}
          />
          <rect
            x="13.9"
            y="5"
            width="3.6"
            height="14"
            rx="1"
            fill={filled || active ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth={strokeWidth}
          />
        </>
      )}

      {name === 'prev' && (
        <>
          <path
            d="M6 6V18"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <polygon
            points="18,6 9.5,12 18,18"
            fill={filled ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
        </>
      )}

      {name === 'next' && (
        <>
          <path
            d="M18 6V18"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
          <polygon
            points="6,6 14.5,12 6,18"
            fill={filled ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
        </>
      )}

      {name === 'shuffle' && (
        <path
          d="M16 3H21V8M4 20L21 3M21 16V21H16M15 15L21 21M4 4L9 9"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {(name === 'repeat' || name === 'repeat_one') && (
        <>
          <path
            d="M17 2L21 6L17 10M3 11V9A4 4 0 0 1 7 5H21M7 22L3 18L7 14M21 13V15A4 4 0 0 1 17 19H3"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {name === 'repeat_one' && (
            <path
              d="M12 9.5V14.5"
              stroke="currentColor"
              strokeWidth={strokeWidth}
              strokeLinecap="round"
            />
          )}
        </>
      )}

      {name === 'favourite' && (
        <path
          d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"
          fill={filled || active ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {name === 'queue' && (
        <path
          d="M4 6H20M4 12H14M4 18H14M18 14V20M18 14L21 16"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {name === 'lyrics' && (
        <path
          d="M4 7H16M4 12H20M4 17H12"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {name === 'volume' && (
        <path
          d="M11 5L6 9H2V15H6L11 19V5ZM15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {name === 'volume_mute' && (
        <path
          d="M11 5L6 9H2V15H6L11 19V5ZM22 9L16 15M16 9L22 15"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {name === 'output' && (
        <>
          <rect
            x="5"
            y="3"
            width="14"
            height="18"
            rx="2"
            stroke="currentColor"
            strokeWidth={strokeWidth}
          />
          <circle cx="12" cy="14" r="3.5" stroke="currentColor" strokeWidth={strokeWidth} />
          <circle cx="12" cy="7" r="1" fill="currentColor" />
        </>
      )}

      {(name === 'equalizer' || name === 'spatial') && (
        <path
          d="M4 10V14M8 6V18M12 3V21M16 7V17M20 10V14"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
      )}

      {name === 'noise_reduction' && (
        <>
          <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth={strokeWidth} />
          <path
            d="M7.5 12C9 9.5 10.5 14.5 12 12C13.5 9.5 15 14.5 16.5 12"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </>
      )}

      {name === 'playlist' && (
        <path
          d="M3 6H15M3 12H15M3 18H11M18 11V19M15 16H21"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
      )}

      {name === 'add' && (
        <path
          d="M12 5V19M5 12H19"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
      )}

      {name === 'remove' && (
        <path
          d="M5 12H19"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
      )}

      {name === 'share' && (
        <path
          d="M4 12V20A2 2 0 0 0 6 22H18A2 2 0 0 0 20 20V12M16 6L12 2L8 6M12 2V15"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {name === 'shield' && (
        <path
          d="M12 22S20 18 20 12V5L12 2L4 5V12C4 18 12 22 12 22Z"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {name === 'chevron_left' && (
        <path
          d="M15 18L9 12L15 6"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {name === 'chevron_right' && (
        <path
          d="M9 18L15 12L9 6"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {name === 'chevron_down' && (
        <path
          d="M6 9L12 15L18 9"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

/**
 * Interactive Icon Button wrapper with SONORA state feedback:
 * - Inactive: muted secondary text colour
 * - Active: SONORA electric orange
 * - Hover: subtle colour transition
 * - Pressed: refined scale feedback
 */
export function SonoraIconButton({
  icon,
  label,
  active = false,
  onClick,
  size = 20,
  className = '',
  badgeCount,
}: {
  icon: SonoraIconName;
  label: string;
  active?: boolean;
  onClick?: () => void;
  size?: number;
  className?: string;
  badgeCount?: number;
}) {
  const { prefersReducedMotion } = useMotionPreferences();
  return (
    <motion.button
      type="button"
      whileTap={prefersReducedMotion ? undefined : { scale: 0.91 }}
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      className={`relative inline-flex items-center justify-center w-10 h-10 rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric-orange ${
        active
          ? 'bg-electric-orange-soft text-electric-orange'
          : 'bg-surface-elevated text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary'
      } ${className}`}
    >
      <SonoraIcon name={icon} size={size} active={active} />
      {typeof badgeCount === 'number' && badgeCount > 0 && (
        <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-electric-orange text-on-electric-orange font-mono text-[10px] font-semibold flex items-center justify-center tabular-nums">
          {badgeCount}
        </span>
      )}
    </motion.button>
  );
}
