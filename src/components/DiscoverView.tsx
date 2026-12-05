import { useState } from 'react';
import { formatDuration, PRESERVED_ARTWORK_PRESETS } from '../data/catalog';
import { NavTab, Playlist, Track } from '../types/music';
import { AnimatedPresetArtwork } from './AnimatedPresetArtwork';
import { ArtworkImage } from './ArtworkImage';
import { SonoraIcon } from './SonoraIcons';

interface DiscoverViewProps {
  tracks: Track[];
  playlists: Playlist[];
  currentTrack: Track | null;
  isPlaying: boolean;
  driveConnected: boolean;
  onPlayTrack: (track: Track) => void;
  onOpenPlaylist: (playlistId: string) => void;
  onToggleOffline: (trackId: string) => void;
  onSelectTab: (tab: NavTab) => void;
}

const FORMAT_FILTERS = ['All', 'FLAC', 'WAV', 'ALAC / M4A', 'MP3', 'Untagged'] as const;

export function DiscoverView({
  tracks,
  playlists,
  currentTrack,
  isPlaying,
  driveConnected,
  onPlayTrack,
  onOpenPlaylist,
  onToggleOffline,
  onSelectTab,
}: DiscoverViewProps) {
  const [filter, setFilter] = useState<(typeof FORMAT_FILTERS)[number]>('All');

  const driveTracks = tracks.filter((t) => t.source === 'Google Drive');

  const filteredTracks = tracks.filter((t) => {
    if (filter === 'All') return true;
    if (filter === 'FLAC') return t.shortFormat === 'FLAC';
    if (filter === 'WAV') return t.shortFormat === 'WAV';
    if (filter === 'ALAC / M4A') return t.shortFormat === 'ALAC' || t.shortFormat === 'M4A';
    if (filter === 'MP3') return t.shortFormat === 'MP3';
    if (filter === 'Untagged') return Boolean(t.untaggedMetadata);
    return true;
  });

  const favouritesCount = tracks.filter((t) => t.isFavourite).length;

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-6 pb-32 md:pb-28 flex flex-col gap-8 min-w-0">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
            Personal Format Explorer &amp; Visual Vault
          </span>
          <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface">
            Discover
          </h1>
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {FORMAT_FILTERS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setFilter(m)}
              className={`px-3.5 py-2 rounded-full font-label text-label-md whitespace-nowrap shrink-0 transition-colors ${
                filter === m
                  ? 'bg-electric-orange text-on-electric-orange'
                  : 'bg-surface-elevated text-on-surface-muted hover:text-on-surface'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </header>

      {/* Google Drive Discovery Status Section */}
      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="font-headline text-headline-sm text-on-surface">
            Google Drive Music Discovery
          </h2>
          <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
            {driveConnected
              ? `${driveTracks.length} authorized cloud tracks`
              : 'Drive Not Connected'}
          </span>
        </div>

        {driveTracks.length === 0 ? (
          <div className="rounded-xl bg-surface-elevated border border-outline-subtle/50 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex flex-col gap-1">
              <span className="font-title text-title-md text-on-surface">
                {driveConnected
                  ? 'No audio files discovered in the selected Drive folder yet'
                  : 'Google Drive synchronization is currently disabled'}
              </span>
              <p className="font-body text-body-sm text-on-surface-muted max-w-2xl">
                SONORA never displays fake cloud uploads. When you choose to authorize read-only
                Google Drive access in Settings, your real cloud masters will appear here.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onSelectTab('settings')}
              className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface hover:text-electric-orange font-label text-label-md whitespace-nowrap shrink-0"
            >
              Open Drive Settings
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {driveTracks.slice(0, 6).map((track) => {
              const isCurrent = currentTrack?.id === track.id;
              return (
                <div
                  key={track.id}
                  className="rounded-lg bg-surface-elevated border border-outline-subtle/50 p-4 flex items-center gap-4"
                >
                  <button
                    type="button"
                    onClick={() => onPlayTrack(track)}
                    className="relative w-16 h-16 rounded-md overflow-hidden shrink-0 group"
                  >
                    <ArtworkImage
                      src={track.artwork}
                      alt={track.title}
                      fallbackHue={track.fallbackHue}
                      className="w-full h-full object-cover"
                    />
                    <div
                      className={`absolute inset-0 bg-black/50 flex items-center justify-center transition-opacity ${
                        isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      <SonoraIcon
                        name={isCurrent && isPlaying ? 'pause' : 'play'}
                        size={20}
                        active
                        filled
                      />
                    </div>
                  </button>

                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => onPlayTrack(track)}
                      className="text-left w-full"
                    >
                      <h3
                        className={`font-title text-title-md truncate ${
                          isCurrent ? 'text-electric-orange' : 'text-on-surface'
                        }`}
                      >
                        {track.title}
                      </h3>
                      <p className="font-body text-body-sm text-on-surface-muted truncate">
                        {track.artist}
                      </p>
                    </button>
                    <div className="flex items-center gap-2 mt-1.5">
                      <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                        {track.shortFormat} • {track.sizeMb} MB
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleOffline(track.id)}
                        className={`ml-auto text-label-sm font-label ${
                          track.isOffline
                            ? 'text-success'
                            : 'text-electric-orange hover:underline'
                        }`}
                      >
                        {track.isOffline ? 'Offline' : 'Save'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Personal Playlists */}
      <section className="flex flex-col gap-4">
        <h2 className="font-headline text-headline-sm text-on-surface">Personal playlists</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {playlists.map((pl) => {
            const count = pl.isFavouritesPlaylist
              ? favouritesCount
              : pl.trackIds.filter((id) => tracks.some((t) => t.id === id)).length;
            return (
              <button
                key={pl.id}
                type="button"
                onClick={() => onOpenPlaylist(pl.id)}
                className="rounded-lg bg-surface-elevated border border-outline-subtle/50 p-4 flex items-center gap-4 text-left hover:bg-surface-secondary transition-colors"
              >
                {pl.isFavouritesPlaylist ? (
                  <div className="w-14 h-14 rounded-md bg-electric-orange-soft flex items-center justify-center shrink-0 text-electric-orange">
                    <SonoraIcon name="favourite" size={24} active filled />
                  </div>
                ) : (
                  <ArtworkImage
                    src={pl.artwork}
                    alt={pl.title}
                    className="w-14 h-14 rounded-md object-cover shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <h3 className="font-title text-title-md text-on-surface truncate">
                    {pl.title}
                  </h3>
                  <p className="font-mono text-mono-sm text-on-surface-muted truncate mt-0.5">
                    {count} {count === 1 ? 'track' : 'tracks'}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Filtered Personal Tracks OR Preserved Artwork Showcase */}
      <section className="flex flex-col gap-4">
        <h2 className="font-headline text-headline-sm text-on-surface">
          {tracks.length === 0
            ? 'Preserved SONORA Visual Cover Artworks'
            : `${filter} Tracks (${filteredTracks.length})`}
        </h2>

        {tracks.length === 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            {PRESERVED_ARTWORK_PRESETS.map((preset) => (
              <div
                key={preset.id}
                className="rounded-lg bg-surface-elevated border border-outline-subtle/50 p-3 flex flex-col gap-2.5"
              >
                <AnimatedPresetArtwork
                  presetId={preset.id}
                  src={preset.artwork}
                  alt={preset.name}
                  fallbackHue={preset.fallbackHue}
                  className="w-full aspect-square rounded-md"
                />
                <div>
                  <h3 className="font-title text-body-md text-on-surface truncate">
                    {preset.name}
                  </h3>
                  <p className="font-mono text-mono-sm text-on-surface-muted">Preserved Cover</p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {filteredTracks.map((track) => (
              <button
                key={track.id}
                type="button"
                onClick={() => onPlayTrack(track)}
                className="rounded-lg bg-surface-elevated p-3 flex flex-col gap-3 text-left hover:bg-surface-secondary transition-colors"
              >
                <ArtworkImage
                  src={track.artwork}
                  alt={track.title}
                  fallbackHue={track.fallbackHue}
                  className="w-full aspect-square rounded-md object-cover"
                />
                <div className="min-w-0 w-full">
                  <h3
                    className={`font-title text-title-md truncate ${
                      currentTrack?.id === track.id ? 'text-electric-orange' : 'text-on-surface'
                    }`}
                  >
                    {track.title}
                  </h3>
                  <p className="font-body text-body-sm text-on-surface-muted truncate">
                    {track.artist} • {formatDuration(track.duration)}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
