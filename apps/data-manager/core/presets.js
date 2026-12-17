/**
 * @fileoverview 100% fictional Northstar Indie Works starter presets & default Choice Lists.
 * Matches dummy-schemas/data-manager/ definitions with zero internal production references.
 */

const DM_DEFAULT_LISTS = [
  {
    id: 'reward_types',
    name: 'Reward Types',
    idType: 'number',
    config: { idKey: 'id', nameKey: 'name', sendActive: true, props: [] },
    items: [
      { id: 0, name: 'Gold', active: true },
      { id: 1, name: 'Gems', active: true },
      { id: 2, name: 'Energy', active: true },
      { id: 3, name: 'Boost', active: true },
      { id: 4, name: 'Skin', active: true, itemList: 'skin_items' },
      { id: 5, name: 'Badge', active: true, itemList: 'badge_items' }
    ]
  },
  {
    id: 'rarity_tiers',
    name: 'Rarity Tiers',
    idType: 'number',
    config: { idKey: 'id', nameKey: 'name', sendActive: true, props: [] },
    items: [
      { id: 1, name: 'Common', active: true },
      { id: 2, name: 'Rare', active: true },
      { id: 3, name: 'Epic', active: true },
      { id: 4, name: 'Legendary', active: true }
    ]
  },
  {
    id: 'skin_items',
    name: 'Skin Items',
    idType: 'text',
    config: {
      idKey: 'skinId',
      nameKey: 'skinName',
      sendActive: true,
      props: [{ key: 'rarity', label: 'Rarity', type: 'choice', optionSet: 'rarity_tiers' }]
    },
    items: [
      { id: 'SKN001', name: 'Solar Pilot', active: true, props: { rarity: 2 } },
      { id: 'SKN002', name: 'Nebula Scout', active: true, props: { rarity: 3 } },
      { id: 'SKN003', name: 'Void Striker', active: true, props: { rarity: 4 } }
    ]
  },
  {
    id: 'badge_items',
    name: 'Badge Items',
    idType: 'text',
    config: { idKey: 'id', nameKey: 'name', sendActive: true, props: [] },
    items: [
      { id: 'BDG001', name: 'First Orbit', active: true },
      { id: 'BDG002', name: 'Star Voyager', active: true }
    ]
  },
  {
    id: 'mission_types',
    name: 'Mission Types',
    idType: 'number',
    config: { idKey: 'id', nameKey: 'name', sendActive: true, props: [] },
    items: [
      { id: 1, name: 'Clear Stages', active: true },
      { id: 2, name: 'Use Boosts', active: true },
      { id: 3, name: 'Collect Gold', active: true },
      { id: 4, name: 'Zero-Mistake Run', active: true }
    ]
  },
  {
    id: 'mission_categories',
    name: 'Mission Categories',
    idType: 'number',
    config: { idKey: 'id', nameKey: 'name', sendActive: true, props: [] },
    items: [
      { id: 1, name: 'Core Loop', active: true },
      { id: 2, name: 'Mastery', active: true },
      { id: 3, name: 'Economy', active: true }
    ]
  },
  {
    id: 'mission_tiers',
    name: 'Mission Tiers',
    idType: 'number',
    config: { idKey: 'id', nameKey: 'name', sendActive: true, props: [] },
    items: [
      { id: 1, name: 'Easy', active: true },
      { id: 2, name: 'Medium', active: true },
      { id: 3, name: 'Hard', active: true }
    ]
  }
];

const DM_STARTER_PRESETS = {
  login_bonus: {
    id: 'login_bonus',
    name: 'Login Bonus',
    description: '14-day recurring login reward cycle with Week and Bonus auto-rules.',
    schema: {
      fields: [
        { col: 4, key: 'day', label: 'Day', type: 'integer', required: true, unique: true, min: 1, max: 14 },
        { col: 5, key: 'week', label: 'Week', type: 'integer', required: true, min: 1, auto: { kind: 'ceilDiv', source: 'day', value: 7 } },
        { col: 6, key: 'isBonus', label: 'Bonus Day', type: 'boolean', auto: { kind: 'multipleOf', source: 'day', value: 7 } },
        { col: 7, key: 'rewards', label: 'Rewards', type: 'rewards', optionSet: 'reward_types', includeItemId: true, minItems: 1, maxItems: 4 }
      ],
      extras: [],
      shape: { layout: 'rows', listKey: 'items', typeValue: 'login_bonus', keyField: 'day', sequence: { from: 1, to: 14 } }
    },
    seedRecords: () => [
      { day: 1, week: 1, isBonus: false, rewards: [{ reward: 0, amount: 100, itemId: '' }] },
      { day: 2, week: 1, isBonus: false, rewards: [{ reward: 2, amount: 15, itemId: '' }] },
      { day: 3, week: 1, isBonus: false, rewards: [{ reward: 0, amount: 150, itemId: '' }] },
      { day: 4, week: 1, isBonus: false, rewards: [{ reward: 3, amount: 2, itemId: '' }] },
      { day: 5, week: 1, isBonus: false, rewards: [{ reward: 1, amount: 10, itemId: '' }] },
      { day: 6, week: 1, isBonus: false, rewards: [{ reward: 0, amount: 250, itemId: '' }] },
      { day: 7, week: 1, isBonus: true, rewards: [{ reward: 1, amount: 25, itemId: '' }, { reward: 5, amount: 1, itemId: 'BDG001' }] },
      { day: 8, week: 2, isBonus: false, rewards: [{ reward: 0, amount: 200, itemId: '' }] },
      { day: 9, week: 2, isBonus: false, rewards: [{ reward: 2, amount: 25, itemId: '' }] },
      { day: 10, week: 2, isBonus: false, rewards: [{ reward: 3, amount: 3, itemId: '' }] },
      { day: 11, week: 2, isBonus: false, rewards: [{ reward: 0, amount: 300, itemId: '' }] },
      { day: 12, week: 2, isBonus: false, rewards: [{ reward: 1, amount: 20, itemId: '' }] },
      { day: 13, week: 2, isBonus: false, rewards: [{ reward: 3, amount: 5, itemId: '' }] },
      { day: 14, week: 2, isBonus: true, rewards: [{ reward: 1, amount: 50, itemId: '' }, { reward: 4, amount: 1, itemId: 'SKN001' }] }
    ]
  },

  season_track: {
    id: 'season_track',
    name: 'Season Track',
    description: '10-tier Free & Pass progression track with purchase bonus extra.',
    schema: {
      fields: [
        { col: 4, key: 'tier', label: 'Tier', type: 'integer', required: true, unique: true, min: 1, max: 10 },
        { col: 5, key: 'freeRewards', label: 'Free Rewards', type: 'rewards', optionSet: 'reward_types', includeItemId: true, minItems: 1, maxItems: 3 },
        { col: 6, key: 'passRewards', label: 'Pass Rewards', type: 'rewards', optionSet: 'reward_types', includeItemId: true, minItems: 1, maxItems: 3 }
      ],
      extras: [
        { key: 'startDate', label: 'Start Date', type: 'datetime', place: 'doc', outputAs: 'timestamp' },
        { key: 'endDate', label: 'End Date', type: 'datetime', place: 'doc', outputAs: 'timestamp', after: 'startDate' },
        { key: 'purchaseBonus', label: 'Purchase Bonus Gems', type: 'integer', place: 'doc', defaultValue: 500 }
      ],
      shape: { layout: 'rows', listKey: 'tiers', typeValue: 'season_track', keyField: 'tier', sequence: { from: 1, to: 10 } }
    },
    seedRecords: () => Array.from({ length: 10 }, (_, idx) => {
      const tier = idx + 1;
      return {
        tier,
        freeRewards: [{ reward: 0, amount: tier * 100, itemId: '' }],
        passRewards: tier === 10
          ? [{ reward: 4, amount: 1, itemId: 'SKN002' }, { reward: 1, amount: 100, itemId: '' }]
          : [{ reward: 1, amount: tier * 15, itemId: '' }]
      };
    })
  },

  daily_missions: {
    id: 'daily_missions',
    name: 'Daily Missions (Automated)',
    description: 'Mission pool configured for daily 5-mission automated scheduling.',
    schema: {
      fields: [
        { col: 4, key: 'id', label: 'Mission ID', type: 'id', required: true, unique: true },
        { col: 5, key: 'missionType', label: 'Mission Type', type: 'choice', optionSet: 'mission_types', required: true },
        { col: 6, key: 'category', label: 'Category', type: 'choice', optionSet: 'mission_categories', required: true },
        { col: 7, key: 'difficulty', label: 'Difficulty', type: 'choice', optionSet: 'mission_tiers', required: true },
        { col: 8, key: 'active', label: 'Active', type: 'boolean' }
      ],
      extras: [],
      shape: { layout: 'rows', listKey: 'items', typeValue: 'daily_missions' },
      automation: { kind: 'quest_set', enabled: true }
    },
    seedRecords: () => [
      { id: 'M01', missionType: 1, category: 1, difficulty: 1, active: true },
      { id: 'M02', missionType: 2, category: 1, difficulty: 1, active: true },
      { id: 'M03', missionType: 3, category: 3, difficulty: 1, active: true },
      { id: 'M04', missionType: 1, category: 2, difficulty: 2, active: true },
      { id: 'M05', missionType: 4, category: 2, difficulty: 2, active: true },
      { id: 'M06', missionType: 3, category: 3, difficulty: 2, active: true },
      { id: 'M07', missionType: 4, category: 2, difficulty: 3, active: true },
      { id: 'M08', missionType: 2, category: 2, difficulty: 3, active: true }
    ]
  }
};

/**
 * Returns lightweight metadata for the New Data Type starter picker.
 * @returns {Array<{ id: string, name: string, description: string }>}
 */
function dmGetStarterCatalog() {
  return Object.keys(DM_STARTER_PRESETS).map((key) => ({
    id: DM_STARTER_PRESETS[key].id,
    name: DM_STARTER_PRESETS[key].name,
    description: DM_STARTER_PRESETS[key].description
  }));
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DM_DEFAULT_LISTS,
    DM_STARTER_PRESETS,
    dmGetStarterCatalog
  };
}
