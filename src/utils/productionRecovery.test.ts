import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import type { Track } from '../types/music';
import {
  fetchDriveAudioBlobChunked,
  mergeDriveSyncTracksPreservingUserState,
  mergeServerTracksIntoClient,
  sanitizeTrackForClientSnapshot,
} from './libraryPersistence';
import {
  clampDriveRangeHeader,
  DEFAULT_INITIAL_RANGE_BYTES,
  DEFAULT_SERVERLESS_MAX_RANGE_BYTES,
} from './playbackCache';
import {
  deriveSessionEncryptionKey,
  sealOwnerSession,
  type SealedOwnerSessionData,
  unsealOwnerSession,
} from './sessionCrypto';

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: overrides.id ?? 'drive-file-1',
    title: overrides.title ?? 'Original Song',
    artist: overrides.artist ?? 'Original Artist',
    album: overrides.album ?? 'Original Album',
    year: overrides.year ?? null,
    duration: overrides.duration ?? 214,
    artwork: overrides.artwork ?? 'preset:studio-amber',
    fallbackHue: overrides.fallbackHue ?? '#f97316',
    sizeMb: overrides.sizeMb ?? 12,
    source: overrides.source ?? 'Google Drive',
    format: overrides.format ?? 'FLAC 24-bit',
    shortFormat: overrides.shortFormat ?? 'FLAC',
    mimeType: overrides.mimeType ?? 'audio/flac',
    driveFileId: overrides.driveFileId ?? '1AbCdEfGhIjKlMnOpQrStUvWxYz',
    fileSizeBytes: overrides.fileSizeBytes ?? 12 * 1024 * 1024,
    isFavourite: overrides.isFavourite ?? false,
    isOffline: overrides.isOffline ?? false,
    offlineStatus: overrides.offlineStatus ?? 'drive_only',
    untaggedMetadata: overrides.untaggedMetadata ?? false,
    addedDaysAgo: overrides.addedDaysAgo ?? 1,
    synthProfile: overrides.synthProfile ?? {
      baseFreq: 220,
      scaleOffsets: [0, 3, 5, 7, 10],
      bpm: 112,
      warmth: 1800,
    },
    lyrics: overrides.lyrics ?? [],
    ...overrides,
  };
}

test('clampDriveRangeHeader clamps open-ended bytes=0- to 1 MB fast start and serverless chunks to 2 MB', () => {
  const initial = clampDriveRangeHeader({
    rangeHeader: 'bytes=0-',
    knownTotalSize: 24 * 1024 * 1024,
    isServerless: true,
  });
  assert.equal(initial.wasClamped, true);
  assert.equal(initial.upstreamRange, `bytes=0-${DEFAULT_INITIAL_RANGE_BYTES - 1}`);

  const midStream = clampDriveRangeHeader({
    rangeHeader: `bytes=${DEFAULT_INITIAL_RANGE_BYTES}-`,
    knownTotalSize: 24 * 1024 * 1024,
    isServerless: true,
  });
  assert.equal(midStream.wasClamped, true);
  assert.equal(
    midStream.upstreamRange,
    `bytes=${DEFAULT_INITIAL_RANGE_BYTES}-${DEFAULT_INITIAL_RANGE_BYTES + DEFAULT_SERVERLESS_MAX_RANGE_BYTES - 1}`
  );

  // Oversized explicit request on serverless must never exceed 2 MB (< 4.5 MB Vercel cap)
  const oversized = clampDriveRangeHeader({
    rangeHeader: 'bytes=0-10485759',
    knownTotalSize: 24 * 1024 * 1024,
    isServerless: true,
  });
  assert.equal(oversized.wasClamped, true);
  assert.equal(oversized.upstreamRange, `bytes=0-${DEFAULT_SERVERLESS_MAX_RANGE_BYTES - 1}`);

  // Small file caps at totalSize - 1
  const smallFile = clampDriveRangeHeader({
    rangeHeader: 'bytes=0-',
    knownTotalSize: 320_000,
    isServerless: true,
  });
  assert.equal(smallFile.upstreamRange, 'bytes=0-319999');

  // Exact sub-chunk bounded request passes through unchanged
  const smallProbe = clampDriveRangeHeader({
    rangeHeader: 'bytes=0-65535',
    knownTotalSize: 24 * 1024 * 1024,
    isServerless: true,
  });
  assert.equal(smallProbe.wasClamped, false);
  assert.equal(smallProbe.upstreamRange, 'bytes=0-65535');
});

test('fetchDriveAudioBlobChunked reassembles a 5 MB multi-slice Range download cleanly with progress', async () => {
  const totalBytes = 5 * 1024 * 1024;
  const sourcePayload = new Uint8Array(totalBytes);
  for (let i = 0; i < totalBytes; i += 4096) {
    sourcePayload[i] = (i / 4096) % 251;
  }

  const requestedRanges: string[] = [];
  const mockFetch: typeof fetch = async (_input, init) => {
    const hdrs = (init?.headers || {}) as Record<string, string>;
    const range = hdrs.Range || hdrs.range || '';
    requestedRanges.push(range);
    const match = /^bytes=(\d+)-(\d+)$/.exec(range);
    assert.ok(match, `Expected explicit Range header, got "${range}"`);
    const start = Number(match[1]);
    // Simulate server clamping first chunk to 1 MB even though client requested 2 MB
    const requestedEnd = Number(match[2]);
    const effectiveEnd =
      start === 0
        ? Math.min(requestedEnd, 1024 * 1024 - 1, totalBytes - 1)
        : Math.min(requestedEnd, totalBytes - 1);
    const slice = sourcePayload.subarray(start, effectiveEnd + 1);
    return new Response(slice, {
      status: 206,
      headers: {
        'Content-Type': 'audio/flac',
        'Content-Range': `bytes ${start}-${effectiveEnd}/${totalBytes}`,
        'Content-Length': String(slice.byteLength),
      },
    });
  };

  const progressEvents: number[] = [];
  const res = await fetchDriveAudioBlobChunked({
    streamUrl: '/api/owner/drive-stream/mock-file-id',
    headers: { Authorization: 'Bearer mock' },
    fallbackMimeType: 'audio/flac',
    expectedSizeBytes: totalBytes,
    fetchImpl: mockFetch,
    onProgress: (_rec, _tot, pct) => progressEvents.push(pct),
  });

  assert.equal(res.ok, true);
  assert.equal(res.totalBytes, totalBytes);
  assert.ok(res.blob);
  assert.equal(res.blob.size, totalBytes);
  assert.equal(requestedRanges.length, 3); // 1 MB + 2 MB + 2 MB
  assert.equal(progressEvents[progressEvents.length - 1], 100);

  const reassembled = new Uint8Array(await res.blob.arrayBuffer());
  assert.equal(reassembled[0], sourcePayload[0]);
  assert.equal(reassembled[4096 * 500], sourcePayload[4096 * 500]);
  assert.equal(reassembled[totalBytes - 4096], sourcePayload[totalBytes - 4096]);
});

test('mergeServerTracksIntoClient never wipes cached tracks on serverless cold start empty response', () => {
  const cachedDrive = makeTrack({
    id: 'drive-1',
    isFavourite: true,
    isOffline: true,
    offlineStatus: 'available_offline',
  });
  const localTrack = makeTrack({
    id: 'local-1',
    source: 'Local Device',
    driveFileId: undefined,
    localFileId: 'local-file-1',
    isOffline: true,
  });

  const afterColdStart = mergeServerTracksIntoClient([cachedDrive, localTrack], []);
  assert.equal(afterColdStart.length, 2);
  assert.equal(afterColdStart[0].id, 'drive-1');
  assert.equal(afterColdStart[1].id, 'local-1');
});

test('mergeDriveSyncTracksPreservingUserState preserves favourites, offline status, custom artwork, duration & edits', () => {
  const existingDrive = makeTrack({
    id: 'drive-1',
    driveFileId: 'file-abc',
    title: 'Edited Title',
    artist: 'Edited Artist',
    album: 'Edited Album',
    duration: 245,
    isFavourite: true,
    isOffline: true,
    offlineStatus: 'available_offline',
    artwork: '/api/owner/artwork/custom-1',
    hasCustomArtwork: true,
    customArtworkId: 'custom-1',
    audioUrl: 'blob:http://localhost:3000/offline-1',
    untaggedMetadata: false,
  });
  const localTrack = makeTrack({
    id: 'local-1',
    source: 'Local Device',
    driveFileId: undefined,
    localFileId: 'local-file-1',
  });

  // Cold-start Drive sync returns raw untagged file without favourite/offline/duration/custom art
  const freshFromDrive = makeTrack({
    id: 'drive-1',
    driveFileId: 'file-abc',
    title: '01_raw_filename',
    artist: 'Unknown Artist',
    album: 'Untagged Album',
    duration: 0,
    isFavourite: false,
    isOffline: false,
    offlineStatus: 'drive_only',
    artwork: 'preset:studio-amber',
    hasCustomArtwork: false,
    untaggedMetadata: true,
  });

  const merged = mergeDriveSyncTracksPreservingUserState([existingDrive, localTrack], [freshFromDrive]);
  assert.equal(merged.length, 2);
  const syncedDrive = merged.find((t) => t.id === 'drive-1')!;
  assert.equal(syncedDrive.title, 'Edited Title');
  assert.equal(syncedDrive.artist, 'Edited Artist');
  assert.equal(syncedDrive.duration, 245);
  assert.equal(syncedDrive.isFavourite, true);
  assert.equal(syncedDrive.isOffline, true);
  assert.equal(syncedDrive.offlineStatus, 'available_offline');
  assert.equal(syncedDrive.artwork, '/api/owner/artwork/custom-1');
  assert.equal(syncedDrive.audioUrl, 'blob:http://localhost:3000/offline-1');
  assert.ok(merged.find((t) => t.id === 'local-1'));
});

test('sanitizeTrackForClientSnapshot strips blob URLs and OAuth tokens cleanly', () => {
  const sanitized = sanitizeTrackForClientSnapshot(
    makeTrack({
      audioUrl: 'blob:https://sonora-sonora.vercel.app/1234',
      artwork: 'data:image/jpeg;base64,' + 'A'.repeat(20_000),
      originalArtwork: 'preset:studio-amber',
    })
  );
  assert.equal(sanitized.audioUrl, undefined);
  assert.equal(sanitized.artwork, 'preset:studio-amber');

  const strippedTokenUrl = sanitizeTrackForClientSnapshot(
    makeTrack({
      audioUrl: 'https://www.googleapis.com/drive/v3/files/123?alt=media&access_token=secret',
    })
  );
  assert.equal(strippedTokenUrl.audioUrl, undefined);
});

test('sealed owner session preserves confirmed Google Drive folder continuity across cold starts', () => {
  const key = deriveSessionEncryptionKey('unit-test-sonora-secret-key-2026');
  const payload: SealedOwnerSessionData = {
    tokenId: 'tok-cold-start',
    email: 'rahulsharrrrrrr@gmail.com',
    displayName: 'Rahila Sharm',
    avatarUrl: '',
    authMode: 'google_verified',
    googleAccessToken: 'ya29.ephemeral-test-token',
    googleTokenExpiresAt: Date.now() + 3000_000,
    googlePermissionScope: 'drive.readonly+drive.file',
    googleGrantedScopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.file',
    ],
    canReadDrive: true,
    canUploadToDrive: true,
    driveApiVerified: true,
    selectedFolderAccessible: true,
    googleAccountEmail: 'rahulsharrrrrrr@gmail.com',
    googleAccountName: 'Rahila Sharm',
    googleAccountPicture: null,
    driveStatus: 'connected',
    selectedDriveFolderId: '1nvk5LK8gpx_UW2igL3w09EcNK4Xo6DqM',
    selectedDriveFolderName: 'My Drive / MUSIC',
    selectedDriveFolderConfirmed: true,
    includeDriveSubfolders: true,
    createdAt: Date.now(),
    expiresAt: Date.now() + 86_400_000,
  };

  const sealed = sealOwnerSession(payload, key);
  const unsealed = unsealOwnerSession(sealed, key);
  assert.ok(unsealed);
  assert.equal(unsealed.selectedDriveFolderId, '1nvk5LK8gpx_UW2igL3w09EcNK4Xo6DqM');
  assert.equal(unsealed.selectedDriveFolderName, 'My Drive / MUSIC');
  assert.equal(unsealed.selectedDriveFolderConfirmed, true);
  assert.equal(unsealed.includeDriveSubfolders, true);
});

test('server resolves Drive-connected cookie over stale pre-Drive Bearer token and clamps Range streaming', async () => {
  const prevSecret = process.env.SONORA_SESSION_SECRET;
  const prevPasscode = process.env.SONORA_OWNER_PASSCODE;
  const prevVercel = process.env.VERCEL;
  process.env.SONORA_SESSION_SECRET = 'test-recovery-session-secret-0123456789abcdef';
  process.env.SONORA_OWNER_PASSCODE = 'recovery-test-passcode';
  process.env.VERCEL = '1';

  const { createSonoraApp } = await import('../../server.js');
  const app = await createSonoraApp();

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const originalFetch = globalThis.fetch;
  const capturedUpstreamRanges: string[] = [];
  const fakeTotalBytes = 6 * 1024 * 1024;

  try {
    // 1. Verify /api/health returns 200
    const healthRes = await originalFetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { ok: boolean; service: string };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.service, 'sonora');

    // 1b. Verify unauthenticated bootstrap on Vercel serverless stays locked (HTTP 401)
    const anonBootRes = await originalFetch(`${baseUrl}/api/auth/bootstrap`);
    assert.equal(anonBootRes.status, 401);

    // 2. Verify unauthorized email is strictly rejected with HTTP 403
    const rejectRes = await originalFetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({
        email: 'unauthorized@example.com',
        passcode: 'recovery-test-passcode',
      }),
    });
    assert.equal(rejectRes.status, 403);

    // 3. Seal TWO owner tokens: an older stale Bearer (no Drive token) and a newer Drive-connected cookie
    const key = deriveSessionEncryptionKey(process.env.SONORA_SESSION_SECRET);
    const now = Date.now();
    const staleBearerToken = sealOwnerSession(
      {
        tokenId: 'stale-bearer-id',
        email: 'rahulsharrrrrrr@gmail.com',
        displayName: 'Rahila Sharm',
        avatarUrl: '',
        authMode: 'owner_passcode',
        googleAccessToken: null,
        googleTokenExpiresAt: null,
        googlePermissionScope: 'none',
        googleGrantedScopes: [],
        canReadDrive: false,
        canUploadToDrive: false,
        driveApiVerified: false,
        selectedFolderAccessible: null,
        googleAccountEmail: null,
        googleAccountName: null,
        googleAccountPicture: null,
        driveStatus: 'not_connected',
        createdAt: now - 60_000,
        expiresAt: now + 3_600_000,
      },
      key
    );
    const newerDriveCookieToken = sealOwnerSession(
      {
        tokenId: 'newer-drive-cookie-id',
        email: 'rahulsharrrrrrr@gmail.com',
        displayName: 'Rahila Sharm',
        avatarUrl: '',
        authMode: 'google_verified',
        googleAccessToken: 'ya29.mock-drive-token',
        googleTokenExpiresAt: now + 3_000_000,
        googlePermissionScope: 'drive.readonly+drive.file',
        googleGrantedScopes: ['https://www.googleapis.com/auth/drive.readonly'],
        canReadDrive: true,
        canUploadToDrive: false,
        driveApiVerified: true,
        selectedFolderAccessible: true,
        googleAccountEmail: 'rahulsharrrrrrr@gmail.com',
        googleAccountName: 'Rahila Sharm',
        googleAccountPicture: null,
        driveStatus: 'connected',
        selectedDriveFolderId: '1nvk5LK8gpx_UW2igL3w09EcNK4Xo6DqM',
        selectedDriveFolderName: 'My Drive / MUSIC',
        selectedDriveFolderConfirmed: true,
        includeDriveSubfolders: true,
        createdAt: now,
        expiresAt: now + 3_600_000,
      },
      key
    );

    // Bootstrap with STALE Bearer + NEWER Drive cookie -> server MUST prefer the Drive-connected session!
    const bootstrapRes = await originalFetch(`${baseUrl}/api/auth/bootstrap`, {
      headers: {
        Authorization: `Bearer ${staleBearerToken}`,
        Cookie: `sonora_owner_session=${encodeURIComponent(newerDriveCookieToken)}`,
      },
    });
    assert.equal(bootstrapRes.status, 200);
    const bootJson = (await bootstrapRes.json()) as {
      authenticated: boolean;
      profile?: { driveConnected: boolean };
      driveSync?: { status: string; folderConfirmed: boolean; selectedFolderId: string };
    };
    assert.equal(bootJson.authenticated, true);
    assert.equal(bootJson.profile?.driveConnected, true);
    assert.equal(bootJson.driveSync?.status, 'connected');
    assert.equal(bootJson.driveSync?.folderConfirmed, true);
    assert.equal(bootJson.driveSync?.selectedFolderId, '1nvk5LK8gpx_UW2igL3w09EcNK4Xo6DqM');

    // 4. Mock Google Drive upstream fetch for /api/owner/drive-stream/:fileId and verify bounded Range clamping + head cache
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
        const hdrs = (init?.headers || {}) as Record<string, string>;
        const range = hdrs.Range || hdrs.range || '';
        capturedUpstreamRanges.push(range);
        const m = /^bytes=(\d+)-(\d+)$/.exec(range);
        assert.ok(m, `Expected bounded upstream Range header, got "${range}"`);
        const start = Number(m[1]);
        const end = Math.min(Number(m[2]), fakeTotalBytes - 1);
        const body = new Uint8Array(end - start + 1);
        body.fill(0x42);
        return new Response(body, {
          status: 206,
          headers: {
            'Content-Type': 'audio/mpeg',
            'Content-Range': `bytes ${start}-${end}/${fakeTotalBytes}`,
            'Content-Length': String(body.byteLength),
          },
        });
      }
      return originalFetch(input, init);
    };

    const firstStartMs = Date.now();
    const streamRes1 = await originalFetch(
      `${baseUrl}/api/owner/drive-stream/1AbCdEfGhIjKlMnOpQrStUvWxYz`,
      {
        headers: {
          Cookie: `sonora_owner_session=${encodeURIComponent(newerDriveCookieToken)}`,
          Range: 'bytes=0-',
        },
      }
    );
    const firstBuf = new Uint8Array(await streamRes1.arrayBuffer());
    const firstElapsedMs = Date.now() - firstStartMs;

    assert.equal(streamRes1.status, 206);
    assert.equal(capturedUpstreamRanges.length, 1);
    assert.equal(capturedUpstreamRanges[0], `bytes=0-${DEFAULT_INITIAL_RANGE_BYTES - 1}`);
    assert.equal(firstBuf.byteLength, DEFAULT_INITIAL_RANGE_BYTES);
    assert.ok(firstBuf.byteLength < 4.5 * 1024 * 1024);
    assert.ok(firstElapsedMs < 2000);

    // Second open-ended Range: bytes=0- must serve immediately from the 512 KB in-memory head cache (0 upstream calls!)
    const secondStartMs = Date.now();
    const streamRes2 = await originalFetch(
      `${baseUrl}/api/owner/drive-stream/1AbCdEfGhIjKlMnOpQrStUvWxYz`,
      {
        headers: {
          Cookie: `sonora_owner_session=${encodeURIComponent(newerDriveCookieToken)}`,
          Range: 'bytes=0-',
        },
      }
    );
    const secondBuf = new Uint8Array(await streamRes2.arrayBuffer());
    const secondElapsedMs = Date.now() - secondStartMs;

    assert.equal(streamRes2.status, 206);
    assert.equal(capturedUpstreamRanges.length, 1); // Zero additional upstream Drive fetches!
    assert.equal(secondBuf.byteLength, 512 * 1024);
    assert.ok(secondElapsedMs < 200);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevSecret === undefined) delete process.env.SONORA_SESSION_SECRET;
    else process.env.SONORA_SESSION_SECRET = prevSecret;
    if (prevPasscode === undefined) delete process.env.SONORA_OWNER_PASSCODE;
    else process.env.SONORA_OWNER_PASSCODE = prevPasscode;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});
