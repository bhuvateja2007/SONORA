export const DEFAULT_SEARCH_PLACEHOLDER_EXAMPLES = [
  'Tame Impala',
  'FLAC lossless',
  'acoustic',
  'ambient',
  'SenSongs',
  'favourites',
] as const;

export type PreservedPresetId =
  | 'solarisDrift'
  | 'midnightFrequencies'
  | 'echoesGlass'
  | 'velvetHorizon'
  | 'kineticPulse'
  | 'ambientArchive';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  tone?: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
  createdAt: number;
}

export function advancePlaceholderIndex(currentIndex: number, length: number): number {
  if (!Number.isFinite(length) || length <= 1) return 0;
  const safeCurrent = Number.isFinite(currentIndex) && currentIndex >= 0 ? Math.floor(currentIndex) : 0;
  return (safeCurrent + 1) % length;
}

export function shouldAnimatePlaceholder(options: {
  isFocused: boolean;
  value: string;
  prefersReducedMotion: boolean;
  examplesCount: number;
}): boolean {
  if (options.prefersReducedMotion) return false;
  if (options.isFocused) return false;
  if (options.value.length > 0) return false;
  if (options.examplesCount <= 1) return false;
  return true;
}

export function upsertToastItem(
  queue: ToastItem[],
  next: Omit<ToastItem, 'createdAt'> & { createdAt?: number },
  maxVisible = 3
): ToastItem[] {
  const createdAt = next.createdAt ?? Date.now();
  const item: ToastItem = {
    ...next,
    tone: next.tone ?? 'info',
    createdAt,
  };
  const filtered = queue.filter(
    (existing) =>
      existing.id !== item.id &&
      !(existing.message === item.message && (existing.tone ?? 'info') === item.tone)
  );
  const updated = [...filtered, item];
  if (updated.length <= maxVisible) return updated;
  return updated.slice(updated.length - maxVisible);
}

export function removeToastItem(queue: ToastItem[], id: string): ToastItem[] {
  return queue.filter((item) => item.id !== id);
}

const VALID_PRESET_IDS = new Set<PreservedPresetId>([
  'solarisDrift',
  'midnightFrequencies',
  'echoesGlass',
  'velvetHorizon',
  'kineticPulse',
  'ambientArchive',
]);

export function normalizePreservedPresetId(presetId?: string | null): PreservedPresetId | null {
  if (!presetId) return null;
  if (VALID_PRESET_IDS.has(presetId as PreservedPresetId)) {
    return presetId as PreservedPresetId;
  }
  return null;
}
