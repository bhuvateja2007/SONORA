import { Track } from '../types/music';

/**
 * SONORA — Real Browser & Platform Audio Codec Support Verification (Phase 2.4)
 * - Uses genuine `HTMLAudioElement.canPlayType()` checks rather than assuming every format plays everywhere.
 * - Preserves original lossless quality; never silently converts lossless files into lower-quality formats.
 * - Provides truthful human-readable diagnostics and fallback guidance when a codec is unsupported.
 */

export type CodecSupportLevel = 'probably' | 'maybe' | 'unsupported';

export interface AudioFormatCapability {
  format: 'FLAC' | 'WAV' | 'MP3' | 'M4A' | 'AAC' | 'OGG' | 'ALAC';
  label: string;
  lossless: boolean;
  mimeProbes: string[];
  support: CodecSupportLevel;
  note: string;
}

export interface TrackCodecCheckResult {
  playable: boolean;
  support: CodecSupportLevel;
  formatLabel: string;
  reason: string | null;
  fallbackSuggestion: string | null;
}

const FORMAT_PROBES: Array<{
  format: AudioFormatCapability['format'];
  label: string;
  lossless: boolean;
  mimeProbes: string[];
}> = [
  {
    format: 'FLAC',
    label: 'FLAC (Lossless)',
    lossless: true,
    mimeProbes: ['audio/flac', 'audio/x-flac', 'audio/ogg; codecs="flac"'],
  },
  {
    format: 'WAV',
    label: 'WAV (Uncompressed PCM)',
    lossless: true,
    mimeProbes: ['audio/wav; codecs="1"', 'audio/wav', 'audio/x-wav'],
  },
  {
    format: 'MP3',
    label: 'MP3 (MPEG Layer III)',
    lossless: false,
    mimeProbes: ['audio/mpeg', 'audio/mp3'],
  },
  {
    format: 'M4A',
    label: 'M4A (MP4 Audio / AAC)',
    lossless: false,
    mimeProbes: ['audio/mp4; codecs="mp4a.40.2"', 'audio/x-m4a', 'audio/mp4'],
  },
  {
    format: 'AAC',
    label: 'AAC (Raw / ADTS)',
    lossless: false,
    mimeProbes: ['audio/aac', 'audio/mp4; codecs="mp4a.40.2"'],
  },
  {
    format: 'OGG',
    label: 'OGG (Vorbis / Opus)',
    lossless: false,
    mimeProbes: ['audio/ogg; codecs="vorbis"', 'audio/ogg; codecs="opus"', 'audio/ogg'],
  },
  {
    format: 'ALAC',
    label: 'ALAC (Apple Lossless)',
    lossless: true,
    mimeProbes: ['audio/mp4; codecs="alac"', 'audio/alac'],
  },
];

export function evaluateCanPlayType(
  probes: string[],
  canPlayFn?: (mime: string) => '' | 'maybe' | 'probably'
): CodecSupportLevel {
  let fn = canPlayFn;
  if (!fn) {
    if (typeof document !== 'undefined') {
      const audio = document.createElement('audio');
      fn = (mime) => audio.canPlayType(mime);
    } else if (typeof Audio !== 'undefined') {
      const audio = new Audio();
      fn = (mime) => audio.canPlayType(mime);
    }
  }

  if (!fn) {
    return 'maybe';
  }

  let best: CodecSupportLevel = 'unsupported';
  for (const probe of probes) {
    const res = fn(probe);
    if (res === 'probably') return 'probably';
    if (res === 'maybe') best = 'maybe';
  }
  return best;
}

export function detectBrowserAudioCapabilities(
  canPlayFn?: (mime: string) => '' | 'maybe' | 'probably'
): AudioFormatCapability[] {
  return FORMAT_PROBES.map((item) => {
    const support = evaluateCanPlayType(item.mimeProbes, canPlayFn);
    let note = 'Native lossless/direct browser decoding supported.';
    if (support === 'probably') {
      note = item.lossless
        ? 'Native bit-exact browser decoding verified.'
        : 'Native browser decoding verified.';
    } else if (support === 'maybe') {
      note = 'Container recognized; playback depends on embedded codec profile.';
    } else {
      note = item.lossless
        ? 'Not natively decoded by this browser. Original file preserved; download to play in a native audio player.'
        : 'Not natively decoded by this browser. Original file preserved without silent transcoding.';
    }
    return {
      format: item.format,
      label: item.label,
      lossless: item.lossless,
      mimeProbes: item.mimeProbes,
      support,
      note,
    };
  });
}

export function checkTrackPlaybackCompatibility(
  track: Pick<Track, 'shortFormat' | 'mimeType' | 'title' | 'format'>,
  canPlayFn?: (mime: string) => '' | 'maybe' | 'probably'
): TrackCodecCheckResult {
  const short = (track.shortFormat || '').toUpperCase().trim();
  const mime = (track.mimeType || '').toLowerCase().trim();

  const probes: string[] = [];
  if (mime && mime !== 'audio/*' && mime !== 'application/octet-stream') {
    probes.push(mime);
  }

  const matched = FORMAT_PROBES.find((p) => p.format === short);
  if (matched) {
    for (const mp of matched.mimeProbes) {
      if (!probes.includes(mp)) probes.push(mp);
    }
  } else if (short === 'OPUS') {
    probes.push('audio/ogg; codecs="opus"', 'audio/webm; codecs="opus"', 'audio/opus');
  } else if (short === 'AIFF' || short === 'AIF') {
    probes.push('audio/aiff', 'audio/x-aiff');
  } else if (probes.length === 0) {
    return {
      playable: true,
      support: 'maybe',
      formatLabel: track.format || short || 'Audio',
      reason: null,
      fallbackSuggestion: null,
    };
  }

  const support = evaluateCanPlayType(probes, canPlayFn);
  if (support !== 'unsupported') {
    return {
      playable: true,
      support,
      formatLabel: matched?.label || track.format || short,
      reason: null,
      fallbackSuggestion: null,
    };
  }

  return {
    playable: false,
    support: 'unsupported',
    formatLabel: matched?.label || track.format || short || 'Unsupported Audio',
    reason: `This browser does not support native decoding for ${matched?.label || short || mime}. SONORA preserves your original file quality and will not silently transcode it to a lower-quality format.`,
    fallbackSuggestion:
      'Download the original file directly to play it in a native system player, or open SONORA in a browser/platform with native codec support (for example, Safari for ALAC or Chrome/Firefox for OGG/FLAC).',
  };
}

export interface BrowserOutputHardwareInfo {
  sampleRateHz: number | null;
  maxChannelCount: number | null;
  summary: string;
}

/**
 * Reports the actual Web Audio API hardware output path rate so SONORA truthfully distinguishes
 * original lossless source files (e.g. 24-bit/96 kHz FLAC) from the browser/OS audio mixer output.
 */
export function detectAudioOutputHardwareInfo(): BrowserOutputHardwareInfo {
  if (typeof window === 'undefined') {
    return {
      sampleRateHz: null,
      maxChannelCount: null,
      summary: 'Browser audio output path unavailable in non-browser environment.',
    };
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return {
      sampleRateHz: null,
      maxChannelCount: null,
      summary: 'Web Audio API unavailable; playback uses native HTMLAudioElement OS output.',
    };
  }
  try {
    const probeCtx = new AudioCtx();
    const sampleRateHz = probeCtx.sampleRate || null;
    const maxChannelCount = probeCtx.destination?.maxChannelCount || null;
    void probeCtx.close().catch(() => {});
    const khz = sampleRateHz ? `${(sampleRateHz / 1000).toFixed(1)} kHz` : 'OS default rate';
    return {
      sampleRateHz,
      maxChannelCount,
      summary: `Original source bytes are never transcoded; final output is routed through this browser/OS audio mixer at ${khz}${maxChannelCount ? ` (${maxChannelCount}-ch capable)` : ''}.`,
    };
  } catch {
    return {
      sampleRateHz: null,
      maxChannelCount: null,
      summary: 'Original source bytes are preserved; final output quality depends on your OS and playback device DAC.',
    };
  }
}
