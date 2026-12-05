import { FormEvent, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { STITCH_IMAGES } from '../data/catalog';
import {
  ListeningSessionRecord,
  OwnerProfileSession,
  Track,
} from '../types/music';
import { resolveLiveTrackArtwork } from '../utils/artworkManager';
import {
  canNavigateToMonth,
  formatListeningDurationHuman,
  formatMonthKeyLabel,
  MonthlyDashboardStats,
  stepMonthKey,
  toLocalMonthKey,
} from '../utils/listeningAnalytics';
import {
  MOTION_DURATIONS,
  MOTION_EASINGS,
  MOTION_SPRINGS,
  SECTION_ITEM_VARIANTS,
  SECTION_STAGGER_VARIANTS,
} from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { ArtworkImage } from './ArtworkImage';
import { SonoraIcon } from './SonoraIcons';

/**
 * Rolling Numerical Counter (Phase 2.9)
 * Smoothly interpolates and animates numerical changes tied strictly to real analytics data.
 */
function RollingNumber({
  value,
  decimals = 0,
  suffix = '',
  className = '',
}: {
  value: number;
  decimals?: number;
  suffix?: string;
  className?: string;
}) {
  const { shouldAnimate } = useMotionPreferences();
  const [displayValue, setDisplayValue] = useState(value);

  useEffect(() => {
    if (!shouldAnimate) {
      setDisplayValue(value);
      return;
    }

    const startValue = displayValue;
    const delta = value - startValue;
    if (Math.abs(delta) < 0.001) {
      setDisplayValue(value);
      return;
    }

    const durationMs = 420;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(startValue + delta * eased);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setDisplayValue(value);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [value, shouldAnimate]);

  return (
    <span className={`tabular-nums ${className}`}>
      {displayValue.toFixed(decimals)}
      {suffix}
    </span>
  );
}

/**
 * Animated Circular Progress Ring (Phase 2.9)
 * Visualizes real monthly listening progress without fabricating goals or fake numbers.
 */
function CircularListeningRing({
  minutes,
  sessionsCount,
  uniqueSongs,
}: {
  minutes: number;
  sessionsCount: number;
  uniqueSongs: number;
}) {
  const { prefersReducedMotion } = useMotionPreferences();
  const size = 148;
  const strokeWidth = 10;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  // Scale ring smoothly across 60 minutes (1 hour reference ring)
  const ratio = minutes <= 0 ? 0 : Math.min(1, Math.max(0.08, minutes / 60));
  const strokeDashoffset = circumference * (1 - ratio);

  return (
    <div className="relative inline-flex items-center justify-center shrink-0">
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#202025"
          strokeWidth={strokeWidth}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#FF7138"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={prefersReducedMotion ? false : { strokeDashoffset: circumference }}
          animate={{ strokeDashoffset }}
          transition={{ duration: 0.65, ease: MOTION_EASINGS.cinematic }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
        <span className="font-mono text-headline-sm text-on-surface font-semibold tabular-nums">
          <RollingNumber value={minutes} decimals={minutes > 0 && minutes < 10 ? 1 : 0} />
          <span className="text-mono-sm text-on-surface-muted ml-0.5">min</span>
        </span>
        <span className="font-label text-label-sm text-on-surface-muted mt-0.5">
          {sessionsCount} {sessionsCount === 1 ? 'session' : 'sessions'} · {uniqueSongs}{' '}
          {uniqueSongs === 1 ? 'song' : 'songs'}
        </span>
      </div>
    </div>
  );
}

let hasPlayedProfileEntrance = false;

interface ProfileDashboardViewProps {
  ownerProfile: OwnerProfileSession | null;
  hasPasscodeConfigured: boolean;
  stats: MonthlyDashboardStats;
  recentSessions: ListeningSessionRecord[];
  selectedPeriod: string; // 'YYYY-MM' or 'all-time'
  tracks: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  onSelectPeriod: (period: string) => void;
  onPlayTrack: (track: Track) => void;
  onVerifyOwner: (payload: {
    email: string;
    passcode?: string;
    googleAccessToken?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onGoogleOwnerSignIn?: () => Promise<{ ok: boolean; message: string }>;
  onClaimPasscode: (newPasscode: string) => Promise<{ ok: boolean; error?: string }>;
  onLogout: () => Promise<void>;
  onRevokeGoogle: () => Promise<void>;
  onReconnectDrive: () => Promise<void>;
  onDeleteAllHistory: () => Promise<void>;
}

export function ProfileDashboardView({
  ownerProfile,
  hasPasscodeConfigured,
  stats,
  recentSessions,
  selectedPeriod,
  tracks,
  currentTrack,
  isPlaying,
  onSelectPeriod,
  onPlayTrack,
  onVerifyOwner,
  onGoogleOwnerSignIn,
  onClaimPasscode,
  onLogout,
  onRevokeGoogle,
  onReconnectDrive,
  onDeleteAllHistory,
}: ProfileDashboardViewProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  const [shouldRunInitialStagger] = useState(() => {
    if (hasPlayedProfileEntrance) return false;
    hasPlayedProfileEntrance = true;
    return true;
  });

  const [activityMode, setActivityMode] = useState<'daily' | 'weekly' | 'trends'>('daily');
  const [rankingTab, setRankingTab] = useState<'songs' | 'artists' | 'albums'>('songs');

  // Auth / Security testing & verification form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPasscode, setLoginPasscode] = useState('');
  const [authFeedback, setAuthFeedback] = useState<{
    type: 'error' | 'success';
    text: string;
  } | null>(null);
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);

  // Passcode claim modal / inline state
  const [claimPassInput, setClaimPassInput] = useState('');
  const [showDeleteConfirmModal, setShowDeleteConfirmModal] = useState(false);
  const [showRevokeConfirmModal, setShowRevokeConfirmModal] = useState(false);

  const tzOffset = new Date().getTimezoneOffset();
  const nowMs = Date.now();
  const currentMonthKey = toLocalMonthKey(nowMs, tzOffset);
  const prevMonthKey = stepMonthKey(currentMonthKey, -1);
  const earlierMonthKey = stepMonthKey(currentMonthKey, -2);

  const activeMonthForStepping =
    selectedPeriod === 'all-time' ? currentMonthKey : selectedPeriod;
  const nextCandidateMonth = stepMonthKey(activeMonthForStepping, 1);
  const canStepForward =
    selectedPeriod !== 'all-time' &&
    canNavigateToMonth(nextCandidateMonth, nowMs, tzOffset);

  const handleStepPrevMonth = () => {
    const target = stepMonthKey(activeMonthForStepping, -1);
    onSelectPeriod(target);
  };

  const handleStepNextMonth = () => {
    if (!canStepForward) return;
    onSelectPeriod(nextCandidateMonth);
  };

  const handleOwnerSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setAuthFeedback(null);
    setIsSubmittingAuth(true);
    try {
      const res = await onVerifyOwner({
        email: loginEmail.trim(),
        passcode: loginPasscode || undefined,
      });
      if (!res.ok) {
        setAuthFeedback({
          type: 'error',
          text: res.error || 'Owner authentication rejected by server allowlist.',
        });
      } else {
        setAuthFeedback({
          type: 'success',
          text: 'Verified sole owner identity on server.',
        });
        setLoginPasscode('');
      }
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const handleDirectGoogleOwnerSignIn = async () => {
    if (!onGoogleOwnerSignIn) return;
    setAuthFeedback(null);
    setIsSubmittingAuth(true);
    try {
      const res = await onGoogleOwnerSignIn();
      setAuthFeedback({
        type: res.ok ? 'success' : 'error',
        text: res.message,
      });
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const handleClaimPasscodeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthFeedback(null);
    const res = await onClaimPasscode(claimPassInput);
    if (!res.ok) {
      setAuthFeedback({
        type: 'error',
        text: res.error || 'Failed to save owner passcode.',
      });
    } else {
      setClaimPassInput('');
      setAuthFeedback({
        type: 'success',
        text: 'Owner passcode hashed with scrypt and locked on server.',
      });
    }
  };

  // Locked / Signed-Out Owner Gate
  if (!ownerProfile || !ownerProfile.authenticated) {
    return (
      <div className="px-4 md:px-8 pt-10 pb-36 w-full max-w-xl mx-auto flex flex-col gap-6 min-w-0">
        <div className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 sm:p-8 flex flex-col gap-6 min-w-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-full bg-electric-orange-soft text-electric-orange flex items-center justify-center shrink-0">
              <SonoraIcon name="shield" size={24} active />
            </div>
            <div>
              <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                Private Single-Owner Vault
              </span>
              <h1 className="font-display text-headline-md text-on-surface">
                SONORA Owner Authentication
              </h1>
            </div>
          </div>

          <p className="font-body text-body-md text-on-surface-muted">
            This personal listening ecosystem is locked to the sole authorized owner allowlist on
            the backend. Unauthorized Google accounts are strictly rejected with HTTP 403.
          </p>

          {authFeedback && (
            <div
              role="alert"
              className={`rounded-lg p-3.5 text-body-sm border ${
                authFeedback.type === 'error'
                  ? 'bg-error/15 border-error/50 text-error'
                  : 'bg-success/15 border-success/50 text-success'
              }`}
            >
              {authFeedback.text}
            </div>
          )}

          {onGoogleOwnerSignIn && (
            <div className="flex flex-col gap-3 pb-4 border-b border-outline-subtle">
              <button
                type="button"
                disabled={isSubmittingAuth}
                onClick={handleDirectGoogleOwnerSignIn}
                data-testid="profile-google-signin-btn"
                className="gsi-material-button w-full inline-flex items-center justify-center gap-3 px-5 py-3 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-lg hover:opacity-95 transition-opacity disabled:opacity-60"
              >
                <svg
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  className="w-4 h-4 bg-white rounded-full p-0.5 shrink-0"
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                <span>
                  {isSubmittingAuth
                    ? 'Signing in with Google...'
                    : 'Sign in with Google & Connect Drive'}
                </span>
              </button>
              <p className="text-body-sm text-on-surface-muted text-center">
                Recommended: authenticates your owner Google account and restores Drive streaming in one step. Or verify below with email &amp; passcode.
              </p>
            </div>
          )}

          <form onSubmit={handleOwnerSignIn} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="owner-email-input"
                className="font-label text-label-md text-on-surface"
              >
                Google Account Email
              </label>
              <input
                id="owner-email-input"
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="Authorized Google owner email"
                className="w-full px-4 py-2.5 rounded-lg bg-surface-secondary border border-outline-subtle text-body-md text-on-surface focus:outline-none focus:border-electric-orange"
              />
            </div>

            {hasPasscodeConfigured && (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="owner-passcode-input"
                  className="font-label text-label-md text-on-surface"
                >
                  Owner Passcode
                </label>
                <input
                  id="owner-passcode-input"
                  type="password"
                  required
                  value={loginPasscode}
                  onChange={(e) => setLoginPasscode(e.target.value)}
                  placeholder="Enter owner passcode"
                  className="w-full px-4 py-2.5 rounded-lg bg-surface-secondary border border-outline-subtle text-body-md text-on-surface focus:outline-none focus:border-electric-orange"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={isSubmittingAuth}
                className={
                  onGoogleOwnerSignIn
                    ? 'inline-flex items-center justify-center gap-2 max-w-full px-4 sm:px-5 py-2.5 rounded-full bg-surface-secondary border border-outline-subtle text-on-surface hover:border-electric-orange font-label text-label-md transition-colors text-center'
                    : 'gsi-material-button inline-flex items-center justify-center gap-3 max-w-full px-4 sm:px-5 py-2.5 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md sm:text-label-lg hover:opacity-95 transition-opacity text-center'
                }
              >
                <span>
                  {isSubmittingAuth
                    ? 'Verifying Owner...'
                    : onGoogleOwnerSignIn
                      ? 'Verify with Email & Passcode'
                      : 'Sign in with Google Owner Identity'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setLoginEmail('intruder@example.com');
                }}
                className="px-3.5 py-2 rounded-full bg-surface-secondary text-on-surface-muted hover:text-on-surface font-mono text-mono-sm"
              >
                Test Unauthorized Email
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const motionInitial = shouldRunInitialStagger && !prefersReducedMotion ? 'hidden' : false;
  const maxDailySeconds = Math.max(
    60,
    ...stats.dailyActivity.map((d) => d.listeningSeconds)
  );
  const maxWeeklySeconds = Math.max(
    60,
    ...stats.weeklyActivity.map((w) => w.listeningSeconds)
  );
  const maxMonthlyTrendSeconds = Math.max(
    60,
    ...stats.monthlyTrends.map((m) => m.totalListeningSeconds)
  );

  return (
    <motion.div
      variants={SECTION_STAGGER_VARIANTS}
      initial={motionInitial}
      animate="visible"
      className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-6 pb-32 md:pb-28 min-w-0 flex flex-col gap-8"
    >
      {/* 1.2 Profile Identity Header & Monthly Navigation Control */}
      <motion.header
        variants={SECTION_ITEM_VARIANTS}
        className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 min-w-0 w-full"
      >
        <div className="flex items-center gap-4 min-w-0">
          <div className="relative shrink-0">
            <ArtworkImage
              src={ownerProfile.avatarUrl || STITCH_IMAGES.avatar}
              alt={ownerProfile.displayName}
              className="w-16 h-16 rounded-full object-cover border border-electric-orange/50"
              icon="person"
            />
          </div>
          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-mono-sm font-mono text-electric-orange min-w-0">
              <span>Sole Authorized Owner</span>
              <span aria-hidden="true">·</span>
              <span className="truncate max-w-full">{ownerProfile.email}</span>
            </div>
            <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface truncate">
              {ownerProfile.displayName}
            </h1>
            <p className="font-body text-body-sm text-on-surface-muted break-words">
              {ownerProfile.driveConnected
                ? `Google Drive Connected (${ownerProfile.selectedDriveFolder})`
                : 'Google Drive Disconnected • Local & Offline Mode'}
            </p>
          </div>
        </div>

        {/* 1.4 & 2.9 Premium Monthly Navigation Control with Animated Pill */}
        <div className="flex flex-wrap items-center gap-2 min-w-0 w-full lg:w-auto">
          <div
            role="group"
            aria-label="Listening period navigation"
            className="inline-flex items-center max-w-full overflow-x-auto p-1 rounded-full bg-surface-elevated border border-outline-subtle/60"
          >
            {[
              { key: currentMonthKey, label: 'This Month' },
              { key: prevMonthKey, label: 'Previous' },
              { key: earlierMonthKey, label: formatMonthKeyLabel(earlierMonthKey).split(' ')[0] },
              { key: 'all-time', label: 'All-Time' },
            ].map((tab) => {
              const active = selectedPeriod === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => onSelectPeriod(tab.key)}
                  className={`relative px-3.5 py-1.5 rounded-full font-label text-label-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-on-electric-orange'
                      : 'text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId={prefersReducedMotion ? undefined : 'monthly-nav-pill'}
                      transition={MOTION_SPRINGS.snappy}
                      className="absolute inset-0 rounded-full bg-electric-orange"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Step Month Arrows (Future Months Strictly Blocked) */}
          <div className="inline-flex items-center gap-1 bg-surface-elevated border border-outline-subtle/60 rounded-full p-1">
            <button
              type="button"
              onClick={handleStepPrevMonth}
              aria-label="Earlier month"
              className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary transition-colors"
            >
              <SonoraIcon name="chevron_left" size={16} />
            </button>
            <span className="px-2.5 font-mono text-mono-sm text-on-surface tabular-nums whitespace-nowrap">
              {stats.periodLabel}
            </span>
            <button
              type="button"
              onClick={handleStepNextMonth}
              disabled={!canStepForward}
              aria-label="Next month (cannot navigate into future months)"
              className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface disabled:opacity-30 disabled:pointer-events-none transition-colors"
            >
              <SonoraIcon name="chevron_right" size={16} />
            </button>
          </div>
        </div>
      </motion.header>

      {/* Feedback Banner */}
      <AnimatePresence>
        {authFeedback && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className={`rounded-lg px-4 py-3 border text-body-sm flex items-center justify-between ${
              authFeedback.type === 'error'
                ? 'bg-error/15 border-error/50 text-error'
                : 'bg-success/15 border-success/50 text-success'
            }`}
          >
            <span>{authFeedback.text}</span>
            <button
              type="button"
              onClick={() => setAuthFeedback(null)}
              className="font-label text-label-sm underline ml-4"
            >
              Dismiss
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 1.6 Empty & First-Use State vs Real Monthly Listening Recap */}
      <AnimatePresence mode="wait">
        {stats.isEmpty ? (
          <motion.section
            key={`empty-${stats.periodKey}`}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
            transition={{ duration: MOTION_DURATIONS.standard, ease: MOTION_EASINGS.standard }}
            aria-label="No listening history yet"
            className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 sm:p-8 grid grid-cols-12 gap-6 items-center min-w-0 w-full"
          >
            <div className="col-span-12 lg:col-span-8 flex flex-col gap-3 min-w-0">
              <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                {stats.periodLabel} · First-Use State
              </span>
              <h2 className="font-display text-headline-md text-on-surface text-balance">
                Your personal listening intelligence begins with your first play
              </h2>
              <p className="font-body text-body-md text-on-surface-muted max-w-2xl">
                SONORA never fabricates listening hours or sample rankings. Start playing any master
                from your library or click below to begin a live session—your real playback duration
                will stream directly into this monthly dashboard.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                {currentTrack ? (
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                    onClick={() => onPlayTrack(currentTrack)}
                    className="inline-flex items-center gap-2.5 px-5 py-2.5 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-lg hover:opacity-95 transition-opacity"
                  >
                    <SonoraIcon
                      name={isPlaying ? 'pause' : 'play'}
                      size={18}
                      filled
                    />
                    <span>
                      {isPlaying
                        ? `Listening to ${currentTrack.title}...`
                        : `Play "${currentTrack.title}" to Start Tracking`}
                    </span>
                  </motion.button>
                ) : (
                  <span className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-surface-secondary border border-outline-subtle font-mono text-mono-sm text-on-surface-muted">
                    Import an audio file in Library or Home to start recording listening sessions
                  </span>
                )}
              </div>
            </div>

            <div className="col-span-12 lg:col-span-4 flex justify-center lg:justify-end">
              <CircularListeningRing minutes={0} sessionsCount={0} uniqueSongs={0} />
            </div>
          </motion.section>
        ) : (
          <motion.section
            key={`recap-${stats.periodKey}`}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
            transition={{ duration: MOTION_DURATIONS.standard, ease: MOTION_EASINGS.standard }}
            aria-label="Monthly Listening Recap"
            className="grid grid-cols-12 gap-5 items-stretch min-w-0 w-full"
          >
            {/* Primary Monthly Recap & Circular Ring Card */}
            <div className="col-span-12 lg:col-span-7 rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 sm:p-6 flex flex-col sm:flex-row items-center justify-between gap-6 min-w-0">
              <div className="flex flex-col gap-3 flex-1 min-w-0 w-full">
                <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                  {stats.periodLabel} Recap
                </span>
                <div className="flex items-baseline gap-4 flex-wrap">
                  <div className="flex flex-col">
                    <span className="font-display text-display-lg text-on-surface">
                      <RollingNumber
                        value={stats.totalListeningMinutes}
                        decimals={stats.totalListeningMinutes < 10 ? 1 : 0}
                        suffix=" min"
                      />
                    </span>
                    <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                      <RollingNumber value={stats.totalListeningHours} decimals={2} suffix=" hrs" />{' '}
                      · {formatListeningDurationHuman(stats.totalListeningSeconds)} actual playback
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-outline-subtle/40">
                  <div>
                    <span className="font-label text-label-sm text-on-surface-muted block">
                      Unique Songs
                    </span>
                    <span className="font-mono text-title-lg text-on-surface tabular-nums">
                      <RollingNumber value={stats.uniqueSongsCount} />
                    </span>
                  </div>
                  <div>
                    <span className="font-label text-label-sm text-on-surface-muted block">
                      Sessions
                    </span>
                    <span className="font-mono text-title-lg text-on-surface tabular-nums">
                      <RollingNumber value={stats.totalSessionsCount} />
                    </span>
                  </div>
                  <div>
                    <span className="font-label text-label-sm text-on-surface-muted block">
                      Daily Avg
                    </span>
                    <span className="font-mono text-title-lg text-on-surface tabular-nums">
                      {formatListeningDurationHuman(stats.averageDailySeconds)}
                    </span>
                  </div>
                  <div>
                    <span className="font-label text-label-sm text-on-surface-muted block">
                      Longest Session
                    </span>
                    <span className="font-mono text-title-lg text-on-surface tabular-nums">
                      {formatListeningDurationHuman(stats.longestSessionSeconds)}
                    </span>
                  </div>
                </div>
              </div>

              <CircularListeningRing
                minutes={stats.totalListeningMinutes}
                sessionsCount={stats.totalSessionsCount}
                uniqueSongs={stats.uniqueSongsCount}
              />
            </div>

            {/* Most-Listened Highlights (Song, Artist, Album) */}
            <div className="col-span-12 lg:col-span-5 rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 sm:p-6 flex flex-col justify-between gap-4 min-w-0">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
                  Top Signature Highlights
                </span>
                <span className="font-mono text-mono-sm text-electric-orange">
                  Ranked by Duration
                </span>
              </div>

              {stats.mostListenedSong && (
                <div className="flex items-center justify-between gap-3.5">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <ArtworkImage
                      src={resolveLiveTrackArtwork(
                        stats.mostListenedSong.trackId,
                        stats.mostListenedSong.artwork,
                        tracks
                      )}
                      alt={stats.mostListenedSong.title}
                      className="w-14 h-14 rounded-md object-cover shrink-0"
                    />
                    <div className="min-w-0">
                      <span className="font-label text-label-sm text-electric-orange block">
                        Most-Listened Song
                      </span>
                      <div className="font-title text-title-md text-on-surface truncate">
                        {stats.mostListenedSong.title}
                      </div>
                      <div className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                        {stats.mostListenedSong.artist} ·{' '}
                        {formatListeningDurationHuman(
                          stats.mostListenedSong.totalListeningSeconds
                        )}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const found = tracks.find(
                        (t) => t.id === stats.mostListenedSong?.trackId
                      );
                      if (found) onPlayTrack(found);
                    }}
                    aria-label={`Play ${stats.mostListenedSong.title}`}
                    className="w-10 h-10 rounded-full bg-electric-orange text-on-electric-orange flex items-center justify-center shrink-0 hover:opacity-90"
                  >
                    <SonoraIcon name="play" size={18} filled />
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-outline-subtle/40">
                <div className="min-w-0">
                  <span className="font-label text-label-sm text-on-surface-muted block">
                    Most-Listened Artist
                  </span>
                  <div className="font-title text-body-md text-on-surface truncate mt-0.5">
                    {stats.mostListenedArtist?.artist ?? '—'}
                  </div>
                  <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                    {stats.mostListenedArtist
                      ? formatListeningDurationHuman(
                          stats.mostListenedArtist.totalListeningSeconds
                        )
                      : '0s'}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="font-label text-label-sm text-on-surface-muted block">
                    Most-Listened Album
                  </span>
                  <div className="font-title text-body-md text-on-surface truncate mt-0.5">
                    {stats.mostListenedAlbum?.album ?? '—'}
                  </div>
                  <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                    {stats.mostListenedAlbum
                      ? formatListeningDurationHuman(
                          stats.mostListenedAlbum.totalListeningSeconds
                        )
                      : '0s'}
                  </span>
                </div>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* 1.4 & 2.9 Animated Listening Activity Charts (Daily / Weekly / 6-Month Trends) */}
      <motion.section
        variants={SECTION_ITEM_VARIANTS}
        className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 sm:p-6 flex flex-col gap-5 min-w-0 w-full"
      >
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <h2 className="font-headline text-title-lg text-on-surface">
              Listening Activity &amp; Trends
            </h2>
            <p className="font-body text-body-sm text-on-surface-muted">
              Verified active playback duration across {stats.periodLabel} (local timezone).
            </p>
          </div>

          <div className="inline-flex items-center self-start xl:self-auto max-w-full overflow-x-auto p-1 rounded-full bg-surface-secondary">
            {(
              [
                { id: 'daily', label: 'Daily Activity' },
                { id: 'weekly', label: 'Weekly Breakdown' },
                { id: 'trends', label: '6-Month Trend' },
              ] as const
            ).map((mode) => {
              const active = activityMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setActivityMode(mode.id)}
                  className={`px-3.5 py-1.5 rounded-full font-label text-label-sm transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-electric-orange text-on-electric-orange'
                      : 'text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>
        </div>

        {activityMode === 'daily' && (
          <div className="w-full min-w-0 overflow-x-auto">
            <div className="flex items-end gap-1.5 h-36 pt-4 px-1 min-w-max sm:min-w-0 w-full">
              {stats.dailyActivity.map((day) => {
                const ratio =
                  day.listeningSeconds > 0
                    ? Math.max(0.14, day.listeningSeconds / maxDailySeconds)
                    : 0.04;
                return (
                  <div
                    key={day.dateKey}
                    title={`${day.label}: ${formatListeningDurationHuman(day.listeningSeconds)} (${day.sessionCount} sessions)`}
                    className="flex-1 min-w-[14px] h-full flex flex-col items-center justify-end gap-1.5 group"
                  >
                    <div className="w-full h-24 flex items-end justify-center">
                      <motion.div
                        initial={prefersReducedMotion ? false : { height: '4%' }}
                        animate={{ height: `${Math.round(ratio * 100)}%` }}
                        transition={MOTION_SPRINGS.snappy}
                        className={`w-full max-w-[14px] rounded-t-sm transition-colors ${
                          day.listeningSeconds > 0
                            ? 'bg-electric-orange group-hover:bg-on-surface'
                            : 'bg-surface-secondary'
                        }`}
                      />
                    </div>
                    <span className="font-mono text-[10px] text-on-surface-muted tabular-nums">
                      {day.dayOfMonth % 2 === 1 || day.listeningSeconds > 0
                        ? day.dayOfMonth
                        : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activityMode === 'weekly' && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4 pt-2 min-w-0">
            {stats.weeklyActivity.map((wk) => {
              const ratio =
                wk.listeningSeconds > 0
                  ? Math.max(0.12, wk.listeningSeconds / maxWeeklySeconds)
                  : 0.04;
              return (
                <div
                  key={wk.weekIndex}
                  className="rounded-lg bg-surface-secondary/50 p-3.5 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-mono-sm text-on-surface-muted">
                      {wk.label}
                    </span>
                    <span className="font-mono text-mono-sm text-electric-orange tabular-nums">
                      {formatListeningDurationHuman(wk.listeningSeconds)}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-surface overflow-hidden">
                    <motion.div
                      initial={prefersReducedMotion ? false : { width: 0 }}
                      animate={{ width: `${Math.round(ratio * 100)}%` }}
                      transition={MOTION_SPRINGS.snappy}
                      className="h-full rounded-full bg-electric-orange"
                    />
                  </div>
                  <span className="font-body text-label-sm text-on-surface-muted tabular-nums">
                    {wk.sessionCount} {wk.sessionCount === 1 ? 'session' : 'sessions'}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {activityMode === 'trends' && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-2">
            {stats.monthlyTrends.map((m) => {
              const ratio =
                m.totalListeningSeconds > 0
                  ? Math.max(0.15, m.totalListeningSeconds / maxMonthlyTrendSeconds)
                  : 0.04;
              const isSelected = selectedPeriod === m.monthKey;
              return (
                <button
                  key={m.monthKey}
                  type="button"
                  onClick={() => onSelectPeriod(m.monthKey)}
                  className={`rounded-lg p-3.5 text-left flex flex-col justify-between gap-3 border transition-colors ${
                    isSelected
                      ? 'bg-surface-secondary border-electric-orange'
                      : 'bg-surface-secondary/40 border-transparent hover:bg-surface-secondary'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-label text-label-md text-on-surface">
                      {m.label}
                    </span>
                    <span className="font-mono text-mono-sm text-electric-orange tabular-nums">
                      {formatListeningDurationHuman(m.totalListeningSeconds)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-surface overflow-hidden">
                    <motion.div
                      animate={{ width: `${Math.round(ratio * 100)}%` }}
                      className="h-full rounded-full bg-electric-orange"
                    />
                  </div>
                  <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                    {m.uniqueSongs} songs · {m.sessionsCount} plays
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </motion.section>

      {/* 1.5 Top Music Rankings (Top 10 Songs, Top 10 Artists, Top Albums & All-Time Crown) */}
      <motion.section
        variants={SECTION_ITEM_VARIANTS}
        className="grid grid-cols-12 gap-6 items-start min-w-0 w-full"
      >
        <div className="col-span-12 lg:col-span-8 rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 sm:p-6 flex flex-col gap-5 min-w-0">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 min-w-0">
            <div className="min-w-0">
              <h2 className="font-headline text-title-lg text-on-surface">
                Top Rankings ({stats.periodLabel})
              </h2>
              <p className="font-body text-body-sm text-on-surface-muted">
                Ranked strictly by accumulated listening duration—never by raw play button clicks.
              </p>
            </div>

            <div className="inline-flex items-center self-start xl:self-auto max-w-full overflow-x-auto p-1 rounded-full bg-surface-secondary">
              {(
                [
                  { id: 'songs', label: `Top 10 Songs (${stats.topSongs.length})` },
                  { id: 'artists', label: `Top 10 Artists (${stats.topArtists.length})` },
                  { id: 'albums', label: `Top Albums (${stats.topAlbums.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRankingTab(tab.id)}
                  className={`px-3.5 py-1.5 rounded-full font-label text-label-sm transition-colors whitespace-nowrap shrink-0 ${
                    rankingTab === tab.id
                      ? 'bg-electric-orange text-on-electric-orange'
                      : 'text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {stats.isEmpty ? (
            <div className="py-8 text-center text-body-md text-on-surface-muted">
              No ranked tracks for {stats.periodLabel} yet. Listen to any track to populate
              duration-weighted rankings.
            </div>
          ) : (
            <>
              {rankingTab === 'songs' && (
                <ul className="flex flex-col divide-y divide-outline-subtle/50">
                  {stats.topSongs.map((item, idx) => {
                    const catalogTrack = tracks.find((t) => t.id === item.trackId);
                    return (
                      <motion.li
                        key={item.trackId}
                        layout={!prefersReducedMotion}
                        className="py-3 flex items-center justify-between gap-4"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <span className="font-mono text-mono-md text-electric-orange w-6 tabular-nums">
                            {(idx + 1).toString().padStart(2, '0')}
                          </span>
                          <ArtworkImage
                            src={resolveLiveTrackArtwork(item.trackId, item.artwork, tracks)}
                            alt={item.title}
                            className="w-11 h-11 rounded-sm object-cover shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="font-title text-title-md text-on-surface truncate">
                              {item.title}
                            </div>
                            <div className="font-body text-body-sm text-on-surface-muted truncate">
                              {item.artist} — {item.album} · {item.source}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right">
                            <div className="font-mono text-mono-md text-on-surface tabular-nums">
                              {formatListeningDurationHuman(item.totalListeningSeconds)}
                            </div>
                            <div className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                              {item.sessionCount}{' '}
                              {item.sessionCount === 1 ? 'session' : 'sessions'}
                            </div>
                          </div>
                          {catalogTrack && (
                            <button
                              type="button"
                              onClick={() => onPlayTrack(catalogTrack)}
                              aria-label={`Play ${item.title}`}
                              className="w-9 h-9 rounded-full bg-surface-secondary text-on-surface hover:text-electric-orange flex items-center justify-center transition-colors"
                            >
                              <SonoraIcon name="play" size={16} filled />
                            </button>
                          )}
                        </div>
                      </motion.li>
                    );
                  })}
                </ul>
              )}

              {rankingTab === 'artists' && (
                <ul className="flex flex-col divide-y divide-outline-subtle/50">
                  {stats.topArtists.map((artist, idx) => (
                    <li
                      key={artist.artist}
                      className="py-3 flex items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <span className="font-mono text-mono-md text-electric-orange w-6 tabular-nums">
                          {(idx + 1).toString().padStart(2, '0')}
                        </span>
                        <ArtworkImage
                          src={
                            tracks.find((t) => t.artist === artist.artist)?.artwork ||
                            artist.artwork
                          }
                          alt={artist.artist}
                          className="w-11 h-11 rounded-full object-cover shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-title text-title-md text-on-surface truncate">
                            {artist.artist}
                          </div>
                          <div className="font-body text-body-sm text-on-surface-muted">
                            {artist.uniqueTracks} unique{' '}
                            {artist.uniqueTracks === 1 ? 'track' : 'tracks'} ·{' '}
                            {artist.sessionCount} sessions
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-mono-md text-on-surface tabular-nums">
                        {formatListeningDurationHuman(artist.totalListeningSeconds)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {rankingTab === 'albums' && (
                <ul className="flex flex-col divide-y divide-outline-subtle/50">
                  {stats.topAlbums.map((album, idx) => (
                    <li
                      key={`${album.album}-${album.artist}`}
                      className="py-3 flex items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <span className="font-mono text-mono-md text-electric-orange w-6 tabular-nums">
                          {(idx + 1).toString().padStart(2, '0')}
                        </span>
                        <ArtworkImage
                          src={
                            tracks.find(
                              (t) => t.album === album.album && t.artist === album.artist
                            )?.artwork || album.artwork
                          }
                          alt={album.album}
                          className="w-11 h-11 rounded-sm object-cover shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-title text-title-md text-on-surface truncate">
                            {album.album}
                          </div>
                          <div className="font-body text-body-sm text-on-surface-muted truncate">
                            {album.artist} · {album.trackCount}{' '}
                            {album.trackCount === 1 ? 'track' : 'tracks'}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-mono-md text-on-surface tabular-nums">
                        {formatListeningDurationHuman(album.totalListeningSeconds)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>

        {/* Right Column: All-Time Most Listened Crown + Recent Listening Log */}
        <div className="col-span-12 lg:col-span-4 flex flex-col gap-5 min-w-0">
          {/* All-Time Most Listened Song */}
          <div className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 flex flex-col gap-4">
            <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
              All-Time Most-Listened Song
            </span>
            {stats.allTimeMostListenedSong ? (
              <div className="flex items-center gap-3.5">
                <ArtworkImage
                  src={resolveLiveTrackArtwork(
                    stats.allTimeMostListenedSong.trackId,
                    stats.allTimeMostListenedSong.artwork,
                    tracks
                  )}
                  alt={stats.allTimeMostListenedSong.title}
                  className="w-16 h-16 rounded-md object-cover shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-title text-title-md text-on-surface truncate">
                    {stats.allTimeMostListenedSong.title}
                  </div>
                  <div className="font-body text-body-sm text-on-surface-muted truncate">
                    {stats.allTimeMostListenedSong.artist}
                  </div>
                  <div className="font-mono text-mono-sm text-electric-orange tabular-nums mt-1">
                    {formatListeningDurationHuman(
                      stats.allTimeMostListenedSong.totalListeningSeconds
                    )}{' '}
                    total
                  </div>
                </div>
              </div>
            ) : (
              <p className="font-body text-body-sm text-on-surface-muted">
                Play any track to crown your all-time most-listened master.
              </p>
            )}
          </div>

          {/* Real Listening Session Log */}
          <div className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-title-md text-on-surface">
                Verified Session Log
              </h3>
              <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                {recentSessions.length} entries
              </span>
            </div>

            {recentSessions.length === 0 ? (
              <p className="font-body text-body-sm text-on-surface-muted py-2">
                No completed or active playback sessions recorded yet.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-outline-subtle/40 max-h-60 overflow-y-auto pr-1">
                {recentSessions.slice(0, 8).map((sess) => (
                  <li
                    key={sess.sessionId}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-title text-body-md text-on-surface truncate">
                        {sess.title}
                      </div>
                      <div className="font-mono text-mono-sm text-on-surface-muted truncate">
                        {sess.artist} · {sess.source} · {sess.completionState}
                      </div>
                    </div>
                    <span className="font-mono text-mono-sm text-electric-orange tabular-nums shrink-0">
                      {formatListeningDurationHuman(sess.actualListeningSeconds)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </motion.section>

      {/* 1.1 & 1.2 Private Owner Security & Account Controls */}
      <motion.section
        variants={SECTION_ITEM_VARIANTS}
        aria-label="Private Account Security and Data Controls"
        className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-5 sm:p-6 flex flex-col gap-5 min-w-0 w-full"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
          <div className="min-w-0">
            <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
              Owner Security &amp; Access Controls
            </span>
            <h2 className="font-headline text-title-lg text-on-surface">
              Private Account &amp; Data Sovereignty
            </h2>
            <p className="font-body text-body-sm text-on-surface-muted break-words">
              Server-side allowlist locked to {ownerProfile.email} · Session{' '}
              {ownerProfile.sessionId}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {ownerProfile.driveConnected ? (
              <button
                type="button"
                onClick={() => setShowRevokeConfirmModal(true)}
                className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface hover:text-warning font-label text-label-md transition-colors"
              >
                Revoke Google Drive Access
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void onReconnectDrive()}
                className="px-4 py-2 rounded-full bg-electric-orange-soft text-electric-orange font-label text-label-md transition-colors"
              >
                Reconnect Google Drive
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowDeleteConfirmModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-surface-secondary text-on-surface-muted hover:text-error font-label text-label-md transition-colors"
            >
              <SonoraIcon name="delete" size={16} />
              <span>Purge Listening History</span>
            </button>

            <button
              type="button"
              onClick={() => void onLogout()}
              className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface hover:bg-outline-subtle font-label text-label-md transition-colors"
            >
              Sign Out Owner
            </button>
          </div>
        </div>

        {/* Optional Owner Passcode Hardening Form */}
        <form
          onSubmit={handleClaimPasscodeSubmit}
          className="pt-4 border-t border-outline-subtle/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <div className="font-title text-body-md text-on-surface">
              {hasPasscodeConfigured
                ? 'Update Server-Side Owner Passcode (scrypt)'
                : 'Set Optional Owner Passcode Lock'}
            </div>
            <div className="font-body text-body-sm text-on-surface-muted">
              Hashed with scrypt on the backend; required when signing back in after logout.
            </div>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0 w-full sm:w-auto">
            <input
              type="password"
              minLength={6}
              value={claimPassInput}
              onChange={(e) => setClaimPassInput(e.target.value)}
              placeholder="New passcode (6+ chars)"
              aria-label="New owner passcode"
              className="min-w-0 flex-1 sm:w-52 px-3.5 py-2 rounded-full bg-surface-secondary border border-outline-subtle text-body-sm text-on-surface focus:outline-none focus:border-electric-orange"
            />
            <button
              type="submit"
              disabled={claimPassInput.trim().length < 6}
              className="px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              Save Lock
            </button>
          </div>
        </form>
      </motion.section>

      {/* Mandatory Confirmation Modal for Deleting Listening History */}
      <AnimatePresence>
        {showDeleteConfirmModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="purge-dialog-title"
              initial={prefersReducedMotion ? false : { scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { scale: 0.95, opacity: 0 }}
              className="w-full max-w-md rounded-xl bg-surface-elevated border border-outline-subtle p-6 flex flex-col gap-4 shadow-2xl"
            >
              <div className="flex items-center gap-3 text-error">
                <SonoraIcon name="delete" size={22} active />
                <h3 id="purge-dialog-title" className="font-headline text-title-lg text-on-surface">
                  Delete All Listening History?
                </h3>
              </div>
              <p className="font-body text-body-md text-on-surface-muted">
                This will permanently delete all recorded listening sessions, monthly recaps, and
                top rankings ({recentSessions.length} recorded sessions) from your private SONORA
                server store. This action cannot be undone.
              </p>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirmModal(false)}
                  className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onDeleteAllHistory();
                    setShowDeleteConfirmModal(false);
                  }}
                  className="px-4 py-2 rounded-full bg-error text-on-error font-label text-label-md"
                >
                  Confirm Delete
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mandatory Confirmation Modal for Revoking Google Drive Access */}
      <AnimatePresence>
        {showRevokeConfirmModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="revoke-dialog-title"
              initial={prefersReducedMotion ? false : { scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { scale: 0.95, opacity: 0 }}
              className="w-full max-w-md rounded-xl bg-surface-elevated border border-outline-subtle p-6 flex flex-col gap-4 shadow-2xl"
            >
              <h3 id="revoke-dialog-title" className="font-headline text-title-lg text-on-surface">
                Revoke Google Drive Access?
              </h3>
              <p className="font-body text-body-md text-on-surface-muted">
                This will immediately revoke any active Google OAuth token and pause synchronization
                with {ownerProfile.selectedDriveFolder}. Local and offline cached tracks will remain
                playable.
              </p>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRevokeConfirmModal(false)}
                  className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onRevokeGoogle();
                    setShowRevokeConfirmModal(false);
                  }}
                  className="px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md"
                >
                  Revoke Access
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
