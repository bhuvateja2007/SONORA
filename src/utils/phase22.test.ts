import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { STITCH_IMAGES } from '../data/catalog';
import {
  computeSquareCropRect,
  detectImageMagicBytes,
  isValidArtworkId,
  isValidTrackIdForArtwork,
  parseAndValidateImageDataUrl,
  validateArtworkImageFile,
} from './artworkManager';
import {
  buildDriveDiagnosticSteps,
  DRIVE_STATUS_LABELS,
  sanitizeDiagnosticDetail,
} from './googleDriveSync';

const STORE_PATH = path.resolve(process.cwd(), '.aistudio', 'sonora-private-store.json');
const ARTWORK_DIR = path.resolve(process.cwd(), '.aistudio', 'private-artwork');

// Minimal valid 1x1 PNG (68 bytes)
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

// Minimal valid JPEG header bytes
const FAKE_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
]);
// Minimal valid WebP RIFF/WEBP header bytes
const FAKE_WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

test('Phase 2.2 Part A — All 10 required Google Drive connection state labels & token sanitization', () => {
  const requiredStatuses = [
    ['not_connected', 'Not Connected'],
    ['signing_in', 'Signing In'],
    ['awaiting_permission', 'Awaiting Permission'],
    ['authenticated', 'Authenticated'],
    ['checking_permissions', 'Checking Drive Permissions'],
    ['authorizing_folder', 'Authorizing Folder'],
    ['connected', 'Connected'],
    ['syncing', 'Synchronizing'],
    ['reauthorization_required', 'Reauthorization Required'],
    ['connection_failed', 'Connection Failed'],
  ] as const;

  for (const [key, expectedLabel] of requiredStatuses) {
    assert.equal(DRIVE_STATUS_LABELS[key], expectedLabel);
  }

  const redacted = sanitizeDiagnosticDetail(
    'Failed call with Bearer ya29.a0ARrdaM999secretToken and access_token=secret123'
  );
  assert.ok(!redacted.includes('ya29.a0ARrdaM999secretToken'));
  assert.ok(!redacted.includes('secret123'));

  const steps = buildDriveDiagnosticSteps();
  assert.equal(steps.length, 12);
  assert.equal(steps[0].step, 1);
  assert.equal(steps[11].step, 12);
});

test('Phase 2.2 Part B — Magic-byte image validation rejects spoofed & unsupported files', () => {
  const pngBytes = new Uint8Array(Buffer.from(TINY_PNG_BASE64, 'base64'));
  assert.equal(detectImageMagicBytes(pngBytes), 'image/png');
  assert.equal(detectImageMagicBytes(FAKE_JPEG_BYTES), 'image/jpeg');
  assert.equal(detectImageMagicBytes(FAKE_WEBP_BYTES), 'image/webp');
  assert.equal(detectImageMagicBytes(new TextEncoder().encode('GIF89a1234567890')), null);
  assert.equal(detectImageMagicBytes(new TextEncoder().encode('<svg xmlns="x"></svg>')), null);

  // Valid PNG data URL
  const okPng = parseAndValidateImageDataUrl(TINY_PNG_DATA_URL);
  assert.equal(okPng.valid, true);
  assert.equal(okPng.mimeType, 'image/png');
  assert.equal(okPng.extension, 'png');

  // Spoofed MIME: PNG bytes declared as JPEG -> rejected
  const spoofed = parseAndValidateImageDataUrl(`data:image/jpeg;base64,${TINY_PNG_BASE64}`);
  assert.equal(spoofed.valid, false);

  // Unsupported SVG / GIF / TXT rejected
  const svgCheck = validateArtworkImageFile({
    name: 'cover.svg',
    mimeType: 'image/svg+xml',
    sizeBytes: 256,
  });
  assert.equal(svgCheck.valid, false);

  const txtCheck = validateArtworkImageFile({
    name: 'notes.txt',
    mimeType: 'text/plain',
    sizeBytes: 120,
    headerBytes: new TextEncoder().encode('hello world text file'),
  });
  assert.equal(txtCheck.valid, false);

  // Oversized file (>10 MB) rejected
  const hugeCheck = validateArtworkImageFile({
    name: 'huge.png',
    mimeType: 'image/png',
    sizeBytes: 12 * 1024 * 1024,
    headerBytes: pngBytes,
  });
  assert.equal(hugeCheck.valid, false);
});

test('Phase 2.2 Part B — Square crop math stays strictly in bounds with zero distortion', () => {
  const cases = [
    { w: 1920, h: 1080 },
    { w: 1080, h: 1920 },
    { w: 1000, h: 1000 },
  ];
  for (const { w, h } of cases) {
    for (const zoom of [1, 1.5, 2.25, 3]) {
      for (const offsetXPercent of [-100, -50, 0, 50, 100]) {
        for (const offsetYPercent of [-100, 0, 100]) {
          const rect = computeSquareCropRect(w, h, { zoom, offsetXPercent, offsetYPercent });
          assert.ok(rect.sSize > 0);
          assert.ok(rect.sx >= 0 && rect.sy >= 0);
          assert.ok(rect.sx + rect.sSize <= w + 0.001);
          assert.ok(rect.sy + rect.sSize <= h + 0.001);
        }
      }
    }
  }
});

test('Phase 2.2 Part B — Track ID & Artwork ID validators block path traversal', () => {
  assert.equal(isValidTrackIdForArtwork('drive-1ELg0CCN7gDQAojIJlEirZ48lMLh2ynye'), true);
  assert.equal(isValidTrackIdForArtwork('../etc/passwd'), false);
  assert.equal(isValidTrackIdForArtwork('track/evil'), false);
  assert.equal(isValidTrackIdForArtwork('track\\evil'), false);

  assert.equal(isValidArtworkId('art-0123456789abcdef0123456789abcdef'), true);
  assert.equal(isValidArtworkId('../art-0123456789abcdef'), false);
  assert.equal(isValidArtworkId('art-0123456789abcdef/../../secret'), false);
});

test('Phase 2.2 Integration — Express Drive Connect Diagnostics & Private Song Artwork API', async () => {
  const originalStoreExists = fs.existsSync(STORE_PATH);
  const originalStoreRaw = originalStoreExists ? fs.readFileSync(STORE_PATH, 'utf-8') : null;
  const originalArtworkFiles = fs.existsSync(ARTWORK_DIR)
    ? new Set(fs.readdirSync(ARTWORK_DIR))
    : new Set<string>();

  const originalFetch = globalThis.fetch;
  let server: http.Server | null = null;

  try {
    const { createSonoraApp } = await import('../../server');
    const app = await createSonoraApp();

    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Bootstrap owner session
    const bootRes = await originalFetch(`${baseUrl}/api/auth/bootstrap`);
    assert.equal(bootRes.status, 200);
    const bootData = (await bootRes.json()) as {
      authenticated: boolean;
      token: string;
      profile: { email: string };
    };
    assert.equal(bootData.authenticated, true);
    const ownerToken = bootData.token;
    const ownerEmail = bootData.profile.email;

    // 1. Diagnostics endpoint requires owner authentication
    const unauthDiag = await originalFetch(`${baseUrl}/api/owner/drive-diagnostics`);
    assert.equal(unauthDiag.status, 401);

    const authDiag = await originalFetch(`${baseUrl}/api/owner/drive-diagnostics`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(authDiag.status, 200);
    const diagBody = await authDiag.text();
    assert.ok(!diagBody.includes('ya29.'));

    // 2. Drive connect MUST fail (NOT report connected) when Google Drive API v3 reachability probe returns 403
    let mockMode: 'probe_403' | 'tokeninfo_503_probe_ok' | 'full_ok' | 'wrong_email' = 'probe_403';
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith(baseUrl)) {
        return originalFetch(input, init);
      }
      if (url.includes('oauth2/v3/userinfo')) {
        const email = mockMode === 'wrong_email' ? 'intruder@example.com' : ownerEmail;
        return new Response(JSON.stringify({ email, email_verified: true, name: 'Test Owner' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('oauth2.googleapis.com/tokeninfo') || url.includes('oauth2/v3/tokeninfo')) {
        if (mockMode === 'tokeninfo_503_probe_ok') {
          return new Response('service unavailable', { status: 503 });
        }
        return new Response(
          JSON.stringify({
            scope:
              'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('googleapis.com/drive/v3/files')) {
        if (mockMode === 'probe_403') {
          return new Response(JSON.stringify({ error: { message: 'Drive API disabled' } }), {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            id: '1nvk5LK8gpx_UW2igL3w09EcNK4Xo6DqM',
            name: 'MUSIC',
            trashed: false,
            files: [{ id: 'mockFile1', name: 'Test.mp3', mimeType: 'audio/mpeg', size: '1024000' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const failConnect = await originalFetch(`${baseUrl}/api/owner/drive-connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({ googleAccessToken: 'ya29.mockTokenSecretValue123456' }),
    });
    assert.equal(failConnect.status, 403);
    const failJson = (await failConnect.json()) as {
      ok: boolean;
      driveSync?: { status: string; driveApiVerified?: boolean };
    };
    assert.equal(failJson.ok, false);
    assert.notEqual(failJson.driveSync?.status, 'connected');
    assert.equal(failJson.driveSync?.driveApiVerified, false);
    // Ensure raw token NEVER leaks in diagnostics response
    assert.ok(!JSON.stringify(failJson).includes('ya29.mockTokenSecretValue123456'));

    // 3. tokeninfo HTTP 503 fallback succeeds when Drive API v3 probe succeeds
    mockMode = 'tokeninfo_503_probe_ok';
    const fallbackRes = await originalFetch(`${baseUrl}/api/owner/drive-connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({ googleAccessToken: 'ya29.mockTokenFallback999' }),
    });
    assert.equal(fallbackRes.status, 200);
    const fallbackJson = (await fallbackRes.json()) as {
      ok: boolean;
      driveSync: { status: string; driveApiVerified: boolean };
    };
    assert.equal(fallbackJson.ok, true);
    assert.equal(fallbackJson.driveSync.status, 'connected');
    assert.equal(fallbackJson.driveSync.driveApiVerified, true);

    // 4. Full ok connect with both drive.readonly & drive.file -> sync MUST preserve drive.readonly+drive.file
    mockMode = 'full_ok';
    const fullOkRes = await originalFetch(`${baseUrl}/api/owner/drive-connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({ googleAccessToken: 'ya29.mockTokenFullOk777' }),
    });
    assert.equal(fullOkRes.status, 200);
    const fullOkJson = (await fullOkRes.json()) as {
      driveSync: { permissionScope: string; canUploadToDrive: boolean };
    };
    assert.equal(fullOkJson.driveSync.permissionScope, 'drive.readonly+drive.file');
    assert.equal(fullOkJson.driveSync.canUploadToDrive, true);

    // 5. Unauthorized email rejected with OWNER_IDENTITY_MISMATCH (no multi-owner switching)
    mockMode = 'wrong_email';
    const wrongEmailRes = await originalFetch(`${baseUrl}/api/owner/drive-connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({ googleAccessToken: 'ya29.mockWrongEmail' }),
    });
    assert.equal(wrongEmailRes.status, 403);
    const wrongEmailJson = (await wrongEmailRes.json()) as {
      code?: string;
      errorCode?: string;
      error?: string;
    };
    assert.equal(wrongEmailJson.code, 'OWNER_IDENTITY_MISMATCH');
    assert.equal(wrongEmailJson.errorCode, 'OWNER_IDENTITY_MISMATCH');
    assert.ok(wrongEmailJson.error?.includes('rahulsharrrrrrr@gmail.com'));

    // 5b. Canonical owner identity is reconciled to rahulsharrrrrrr@gmail.com
    assert.equal(ownerEmail, 'rahulsharrrrrrr@gmail.com');
    assert.equal(process.env.SONORA_OWNER_EMAIL, 'rahulsharrrrrrr@gmail.com');

    // 5c. Expired/invalid owner session token returns 401 OWNER_SESSION_EXPIRED (distinct from GOOGLE_OAUTH_EXPIRED)
    const expiredSessionRes = await originalFetch(
      `${baseUrl}/api/owner/drive-stream/1ELg0CCN7gDQAojIJlEirZ48lMLh2ynye`,
      {
        headers: { Authorization: 'Bearer expired_or_unknown_owner_token' },
      }
    );
    assert.equal(expiredSessionRes.status, 401);
    const expiredSessionJson = (await expiredSessionRes.json()) as {
      code?: string;
      errorCode?: string;
    };
    assert.equal(expiredSessionJson.code, 'OWNER_SESSION_EXPIRED');
    assert.equal(expiredSessionJson.errorCode, 'OWNER_SESSION_EXPIRED');

    // 5d. Real Google Drive HTTP Range streaming for YeYo-SenSongsMp3.Co (1ELg0CCN7gDQAojIJlEirZ48lMLh2ynye)
    //     Verify 206 Partial Content, Content-Range, Content-Length, Accept-Ranges: bytes, and audio/mpeg Content-Type
    //     both via Authorization Bearer header AND via HttpOnly sonora_owner_session cookie (used by <audio> Range requests)
    mockMode = 'full_ok';
    await originalFetch(`${baseUrl}/api/owner/drive-connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({ googleAccessToken: 'ya29.mockTokenStreamRange01' }),
    });

    const prevFetchForStream = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('drive/v3/files/1ELg0CCN7gDQAojIJlEirZ48lMLh2ynye?alt=media')) {
        const reqHeaders = (init?.headers || {}) as Record<string, string>;
        const rangeHdr = reqHeaders.Range || reqHeaders.range || '';
        const mp3Slice = new Uint8Array(1024);
        // ID3v2 header bytes "ID3"
        mp3Slice[0] = 0x49;
        mp3Slice[1] = 0x44;
        mp3Slice[2] = 0x33;
        if (rangeHdr === 'bytes=0-1023') {
          return new Response(mp3Slice, {
            status: 206,
            headers: {
              'Content-Type': 'application/octet-stream', // Upstream often returns octet-stream; server must resolve to audio/mpeg
              'Content-Range': 'bytes 0-1023/3768738',
              'Content-Length': '1024',
              'Accept-Ranges': 'bytes',
            },
          });
        }
        return new Response(mp3Slice, {
          status: 200,
          headers: {
            'Content-Type': 'audio/mpeg',
            'Content-Length': '1024',
          },
        });
      }
      return prevFetchForStream(input, init);
    }) as typeof fetch;

    const setCookieHeader = bootRes.headers.get('set-cookie') || '';
    assert.ok(
      setCookieHeader.includes('sonora_owner_session='),
      'Bootstrap must set HttpOnly sonora_owner_session cookie for <audio> Range requests'
    );
    const cookiePair = setCookieHeader.split(';')[0];

    const rangeStreamRes = await originalFetch(
      `${baseUrl}/api/owner/drive-stream/1ELg0CCN7gDQAojIJlEirZ48lMLh2ynye`,
      {
        headers: {
          Cookie: cookiePair,
          Range: 'bytes=0-1023',
        },
      }
    );
    assert.equal(rangeStreamRes.status, 206);
    assert.equal(rangeStreamRes.headers.get('content-type'), 'audio/mpeg');
    assert.equal(rangeStreamRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(rangeStreamRes.headers.get('content-range'), 'bytes 0-1023/3768738');
    const streamedBytes = new Uint8Array(await rangeStreamRes.arrayBuffer());
    assert.equal(streamedBytes.byteLength, 1024);
    assert.equal(streamedBytes[0], 0x49); // 'I'
    assert.equal(streamedBytes[1], 0x44); // 'D'
    assert.equal(streamedBytes[2], 0x33); // '3'
    globalThis.fetch = prevFetchForStream;

    // 6. Part B — Artwork API security & full lifecycle (Upload -> Persist -> Serve -> Sync Preserve -> Reset/Remove)
    const libRes = await originalFetch(`${baseUrl}/api/owner/library`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const libData = (await libRes.json()) as { tracks: Array<{ id: string; artwork: string }> };
    let targetTrackId = libData.tracks[0]?.id;
    if (!targetTrackId) {
      // Seed a temporary track if store is empty
      targetTrackId = 'local-test-track-001';
      await originalFetch(`${baseUrl}/api/owner/library`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
          'X-Sonora-Client': 'sonora-web-v1',
        },
        body: JSON.stringify({
          tracks: [
            {
              id: targetTrackId,
              title: 'Test Song',
              artist: 'Unknown Artist',
              album: 'Untagged Album',
              year: null,
              source: 'Local Device',
              duration: 180,
              format: 'FLAC',
              shortFormat: 'FLAC',
              artwork: STITCH_IMAGES.ambientArchive,
              fallbackHue: '#FF7138',
              isFavourite: false,
              isOffline: true,
              sizeMb: 12,
              addedDaysAgo: 0,
              synthProfile: { baseFreq: 130, scaleOffsets: [0, 3, 7], bpm: 84, warmth: 1000 },
              lyrics: [],
            },
          ],
          playlists: [],
        }),
      });
    }

    // 6a. Unauthenticated artwork POST rejected with 401
    const unauthArt = await originalFetch(
      `${baseUrl}/api/owner/tracks/${encodeURIComponent(targetTrackId)}/artwork`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Sonora-Client': 'sonora-web-v1' },
        body: JSON.stringify({ mode: 'upload', imageDataUrl: TINY_PNG_DATA_URL }),
      }
    );
    assert.equal(unauthArt.status, 401);

    // 6b. Missing CSRF header rejected with 403
    const noHeaderArt = await originalFetch(
      `${baseUrl}/api/owner/tracks/${encodeURIComponent(targetTrackId)}/artwork`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ mode: 'upload', imageDataUrl: TINY_PNG_DATA_URL }),
      }
    );
    assert.equal(noHeaderArt.status, 403);

    // 6c. Path traversal ID rejected with 400
    const badIdArt = await originalFetch(
      `${baseUrl}/api/owner/tracks/${encodeURIComponent('..%2Fevil')}/artwork`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
          'X-Sonora-Client': 'sonora-web-v1',
        },
        body: JSON.stringify({ mode: 'upload', imageDataUrl: TINY_PNG_DATA_URL }),
      }
    );
    assert.equal(badIdArt.status, 400);

    // 6d. Spoofed / non-image payload rejected with 400
    const invalidPayloadArt = await originalFetch(
      `${baseUrl}/api/owner/tracks/${encodeURIComponent(targetTrackId)}/artwork`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
          'X-Sonora-Client': 'sonora-web-v1',
        },
        body: JSON.stringify({
          mode: 'upload',
          imageDataUrl: 'data:text/plain;base64,aGVsbG8gd29ybGQ=',
        }),
      }
    );
    assert.equal(invalidPayloadArt.status, 400);

    // 6e. Valid PNG upload saves privately, persists in GET /api/owner/library, and serves via GET /api/owner/artwork/:id
    const uploadArtRes = await originalFetch(
      `${baseUrl}/api/owner/tracks/${encodeURIComponent(targetTrackId)}/artwork`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
          'X-Sonora-Client': 'sonora-web-v1',
        },
        body: JSON.stringify({ mode: 'upload', imageDataUrl: TINY_PNG_DATA_URL }),
      }
    );
    assert.equal(uploadArtRes.status, 200);
    const uploadArtJson = (await uploadArtRes.json()) as {
      ok: boolean;
      customArtworkId: string;
      hasCustomArtwork: boolean;
      track: { artwork: string; hasCustomArtwork: boolean; customArtworkId: string };
    };
    assert.equal(uploadArtJson.ok, true);
    assert.equal(uploadArtJson.hasCustomArtwork, true);
    assert.ok(isValidArtworkId(uploadArtJson.customArtworkId));
    assert.ok(uploadArtJson.track.artwork.startsWith('data:image/png;base64,'));

    // Authenticated GET /api/owner/artwork/:id serves image; unauthenticated returns 401
    const unauthImgGet = await originalFetch(
      `${baseUrl}/api/owner/artwork/${encodeURIComponent(uploadArtJson.customArtworkId)}`
    );
    assert.equal(unauthImgGet.status, 401);

    const authImgGet = await originalFetch(
      `${baseUrl}/api/owner/artwork/${encodeURIComponent(uploadArtJson.customArtworkId)}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert.equal(authImgGet.status, 200);
    assert.equal(authImgGet.headers.get('content-type'), 'image/png');

    // Verify persistence via GET /api/owner/library
    const libAfterUpload = await originalFetch(`${baseUrl}/api/owner/library`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const libAfterJson = (await libAfterUpload.json()) as {
      tracks: Array<{ id: string; hasCustomArtwork?: boolean; artwork: string }>;
    };
    const updatedInLib = libAfterJson.tracks.find((t) => t.id === targetTrackId);
    assert.equal(updatedInLib?.hasCustomArtwork, true);
    assert.ok(updatedInLib?.artwork.startsWith('data:image/png;base64,'));

    // 6f. DELETE /api/owner/tracks/:id/artwork?mode=reset restores original artwork & deletes private file
    const resetRes = await originalFetch(
      `${baseUrl}/api/owner/tracks/${encodeURIComponent(targetTrackId)}/artwork?mode=reset`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'X-Sonora-Client': 'sonora-web-v1',
        },
      }
    );
    assert.equal(resetRes.status, 200);
    const resetJson = (await resetRes.json()) as {
      ok: boolean;
      hasCustomArtwork: boolean;
      track: { hasCustomArtwork: boolean; customArtworkId: string | null };
    };
    assert.equal(resetJson.ok, true);
    assert.equal(resetJson.hasCustomArtwork, false);
    assert.equal(resetJson.track.customArtworkId, null);

    // Deleted artwork file should now return 404
    const deletedImgGet = await originalFetch(
      `${baseUrl}/api/owner/artwork/${encodeURIComponent(uploadArtJson.customArtworkId)}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } }
    );
    assert.equal(deletedImgGet.status, 404);

    // Preserved STITCH_IMAGES presets remain completely intact (all 7 entries)
    assert.equal(Object.keys(STITCH_IMAGES).length, 7);
  } finally {
    globalThis.fetch = originalFetch;
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    // Strictly restore owner's real store and clean any test artwork files created during test
    if (originalStoreRaw !== null) {
      fs.writeFileSync(STORE_PATH, originalStoreRaw, 'utf-8');
    }
    if (fs.existsSync(ARTWORK_DIR)) {
      for (const file of fs.readdirSync(ARTWORK_DIR)) {
        if (!originalArtworkFiles.has(file)) {
          fs.rmSync(path.join(ARTWORK_DIR, file), { force: true });
        }
      }
    }
  }
});
