import type { EQBand, EQPreset, OutputDevice, Playlist, Track } from '../types/music.js';

function createAlbumArtSvgDataUri(options: {
  bgStart: string;
  bgMid: string;
  bgEnd: string;
  accent: string;
  accentSecondary: string;
  motif: 'rings' | 'waves' | 'prism' | 'horizon' | 'pulse' | 'grid' | 'avatar';
}): string {
  const { bgStart, bgMid, bgEnd, accent, accentSecondary, motif } = options;

  let artworkMotif = '';
  if (motif === 'rings') {
    artworkMotif = `
      <circle cx="200" cy="200" r="118" fill="none" stroke="${accent}" stroke-width="2" opacity="0.55" />
      <circle cx="200" cy="200" r="84" fill="none" stroke="${accentSecondary}" stroke-width="4" opacity="0.7" />
      <circle cx="200" cy="200" r="46" fill="${accent}" opacity="0.85" />
      <circle cx="176" cy="176" r="12" fill="#FFF" opacity="0.45" />
    `;
  } else if (motif === 'waves') {
    artworkMotif = `
      <path d="M 30 250 Q 115 170 200 250 T 370 250" fill="none" stroke="${accent}" stroke-width="5" opacity="0.85" />
      <path d="M 30 210 Q 115 130 200 210 T 370 210" fill="none" stroke="${accentSecondary}" stroke-width="3" opacity="0.65" />
      <path d="M 30 170 Q 115 90 200 170 T 370 170" fill="none" stroke="#FFFFFF" stroke-width="1.5" opacity="0.35" />
      <circle cx="200" cy="145" r="28" fill="${accent}" opacity="0.75" />
    `;
  } else if (motif === 'prism') {
    artworkMotif = `
      <rect x="92" y="92" width="216" height="216" rx="28" fill="none" stroke="${accent}" stroke-width="2.5" opacity="0.65" transform="rotate(12 200 200)" />
      <rect x="116" y="116" width="168" height="168" rx="20" fill="${accentSecondary}" opacity="0.28" transform="rotate(-8 200 200)" />
      <line x1="70" y1="270" x2="330" y2="130" stroke="#FFFFFF" stroke-width="2" opacity="0.45" />
    `;
  } else if (motif === 'horizon') {
    artworkMotif = `
      <circle cx="200" cy="185" r="76" fill="${accent}" opacity="0.82" />
      <rect x="40" y="210" width="320" height="130" fill="${bgEnd}" opacity="0.88" />
      <line x1="48" y1="210" x2="352" y2="210" stroke="${accentSecondary}" stroke-width="3" opacity="0.85" />
      <line x1="78" y1="236" x2="322" y2="236" stroke="${accent}" stroke-width="2" opacity="0.5" />
      <line x1="112" y1="262" x2="288" y2="262" stroke="${accent}" stroke-width="1.5" opacity="0.3" />
    `;
  } else if (motif === 'pulse') {
    artworkMotif = `
      <circle cx="200" cy="200" r="115" fill="none" stroke="${accent}" stroke-width="1.5" stroke-dasharray="8 8" opacity="0.5" />
      <polyline points="45,205 115,205 145,125 182,285 218,145 248,230 275,205 355,205" fill="none" stroke="${accent}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" />
    `;
  } else if (motif === 'grid') {
    artworkMotif = `
      <g stroke="${accent}" stroke-width="1.5" opacity="0.45">
        <line x1="110" y1="70" x2="110" y2="330" />
        <line x1="200" y1="70" x2="200" y2="330" />
        <line x1="290" y1="70" x2="290" y2="330" />
        <line x1="70" y1="110" x2="330" y2="110" />
        <line x1="70" y1="200" x2="330" y2="200" />
        <line x1="70" y1="290" x2="330" y2="290" />
      </g>
      <circle cx="110" cy="200" r="14" fill="${accent}" />
      <circle cx="200" cy="110" r="14" fill="${accentSecondary}" />
      <circle cx="290" cy="290" r="14" fill="#FFFFFF" opacity="0.85" />
    `;
  } else {
    artworkMotif = `
      <circle cx="200" cy="152" r="56" fill="${accent}" opacity="0.9" />
      <path d="M 96 340 C 96 266 304 266 304 340 Z" fill="${accentSecondary}" opacity="0.85" />
    `;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${bgStart}" />
        <stop offset="52%" stop-color="${bgMid}" />
        <stop offset="100%" stop-color="${bgEnd}" />
      </linearGradient>
      <radialGradient id="glow" cx="50%" cy="35%" r="65%">
        <stop offset="0%" stop-color="${accent}" stop-opacity="0.32" />
        <stop offset="100%" stop-color="${bgEnd}" stop-opacity="0" />
      </radialGradient>
    </defs>
    <rect width="400" height="400" fill="url(#bg)" />
    <rect width="400" height="400" fill="url(#glow)" />
    ${artworkMotif}
  </svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const STITCH_IMAGES = {
  avatar: createAlbumArtSvgDataUri({
    bgStart: '#231D1B',
    bgMid: '#17171B',
    bgEnd: '#0B0B0D',
    accent: '#FF7138',
    accentSecondary: '#FFB59B',
    motif: 'avatar',
  }),
  solarisDrift: createAlbumArtSvgDataUri({
    bgStart: '#3A1508',
    bgMid: '#1D1210',
    bgEnd: '#0B0B0D',
    accent: '#FF7138',
    accentSecondary: '#FFA07A',
    motif: 'rings',
  }),
  midnightFrequencies: createAlbumArtSvgDataUri({
    bgStart: '#101E38',
    bgMid: '#121624',
    bgEnd: '#0B0B0D',
    accent: '#4A8CFF',
    accentSecondary: '#93C5FD',
    motif: 'waves',
  }),
  echoesGlass: createAlbumArtSvgDataUri({
    bgStart: '#112A22',
    bgMid: '#141D1B',
    bgEnd: '#0B0B0D',
    accent: '#30D158',
    accentSecondary: '#6EE7B7',
    motif: 'prism',
  }),
  velvetHorizon: createAlbumArtSvgDataUri({
    bgStart: '#331E09',
    bgMid: '#1D1610',
    bgEnd: '#0B0B0D',
    accent: '#F59E0B',
    accentSecondary: '#FCD34D',
    motif: 'horizon',
  }),
  kineticPulse: createAlbumArtSvgDataUri({
    bgStart: '#3D140A',
    bgMid: '#1E1412',
    bgEnd: '#0B0B0D',
    accent: '#FF7138',
    accentSecondary: '#FDBA74',
    motif: 'pulse',
  }),
  ambientArchive: createAlbumArtSvgDataUri({
    bgStart: '#0E2923',
    bgMid: '#141E1C',
    bgEnd: '#0B0B0D',
    accent: '#34D399',
    accentSecondary: '#A7F3D0',
    motif: 'grid',
  }),
};

export const PRESERVED_ARTWORK_PRESETS = [
  {
    id: 'solarisDrift',
    name: 'Solaris Rings',
    artwork: STITCH_IMAGES.solarisDrift,
    fallbackHue: 'from-[#FF7138]/40 via-[#380D00] to-[#17171B]',
  },
  {
    id: 'midnightFrequencies',
    name: 'Midnight Waves',
    artwork: STITCH_IMAGES.midnightFrequencies,
    fallbackHue: 'from-[#283593]/40 via-[#17171B] to-[#0B0B0D]',
  },
  {
    id: 'echoesGlass',
    name: 'Nordic Prism',
    artwork: STITCH_IMAGES.echoesGlass,
    fallbackHue: 'from-[#455A64]/45 via-[#1C1F24] to-[#0B0B0D]',
  },
  {
    id: 'velvetHorizon',
    name: 'Amber Horizon',
    artwork: STITCH_IMAGES.velvetHorizon,
    fallbackHue: 'from-[#8D4E85]/40 via-[#201824] to-[#0B0B0D]',
  },
  {
    id: 'kineticPulse',
    name: 'Kinetic Pulse',
    artwork: STITCH_IMAGES.kineticPulse,
    fallbackHue: 'from-[#FF7138]/35 via-[#251A16] to-[#0B0B0D]',
  },
  {
    id: 'ambientArchive',
    name: 'Studio Grid',
    artwork: STITCH_IMAGES.ambientArchive,
    fallbackHue: 'from-[#30D158]/25 via-[#18221B] to-[#0B0B0D]',
  },
] as const;

/**
 * PHASE 2 CLEANUP:
 * All 10 demo music tracks and fake artist/album metadata have been removed from active state.
 * The personal library begins clean and populates strictly from the owner's imported local audio files
 * and authorized Google Drive music files.
 */
export const INITIAL_TRACKS: Track[] = [];

/**
 * PHASE 2 CLEANUP:
 * Sample demo playlists ("Late Night Focus", "Studio Reference") and fake track counts removed.
 * Only the owner's real Favourite Songs container is initialized empty.
 */
export const INITIAL_PLAYLISTS: Playlist[] = [
  {
    id: 'favourites',
    title: 'Favourite Songs',
    subtitle: '0 tracks',
    isFavouritesPlaylist: true,
    trackIds: [],
  },
];

export const DEFAULT_EQ_BANDS: EQBand[] = [
  { id: 'sub', frequency: 60, label: '60 Hz', gain: 1.5 },
  { id: 'low', frequency: 230, label: '230 Hz', gain: 0.5 },
  { id: 'mid', frequency: 910, label: '910 Hz', gain: 0.0 },
  { id: 'presence', frequency: 3600, label: '3.6 kHz', gain: 2.0 },
  { id: 'air', frequency: 14000, label: '14 kHz', gain: 1.5 },
];

export const EQ_PRESETS: EQPreset[] = [
  { id: 'studio-clarity', name: 'Studio Clarity', gains: [1.5, 0.5, 0, 2.0, 1.5] },
  { id: 'flat', name: 'Flat Reference', gains: [0, 0, 0, 0, 0] },
  { id: 'late-night', name: 'Late Night Warmth', gains: [3.0, 2.0, -0.5, -1.0, 0.5] },
  { id: 'bass-focus', name: 'Sub Bass Focus', gains: [5.5, 2.5, -1.0, 0.5, 1.0] },
  { id: 'vocal-air', name: 'Acoustic & Air', gains: [-1.0, 0, 1.5, 3.0, 4.0] },
];

export const OUTPUT_DEVICES: OutputDevice[] = [
  {
    id: 'studio-monitors',
    name: 'Studio Monitors',
    desktopName: 'Studio Monitors',
    icon: 'speaker_group',
    detail: 'CoreAudio • 24-bit / 48 kHz Direct',
  },
  {
    id: 'airpods-pro',
    name: 'AirPods Pro',
    desktopName: 'AirPods Pro',
    icon: 'headphones',
    detail: 'Spatial Head Tracking • AAC / Lossless',
  },
  {
    id: 'reference-dac',
    name: 'Reference USB DAC',
    desktopName: 'Reference USB DAC',
    icon: 'cable',
    detail: 'Bit-Perfect Exclusive • 96 kHz',
  },
  {
    id: 'device-speakers',
    name: 'Built-in Speakers',
    desktopName: 'Built-in Speakers',
    icon: 'speaker',
    detail: 'Adaptive Studio Curve',
  },
];

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
