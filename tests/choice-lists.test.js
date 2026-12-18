'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DM_MAX_LISTS,
  DM_MAX_LIST_ITEMS,
  DM_MAX_LIST_PROPS,
  DM_TEXT_ID_PATTERN,
  dmNormalizeListConfig,
  dmNormalizeChoiceList,
  dmBuildChoiceListDocument,
  dmFindListUsages,
  dmFormatRewardsReadable
} = require('../apps/data-manager/core/choice-lists');

test('exports expected list limits and text ID pattern', () => {
  assert.equal(DM_MAX_LISTS, 30);
  assert.equal(DM_MAX_LIST_ITEMS, 200);
  assert.equal(DM_MAX_LIST_PROPS, 8);
  assert.match('SKN_001-a', DM_TEXT_ID_PATTERN);
  assert.doesNotMatch('bad id', DM_TEXT_ID_PATTERN);
});

test('dmNormalizeListConfig validates idKey, nameKey, prop limits, conflicts, and choice references', () => {
  assert.deepEqual(dmNormalizeListConfig(null, 'skins'), {
    ok: true,
    config: { idKey: 'id', nameKey: 'name', sendActive: true, props: [] },
    error: ''
  });

  assert.equal(dmNormalizeListConfig({ idKey: 'active' }, 'skins').ok, false);
  assert.equal(dmNormalizeListConfig({ idKey: '1bad' }, 'skins').ok, false);
  assert.equal(dmNormalizeListConfig({ idKey: 'code', nameKey: 'code' }, 'skins').ok, false);
  assert.equal(dmNormalizeListConfig({ nameKey: 'itemList' }, 'skins').ok, false);

  const tooManyProps = Array.from({ length: DM_MAX_LIST_PROPS + 1 }, (_, i) => ({
    key: `p${i}`,
    label: `Prop ${i}`,
    type: 'text'
  }));
  assert.equal(dmNormalizeListConfig({ props: tooManyProps }, 'skins').ok, false);

  assert.equal(dmNormalizeListConfig({ props: [{ key: 'p1', label: '' }] }, 'skins').ok, false);
  assert.equal(dmNormalizeListConfig({ props: [{ key: 'ID', label: 'Dup' }] }, 'skins').ok, false);

  // Choice prop rules
  assert.equal(
    dmNormalizeListConfig({ props: [{ key: 'rarity', label: 'Rarity', type: 'choice', optionSet: '' }] }, 'skins').ok,
    false
  );
  assert.equal(
    dmNormalizeListConfig({ props: [{ key: 'rarity', label: 'Rarity', type: 'choice', optionSet: 'skins' }] }, 'skins').ok,
    false
  );

  const allListsMap = { rarity_tiers: { id: 'rarity_tiers', idType: 'number' } };
  assert.equal(
    dmNormalizeListConfig(
      { props: [{ key: 'rarity', label: 'Rarity', type: 'choice', optionSet: 'missing' }] },
      'skins',
      allListsMap
    ).ok,
    false
  );

  const valid = dmNormalizeListConfig(
    {
      idKey: 'skinId',
      nameKey: 'skinName',
      sendActive: false,
      props: [
        { key: 'rarity', label: 'Rarity', type: 'choice', optionSet: 'rarity_tiers' },
        { key: 'power', label: 'Power', type: 'integer' },
        { key: 'tag', label: 'Tag', type: 'unknown_type' }
      ]
    },
    'skins',
    allListsMap
  );
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.config, {
    idKey: 'skinId',
    nameKey: 'skinName',
    sendActive: false,
    props: [
      { key: 'rarity', label: 'Rarity', type: 'choice', optionSet: 'rarity_tiers' },
      { key: 'power', label: 'Power', type: 'integer' },
      { key: 'tag', label: 'Tag', type: 'text' }
    ]
  });
});

test('dmNormalizeChoiceList validates list IDs, items, itemList, and custom property values', () => {
  assert.equal(dmNormalizeChoiceList({ id: '1bad', name: 'X' }).ok, false);
  assert.equal(dmNormalizeChoiceList({ id: 'good_id', name: '   ' }).ok, false);

  const tooManyItems = Array.from({ length: DM_MAX_LIST_ITEMS + 1 }, (_, i) => ({
    id: i,
    name: `Item ${i}`
  }));
  assert.equal(dmNormalizeChoiceList({ id: 'many', name: 'Many', items: tooManyItems }).ok, false);

  assert.equal(
    dmNormalizeChoiceList({ id: 'test', name: 'Test', items: [{ id: 0, name: '' }] }).ok,
    false
  );
  assert.equal(
    dmNormalizeChoiceList({
      id: 'test',
      name: 'Test',
      items: [{ id: 0, name: 'Gold' }, { id: 1, name: 'gold' }]
    }).ok,
    false
  );
  assert.equal(
    dmNormalizeChoiceList({ id: 'test', name: 'Test', idType: 'number', items: [{ id: -1, name: 'Bad' }] }).ok,
    false
  );
  assert.equal(
    dmNormalizeChoiceList({ id: 'test', name: 'Test', idType: 'text', items: [{ id: 'bad id', name: 'Bad' }] }).ok,
    false
  );
  assert.equal(
    dmNormalizeChoiceList({
      id: 'test',
      name: 'Test',
      idType: 'text',
      items: [{ id: 'A1', name: 'One' }, { id: 'a1', name: 'Two' }]
    }).ok,
    false
  );
  assert.equal(
    dmNormalizeChoiceList({
      id: 'test',
      name: 'Test',
      idType: 'text',
      items: [{ id: 'A1', name: 'One', itemList: 'sub' }]
    }).ok,
    false
  );

  const allListsMap = {
    rarity_tiers: { id: 'rarity_tiers', idType: 'number' },
    tags: { id: 'tags', idType: 'text' }
  };
  const normalized = dmNormalizeChoiceList(
    {
      id: ' SKIN_ITEMS ',
      name: ' Skin Items ',
      idType: 'text',
      config: {
        idKey: 'skinId',
        nameKey: 'skinName',
        sendActive: true,
        props: [
          { key: 'rarity', label: 'Rarity', type: 'choice', optionSet: 'rarity_tiers' },
          { key: 'tag', label: 'Tag', type: 'choice', optionSet: 'tags' },
          { key: 'score', label: 'Score', type: 'integer' },
          { key: 'note', label: 'Note', type: 'text' }
        ]
      },
      items: [
        {
          id: 'SKN001',
          name: 'Solar Pilot',
          active: false,
          props: { rarity: '2', tag: ' limited ', score: '15.5', note: '' }
        }
      ],
      updatedAt: '2026-12-18T00:00:00Z',
      docVersion: '4',
      publishedHash: 'abcd1234'
    },
    allListsMap
  );

  assert.equal(normalized.ok, true);
  assert.deepEqual(normalized.list, {
    id: 'skin_items',
    name: 'Skin Items',
    idType: 'text',
    config: {
      idKey: 'skinId',
      nameKey: 'skinName',
      sendActive: true,
      props: [
        { key: 'rarity', label: 'Rarity', type: 'choice', optionSet: 'rarity_tiers' },
        { key: 'tag', label: 'Tag', type: 'choice', optionSet: 'tags' },
        { key: 'score', label: 'Score', type: 'integer' },
        { key: 'note', label: 'Note', type: 'text' }
      ]
    },
    items: [
      {
        id: 'SKN001',
        name: 'Solar Pilot',
        active: false,
        props: { rarity: 2, tag: 'limited', score: null, note: null }
      }
    ],
    updatedAt: '2026-12-18T00:00:00Z',
    docVersion: 4,
    publishedHash: 'abcd1234'
  });
});

test('dmBuildChoiceListDocument compiles envelope, custom keys, and sendActive filtering', () => {
  const list = {
    id: 'skin_items',
    config: {
      idKey: 'skinId',
      nameKey: 'skinName',
      sendActive: false,
      props: [
        { key: 'rarity', label: 'Rarity', type: 'choice', optionSet: 'rarity_tiers' },
        { key: 'missingProp', label: 'Missing', type: 'text' }
      ]
    },
    items: [
      { id: 'SKN001', name: 'Solar Pilot', active: true, props: { rarity: 2 } },
      { id: 'SKN002', name: 'Archived', active: false, props: { rarity: 1 } }
    ]
  };

  const docFiltered = dmBuildChoiceListDocument(list, {
    schemaVersion: 2,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: [{ date: '2026-12-10T00:00:00Z', by: 'Rina' }],
    publishedBy: 'Rina'
  });
  assert.deepEqual(docFiltered, {
    schemaVersion: 2,
    type: 'skin_items',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: [{ date: '2026-12-10T00:00:00Z', by: 'Rina' }],
    publishedBy: 'Rina',
    items: [{ skinId: 'SKN001', skinName: 'Solar Pilot', rarity: 2, missingProp: null }]
  });

  const rewardList = {
    id: 'reward_types',
    config: { idKey: 'id', nameKey: 'name', sendActive: true, props: [] },
    items: [{ id: 4, name: 'Skin', active: true, itemList: 'skin_items' }]
  };
  const docWithActive = dmBuildChoiceListDocument(rewardList);
  assert.equal(docWithActive.schemaVersion, 1);
  assert.equal(docWithActive.createdAt, '(assigned on first publish)');
  assert.deepEqual(docWithActive.items, [{ id: 4, name: 'Skin', active: true, itemList: 'skin_items' }]);
});

test('dmFindListUsages finds direct choice, rewards, itemList, and cross-list references', () => {
  const allLists = [
    {
      id: 'reward_types',
      config: { props: [] },
      items: [
        { id: 0, name: 'Gold' },
        { id: 4, name: 'Skin', itemList: 'skin_items' }
      ]
    },
    {
      id: 'rarity_tiers',
      config: { props: [] },
      items: [{ id: 1, name: 'Common' }, { id: 2, name: 'Rare' }]
    },
    {
      id: 'skin_items',
      config: { props: [{ key: 'rarity', label: 'Rarity', type: 'choice', optionSet: 'rarity_tiers' }] },
      items: [{ id: 'SKN001', name: 'Solar Pilot', props: { rarity: 2 } }]
    }
  ];

  const allTypes = [
    {
      id: 'login_bonus',
      schema: {
        fields: [
          { key: 'rewards', type: 'rewards', optionSet: 'reward_types' },
          { key: 'tier', type: 'choice', optionSet: 'rarity_tiers' }
        ]
      }
    }
  ];

  const allRecordsByType = {
    login_bonus: [
      {
        tier: 1,
        rewards: [
          { reward: 0, amount: 100, itemId: '' },
          { reward: 4, amount: 1, itemId: 'SKN001' }
        ]
      }
    ]
  };

  const skinUsage = dmFindListUsages('skin_items', allTypes, allRecordsByType, allLists);
  assert.deepEqual(skinUsage.usedByTypes, ['login_bonus']);
  assert.deepEqual(skinUsage.usedByLists, ['reward_types']);
  assert.deepEqual(Array.from(skinUsage.usedItemIds), ['SKN001']);

  const rarityUsage = dmFindListUsages('rarity_tiers', allTypes, allRecordsByType, allLists);
  assert.deepEqual(rarityUsage.usedByTypes, ['login_bonus']);
  assert.deepEqual(rarityUsage.usedByLists, ['skin_items']);
  assert.deepEqual(Array.from(rarityUsage.usedItemIds).sort(), ['1', '2']);
});

test('dmFormatRewardsReadable formats known, unknown, and sub-item rewards', () => {
  assert.equal(dmFormatRewardsReadable([], null), '');
  assert.equal(dmFormatRewardsReadable(null, null), '');

  const rewardList = {
    id: 'reward_types',
    items: [
      { id: 0, name: 'Gold' },
      { id: 4, name: 'Skin', itemList: 'skin_items' }
    ]
  };
  const allListsMap = {
    skin_items: {
      id: 'skin_items',
      items: [{ id: 'SKN001', name: 'Solar Pilot' }]
    }
  };

  const text = dmFormatRewardsReadable(
    [
      { reward: 0, amount: 250 },
      { reward: 4, amount: 1, itemId: 'SKN001' },
      { reward: 4, amount: 1, itemId: 'SKN999' },
      { reward: 99, amount: 3, itemId: 'RAW' }
    ],
    rewardList,
    allListsMap
  );
  assert.equal(text, 'Gold x250, Skin x1 (Solar Pilot), Skin x1 (SKN999), #99 x3 (RAW)');
});

test('regression: dmFindListUsages scans every rewards field and dmBuildChoiceListDocument handles undefined sendActive', () => {
  const allLists = [
    { id: 'currency_rewards', config: { props: [] }, items: [{ id: 0, name: 'Gold' }] },
    { id: 'cosmetic_rewards', config: { props: [] }, items: [{ id: 1, name: 'Skin', itemList: 'skin_items' }] },
    { id: 'skin_items', config: { props: [] }, items: [{ id: 'SKN001', name: 'Solar Pilot' }] }
  ];
  const allTypes = [
    {
      id: 'bundle_offer',
      schema: {
        fields: [
          { key: 'baseRewards', type: 'rewards', optionSet: 'currency_rewards' },
          { key: 'bonusRewards', type: 'rewards', optionSet: 'cosmetic_rewards' }
        ]
      }
    }
  ];
  const records = {
    bundle_offer: [
      {
        baseRewards: [{ reward: 0, amount: 500 }],
        bonusRewards: [{ reward: 1, amount: 1, itemId: 'SKN001' }]
      }
    ]
  };

  const usage = dmFindListUsages('skin_items', allTypes, records, allLists);
  assert.deepEqual(usage.usedByTypes, ['bundle_offer']);
  assert.deepEqual(usage.usedByLists, ['cosmetic_rewards']);
  assert.deepEqual(Array.from(usage.usedItemIds), ['SKN001']);

  const doc = dmBuildChoiceListDocument({
    id: 'skin_items',
    config: { idKey: 'id', nameKey: 'name', props: [] },
    items: [
      { id: 'SKN001', name: 'Active', active: true },
      { id: 'SKN002', name: 'Inactive', active: false }
    ]
  });
  assert.deepEqual(doc.items, [
    { id: 'SKN001', name: 'Active', active: true },
    { id: 'SKN002', name: 'Inactive', active: false }
  ]);
});

test('regression: choice-lists checks case-insensitive reserved keys and avoids Object.prototype collisions', () => {
  assert.equal(dmNormalizeListConfig({ idKey: 'Active' }, 'skins').ok, false);
  assert.equal(dmNormalizeListConfig({ nameKey: 'ItemList' }, 'skins').ok, false);
  assert.equal(dmNormalizeListConfig({ idKey: 'id', nameKey: 'ID' }, 'skins').ok, false);

  const listsMap = { rarity_tiers: { id: 'rarity_tiers', idType: 'number' } };
  assert.equal(
    dmNormalizeListConfig(
      { props: [{ key: 'ref', label: 'Ref', type: 'choice', optionSet: 'toString' }] },
      'skins',
      listsMap
    ).ok,
    false
  );

  const protoSafe = dmNormalizeChoiceList({
    id: 'proto_safe',
    name: 'Proto Safe',
    idType: 'text',
    config: { props: [{ key: 'toString', label: 'Str', type: 'text' }] },
    items: [
      { id: 'toString', name: 'constructor', props: { toString: 'ok' } }
    ]
  });
  assert.equal(protoSafe.ok, true);
  assert.equal(protoSafe.list.items[0].id, 'toString');
});
