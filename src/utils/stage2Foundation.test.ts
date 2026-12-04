import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advancePlaceholderIndex,
  DEFAULT_SEARCH_PLACEHOLDER_EXAMPLES,
  normalizePreservedPresetId,
  removeToastItem,
  shouldAnimatePlaceholder,
  upsertToastItem,
} from './stage2Foundation';

test('default placeholder examples are strictly music-domain suggestions (no food words)', () => {
  const joined = DEFAULT_SEARCH_PLACEHOLDER_EXAMPLES.join(' ').toLowerCase();
  for (const banned of ['paneer', 'chocolate', 'curd', 'rice', 'egg', 'chips']) {
    assert.equal(joined.includes(banned), false);
  }
  assert.ok(DEFAULT_SEARCH_PLACEHOLDER_EXAMPLES.length >= 4);
});

test('advancePlaceholderIndex wraps cleanly across examples', () => {
  assert.equal(advancePlaceholderIndex(0, 6), 1);
  assert.equal(advancePlaceholderIndex(5, 6), 0);
  assert.equal(advancePlaceholderIndex(-2, 6), 1);
  assert.equal(advancePlaceholderIndex(0, 1), 0);
});

test('shouldAnimatePlaceholder stops when focused, non-empty, or reduced-motion', () => {
  assert.equal(
    shouldAnimatePlaceholder({
      isFocused: false,
      value: '',
      prefersReducedMotion: false,
      examplesCount: 6,
    }),
    true
  );
  assert.equal(
    shouldAnimatePlaceholder({
      isFocused: true,
      value: '',
      prefersReducedMotion: false,
      examplesCount: 6,
    }),
    false
  );
  assert.equal(
    shouldAnimatePlaceholder({
      isFocused: false,
      value: 'ambient',
      prefersReducedMotion: false,
      examplesCount: 6,
    }),
    false
  );
  assert.equal(
    shouldAnimatePlaceholder({
      isFocused: false,
      value: '',
      prefersReducedMotion: true,
      examplesCount: 6,
    }),
    false
  );
});

test('upsertToastItem deduplicates matching messages and caps visible stack', () => {
  let queue = upsertToastItem([], { id: 't1', message: 'Saved track', tone: 'success', createdAt: 1 });
  queue = upsertToastItem(queue, { id: 't2', message: 'Saved track', tone: 'success', createdAt: 2 });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].id, 't2');

  queue = upsertToastItem(queue, { id: 't3', message: 'Second', tone: 'info', createdAt: 3 }, 3);
  queue = upsertToastItem(queue, { id: 't4', message: 'Third', tone: 'info', createdAt: 4 }, 3);
  queue = upsertToastItem(queue, { id: 't5', message: 'Fourth', tone: 'warning', createdAt: 5 }, 3);
  assert.equal(queue.length, 3);
  assert.deepEqual(
    queue.map((t) => t.id),
    ['t3', 't4', 't5']
  );

  queue = removeToastItem(queue, 't4');
  assert.deepEqual(
    queue.map((t) => t.id),
    ['t3', 't5']
  );
});

test('normalizePreservedPresetId validates only the 6 preserved artwork IDs', () => {
  assert.equal(normalizePreservedPresetId('solarisDrift'), 'solarisDrift');
  assert.equal(normalizePreservedPresetId('ambientArchive'), 'ambientArchive');
  assert.equal(normalizePreservedPresetId('unknown'), null);
});
