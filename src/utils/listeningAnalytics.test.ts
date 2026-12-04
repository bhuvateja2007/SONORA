import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPlaybackTelemetryEvent,
  canNavigateToMonth,
  computeMonthlyDashboardStats,
  formatListeningDurationHuman,
  toLocalMonthKey,
} from './listeningAnalytics';
import { ListeningSessionRecord, PlaybackTelemetryEvent } from '../types/music';

test('applyPlaybackTelemetryEvent accumulates actual listening duration and deduplicates eventIds', () => {
  const processed = new Set<string>();
  let sessions: ListeningSessionRecord[] = [];

  const startEvent: PlaybackTelemetryEvent = {
    eventId: 'evt-1',
    sessionId: 'sess-101',
    eventType: 'started',
    trackId: 'solaris-drift',
    title: 'Solaris Drift',
    artist: 'Mira Solis',
    album: 'Aether & Pulse',
    artwork: 'data:image/svg+xml;utf8,<svg/>',
    source: 'Google Drive',
    trackDurationSeconds: 228,
    timestamp: 1796292000000,
    deltaListenedSeconds: 0,
    currentPositionSeconds: 0,
  };

  const res1 = applyPlaybackTelemetryEvent(sessions, processed, startEvent);
  assert.equal(res1.accepted, true);
  sessions = res1.sessions;
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].actualListeningSeconds, 0);

  // Progress event adds 15 seconds of actual listening
  const progressEvent: PlaybackTelemetryEvent = {
    ...startEvent,
    eventId: 'evt-2',
    eventType: 'progress',
    timestamp: 1796292015000,
    deltaListenedSeconds: 15,
    currentPositionSeconds: 15,
  };

  const res2 = applyPlaybackTelemetryEvent(sessions, processed, progressEvent);
  assert.equal(res2.accepted, true);
  sessions = res2.sessions;
  assert.equal(sessions[0].actualListeningSeconds, 15);

  // Duplicate eventId is rejected idempotently
  const dupRes = applyPlaybackTelemetryEvent(sessions, processed, progressEvent);
  assert.equal(dupRes.accepted, false);
  assert.equal(dupRes.sessions[0].actualListeningSeconds, 15);

  // Paused time does not add browsing/paused time if deltaListenedSeconds is 0
  const pauseEvent: PlaybackTelemetryEvent = {
    ...startEvent,
    eventId: 'evt-3',
    eventType: 'paused',
    timestamp: 1796292600000, // 10 minutes later after being paused
    deltaListenedSeconds: 2, // only 2 seconds played before pause
    currentPositionSeconds: 17,
  };
  const res3 = applyPlaybackTelemetryEvent(sessions, processed, pauseEvent);
  sessions = res3.sessions;
  assert.equal(sessions[0].actualListeningSeconds, 17);
});

test('computeMonthlyDashboardStats returns honest empty state when no real history exists', () => {
  const nowMs = Date.UTC(2026, 11, 3, 12, 0, 0); // Dec 3, 2026
  const emptyStats = computeMonthlyDashboardStats([], '2026-12', nowMs, 0);

  assert.equal(emptyStats.isEmpty, true);
  assert.equal(emptyStats.totalListeningSeconds, 0);
  assert.equal(emptyStats.uniqueSongsCount, 0);
  assert.equal(emptyStats.topSongs.length, 0);
  assert.equal(emptyStats.mostListenedSong, null);
});

test('computeMonthlyDashboardStats ranks songs by accumulated actual listening duration, not click count', () => {
  const dec2026Ms = Date.UTC(2026, 11, 2, 18, 0, 0);

  // Track A clicked 3 times for 5 seconds each (15s total)
  // Track B played once for 180 seconds (180s total)
  const records: ListeningSessionRecord[] = [
    {
      sessionId: 's1',
      trackId: 'kinetic-pulse',
      title: 'Kinetic Pulse',
      artist: 'Nora Ash',
      album: 'Phase Shift',
      artwork: '',
      source: 'Google Drive',
      startTimestamp: dec2026Ms,
      endTimestamp: dec2026Ms + 5000,
      actualListeningSeconds: 5,
      trackDurationSeconds: 252,
      completionState: 'skipped',
      lastEventId: 'e1',
    },
    {
      sessionId: 's2',
      trackId: 'kinetic-pulse',
      title: 'Kinetic Pulse',
      artist: 'Nora Ash',
      album: 'Phase Shift',
      artwork: '',
      source: 'Google Drive',
      startTimestamp: dec2026Ms + 10000,
      endTimestamp: dec2026Ms + 15000,
      actualListeningSeconds: 5,
      trackDurationSeconds: 252,
      completionState: 'skipped',
      lastEventId: 'e2',
    },
    {
      sessionId: 's3',
      trackId: 'kinetic-pulse',
      title: 'Kinetic Pulse',
      artist: 'Nora Ash',
      album: 'Phase Shift',
      artwork: '',
      source: 'Google Drive',
      startTimestamp: dec2026Ms + 20000,
      endTimestamp: dec2026Ms + 25000,
      actualListeningSeconds: 5,
      trackDurationSeconds: 252,
      completionState: 'skipped',
      lastEventId: 'e3',
    },
    {
      sessionId: 's4',
      trackId: 'solaris-drift',
      title: 'Solaris Drift',
      artist: 'Mira Solis',
      album: 'Aether & Pulse',
      artwork: '',
      source: 'Google Drive',
      startTimestamp: dec2026Ms + 30000,
      endTimestamp: dec2026Ms + 210000,
      actualListeningSeconds: 180,
      trackDurationSeconds: 228,
      completionState: 'completed',
      lastEventId: 'e4',
    },
  ];

  const stats = computeMonthlyDashboardStats(records, '2026-12', dec2026Ms, 0);
  assert.equal(stats.isEmpty, false);
  assert.equal(stats.totalListeningSeconds, 195);
  assert.equal(stats.uniqueSongsCount, 2);
  assert.equal(stats.totalSessionsCount, 4);
  assert.equal(stats.mostListenedSong?.trackId, 'solaris-drift');
  assert.equal(stats.topSongs[0].trackId, 'solaris-drift');
  assert.equal(stats.topSongs[0].totalListeningSeconds, 180);
  assert.equal(stats.topSongs[1].trackId, 'kinetic-pulse');
  assert.equal(stats.topSongs[1].totalListeningSeconds, 15);
  assert.equal(stats.longestSessionSeconds, 180);
});

test('canNavigateToMonth blocks future months and allows current, earlier, and all-time', () => {
  const nowMs = Date.UTC(2026, 11, 3, 12, 0, 0); // 2026-12
  assert.equal(toLocalMonthKey(nowMs, 0), '2026-12');
  assert.equal(canNavigateToMonth('2026-12', nowMs, 0), true);
  assert.equal(canNavigateToMonth('2026-11', nowMs, 0), true);
  assert.equal(canNavigateToMonth('2025-08', nowMs, 0), true);
  assert.equal(canNavigateToMonth('all-time', nowMs, 0), true);
  assert.equal(canNavigateToMonth('2027-01', nowMs, 0), false);
});

test('formatListeningDurationHuman formats seconds cleanly', () => {
  assert.equal(formatListeningDurationHuman(0), '0m 0s');
  assert.equal(formatListeningDurationHuman(45), '45s');
  assert.equal(formatListeningDurationHuman(125), '2m 5s');
  assert.equal(formatListeningDurationHuman(3720), '1h 2m');
});
