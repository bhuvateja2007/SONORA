import type { ListeningSessionRecord, PlaybackTelemetryEvent, SourceType } from '../types/music.js';

/**
 * Pure, deterministic listening history & monthly analytics engine.
 * - Strictly accumulates only actual unpaused listening time (`deltaListenedSeconds`).
 * - Deduplicates idempotent event IDs so duplicate network/UI dispatches never double-count.
 * - Filters out 0-second unplayed clicks, paused intervals, or decorative browsing.
 * - Computes monthly, daily, weekly, and all-time rankings strictly by accumulated listening duration.
 */

export interface RankedTrackStat {
  trackId: string;
  title: string;
  artist: string;
  album: string;
  artwork: string;
  source: SourceType;
  totalListeningSeconds: number;
  sessionCount: number;
  completedCount: number;
}

export interface RankedArtistStat {
  artist: string;
  artwork: string;
  totalListeningSeconds: number;
  uniqueTracks: number;
  sessionCount: number;
}

export interface RankedAlbumStat {
  album: string;
  artist: string;
  artwork: string;
  totalListeningSeconds: number;
  trackCount: number;
}

export interface DailyActivityPoint {
  dayOfMonth: number; // 1..31
  dateKey: string; // YYYY-MM-DD in owner's local timezone
  label: string; // e.g. "Dec 3"
  listeningSeconds: number;
  listeningMinutes: number;
  sessionCount: number;
}

export interface WeeklyActivityPoint {
  weekIndex: number; // 1..5
  label: string; // "Week 1", "Week 2", ...
  listeningSeconds: number;
  listeningMinutes: number;
  sessionCount: number;
}

export interface MonthlyTrendPoint {
  monthKey: string; // YYYY-MM
  label: string; // "Dec 2026"
  totalListeningSeconds: number;
  totalListeningMinutes: number;
  uniqueSongs: number;
  sessionsCount: number;
}

export interface MonthlyDashboardStats {
  periodKey: string; // 'YYYY-MM' or 'all-time'
  periodLabel: string; // e.g., 'December 2026' or 'All-Time History'
  isEmpty: boolean;
  totalListeningSeconds: number;
  totalListeningHours: number; // decimal hours e.g. 2.4
  totalListeningMinutes: number; // rounded minutes
  uniqueSongsCount: number;
  totalSessionsCount: number;
  averageDailySeconds: number;
  averageDailyMinutes: number;
  longestSessionSeconds: number;
  longestSessionMinutes: number;
  mostListenedSong: RankedTrackStat | null;
  mostListenedArtist: RankedArtistStat | null;
  mostListenedAlbum: RankedAlbumStat | null;
  allTimeMostListenedSong: RankedTrackStat | null;
  topSongs: RankedTrackStat[]; // Top 10 songs by actual listening duration
  topArtists: RankedArtistStat[]; // Top 10 artists by actual listening duration
  topAlbums: RankedAlbumStat[]; // Top albums by actual listening duration
  dailyActivity: DailyActivityPoint[];
  weeklyActivity: WeeklyActivityPoint[];
  monthlyTrends: MonthlyTrendPoint[];
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/**
 * Formats a timestamp into a local `YYYY-MM` month key using a timezone offset in minutes
 * (matching `new Date().getTimezoneOffset()`, where UTC-8 is +480).
 */
export function toLocalMonthKey(timestampMs: number, tzOffsetMinutes = 0): string {
  const localMs = timestampMs - tzOffsetMinutes * 60 * 1000;
  const d = new Date(localMs);
  const year = d.getUTCFullYear();
  const month = (d.getUTCMonth() + 1).toString().padStart(2, '0');
  return `${year}-${month}`;
}

export function toLocalDateParts(
  timestampMs: number,
  tzOffsetMinutes = 0
): { year: number; month: number; day: number; dateKey: string; monthKey: string } {
  const localMs = timestampMs - tzOffsetMinutes * 60 * 1000;
  const d = new Date(localMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const monthStr = month.toString().padStart(2, '0');
  const dayStr = day.toString().padStart(2, '0');
  return {
    year,
    month,
    day,
    dateKey: `${year}-${monthStr}-${dayStr}`,
    monthKey: `${year}-${monthStr}`,
  };
}

export function formatMonthKeyLabel(monthKey: string): string {
  if (monthKey === 'all-time') return 'All-Time Listening';
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  if (!Number.isFinite(year) || monthIdx < 0 || monthIdx > 11) return monthKey;
  return `${MONTH_NAMES[monthIdx]} ${year}`;
}

export function formatShortMonthKeyLabel(monthKey: string): string {
  if (monthKey === 'all-time') return 'All-Time';
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  if (!Number.isFinite(year) || monthIdx < 0 || monthIdx > 11) return monthKey;
  return `${SHORT_MONTH_NAMES[monthIdx]} ${year}`;
}

/**
 * Prevents navigation into future months while allowing current month, previous month,
 * earlier months, and 'all-time'.
 */
export function canNavigateToMonth(
  targetMonthKey: string,
  nowTimestampMs: number,
  tzOffsetMinutes = 0
): boolean {
  if (targetMonthKey === 'all-time') return true;
  if (!/^\d{4}-\d{2}$/.test(targetMonthKey)) return false;
  const currentMonthKey = toLocalMonthKey(nowTimestampMs, tzOffsetMinutes);
  return targetMonthKey <= currentMonthKey;
}

export function stepMonthKey(monthKey: string, deltaMonths: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return monthKey;

  const date = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  const nextY = date.getUTCFullYear();
  const nextM = (date.getUTCMonth() + 1).toString().padStart(2, '0');
  return `${nextY}-${nextM}`;
}

/**
 * Applies an incoming playback telemetry event idempotently to a list of session records.
 * Rejects negative deltas, duplicate eventIds, or unplayed 0-second ghost records when finalizing.
 */
export function applyPlaybackTelemetryEvent(
  existingSessions: ListeningSessionRecord[],
  processedEventIds: Set<string>,
  event: PlaybackTelemetryEvent
): { sessions: ListeningSessionRecord[]; accepted: boolean } {
  if (!event.eventId || !event.sessionId || !event.trackId) {
    return { sessions: existingSessions, accepted: false };
  }

  // Idempotency guard: never double-count duplicate eventIds
  if (processedEventIds.has(event.eventId)) {
    return { sessions: existingSessions, accepted: false };
  }

  // Clamp deltaListenedSeconds to valid real elapsed playback range [0..60] per heartbeat
  const safeDelta = Number.isFinite(event.deltaListenedSeconds)
    ? Math.max(0, Math.min(60, event.deltaListenedSeconds))
    : 0;

  processedEventIds.add(event.eventId);

  const idx = existingSessions.findIndex((s) => s.sessionId === event.sessionId);
  const nextSessions = [...existingSessions];

  if (idx === -1) {
    // Only create a new session record if starting or accumulating real playback
    const initialCompletion: ListeningSessionRecord['completionState'] =
      event.eventType === 'completed'
        ? 'completed'
        : event.eventType === 'interrupted'
          ? 'interrupted'
          : event.eventType === 'track_changed'
            ? 'skipped'
            : 'in_progress';

    const created: ListeningSessionRecord = {
      sessionId: event.sessionId,
      trackId: event.trackId,
      title: event.title.trim() || 'Unknown Track',
      artist: event.artist.trim() || 'Unknown Artist',
      album: event.album.trim() || 'Single',
      artwork: event.artwork || '',
      source: event.source,
      startTimestamp: event.timestamp,
      endTimestamp: event.timestamp,
      actualListeningSeconds: Number(safeDelta.toFixed(2)),
      trackDurationSeconds: Math.max(1, event.trackDurationSeconds || 180),
      completionState: initialCompletion,
      lastEventId: event.eventId,
    };
    nextSessions.push(created);
    return { sessions: nextSessions, accepted: true };
  }

  const current = nextSessions[idx];
  const updatedSeconds = Number((current.actualListeningSeconds + safeDelta).toFixed(2));
  const reachesCompletion =
    event.eventType === 'completed' ||
    updatedSeconds >= current.trackDurationSeconds * 0.85 ||
    event.currentPositionSeconds >= current.trackDurationSeconds - 2;

  let nextState = current.completionState;
  if (reachesCompletion) {
    nextState = 'completed';
  } else if (event.eventType === 'interrupted' && nextState !== 'completed') {
    nextState = 'interrupted';
  } else if (event.eventType === 'track_changed' && nextState !== 'completed') {
    nextState = 'skipped';
  }

  nextSessions[idx] = {
    ...current,
    endTimestamp: Math.max(current.endTimestamp, event.timestamp),
    actualListeningSeconds: updatedSeconds,
    completionState: nextState,
    lastEventId: event.eventId,
  };

  return { sessions: nextSessions, accepted: true };
}

/**
 * Computes complete monthly or all-time listening intelligence strictly from verified
 * real listening session records with `actualListeningSeconds > 0`.
 */
export function computeMonthlyDashboardStats(
  allSessions: ListeningSessionRecord[],
  periodKey: string, // 'YYYY-MM' or 'all-time'
  nowTimestampMs: number,
  tzOffsetMinutes = 0
): MonthlyDashboardStats {
  // Strictly exclude any unplayed (0-second) records
  const validSessions = allSessions.filter(
    (s) => Number.isFinite(s.actualListeningSeconds) && s.actualListeningSeconds > 0
  );

  const currentMonthKey = toLocalMonthKey(nowTimestampMs, tzOffsetMinutes);
  const effectivePeriodKey =
    periodKey === 'all-time'
      ? 'all-time'
      : canNavigateToMonth(periodKey, nowTimestampMs, tzOffsetMinutes)
        ? periodKey
        : currentMonthKey;

  const targetMonthForDaily =
    effectivePeriodKey === 'all-time' ? currentMonthKey : effectivePeriodKey;

  const [targetYStr, targetMStr] = targetMonthForDaily.split('-');
  const targetYear = Number(targetYStr);
  const targetMonth = Number(targetMStr);
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate() || 30;

  // Filter sessions for the selected period
  const periodSessions =
    effectivePeriodKey === 'all-time'
      ? validSessions
      : validSessions.filter(
          (s) => toLocalMonthKey(s.startTimestamp, tzOffsetMinutes) === effectivePeriodKey
        );

  // Compute all-time most-listened song across all valid sessions
  const allTimeTrackMap = new Map<string, RankedTrackStat>();
  for (const s of validSessions) {
    const existing = allTimeTrackMap.get(s.trackId);
    if (existing) {
      existing.totalListeningSeconds = Number(
        (existing.totalListeningSeconds + s.actualListeningSeconds).toFixed(2)
      );
      existing.sessionCount += 1;
      if (s.completionState === 'completed') existing.completedCount += 1;
    } else {
      allTimeTrackMap.set(s.trackId, {
        trackId: s.trackId,
        title: s.title,
        artist: s.artist,
        album: s.album,
        artwork: s.artwork,
        source: s.source,
        totalListeningSeconds: Number(s.actualListeningSeconds.toFixed(2)),
        sessionCount: 1,
        completedCount: s.completionState === 'completed' ? 1 : 0,
      });
    }
  }

  const allTimeSortedTracks = Array.from(allTimeTrackMap.values()).sort(
    (a, b) => b.totalListeningSeconds - a.totalListeningSeconds
  );
  const allTimeMostListenedSong = allTimeSortedTracks[0] ?? null;

  // Build daily and weekly activity buckets for the target month
  const dailyMap = new Map<number, { seconds: number; sessions: number }>();
  for (let d = 1; d <= daysInTargetMonth; d++) {
    dailyMap.set(d, { seconds: 0, sessions: 0 });
  }

  for (const s of validSessions) {
    const parts = toLocalDateParts(s.startTimestamp, tzOffsetMinutes);
    if (parts.monthKey === targetMonthForDaily) {
      const bucket = dailyMap.get(parts.day);
      if (bucket) {
        bucket.seconds += s.actualListeningSeconds;
        bucket.sessions += 1;
      }
    }
  }

  const shortMonthName = SHORT_MONTH_NAMES[targetMonth - 1] ?? 'Month';
  const dailyActivity: DailyActivityPoint[] = Array.from(
    { length: daysInTargetMonth },
    (_, i) => {
      const day = i + 1;
      const b = dailyMap.get(day) ?? { seconds: 0, sessions: 0 };
      const dayStr = day.toString().padStart(2, '0');
      return {
        dayOfMonth: day,
        dateKey: `${targetMonthForDaily}-${dayStr}`,
        label: `${shortMonthName} ${day}`,
        listeningSeconds: Number(b.seconds.toFixed(1)),
        listeningMinutes: Number((b.seconds / 60).toFixed(1)),
        sessionCount: b.sessions,
      };
    }
  );

  const weeklyActivity: WeeklyActivityPoint[] = [0, 1, 2, 3, 4].map((wIdx) => {
    const startDay = wIdx * 7 + 1;
    const endDay = Math.min(daysInTargetMonth, (wIdx + 1) * 7);
    const slice = dailyActivity.filter(
      (d) => d.dayOfMonth >= startDay && d.dayOfMonth <= endDay
    );
    const secs = slice.reduce((acc, item) => acc + item.listeningSeconds, 0);
    const count = slice.reduce((acc, item) => acc + item.sessionCount, 0);
    return {
      weekIndex: wIdx + 1,
      label: `W${wIdx + 1} (${startDay}–${endDay})`,
      listeningSeconds: Number(secs.toFixed(1)),
      listeningMinutes: Number((secs / 60).toFixed(1)),
      sessionCount: count,
    };
  });

  // Build 6-month trend ending at currentMonthKey
  const monthlyTrends: MonthlyTrendPoint[] = [-5, -4, -3, -2, -1, 0].map((offset) => {
    const mKey = stepMonthKey(currentMonthKey, offset);
    const mSessions = validSessions.filter(
      (s) => toLocalMonthKey(s.startTimestamp, tzOffsetMinutes) === mKey
    );
    const secs = mSessions.reduce((acc, s) => acc + s.actualListeningSeconds, 0);
    const uniq = new Set(mSessions.map((s) => s.trackId)).size;
    return {
      monthKey: mKey,
      label: formatShortMonthKeyLabel(mKey),
      totalListeningSeconds: Number(secs.toFixed(1)),
      totalListeningMinutes: Number((secs / 60).toFixed(1)),
      uniqueSongs: uniq,
      sessionsCount: mSessions.length,
    };
  });

  if (periodSessions.length === 0) {
    return {
      periodKey: effectivePeriodKey,
      periodLabel: formatMonthKeyLabel(effectivePeriodKey),
      isEmpty: true,
      totalListeningSeconds: 0,
      totalListeningHours: 0,
      totalListeningMinutes: 0,
      uniqueSongsCount: 0,
      totalSessionsCount: 0,
      averageDailySeconds: 0,
      averageDailyMinutes: 0,
      longestSessionSeconds: 0,
      longestSessionMinutes: 0,
      mostListenedSong: null,
      mostListenedArtist: null,
      mostListenedAlbum: null,
      allTimeMostListenedSong,
      topSongs: [],
      topArtists: [],
      topAlbums: [],
      dailyActivity,
      weeklyActivity,
      monthlyTrends,
    };
  }

  // Accumulate rankings for periodSessions strictly by actualListeningSeconds
  let totalListeningSeconds = 0;
  let longestSessionSeconds = 0;

  const trackMap = new Map<string, RankedTrackStat>();
  const artistMap = new Map<
    string,
    { artist: string; artwork: string; seconds: number; tracks: Set<string>; sessions: number }
  >();
  const albumMap = new Map<
    string,
    { album: string; artist: string; artwork: string; seconds: number; tracks: Set<string> }
  >();
  const activeDaysSet = new Set<string>();

  for (const s of periodSessions) {
    totalListeningSeconds += s.actualListeningSeconds;
    if (s.actualListeningSeconds > longestSessionSeconds) {
      longestSessionSeconds = s.actualListeningSeconds;
    }

    const parts = toLocalDateParts(s.startTimestamp, tzOffsetMinutes);
    activeDaysSet.add(parts.dateKey);

    // Track accumulation
    const tStat = trackMap.get(s.trackId);
    if (tStat) {
      tStat.totalListeningSeconds = Number(
        (tStat.totalListeningSeconds + s.actualListeningSeconds).toFixed(2)
      );
      tStat.sessionCount += 1;
      if (s.completionState === 'completed') tStat.completedCount += 1;
    } else {
      trackMap.set(s.trackId, {
        trackId: s.trackId,
        title: s.title,
        artist: s.artist,
        album: s.album,
        artwork: s.artwork,
        source: s.source,
        totalListeningSeconds: Number(s.actualListeningSeconds.toFixed(2)),
        sessionCount: 1,
        completedCount: s.completionState === 'completed' ? 1 : 0,
      });
    }

    // Artist accumulation
    const aStat = artistMap.get(s.artist);
    if (aStat) {
      aStat.seconds += s.actualListeningSeconds;
      aStat.tracks.add(s.trackId);
      aStat.sessions += 1;
    } else {
      artistMap.set(s.artist, {
        artist: s.artist,
        artwork: s.artwork,
        seconds: s.actualListeningSeconds,
        tracks: new Set([s.trackId]),
        sessions: 1,
      });
    }

    // Album accumulation
    const albumKey = `${s.album}:::${s.artist}`;
    const alStat = albumMap.get(albumKey);
    if (alStat) {
      alStat.seconds += s.actualListeningSeconds;
      alStat.tracks.add(s.trackId);
    } else {
      albumMap.set(albumKey, {
        album: s.album,
        artist: s.artist,
        artwork: s.artwork,
        seconds: s.actualListeningSeconds,
        tracks: new Set([s.trackId]),
      });
    }
  }

  const topSongs = Array.from(trackMap.values())
    .sort((a, b) => b.totalListeningSeconds - a.totalListeningSeconds)
    .slice(0, 10);

  const topArtists: RankedArtistStat[] = Array.from(artistMap.values())
    .map((a) => ({
      artist: a.artist,
      artwork: a.artwork,
      totalListeningSeconds: Number(a.seconds.toFixed(2)),
      uniqueTracks: a.tracks.size,
      sessionCount: a.sessions,
    }))
    .sort((a, b) => b.totalListeningSeconds - a.totalListeningSeconds)
    .slice(0, 10);

  const topAlbums: RankedAlbumStat[] = Array.from(albumMap.values())
    .map((al) => ({
      album: al.album,
      artist: al.artist,
      artwork: al.artwork,
      totalListeningSeconds: Number(al.seconds.toFixed(2)),
      trackCount: al.tracks.size,
    }))
    .sort((a, b) => b.totalListeningSeconds - a.totalListeningSeconds)
    .slice(0, 10);

  const activeDayDivisor = Math.max(1, activeDaysSet.size);
  const averageDailySeconds = totalListeningSeconds / activeDayDivisor;

  return {
    periodKey: effectivePeriodKey,
    periodLabel: formatMonthKeyLabel(effectivePeriodKey),
    isEmpty: false,
    totalListeningSeconds: Number(totalListeningSeconds.toFixed(1)),
    totalListeningHours: Number((totalListeningSeconds / 3600).toFixed(2)),
    totalListeningMinutes: Number((totalListeningSeconds / 60).toFixed(1)),
    uniqueSongsCount: trackMap.size,
    totalSessionsCount: periodSessions.length,
    averageDailySeconds: Number(averageDailySeconds.toFixed(1)),
    averageDailyMinutes: Number((averageDailySeconds / 60).toFixed(1)),
    longestSessionSeconds: Number(longestSessionSeconds.toFixed(1)),
    longestSessionMinutes: Number((longestSessionSeconds / 60).toFixed(1)),
    mostListenedSong: topSongs[0] ?? null,
    mostListenedArtist: topArtists[0] ?? null,
    mostListenedAlbum: topAlbums[0] ?? null,
    allTimeMostListenedSong,
    topSongs,
    topArtists,
    topAlbums,
    dailyActivity,
    weeklyActivity,
    monthlyTrends,
  };
}

export function formatListeningDurationHuman(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe === 0) return '0m 0s';
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}h ${mins}m`;
  }
  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }
  return `${secs}s`;
}
