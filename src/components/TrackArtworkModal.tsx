import { ChangeEvent, PointerEvent, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { PRESERVED_ARTWORK_PRESETS } from '../data/catalog';
import { Track } from '../types/music';
import {
  clampNumber,
  computeSquareCropRect,
  DEFAULT_ARTWORK_OUTPUT_PX,
  renderCroppedSquareArtworkDataUrl,
  SquareCropConfig,
  validateArtworkImageFile,
} from '../utils/artworkManager';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { ArtworkImage } from './ArtworkImage';

interface TrackArtworkModalProps {
  track: Track | null;
  onClose: () => void;
  onSaveUploadedArtwork: (
    trackId: string,
    imageDataUrl: string
  ) => Promise<{ ok: boolean; message: string }>;
  onApplyPresetArtwork: (
    trackId: string,
    presetId: string
  ) => Promise<{ ok: boolean; message: string }>;
  onResetOrRemoveArtwork: (
    trackId: string,
    mode: 'reset' | 'remove'
  ) => Promise<{ ok: boolean; message: string }>;
}

const DEFAULT_CROP: SquareCropConfig = {
  zoom: 1,
  offsetXPercent: 0,
  offsetYPercent: 0,
};

export function TrackArtworkModal({
  track,
  onClose,
  onSaveUploadedArtwork,
  onApplyPresetArtwork,
  onResetOrRemoveArtwork,
}: TrackArtworkModalProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cropImgRef = useRef<HTMLImageElement | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);

  const [sourceObjectUrl, setSourceObjectUrl] = useState<string | null>(null);
  const [sourceFileName, setSourceFileName] = useState<string | null>(null);
  const [naturalDims, setNaturalDims] = useState<{ width: number; height: number } | null>(null);
  const [crop, setCrop] = useState<SquareCropConfig>(DEFAULT_CROP);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Pointer drag state for smooth X/Y positioning inside the square crop frame
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    startOffsetX: number;
    startOffsetY: number;
  } | null>(null);

  // Reset modal state whenever opened for a different track
  useEffect(() => {
    setErrorMessage(null);
    setStatusMessage(null);
    setSelectedPresetId(null);
    setCrop(DEFAULT_CROP);
    setNaturalDims(null);
    setSourceFileName(null);
    setSourceObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [track?.id]);

  // Revoke transient ObjectURL on unmount
  useEffect(() => {
    return () => {
      if (sourceObjectUrl) {
        URL.revokeObjectURL(sourceObjectUrl);
      }
    };
  }, [sourceObjectUrl]);

  // Close on Escape key
  useEffect(() => {
    if (!track) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [track, isSaving, onClose]);

  if (!track) return null;

  const selectedPreset = selectedPresetId
    ? PRESERVED_ARTWORK_PRESETS.find((p) => p.id === selectedPresetId) ?? null
    : null;

  const handleFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const headerBuffer = await file.slice(0, 16).arrayBuffer();
      const headerBytes = new Uint8Array(headerBuffer);
      const check = validateArtworkImageFile({
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        headerBytes,
      });

      if (!check.valid) {
        setErrorMessage(
          check.reason || 'Unsupported image file. Please upload a valid JPEG, PNG, or WebP image.'
        );
        return;
      }

      const nextUrl = URL.createObjectURL(file);
      // Verify the image decodes properly in the browser before activating crop studio
      const decoded = await new Promise<{ width: number; height: number } | null>((resolve) => {
        const probe = new Image();
        probe.onload = () => {
          if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
            resolve({ width: probe.naturalWidth, height: probe.naturalHeight });
          } else {
            resolve(null);
          }
        };
        probe.onerror = () => resolve(null);
        probe.src = nextUrl;
      });

      if (!decoded) {
        URL.revokeObjectURL(nextUrl);
        setErrorMessage(
          `"${file.name}" could not be decoded as a valid image. Please choose another JPEG, PNG, or WebP file.`
        );
        return;
      }

      setSourceObjectUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setSourceFileName(file.name);
      setNaturalDims(decoded);
      setCrop(DEFAULT_CROP);
      setSelectedPresetId(null);
    } catch {
      setErrorMessage('Failed to read the selected image file. Please try another JPEG, PNG, or WebP image.');
    }
  };

  const handleStagePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!sourceObjectUrl || !naturalDims) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startOffsetX: crop.offsetXPercent,
      startOffsetY: crop.offsetYPercent,
    };
  };

  const handleStagePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || !drag.active || !cropStageRef.current) return;
    const stageRect = cropStageRef.current.getBoundingClientRect();
    const stageSize = Math.max(120, stageRect.width);
    const dxPct = ((e.clientX - drag.startX) / stageSize) * 160;
    const dyPct = ((e.clientY - drag.startY) / stageSize) * 160;
    setCrop((prev) => ({
      ...prev,
      offsetXPercent: Math.round(clampNumber(drag.startOffsetX + dxPct, -100, 100)),
      offsetYPercent: Math.round(clampNumber(drag.startOffsetY + dyPct, -100, 100)),
    }));
  };

  const handleStagePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      dragStateRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handleSave = async () => {
    if (isSaving) return;
    setErrorMessage(null);
    setStatusMessage(null);

    if (sourceObjectUrl && cropImgRef.current) {
      setIsSaving(true);
      try {
        const croppedDataUrl = renderCroppedSquareArtworkDataUrl(
          cropImgRef.current,
          crop,
          DEFAULT_ARTWORK_OUTPUT_PX
        );
        const res = await onSaveUploadedArtwork(track.id, croppedDataUrl);
        if (!res.ok) {
          setErrorMessage(res.message);
        } else {
          setStatusMessage(res.message);
          onClose();
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to crop and save custom artwork.'
        );
      } finally {
        setIsSaving(false);
      }
      return;
    }

    if (selectedPresetId) {
      setIsSaving(true);
      try {
        const res = await onApplyPresetArtwork(track.id, selectedPresetId);
        if (!res.ok) {
          setErrorMessage(res.message);
        } else {
          setStatusMessage(res.message);
          onClose();
        }
      } finally {
        setIsSaving(false);
      }
    }
  };

  const handleResetOrRemove = async (mode: 'reset' | 'remove') => {
    if (isSaving) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setIsSaving(true);
    try {
      const res = await onResetOrRemoveArtwork(track.id, mode);
      if (!res.ok) {
        setErrorMessage(res.message);
      } else {
        setSourceObjectUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
        setNaturalDims(null);
        setSelectedPresetId(null);
        setCrop(DEFAULT_CROP);
        setStatusMessage(res.message);
        onClose();
      }
    } finally {
      setIsSaving(false);
    }
  };

  // Compute exact 1:1 crop stage positioning so the visual preview matches canvas output pixel-for-pixel
  const cropPreviewStyle = (() => {
    if (!naturalDims) return undefined;
    const { sx, sy, sSize } = computeSquareCropRect(naturalDims.width, naturalDims.height, crop);
    return {
      width: `${(naturalDims.width / sSize) * 100}%`,
      height: `${(naturalDims.height / sSize) * 100}%`,
      left: `${-(sx / sSize) * 100}%`,
      top: `${-(sy / sSize) * 100}%`,
      maxWidth: 'none',
    };
  })();

  const hasUnsavedChange = Boolean(sourceObjectUrl || selectedPresetId);
  const canResetOriginal = Boolean(
    track.hasCustomArtwork || (track.originalArtwork && track.originalArtwork !== track.artwork)
  );

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="track-artwork-modal-title"
          data-testid="track-artwork-modal"
          initial={prefersReducedMotion ? false : { scale: 0.96, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={prefersReducedMotion ? undefined : { scale: 0.96, opacity: 0 }}
          className="w-full max-w-2xl rounded-xl bg-surface-elevated border border-outline-subtle p-5 sm:p-6 flex flex-col gap-5 shadow-2xl my-auto max-h-[92vh] overflow-y-auto"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-label text-label-sm text-electric-orange uppercase tracking-wider">
                  Personal Song Cover Artwork
                </span>
                <span className="px-2 py-0.5 rounded-full bg-surface-secondary font-mono text-[10px] text-on-surface-muted">
                  {track.source}
                  {track.isOffline ? ' · Offline' : ''}
                </span>
                {track.hasCustomArtwork && (
                  <span className="px-2 py-0.5 rounded-full bg-electric-orange-soft text-electric-orange font-mono text-[10px]">
                    Custom Cover Active
                  </span>
                )}
              </div>
              <h3
                id="track-artwork-modal-title"
                className="font-headline text-title-lg text-on-surface truncate mt-0.5"
              >
                {track.title}
              </h3>
              <p className="font-body text-body-sm text-on-surface-muted truncate">
                {track.artist} — {track.album}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              aria-label="Close artwork editor"
              className="w-9 h-9 rounded-full bg-surface-secondary text-on-surface-muted hover:text-on-surface flex items-center justify-center shrink-0 transition-colors"
            >
              <span className="material-symbols-outlined text-title-md">close</span>
            </button>
          </div>

          {/* Privacy & Audio Preservation Guarantee */}
          <div className="rounded-lg bg-surface-secondary/60 border border-outline-subtle/50 px-3.5 py-2.5 font-body text-[12px] text-on-surface-muted flex items-start gap-2.5">
            <span className="material-symbols-outlined text-title-md text-electric-orange shrink-0 mt-0.5">
              verified_user
            </span>
            <span>
              Custom cover images are cropped square and stored privately in SONORA linked to this
              track ID. Original audio files and Google Drive items are never modified or uploaded.
            </span>
          </div>

          {/* Validation / Error Banner */}
          {errorMessage && (
            <div
              role="alert"
              data-testid="artwork-error-banner"
              className="rounded-lg bg-error/15 border border-error/45 px-3.5 py-2.5 text-body-sm text-error"
            >
              {errorMessage}
            </div>
          )}

          {statusMessage && (
            <div
              role="status"
              className="rounded-lg bg-success/15 border border-success/40 px-3.5 py-2.5 text-body-sm text-success"
            >
              {statusMessage}
            </div>
          )}

          {/* Hidden File Input (JPEG, PNG, WebP) */}
          <input
            ref={fileInputRef}
            data-testid="artwork-file-input"
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            onChange={(e) => void handleFileSelected(e)}
            className="hidden"
          />

          {/* Two-column Square Crop Studio & Controls */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
            {/* Left: Square Preview / Interactive Crop Stage */}
            <div className="md:col-span-6 flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
                  {sourceObjectUrl
                    ? 'Square Crop & Framing (1:1)'
                    : selectedPreset
                      ? `Preset Preview · ${selectedPreset.name}`
                      : 'Current Song Artwork'}
                </span>
                {sourceObjectUrl && naturalDims && (
                  <span className="font-mono text-[10px] text-on-surface-muted tabular-nums">
                    {naturalDims.width}×{naturalDims.height}px
                  </span>
                )}
              </div>

              <div
                ref={cropStageRef}
                onPointerDown={handleStagePointerDown}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUp}
                onPointerCancel={handleStagePointerUp}
                className={`relative w-full aspect-square max-w-[280px] mx-auto rounded-xl overflow-hidden bg-surface border border-outline-subtle/70 shadow-lg select-none ${
                  sourceObjectUrl ? 'cursor-grab active:cursor-grabbing touch-none' : ''
                }`}
              >
                {sourceObjectUrl ? (
                  <>
                    <img
                      ref={cropImgRef}
                      src={sourceObjectUrl}
                      alt="Custom artwork crop preview"
                      draggable={false}
                      style={cropPreviewStyle}
                      className="absolute pointer-events-none select-none"
                    />
                    {/* Subtle rule-of-thirds framing grid */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 border-2 border-electric-orange/70 rounded-xl"
                    >
                      <div className="absolute inset-x-0 top-1/3 h-px bg-white/20" />
                      <div className="absolute inset-x-0 top-2/3 h-px bg-white/20" />
                      <div className="absolute inset-y-0 left-1/3 w-px bg-white/20" />
                      <div className="absolute inset-y-0 left-2/3 w-px bg-white/20" />
                    </div>
                  </>
                ) : (
                  <ArtworkImage
                    src={selectedPreset ? selectedPreset.artwork : track.artwork}
                    alt={track.title}
                    fallbackHue={selectedPreset ? selectedPreset.fallbackHue : track.fallbackHue}
                    className="w-full h-full object-cover"
                  />
                )}
              </div>

              {sourceObjectUrl ? (
                <p className="font-body text-[11px] text-on-surface-muted text-center">
                  Drag image to frame or adjust sliders below. Exported as a crisp 640×640 square
                  cover without stretching.
                </p>
              ) : (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    data-testid="upload-artwork-trigger"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isSaving}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90 disabled:opacity-50 transition-opacity"
                  >
                    <span className="material-symbols-outlined text-title-md">upload</span>
                    <span>{track.hasCustomArtwork ? 'Change Artwork' : 'Upload Image'}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Right: Crop Controls or Upload + Preserved SONORA Presets */}
            <div className="md:col-span-6 flex flex-col gap-4">
              {sourceObjectUrl ? (
                <div className="rounded-lg bg-surface-secondary/50 border border-outline-subtle/50 p-4 flex flex-col gap-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-title text-body-md text-on-surface truncate">
                      {sourceFileName || 'Selected Image'}
                    </span>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="font-label text-label-sm text-electric-orange hover:underline shrink-0"
                    >
                      Change Image
                    </button>
                  </div>

                  {/* Zoom Slider */}
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-label-sm">
                      <label htmlFor="artwork-zoom-input" className="font-label text-on-surface-muted">
                        Zoom
                      </label>
                      <span className="font-mono text-on-surface tabular-nums">
                        {crop.zoom.toFixed(2)}×
                      </span>
                    </div>
                    <input
                      id="artwork-zoom-input"
                      data-testid="artwork-zoom-slider"
                      type="range"
                      min={1}
                      max={3}
                      step={0.05}
                      value={crop.zoom}
                      onChange={(e) =>
                        setCrop((prev) => ({
                          ...prev,
                          zoom: clampNumber(Number(e.target.value), 1, 3),
                        }))
                      }
                      className="w-full accent-[#FF7138] cursor-pointer"
                    />
                  </div>

                  {/* Horizontal Position Slider */}
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-label-sm">
                      <label htmlFor="artwork-pan-x-input" className="font-label text-on-surface-muted">
                        Horizontal Position
                      </label>
                      <span className="font-mono text-on-surface tabular-nums">
                        {crop.offsetXPercent}%
                      </span>
                    </div>
                    <input
                      id="artwork-pan-x-input"
                      data-testid="artwork-pan-x-slider"
                      type="range"
                      min={-100}
                      max={100}
                      step={1}
                      value={crop.offsetXPercent}
                      onChange={(e) =>
                        setCrop((prev) => ({
                          ...prev,
                          offsetXPercent: clampNumber(Number(e.target.value), -100, 100),
                        }))
                      }
                      className="w-full accent-[#FF7138] cursor-pointer"
                    />
                  </div>

                  {/* Vertical Position Slider */}
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-label-sm">
                      <label htmlFor="artwork-pan-y-input" className="font-label text-on-surface-muted">
                        Vertical Position
                      </label>
                      <span className="font-mono text-on-surface tabular-nums">
                        {crop.offsetYPercent}%
                      </span>
                    </div>
                    <input
                      id="artwork-pan-y-input"
                      data-testid="artwork-pan-y-slider"
                      type="range"
                      min={-100}
                      max={100}
                      step={1}
                      value={crop.offsetYPercent}
                      onChange={(e) =>
                        setCrop((prev) => ({
                          ...prev,
                          offsetYPercent: clampNumber(Number(e.target.value), -100, 100),
                        }))
                      }
                      className="w-full accent-[#FF7138] cursor-pointer"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => setCrop(DEFAULT_CROP)}
                      className="px-3 py-1.5 rounded-full bg-surface-elevated border border-outline-subtle text-on-surface-muted hover:text-on-surface font-label text-label-sm"
                    >
                      Center Crop
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSourceObjectUrl((prev) => {
                          if (prev) URL.revokeObjectURL(prev);
                          return null;
                        });
                        setNaturalDims(null);
                        setSourceFileName(null);
                        setCrop(DEFAULT_CROP);
                      }}
                      className="px-3 py-1.5 rounded-full bg-surface-elevated text-on-surface-muted hover:text-error font-label text-label-sm"
                    >
                      Discard Upload
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg bg-surface-secondary/40 border border-outline-subtle/50 p-3.5 flex flex-col gap-1.5">
                  <span className="font-label text-label-sm text-on-surface">
                    Supported Image Formats
                  </span>
                  <p className="font-body text-[12px] text-on-surface-muted">
                    Upload a personal JPEG, PNG, or WebP cover image up to 10 MB. You can zoom,
                    reposition, and crop square before saving.
                  </p>
                </div>
              )}

              {/* Preserved SONORA Artwork Presets (All 6 Original Presets Preserved) */}
              <div className="flex flex-col gap-2">
                <span className="font-label text-label-sm text-on-surface-muted uppercase tracking-wider">
                  Or Choose a Preserved SONORA Preset
                </span>
                <div className="grid grid-cols-3 sm:grid-cols-6 md:grid-cols-3 gap-2">
                  {PRESERVED_ARTWORK_PRESETS.map((preset) => {
                    const isSelected = selectedPresetId === preset.id && !sourceObjectUrl;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setErrorMessage(null);
                          setSourceObjectUrl((prev) => {
                            if (prev) URL.revokeObjectURL(prev);
                            return null;
                          });
                          setNaturalDims(null);
                          setSourceFileName(null);
                          setSelectedPresetId(preset.id);
                        }}
                        title={preset.name}
                        className={`rounded-lg overflow-hidden border-2 transition-all text-left bg-surface ${
                          isSelected
                            ? 'border-electric-orange scale-[1.03]'
                            : 'border-outline-subtle/50 opacity-80 hover:opacity-100'
                        }`}
                      >
                        <ArtworkImage
                          src={preset.artwork}
                          alt={preset.name}
                          className="w-full aspect-square object-cover"
                        />
                        <div className="px-1.5 py-1 font-mono text-[10px] text-on-surface-muted truncate">
                          {preset.name}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-outline-subtle/50">
            <div className="flex flex-wrap items-center gap-2">
              {canResetOriginal && (
                <button
                  type="button"
                  data-testid="reset-artwork-btn"
                  onClick={() => void handleResetOrRemove('reset')}
                  disabled={isSaving}
                  className="px-3.5 py-2 rounded-full bg-surface-secondary text-on-surface hover:text-electric-orange disabled:opacity-50 font-label text-label-sm transition-colors"
                >
                  Reset to Original Artwork
                </button>
              )}
              {track.hasCustomArtwork && (
                <button
                  type="button"
                  data-testid="remove-artwork-btn"
                  onClick={() => void handleResetOrRemove('remove')}
                  disabled={isSaving}
                  className="px-3.5 py-2 rounded-full bg-surface-secondary text-on-surface-muted hover:text-error disabled:opacity-50 font-label text-label-sm transition-colors"
                >
                  Remove Custom Artwork
                </button>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                className="px-4 py-2 rounded-full bg-surface-secondary text-on-surface font-label text-label-md"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="save-artwork-btn"
                onClick={() => void handleSave()}
                disabled={!hasUnsavedChange || isSaving}
                className="px-5 py-2 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-md hover:opacity-90 disabled:opacity-40 transition-opacity"
              >
                {isSaving ? 'Saving...' : 'Save Artwork'}
              </button>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
