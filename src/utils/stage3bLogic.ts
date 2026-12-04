import { Playlist, SonoraNotification, Track } from '../types/music';

export const MUSIC_SEARCH_FALLBACK_EXAMPLES = [
  'Tame Impala',
  'FLAC lossless',
  'acoustic',
  'ambient',
  'SenSongs',
  'favourites',
] as const;

export interface NotificationPreferences {
  syncEnabled: boolean;
  libraryEnabled: boolean;
  securityEnabled: boolean;
  analyticsEnabled: boolean;
  autoMarkReadOnOpen: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  syncEnabled: true,
  libraryEnabled: true,
  securityEnabled: true,
  analyticsEnabled: true,
  autoMarkReadOnOpen: true,
};

export type PlaybackQueueMode = 'collection' | 'playlist' | 'custom_queue';

const BANNED_NON_MUSIC_WORDS = new Set([
  'paneer',
  'chocolate',
  'curd',
  'rice',
  'egg',
  'chips',
]);

const GENERIC_PLACEHOLDER_LABELS = new Set([
  'unknown artist',
  'untagged album',
  'untagged',
  'personal audio',
  '',
]);

export function buildMusicSearchExamples(tracks: Track[], maxCount = 6): string[] {
  const candidates: string[] = [];
  const seenLower = new Set<string>();

  const tryAdd = (raw?: string | null) => {
    if (!raw) return;
    const cleaned = raw
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\([^)]*video[^)]*\)/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned || cleaned.length < 3) return;
    if (cleaned.includes('@') || cleaned.includes('ya29.')) return;
    const lower = cleaned.toLowerCase();
    if (GENERIC_PLACEHOLDER_LABELS.has(lower) || BANNED_NON_MUSIC_WORDS.has(lower)) return;
    const truncated = cleaned.length > 26 ? `${cleaned.slice(0, 24).trim()}…` : cleaned;
    const key = truncated.toLowerCase();
    if (seenLower.has(key)) return;
    seenLower.add(key);
    candidates.push(truncated);
  };

  for (const track of tracks) {
    if (candidates.length >= maxCount) break;
    tryAdd(track.artist);
    if (candidates.length >= maxCount) break;
    tryAdd(track.title);
    if (candidates.length >= maxCount) break;
    tryAdd(track.album);
  }

  for (const fallback of MUSIC_SEARCH_FALLBACK_EXAMPLES) {
    if (candidates.length >= maxCount) break;
    tryAdd(fallback);
  }

  return candidates.slice(0, maxCount);
}

export function resolveActiveNavigationTracks(options: {
  tracks: Track[];
  playlists: Playlist[];
  queueMode: PlaybackQueueMode;
  activeContextIds: string[];
  activePlaylistId: string | null;
  manualQueueIds: string[];
}): Track[] {
  const { tracks, playlists, queueMode, activeContextIds, activePlaylistId, manualQueueIds } =
    options;
  if (tracks.length === 0) return [];

  const trackById = new Map(tracks.map((t) => [t.id, t]));

  if (queueMode === 'playlist' && activePlaylistId) {
    const playlist = playlists.find((p) => p.id === activePlaylistId);
    if (playlist) {
      const playlistTracks = playlist.isFavouritesPlaylist
        ? tracks.filter((t) => t.isFavourite)
        : playlist.trackIds
            .map((id) => trackById.get(id))
            .filter((t): t is Track => Boolean(t));
      if (playlistTracks.length > 0) return playlistTracks;
    }
  }

  if (queueMode === 'custom_queue' && manualQueueIds.length > 1) {
    const queued = manualQueueIds
      .map((id) => trackById.get(id))
      .filter((t): t is Track => Boolean(t));
    if (queued.length > 1) return queued;
  }

  if (activeContextIds.length > 1) {
    const scoped = activeContextIds
      .map((id) => trackById.get(id))
      .filter((t): t is Track => Boolean(t));
    if (scoped.length > 0) return scoped;
  }

  return tracks;
}

export function pickSteppedTrack(options: {
  list: Track[];
  currentTrackId: string | null;
  direction: 'next' | 'prev';
  shuffle: boolean;
  randomFn?: () => number;
}): Track | null {
  const { list, currentTrackId, direction, shuffle, randomFn = Math.random } = options;
  if (list.length === 0) return null;
  if (list.length === 1) return list[0];

  const currentIndex = currentTrackId
    ? list.findIndex((t) => t.id === currentTrackId)
    : -1;

  if (shuffle && direction === 'next') {
    const raw = Math.floor(Math.max(0, Math.min(0.999999, randomFn())) * (list.length - 1));
    const nextIdx = currentIndex >= 0 && raw >= currentIndex ? raw + 1 : raw;
    return list[nextIdx % list.length];
  }

  if (currentIndex < 0) {
    return list[0];
  }

  const delta = direction === 'next' ? 1 : -1;
  const targetIdx = (currentIndex + delta + list.length) % list.length;
  return list[targetIdx];
}

export function filterVisibleNotifications(
  notifications: SonoraNotification[],
  dismissedIds: Set<string>,
  clearedBeforeTimestamp: number,
  prefs: NotificationPreferences
): SonoraNotification[] {
  return notifications.filter((n) => {
    if (dismissedIds.has(n.id)) return false;
    if (clearedBeforeTimestamp > 0 && n.timestamp <= clearedBeforeTimestamp) return false;
    if (n.category === 'sync' && !prefs.syncEnabled) return false;
    if (n.category === 'library' && !prefs.libraryEnabled) return false;
    if (n.category === 'security' && !prefs.securityEnabled) return false;
    if (n.category === 'analytics' && !prefs.analyticsEnabled) return false;
    return true;
  });
}

export function renamePlaylistInList(
  playlists: Playlist[],
  playlistId: string,
  newTitle: string
): Playlist[] {
  const trimmed = newTitle.trim();
  if (!trimmed) return playlists;
  return playlists.map((pl) =>
    pl.id === playlistId && !pl.isFavouritesPlaylist ? { ...pl, title: trimmed } : pl
  );
}

export function removeTrackFromPlaylistInList(
  playlists: Playlist[],
  playlistId: string,
  trackId: string
): Playlist[] {
  return playlists.map((pl) => {
    if (pl.id !== playlistId || pl.isFavouritesPlaylist) return pl;
    const nextIds = pl.trackIds.filter((id) => id !== trackId);
    return {
      ...pl,
      trackIds: nextIds,
      subtitle: `${nextIds.length} ${nextIds.length === 1 ? 'track' : 'tracks'}`,
    };
  });
}

export function deletePlaylistFromList(
  playlists: Playlist[],
  playlistId: string
): Playlist[] {
  return playlists.filter((pl) => pl.id !== playlistId || Boolean(pl.isFavouritesPlaylist));
}

export function buildMediaMetadataInit(
  track: Track,
  originUrl = ''
): {
  title: string;
  artist: string;
  album: string;
  artwork: Array<{ src: string; sizes?: string; type?: string }>;
} {
  const sanitizeField = (val: string | undefined, fallback: string) => {
    const clean = (val || '').trim();
    if (!clean || clean.includes('@')) return fallback;
    return clean;
  };

  const artwork: Array<{ src: string; sizes?: string; type?: string }> = [];
  const rawArt = (track.artwork || '').trim();
  if (rawArt && !rawArt.includes('@') && !rawArt.includes('access_token')) {
    const src =
      rawArt.startsWith('/') && originUrl ? `${originUrl.replace(/\/$/, '')}${rawArt}` : rawArt;
    artwork.push({ src, sizes: '512x512' });
  }

  return {
    title: sanitizeField(track.title, 'SONORA Track'),
    artist: sanitizeField(track.artist, 'Unknown Artist'),
    album: sanitizeField(track.album, 'Personal Collection'),
    artwork,
  };
}
