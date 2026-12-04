import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAudioTelemetry,
  computePillWindowSlots,
  getPillNavigationTheme,
  getTrackAccentPalette,
  PILL_NAVIGATION_THEMES,
} from './motionSystem';

test('computePillWindowSlots maps active track into 4-slot indicator window with accurate fill', () => {
  const slotsAtFirst = computePillWindowSlots(6, 0, 0.42, 4);
  assert.equal(slotsAtFirst.length, 4);
  assert.equal(slotsAtFirst[0].isActive, true);
  assert.equal(slotsAtFirst[0].progress, 0.42);
  assert.equal(slotsAtFirst[1].isActive, false);
  assert.equal(slotsAtFirst[1].isCompleted, false);

  const slotsAtMiddle = computePillWindowSlots(6, 2, 0.75, 4);
  const activeSlot = slotsAtMiddle.find((s) => s.isActive);
  assert.ok(activeSlot);
  assert.equal(activeSlot.trackIndex, 2);
  assert.equal(activeSlot.progress, 0.75);
});

test('getTrackAccentPalette returns distinct adaptive palettes per track and safe fallback', () => {
  const solaris = getTrackAccentPalette({ id: 'solaris-drift' });
  const midnight = getTrackAccentPalette({ id: 'midnight-frequencies' });
  const fallback = getTrackAccentPalette({ id: 'unknown-track' });

  assert.equal(solaris.primary, '#FF7138');
  assert.notEqual(solaris.primary, midnight.primary);
  assert.equal(fallback.primary, '#FF7138');
});

test('computeAudioTelemetry computes LUFS, stereo width, and clipping from analyser data', () => {
  const silent = computeAudioTelemetry(new Uint8Array(24), new Uint8Array(24), {
    isPlaying: false,
    eqGains: [0, 0, 0, 0, 0],
    spatialOn: true,
    noiseReductionOn: false,
    bypassDsp: false,
  });
  assert.equal(silent.rms, 0);
  assert.equal(silent.isClipping, false);

  const activeFreq = new Uint8Array(24).fill(180);
  const activeTime = new Uint8Array(24).map((_, idx) => (idx % 2 === 0 ? 220 : 36));
  const normal = computeAudioTelemetry(activeFreq, activeTime, {
    isPlaying: true,
    eqGains: [1.5, 0.5, 0, 2.0, 1.5],
    spatialOn: true,
    noiseReductionOn: true,
    bypassDsp: false,
  });
  assert.ok(normal.rms > 0);
  assert.ok(normal.lufs > -60);
  assert.ok(normal.stereoWidth > 0.5);

  const clipping = computeAudioTelemetry(activeFreq, activeTime, {
    isPlaying: true,
    eqGains: [11, 8, 6, 9, 10],
    spatialOn: true,
    noiseReductionOn: false,
    bypassDsp: false,
  });
  assert.equal(clipping.isClipping, true);
});

test('PILL_NAVIGATION_THEMES provides all 6 non-orange themes and cycles smoothly', () => {
  assert.deepEqual(
    PILL_NAVIGATION_THEMES.map((t) => t.id),
    ['green', 'blue', 'teal', 'lime', 'yellow', 'neutral']
  );

  for (const theme of PILL_NAVIGATION_THEMES) {
    assert.notEqual(theme.buttonBg.toUpperCase(), '#FF7138');
    assert.notEqual(theme.activeFillBg.toUpperCase(), '#FF7138');
    assert.equal(theme.arrowColor, '#0B0B0D');
    assert.ok(theme.capsuleBg.length > 0);
    assert.ok(theme.buttonHoverBg.length > 0);
    assert.ok(theme.buttonActiveBg.length > 0);
    assert.ok(theme.dotInactiveBg.length > 0);
  }

  assert.equal(getPillNavigationTheme(0).id, 'green');
  assert.equal(getPillNavigationTheme(1).id, 'blue');
  assert.equal(getPillNavigationTheme(2).id, 'teal');
  assert.equal(getPillNavigationTheme(3).id, 'lime');
  assert.equal(getPillNavigationTheme(4).id, 'yellow');
  assert.equal(getPillNavigationTheme(5).id, 'neutral');
  assert.equal(getPillNavigationTheme(6).id, 'green');
  assert.equal(getPillNavigationTheme(-1).id, 'neutral');
});
