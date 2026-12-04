import test from 'node:test';
import assert from 'node:assert/strict';
import { Track } from '../types/music';
import {
  buildNativeQueuePayload,
  buildNativeTrackPayload,
  isNativeAndroidPlaybackActive,
  isNativeAndroidShell,
  parseNativePlaybackEvent,
  resolvePlaybackTargetEngine,
  sanitizeNativeStreamUrl,
} from './androidBridge';

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'track-1',
    title: 'Sample Track',
    artist: 'Sample Artist',
    album: 'Sample Album',
    year: 2025,
    source: 'Google Drive',
    duration: 210,
    format: 'MP3 320kbps',
    shortFormat: 'MP3',
    artwork: '/assets/cover.jpg',
    fallbackHue: '#FF7138',
    isFavourite: false,
    isOffline: false,
    sizeMb: 8.2,
    driveFileId: '1ELg0CCN7gDQAojIJlEirZ48lMLh2ynye',
    addedDaysAgo: 0,
    synthProfile: { baseFreq: 220, scaleOffsets: [0, 3, 7], bpm: 110, warmth: 1200 },
    lyrics: [],
    ...overrides,
  };
}

test('sanitizeNativeStreamUrl resolves safe same-origin stream path and strips any query token attempts', () => {
  const safe = sanitizeNativeStreamUrl(
    '/api/owner/drive-stream/1ELg0CCN7gDQAojIJlEirZ48lMLh2ynye',
    'https://sonora.example.com'
  );
  assert.equal(
    safe,
    'https://sonora.example.com/api/owner/drive-stream/1ELg0CCN7gDQAojIJlEirZ48lMLh2ynye'
  );

  // Rejects blob URLs, data URLs, and URLs containing access_token
  assert.equal(sanitizeNativeStreamUrl('blob:https://sonora.example.com/123', 'https://sonora.example.com'), '');
  assert.equal(
    sanitizeNativeStreamUrl('/api/owner/drive-stream/123?access_token=ya29.secret', 'https://sonora.example.com'),
    ''
  );
});

test('isNativeAndroidShell and resolvePlaybackTargetEngine enforce single active audio source', () => {
  const webWin = {};
  assert.equal(isNativeAndroidShell(webWin), false);
  assert.equal(isNativeAndroidPlaybackActive(webWin), false);
  assert.equal(resolvePlaybackTargetEngine(makeTrack(), webWin), 'web_audio');

  const androidWin = {
    SonoraAndroidBridge: {
      isAndroidApp: () => true,
      playTrack: () => {},
      pause: () => {},
      seekTo: () => {},
    },
  };
  assert.equal(isNativeAndroidShell(androidWin), true);
  assert.equal(isNativeAndroidPlaybackActive(androidWin), true);

  // Drive stream delegates cleanly to native Media3 player
  assert.equal(resolvePlaybackTargetEngine(makeTrack(), androidWin), 'android_native');

  // Local device blob URL falls back cleanly to WebView audio while native Media3 stays paused
  assert.equal(
    resolvePlaybackTargetEngine(
      makeTrack({ source: 'Local Device', driveFileId: undefined, audioUrl: 'blob:http://localhost:3000/abc' }),
      androidWin
    ),
    'web_audio'
  );
});

test('buildNativeTrackPayload & buildNativeQueuePayload normalize tracks cleanly without exposing tokens', () => {
  const track = makeTrack();
  const payload = buildNativeTrackPayload(track, 'https://sonora.example.com', 12.5);
  assert.equal(payload.id, 'track-1');
  assert.equal(payload.startPositionMs, 12500);
  assert.equal(payload.durationMs, 210000);
  assert.equal(payload.artworkUrl, 'https://sonora.example.com/assets/cover.jpg');
  assert.equal(payload.streamUrl.includes('access_token'), false);

  const queue = buildNativeQueuePayload(
    [
      track,
      makeTrack({ id: 'missing', driveFileId: '2', sourceMissing: true }),
      makeTrack({ id: 'blob-local', source: 'Local Device', driveFileId: undefined, audioUrl: 'blob:abc' }),
    ],
    'https://sonora.example.com'
  );
  assert.equal(queue.length, 1);
  assert.equal(queue[0].id, 'track-1');
});

test('parseNativePlaybackEvent parses native JSON and object telemetry accurately', () => {
  const fromStr = parseNativePlaybackEvent(
    JSON.stringify({
      trackId: 'track-1',
      isPlaying: true,
      isBuffering: false,
      positionMs: 42000,
      durationMs: 210000,
      hasOverlayPermission: true,
      islandEnabled: true,
    })
  );
  assert.ok(fromStr);
  assert.equal(fromStr?.isPlaying, true);
  assert.equal(fromStr?.positionMs, 42000);
  assert.equal(fromStr?.hasOverlayPermission, true);

  assert.equal(parseNativePlaybackEvent('not-json'), null);
});
