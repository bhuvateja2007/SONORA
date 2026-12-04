import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  DriveHeadChunkCache,
  parseByteRangeHeader,
  parseContentRangeTotal,
  pickAdjacentDrivePrefetchIds,
} from './playbackCache';
import {
  deriveSessionEncryptionKey,
  sealOwnerSession,
  SealedOwnerSessionData,
  unsealOwnerSession,
  verifyFirebaseIdToken,
} from './sessionCrypto';
import { Track } from '../types/music';

function makeDriveTrack(id: string, driveFileId: string): Track {
  return {
    id,
    title: `Song ${id}`,
    artist: 'Artist',
    album: 'Album',
    year: 2024,
    source: 'Google Drive',
    driveFileId,
    duration: 200,
    format: 'MP3',
    shortFormat: 'MP3',
    artwork: '/art.jpg',
    fallbackHue: '#FF7138',
    isFavourite: false,
    isOffline: false,
    sizeMb: 5,
    addedDaysAgo: 0,
    synthProfile: { baseFreq: 440, scaleOffsets: [0, 4, 7], bpm: 120, warmth: 1000 },
    lyrics: [],
  };
}

test('DriveHeadChunkCache parses ranges and serves fast 206 hits with strict LRU bounds', () => {
  const r1 = parseByteRangeHeader('bytes=0-');
  assert.deepEqual(r1, { start: 0, end: null, isSuffix: false });
  const r2 = parseByteRangeHeader('bytes=1024-65535');
  assert.deepEqual(r2, { start: 1024, end: 65535, isSuffix: false });
  const r3 = parseByteRangeHeader('bytes=-512', 4096);
  assert.deepEqual(r3, { start: 3584, end: 4095, isSuffix: true });
  assert.equal(parseContentRangeTotal('bytes 0-65535/5242880'), 5242880);

  const cache = new DriveHeadChunkCache({
    maxEntries: 2,
    maxTotalBytes: 256,
    maxHeadChunkBytes: 128,
    ttlMs: 60_000,
  });

  const payloadA = new Uint8Array(100).fill(7);
  const payloadB = new Uint8Array(100).fill(9);
  const payloadC = new Uint8Array(100).fill(11);

  cache.set('fileA', payloadA, 500_000, 'audio/mpeg', 1000);
  cache.set('fileB', payloadB, 600_000, 'audio/flac', 1000);
  assert.equal(cache.getEntryCount(), 2);

  // Touch fileA so fileB becomes LRU
  const hitOpenEnded = cache.resolveRangeHit('fileA', 'bytes=0-', 1005);
  assert.ok(hitOpenEnded);
  assert.equal(hitOpenEnded.status, 206);
  assert.equal(hitOpenEnded.slice.byteLength, 100);
  assert.equal(hitOpenEnded.contentRange, 'bytes 0-99/500000');

  const hitSub = cache.resolveRangeHit('fileA', 'bytes=10-29', 1005);
  assert.ok(hitSub);
  assert.equal(hitSub.slice.byteLength, 20);
  assert.equal(hitSub.slice[0], 7);

  // Bounded request past cached head misses cleanly so upstream fulfills it
  assert.equal(cache.resolveRangeHit('fileA', 'bytes=0-200', 1005), null);
  assert.equal(cache.resolveRangeHit('fileA', 'bytes=120-', 1005), null);

  // Adding fileC should evict fileB (LRU) while keeping total bytes <= 256
  cache.set('fileC', payloadC, 700_000, 'audio/mpeg', 1010);
  assert.equal(cache.getEntryCount(), 2);
  assert.equal(cache.get('fileB', 1015), null);
  assert.ok(cache.get('fileA', 1015));
  assert.ok(cache.get('fileC', 1015));
  assert.ok(cache.getTotalBytes() <= 256);
});

test('pickAdjacentDrivePrefetchIds chooses upcoming Drive tracks while skipping offline/warmed ones', () => {
  const queue = [
    makeDriveTrack('t1', 'd1'),
    { ...makeDriveTrack('t2', 'd2'), isOffline: true },
    makeDriveTrack('t3', 'd3'),
    makeDriveTrack('t4', 'd4'),
  ];
  const warmed = new Set(['d3']);
  const picks = pickAdjacentDrivePrefetchIds({
    queueTracks: queue,
    currentTrackId: 't1',
    limit: 2,
    alreadyWarmedIds: warmed,
  });
  assert.deepEqual(picks, ['d4']);
});

test('sealOwnerSession / unsealOwnerSession preserves session safely and rejects tampering', () => {
  const key = deriveSessionEncryptionKey('test-secret-material-1234567890');
  const now = Date.now();
  const data: SealedOwnerSessionData = {
    tokenId: 'tok1234567890',
    email: 'rahulsharrrrrrr@gmail.com',
    displayName: 'Rahila Sharm',
    avatarUrl: '',
    authMode: 'google_verified',
    googleAccessToken: 'ya29.ephemeral-test-token',
    googleTokenExpiresAt: now + 3_000_000,
    googlePermissionScope: 'drive.readonly+drive.file',
    googleGrantedScopes: ['drive.readonly', 'drive.file'],
    canReadDrive: true,
    canUploadToDrive: true,
    driveApiVerified: true,
    selectedFolderAccessible: true,
    googleAccountEmail: 'rahulsharrrrrrr@gmail.com',
    googleAccountName: 'Rahila Sharm',
    googleAccountPicture: '',
    driveStatus: 'connected',
    createdAt: now,
    expiresAt: now + 1000 * 60 * 60,
  };

  const sealed = sealOwnerSession(data, key);
  assert.ok(sealed.startsWith('s2.'));
  assert.equal(sealed.includes('ya29.'), false);
  assert.equal(sealed.includes('rahulsharrrrrrr'), false);

  const unsealed = unsealOwnerSession(sealed, key, now + 1000);
  assert.ok(unsealed);
  assert.equal(unsealed.email, 'rahulsharrrrrrr@gmail.com');
  assert.equal(unsealed.googleAccessToken, 'ya29.ephemeral-test-token');
  assert.equal(unsealed.canReadDrive, true);

  // Tamper check
  const tampered = `${sealed.slice(0, -4)}AAAA`;
  assert.equal(unsealOwnerSession(tampered, key, now + 1000), null);

  // Wrong key check
  const wrongKey = deriveSessionEncryptionKey('another-secret-material-000000');
  assert.equal(unsealOwnerSession(sealed, wrongKey, now + 1000), null);

  // Expiry check
  assert.equal(unsealOwnerSession(sealed, key, now + 1000 * 60 * 120), null);
});

test('verifyFirebaseIdToken verifies genuine RS256 Firebase JWT signature and rejects wrong issuer/signature', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const nowSec = Math.floor(Date.now() / 1000);

  const signJwt = (payloadObj: Record<string, unknown>, kid = 'kid-1') => {
    const hdr = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString('base64url');
    const pay = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${hdr}.${pay}`);
    signer.end();
    const sig = signer.sign(privateKey).toString('base64url');
    return `${hdr}.${pay}.${sig}`;
  };

  const validJwt = signJwt({
    iss: 'https://securetoken.google.com/just-tracer-516612-v7',
    aud: 'just-tracer-516612-v7',
    sub: 'uid-owner-1',
    email: 'rahulsharrrrrrr@gmail.com',
    email_verified: true,
    iat: nowSec - 10,
    exp: nowSec + 3600,
  });

  const okRes = await verifyFirebaseIdToken({
    idToken: validJwt,
    projectId: 'just-tracer-516612-v7',
    nowSec,
    fetchCerts: async () => ({ 'kid-1': pubPem }),
  });
  assert.equal(okRes.valid, true);
  assert.equal(okRes.email, 'rahulsharrrrrrr@gmail.com');
  assert.equal(okRes.emailVerified, true);

  const wrongAudJwt = signJwt({
    iss: 'https://securetoken.google.com/other-project',
    aud: 'other-project',
    sub: 'uid-owner-1',
    email: 'rahulsharrrrrrr@gmail.com',
    email_verified: true,
    iat: nowSec - 10,
    exp: nowSec + 3600,
  });
  const badRes = await verifyFirebaseIdToken({
    idToken: wrongAudJwt,
    projectId: 'just-tracer-516612-v7',
    nowSec,
    fetchCerts: async () => ({ 'kid-1': pubPem }),
  });
  assert.equal(badRes.valid, false);
});
