import test from 'node:test';
import assert from 'node:assert/strict';
import { Playlist, SonoraNotification, Track } from '../types/music';
import {
  buildMediaMetadataInit,
  buildMusicSearchExamples,
  DEFAULT_NOTIFICATION_PREFERENCES,
  deletePlaylistFromList,
  filterVisibleNotifications,
  pickSteppedTrack,
  removeTrackFromPlaylistInList,
  renamePlaylistInList,
  resolveActiveNavigationTracks,
} from './stage3bLogic';

function makeTrack(id: string, overrides: Partial<Track> = {}): Track {
  return {
    id,
    title: `Track ${id}`,
    artist: `Artist ${id}`,
    album: `Album ${id}`,
    year: 2024,
    source: 'Google Drive',
    duration: 210,
    format: 'MP3',
    shortFormat: 'MP3',
    artwork: '/images/solaris.jpg',
    fallbackHue: '#FF7138',
    isFavourite: false,
    isOffline: false,
    sizeMb: 4.5,
    addedDaysAgo: 1,
    synthProfile: { baseFreq: 440, scaleOffsets: [0, 4, 7], bpm: 120, warmth: 1200 },
    lyrics: [],
    ...overrides,
  };
}

test('buildMusicSearchExamples extracts real music metadata without untagged labels, emails, or food words', () => {
  const tracks = [
    makeTrack('1', {
      title: 'Tame Impala - Loser (Official Video)',
      artist: 'Unknown Artist',
      album: 'Untagged Album',
    }),
    makeTrack('2', {
      title: 'paneer',
      artist: 'owner@gmail.com',
      album: 'Night Tapes',
    }),
    makeTrack('3', {
      title: 'YeYo-SenSongsMp3.Co',
      artist: 'Anirudh Ravichander',
      album: 'Acoustic Masters',
    }),
  ];
  const examples = buildMusicSearchExamples(tracks, 6);
  assert.equal(examples.length, 6);
  const joined = examples.join(' | ').toLowerCase();
  assert.equal(joined.includes('paneer'), false);
  assert.equal(joined.includes('unknown artist'), false);
  assert.equal(joined.includes('@'), false);
  assert.ok(joined.includes('tame impala'));
  assert.ok(joined.includes('anirudh ravichander'));
});

test('resolveActiveNavigationTracks uses full collection when playing normally, and scopes when in playlist or custom queue', () => {
  const tracks = [makeTrack('t1'), makeTrack('t2'), makeTrack('t3'), makeTrack('t4'), makeTrack('t5')];
  const playlists: Playlist[] = [
    { id: 'pl-1', title: 'Late Night', subtitle: '2 tracks', trackIds: ['t2', 't4'] },
  ];

  // Single track clicked -> still full 5-track collection!
  const collectionList = resolveActiveNavigationTracks({
    tracks,
    playlists,
    queueMode: 'collection',
    activeContextIds: [],
    activePlaylistId: null,
    manualQueueIds: ['t1', 't2', 't3'],
  });
  assert.deepEqual(
    collectionList.map((t) => t.id),
    ['t1', 't2', 't3', 't4', 't5']
  );

  // Playlist mode -> scoped to playlist tracks
  const playlistList = resolveActiveNavigationTracks({
    tracks,
    playlists,
    queueMode: 'playlist',
    activeContextIds: [],
    activePlaylistId: 'pl-1',
    manualQueueIds: [],
  });
  assert.deepEqual(
    playlistList.map((t) => t.id),
    ['t2', 't4']
  );

  // Custom queue mode -> uses manualQueueIds
  const queueList = resolveActiveNavigationTracks({
    tracks,
    playlists,
    queueMode: 'custom_queue',
    activeContextIds: [],
    activePlaylistId: null,
    manualQueueIds: ['t5', 't1'],
  });
  assert.deepEqual(
    queueList.map((t) => t.id),
    ['t5', 't1']
  );
});

test('pickSteppedTrack steps across entire collection and never repeats current track on shuffle', () => {
  const tracks = Array.from({ length: 10 }, (_, i) => makeTrack(`t${i + 1}`));
  const next = pickSteppedTrack({
    list: tracks,
    currentTrackId: 't10',
    direction: 'next',
    shuffle: false,
  });
  assert.equal(next?.id, 't1');

  const prev = pickSteppedTrack({
    list: tracks,
    currentTrackId: 't1',
    direction: 'prev',
    shuffle: false,
  });
  assert.equal(prev?.id, 't10');

  for (let r = 0; r < 10; r++) {
    const shuffled = pickSteppedTrack({
      list: tracks,
      currentTrackId: 't4',
      direction: 'next',
      shuffle: true,
      randomFn: () => r / 10,
    });
    assert.ok(shuffled && shuffled.id !== 't4');
  }
});

test('filterVisibleNotifications respects dismiss IDs, Clear All timestamp, and category preferences', () => {
  const items: SonoraNotification[] = [
    { id: 'n1', title: 'Sync complete', detail: 'ok', timestamp: 100, category: 'sync', read: false },
    { id: 'n2', title: 'Security sign-in', detail: 'ok', timestamp: 200, category: 'security', read: false },
    { id: 'n3', title: 'New upload', detail: 'ok', timestamp: 300, category: 'library', read: false },
  ];

  const afterDismiss = filterVisibleNotifications(
    items,
    new Set(['n1']),
    0,
    DEFAULT_NOTIFICATION_PREFERENCES
  );
  assert.deepEqual(
    afterDismiss.map((i) => i.id),
    ['n2', 'n3']
  );

  const afterClearAll = filterVisibleNotifications(
    items,
    new Set(),
    250,
    DEFAULT_NOTIFICATION_PREFERENCES
  );
  assert.deepEqual(
    afterClearAll.map((i) => i.id),
    ['n3']
  );

  const securityMuted = filterVisibleNotifications(items, new Set(), 0, {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    securityEnabled: false,
  });
  assert.deepEqual(
    securityMuted.map((i) => i.id),
    ['n1', 'n3']
  );
});

test('playlist CRUD helpers rename, remove track, and delete without touching favourites', () => {
  const initial: Playlist[] = [
    { id: 'favourites', title: 'Favourite Songs', subtitle: '0 tracks', isFavouritesPlaylist: true, trackIds: [] },
    { id: 'pl-1', title: 'Old Name', subtitle: '2 tracks', trackIds: ['t1', 't2'] },
  ];

  const renamed = renamePlaylistInList(initial, 'pl-1', 'Night Drive');
  assert.equal(renamed[1].title, 'Night Drive');
  assert.equal(renamePlaylistInList(renamed, 'favourites', 'Hack')[0].title, 'Favourite Songs');

  const removedTrack = removeTrackFromPlaylistInList(renamed, 'pl-1', 't1');
  assert.deepEqual(removedTrack[1].trackIds, ['t2']);
  assert.equal(removedTrack[1].subtitle, '1 track');

  const deleted = deletePlaylistFromList(removedTrack, 'pl-1');
  assert.equal(deleted.length, 1);
  assert.equal(deleted[0].id, 'favourites');
});

test('buildMediaMetadataInit strips emails/tokens and resolves artwork path', () => {
  const track = makeTrack('t1', {
    title: 'Loser',
    artist: 'Tame Impala',
    album: 'Single',
    artwork: '/images/art.jpg',
  });
  const meta = buildMediaMetadataInit(track, 'https://sonora.example.com');
  assert.equal(meta.title, 'Loser');
  assert.equal(meta.artist, 'Tame Impala');
  assert.equal(meta.album, 'Single');
  assert.equal(meta.artwork[0]?.src, 'https://sonora.example.com/images/art.jpg');

  const leaky = makeTrack('t2', {
    artist: 'owner@gmail.com',
    artwork: 'https://x.test?access_token=secret',
  });
  const sanitized = buildMediaMetadataInit(leaky);
  assert.equal(sanitized.artist, 'Unknown Artist');
  assert.equal(sanitized.artwork.length, 0);
});
