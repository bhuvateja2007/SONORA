import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import type { Track } from '../types/music';
import {
  describeAuthNetworkException,
  parseAuthApiResponse,
} from './authDiagnostics';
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

test('cold serverless flow: unauthenticated -> /api/auth/verify -> /api/owner/drive-connect -> Picker /api/owner/drive-config -> cookie persistence', async () => {
  const fs = await import('node:fs');
  const tmpStorePath = '/tmp/sonora-data/sonora-private-store.json';
  const prevTmpStore = fs.existsSync(tmpStorePath) ? fs.readFileSync(tmpStorePath, 'utf-8') : null;
  const prevSecret = process.env.SONORA_SESSION_SECRET;
  const prevVercel = process.env.VERCEL;
  process.env.SONORA_SESSION_SECRET = 'test-recovery-session-secret-0123456789abcdef';
  process.env.VERCEL = '1';

  const { createSonoraApp } = await import('../../server.js');
  const app = await createSonoraApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const originalFetch = globalThis.fetch;
  const mockGoogleToken = 'ya29.unit-test-live-google-token-secret-do-not-leak';

  const extractSessionCookie = (res: Response): string => {
    const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
    const rawList = typeof getSetCookie === 'function'
      ? getSetCookie.call(res.headers)
      : [res.headers.get('set-cookie') || ''];
    const match = rawList
      .map((line) => line.split(';')[0].trim())
      .find((pair) => pair.startsWith('sonora_owner_session=') && pair.length > 'sonora_owner_session='.length);
    assert.ok(match, 'Expected non-empty sonora_owner_session Set-Cookie header');
    return match;
  };

  try {
    // Mock Google OAuth userinfo, tokeninfo, and Drive API v3 about/files verification endpoints
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith('https://www.googleapis.com/oauth2/v3/userinfo')) {
        return new Response(
          JSON.stringify({
            email: 'rahulsharrrrrrr@gmail.com',
            email_verified: true,
            name: 'Rahila Sharm',
            picture: 'https://lh3.googleusercontent.com/test-avatar',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
        return new Response(
          JSON.stringify({
            email: 'rahulsharrrrrrr@gmail.com',
            scope:
              'openid email profile https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file',
            expires_in: '3500',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/about')) {
        return new Response(
          JSON.stringify({
            user: {
              emailAddress: 'rahulsharrrrrrr@gmail.com',
              displayName: 'Rahila Sharm',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files')) {
        return new Response(
          JSON.stringify({ files: [{ id: '1PickerFolderId999', name: 'MUSIC' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    };

    // 1. Unauthenticated /api/owner/drive-connect must still reject with 401 OWNER_SESSION_EXPIRED (never bypassed)
    const blockedConnect = await originalFetch(`${baseUrl}/api/owner/drive-connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({ googleAccessToken: mockGoogleToken }),
    });
    assert.equal(blockedConnect.status, 401);
    const blockedJson = (await blockedConnect.json()) as { code?: string };
    assert.equal(blockedJson.code, 'OWNER_SESSION_EXPIRED');

    // 2. Establish verified owner session via POST /api/auth/verify using Google OAuth token
    const verifyRes = await originalFetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({
        email: 'rahulsharrrrrrr@gmail.com',
        googleAccessToken: mockGoogleToken,
      }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyText = await verifyRes.text();
    assert.equal(verifyText.includes(mockGoogleToken), false, 'Raw Google token must never leak in /api/auth/verify');
    const verifyJson = JSON.parse(verifyText) as {
      authenticated: boolean;
      token: string;
      profile: { email: string };
    };
    assert.equal(verifyJson.authenticated, true);
    assert.equal(verifyJson.profile.email, 'rahulsharrrrrrr@gmail.com');
    const preDriveBearerToken = verifyJson.token;
    const preDriveCookie = extractSessionCookie(verifyRes);

    // 3. Connect Google Drive via POST /api/owner/drive-connect (drive.readonly + drive.file verified)
    const connectRes = await originalFetch(`${baseUrl}/api/owner/drive-connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${preDriveBearerToken}`,
        Cookie: preDriveCookie,
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({ googleAccessToken: mockGoogleToken }),
    });
    assert.equal(connectRes.status, 200);
    const connectText = await connectRes.text();
    assert.equal(connectText.includes(mockGoogleToken), false, 'Raw Google token must never leak in /api/owner/drive-connect');
    const connectJson = JSON.parse(connectText) as {
      ok: boolean;
      token: string;
      driveSync: {
        status: string;
        canReadDrive: boolean;
        canUploadToDrive: boolean;
        driveApiVerified: boolean;
      };
    };
    assert.equal(connectJson.ok, true);
    assert.equal(connectJson.driveSync.status, 'connected');
    assert.equal(connectJson.driveSync.canReadDrive, true);
    assert.equal(connectJson.driveSync.canUploadToDrive, true);
    assert.equal(connectJson.driveSync.driveApiVerified, true);
    const driveConnectedCookie = extractSessionCookie(connectRes);

    // 4. Confirm Picker folder via POST /api/owner/drive-config -> returns refreshed sealed token + Set-Cookie
    const pickerConfigRes = await originalFetch(`${baseUrl}/api/owner/drive-config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${connectJson.token}`,
        Cookie: driveConnectedCookie,
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({
        selectedDriveFolderId: '1PickerFolderId999',
        selectedDriveFolder: 'My Drive / MUSIC',
        includeSubfolders: true,
        pickerAuthorized: true,
      }),
    });
    assert.equal(pickerConfigRes.status, 200);
    const pickerJson = (await pickerConfigRes.json()) as {
      ok: boolean;
      token?: string;
      pickerAuthorizedFolderId?: string | null;
      driveSync?: { folderConfirmed: boolean; selectedFolderId: string };
    };
    assert.equal(pickerJson.ok, true);
    assert.ok(pickerJson.token, 'Expected refreshed sealed token from /api/owner/drive-config');
    assert.equal(pickerJson.pickerAuthorizedFolderId, '1PickerFolderId999');
    assert.equal(pickerJson.driveSync?.folderConfirmed, true);
    const pickerCookie = extractSessionCookie(pickerConfigRes);

    // 5. Subsequent GET /api/auth/bootstrap with STALE pre-Drive Bearer + NEWEST Picker cookie preserves full Drive state
    const reloadBootRes = await originalFetch(`${baseUrl}/api/auth/bootstrap`, {
      headers: {
        Authorization: `Bearer ${preDriveBearerToken}`,
        Cookie: pickerCookie,
      },
    });
    assert.equal(reloadBootRes.status, 200);
    const reloadBootJson = (await reloadBootRes.json()) as {
      authenticated: boolean;
      profile: { driveConnected: boolean };
      driveSync: {
        status: string;
        canReadDrive: boolean;
        canUploadToDrive: boolean;
        folderConfirmed: boolean;
        selectedFolderId: string;
      };
    };
    assert.equal(reloadBootJson.authenticated, true);
    assert.equal(reloadBootJson.profile.driveConnected, true);
    assert.equal(reloadBootJson.driveSync.status, 'connected');
    assert.equal(reloadBootJson.driveSync.canReadDrive, true);
    assert.equal(reloadBootJson.driveSync.canUploadToDrive, true);
    assert.equal(reloadBootJson.driveSync.folderConfirmed, true);
    assert.equal(reloadBootJson.driveSync.selectedFolderId, '1PickerFolderId999');
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevSecret === undefined) delete process.env.SONORA_SESSION_SECRET;
    else process.env.SONORA_SESSION_SECRET = prevSecret;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevTmpStore === null) {
      try {
        if (fs.existsSync(tmpStorePath)) fs.unlinkSync(tmpStorePath);
      } catch {
        // Ignore cleanup errors
      }
    } else {
      fs.writeFileSync(tmpStorePath, prevTmpStore, 'utf-8');
    }
  }
});

test('parseAuthApiResponse accurately classifies Vercel 500 HTML, invalid JSON, 403 mismatch, 401 Firebase/passcode/session errors, and network failures', async () => {
  const html500 = new Response('A server error has occurred: FUNCTION_INVOCATION_FAILED', {
    status: 500,
    headers: { 'Content-Type': 'text/plain' },
  });
  const parsed500 = await parseAuthApiResponse(html500, '/api/auth/verify');
  assert.equal(parsed500.ok, false);
  assert.equal(parsed500.category, 'server_function_error');
  assert.ok(parsed500.errorMessage?.includes('HTTP 500'));

  const mismatch403 = new Response(
    JSON.stringify({ code: 'OWNER_IDENTITY_MISMATCH', error: 'Owner identity mismatch' }),
    { status: 403, headers: { 'Content-Type': 'application/json' } }
  );
  const parsed403 = await parseAuthApiResponse(mismatch403, '/api/auth/verify');
  assert.equal(parsed403.category, 'owner_identity_mismatch');
  assert.equal(parsed403.errorMessage, 'Owner identity mismatch');

  const fb401 = new Response(
    JSON.stringify({ code: 'FIREBASE_TOKEN_INVALID', error: 'Firebase ID token expired.' }),
    { status: 401, headers: { 'Content-Type': 'application/json' } }
  );
  const parsedFb = await parseAuthApiResponse(fb401, '/api/auth/verify');
  assert.equal(parsedFb.category, 'firebase_verification_failed');
  assert.equal(parsedFb.errorMessage, 'Firebase ID token expired.');

  const pass401 = new Response(
    JSON.stringify({ code: 'INVALID_PASSCODE', error: 'Invalid owner passcode.' }),
    { status: 401, headers: { 'Content-Type': 'application/json' } }
  );
  const parsedPass = await parseAuthApiResponse(pass401, '/api/auth/verify');
  assert.equal(parsedPass.category, 'invalid_passcode');

  const expired401 = new Response(
    JSON.stringify({ code: 'OWNER_SESSION_EXPIRED', error: 'Session expired' }),
    { status: 401, headers: { 'Content-Type': 'application/json' } }
  );
  const parsedExp = await parseAuthApiResponse(expired401, '/api/owner/drive-connect');
  assert.equal(parsedExp.category, 'session_expired');

  const netMsg = describeAuthNetworkException(new TypeError('Failed to fetch'), '/api/auth/verify');
  assert.ok(netMsg.includes('/api/auth/verify'));
  assert.ok(netMsg.includes('Failed to fetch'));
});

test('POST /api/auth/verify returns clean 401 FIREBASE_TOKEN_INVALID on malformed JWT and falls back to strict passcode verification when passcode is supplied', async () => {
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

  try {
    // 1. Unauthenticated /api/auth/bootstrap returns 401 WITH hasPasscodeConfigured: true
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap`);
    assert.equal(bootRes.status, 401);
    const bootJson = (await bootRes.json()) as { hasPasscodeConfigured?: boolean; code?: string };
    assert.equal(bootJson.code, 'OWNER_SESSION_EXPIRED');
    assert.equal(bootJson.hasPasscodeConfigured, true);

    // 2. Malformed Firebase token without passcode -> clean 401 FIREBASE_TOKEN_INVALID (not 403 or raw JSON.parse error)
    const badFbRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({
        email: 'rahulsharrrrrrr@gmail.com',
        firebaseIdToken: 'invalid.jwt.token',
      }),
    });
    assert.equal(badFbRes.status, 401);
    const badFbJson = (await badFbRes.json()) as { code?: string; error?: string };
    assert.equal(badFbJson.code, 'FIREBASE_TOKEN_INVALID');
    assert.equal(badFbJson.error, 'Malformed Firebase ID token payload.');

    // 3. Stale/malformed Firebase token WITH valid owner passcode -> succeeds (200) for canonical owner
    const fallbackPassRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({
        email: 'rahulsharrrrrrr@gmail.com',
        firebaseIdToken: 'invalid.jwt.token',
        passcode: 'recovery-test-passcode',
      }),
    });
    assert.equal(fallbackPassRes.status, 200);
    const fallbackPassJson = (await fallbackPassRes.json()) as { authenticated?: boolean; token?: string };
    assert.equal(fallbackPassJson.authenticated, true);
    assert.ok(fallbackPassJson.token);

    // 4. Wrong owner email with valid passcode STILL strictly rejected with HTTP 403
    const unauthRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({
        email: 'intruder@example.com',
        passcode: 'recovery-test-passcode',
      }),
    });
    assert.equal(unauthRes.status, 403);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevSecret === undefined) delete process.env.SONORA_SESSION_SECRET;
    else process.env.SONORA_SESSION_SECRET = prevSecret;
    if (prevPasscode === undefined) delete process.env.SONORA_OWNER_PASSCODE;
    else process.env.SONORA_OWNER_PASSCODE = prevPasscode;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});

