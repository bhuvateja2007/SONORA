import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  INITIAL_PLAYLISTS,
  INITIAL_TRACKS,
  PRESERVED_ARTWORK_PRESETS,
  STITCH_IMAGES,
} from '../data/catalog';
import { DEMO_CATALOG_BACKUP } from '../data/demoCatalogBackup';
import { SONORA_CLEANUP_AUDIT_INVENTORY } from '../data/cleanupAuditInventory';
import {
  isDuplicateTrack,
  parseAudioMetadataFromBytes,
} from './localMusicEngine';
import {
  discoverDriveAudioFilesFromFolder,
  DRIVE_STATUS_LABELS,
  explainDriveScopeCapability,
  isValidDriveId,
  isVerifiedDriveAudioFile,
  listDriveFolders,
  mapDriveFileToTrack,
  withExponentialRetry,
} from './googleDriveSync';
import {
  checkTrackPlaybackCompatibility,
  detectBrowserAudioCapabilities,
} from './audioCodecSupport';
import {
  buildNonOverwritingCopyName,
  computeStableLocalFileId,
  findDriveDuplicateForTrack,
  MAX_AUDIO_UPLOAD_BYTES,
  validateMusicFile,
} from './musicFileValidation';
import {
  DriveUploadError,
  formatUploadEta,
  formatUploadSpeed,
  parseDriveResumeByteOffset,
  summarizeUploadQueue,
  uploadAudioFileResumable,
} from './driveUploadManager';
import { Track } from '../types/music';
import { createSonoraApp } from '../../server';
import type { AddressInfo } from 'node:net';

const STORE_PATH = path.resolve(process.cwd(), '.aistudio', 'sonora-private-store.json');

test('Phase 1 & 2: Demo catalog is cleared while all 7 STITCH_IMAGES visual assets and recoverable backup are preserved', () => {
  // Active catalog starts clean with 0 demo tracks
  assert.equal(INITIAL_TRACKS.length, 0);

  // Sample playlists removed; only empty Favourite Songs container remains
  assert.equal(INITIAL_PLAYLISTS.length, 1);
  assert.equal(INITIAL_PLAYLISTS[0].id, 'favourites');
  assert.equal(INITIAL_PLAYLISTS[0].trackIds.length, 0);

  // All 7 STITCH_IMAGES visual artworks are preserved untouched
  assert.ok(STITCH_IMAGES.avatar.startsWith('data:image/svg+xml;utf8,'));
  assert.ok(STITCH_IMAGES.solarisDrift.startsWith('data:image/svg+xml;utf8,'));
  assert.ok(STITCH_IMAGES.midnightFrequencies.startsWith('data:image/svg+xml;utf8,'));
  assert.ok(STITCH_IMAGES.echoesGlass.startsWith('data:image/svg+xml;utf8,'));
  assert.ok(STITCH_IMAGES.velvetHorizon.startsWith('data:image/svg+xml;utf8,'));
  assert.ok(STITCH_IMAGES.kineticPulse.startsWith('data:image/svg+xml;utf8,'));
  assert.ok(STITCH_IMAGES.ambientArchive.startsWith('data:image/svg+xml;utf8,'));
  assert.equal(PRESERVED_ARTWORK_PRESETS.length, 6);

  // Recoverable backup contains all 10 pre-cleanup demo tracks and 2 sample playlists
  assert.equal(DEMO_CATALOG_BACKUP.removedDemoTracks.length, 10);
  assert.equal(DEMO_CATALOG_BACKUP.removedSamplePlaylists.length, 2);
  assert.equal(SONORA_CLEANUP_AUDIT_INVENTORY.length, 9);
});

test('Phase 3: parseAudioMetadataFromBytes never invents missing metadata for untagged files', () => {
  const emptyBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46]); // RIFF header with no tags
  const meta = parseAudioMetadataFromBytes('Session_Take_01.wav', 'audio/wav', emptyBytes);

  assert.equal(meta.title, 'Session_Take_01');
  assert.equal(meta.artist, 'Unknown Artist');
  assert.equal(meta.album, 'Untagged Album');
  assert.equal(meta.year, null);
  assert.equal(meta.shortFormat, 'WAV');
  assert.equal(meta.untaggedMetadata, true);
});

test('Phase 3: parseAudioMetadataFromBytes extracts real ID3v2 tags when present', () => {
  // Build a minimal valid ID3v2.3 header with TIT2 ("Acoustic Dawn") and TPE1 ("Bhuvan")
  const makeFrame = (id: string, text: string): number[] => {
    const textBytes = Array.from(new TextEncoder().encode(text));
    const size = 1 + textBytes.length; // 1 encoding byte (3 = UTF-8) + text
    return [
      id.charCodeAt(0),
      id.charCodeAt(1),
      id.charCodeAt(2),
      id.charCodeAt(3),
      0,
      0,
      0,
      size,
      0,
      0,
      3, // UTF-8 encoding
      ...textBytes,
    ];
  };

  const frames = [
    ...makeFrame('TIT2', 'Acoustic Dawn'),
    ...makeFrame('TPE1', 'Bhuvan'),
    ...makeFrame('TALB', 'Personal Masters'),
    ...makeFrame('TYER', '2026'),
  ];

  const header = new Uint8Array([
    0x49,
    0x44,
    0x33, // "ID3"
    3,
    0, // v2.3.0
    0, // flags
    0,
    0,
    0,
    frames.length, // synchsafe tag size (<127)
    ...frames,
  ]);

  const parsed = parseAudioMetadataFromBytes('track01.mp3', 'audio/mpeg', header);
  assert.equal(parsed.title, 'Acoustic Dawn');
  assert.equal(parsed.artist, 'Bhuvan');
  assert.equal(parsed.album, 'Personal Masters');
  assert.equal(parsed.year, 2026);
  assert.equal(parsed.untaggedMetadata, false);
});

test('Phase 3: isDuplicateTrack detects duplicates by driveFileId, md5Checksum, or title+artist+fileSizeBytes', () => {
  const existing: Track[] = [
    {
      id: 'drive-abc123',
      driveFileId: 'abc123',
      md5Checksum: 'md5-hash-001',
      title: 'Master 01',
      artist: 'Unknown Artist',
      album: 'Untagged Album',
      year: null,
      source: 'Google Drive',
      duration: 180,
      format: 'FLAC',
      shortFormat: 'FLAC',
      artwork: STITCH_IMAGES.solarisDrift,
      fallbackHue: '',
      isFavourite: false,
      isOffline: false,
      sizeMb: 24.5,
      fileSizeBytes: 25690112,
      addedDaysAgo: 0,
      synthProfile: { baseFreq: 130, scaleOffsets: [0], bpm: 80, warmth: 1000 },
      lyrics: [],
    },
  ];

  // Match by driveFileId
  assert.equal(isDuplicateTrack(existing, { driveFileId: 'abc123' }), true);
  // Match by md5Checksum
  assert.equal(isDuplicateTrack(existing, { md5Checksum: 'md5-hash-001' }), true);
  // Match by title + artist + fileSizeBytes
  assert.equal(
    isDuplicateTrack(existing, {
      title: 'Master 01',
      artist: 'Unknown Artist',
      fileSizeBytes: 25690112,
    }),
    true
  );
  // Non-duplicate
  assert.equal(
    isDuplicateTrack(existing, {
      driveFileId: 'xyz999',
      md5Checksum: 'md5-hash-002',
      title: 'Master 02',
      artist: 'Unknown Artist',
      fileSizeBytes: 19000000,
    }),
    false
  );
});

test('Phase 2: Google Drive ID validation prevents query injection & mapDriveFileToTrack never leaks OAuth tokens', () => {
  assert.equal(isValidDriveId('root'), true);
  assert.equal(isValidDriveId('1A2b3C4d5E6f7G8h9I0j'), true);
  assert.equal(isValidDriveId("root' or '1'='1"), false);
  assert.equal(isValidDriveId('../etc/passwd'), false);
  assert.equal(isValidDriveId('short'), false);

  const track = mapDriveFileToTrack(
    {
      id: '1A2b3C4d5E6f7G8h9I0j',
      name: 'Acoustic_Master_24bit.flac',
      mimeType: 'audio/flac',
      size: '52428800',
      md5Checksum: 'abc123md5',
    },
    'folder_music_1234',
    0,
    false
  );

  // Never embeds access_token or raw download URL
  assert.equal(track.audioUrl, undefined);
  assert.equal(track.driveFileId, '1A2b3C4d5E6f7G8h9I0j');
  assert.equal(track.driveFolderId, 'folder_music_1234');
  assert.equal(track.duration, 0); // never fabricated
  assert.equal(track.artist, 'Unknown Artist');
  assert.equal(track.album, 'Untagged Album');
  assert.equal(track.shortFormat, 'FLAC');
  assert.equal(track.sizeMb, 50);

  // All 10+ genuine Google Drive states have explicit labels
  assert.ok(Object.keys(DRIVE_STATUS_LABELS).length >= 10);
  assert.equal(DRIVE_STATUS_LABELS.not_connected, 'Not Connected');
  assert.equal(DRIVE_STATUS_LABELS.reauthorization_required, 'Reauthorization Required');
});

test('Phase 2: Google Drive folder browsing, paginated discovery, new uploads, missing files, and retry mode work accurately', async () => {
  assert.equal(
    isVerifiedDriveAudioFile({ id: '1', name: 'song.flac', mimeType: 'audio/flac' }),
    true
  );
  assert.equal(
    isVerifiedDriveAudioFile({
      id: '2',
      name: 'notes.pdf',
      mimeType: 'application/pdf',
    }),
    false
  );
  assert.equal(
    isVerifiedDriveAudioFile({
      id: '3',
      name: 'trashed_song.mp3',
      mimeType: 'audio/mpeg',
      trashed: true,
    }),
    false
  );

  const scopeInfo = explainDriveScopeCapability('drive.file');
  assert.equal(scopeInfo.canAutoDiscoverFolderUploads, false);
  assert.ok(scopeInfo.detail.includes('drive.readonly'));

  // 1. Folder listing
  const folderFetch = (async (url: string) => {
    assert.ok(String(url).includes('application%2Fvnd.google-apps.folder'));
    return new Response(
      JSON.stringify({
        files: [
          { id: 'folder_music_0001', name: 'Personal Lossless Music' },
          { id: 'folder_other_0002', name: 'Podcasts' },
        ],
      }),
      { status: 200 }
    );
  }) as unknown as typeof fetch;

  const folderResult = await listDriveFolders({
    accessToken: 'test-token',
    parentId: 'root',
    fetchImpl: folderFetch,
  });
  assert.equal(folderResult.folders.length, 2);
  assert.equal(folderResult.folders[0].name, 'Personal Lossless Music');

  // 2. Paginated discovery + deduplication
  let callCount = 0;
  const mockFetch = (async () => {
    callCount += 1;
    if (callCount === 1) {
      return new Response(
        JSON.stringify({
          nextPageToken: 'page-2',
          files: [
            {
              id: 'file_00000001',
              name: ' Nocturne_24bit.flac',
              mimeType: 'audio/flac',
              size: '41943040',
              md5Checksum: 'hash-1',
            },
            {
              id: 'doc-ignore-001',
              name: 'Cover.jpg',
              mimeType: 'image/jpeg',
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify({
        files: [
          {
            id: 'file_00000001', // duplicate on page 2
            name: 'Nocturne_24bit.flac',
            mimeType: 'audio/flac',
            size: '41943040',
            md5Checksum: 'hash-1',
          },
          {
            id: 'file_00000002',
            name: 'Prelude.wav',
            mimeType: 'audio/wav',
            size: '31457280',
            md5Checksum: 'hash-2',
          },
        ],
      }),
      { status: 200 }
    );
  }) as unknown as typeof fetch;

  const firstSync = await discoverDriveAudioFilesFromFolder({
    accessToken: 'test-token',
    folderId: 'folder_music_0001',
    existingTracks: [],
    fetchImpl: mockFetch,
  });

  assert.equal(callCount, 2);
  assert.equal(firstSync.pagesScanned, 2);
  assert.equal(firstSync.totalDiscovered, 3); // 3 audio files across 2 pages (image ignored)
  assert.equal(firstSync.addedTracks.length, 2); // 2 unique tracks added
  assert.equal(firstSync.duplicatesSkipped, 1); // 1 duplicate skipped
  assert.equal(firstSync.newUploadsDetected, 0); // initial sync
  assert.equal(firstSync.addedTracks[0].audioUrl, undefined);

  // 3. Subsequent sync: detects 1 new upload + 1 missing/deleted source file
  const secondSyncFetch = (async () =>
    new Response(
      JSON.stringify({
        files: [
          {
            id: 'file_00000001', // still present
            name: 'Nocturne_24bit.flac',
            mimeType: 'audio/flac',
            size: '41943040',
            md5Checksum: 'hash-1',
          },
          // file_00000002 removed from Drive!
          {
            id: 'file_00000003', // newly uploaded file
            name: 'Future_Upload.m4a',
            mimeType: 'audio/mp4',
            size: '12582912',
            md5Checksum: 'hash-3',
          },
        ],
      }),
      { status: 200 }
    )) as unknown as typeof fetch;

  const secondSync = await discoverDriveAudioFilesFromFolder({
    accessToken: 'test-token',
    folderId: 'folder_music_0001',
    existingTracks: firstSync.addedTracks,
    fetchImpl: secondSyncFetch,
  });

  assert.equal(secondSync.newUploadsDetected, 1);
  assert.equal(secondSync.addedTracks.length, 1);
  assert.equal(secondSync.addedTracks[0].isNewUpload, true);
  assert.deepEqual(secondSync.missingDriveTrackIds, ['drive-file_00000002']);
  assert.deepEqual(secondSync.reconciledExistingDriveIds, ['drive-file_00000001']);

  // 4. Retry mode captures per-file failure without throwing
  const retryFetch = (async () =>
    new Response(JSON.stringify({ error: 'gone' }), { status: 404 })) as unknown as typeof fetch;

  const retryResult = await discoverDriveAudioFilesFromFolder({
    accessToken: 'test-token',
    folderId: 'folder_music_0001',
    existingTracks: firstSync.addedTracks,
    retryFileIds: ['file_missing_999'],
    fetchImpl: retryFetch,
  });
  assert.equal(retryResult.failedFiles.length, 1);
  assert.equal(retryResult.failedFiles[0].fileId, 'file_missing_999');

  // 5. Exponential retry NEVER retries 401/403/404
  let attempts = 0;
  await assert.rejects(
    async () => {
      await withExponentialRetry(async () => {
        attempts += 1;
        const err = new Error('Unauthorized') as Error & { status: number };
        err.status = 401;
        throw err;
      }, 3, 5);
    },
    /Unauthorized/
  );
  assert.equal(attempts, 1);
});

test('Phase 2.4: Browser audio codec verification detects supported & unsupported formats truthfully without silent transcoding', () => {
  // Simulate Chrome-like browser: FLAC/WAV/MP3/M4A/AAC/OGG supported, ALAC unsupported
  const chromeCanPlay = (mime: string): '' | 'maybe' | 'probably' => {
    if (mime.includes('alac')) return '';
    if (mime.includes('flac') || mime.includes('mpeg') || mime.includes('wav')) return 'probably';
    if (mime.includes('mp4') || mime.includes('aac') || mime.includes('ogg')) return 'maybe';
    return '';
  };

  const capabilities = detectBrowserAudioCapabilities(chromeCanPlay);
  assert.equal(capabilities.length, 7);
  assert.equal(capabilities.find((c) => c.format === 'FLAC')?.support, 'probably');
  assert.equal(capabilities.find((c) => c.format === 'ALAC')?.support, 'unsupported');

  const flacCheck = checkTrackPlaybackCompatibility(
    { shortFormat: 'FLAC', mimeType: 'audio/flac', title: 'Master', format: 'Lossless FLAC' },
    chromeCanPlay
  );
  assert.equal(flacCheck.playable, true);
  assert.equal(flacCheck.reason, null);

  const alacCheck = checkTrackPlaybackCompatibility(
    { shortFormat: 'ALAC', mimeType: 'audio/alac', title: 'Apple Master', format: 'Apple Lossless ALAC' },
    chromeCanPlay
  );
  assert.equal(alacCheck.playable, false);
  assert.equal(alacCheck.support, 'unsupported');
  assert.ok(alacCheck.reason?.includes('will not silently transcode'));
  assert.ok(alacCheck.fallbackSuggestion?.includes('Download the original file'));
});

test('Phase 2 Backend API: Express Drive endpoints enforce owner auth, truthful disconnected startup, ID validation, and stream protection', async () => {
  const originalStoreRaw = fs.existsSync(STORE_PATH)
    ? fs.readFileSync(STORE_PATH, 'utf-8')
    : null;
  const app = await createSonoraApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    // 1. Unauthenticated requests to protected Drive endpoints must fail with 401
    const unauthFolders = await fetch(`${base}/api/owner/drive-folders`);
    assert.equal(unauthFolders.status, 401);

    const unauthStream = await fetch(`${base}/api/owner/drive-stream/1A2b3C4d5E6f7G8h9I0j`);
    assert.equal(unauthStream.status, 401);

    // 2. Unauthorized email rejected on /api/auth/verify with 403
    const unauthVerify = await fetch(`${base}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: JSON.stringify({ email: 'intruder@example.com' }),
    });
    assert.equal(unauthVerify.status, 403);

    // 3. Bootstrap returns owner session with Drive truthfully NOT connected
    const bootRes = await fetch(`${base}/api/auth/bootstrap`);
    assert.equal(bootRes.status, 200);
    const bootData = (await bootRes.json()) as {
      authenticated: boolean;
      token: string;
      profile: { driveConnected: boolean };
      driveSync: { status: string; discoveredFilesCount: number };
    };
    assert.equal(bootData.authenticated, true);
    assert.equal(bootData.profile.driveConnected, false);
    assert.equal(bootData.driveSync.status, 'not_connected');

    const ownerHeaders = {
      Authorization: `Bearer ${bootData.token}`,
      'Content-Type': 'application/json',
      'X-Sonora-Client': 'sonora-web-v1',
    };

    // 4. Drive sync without Google OAuth token returns 401 AUTHORIZATION_REQUIRED
    const syncNoToken = await fetch(`${base}/api/owner/drive-sync`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(syncNoToken.status, 401);
    const syncErr = (await syncNoToken.json()) as { code: string };
    assert.equal(syncErr.code, 'AUTHORIZATION_REQUIRED');

    // 5. Folder config rejects malicious folder IDs with 400
    const badConfig = await fetch(`${base}/api/owner/drive-config`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        selectedDriveFolderId: "root' or '1'='1",
        selectedDriveFolder: 'Injected',
      }),
    });
    assert.equal(badConfig.status, 400);

    // 6. Drive stream proxy rejects invalid file IDs with 400 and missing Google token with 401 REAUTH_REQUIRED
    const badStreamId = await fetch(`${base}/api/owner/drive-stream/invalid..id`, {
      headers: { Authorization: `Bearer ${bootData.token}` },
    });
    assert.equal(badStreamId.status, 400);

    const noGoogleTokenStream = await fetch(
      `${base}/api/owner/drive-stream/1A2b3C4d5E6f7G8h9I0j`,
      {
        headers: { Authorization: `Bearer ${bootData.token}` },
      }
    );
    assert.equal(noGoogleTokenStream.status, 401);
    const streamErr = (await noGoogleTokenStream.json()) as { code: string };
    assert.equal(streamErr.code, 'REAUTH_REQUIRED');

    // 7. Large 400-track personal library sync (exceeding old 512kb limit) succeeds without PayloadTooLargeError
    //    and expands compact `preset:<id>` artwork references back to intact STITCH_IMAGES data URIs
    const existingLibRes = await fetch(`${base}/api/owner/library`, {
      headers: { Authorization: `Bearer ${bootData.token}` },
    });
    const existingLib = (await existingLibRes.json()) as {
      tracks: Track[];
      playlists: unknown[];
    };

    try {
      const bulkTracks: Track[] = Array.from({ length: 400 }, (_, idx) => ({
        id: `drive-bulk-${idx}`,
        driveFileId: `bulkFileId_${String(idx).padStart(6, '0')}`,
        title: `Lossless Master Track ${idx + 1}`,
        artist: 'Unknown Artist',
        album: 'Untagged Album',
        year: null,
        source: 'Google Drive',
        duration: 215,
        format: 'Lossless FLAC',
        shortFormat: 'FLAC',
        artwork: idx === 0 ? 'preset:solarisDrift' : STITCH_IMAGES.solarisDrift,
        fallbackHue: 'from-[#FF7138]/40 via-[#380D00] to-[#17171B]',
        isFavourite: false,
        isOffline: false,
        sizeMb: 38.4,
        addedDaysAgo: 0,
        synthProfile: { baseFreq: 130, scaleOffsets: [0], bpm: 84, warmth: 1000 },
        lyrics: [],
      }));

      const rawJson = JSON.stringify({ tracks: bulkTracks, playlists: [] });
      assert.ok(rawJson.length > 600_000, 'Bulk test payload should exceed old 512kb limit');

      const bulkPostRes = await fetch(`${base}/api/owner/library`, {
        method: 'POST',
        headers: ownerHeaders,
        body: rawJson,
      });
      assert.equal(bulkPostRes.status, 200);
      const bulkPostData = (await bulkPostRes.json()) as { ok: boolean; tracksCount: number };
      assert.equal(bulkPostData.ok, true);
      assert.equal(bulkPostData.tracksCount, 400);

      const getLibRes = await fetch(`${base}/api/owner/library`, {
        headers: { Authorization: `Bearer ${bootData.token}` },
      });
      const getLibData = (await getLibRes.json()) as { tracks: Track[] };
      assert.equal(getLibData.tracks[0].artwork, STITCH_IMAGES.solarisDrift);
    } finally {
      // Restore prior owner library state so tests never pollute local store
      await fetch(`${base}/api/owner/library`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          tracks: existingLib.tracks ?? [],
          playlists: existingLib.playlists ?? [],
        }),
      });
    }

    // 8. Oversized payload on standard endpoint returns structured JSON 413 instead of HTML stack trace
    const hugeBody = JSON.stringify({ email: 'a'.repeat(2_200_000) });
    const tooLargeRes = await fetch(`${base}/api/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonora-Client': 'sonora-web-v1',
      },
      body: hugeBody,
    });
    assert.equal(tooLargeRes.status, 413);
    const tooLargeData = (await tooLargeRes.json()) as { code: string };
    assert.equal(tooLargeData.code, 'PAYLOAD_TOO_LARGE');

    // 9. Phase 2.1: Picker folder authorization & Drive upload registration (audio-only + zero duplication)
    const preLibRes = await fetch(`${base}/api/owner/library`, {
      headers: { Authorization: `Bearer ${bootData.token}` },
    });
    const preLib = (await preLibRes.json()) as {
      tracks: Track[];
      playlists: unknown[];
      driveSync?: {
        selectedFolderId: string;
        selectedFolderName: string;
        includeSubfolders: boolean;
      };
    };

    try {
      // 9a. Picker config persists pickerAuthorizedFolderId
      const pickerRes = await fetch(`${base}/api/owner/drive-config`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          selectedDriveFolderId: '1PickerFolderAuth001',
          selectedDriveFolder: 'My Drive / MUSIC',
          includeSubfolders: false,
          pickerAuthorized: true,
        }),
      });
      assert.equal(pickerRes.status, 200);
      const pickerData = (await pickerRes.json()) as {
        ok: boolean;
        driveSync: { pickerAuthorizedFolderId: string | null };
      };
      assert.equal(pickerData.ok, true);
      assert.equal(pickerData.driveSync.pickerAuthorizedFolderId, '1PickerFolderAuth001');

      // 9b. Duplicate check enforces invalid folder ID rejection & missing Google token 401
      const badDupRes = await fetch(
        `${base}/api/owner/drive-check-duplicate?folderId=bad'id&fileName=test.flac`,
        { headers: { Authorization: `Bearer ${bootData.token}` } }
      );
      assert.equal(badDupRes.status, 400);

      const cleanDupRes = await fetch(
        `${base}/api/owner/drive-check-duplicate?folderId=1PickerFolderAuth001&fileName=never_seen_unique_song_999.flac`,
        { headers: { Authorization: `Bearer ${bootData.token}` } }
      );
      assert.equal(cleanDupRes.status, 200);
      const cleanDupData = (await cleanDupRes.json()) as {
        ok: boolean;
        duplicateFound: boolean;
      };
      assert.equal(cleanDupData.ok, true);
      assert.equal(cleanDupData.duplicateFound, false);

      // 9c. Upload registration strictly rejects non-audio files (PDF, PNG, EXE)
      const nonAudioReg = await fetch(`${base}/api/owner/drive-upload-register`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          driveFileId: '1UploadedDriveFile999',
          driveFolderId: '1PickerFolderAuth001',
          fileName: 'contract.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 51200,
        }),
      });
      assert.equal(nonAudioReg.status, 400);
      const nonAudioBody = (await nonAudioReg.json()) as { code: string };
      assert.equal(nonAudioBody.code, 'NON_AUDIO_REJECTED');

      // 9d. Upload registration rejects invalid Drive file ID
      const badIdReg = await fetch(`${base}/api/owner/drive-upload-register`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          driveFileId: '../evil',
          driveFolderId: '1PickerFolderAuth001',
          fileName: 'track.flac',
          mimeType: 'audio/flac',
          sizeBytes: 1024000,
        }),
      });
      assert.equal(badIdReg.status, 400);

      // 9e. Registering an uploaded Drive file merges cleanly onto the existing local track (no duplicate!)
      const localTrack: Track = {
        id: 'local-merge-test-001',
        localFileId: 'local-merge-test-001',
        fileName: 'Studio_Test_Take.flac',
        title: 'Studio Test Take',
        artist: 'Bhuvan',
        album: 'Personal Masters',
        year: 2026,
        source: 'Local Device',
        duration: 185,
        format: 'Lossless FLAC',
        shortFormat: 'FLAC',
        artwork: STITCH_IMAGES.solarisDrift,
        fallbackHue: 'from-[#FF7138]/40 via-[#380D00] to-[#17171B]',
        isFavourite: false,
        isOffline: true,
        offlineStatus: 'available_offline',
        uploadStatus: 'local_only',
        sizeMb: 28.4,
        fileSizeBytes: 29779558,
        mimeType: 'audio/flac',
        addedDaysAgo: 0,
        synthProfile: { baseFreq: 130, scaleOffsets: [0], bpm: 84, warmth: 1000 },
        lyrics: [],
      };

      await fetch(`${base}/api/owner/library`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          tracks: [localTrack, ...(preLib.tracks ?? [])],
          playlists: preLib.playlists ?? [],
        }),
      });

      const mergeRes = await fetch(`${base}/api/owner/drive-upload-register`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          localTrackId: 'local-merge-test-001',
          driveFileId: '1VerifiedDriveUploadId01',
          folderId: '1PickerFolderAuth001',
          fileName: 'Studio_Test_Take.flac',
          mimeType: 'audio/flac',
          sizeBytes: 29779558,
          md5Checksum: 'abc987def654',
        }),
      });
      assert.equal(mergeRes.status, 200);
      const mergeData = (await mergeRes.json()) as {
        ok: boolean;
        mergedIntoExisting: boolean;
        track: Track;
      };
      assert.equal(mergeData.ok, true);
      assert.equal(mergeData.mergedIntoExisting, true);
      assert.equal(mergeData.track.id, 'local-merge-test-001');
      assert.equal(mergeData.track.driveFileId, '1VerifiedDriveUploadId01');
      assert.equal(mergeData.track.driveFolderId, '1PickerFolderAuth001');
      assert.equal(mergeData.track.uploadStatus, 'saved_to_drive');

      const postMergeLibRes = await fetch(`${base}/api/owner/library`, {
        headers: { Authorization: `Bearer ${bootData.token}` },
      });
      const postMergeLib = (await postMergeLibRes.json()) as { tracks: Track[] };
      const matchingEntries = postMergeLib.tracks.filter(
        (t) => t.driveFileId === '1VerifiedDriveUploadId01' || t.id === 'local-merge-test-001'
      );
      assert.equal(matchingEntries.length, 1, 'Merged track must never duplicate in unified library');
    } finally {
      // Restore exact pre-test library & folder config so local store remains spotless
      await fetch(`${base}/api/owner/library`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          tracks: preLib.tracks ?? [],
          playlists: preLib.playlists ?? [],
        }),
      });
      if (preLib.driveSync) {
        await fetch(`${base}/api/owner/drive-config`, {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({
            selectedDriveFolderId: preLib.driveSync.selectedFolderId,
            selectedDriveFolder: preLib.driveSync.selectedFolderName,
            includeSubfolders: preLib.driveSync.includeSubfolders,
            pickerAuthorized: false,
          }),
        });
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (originalStoreRaw !== null) {
      fs.writeFileSync(STORE_PATH, originalStoreRaw, 'utf-8');
    }
  }
});

test('Phase 2.1: Strict music-only policy accepts supported audio and rejects images, videos, PDFs, docs, executables, and archives', () => {
  const validFiles = [
    { name: 'master.flac', mimeType: 'audio/flac', sizeBytes: 42_000_000 },
    { name: 'recording.wav', mimeType: 'audio/wav', sizeBytes: 25_000_000 },
    { name: 'song.mp3', mimeType: 'audio/mpeg', sizeBytes: 8_500_000 },
    { name: 'apple.m4a', mimeType: 'audio/mp4', sizeBytes: 12_000_000 },
    { name: 'stream.aac', mimeType: 'audio/aac', sizeBytes: 5_000_000 },
    { name: 'vorbis.ogg', mimeType: 'audio/ogg', sizeBytes: 6_200_000 },
    { name: 'lossless.alac', mimeType: '', sizeBytes: 31_000_000 },
    { name: 'studio.aiff', mimeType: 'audio/aiff', sizeBytes: 40_000_000 },
  ];
  for (const f of validFiles) {
    const res = validateMusicFile(f);
    assert.equal(res.valid, true, `Expected ${f.name} to be accepted`);
    assert.ok(res.normalizedMime.startsWith('audio/'));
  }

  const rejectedFiles = [
    { name: 'cover.jpg', mimeType: 'image/jpeg', sizeBytes: 500_000 },
    { name: 'screenshot.png', mimeType: 'image/png', sizeBytes: 300_000 },
    { name: 'clip.mp4', mimeType: 'video/mp4', sizeBytes: 12_000_000 },
    { name: 'invoice.pdf', mimeType: 'application/pdf', sizeBytes: 150_000 },
    { name: 'notes.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sizeBytes: 40_000 },
    { name: 'installer.exe', mimeType: 'application/octet-stream', sizeBytes: 4_000_000 },
    { name: 'app.apk', mimeType: 'application/vnd.android.package-archive', sizeBytes: 8_000_000 },
    { name: 'archive.zip', mimeType: 'application/zip', sizeBytes: 9_000_000 },
    { name: 'empty.flac', mimeType: 'audio/flac', sizeBytes: 0 },
    { name: 'huge.wav', mimeType: 'audio/wav', sizeBytes: MAX_AUDIO_UPLOAD_BYTES + 1 },
    { name: 'unknown.bin', mimeType: 'application/octet-stream', sizeBytes: 1024 },
  ];
  for (const f of rejectedFiles) {
    const res = validateMusicFile(f);
    assert.equal(res.valid, false, `Expected ${f.name} to be rejected`);
    assert.ok(res.reason && res.reason.length > 0);
  }

  // Deterministic local IDs + duplicate matching + non-overwriting copy naming
  const idA = computeStableLocalFileId({ name: 'Take01.flac', sizeBytes: 10485760, lastModified: 1700000000 });
  const idB = computeStableLocalFileId({ name: 'take01.flac', sizeBytes: 10485760, lastModified: 1700000000 });
  assert.equal(idA, idB);
  assert.equal(buildNonOverwritingCopyName('Take01.flac'), 'Take01 (Copy 2).flac');

  const existingDrive: Track[] = [
    {
      id: 'drive-1ExistingDriveId',
      driveFileId: '1ExistingDriveId',
      fileName: 'Take01.flac',
      title: 'Take01',
      artist: 'Unknown Artist',
      album: 'Untagged Album',
      year: null,
      source: 'Google Drive',
      duration: 200,
      format: 'Lossless FLAC',
      shortFormat: 'FLAC',
      artwork: STITCH_IMAGES.solarisDrift,
      fallbackHue: '',
      isFavourite: false,
      isOffline: false,
      sizeMb: 10,
      fileSizeBytes: 10485760,
      addedDaysAgo: 0,
      synthProfile: { baseFreq: 130, scaleOffsets: [0], bpm: 84, warmth: 1000 },
      lyrics: [],
    },
  ];
  const foundDup = findDriveDuplicateForTrack(
    { fileName: 'Take01.flac', title: 'Take01', artist: 'Unknown Artist', fileSizeBytes: 10485760 },
    existingDrive
  );
  assert.equal(foundDup?.driveFileId, '1ExistingDriveId');
});

test('Phase 2.1: Resumable Google Drive audio upload handles multi-chunk 308 progress, interruption resume, cancellation, and scope errors', async () => {
  assert.equal(parseDriveResumeByteOffset('bytes=0-262143'), 262144);
  assert.equal(parseDriveResumeByteOffset(null), 0);
  assert.equal(formatUploadSpeed(2 * 1024 * 1024), '2.00 MB/s');
  assert.equal(formatUploadEta(75), '1m 15s left');

  const chunkSize = 256 * 1024;
  const totalBytes = chunkSize * 2 + 12_345; // 3 chunks
  const audioBytes = new Uint8Array(totalBytes);
  audioBytes.fill(0x55);
  const audioBlob = new Blob([audioBytes], { type: 'audio/flac' });

  // 1. Multi-chunk upload with interruption on chunk 2, followed by seamless resume from byte 262144!
  let putCalls = 0;
  let resumedOffsetSeen = -1;
  const sessionUrl = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=sonora_sess_1';

  const flakyFetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method || 'GET';
    const headers = (init?.headers || {}) as Record<string, string>;

    if (method === 'POST' && String(url).includes('uploadType=resumable')) {
      return new Response(null, {
        status: 200,
        headers: { Location: sessionUrl },
      });
    }

    if (method === 'PUT' && String(url) === sessionUrl) {
      const contentRange = headers['Content-Range'] || '';
      if (contentRange.startsWith('bytes */')) {
        // Server reports first 256 KB chunk was committed before drop
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${chunkSize - 1}` },
        });
      }

      putCalls += 1;
      if (putCalls === 1) {
        // Chunk 1 succeeds with 308
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${chunkSize - 1}` },
        });
      }
      if (putCalls === 2) {
        // Simulate network drop mid-upload on chunk 2
        throw new Error('ECONNRESET');
      }
      if (putCalls === 3) {
        // Resumed chunk 2 must start at byte 262144!
        assert.ok(contentRange.startsWith(`bytes ${chunkSize}-`));
        resumedOffsetSeen = chunkSize;
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${chunkSize * 2 - 1}` },
        });
      }
      // Final chunk completes with 200 OK & verified Drive file ID
      return new Response(
        JSON.stringify({
          id: '1ResumedFlacMaster001',
          name: 'Master_Session.flac',
          mimeType: 'audio/flac',
          size: String(totalBytes),
          md5Checksum: 'deadbeef1234',
        }),
        { status: 200 }
      );
    }

    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }) as unknown as typeof fetch;

  let savedSessionUri: string | null = null;
  await assert.rejects(
    async () => {
      await uploadAudioFileResumable({
        accessToken: 'test-oauth-token',
        fileBlob: audioBlob,
        fileName: 'Master_Session.flac',
        mimeType: 'audio/flac',
        destinationFolderId: '1TargetMusicFolder01',
        chunkSizeBytes: chunkSize,
        fetchImpl: flakyFetch,
      });
    },
    (err: unknown) => {
      assert.ok(err instanceof DriveUploadError);
      assert.equal(err.code, 'NETWORK_INTERRUPTED');
      savedSessionUri = err.resumableSessionUri;
      return true;
    }
  );
  assert.equal(savedSessionUri, sessionUrl);

  // Resume using preserved session URI
  const progressEvents: number[] = [];
  const completed = await uploadAudioFileResumable({
    accessToken: 'test-oauth-token',
    fileBlob: audioBlob,
    fileName: 'Master_Session.flac',
    mimeType: 'audio/flac',
    destinationFolderId: '1TargetMusicFolder01',
    existingSessionUri: savedSessionUri,
    chunkSizeBytes: chunkSize,
    onProgress: (p) => progressEvents.push(p.progressPercent),
    fetchImpl: flakyFetch,
  });

  assert.equal(resumedOffsetSeen, chunkSize);
  assert.equal(completed.file.id, '1ResumedFlacMaster001');
  assert.equal(progressEvents[progressEvents.length - 1], 100);

  // 2. Cancellation via AbortController aborts session via DELETE
  let deleteCalled = false;
  const controller = new AbortController();
  const cancelFetch = (async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      return new Response(null, { status: 200, headers: { Location: sessionUrl } });
    }
    if (init?.method === 'PUT') {
      controller.abort();
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    if (init?.method === 'DELETE' && String(url) === sessionUrl) {
      deleteCalled = true;
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 200 });
  }) as unknown as typeof fetch;

  await assert.rejects(
    async () => {
      await uploadAudioFileResumable({
        accessToken: 'test-oauth-token',
        fileBlob: audioBlob,
        fileName: 'Master_Session.flac',
        mimeType: 'audio/flac',
        destinationFolderId: '1TargetMusicFolder01',
        chunkSizeBytes: chunkSize,
        signal: controller.signal,
        fetchImpl: cancelFetch,
      });
    },
    (err: unknown) => err instanceof DriveUploadError && err.code === 'CANCELLED'
  );
  assert.equal(deleteCalled, true);

  // 3. Rejects non-audio file before making any network call
  await assert.rejects(
    async () => {
      await uploadAudioFileResumable({
        accessToken: 'test-oauth-token',
        fileBlob: new Blob(['hello'], { type: 'application/pdf' }),
        fileName: 'document.pdf',
        mimeType: 'application/pdf',
        destinationFolderId: '1TargetMusicFolder01',
      });
    },
    (err: unknown) => err instanceof DriveUploadError && err.code === 'INVALID_FILE'
  );

  // 4. Queue summary helper
  const summary = summarizeUploadQueue([
    { status: 'uploading' } as never,
    { status: 'queued' } as never,
    { status: 'completed' } as never,
    { status: 'failed' } as never,
    { status: 'cancelled' } as never,
  ]);
  assert.deepEqual(summary, { uploading: 1, queued: 1, completed: 1, failed: 1, cancelled: 1 });
});


