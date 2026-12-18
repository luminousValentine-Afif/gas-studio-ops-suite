'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DM_MAX_DIFF_CHANGES,
  DM_DIFF_IGNORED_KEYS,
  dmStripEnvelope,
  dmDiffDocuments
} = require('../apps/data-manager/core/diff-engine');

test('exports expected diff limits and ignored envelope keys', () => {
  assert.equal(DM_MAX_DIFF_CHANGES, 200);
  assert.deepEqual(DM_DIFF_IGNORED_KEYS, ['schemaVersion', 'createdAt', 'updatedAt', 'publishedBy']);
});

test('dmStripEnvelope removes envelope metadata and handles non-objects', () => {
  assert.deepEqual(dmStripEnvelope(null), {});
  assert.deepEqual(dmStripEnvelope('text'), {});
  assert.deepEqual(
    dmStripEnvelope({
      schemaVersion: 4,
      type: 'login_bonus',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: [],
      publishedBy: 'Rina',
      purchaseBonus: 500,
      items: [{ day: 1 }]
    }),
    {
      type: 'login_bonus',
      purchaseBonus: 500,
      items: [{ day: 1 }]
    }
  );
});

test('dmDiffDocuments handles new documents and envelope-only differences', () => {
  assert.deepEqual(dmDiffDocuments(null, { type: 'login_bonus', items: [] }), {
    isNew: true,
    hasChanges: true,
    totalChanges: 1,
    truncated: false,
    changes: [{ kind: 'added', path: '(new document)', before: null, after: 'Ready for initial publish' }]
  });

  const remote = {
    schemaVersion: 1,
    type: 'login_bonus',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: [],
    publishedBy: 'Old',
    items: [{ day: 1, amount: 100 }]
  };
  const local = {
    schemaVersion: 2,
    type: 'login_bonus',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: [{ date: '2026-12-18T00:00:00Z', by: 'New' }],
    publishedBy: 'New',
    items: [{ day: 1, amount: 100 }]
  };

  assert.deepEqual(dmDiffDocuments(remote, local), {
    isNew: false,
    hasChanges: false,
    totalChanges: 0,
    truncated: false,
    changes: []
  });
});

test('dmDiffDocuments compares nested objects, key-matched arrays, and index-matched arrays', () => {
  const remote = {
    type: 'season_track',
    meta: { title: 'Winter', active: true },
    tiers: [
      { tier: 1, reward: 100 },
      { tier: 2, reward: 200 }
    ],
    tags: ['a', 'b'],
    legacyKey: 'drop'
  };
  const local = {
    type: 'season_track',
    meta: { title: 'Spring', active: true, badge: 'new' },
    tiers: [
      { tier: 2, reward: 250 },
      { tier: 3, reward: 300 }
    ],
    tags: ['a', 'c', 'd']
  };

  const diff = dmDiffDocuments(remote, local, { keyField: 'tier' });
  assert.equal(diff.isNew, false);
  assert.equal(diff.hasChanges, true);
  assert.deepEqual(diff.changes, [
    { kind: 'changed', path: 'meta > title', before: 'Winter', after: 'Spring' },
    { kind: 'added', path: 'meta > badge', before: null, after: 'new' },
    { kind: 'removed', path: 'tiers > tier:1', before: { tier: 1, reward: 100 }, after: null },
    { kind: 'changed', path: 'tiers > tier:2 > reward', before: 200, after: 250 },
    { kind: 'added', path: 'tiers > tier:3', before: null, after: { tier: 3, reward: 300 } },
    { kind: 'changed', path: 'tags > #2', before: 'b', after: 'c' },
    { kind: 'added', path: 'tags > #3', before: null, after: 'd' },
    { kind: 'removed', path: 'legacyKey', before: 'drop', after: null }
  ]);

  // Fallback to `id` key matching when keyField is omitted
  const idDiff = dmDiffDocuments(
    { items: [{ id: 'A', v: 1 }, { id: 'B', v: 2 }] },
    { items: [{ id: 'B', v: 2 }, { id: 'A', v: 9 }] }
  );
  assert.deepEqual(idDiff.changes, [
    { kind: 'changed', path: 'items > id:A > v', before: 1, after: 9 }
  ]);
});

test('dmDiffDocuments truncates changes cleanly when maxChanges is exceeded', () => {
  const remote = { items: [1, 2, 3, 4] };
  const local = { items: [10, 20, 30, 40] };
  const diff = dmDiffDocuments(remote, local, { maxChanges: 2 });

  assert.equal(diff.totalChanges, 4);
  assert.equal(diff.truncated, true);
  assert.equal(diff.changes.length, 2);
  assert.deepEqual(diff.changes, [
    { kind: 'changed', path: 'items > #1', before: 1, after: 10 },
    { kind: 'changed', path: 'items > #2', before: 2, after: 20 }
  ]);
});

test('regression: dmDiffDocuments avoids null keyField matching and Object.prototype ID collisions', () => {
  // Items with null keyField must not collapse into "tier:null"
  const nullKeyDiff = dmDiffDocuments(
    { items: [{ tier: null, v: 1 }, { tier: null, v: 2 }] },
    { items: [{ tier: null, v: 1 }, { tier: null, v: 9 }] },
    { keyField: 'tier' }
  );
  assert.deepEqual(nullKeyDiff.changes, [
    { kind: 'changed', path: 'items > #2 > v', before: 2, after: 9 }
  ]);

  // Items with prototype-named IDs like toString/constructor diff cleanly
  const protoDiff = dmDiffDocuments(
    { items: [{ id: 'toString', v: 1 }] },
    { items: [{ id: 'toString', v: 2 }, { id: 'constructor', v: 3 }] }
  );
  assert.deepEqual(protoDiff.changes, [
    { kind: 'changed', path: 'items > id:toString > v', before: 1, after: 2 },
    { kind: 'added', path: 'items > id:constructor', before: null, after: { id: 'constructor', v: 3 } }
  ]);
});
