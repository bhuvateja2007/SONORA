/**
 * SONORA — PHASE 1 COMPLETE PROJECT & DATA AUDIT CLASSIFICATION INVENTORY
 * Categorizes every asset and data record across all 9 required audit categories.
 */

export interface AuditClassificationEntry {
  categoryNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  categoryName:
    | '1. Permanent application assets'
    | '2. Existing design and artwork assets'
    | '3. Demo music records'
    | '4. Demo audio and sound effects'
    | '5. Placeholder metadata'
    | '6. Placeholder listening history'
    | '7. Real owner data'
    | '8. Authentication and security data'
    | '9. Unknown or unclassified data';
  identifier: string;
  location: string;
  disposition: 'PRESERVE_UNTOUCHED' | 'REMOVE_CONFIRMED_DEMO' | 'RESET_TO_CLEAN_STATE';
  notes: string;
}

export const SONORA_CLEANUP_AUDIT_INVENTORY: AuditClassificationEntry[] = [
  // 1. Permanent application assets
  {
    categoryNumber: 1,
    categoryName: '1. Permanent application assets',
    identifier: 'SONORA Frontend & DSP Studio Components',
    location: '/src/components/*, /src/utils/*, /index.html, /src/index.css',
    disposition: 'PRESERVE_UNTOUCHED',
    notes: 'Core UI shell, 5-band parametric EQ, spatial widener, custom SVG icons, and motion system.',
  },
  // 2. Existing design and artwork assets (STRICT PRESERVATION)
  {
    categoryNumber: 2,
    categoryName: '2. Existing design and artwork assets',
    identifier: 'STITCH_IMAGES (7 SVG Cover Artworks & Avatar) + Design Mockups & Motion Recording',
    location: '/src/data/catalog.ts (STITCH_IMAGES), /design/*, /public/assets/aistudio/Screen_Recording_2026-11-30_162726_4b64c967.mp4',
    disposition: 'PRESERVE_UNTOUCHED',
    notes: 'All 7 album cover artworks, backgrounds, design templates, and animation assets preserved at original paths.',
  },
  // 3. Demo music records
  {
    categoryNumber: 3,
    categoryName: '3. Demo music records',
    identifier: '10 Demo Tracks (Solaris Drift, Midnight Frequencies, Smoked Glass, Velvet Horizon, Kinetic Pulse, Modular Study IV, Glass Meridian, Amber Resonance, Subzero Choir, Halcyon Circuit)',
    location: '/src/data/catalog.ts (INITIAL_TRACKS)',
    disposition: 'REMOVE_CONFIRMED_DEMO',
    notes: 'Backed up in /src/data/demoCatalogBackup.ts and removed from active INITIAL_TRACKS.',
  },
  // 4. Demo audio and sound effects
  {
    categoryNumber: 4,
    categoryName: '4. Demo audio and sound effects',
    identifier: 'Demo Synth Drone & Arpeggio Generator (startSynthForTrack)',
    location: '/src/audio/audioEngine.ts',
    disposition: 'REMOVE_CONFIRMED_DEMO',
    notes: 'Removed synthetic music drone fallback; replaced with real audio file playback and independent app sound channels.',
  },
  // 5. Placeholder metadata
  {
    categoryNumber: 5,
    categoryName: '5. Placeholder metadata',
    identifier: 'Sample Playlists (Late Night Focus, Studio Reference), hardcoded 166/42/32/1.16GB counts, fake Drive connected default, fake 1:42 playback offset',
    location: '/src/data/catalog.ts, /src/App.tsx, /server.ts, /src/components/SettingsView.tsx',
    disposition: 'REMOVE_CONFIRMED_DEMO',
    notes: 'Replaced with real counts calculated strictly from actual imported/authorized tracks.',
  },
  // 6. Placeholder listening history
  {
    categoryNumber: 6,
    categoryName: '6. Placeholder listening history',
    identifier: 'Pre-activation test listening sessions',
    location: '.aistudio/sonora-private-store.json',
    disposition: 'RESET_TO_CLEAN_STATE',
    notes: 'Reset to 0 sessions so owner listening analytics start clean from real playback.',
  },
  // 7. Real owner data
  {
    categoryNumber: 7,
    categoryName: '7. Real owner data',
    identifier: 'Owner identity (ch.bhuvan28@gmail.com), local imported audio files (IndexedDB), custom playlists, and real playback telemetry',
    location: '/server.ts, IndexedDB (sonora-personal-audio-db)',
    disposition: 'PRESERVE_UNTOUCHED',
    notes: 'Active storage for the sole owner personal music collection.',
  },
  // 8. Authentication and security data
  {
    categoryNumber: 8,
    categoryName: '8. Authentication and security data',
    identifier: 'Owner allowlist, requireOwnerAuth, requireMutationHeader (CSRF), rateLimiter, scrypt passcode lock, token revocation',
    location: '/server.ts',
    disposition: 'PRESERVE_UNTOUCHED',
    notes: 'All server-side authentication and authorization controls preserved.',
  },
  // 9. Unknown or unclassified data
  {
    categoryNumber: 9,
    categoryName: '9. Unknown or unclassified data',
    identifier: 'None (0 unclassified records)',
    location: 'N/A',
    disposition: 'PRESERVE_UNTOUCHED',
    notes: 'Every file and data structure in the repository has been explicitly audited and classified.',
  },
];
