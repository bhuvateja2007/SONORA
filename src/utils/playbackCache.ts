import { Track } from '../types/music';

/**
 * SONORA — Bounded In-Memory Head-Chunk & Byte-Range Cache for Rapid Streaming Startup
 * - Stores strictly raw audio head bytes (never OAuth tokens, cookies, or credentials).
 * - Evicts strictly by LRU count and total byte ceiling so memory remains tightly bounded.
 */

export interface CachedHeadChunkEntry {
  fileId: string;
  headBytes: Uint8Array;
  totalSize: number;
  contentType: string;
  cachedAt: number;
}

export interface ParsedByteRange {
  start: number;
  end: number | null;
  isSuffix: boolean;
}

export interface HeadCacheRangeHit {
  status: 206;
  slice: Uint8Array;
  start: number;
  end: number;
  totalSize: number;
  contentRange: string;
}

export function parseByteRangeHeader(
  rangeHeader: string | undefined,
  knownTotalSize?: number | null
): ParsedByteRange | null {
  if (!rangeHeader || typeof rangeHeader !== 'string') return null;
  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) return null;
  const spec = trimmed.slice('bytes='.length).split(',')[0].trim();
  const dashIdx = spec.indexOf('-');
  if (dashIdx < 0) return null;

  const left = spec.slice(0, dashIdx).trim();
  const right = spec.slice(dashIdx + 1).trim();

  if (left === '' && right !== '') {
    const suffixLen = Number(right);
    if (!Number.isInteger(suffixLen) || suffixLen <= 0) return null;
    if (knownTotalSize && knownTotalSize > 0) {
      const start = Math.max(0, knownTotalSize - suffixLen);
      return { start, end: knownTotalSize - 1, isSuffix: true };
    }
    return { start: 0, end: null, isSuffix: true };
  }

  const start = Number(left);
  if (!Number.isInteger(start) || start < 0) return null;

  if (right === '') {
    return { start, end: null, isSuffix: false };
  }

  const end = Number(right);
  if (!Number.isInteger(end) || end < start) return null;
  return { start, end, isSuffix: false };
}

export function parseContentRangeTotal(contentRange: string | null | undefined): number {
  if (!contentRange) return 0;
  const slashIdx = contentRange.lastIndexOf('/');
  if (slashIdx < 0) return 0;
  const rawTotal = contentRange.slice(slashIdx + 1).trim();
  if (!rawTotal || rawTotal === '*') return 0;
  const parsed = Number(rawTotal);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export class DriveHeadChunkCache {
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly maxHeadChunkBytes: number;
  private readonly ttlMs: number;
  private readonly map = new Map<string, CachedHeadChunkEntry>();
  private totalCachedBytes = 0;

  constructor(options?: {
    maxEntries?: number;
    maxTotalBytes?: number;
    maxHeadChunkBytes?: number;
    ttlMs?: number;
  }) {
    this.maxEntries = options?.maxEntries ?? 24;
    this.maxTotalBytes = options?.maxTotalBytes ?? 12 * 1024 * 1024; // 12 MB ceiling
    this.maxHeadChunkBytes = options?.maxHeadChunkBytes ?? 512 * 1024; // 512 KB per head
    this.ttlMs = options?.ttlMs ?? 1000 * 60 * 10; // 10 minutes
  }

  public get maxChunkSize(): number {
    return this.maxHeadChunkBytes;
  }

  public getEntryCount(): number {
    return this.map.size;
  }

  public getTotalBytes(): number {
    return this.totalCachedBytes;
  }

  public get(fileId: string, now = Date.now()): CachedHeadChunkEntry | null {
    const existing = this.map.get(fileId);
    if (!existing) return null;
    if (now - existing.cachedAt > this.ttlMs) {
      this.delete(fileId);
      return null;
    }
    // Refresh LRU order
    this.map.delete(fileId);
    this.map.set(fileId, existing);
    return existing;
  }

  public set(
    fileId: string,
    headBytes: Uint8Array,
    totalSize: number,
    contentType: string,
    now = Date.now()
  ): void {
    if (!fileId || headBytes.byteLength === 0) return;
    const clamped =
      headBytes.byteLength > this.maxHeadChunkBytes
        ? headBytes.subarray(0, this.maxHeadChunkBytes)
        : headBytes;
    const copy = new Uint8Array(clamped.byteLength);
    copy.set(clamped);

    this.delete(fileId);

    while (
      (this.map.size >= this.maxEntries ||
        this.totalCachedBytes + copy.byteLength > this.maxTotalBytes) &&
      this.map.size > 0
    ) {
      const oldestKey = this.map.keys().next().value;
      if (!oldestKey) break;
      this.delete(oldestKey);
    }

    if (copy.byteLength > this.maxTotalBytes) return;

    this.map.set(fileId, {
      fileId,
      headBytes: copy,
      totalSize: Math.max(totalSize, copy.byteLength),
      contentType: contentType || 'audio/mpeg',
      cachedAt: now,
    });
    this.totalCachedBytes += copy.byteLength;
  }

  public delete(fileId: string): void {
    const existing = this.map.get(fileId);
    if (existing) {
      this.totalCachedBytes = Math.max(0, this.totalCachedBytes - existing.headBytes.byteLength);
      this.map.delete(fileId);
    }
  }

  public clear(): void {
    this.map.clear();
    this.totalCachedBytes = 0;
  }

  /**
   * Resolves fast in-memory 206 partial response when the client requests byte 0..N
   * or open-ended `bytes=0-` so `<audio>` decodes headers & first frames in <2ms.
   */
  public resolveRangeHit(
    fileId: string,
    rangeHeader: string | undefined,
    now = Date.now()
  ): HeadCacheRangeHit | null {
    const entry = this.get(fileId, now);
    if (!entry || entry.headBytes.byteLength === 0) return null;

    const parsed = parseByteRangeHeader(rangeHeader, entry.totalSize);
    if (!parsed || parsed.isSuffix) return null;

    // Only serve from head cache if requested start falls cleanly within cached head
    if (parsed.start >= entry.headBytes.byteLength) return null;

    // For open-ended `Range: bytes=0-` or `bytes=start-`, serve up to the cached head boundary
    // so HTMLAudioElement immediately gets headers + initial ~10-20s of audio frames, then
    // seamlessly fetches the remaining range on demand.
    const maxCachedEnd = entry.headBytes.byteLength - 1;
    const requestedEnd = parsed.end === null ? maxCachedEnd : parsed.end;

    // If bounded request extends past what we have in head cache, let upstream fulfill cleanly
    if (parsed.end !== null && requestedEnd > maxCachedEnd) {
      return null;
    }

    const end = Math.min(requestedEnd, maxCachedEnd, Math.max(0, entry.totalSize - 1));
    if (end < parsed.start) return null;

    const slice = entry.headBytes.subarray(parsed.start, end + 1);
    return {
      status: 206,
      slice,
      start: parsed.start,
      end,
      totalSize: entry.totalSize,
      contentRange: `bytes ${parsed.start}-${end}/${entry.totalSize}`,
    };
  }
}

/**
 * Selects up to `limit` eligible Google Drive fileIds adjacent to the active track
 * in the active playback queue for lightweight background head-chunk warming.
 */
export function pickAdjacentDrivePrefetchIds(options: {
  queueTracks: Track[];
  currentTrackId: string | null;
  limit?: number;
  alreadyWarmedIds?: Set<string>;
}): string[] {
  const { queueTracks, currentTrackId, limit = 2, alreadyWarmedIds } = options;
  if (queueTracks.length === 0 || limit <= 0) return [];

  const idx = currentTrackId
    ? queueTracks.findIndex((t) => t.id === currentTrackId)
    : -1;
  const orderedCandidates: Track[] = [];

  if (idx >= 0) {
    for (let offset = 1; offset <= Math.min(4, queueTracks.length - 1); offset++) {
      orderedCandidates.push(queueTracks[(idx + offset) % queueTracks.length]);
    }
  } else {
    orderedCandidates.push(...queueTracks.slice(0, 4));
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of orderedCandidates) {
    if (out.length >= limit) break;
    if (
      t.source === 'Google Drive' &&
      !t.sourceMissing &&
      !t.isOffline &&
      t.driveFileId &&
      !seen.has(t.driveFileId) &&
      !alreadyWarmedIds?.has(t.driveFileId)
    ) {
      seen.add(t.driveFileId);
      out.push(t.driveFileId);
    }
  }
  return out;
}
