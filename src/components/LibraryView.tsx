import { ChangeEvent, FormEvent, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { formatDuration, PRESERVED_ARTWORK_PRESETS } from '../data/catalog';
import { DriveUploadTask, LibraryFilter, Playlist, Track } from '../types/music';
import { MOTION_SPRINGS } from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { ToastItem, upsertToastItem, removeToastItem } from '../utils/stage2Foundation';
import { buildMusicSearchExamples } from '../utils/stage3bLogic';
import { AnimatedPresetArtwork } from './AnimatedPresetArtwork';
import { AnimatedSearchInput } from './AnimatedSearchInput';
import { ArtworkImage } from './ArtworkImage';
import { DriveUploadManagerPanel } from './DriveUploadManagerPanel';
import { SonoraIcon } from './SonoraIcons';
import { ToastStack } from './ToastStack';

export interface LocalImportSummary {
  importedCount: number;
  duplicateCount: number;
  rejectedFiles: Array<{ name: string; reason: string }>;
}

interface LibraryViewProps {
  tracks: Track[];
  playlists: Playlist[];
  activeFilter: LibraryFilter;
  selectedPlaylistId: string | null;
  currentTrack: Track | null;
  isPlaying: boolean;
  uploadTasks: DriveUploadTask[];
  onFilterChange: (filter: LibraryFilter) => void;
  onClearPlaylist: () => void;
  onSelectPlaylist: (playlistId: string) => void;
  onPlayTrack: (track: Track, options?: { playlistId?: string }) => void;
  onPlayPlaylist: (playlistId: string, startTrack?: Track) => void;
  onAddToQueue: (track: Track) => void;
  onToggleFavourite: (trackId: string) => void;
  onToggleOffline: (trackId: string) => void;
  onSaveTrackToDrive: (track: Track) => void;
  onCancelUpload: (taskId: string) => void;
  onRetryUpload: (taskId: string) => void;
  onClearFinishedUploads: () => void;
  onDeleteTrack?: (trackId: string) => void;
  onImportFiles: (files: FileList) => Promise<LocalImportSummary>;
  onCreatePlaylist: (title: string, artwork: string) => void;
  onRenamePlaylist: (playlistId: string, title: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onRemoveTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  onUpdateTrackMetadata: (
    trackId: string,
    patch: { title: string; artist: string; album: string; artwork: string; fallbackHue: string }
  ) => void;
  onEditTrackArtwork: (track: Track) => void;
}

const FILTERS: { id: LibraryFilter; label: string }[] = [
  { id: 'all', label: 'All Tracks' },
  { id: 'drive', label: 'Google Drive' },
  { id: 'local', label: 'Local Device' },
  { id: 'offline', label: 'Offline' },
  { id: 'favourites', label: 'Favourites' },
];

export function LibraryView({
  tracks,
  playlists,
  activeFilter,
  selectedPlaylistId,
  currentTrack,
  isPlaying,
  uploadTasks,
  onFilterChange,
  onClearPlaylist,
  onSelectPlaylist,
  onPlayTrack,
  onPlayPlaylist,
  onAddToQueue,
  onToggleFavourite,
  onToggleOffline,
  onSaveTrackToDrive,
  onCancelUpload,
  onRetryUpload,
  onClearFinishedUploads,
  onDeleteTrack,
  onImportFiles,
  onCreatePlaylist,
  onRenamePlaylist,
  onDeletePlaylist,
  onAddTrackToPlaylist,
  onRemoveTrackFromPlaylist,
  onUpdateTrackMetadata,
  onEditTrackArtwork,
}: LibraryViewProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  const [query, setQuery] = useState('');
  const searchExamples = useMemo(() => buildMusicSearchExamples(tracks, 6), [tracks]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [importRejections, setImportRejections] = useState<Array<{ name: string; reason: string }>>(
    []
  );
  const [pendingDeleteTrack, setPendingDeleteTrack] = useState<Track | null>(null);

  // Create / Rename / Delete Playlist Modal State
  const [showCreatePlaylistModal, setShowCreatePlaylistModal] = useState(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState('');
  const [newPlaylistPresetId, setNewPlaylistPresetId] = useState<string>(
    PRESERVED_ARTWORK_PRESETS[0].id
  );
  const [renamingPlaylist, setRenamingPlaylist] = useState<Playlist | null>(null);
  const [renamePlaylistTitle, setRenamePlaylistTitle] = useState('');
  const [pendingDeletePlaylist, setPendingDeletePlaylist] = useState<Playlist | null>(null);

  // Edit Track Metadata & Preserved Artwork Assignment Modal State
  const [editingTrack, setEditingTrack] = useState<Track | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editArtist, setEditArtist] = useState('');
  const [editAlbum, setEditAlbum] = useState('');
  const [editArtworkPresetId, setEditArtworkPresetId] = useState<string>(
    PRESERVED_ARTWORK_PRESETS[0].id
  );

  // Add to Playlist Target Track
  const [playlistMenuTrack, setPlaylistMenuTrack] = useState<Track | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const triggerToast = (msg: string) => {
    const id = `lib-toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => upsertToastItem(prev, { id, message: msg, tone: 'success' }));
    window.setTimeout(() => {
      setToasts((prev) => removeToastItem(prev, id));
    }, 3200);
  };

  const selectedPlaylist = selectedPlaylistId
    ? playlists.find((p) => p.id === selectedPlaylistId) ?? null
    : null;

  const filteredTracks = tracks.filter((track) => {
    if (selectedPlaylist) {
      if (selectedPlaylist.isFavouritesPlaylist) {
        if (!track.isFavourite) return false;
      } else if (!selectedPlaylist.trackIds.includes(track.id)) {
        return false;
      }
    } else {
      if (activeFilter === 'drive' && track.source !== 'Google Drive' && !track.driveFileId)
        return false;
      if (activeFilter === 'local' && track.source !== 'Local Device') return false;
      if (activeFilter === 'offline' && !track.isOffline) return false;
      if (activeFilter === 'favourites' && !track.isFavourite) return false;
    }

    if (query.trim()) {
      const q = query.trim().toLowerCase();
      return (
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        track.album.toLowerCase().includes(q) ||
        track.format.toLowerCase().includes(q) ||
        (track.fileName?.toLowerCase().includes(q) ?? false)
      );
    }
    return true;
  });

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const files = e.target.files;
      const summary = await onImportFiles(files);
      setImportRejections(summary.rejectedFiles);
      if (summary.importedCount > 0) {
        const parts = [`Imported ${summary.importedCount} personal audio file(s)`];
        if (summary.duplicateCount > 0) {
          parts.push(`${summary.duplicateCount} duplicate(s) skipped`);
        }
        if (summary.rejectedFiles.length > 0) {
          parts.push(`${summary.rejectedFiles.length} non-audio file(s) rejected`);
        }
        triggerToast(parts.join(' · '));
      } else if (summary.duplicateCount > 0 && summary.rejectedFiles.length === 0) {
        triggerToast(`Skipped ${summary.duplicateCount} duplicate audio file(s) already in library.`);
      }
      e.target.value = '';
    }
  };

  const handleCreatePlaylistSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!newPlaylistTitle.trim()) return;
    const preset =
      PRESERVED_ARTWORK_PRESETS.find((p) => p.id === newPlaylistPresetId) ??
      PRESERVED_ARTWORK_PRESETS[0];
    onCreatePlaylist(newPlaylistTitle.trim(), preset.artwork);
    triggerToast(`Created personal playlist "${newPlaylistTitle.trim()}"`);
    setNewPlaylistTitle('');
    setShowCreatePlaylistModal(false);
  };

  const handleRenamePlaylistSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!renamingPlaylist || !renamePlaylistTitle.trim()) return;
    const nextTitle = renamePlaylistTitle.trim();
    onRenamePlaylist(renamingPlaylist.id, nextTitle);
    triggerToast(`Renamed playlist to "${nextTitle}"`);
    setRenamingPlaylist(null);
    setRenamePlaylistTitle('');
  };

  const openEditTrackModal = (track: Track) => {
    setEditingTrack(track);
    setEditTitle(track.title);
    setEditArtist(track.artist);
    setEditAlbum(track.album);
    const matchingPreset = PRESERVED_ARTWORK_PRESETS.find((p) => p.artwork === track.artwork);
    setEditArtworkPresetId(matchingPreset?.id || (track.hasCustomArtwork ? '__keep_custom__' : PRESERVED_ARTWORK_PRESETS[0].id));
  };

  const handleSaveTrackEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!editingTrack) return;
    const keepCustom = editArtworkPresetId === '__keep_custom__' && editingTrack.hasCustomArtwork;
    const preset =
      PRESERVED_ARTWORK_PRESETS.find((p) => p.id === editArtworkPresetId) ??
      PRESERVED_ARTWORK_PRESETS[0];
    onUpdateTrackMetadata(editingTrack.id, {
      title: editTitle.trim() || editingTrack.title,
      artist: editArtist.trim() || 'Unknown Artist',
      album: editAlbum.trim() || 'Untagged Album',
      artwork: keepCustom ? editingTrack.artwork : preset.artwork,
      fallbackHue: keepCustom ? editingTrack.fallbackHue : preset.fallbackHue,
    });
    triggerToast(`Updated metadata for "${editTitle.trim() || editingTrack.title}"`);
    setEditingTrack(null);
  };

  const customPlaylists = playlists.filter((p) => !p.isFavouritesPlaylist);

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24 }}
      className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-6 pb-32 md:pb-28 flex flex-col gap-6 min-w-0"
    >
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
            Personal Music Collection • {tracks.length}{' '}
            {tracks.length === 1 ? 'Track' : 'Tracks'}
          </span>
          <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-surface">
            {selectedPlaylist ? selectedPlaylist.title : 'Library'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            data-testid="local-audio-file-input"
            type="file"
            accept=".mp3,.flac,.wav,.m4a,.aac,.ogg,.alac,.opus,.aiff,.aif,audio/*"
            multiple
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
          <motion.button
            type="button"
            whileHover={prefersReducedMotion ? undefined : { scale: 1.02 }}
            whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
            onClick={() => setShowCreatePlaylistModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-surface-elevated border border-outline-subtle/60 text-on-surface font-label text-label-md hover:bg-surface-secondary transition-colors whitespace-nowrap shrink-0"
          >
            <SonoraIcon name="playlist" size={18} />
            <span>New Playlist</span>
          </motion.button>

          <motion.button
            type="button"
            whileHover={prefersReducedMotion ? undefined : { scale: 1.02 }}
            whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <SonoraIcon name="add" size={18} />
            <span>Import Local Audio</span>
          </motion.button>
        </div>
      </header>

      {/* Strict Music-Only Rejection Alert Banner */}
      <AnimatePresence>
        {importRejections.length > 0 && (
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
            role="alert"
            data-testid="music-only-rejection-banner"
            className="rounded-xl bg-error/15 border border-error/40 px-4 py-3 flex flex-col gap-2 text-body-sm text-error"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-title text-body-md text-error">
                Music-Only Policy: {importRejections.length}{' '}
                {importRejections.length === 1 ? 'file was' : 'files were'} rejected
              </span>
              <button
                type="button"
                onClick={() => setImportRejections([])}
                className="px-2.5 py-1 rounded-full bg-surface-elevated/70 text-error font-label text-label-sm"
              >
                Dismiss
              </button>
            </div>
            <ul className="flex flex-col gap-1 list-disc list-inside text-[12px]">
              {importRejections.map((item, idx) => (
                <li key={`${item.name}-${idx}`}>{item.reason}</li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Reusable Bottom Toast Overlay (non-layout-shifting) */}
      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => removeToastItem(prev, id))}
        hasMiniPlayer={Boolean(currentTrack)}
      />

      {/* Active Google Drive Upload Manager */}
      <DriveUploadManagerPanel
        tasks={uploadTasks}
        onCancelUpload={onCancelUpload}
        onRetryUpload={onRetryUpload}
        onClearFinished={onClearFinishedUploads}
      />

      {/* Personal Playlists Strip */}
      <div className="flex items-center gap-3 overflow-x-auto pb-1">
        {playlists.map((pl) => {
          const isSelected = selectedPlaylistId === pl.id;
          const count = pl.isFavouritesPlaylist
            ? tracks.filter((t) => t.isFavourite).length
            : pl.trackIds.filter((id) => tracks.some((t) => t.id === id)).length;

          return (
            <button
              key={pl.id}
              type="button"
              onClick={() =>
                isSelected ? onClearPlaylist() : onSelectPlaylist(pl.id)
              }
              className={`rounded-lg px-3.5 py-2.5 flex items-center gap-3 border transition-colors shrink-0 text-left ${
                isSelected
                  ? 'bg-surface-secondary border-electric-orange'
                  : 'bg-surface-elevated border-outline-subtle/50 hover:bg-surface-secondary/60'
              }`}
            >
              {pl.isFavouritesPlaylist ? (
                <div className="w-9 h-9 rounded-md bg-electric-orange-soft flex items-center justify-center shrink-0 text-electric-orange">
                  <SonoraIcon name="favourite" size={18} active filled />
                </div>
              ) : (
                <ArtworkImage
                  src={pl.artwork}
                  alt={pl.title}
                  className="w-9 h-9 rounded-md object-cover shrink-0"
                />
              )}
              <div>
                <div className="font-title text-body-md text-on-surface">{pl.title}</div>
                <div className="font-mono text-mono-sm text-on-surface-muted tabular-nums">
                  {count} {count === 1 ? 'track' : 'tracks'}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {selectedPlaylist ? (
        <motion.div
          layout={!prefersReducedMotion}
          className="rounded-lg bg-surface-elevated border border-outline-subtle/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            {selectedPlaylist.isFavouritesPlaylist ? (
              <div className="w-12 h-12 rounded-md bg-electric-orange-soft flex items-center justify-center shrink-0 text-electric-orange">
                <SonoraIcon name="favourite" size={22} active filled />
              </div>
            ) : (
              <ArtworkImage
                src={selectedPlaylist.artwork}
                alt={selectedPlaylist.title}
                className="w-12 h-12 rounded-md object-cover shrink-0"
              />
            )}
            <div className="min-w-0">
              <div className="font-title text-title-md text-on-surface truncate">
                {selectedPlaylist.title}
              </div>
              <div className="font-mono text-mono-sm text-on-surface-muted truncate">
                {filteredTracks.length} {filteredTracks.length === 1 ? 'track' : 'tracks'}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {filteredTracks.length > 0 && (
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
                onClick={() => onPlayPlaylist(selectedPlaylist.id, filteredTracks[0])}
                className="px-3.5 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md whitespace-nowrap"
              >
                Play all
              </motion.button>
            )}
            {!selectedPlaylist.isFavouritesPlaylist && (
              <>
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
                  onClick={() => {
                    setRenamingPlaylist(selectedPlaylist);
                    setRenamePlaylistTitle(selectedPlaylist.title);
                  }}
                  aria-label={`Rename playlist ${selectedPlaylist.title}`}
                  className="px-3 py-2 rounded-full bg-surface-secondary text-on-surface-muted hover:text-on-surface font-label text-label-md whitespace-nowrap"
                >
                  Rename
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
                  onClick={() => setPendingDeletePlaylist(selectedPlaylist)}
                  aria-label={`Delete playlist ${selectedPlaylist.title}`}
                  className="px-3 py-2 rounded-full bg-surface-secondary text-on-surface-muted hover:text-error font-label text-label-md whitespace-nowrap"
                >
                  Delete Playlist
                </motion.button>
              </>
            )}
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
              onClick={onClearPlaylist}
              className="px-3 py-2 rounded-full bg-surface-secondary text-on-surface-muted hover:text-on-surface font-label text-label-md whitespace-nowrap"
            >
              All tracks
            </motion.button>
          </div>
        </motion.div>
      ) : (
        <div
          data-testid="library-controls-bar"
          className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0"
        >
          <div
            data-testid="library-filter-strip"
            className="flex items-center gap-1.5 overflow-x-auto pb-1 min-w-0 flex-1"
          >
            {FILTERS.map((f) => {
              const active = activeFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onFilterChange(f.id)}
                  className={`relative px-3.5 py-2 rounded-full font-label text-label-md whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'text-on-electric-orange'
                      : 'bg-surface-elevated text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId={prefersReducedMotion ? undefined : 'library-filter-pill'}
                      transition={MOTION_SPRINGS.snappy}
                      className="absolute inset-0 rounded-full bg-electric-orange"
                    />
                  )}
                  <span className="relative z-10">{f.label}</span>
                </button>
              );
            })}
          </div>

          <div
            data-testid="library-search-container"
            className="w-full lg:w-72 shrink-0"
          >
            <AnimatedSearchInput
              value={query}
              onChange={setQuery}
              examples={searchExamples}
              ariaLabel="Filter personal tracks"
              roundedClassName="rounded-full"
              inputHeightClassName="h-10"
              testId="library-filter-search"
            />
          </div>
        </div>
      )}

      {filteredTracks.length === 0 ? (
        <div className="rounded-xl bg-surface-elevated border border-outline-subtle/60 p-8 sm:p-10 text-center flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-electric-orange-soft text-electric-orange flex items-center justify-center">
            <SonoraIcon name="library" size={24} active />
          </div>
          <div className="flex flex-col gap-1.5 max-w-md">
            <h2 className="font-headline text-title-lg text-on-surface">
              {tracks.length === 0
                ? 'Your personal music library is ready'
                : 'No tracks match this filter'}
            </h2>
            <p className="font-body text-body-sm text-on-surface-muted">
              {tracks.length === 0
                ? 'All demo tracks and sample playlists have been removed. Import FLAC, WAV, ALAC, M4A, or MP3 files from your device to populate your personal collection with real metadata and offline playback.'
                : 'Switch source tabs above or import additional audio files from your device.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-lg hover:opacity-90 transition-opacity"
            >
              <SonoraIcon name="add" size={18} />
              <span>Import Audio Files</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCreatePlaylistModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-surface-secondary text-on-surface font-label text-label-md hover:text-electric-orange transition-colors"
            >
              <SonoraIcon name="playlist" size={18} />
              <span>Create Playlist</span>
            </button>
          </div>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-outline-subtle/50 rounded-xl bg-surface-elevated px-4 border border-outline-subtle/60">
          {filteredTracks.map((track) => {
            const isCurrent = currentTrack?.id === track.id;
            const activeUploadTask = uploadTasks.find(
              (u) => u.trackId === track.id && (u.status === 'uploading' || u.status === 'queued')
            );
            const isSavedToDrive =
              Boolean(track.driveFileId) || track.uploadStatus === 'saved_to_drive';
            const isLocalOnly = track.source === 'Local Device' && !isSavedToDrive;
            const isDownloadingOffline = track.offlineStatus === 'downloading';
            const offlineFailed = track.offlineStatus === 'download_failed';

            return (
              <motion.li
                key={track.id}
                layout={!prefersReducedMotion}
                className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 lg:gap-3 py-3.5 group min-w-0"
              >
                <button
                  type="button"
                  onClick={() =>
                    selectedPlaylist
                      ? onPlayTrack(track, { playlistId: selectedPlaylist.id })
                      : onPlayTrack(track)
                  }
                  className="flex items-center gap-3.5 min-w-0 w-full lg:w-auto lg:flex-1 text-left"
                >
                  <div className="relative w-12 h-12 rounded-sm overflow-hidden shrink-0">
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
                        size={18}
                        active
                        filled
                      />
                    </div>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`font-title text-title-md truncate ${
                          track.sourceMissing
                            ? 'text-on-surface-muted line-through'
                            : isCurrent
                              ? 'text-electric-orange'
                              : 'text-on-surface'
                        }`}
                      >
                        {track.title}
                      </span>
                      {track.sourceMissing && (
                        <span className="px-2 py-0.5 rounded-full bg-error/15 border border-error/40 font-mono text-[10px] text-error shrink-0">
                          Missing in Drive
                        </span>
                      )}
                      {track.isNewUpload && !track.sourceMissing && (
                        <span className="px-2 py-0.5 rounded-full bg-electric-orange/15 border border-electric-orange/40 font-mono text-[10px] text-electric-orange shrink-0">
                          New Upload
                        </span>
                      )}
                      {isLocalOnly && !activeUploadTask && (
                        <span className="px-2 py-0.5 rounded-full bg-surface-secondary font-mono text-[10px] text-on-surface-muted shrink-0">
                          Local Only
                        </span>
                      )}
                      {track.source === 'Local Device' && isSavedToDrive && (
                        <span className="px-2 py-0.5 rounded-full bg-success/15 border border-success/30 font-mono text-[10px] text-success shrink-0">
                          Saved to Drive
                        </span>
                      )}
                      {activeUploadTask && (
                        <span className="px-2 py-0.5 rounded-full bg-electric-orange-soft border border-electric-orange/40 font-mono text-[10px] text-electric-orange shrink-0 tabular-nums">
                          {activeUploadTask.status === 'uploading'
                            ? `Uploading ${activeUploadTask.progressPercent}%`
                            : 'Queued for Drive'}
                        </span>
                      )}
                      {track.isOffline ? (
                        <span className="px-2 py-0.5 rounded-full bg-success/15 border border-success/30 font-mono text-[10px] text-success shrink-0">
                          Available offline
                        </span>
                      ) : track.source === 'Google Drive' && !track.sourceMissing ? (
                        <span className="px-2 py-0.5 rounded-full bg-surface-secondary border border-outline-subtle/50 font-mono text-[10px] text-on-surface-muted shrink-0">
                          Drive Online
                        </span>
                      ) : null}
                      {offlineFailed && (
                        <span
                          title={track.offlineError || 'Offline download failed'}
                          className="px-2 py-0.5 rounded-full bg-error/15 font-mono text-[10px] text-error shrink-0"
                        >
                          Download failed
                        </span>
                      )}
                      {track.hasCustomArtwork && (
                        <span className="px-2 py-0.5 rounded-full bg-electric-orange-soft font-mono text-[10px] text-electric-orange shrink-0">
                          Custom Cover
                        </span>
                      )}
                      {track.untaggedMetadata && (
                        <span className="px-2 py-0.5 rounded-full bg-surface-secondary font-mono text-[10px] text-on-surface-muted shrink-0">
                          Untagged
                        </span>
                      )}
                    </div>
                    <div className="font-body text-body-sm text-on-surface-muted truncate">
                      {track.artist} — {track.album} • {track.source}
                      {track.source === 'Local Device' && isSavedToDrive ? ' + Drive' : ''} •{' '}
                      {track.sizeMb} MB
                    </div>
                  </div>
                </button>

                <div className="flex items-center justify-between lg:justify-end flex-wrap lg:flex-nowrap gap-1.5 sm:gap-2 pl-0 sm:pl-[62px] lg:pl-0 shrink-0 min-w-0">
                  <span className="hidden lg:inline-block font-mono text-mono-sm text-on-surface-muted px-2 py-0.5 rounded-sm bg-surface-secondary">
                    {track.shortFormat}
                  </span>

                  {/* Genuine Save to Google Drive Action on Local Tracks */}
                  {track.source === 'Local Device' && !isSavedToDrive && (
                    <button
                      type="button"
                      data-testid={`save-to-drive-${track.id}`}
                      onClick={() => onSaveTrackToDrive(track)}
                      disabled={Boolean(activeUploadTask)}
                      title="Save this local music file directly into your authorized Google Drive music folder"
                      className="px-2.5 py-1 rounded-full bg-electric-orange-soft text-electric-orange border border-electric-orange/40 hover:opacity-90 disabled:opacity-50 font-label text-[11px] whitespace-nowrap transition-opacity"
                    >
                      {activeUploadTask
                        ? activeUploadTask.status === 'uploading'
                          ? `${activeUploadTask.progressPercent}%`
                          : 'Queued'
                        : 'Save to Drive'}
                    </button>
                  )}

                  {/* Dedicated Edit Artwork Action (Phase 2.2) */}
                  <button
                    type="button"
                    data-testid={`edit-artwork-${track.id}`}
                    onClick={() => onEditTrackArtwork(track)}
                    aria-label={`Edit artwork for ${track.title}`}
                    title="Upload, crop, or reset custom cover artwork for this song"
                    className={`w-8 h-8 rounded-full flex items-center justify-center hover:bg-surface-secondary transition-colors ${
                      track.hasCustomArtwork
                        ? 'text-electric-orange'
                        : 'text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    <span className="material-symbols-outlined text-title-md">image</span>
                  </button>

                  {/* Edit Metadata & Assign Preserved Artwork */}
                  <button
                    type="button"
                    onClick={() => openEditTrackModal(track)}
                    aria-label={`Edit metadata and artwork for ${track.title}`}
                    title="Edit track tags"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary transition-colors"
                  >
                    <span className="material-symbols-outlined text-title-md">edit</span>
                  </button>

                  {/* Add to Custom Playlist */}
                  {customPlaylists.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPlaylistMenuTrack(track)}
                      aria-label={`Add ${track.title} to playlist`}
                      title="Add to playlist"
                      className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary transition-colors"
                    >
                      <SonoraIcon name="add" size={16} />
                    </button>
                  )}

                  {/* Real Streamed Offline IndexedDB Download Toggle */}
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                    onClick={() => onToggleOffline(track.id)}
                    disabled={isDownloadingOffline}
                    title={
                      isDownloadingOffline
                        ? `Downloading original audio to offline vault (${track.offlineProgress ?? 0}%)`
                        : offlineFailed
                          ? track.offlineError || 'Offline download failed — click to retry'
                          : track.isOffline
                            ? 'Available offline in IndexedDB vault — click to remove offline copy'
                            : 'Download original audio file for offline playback'
                    }
                    aria-label={
                      track.isOffline
                        ? `Remove ${track.title} from offline`
                        : `Download ${track.title} for offline playback`
                    }
                    className={`relative w-8 h-8 rounded-full flex items-center justify-center hover:bg-surface-secondary transition-colors ${
                      isDownloadingOffline
                        ? 'text-electric-orange'
                        : offlineFailed
                          ? 'text-error'
                          : track.isOffline
                            ? 'text-success'
                            : 'text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    {isDownloadingOffline ? (
                      <span className="font-mono text-[10px] tabular-nums">
                        {track.offlineProgress ?? 0}%
                      </span>
                    ) : (
                      <SonoraIcon
                        name="downloads"
                        size={17}
                        className={
                          offlineFailed
                            ? 'text-error'
                            : track.isOffline
                              ? 'text-success'
                              : ''
                        }
                      />
                    )}
                  </motion.button>

                  {/* Favourite Toggle */}
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.85 }}
                    onClick={() => onToggleFavourite(track.id)}
                    aria-label={
                      track.isFavourite
                        ? `Remove ${track.title} from favourites`
                        : `Add ${track.title} to favourites`
                    }
                    className={`w-8 h-8 rounded-full flex items-center justify-center hover:bg-surface-secondary transition-colors ${
                      track.isFavourite
                        ? 'text-electric-orange'
                        : 'text-on-surface-muted hover:text-on-surface'
                    }`}
                  >
                    <SonoraIcon
                      name="favourite"
                      size={17}
                      active={track.isFavourite}
                      filled={track.isFavourite}
                    />
                  </motion.button>

                  {/* Add to Queue */}
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                    onClick={() => {
                      onAddToQueue(track);
                      triggerToast(`Added "${track.title}" to queue`);
                    }}
                    aria-label={`Add ${track.title} to queue`}
                    className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary transition-colors"
                  >
                    <SonoraIcon name="playlist" size={17} />
                  </motion.button>

                  {/* Remove Track from Selected Custom Playlist */}
                  {selectedPlaylist && !selectedPlaylist.isFavouritesPlaylist && (
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                      onClick={() => {
                        onRemoveTrackFromPlaylist(selectedPlaylist.id, track.id);
                        triggerToast(`Removed "${track.title}" from ${selectedPlaylist.title}`);
                      }}
                      aria-label={`Remove ${track.title} from ${selectedPlaylist.title}`}
                      title={`Remove from ${selectedPlaylist.title}`}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-electric-orange hover:bg-surface-secondary transition-colors"
                    >
                      <span className="material-symbols-outlined text-title-md">playlist_remove</span>
                    </motion.button>
                  )}

                  {/* Remove from Library Index */}
                  {onDeleteTrack && (
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                      onClick={() => setPendingDeleteTrack(track)}
                      aria-label={`Remove ${track.title} from library`}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-error hover:bg-surface-secondary transition-colors"
                    >
                      <SonoraIcon name="delete" size={16} />
                    </motion.button>
                  )}

                  <span className="font-mono text-mono-sm text-on-surface-muted tabular-nums w-11 text-right">
                    {track.duration > 0 ? formatDuration(track.duration) : '—:—'}
                  </span>
                </div>
              </motion.li>
            );
          })}
        </ul>
      )}

      {/* Modal: Create Personal Playlist with Preserved SONORA Artwork */}
      <AnimatePresence>
        {showCreatePlaylistModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          >
            <motion.form
              onSubmit={handleCreatePlaylistSubmit}
              role="dialog"
              aria-modal="true"
              aria-labelledby="create-playlist-title"
              initial={prefersReducedMotion ? false : { scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { scale: 0.95, opacity: 0 }}
              className="w-full max-w-md rounded-xl bg-surface-elevated border border-outline-subtle p-6 flex flex-col gap-4 shadow-2xl"
            >
              <h3 id="create-playlist-title" className="font-headline text-title-lg text-on-surface">
                Create Personal Playlist
              </h3>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="playlist-name-input"
                  className="font-label text-label-sm text-on-surface-muted"
                >
                  Playlist Title
                </label>
                <input
                  id="playlist-name-input"
                  type="text"
                  required
                  value={newPlaylistTitle}
                  onChange={(e) => setNewPlaylistTitle(e.target.value)}
                  placeholder="e.g., Acoustic Reference Masters"
                  className="px-3.5 py-2.5 rounded-lg bg-surface-secondary border border-outline-subtle text-body-md text-on-surface focus:outline-none focus:border-electric-orange"
                />
              </div>

              <div className="flex flex-col gap-2">
                <span className="font-label text-label-sm text-on-surface-muted">
                  Choose Preserved SONORA Cover Artwork
                </span>
                <div className="grid grid-cols-6 gap-2">
                  {PRESERVED_ARTWORK_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setNewPlaylistPresetId(preset.id)}
                      className={`rounded-md overflow-hidden border-2 transition-all ${
                        newPlaylistPresetId === preset.id
                          ? 'border-electric-orange scale-105'
                          : 'border-transparent opacity-60 hover:opacity-100'
                      }`}
                    >
                      <AnimatedPresetArtwork
                        presetId={preset.id}
                        src={preset.artwork}
                        alt={preset.name}
                        className="w-full aspect-square"
                      />
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreatePlaylistModal(false)}
                  className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md"
                >
                  Create Playlist
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: Edit Track Metadata & Assign Preserved SONORA Artwork */}
      <AnimatePresence>
        {editingTrack && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          >
            <motion.form
              onSubmit={handleSaveTrackEdit}
              role="dialog"
              aria-modal="true"
              aria-labelledby="edit-track-title"
              initial={prefersReducedMotion ? false : { scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { scale: 0.95, opacity: 0 }}
              className="w-full max-w-md rounded-xl bg-surface-elevated border border-outline-subtle p-6 flex flex-col gap-4 shadow-2xl"
            >
              <h3 id="edit-track-title" className="font-headline text-title-lg text-on-surface">
                Edit Track Metadata &amp; Cover Artwork
              </h3>

              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1">
                  <label className="font-label text-label-sm text-on-surface-muted">Title</label>
                  <input
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="px-3.5 py-2 rounded-lg bg-surface-secondary border border-outline-subtle text-body-md text-on-surface focus:outline-none focus:border-electric-orange"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="font-label text-label-sm text-on-surface-muted">Artist</label>
                  <input
                    type="text"
                    value={editArtist}
                    onChange={(e) => setEditArtist(e.target.value)}
                    placeholder="Unknown Artist"
                    className="px-3.5 py-2 rounded-lg bg-surface-secondary border border-outline-subtle text-body-md text-on-surface focus:outline-none focus:border-electric-orange"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="font-label text-label-sm text-on-surface-muted">Album</label>
                  <input
                    type="text"
                    value={editAlbum}
                    onChange={(e) => setEditAlbum(e.target.value)}
                    placeholder="Untagged Album"
                    className="px-3.5 py-2 rounded-lg bg-surface-secondary border border-outline-subtle text-body-md text-on-surface focus:outline-none focus:border-electric-orange"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-sm text-on-surface-muted">
                    Assign Preserved SONORA Cover Artwork
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const target = editingTrack;
                      setEditingTrack(null);
                      onEditTrackArtwork(target);
                    }}
                    className="font-label text-label-sm text-electric-orange hover:underline"
                  >
                    Upload &amp; Crop Image...
                  </button>
                </div>
                <div className="grid grid-cols-6 gap-2">
                  {PRESERVED_ARTWORK_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setEditArtworkPresetId(preset.id)}
                      className={`rounded-md overflow-hidden border-2 transition-all ${
                        editArtworkPresetId === preset.id
                          ? 'border-electric-orange scale-105'
                          : 'border-transparent opacity-60 hover:opacity-100'
                      }`}
                    >
                      <AnimatedPresetArtwork
                        presetId={preset.id}
                        src={preset.artwork}
                        alt={preset.name}
                        className="w-full aspect-square"
                      />
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingTrack(null)}
                  className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md"
                >
                  Save Changes
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: Add Track to Custom Playlist */}
      <AnimatePresence>
        {playlistMenuTrack && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              className="w-full max-w-sm rounded-xl bg-surface-elevated border border-outline-subtle p-5 flex flex-col gap-3 shadow-2xl"
            >
              <h3 className="font-headline text-title-lg text-on-surface">
                Add &ldquo;{playlistMenuTrack.title}&rdquo; to Playlist
              </h3>
              <ul className="flex flex-col gap-1.5">
                {customPlaylists.map((pl) => (
                  <li key={pl.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onAddTrackToPlaylist(pl.id, playlistMenuTrack.id);
                        triggerToast(`Added "${playlistMenuTrack.title}" to ${pl.title}`);
                        setPlaylistMenuTrack(null);
                      }}
                      className="w-full px-3.5 py-2.5 rounded-lg bg-surface-secondary hover:bg-outline-subtle text-left font-title text-body-md text-on-surface flex items-center justify-between"
                    >
                      <span>{pl.title}</span>
                      <span className="font-mono text-mono-sm text-on-surface-muted">
                        {pl.trackIds.length} tracks
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() => setPlaylistMenuTrack(null)}
                className="mt-1 px-4 py-2 rounded-full bg-surface-secondary text-on-surface-muted font-label text-label-md self-end"
              >
                Close
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Confirmation Dialog for Removing Track from Library */}
      <AnimatePresence>
        {pendingDeleteTrack && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="remove-track-title"
              initial={prefersReducedMotion ? false : { scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { scale: 0.95, opacity: 0 }}
              className="w-full max-w-md rounded-xl bg-surface-elevated border border-outline-subtle p-6 flex flex-col gap-4 shadow-2xl"
            >
              <div className="flex items-center gap-3 text-error">
                <SonoraIcon name="delete" size={20} active />
                <h3 id="remove-track-title" className="font-headline text-title-lg text-on-surface">
                  Remove Track from Library Index?
                </h3>
              </div>
              <p className="font-body text-body-md text-on-surface-muted">
                Remove &ldquo;{pendingDeleteTrack.title}&rdquo; by {pendingDeleteTrack.artist} from
                your active SONORA library view? Your original master file in{' '}
                {pendingDeleteTrack.source} will never be modified or deleted.
              </p>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingDeleteTrack(null)}
                  className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDeleteTrack?.(pendingDeleteTrack.id);
                    triggerToast(`Removed "${pendingDeleteTrack.title}" from library index`);
                    setPendingDeleteTrack(null);
                  }}
                  className="px-4 py-2 rounded-full bg-error text-on-error font-label text-label-md"
                >
                  Remove from Index
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: Rename Custom Playlist */}
      <AnimatePresence>
        {renamingPlaylist && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          >
            <motion.form
              onSubmit={handleRenamePlaylistSubmit}
              role="dialog"
              aria-modal="true"
              aria-labelledby="rename-playlist-title"
              initial={prefersReducedMotion ? false : { scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { scale: 0.95, opacity: 0 }}
              className="w-full max-w-md rounded-xl bg-surface-elevated border border-outline-subtle p-6 flex flex-col gap-4 shadow-2xl"
            >
              <h3 id="rename-playlist-title" className="font-headline text-title-lg text-on-surface">
                Rename Playlist
              </h3>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="rename-playlist-input"
                  className="font-label text-label-sm text-on-surface-muted"
                >
                  Playlist Title
                </label>
                <input
                  id="rename-playlist-input"
                  type="text"
                  required
                  value={renamePlaylistTitle}
                  onChange={(e) => setRenamePlaylistTitle(e.target.value)}
                  className="px-3.5 py-2.5 rounded-lg bg-surface-secondary border border-outline-subtle text-body-md text-on-surface focus:outline-none focus:border-electric-orange"
                />
              </div>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setRenamingPlaylist(null)}
                  className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md"
                >
                  Save Name
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: Confirm Delete Custom Playlist */}
      <AnimatePresence>
        {pendingDeletePlaylist && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-playlist-title"
              initial={prefersReducedMotion ? false : { scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { scale: 0.95, opacity: 0 }}
              className="w-full max-w-md rounded-xl bg-surface-elevated border border-outline-subtle p-6 flex flex-col gap-4 shadow-2xl"
            >
              <h3 id="delete-playlist-title" className="font-headline text-title-lg text-on-surface">
                Delete Playlist?
              </h3>
              <p className="font-body text-body-md text-on-surface-muted">
                Delete &ldquo;{pendingDeletePlaylist.title}&rdquo;? Your tracks in Google Drive and
                Local Device remain untouched.
              </p>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingDeletePlaylist(null)}
                  className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const name = pendingDeletePlaylist.title;
                    onDeletePlaylist(pendingDeletePlaylist.id);
                    setPendingDeletePlaylist(null);
                    triggerToast(`Deleted playlist "${name}"`);
                  }}
                  className="px-4 py-2 rounded-full bg-error text-on-error font-label text-label-md"
                >
                  Delete Playlist
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
