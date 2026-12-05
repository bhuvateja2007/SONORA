import type { Track } from '../types/music.js';

/**
 * SONORA — Personal Song Artwork Validation, Square Crop Math & Safe Asset Resolution (Phase 2.2)
 * - Strictly supports JPEG, PNG, and WebP artwork images.
 * - Verifies magic bytes (not just filename/MIME) to block spoofed or unsupported files.
 * - Enforces upload and cropped payload size limits.
 * - Computes distortion-free square (1:1) crops with zoom and X/Y positioning controls.
 * - Validates track IDs and artwork IDs against path-traversal patterns.
 */

export type SupportedArtworkMime = 'image/jpeg' | 'image/png' | 'image/webp';

export const ALLOWED_ARTWORK_MIMES: readonly SupportedArtworkMime[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
];

export const ALLOWED_ARTWORK_EXTENSIONS: readonly string[] = ['jpg', 'jpeg', 'png', 'webp'];

export const MAX_RAW_ARTWORK_FILE_BYTES = 10 * 1024 * 1024; // 10 MB source image before cropping
export const MAX_CROPPED_ARTWORK_BYTES = 3 * 1024 * 1024; // 3 MB persisted cropped image
export const DEFAULT_ARTWORK_OUTPUT_PX = 640;

export interface ArtworkFileCheckResult {
  valid: boolean;
  normalizedMime?: SupportedArtworkMime;
  reason?: string;
}

export interface DecodedArtworkPayload {
  valid: boolean;
  mimeType?: SupportedArtworkMime;
  extension?: 'jpg' | 'png' | 'webp';
  bytes?: Uint8Array;
  sizeBytes?: number;
  reason?: string;
}

export interface SquareCropConfig {
  zoom: number; // 1.0 .. 3.0
  offsetXPercent: number; // -100 .. +100 (0 = centered)
  offsetYPercent: number; // -100 .. +100 (0 = centered)
}

export interface SquareCropRect {
  sx: number;
  sy: number;
  sSize: number;
}

/**
 * Inspects leading binary magic bytes to detect true JPEG, PNG, or WebP format.
 */
export function detectImageMagicBytes(bytes: Uint8Array): SupportedArtworkMime | null {
  if (!bytes || bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: "RIFF" (0..3) + "WEBP" (8..11)
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export function mimeToArtworkExtension(mime: SupportedArtworkMime): 'jpg' | 'png' | 'webp' {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

/**
 * Validates a user-selected image file metadata (and optional leading header bytes) before loading.
 */
export function validateArtworkImageFile(input: {
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  headerBytes?: Uint8Array;
}): ArtworkFileCheckResult {
  const name = (input.name || '').trim();
  const mime = (input.mimeType || '').trim().toLowerCase();
  const ext = (name.split('.').pop() || '').toLowerCase();

  if (typeof input.sizeBytes === 'number') {
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
      return {
        valid: false,
        reason: `"${name || 'Selected file'}" is empty and cannot be used as cover artwork.`,
      };
    }
    if (input.sizeBytes > MAX_RAW_ARTWORK_FILE_BYTES) {
      return {
        valid: false,
        reason: `"${name || 'Selected file'}" exceeds the 10 MB maximum cover artwork file size.`,
      };
    }
  }

  if (mime && !ALLOWED_ARTWORK_MIMES.includes(mime as SupportedArtworkMime)) {
    return {
      valid: false,
      reason: `"${name || 'Selected file'}" (${mime}) is not supported. Upload a JPEG, PNG, or WebP image.`,
    };
  }

  if (name && !ALLOWED_ARTWORK_EXTENSIONS.includes(ext)) {
    return {
      valid: false,
      reason: `"${name}" has an unsupported file type (.${ext || 'unknown'}). Upload a JPEG, PNG, or WebP image.`,
    };
  }

  if (input.headerBytes) {
    const detected = detectImageMagicBytes(input.headerBytes);
    if (!detected) {
      return {
        valid: false,
        reason: `"${name || 'Selected file'}" is not a valid JPEG, PNG, or WebP image file.`,
      };
    }
    if (mime && mime !== detected) {
      return {
        valid: false,
        reason: `"${name || 'Selected file'}" file signature does not match its declared image type.`,
      };
    }
    return { valid: true, normalizedMime: detected };
  }

  const normalizedMime: SupportedArtworkMime =
    mime === 'image/png' || ext === 'png'
      ? 'image/png'
      : mime === 'image/webp' || ext === 'webp'
        ? 'image/webp'
        : 'image/jpeg';

  return { valid: true, normalizedMime };
}

/**
 * Validates and decodes a base64 image data URL (`data:image/(jpeg|png|webp);base64,...`)
 * with strict magic-byte verification and bounded decoded size. Works in both Node and Browser.
 */
export function parseAndValidateImageDataUrl(dataUrl: string): DecodedArtworkPayload {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return {
      valid: false,
      reason: 'Artwork must be a valid JPEG, PNG, or WebP image payload.',
    };
  }

  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(
    dataUrl.trim()
  );
  if (!match) {
    return {
      valid: false,
      reason: 'Unsupported artwork format. Only JPEG, PNG, and WebP images are accepted.',
    };
  }

  const claimedMime = match[1] as SupportedArtworkMime;
  const base64Body = match[2].replace(/\s+/g, '');

  // Quick upper-bound guard before decoding (~4/3 expansion)
  const estimatedBytes = Math.floor((base64Body.length * 3) / 4);
  if (estimatedBytes <= 0) {
    return { valid: false, reason: 'Artwork image data is empty.' };
  }
  if (estimatedBytes > MAX_CROPPED_ARTWORK_BYTES) {
    return {
      valid: false,
      reason: 'Cropped artwork exceeds the 3 MB maximum storage size.',
    };
  }

  let bytes: Uint8Array;
  try {
    if (typeof Buffer !== 'undefined') {
      bytes = new Uint8Array(Buffer.from(base64Body, 'base64'));
    } else {
      const bin = atob(base64Body);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
    }
  } catch {
    return { valid: false, reason: 'Failed to decode artwork image payload.' };
  }

  if (bytes.byteLength < 12) {
    return { valid: false, reason: 'Artwork image file is truncated or corrupted.' };
  }
  if (bytes.byteLength > MAX_CROPPED_ARTWORK_BYTES) {
    return {
      valid: false,
      reason: 'Cropped artwork exceeds the 3 MB maximum storage size.',
    };
  }

  const detectedMime = detectImageMagicBytes(bytes);
  if (!detectedMime) {
    return {
      valid: false,
      reason: 'Uploaded bytes are not a valid JPEG, PNG, or WebP image.',
    };
  }
  if (detectedMime !== claimedMime) {
    return {
      valid: false,
      reason: `Image signature (${detectedMime}) does not match declared MIME type (${claimedMime}).`,
    };
  }

  return {
    valid: true,
    mimeType: detectedMime,
    extension: mimeToArtworkExtension(detectedMime),
    bytes,
    sizeBytes: bytes.byteLength,
  };
}

/**
 * Validates track IDs used in artwork API routes (rejects path traversal and unsafe characters).
 */
export function isValidTrackIdForArtwork(trackId: string): boolean {
  if (!trackId || typeof trackId !== 'string') return false;
  if (trackId.includes('..') || trackId.includes('/') || trackId.includes('\\') || trackId.includes('\0')) {
    return false;
  }
  return /^[A-Za-z0-9._:-]{2,140}$/.test(trackId);
}

/**
 * Validates private custom artwork IDs (strictly hex/alphanumeric token + extension).
 */
export function isValidArtworkId(artworkId: string): boolean {
  if (!artworkId || typeof artworkId !== 'string') return false;
  if (artworkId.includes('..') || artworkId.includes('/') || artworkId.includes('\\') || artworkId.includes('\0')) {
    return false;
  }
  return /^art-[a-f0-9]{16,64}$/.test(artworkId);
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Pure distortion-free square crop rectangle computation.
 * Given an image's natural dimensions, zoom (1.0..3.0), and normalized offsets (-100..+100),
 * returns the exact square source region { sx, sy, sSize } fully inside [0..naturalWidth, 0..naturalHeight].
 */
export function computeSquareCropRect(
  naturalWidth: number,
  naturalHeight: number,
  crop: SquareCropConfig
): SquareCropRect {
  const safeW = Math.max(1, Math.floor(naturalWidth));
  const safeH = Math.max(1, Math.floor(naturalHeight));
  const zoom = clampNumber(crop.zoom, 1, 3);
  const offsetX = clampNumber(crop.offsetXPercent, -100, 100);
  const offsetY = clampNumber(crop.offsetYPercent, -100, 100);

  const baseSquare = Math.min(safeW, safeH);
  const sSize = Math.max(1, baseSquare / zoom);

  const maxPanX = Math.max(0, safeW - sSize);
  const maxPanY = Math.max(0, safeH - sSize);

  const centerX = maxPanX / 2;
  const centerY = maxPanY / 2;

  // Negative offsetX shifts crop window left (shows right side if dragging image right, intuitive framing)
  const sx = clampNumber(centerX - (offsetX / 100) * centerX, 0, maxPanX);
  const sy = clampNumber(centerY - (offsetY / 100) * centerY, 0, maxPanY);

  return { sx, sy, sSize };
}

/**
 * Renders an HTMLImageElement into a crisp square WebP (or JPEG fallback) data URL
 * with zero stretching or aspect-ratio distortion.
 */
export function renderCroppedSquareArtworkDataUrl(
  image: HTMLImageElement,
  crop: SquareCropConfig,
  outputSize = DEFAULT_ARTWORK_OUTPUT_PX
): string {
  const size = clampNumber(Math.round(outputSize), 128, 1024);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize canvas context for artwork cropping.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const { sx, sy, sSize } = computeSquareCropRect(
    image.naturalWidth || image.width,
    image.naturalHeight || image.height,
    crop
  );

  ctx.drawImage(image, sx, sy, sSize, sSize, 0, 0, size, size);

  const webp = canvas.toDataURL('image/webp', 0.88);
  if (webp.startsWith('data:image/webp;base64,')) {
    return webp;
  }
  return canvas.toDataURL('image/jpeg', 0.9);
}

/**
 * Resolves the latest track artwork from the live personal library so that
 * Profile rankings, Recently Played, Playlists, and search always reflect custom covers immediately.
 */
export function resolveLiveTrackArtwork(
  trackId: string | undefined,
  fallbackArtwork: string,
  tracks: Track[]
): string {
  if (!trackId) return fallbackArtwork;
  const match = tracks.find((t) => t.id === trackId);
  return match?.artwork || fallbackArtwork;
}
