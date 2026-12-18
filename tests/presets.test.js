'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DM_DEFAULT_LISTS,
  DM_STARTER_PRESETS,
  dmGetStarterCatalog
} = require('../apps/data-manager/core/presets');
const { dmNormalizeChoiceList } = require('../apps/data-manager/core/choice-lists');
const {
  dmNormalizeStructure,
  dmNormalizeRecord,
  dmGetSchemaIssues
} = require('../apps/data-manager/core/schema-engine');
const { dmGenerateDailyMissionWindow } = require('../apps/data-manager/core/automation-core');

test('DM_DEFAULT_LISTS contains all expected choice lists and passes normalization', () => {
  const ids = DM_DEFAULT_LISTS.map((l) => l.id);
  assert.deepEqual(ids, [
    'reward_types',
    'rarity_tiers',
    'skin_items',
    'badge_items',
    'mission_types',
    'mission_categories',
    'mission_tiers'
  ]);

  const listsMap = Object.fromEntries(DM_DEFAULT_LISTS.map((l) => [l.id, l]));
  for (const rawList of DM_DEFAULT_LISTS) {
    const res = dmNormalizeChoiceList(rawList, listsMap);
    assert.equal(res.ok, true, `Expected list "${rawList.id}" to normalize cleanly: ${res.error}`);
  }
});

test('DM_STARTER_PRESETS schemas and seed records pass schema-engine validation', () => {
  const listsMap = Object.fromEntries(DM_DEFAULT_LISTS.map((l) => [l.id, l]));

  for (const presetKey of ['login_bonus', 'season_track', 'daily_missions']) {
    const preset = DM_STARTER_PRESETS[presetKey];
    assert.ok(preset);

    const structRes = dmNormalizeStructure(preset.schema);
    assert.equal(structRes.ok, true, `Preset "${presetKey}" schema failed: ${structRes.error}`);

    const seedA = preset.seedRecords();
    const seedB = preset.seedRecords();
    assert.notStrictEqual(seedA, seedB);

    const normalizedRecords = seedA.map((rec) => {
      const r = dmNormalizeRecord(rec, structRes.schema.fields, listsMap);
      assert.equal(r.valid, true, `Preset "${presetKey}" record invalid: ${r.errors.join('; ')}`);
      return r.record;
    });

    const extrasValues = presetKey === 'season_track'
      ? { startDate: '2026-12-01T00:00:00Z', endDate: '2026-12-31T23:59:59Z', purchaseBonus: 500 }
      : {};
    const issues = dmGetSchemaIssues(structRes.schema, normalizedRecords, extrasValues);
    assert.deepEqual(issues, []);
  }
});

test('daily_missions seedRecords works with dmGenerateDailyMissionWindow', () => {
  const pool = DM_STARTER_PRESETS.daily_missions.seedRecords();
  const schedule = dmGenerateDailyMissionWindow({
    pool,
    startDate: '2026-12-18',
    days: 7,
    seed: 10
  });
  assert.equal(schedule.length, 7);
  for (const day of schedule) {
    assert.equal(day.missions.length, 5);
  }
});

test('dmGetStarterCatalog returns lightweight metadata matching DM_STARTER_PRESETS', () => {
  const catalog = dmGetStarterCatalog();
  assert.deepEqual(
    catalog.map((c) => c.id),
    ['login_bonus', 'season_track', 'daily_missions']
  );
  for (const item of catalog) {
    assert.deepEqual(Object.keys(item).sort(), ['description', 'id', 'name']);
    assert.equal(item.name, DM_STARTER_PRESETS[item.id].name);
    assert.equal(item.description, DM_STARTER_PRESETS[item.id].description);
  }
});
