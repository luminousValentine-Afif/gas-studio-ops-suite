'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DM_AUTOMATION_KINDS,
  dmFormatUtcOffsetDate,
  dmAddDays,
  dmCreateSeededRng,
  dmGenerateDailyMissionWindow,
  dmBuildDailyMissionDocs
} = require('../apps/data-manager/core/automation-core');

function makePool() {
  return [
    { id: 'M01', missionType: 1, category: 1, difficulty: 1, active: true },
    { id: 'M02', missionType: 2, category: 2, difficulty: 1, active: true },
    { id: 'M03', missionType: 3, category: 3, difficulty: 1, active: true },
    { id: 'M04', missionType: 4, category: 1, difficulty: 1, active: true },
    { id: 'M05', missionType: 1, category: 1, difficulty: 2, active: true },
    { id: 'M06', missionType: 2, category: 2, difficulty: 2, active: true },
    { id: 'M07', missionType: 3, category: 3, difficulty: 2, active: true },
    { id: 'M08', missionType: 4, category: 2, difficulty: 2, active: true },
    { id: 'M09', missionType: 1, category: 3, difficulty: 3, active: true },
    { id: 'M10', missionType: 4, category: 2, difficulty: 3, active: true }
  ];
}

test('exports quest_set automation kind metadata', () => {
  assert.equal(DM_AUTOMATION_KINDS.quest_set.kind, 'quest_set');
  assert.match(DM_AUTOMATION_KINDS.quest_set.label, /Daily Mission/);
});

test('dmFormatUtcOffsetDate formats epoch timestamps using UTC offset', () => {
  const utcMidnight = Date.UTC(2026, 11, 18, 17, 0, 0); // 17:00 UTC -> 01:00 next day in UTC+8
  assert.equal(dmFormatUtcOffsetDate(utcMidnight), '2026-12-19');
  assert.equal(dmFormatUtcOffsetDate(utcMidnight, 0), '2026-12-18');
  assert.equal(dmFormatUtcOffsetDate(Date.UTC(2026, 0, 1, 2, 0, 0), -5), '2025-12-31');
});

test('dmAddDays adds positive, negative, and rollover days and rejects malformed strings', () => {
  assert.equal(dmAddDays('2026-12-18', 0), '2026-12-18');
  assert.equal(dmAddDays('2026-12-30', 3), '2027-01-02');
  assert.equal(dmAddDays('2026-01-01', -1), '2025-12-31');
  assert.equal(dmAddDays('2024-02-28', 1), '2024-02-29');

  for (const bad of ['', '2026-12', 'invalid', '2026/12/18']) {
    assert.throws(() => dmAddDays(bad, 1), /Invalid YYYY-MM-DD date/);
  }
});

test('dmCreateSeededRng is deterministic per seed and stays within [0, 1)', () => {
  const rngA1 = dmCreateSeededRng(42);
  const rngA2 = dmCreateSeededRng(42);
  const rngB = dmCreateSeededRng(99);

  const seqA1 = Array.from({ length: 5 }, () => rngA1());
  const seqA2 = Array.from({ length: 5 }, () => rngA2());
  const seqB = Array.from({ length: 5 }, () => rngB());

  assert.deepEqual(seqA1, seqA2);
  assert.notDeepEqual(seqA1, seqB);
  for (const val of seqA1) {
    assert.ok(val >= 0 && val < 1);
  }
});

test('dmGenerateDailyMissionWindow validates pool size and tier counts', () => {
  assert.throws(
    () => dmGenerateDailyMissionWindow({
      pool: [
        { id: '1', difficulty: 1, active: true },
        { id: '2', difficulty: 1, active: true },
        { id: '3', difficulty: 2, active: true },
        { id: '4', difficulty: 2, active: true },
        { id: '5', difficulty: 3, active: false }
      ],
      startDate: '2026-12-18'
    }),
    /at least 5 active missions/
  );

  assert.throws(
    () => dmGenerateDailyMissionWindow({
      pool: [
        { id: '1', difficulty: 1, active: true },
        { id: '2', difficulty: 1, active: true },
        { id: '3', difficulty: 1, active: true },
        { id: '4', difficulty: 2, active: true },
        { id: '5', difficulty: 3, active: true }
      ],
      startDate: '2026-12-18'
    }),
    /Not enough missions in difficulty tier "2"/
  );
});

test('dmGenerateDailyMissionWindow enforces quotas, determinism, anti-repeat, and minimal-pool fallback', () => {
  const pool = makePool();
  const run1 = dmGenerateDailyMissionWindow({
    pool,
    startDate: '2026-12-18',
    days: 3,
    previousDayIds: ['M01', 'M05', 'M09'],
    seed: 123
  });
  const run2 = dmGenerateDailyMissionWindow({
    pool,
    startDate: '2026-12-18',
    days: 3,
    previousDayIds: ['M01', 'M05', 'M09'],
    seed: 123
  });

  assert.deepEqual(run1, run2);
  assert.deepEqual(run1.map((d) => d.date), ['2026-12-18', '2026-12-19', '2026-12-20']);

  // Day 1 avoids previousDayIds when alternatives exist
  const day1Ids = run1[0].missions.map((m) => m.id);
  assert.equal(day1Ids.includes('M01'), false);
  assert.equal(day1Ids.includes('M05'), false);
  assert.equal(day1Ids.includes('M09'), false);

  for (let i = 0; i < run1.length; i++) {
    const missions = run1[i].missions;
    assert.equal(missions.length, 5);
    assert.equal(missions.filter((m) => m.difficulty === 1).length, 2);
    assert.equal(missions.filter((m) => m.difficulty === 2).length, 2);
    assert.equal(missions.filter((m) => m.difficulty === 3).length, 1);

    if (i > 0) {
      const prevSet = new Set(run1[i - 1].missions.map((m) => m.id));
      for (const m of missions) {
        assert.equal(prevSet.has(m.id), false);
      }
    }
  }

  // Minimal 5-mission pool still completes multi-day schedule via graceful fallback
  const minimalPool = [
    { id: 'E1', missionType: 1, category: 1, difficulty: 1, active: true },
    { id: 'E2', missionType: 2, category: 2, difficulty: 1, active: true },
    { id: 'M1', missionType: 1, category: 1, difficulty: 2, active: true },
    { id: 'M2', missionType: 3, category: 3, difficulty: 2, active: true },
    { id: 'H1', missionType: 4, category: 2, difficulty: 3, active: true }
  ];
  const minimalRun = dmGenerateDailyMissionWindow({
    pool: minimalPool,
    startDate: '2026-12-18',
    days: 2,
    seed: 7,
    quotas: { 1: 2, 2: 2, 3: 1 }
  });
  assert.equal(minimalRun.length, 2);
  assert.equal(minimalRun[0].missions.length, 5);
  assert.equal(minimalRun[1].missions.length, 5);
});

test('dmBuildDailyMissionDocs builds UTC+8 and custom-offset uniform envelope documents', () => {
  assert.deepEqual(dmBuildDailyMissionDocs({ typeId: 'daily_missions', dayAssignments: null }), []);

  const docs = dmBuildDailyMissionDocs({
    typeId: 'quests_daily',
    dayAssignments: [
      {
        date: '2026-12-18',
        missions: [
          { id: 'M01', missionType: 1, category: 2, difficulty: 1, active: true },
          { id: 'M09', missionType: 4, category: 3, difficulty: 3, active: true }
        ]
      }
    ],
    meta: {
      schemaVersion: 3,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: [{ date: '2026-12-10T00:00:00.000Z', by: 'Admin' }],
      publishedBy: 'Scheduler'
    },
    offsetHours: 8
  });

  assert.equal(docs.length, 1);
  assert.equal(docs[0].date, '2026-12-18');
  assert.equal(docs[0].startDate, '2026-12-17T16:00:00.000Z');
  assert.equal(docs[0].endDate, '2026-12-18T15:59:59.000Z');
  assert.deepEqual(docs[0].document, {
    schemaVersion: 3,
    type: 'quests_daily',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: [{ date: '2026-12-10T00:00:00.000Z', by: 'Admin' }],
    publishedBy: 'Scheduler',
    startDate: '2026-12-17T16:00:00.000Z',
    endDate: '2026-12-18T15:59:59.000Z',
    items: [
      { missionType: 1, category: 2, difficulty: 1 },
      { missionType: 4, category: 3, difficulty: 3 }
    ]
  });

  const utcDefault = dmBuildDailyMissionDocs({
    typeId: '',
    dayAssignments: [{ date: '2026-12-18', missions: [] }],
    offsetHours: 0
  });
  assert.equal(utcDefault[0].document.type, 'daily_missions');
  assert.equal(utcDefault[0].document.publishedBy, 'Automation');
  assert.equal(utcDefault[0].startDate, '2026-12-18T00:00:00.000Z');
  assert.equal(utcDefault[0].endDate, '2026-12-18T23:59:59.000Z');
});

test('regression: dmAddDays rejects malformed segments or calendar rollovers and custom small quotas work', () => {
  assert.throws(() => dmAddDays('2026--01', 1), /Invalid YYYY-MM-DD date/);
  assert.throws(() => dmAddDays('2026-02-30', 1), /Invalid YYYY-MM-DD date/);

  const smallSchedule = dmGenerateDailyMissionWindow({
    pool: [
      { id: 'E1', missionType: 1, category: 1, difficulty: 1, active: true },
      { id: 'E2', missionType: 2, category: 2, difficulty: 1, active: true }
    ],
    startDate: '2026-12-18',
    days: 2,
    quotas: { 1: 2 },
    seed: 5
  });
  assert.equal(smallSchedule.length, 2);
  assert.equal(smallSchedule[0].missions.length, 2);
});
