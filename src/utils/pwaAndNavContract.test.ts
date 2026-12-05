import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length >= 24, `${filePath} must be a valid PNG buffer`);
  assert.deepEqual(
    buf.subarray(0, 8),
    PNG_SIGNATURE,
    `${filePath} must have valid PNG magic signature`
  );
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

test('PWA Web App Manifest satisfies Android & desktop installability contract', () => {
  const manifestPath = path.join(ROOT, 'public', 'manifest.webmanifest');
  const raw = fs.readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(raw) as {
    id: string;
    name: string;
    short_name: string;
    start_url: string;
    scope: string;
    display: string;
    theme_color: string;
    background_color: string;
    icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
  };

  assert.equal(manifest.id, '/');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.short_name.length > 0 && manifest.short_name.length <= 12);
  assert.equal(manifest.theme_color, '#0B0B0D');
  assert.equal(manifest.background_color, '#0B0B0D');

  const purposes = manifest.icons.map((i) => `${i.sizes}:${i.purpose}`);
  assert.ok(purposes.includes('192x192:any'), 'Must include 192x192 purpose=any PNG');
  assert.ok(purposes.includes('512x512:any'), 'Must include 512x512 purpose=any PNG');
  assert.ok(purposes.includes('512x512:maskable'), 'Must include 512x512 purpose=maskable PNG');

  for (const icon of manifest.icons) {
    assert.notEqual(
      icon.purpose,
      'any maskable',
      'Icons must never combine "any maskable" into a single entry'
    );
    const [expectedW, expectedH] = icon.sizes.split('x').map(Number);
    const fullPath = path.join(ROOT, 'public', icon.src.replace(/^\//, ''));
    const dims = readPngDimensions(fullPath);
    assert.equal(dims.width, expectedW);
    assert.equal(dims.height, expectedH);
  }
});

test('All favicon and Apple Touch PNG/SVG icons exist with exact dimensions', () => {
  assert.deepEqual(readPngDimensions(path.join(ROOT, 'public', 'favicon-32x32.png')), {
    width: 32,
    height: 32,
  });
  assert.deepEqual(readPngDimensions(path.join(ROOT, 'public', 'apple-touch-icon.png')), {
    width: 180,
    height: 180,
  });
  const svg = fs.readFileSync(path.join(ROOT, 'public', 'icon.svg'), 'utf8');
  assert.ok(svg.includes('<svg') && svg.includes('#FF7138'));
});

test('Service worker strictly bypasses /api/*, range requests, and Google OAuth/Drive hosts', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');
  assert.ok(sw.includes("url.pathname.startsWith('/api/')"), 'Must bypass /api/*');
  assert.ok(sw.includes("request.headers.has('range')"), 'Must bypass audio Range streams');
  assert.ok(sw.includes('googleapis.com'), 'Must bypass Google APIs');
  assert.ok(sw.includes('accounts.google.com'), 'Must bypass Google OAuth');
  assert.ok(sw.includes('firebaseapp.com'), 'Must bypass Firebase');
});

test('vercel.json excludes PWA files from SPA rewrite and configures SW headers', () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')) as {
    headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    rewrites: Array<{ source: string; destination: string }>;
  };

  const spaRewrite = vercel.rewrites.find((r) => r.destination === '/index.html');
  assert.ok(spaRewrite, 'SPA rewrite must exist');
  for (const token of ['manifest', 'sw', 'apple-touch-icon', 'pwa-192x192', 'pwa-512x512', 'icon']) {
    assert.ok(
      spaRewrite.source.includes(token),
      `SPA rewrite negative lookahead must exclude ${token}`
    );
  }

  const swHeaders = vercel.headers.find((h) => h.source === '/sw.js');
  assert.ok(swHeaders, '/sw.js must have explicit cache & scope headers');
});

test('index.html declares manifest, icons, viewport-fit=cover, and mobile PWA meta tags', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes('href="/manifest.webmanifest"'));
  assert.ok(html.includes('href="/apple-touch-icon.png"'));
  assert.ok(html.includes('href="/icon.svg"'));
  assert.ok(html.includes('viewport-fit=cover'));
  assert.ok(html.includes('name="theme-color" content="#0B0B0D"'));
  assert.ok(html.includes('name="apple-mobile-web-app-capable" content="yes"'));
});

test('Navigation drawer order, Home heading, and removal of duplicated player controls', () => {
  const sidebarSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Sidebar.tsx'), 'utf8');
  const homeSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'HomeView.tsx'), 'utf8');
  const playerSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'components', 'PlaybackChrome.tsx'),
    'utf8'
  );
  const nowPlayingSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'components', 'NowPlayingView.tsx'),
    'utf8'
  );

  // Exact 5 primary drawer items in order + Profile anchored at footer
  const homeIdx = sidebarSrc.indexOf("id: 'home'");
  const libIdx = sidebarSrc.indexOf("id: 'library'");
  const discIdx = sidebarSrc.indexOf("id: 'discover'");
  const studioIdx = sidebarSrc.indexOf("id: 'studio'");
  const settingsIdx = sidebarSrc.indexOf("id: 'settings'");
  assert.ok(
    homeIdx > -1 && homeIdx < libIdx && libIdx < discIdx && discIdx < studioIdx && studioIdx < settingsIdx,
    'Drawer nav items must follow exact order: Home, Library, Discover, Studio, Settings'
  );
  assert.ok(
    sidebarSrc.includes('data-testid="nav-drawer-profile-footer"'),
    'Profile must be anchored at the bottom footer of the navigation drawer'
  );

  // Home heading exact text & no Good evening
  assert.ok(homeSrc.includes('Doom can access this'), 'Home must show "Doom can access this"');
  assert.ok(!homeSrc.includes('Good evening'), 'Home must not show "Good evening"');

  // No duplicated PillTrackStepper in global music player or Now Playing
  assert.ok(
    !playerSrc.includes('PillTrackStepper'),
    'Global music player must not render redundant PillTrackStepper'
  );
  assert.ok(
    !nowPlayingSrc.includes('PillTrackStepper'),
    'NowPlayingView must not render redundant PillTrackStepper'
  );
});
