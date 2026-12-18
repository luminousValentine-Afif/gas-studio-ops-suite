'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DM_MAX_FIELDS,
  DM_MAX_EXTRAS,
  DM_MAX_SEQUENCE,
  DM_MAX_UPDATE_HISTORY,
  DM_KEY_PATTERN,
  DM_ENVELOPE_KEYS,
  DM_FIELD_TYPES,
  DM_AUTO_RULES,
  dmAutoValue,
  dmParseDatetimeToIso,
  dmNormalizeStructure,
  dmNormalizeRecord,
  dmGetSchemaIssues,
  dmBuildDocument,
  dmMergePartialDocument,
  dmContentFingerprint,
  dmFormatCompactJson
} = require('../apps/data-manager/core/schema-engine');

test('exports expected schema limits, keys, field types, and auto rules', () => {
  assert.equal(DM_MAX_FIELDS, 12);
  assert.equal(DM_MAX_EXTRAS, 10);
  assert.equal(DM_MAX_SEQUENCE, 500);
  assert.equal(DM_MAX_UPDATE_HISTORY, 50);
  assert.match('login_bonus_1', DM_KEY_PATTERN);
  assert.doesNotMatch('1bad', DM_KEY_PATTERN);
  assert.deepEqual(DM_ENVELOPE_KEYS, ['schemaVersion', 'type', 'createdAt', 'updatedAt', 'publishedBy']);
  assert.equal(DM_FIELD_TYPES.length, 14);
  assert.deepEqual(DM_AUTO_RULES.map((r) => r.kind), ['ceilDiv', 'multipleOf']);
});

test('dmAutoValue evaluates ceilDiv, multipleOf, and invalid inputs safely', () => {
  assert.equal(dmAutoValue({ kind: 'ceilDiv', source: 'day', value: 7 }, { day: 8 }), 2);
  assert.equal(dmAutoValue({ kind: 'multipleOf', source: 'day', value: 7 }, { day: 14 }), true);
  assert.equal(dmAutoValue({ kind: 'multipleOf', source: 'day', value: 7 }, { day: 13 }), false);

  assert.equal(dmAutoValue(null, { day: 1 }), null);
  assert.equal(dmAutoValue({ kind: 'ceilDiv', source: 'day', value: 7 }, { day: '' }), null);
  assert.equal(dmAutoValue({ kind: 'ceilDiv', source: 'day', value: 0 }, { day: 5 }), null);
  assert.equal(dmAutoValue({ kind: 'ceilDiv', source: 'day', value: 7 }, { day: 'bad' }), null);
  assert.equal(dmAutoValue({ kind: 'unknown', source: 'day', value: 2 }, { day: 4 }), null);
});

test('dmParseDatetimeToIso handles blank, mm/dd/yyyy, datetime-local, ISO-8601, and invalid values', () => {
  assert.deepEqual(dmParseDatetimeToIso(''), {
    valid: true,
    iso: '',
    unixSeconds: null,
    normalizedText: ''
  });

  // 12/18/2026 08:00:00 in UTC+8 == 2026-12-18T00:00:00.000Z
  const mdy = dmParseDatetimeToIso('12/18/2026 08:00');
  assert.equal(mdy.valid, true);
  assert.equal(mdy.iso, '2026-12-18T00:00:00.000Z');
  assert.equal(mdy.unixSeconds, Math.floor(Date.UTC(2026, 11, 18, 0, 0, 0) / 1000));
  assert.equal(mdy.normalizedText, '12/18/2026 08:00:00');

  assert.equal(dmParseDatetimeToIso('13/18/2026 08:00').valid, false);
  assert.equal(dmParseDatetimeToIso('12/18/2026 25:00').valid, false);

  const localDt = dmParseDatetimeToIso('2026-12-18T08:30:15', 8);
  assert.equal(localDt.valid, true);
  assert.equal(localDt.iso, '2026-12-18T00:30:15.000Z');
  assert.equal(localDt.normalizedText, '12/18/2026 08:30:15');

  const fullIso = dmParseDatetimeToIso('2026-12-18T00:00:00Z');
  assert.equal(fullIso.valid, true);
  assert.equal(fullIso.iso, '2026-12-18T00:00:00.000Z');
  assert.equal(fullIso.normalizedText, '2026-12-18T00:00:00Z');

  assert.deepEqual(dmParseDatetimeToIso('not-a-date'), {
    valid: false,
    iso: '',
    unixSeconds: null,
    normalizedText: 'not-a-date'
  });
});

test('dmNormalizeStructure validates fields, cols, extras, shapes, and sequences', () => {
  assert.equal(dmNormalizeStructure({ fields: [] }).ok, false);
  assert.equal(
    dmNormalizeStructure({
      fields: Array.from({ length: DM_MAX_FIELDS + 1 }, (_, i) => ({
        key: `f${i}`,
        label: `F${i}`,
        type: 'name'
      }))
    }).ok,
    false
  );
  assert.equal(dmNormalizeStructure({ fields: [{ key: 'a', label: '', type: 'name' }] }).ok, false);
  assert.equal(dmNormalizeStructure({ fields: [{ key: '1a', label: 'A', type: 'name' }] }).ok, false);
  assert.equal(dmNormalizeStructure({ fields: [{ key: 'items', label: 'A', type: 'name' }] }).ok, true);
  assert.equal(dmNormalizeStructure({ fields: [{ key: 'type', label: 'A', type: 'name' }] }).ok, false);
  assert.equal(
    dmNormalizeStructure({
      fields: [
        { key: 'day', label: 'Day', type: 'integer' },
        { key: 'DAY', label: 'Dup', type: 'integer' }
      ]
    }).ok,
    false
  );
  assert.equal(dmNormalizeStructure({ fields: [{ key: 'x', label: 'X', type: 'float' }] }).ok, false);
  assert.equal(dmNormalizeStructure({ fields: [{ key: 'c', label: 'C', type: 'choice' }] }).ok, false);

  // Extras and shape error cases
  const baseFields = [{ key: 'day', label: 'Day', type: 'integer' }];
  const tooManyExtras = Array.from({ length: DM_MAX_EXTRAS + 1 }, (_, i) => ({ key: `e${i}`, label: `E${i}` }));
  assert.equal(dmNormalizeStructure({ fields: baseFields, extras: tooManyExtras }).ok, false);
  assert.equal(dmNormalizeStructure({ fields: baseFields, extras: [{ key: 'createdAt' }] }).ok, false);
  assert.equal(dmNormalizeStructure({ fields: baseFields, shape: { listKey: 'type' } }).ok, false);
  assert.equal(dmNormalizeStructure({ fields: baseFields, shape: { keyField: 'missing' } }).ok, false);
  assert.equal(dmNormalizeStructure({ fields: baseFields, shape: { sequence: { from: 1, to: 10 } } }).ok, false);
  assert.equal(
    dmNormalizeStructure({
      fields: baseFields,
      shape: { keyField: 'day', sequence: { from: 1, to: DM_MAX_SEQUENCE + 1 } }
    }).ok,
    false
  );
  assert.equal(dmNormalizeStructure({ fields: baseFields, shape: { layout: 'fields' } }).ok, false);

  // Full valid normalization including col collision resolution and keyField forcing required+unique
  const res = dmNormalizeStructure({
    fields: [
      { col: 2, key: 'day', label: 'Day', type: 'integer', min: 1, max: 14 },
      { col: 4, key: 'idCode', label: 'ID Code', type: 'id' },
      { col: 4, key: 'startAt', label: 'Start', type: 'datetime', outputAs: 'unixSeconds', wrapAs: 'ts' },
      { key: 'bonus', label: 'Bonus', type: 'boolean', auto: { kind: 'multipleOf', source: 'day', value: 7 } },
      { key: 'rewards', label: 'Rewards', type: 'rewards' }
    ],
    extras: [{ key: 'seasonName', label: 'Season', type: 'name', place: 'items', defaultValue: 'S1' }],
    shape: { layout: 'fields', listKey: 'days', typeValue: 'login_v2', keyField: 'day', sequence: { from: 1, to: 14 } },
    period: { unit: 'month' },
    automation: { kind: 'quest_set' }
  });

  assert.equal(res.ok, true);
  assert.equal(res.schema.fields[0].col, 5); // col 2 < 4 and maxCol was 4 -> assigned 5
  assert.equal(res.schema.fields[0].required, true);
  assert.equal(res.schema.fields[0].unique, true);
  assert.equal(res.schema.fields[1].col, 4);
  assert.equal(res.schema.fields[1].unique, true);
  assert.equal(res.schema.fields[2].col, 6); // collided with 4 -> assigned 6
  assert.equal(res.schema.fields[2].outputAs, 'unixSeconds');
  assert.equal(res.schema.fields[2].wrapAs, 'ts');
  assert.equal(res.schema.fields[4].optionSet, 'reward_types');
  assert.equal(res.schema.shape.layout, 'fields');
  assert.deepEqual(res.schema.period, { unit: 'month' });
});

test('dmNormalizeRecord coerces and validates every field kind', () => {
  const fields = [
    { key: 'day', label: 'Day', type: 'integer', required: true, min: 1, max: 14 },
    { key: 'week', label: 'Week', type: 'integer', auto: { kind: 'ceilDiv', source: 'day', value: 7 } },
    { key: 'isBonus', label: 'Bonus', type: 'boolean', auto: { kind: 'multipleOf', source: 'day', value: 7 } },
    { key: 'rate', label: 'Rate', type: 'amount', required: true },
    { key: 'startAt', label: 'Start', type: 'datetime', required: true },
    { key: 'tier', label: 'Tier', type: 'choice', optionSet: 'rarity_tiers', required: true },
    { key: 'tag', label: 'Tag', type: 'choice', optionSet: 'tags' },
    { key: 'rewards', label: 'Rewards', type: 'rewards', optionSet: 'reward_types', includeItemId: true, maxItems: 2 },
    { key: 'title', label: 'Title', type: 'name', required: true }
  ];
  const lists = {
    rarity_tiers: { id: 'rarity_tiers', idType: 'number', items: [] },
    tags: { id: 'tags', idType: 'text', items: [] },
    reward_types: {
      id: 'reward_types',
      idType: 'number',
      items: [
        { id: 0, name: 'Gold' },
        { id: 4, name: 'Skin', itemList: 'skin_items' }
      ]
    }
  };

  const validRes = dmNormalizeRecord(
    {
      day: '7',
      week: '',
      isBonus: '',
      rate: '1.5',
      startAt: '12/18/2026 08:00',
      tier: '2',
      tag: ' featured ',
      rewards: JSON.stringify([
        { reward: 0, amount: 100, itemId: 'ignored' },
        { reward: 4, amount: 1, itemId: 'SKN001' }
      ]),
      title: ' Day 7 '
    },
    fields,
    lists
  );
  assert.equal(validRes.valid, true);
  assert.deepEqual(validRes.record, {
    day: 7,
    week: 1,
    isBonus: true,
    rate: 1.5,
    startAt: '12/18/2026 08:00:00',
    tier: 2,
    tag: 'featured',
    rewards: [
      { reward: 0, amount: 100, itemId: '' },
      { reward: 4, amount: 1, itemId: 'SKN001' }
    ],
    title: 'Day 7'
  });

  const invalidRes = dmNormalizeRecord(
    {
      day: '20',
      week: '2.5',
      isBonus: 'TRUE',
      rate: '-5',
      startAt: 'bad-date',
      tier: 'abc',
      tag: '',
      rewards: [
        { reward: 4, amount: 1, itemId: '' },
        { reward: 0, amount: 0 },
        { reward: 0, amount: 10 },
        { reward: 0, amount: 20 }
      ],
      title: ''
    },
    fields,
    lists
  );
  assert.equal(invalidRes.valid, false);
  assert.ok(invalidRes.errors.some((e) => /Day must be <= 14/.test(e)));
  assert.ok(invalidRes.errors.some((e) => /Week must be an integer/.test(e)));
  assert.ok(invalidRes.errors.some((e) => /Rate must be a non-negative number/.test(e)));
  assert.ok(invalidRes.errors.some((e) => /Start has an invalid date\/time/.test(e)));
  assert.ok(invalidRes.errors.some((e) => /Tier must be a numeric choice ID/.test(e)));
  assert.ok(invalidRes.errors.some((e) => /Item selection is required for "Skin"/.test(e)));
  assert.ok(invalidRes.errors.some((e) => /Invalid reward or amount/.test(e)));
  assert.ok(invalidRes.errors.some((e) => /Title is required/.test(e)));

  // JSON parse error + includeItemId: false rejection
  const strictRewards = dmNormalizeRecord(
    { rewards: '{bad json' },
    [{ key: 'rewards', label: 'Rewards', type: 'rewards', optionSet: 'reward_types', includeItemId: false }],
    lists
  );
  assert.equal(strictRewards.valid, false);
  assert.match(strictRewards.errors[0], /invalid JSON/);

  const disabledItemId = dmNormalizeRecord(
    { rewards: [{ reward: 4, amount: 1, itemId: 'SKN001' }] },
    [{ key: 'rewards', label: 'Rewards', type: 'rewards', optionSet: 'reward_types', includeItemId: false }],
    lists
  );
  assert.equal(disabledItemId.valid, false);
  assert.match(disabledItemId.errors[0], /requires itemId, which is disabled/);
});

test('dmGetSchemaIssues detects required, minItems, duplicates, sequence gaps, and date ordering', () => {
  const schema = {
    fields: [
      { key: 'day', label: 'Day', type: 'integer', required: true, unique: true },
      { key: 'code', label: 'Code', type: 'id', required: true, unique: true },
      { key: 'rewards', label: 'Rewards', type: 'rewards', minItems: 1 }
    ],
    extras: [
      { key: 'startDate', label: 'Start Date', type: 'datetime' },
      { key: 'endDate', label: 'End Date', type: 'datetime', after: 'startDate' }
    ],
    shape: {
      keyField: 'day',
      sequence: { from: 1, to: 10 }
    }
  };

  const issues = dmGetSchemaIssues(
    schema,
    [
      { day: 1, code: 'A', rewards: [] },
      { day: 1, code: 'a', rewards: [{ reward: 0, amount: 10 }] },
      { day: 2, code: '', rewards: [{ reward: 0, amount: 5 }] }
    ],
    {
      startDate: '2026-12-20T00:00:00Z',
      endDate: '2026-12-19T00:00:00Z'
    }
  );

  assert.ok(issues.some((m) => /day=1: "Rewards" needs at least 1 item/.test(m)));
  assert.ok(issues.some((m) => /day=1: Duplicate "Day" value "1"/.test(m)));
  assert.ok(issues.some((m) => /day=1: Duplicate "Code" value "a"/.test(m)));
  assert.ok(issues.some((m) => /day=2: Missing required field "Code"/.test(m)));
  assert.ok(issues.some((m) => /Incomplete day sequence: missing 8 step\(s\) \(3, 4, 5, 6, 7, 8, \.\.\.\)/.test(m)));
  assert.ok(issues.some((m) => /"End Date" must be after "startDate"/.test(m)));
});

test('dmBuildDocument, dmMergePartialDocument, dmContentFingerprint, and dmFormatCompactJson work end-to-end', () => {
  const rowsSchema = {
    fields: [
      { key: 'day', label: 'Day', type: 'integer', required: true, unique: true },
      { key: 'resetAt', label: 'Reset', type: 'datetime', outputAs: 'unixSeconds' },
      { key: 'gold', label: 'Gold', type: 'integer' }
    ],
    extras: [
      { key: 'startDate', label: 'Start', type: 'datetime', place: 'doc', outputAs: 'timestamp' },
      { key: 'bonus', label: 'Bonus', type: 'integer', place: 'doc' }
    ],
    shape: { layout: 'rows', listKey: 'items', typeValue: 'login_bonus', keyField: 'day' }
  };

  const doc = dmBuildDocument({
    typeId: 'ignored_when_typeValue_set',
    schema: rowsSchema,
    records: [
      { _id: 2, day: 2, resetAt: '12/19/2026 08:00', gold: 200 },
      { _id: 1, day: 1, resetAt: '12/18/2026 08:00', gold: 100 }
    ],
    extrasValues: { startDate: '12/18/2026 08:00', bonus: '500' },
    meta: {
      schemaVersion: 4,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: Array.from({ length: 60 }, (_, i) => ({ date: `d${i}`, by: 'U' })),
      publishedBy: 'Rina'
    }
  });

  assert.equal(doc.schemaVersion, 4);
  assert.equal(doc.type, 'login_bonus');
  assert.equal(doc.updatedAt.length, DM_MAX_UPDATE_HISTORY);
  assert.equal(doc.startDate, '2026-12-18T00:00:00.000Z');
  assert.equal(doc.bonus, 500);
  assert.deepEqual(doc.items, [
    { day: 1, resetAt: Math.floor(Date.UTC(2026, 11, 18, 0, 0, 0) / 1000), gold: 100 },
    { day: 2, resetAt: Math.floor(Date.UTC(2026, 11, 19, 0, 0, 0) / 1000), gold: 200 }
  ]);

  // Fields layout with wrapAs and items-placed extra
  const fieldsSchema = {
    fields: [
      { key: 'day', label: 'Day', type: 'integer' },
      { key: 'gold', label: 'Gold', type: 'integer', wrapAs: 'amount' }
    ],
    extras: [{ key: 'label', label: 'Label', type: 'name', place: 'items' }],
    shape: { layout: 'fields', listKey: 'columns', typeValue: '', keyField: 'day' }
  };
  const fieldsDoc = dmBuildDocument({
    typeId: 'col_table',
    schema: fieldsSchema,
    records: [
      { day: 2, gold: 200 },
      { day: 1, gold: 100 }
    ],
    extrasValues: { label: 'Winter' }
  });
  assert.equal(fieldsDoc.type, 'col_table');
  assert.deepEqual(fieldsDoc.columns, {
    label: 'Winter',
    gold: [{ amount: 100 }, { amount: 200 }]
  });

  // Partial merge
  assert.throws(
    () => dmMergePartialDocument({ type: 'x', items: [] }, { shape: { layout: 'rows' }, fields: [] }, [], {}),
    /requires a Key Field/
  );
  const partialMerged = dmMergePartialDocument(
    doc,
    rowsSchema,
    [
      { day: 2, resetAt: '12/19/2026 08:00', gold: 999 },
      { day: 3, resetAt: '12/20/2026 08:00', gold: 300 }
    ],
    { schemaVersion: 5, createdAt: doc.createdAt, updatedAt: [], publishedBy: 'Budi' }
  );
  assert.equal(partialMerged.schemaVersion, 5);
  assert.equal(partialMerged.bonus, 500);
  assert.deepEqual(partialMerged.items.map((x) => [x.day, x.gold]), [
    [1, 100],
    [2, 999],
    [3, 300]
  ]);

  // Content fingerprint ignores envelope metadata
  const fpA = dmContentFingerprint(doc);
  const fpB = dmContentFingerprint({ ...doc, schemaVersion: 99, publishedBy: 'Other' });
  const fpC = dmContentFingerprint(partialMerged);
  assert.match(fpA, /^[0-9a-f]{8}$/);
  assert.equal(fpA, fpB);
  assert.notEqual(fpA, fpC);

  // Compact JSON formatter round-trips cleanly
  const compact = dmFormatCompactJson({
    emptyObj: {},
    emptyArr: [],
    nums: [1, 2, 3],
    items: doc.items,
    longObjArray: [{ text: 'x'.repeat(180) }]
  });
  assert.deepEqual(JSON.parse(compact), {
    emptyObj: {},
    emptyArr: [],
    nums: [1, 2, 3],
    items: doc.items,
    longObjArray: [{ text: 'x'.repeat(180) }]
  });
  assert.ok(compact.includes('"nums": [1,2,3]'));
});

test('regression: dmParseDatetimeToIso rejects calendar rollovers and invalid isoLocal bounds', () => {
  for (const invalid of [
    '02/30/2026 08:00',
    '02/29/2026 08:00',
    '04/31/2026 08:00',
    '2026-99-99T99:99:99',
    '2026-02-30T08:00',
    '2026-02-30T00:00:00Z'
  ]) {
    assert.equal(dmParseDatetimeToIso(invalid).valid, false, `Expected "${invalid}" to be invalid`);
  }

  assert.equal(dmParseDatetimeToIso('02/29/2024 08:00').valid, true);
  assert.equal(dmParseDatetimeToIso('2024-02-29T08:00').valid, true);
});

test('regression: dmNormalizeRecord rejects blank, null, boolean, or negative reward IDs while keeping 0 valid', () => {
  const fields = [{ key: 'rewards', label: 'Rewards', type: 'rewards', optionSet: 'reward_types' }];
  const lists = { reward_types: { id: 'reward_types', idType: 'number', items: [{ id: 0, name: 'Gold' }] } };

  for (const badEntry of [
    { reward: '', amount: 1 },
    { reward: '   ', amount: 1 },
    { reward: null, amount: 1 },
    { reward: false, amount: 1 },
    { reward: -1, amount: 1 }
  ]) {
    const res = dmNormalizeRecord({ rewards: [badEntry] }, fields, lists);
    assert.equal(res.valid, false);
    assert.match(res.errors[0], /Invalid reward or amount/);
  }

  const zeroReward = dmNormalizeRecord({ rewards: [{ reward: 0, amount: 50 }] }, fields, lists);
  assert.equal(zeroReward.valid, true);
  assert.deepEqual(zeroReward.record.rewards, [{ reward: 0, amount: 50, itemId: '' }]);
});

test('regression: dmGetSchemaIssues and dmNormalizeStructure avoid key=undefined and prototype collisions', () => {
  const structRes = dmNormalizeStructure({
    fields: [
      { key: 'toString', label: 'To String', type: 'id', required: true },
      { key: 'constructor', label: 'Ctor', type: 'name' }
    ],
    extras: [{ key: 'valueOf', label: 'Value Of', type: 'name' }]
  });
  assert.equal(structRes.ok, true);

  const schema = {
    fields: [{ key: 'code', label: 'Code', type: 'id', required: true, unique: true }],
    extras: [],
    shape: { keyField: 'code' }
  };
  const issues = dmGetSchemaIssues(schema, [
    { code: 'toString' },
    { code: undefined },
    { code: '' }
  ]);
  assert.deepEqual(issues, [
    'Row #2: Missing required field "Code".',
    'Row #3: Missing required field "Code".'
  ]);
});

test('regression: dmMergePartialDocument preserves unixSeconds extras and merges fields layout', () => {
  const fieldsSchema = {
    fields: [
      { key: 'day', label: 'Day', type: 'integer', required: true, unique: true },
      { key: 'gold', label: 'Gold', type: 'integer', wrapAs: 'amount' }
    ],
    extras: [
      { key: 'startUnix', label: 'Start Unix', type: 'datetime', place: 'doc', outputAs: 'unixSeconds' },
      { key: 'endUnix', label: 'End Unix', type: 'datetime', place: 'items', outputAs: 'unixSeconds' }
    ],
    shape: {
      layout: 'fields',
      listKey: 'columns',
      typeValue: 'login_fields',
      keyField: 'day',
      sequence: { from: 1, to: 3 }
    }
  };

  const initialDoc = dmBuildDocument({
    typeId: 'login_fields',
    schema: fieldsSchema,
    records: [
      { day: 1, gold: 100 },
      { day: 2, gold: 200 },
      { day: 3, gold: 300 }
    ],
    extrasValues: {
      startUnix: '2026-12-18T00:00:00Z',
      endUnix: '2026-12-20T00:00:00Z'
    },
    meta: { schemaVersion: 1, createdAt: '2026-12-01T00:00:00Z', updatedAt: [], publishedBy: 'Rina' }
  });

  const merged = dmMergePartialDocument(
    initialDoc,
    fieldsSchema,
    [{ day: 2, gold: 999 }],
    { schemaVersion: 2, createdAt: initialDoc.createdAt, updatedAt: [], publishedBy: 'Budi' }
  );

  assert.equal(merged.startUnix, initialDoc.startUnix);
  assert.equal(merged.columns.endUnix, initialDoc.columns.endUnix);
  assert.deepEqual(merged.columns.gold, [{ amount: 100 }, { amount: 999 }, { amount: 300 }]);

  assert.throws(
    () => dmMergePartialDocument(
      initialDoc,
      { ...fieldsSchema, shape: { layout: 'fields', listKey: 'columns', keyField: 'day' } },
      [{ day: 2, gold: 999 }],
      {}
    ),
    /requires a numeric sequence/
  );
});

test('regression: dmMergePartialDocument aligns reversed selectedRecords in fields layout', () => {
  const fieldsSchema = {
    fields: [
      { key: 'day', label: 'Day', type: 'integer', required: true, unique: true },
      { key: 'gold', label: 'Gold', type: 'integer', wrapAs: 'amount' }
    ],
    extras: [],
    shape: {
      layout: 'fields',
      listKey: 'columns',
      typeValue: 'login_fields',
      keyField: 'day',
      sequence: { from: 1, to: 3 }
    }
  };

  const initialDoc = dmBuildDocument({
    typeId: 'login_fields',
    schema: fieldsSchema,
    records: [
      { day: 1, gold: 100 },
      { day: 2, gold: 200 },
      { day: 3, gold: 300 }
    ],
    meta: { schemaVersion: 1, createdAt: '2026-12-01T00:00:00Z', updatedAt: [], publishedBy: 'Rina' }
  });

  const merged = dmMergePartialDocument(
    initialDoc,
    fieldsSchema,
    [
      { day: 3, gold: 333 },
      { day: 1, gold: 111 }
    ],
    { schemaVersion: 2, createdAt: initialDoc.createdAt, updatedAt: [], publishedBy: 'Budi' }
  );

  assert.deepEqual(merged.columns.gold, [{ amount: 111 }, { amount: 200 }, { amount: 333 }]);
});
