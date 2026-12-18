/**
 * @fileoverview Pure Choice List management, custom property validation, and referential integrity checks.
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

const DM_MAX_LISTS = 30;
const DM_MAX_LIST_ITEMS = 200;
const DM_MAX_LIST_PROPS = 8;
const DM_TEXT_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;
const DM_RESERVED_ITEM_KEYS = ['active', 'itemList'];

/**
 * @typedef {Object} DmListPropDef
 * @property {string} key
 * @property {string} label
 * @property {'choice'|'integer'|'text'} type
 * @property {string} [optionSet]
 */

/**
 * @typedef {Object} DmListConfig
 * @property {string} idKey
 * @property {string} nameKey
 * @property {boolean} sendActive
 * @property {DmListPropDef[]} props
 */

/**
 * @typedef {Object} DmChoiceItem
 * @property {number|string} id
 * @property {string} name
 * @property {boolean} active
 * @property {string} [itemList]
 * @property {Object<string, *>} [props]
 */

/**
 * @typedef {Object} DmChoiceList
 * @property {string} id
 * @property {string} name
 * @property {'number'|'text'} idType
 * @property {DmListConfig} config
 * @property {DmChoiceItem[]} items
 * @property {string} [updatedAt]
 * @property {number} [docVersion]
 * @property {string} [publishedHash]
 */

function dmListClean_(val) {
  return val === null || val === undefined ? '' : String(val).trim();
}

/**
 * Normalizes custom property configuration on a Choice List.
 * @param {Object|null|undefined} rawConfig
 * @param {string} listId
 * @param {Object<string, DmChoiceList>} [allListsMap={}]
 * @returns {{ ok: boolean, config: DmListConfig|null, error: string }}
 */
function dmNormalizeListConfig(rawConfig, listId, allListsMap = {}) {
  const cfg = rawConfig || {};
  const idKey = dmListClean_(cfg.idKey) || 'id';
  const nameKey = dmListClean_(cfg.nameKey) || 'name';
  const keyPat = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
  const reservedLower = DM_RESERVED_ITEM_KEYS.map((k) => k.toLowerCase());

  if (!keyPat.test(idKey) || reservedLower.indexOf(idKey.toLowerCase()) >= 0) {
    return { ok: false, config: null, error: `Invalid idKey "${idKey}".` };
  }
  if (
    !keyPat.test(nameKey) ||
    reservedLower.indexOf(nameKey.toLowerCase()) >= 0 ||
    nameKey.toLowerCase() === idKey.toLowerCase()
  ) {
    return { ok: false, config: null, error: `Invalid or duplicate nameKey "${nameKey}".` };
  }

  const rawProps = Array.isArray(cfg.props) ? cfg.props : [];
  if (rawProps.length > DM_MAX_LIST_PROPS) {
    return { ok: false, config: null, error: `Maximum ${DM_MAX_LIST_PROPS} custom properties allowed.` };
  }

  const seenPropKeys = Object.assign(Object.create(null), {
    [idKey.toLowerCase()]: true,
    [nameKey.toLowerCase()]: true,
    active: true,
    itemlist: true
  });
  const props = [];

  for (let i = 0; i < rawProps.length; i++) {
    const p = rawProps[i] || {};
    const label = dmListClean_(p.label);
    const key = dmListClean_(p.key);
    const type = p.type === 'choice' || p.type === 'integer' ? p.type : 'text';

    if (!label || !keyPat.test(key)) {
      return { ok: false, config: null, error: `Property #${i + 1}: Invalid label or key.` };
    }
    if (seenPropKeys[key.toLowerCase()]) {
      return { ok: false, config: null, error: `Property key "${key}" conflicts with another key.` };
    }
    seenPropKeys[key.toLowerCase()] = true;

    const cleanProp = { key, label, type };
    if (type === 'choice') {
      const ref = dmListClean_(p.optionSet);
      if (!ref || ref === listId) {
        return { ok: false, config: null, error: `Property "${label}" cannot reference its own list or be empty.` };
      }
      if (Object.keys(allListsMap).length > 0 && !Object.prototype.hasOwnProperty.call(allListsMap, ref)) {
        return { ok: false, config: null, error: `Referenced Choice List "${ref}" does not exist.` };
      }
      cleanProp.optionSet = ref;
    }

    props.push(cleanProp);
  }

  return {
    ok: true,
    config: {
      idKey,
      nameKey,
      sendActive: cfg.sendActive !== false,
      props
    },
    error: ''
  };
}

/**
 * Validates and normalizes a complete Choice List payload.
 * @param {Object} rawList
 * @param {Object<string, DmChoiceList>} [allListsMap={}]
 * @returns {{ ok: boolean, list: DmChoiceList|null, error: string }}
 */
function dmNormalizeChoiceList(rawList, allListsMap = {}) {
  const src = rawList || {};
  const id = dmListClean_(src.id).toLowerCase();
  const name = dmListClean_(src.name);
  const idType = src.idType === 'text' ? 'text' : 'number';

  if (!/^[a-z][a-z0-9_]{0,39}$/.test(id)) {
    return { ok: false, list: null, error: `Invalid List ID "${id}".` };
  }
  if (!name) {
    return { ok: false, list: null, error: 'List name is required.' };
  }

  const cfgRes = dmNormalizeListConfig(src.config, id, allListsMap);
  if (!cfgRes.ok) return { ok: false, list: null, error: cfgRes.error };

  const rawItems = Array.isArray(src.items) ? src.items : [];
  if (rawItems.length > DM_MAX_LIST_ITEMS) {
    return { ok: false, list: null, error: `Maximum ${DM_MAX_LIST_ITEMS} items allowed per list.` };
  }

  const seenIds = Object.create(null);
  const seenNames = Object.create(null);
  const items = [];

  for (let i = 0; i < rawItems.length; i++) {
    const it = rawItems[i] || {};
    const itemName = dmListClean_(it.name);
    if (!itemName) {
      return { ok: false, list: null, error: `Item #${i + 1}: Name is required.` };
    }
    if (seenNames[itemName.toLowerCase()]) {
      return { ok: false, list: null, error: `Duplicate item name "${itemName}".` };
    }
    seenNames[itemName.toLowerCase()] = true;

    let itemId;
    if (idType === 'number') {
      itemId = Number(it.id);
      if (!Number.isInteger(itemId) || itemId < 0) {
        return { ok: false, list: null, error: `Item "${itemName}": Numeric ID must be a non-negative integer.` };
      }
    } else {
      itemId = dmListClean_(it.id);
      if (!DM_TEXT_ID_PATTERN.test(itemId)) {
        return { ok: false, list: null, error: `Item "${itemName}": Invalid text ID "${itemId}".` };
      }
    }

    const idKey = String(itemId).toLowerCase();
    if (seenIds[idKey]) {
      return { ok: false, list: null, error: `Duplicate item ID "${itemId}".` };
    }
    seenIds[idKey] = true;

    const cleanItem = {
      id: itemId,
      name: itemName,
      active: it.active !== false
    };

    const itemList = dmListClean_(it.itemList);
    if (itemList) {
      if (idType !== 'number') {
        return { ok: false, list: null, error: `Item "${itemName}": itemList is only supported on numeric Choice Lists.` };
      }
      cleanItem.itemList = itemList;
    }

    if (cfgRes.config.props.length > 0) {
      const rawProps = it.props || {};
      const props = {};
      cfgRes.config.props.forEach((p) => {
        const rawVal = rawProps[p.key];
        if (rawVal === '' || rawVal === null || rawVal === undefined) {
          props[p.key] = null;
        } else if (p.type === 'integer') {
          const num = Number(rawVal);
          props[p.key] = Number.isInteger(num) ? num : null;
        } else if (p.type === 'choice') {
          const targetList = allListsMap[p.optionSet];
          if (targetList && targetList.idType === 'number') {
            const num = Number(rawVal);
            props[p.key] = Number.isFinite(num) ? num : null;
          } else {
            props[p.key] = dmListClean_(rawVal) || null;
          }
        } else {
          props[p.key] = dmListClean_(rawVal) || null;
        }
      });
      cleanItem.props = props;
    }

    items.push(cleanItem);
  }

  return {
    ok: true,
    list: {
      id,
      name,
      idType,
      config: cfgRes.config,
      items,
      updatedAt: dmListClean_(src.updatedAt),
      docVersion: Number(src.docVersion) || 0,
      publishedHash: dmListClean_(src.publishedHash)
    },
    error: ''
  };
}

/**
 * Compiles a Choice List into the uniform publish envelope.
 * @param {DmChoiceList} list
 * @param {Object} [meta={}]
 * @returns {Object}
 */
function dmBuildChoiceListDocument(list, meta = {}) {
  const cfg = list.config || { idKey: 'id', nameKey: 'name', sendActive: true, props: [] };
  const sendActive = cfg.sendActive !== false;
  const itemsOut = [];

  (list.items || []).forEach((it) => {
    if (!sendActive && it.active === false) return;
    const obj = {};
    obj[cfg.idKey || 'id'] = it.id;
    obj[cfg.nameKey || 'name'] = it.name;

    (cfg.props || []).forEach((p) => {
      obj[p.key] = it.props && Object.prototype.hasOwnProperty.call(it.props, p.key) ? it.props[p.key] : null;
    });

    if (sendActive) {
      obj.active = it.active !== false;
    }
    if (it.itemList) {
      obj.itemList = it.itemList;
    }
    itemsOut.push(obj);
  });

  return {
    schemaVersion: Number(meta.schemaVersion) || 1,
    type: list.id,
    createdAt: meta.createdAt || '(assigned on first publish)',
    updatedAt: Array.isArray(meta.updatedAt) ? meta.updatedAt : [],
    publishedBy: meta.publishedBy || '(assigned on publish)',
    items: itemsOut
  };
}

/**
 * Finds all references to a Choice List and its item IDs across types, records, and other lists.
 * @param {string} listId
 * @param {Array<{ id: string, schema: Object }>} allTypes
 * @param {Object<string, Array<Object>>} allRecordsByType
 * @param {DmChoiceList[]} allLists
 * @returns {{ usedByTypes: string[], usedByLists: string[], usedItemIds: Set<string> }}
 */
function dmFindListUsages(listId, allTypes, allRecordsByType, allLists) {
  const usedByTypes = [];
  const usedByLists = [];
  const usedItemIds = new Set();

  (allTypes || []).forEach((t) => {
    const fields = (t.schema && t.schema.fields) || [];
    const matchingFields = fields.filter((f) => f.optionSet === listId);
    if (matchingFields.length > 0) usedByTypes.push(t.id);

    const recs = (allRecordsByType && allRecordsByType[t.id]) || [];
    matchingFields.forEach((f) => {
      recs.forEach((rec) => {
        if (f.type === 'choice' && rec[f.key] !== null && rec[f.key] !== undefined && rec[f.key] !== '') {
          usedItemIds.add(String(rec[f.key]));
        } else if (f.type === 'rewards' && Array.isArray(rec[f.key])) {
          rec[f.key].forEach((entry) => {
            if (entry && entry.reward !== undefined) usedItemIds.add(String(entry.reward));
          });
        }
      });
    });

    // Also scan rewards fields whose reward points to this list as an itemList
    const rewardFields = fields.filter((f) => f.type === 'rewards');
    rewardFields.forEach((rf) => {
      const rewardList = (allLists || []).find((l) => l.id === rf.optionSet);
      const rewardIdsPointingHere = new Set(
        ((rewardList && rewardList.items) || []).filter((it) => it.itemList === listId).map((it) => String(it.id))
      );
      if (rewardIdsPointingHere.size > 0) {
        if (usedByTypes.indexOf(t.id) < 0) usedByTypes.push(t.id);
        recs.forEach((rec) => {
          (rec[rf.key] || []).forEach((entry) => {
            if (entry && rewardIdsPointingHere.has(String(entry.reward)) && entry.itemId) {
              usedItemIds.add(String(entry.itemId));
            }
          });
        });
      }
    });
  });

  (allLists || []).forEach((other) => {
    if (other.id === listId) return;
    const refsItemList = (other.items || []).some((it) => it.itemList === listId);
    const propFields = ((other.config && other.config.props) || []).filter((p) => p.type === 'choice' && p.optionSet === listId);
    if (refsItemList || propFields.length > 0) usedByLists.push(other.id);

    propFields.forEach((p) => {
      (other.items || []).forEach((it) => {
        const v = it.props ? it.props[p.key] : null;
        if (v !== null && v !== undefined && v !== '') usedItemIds.add(String(v));
      });
    });
  });

  return { usedByTypes, usedByLists, usedItemIds };
}

/**
 * Formats a rewards array into a human-readable string for spreadsheet display columns.
 * @param {Array<{ reward: number, amount: number, itemId?: string }>} rewards
 * @param {DmChoiceList|null|undefined} rewardList
 * @param {Object<string, DmChoiceList>} [allListsMap={}]
 * @returns {string}
 */
function dmFormatRewardsReadable(rewards, rewardList, allListsMap = {}) {
  if (!Array.isArray(rewards) || rewards.length === 0) return '';
  return rewards
    .map((entry) => {
      const rItem = rewardList && Array.isArray(rewardList.items)
        ? rewardList.items.find((it) => Number(it.id) === Number(entry.reward))
        : null;
      const rName = rItem ? rItem.name : `#${entry.reward}`;
      let suffix = '';
      if (entry.itemId && rItem && rItem.itemList && allListsMap[rItem.itemList]) {
        const sub = allListsMap[rItem.itemList].items.find((it) => String(it.id) === String(entry.itemId));
        suffix = sub ? ` (${sub.name})` : ` (${entry.itemId})`;
      } else if (entry.itemId) {
        suffix = ` (${entry.itemId})`;
      }
      return `${rName} x${entry.amount}${suffix}`;
    })
    .join(', ');
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DM_MAX_LISTS,
    DM_MAX_LIST_ITEMS,
    DM_MAX_LIST_PROPS,
    DM_TEXT_ID_PATTERN,
    dmNormalizeListConfig,
    dmNormalizeChoiceList,
    dmBuildChoiceListDocument,
    dmFindListUsages,
    dmFormatRewardsReadable
  };
}
