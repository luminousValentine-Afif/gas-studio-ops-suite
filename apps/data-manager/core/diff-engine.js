/**
 * @fileoverview Pure semantic document diff engine comparing local compiled JSON vs remote Firestore docs.
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

const DM_MAX_DIFF_CHANGES = 200;
const DM_DIFF_IGNORED_KEYS = ['schemaVersion', 'createdAt', 'updatedAt', 'publishedBy'];

/**
 * @typedef {Object} DmDiffChange
 * @property {'added'|'changed'|'removed'} kind
 * @property {string} path
 * @property {*} before
 * @property {*} after
 */

/**
 * @typedef {Object} DmDiffResult
 * @property {boolean} isNew
 * @property {boolean} hasChanges
 * @property {number} totalChanges
 * @property {boolean} truncated
 * @property {DmDiffChange[]} changes
 */

/**
 * Removes envelope metadata keys before semantic comparison.
 * @param {Object|null|undefined} doc
 * @returns {Object}
 */
function dmStripEnvelope(doc) {
  if (!doc || typeof doc !== 'object') return {};
  const clean = {};
  Object.keys(doc).forEach((k) => {
    if (DM_DIFF_IGNORED_KEYS.indexOf(k) < 0) {
      clean[k] = doc[k];
    }
  });
  return clean;
}

function dmIsPlainObject_(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function dmDiffValues_(before, after, path, keyField, out) {
  if (before === after) return;

  if (before === undefined) {
    out.push({ kind: 'added', path, before: null, after });
    return;
  }
  if (after === undefined) {
    out.push({ kind: 'removed', path, before, after: null });
    return;
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const allItems = before.concat(after);
    const allHaveKeyField = Boolean(keyField) && allItems.every(
      (item) => dmIsPlainObject_(item) && item[keyField] !== undefined && item[keyField] !== null
    );
    const allHaveId = allItems.every(
      (item) => dmIsPlainObject_(item) && item.id !== undefined && item.id !== null
    );
    const canKeyMatch = allItems.length > 0 && (allHaveKeyField || allHaveId);

    if (canKeyMatch) {
      const idAttr = allHaveKeyField ? keyField : 'id';
      const bMap = Object.create(null);
      const aMap = Object.create(null);
      const seenOrder = Object.create(null);
      const order = [];

      before.forEach((it) => {
        const k = String(it[idAttr]);
        bMap[k] = it;
        if (!seenOrder[k]) {
          seenOrder[k] = true;
          order.push(k);
        }
      });
      after.forEach((it) => {
        const k = String(it[idAttr]);
        aMap[k] = it;
        if (!seenOrder[k]) {
          seenOrder[k] = true;
          order.push(k);
        }
      });

      order.forEach((k) => {
        const label = `${path} > ${idAttr}:${k}`;
        dmDiffValues_(bMap[k], aMap[k], label, '', out);
      });
      return;
    }

    const maxLen = Math.max(before.length, after.length);
    for (let i = 0; i < maxLen; i++) {
      dmDiffValues_(before[i], after[i], `${path} > #${i + 1}`, '', out);
    }
    return;
  }

  if (dmIsPlainObject_(before) && dmIsPlainObject_(after)) {
    const keys = Array.from(new Set(Object.keys(before).concat(Object.keys(after))));
    keys.forEach((k) => {
      const nextPath = path ? `${path} > ${k}` : k;
      dmDiffValues_(before[k], after[k], nextPath, keyField, out);
    });
    return;
  }

  out.push({ kind: 'changed', path, before, after });
}

/**
 * Computes semantic differences between a remote published document and a local compiled document.
 * @param {Object|null} remoteDoc
 * @param {Object} localDoc
 * @param {{ keyField?: string, maxChanges?: number }} [options={}]
 * @returns {DmDiffResult}
 */
function dmDiffDocuments(remoteDoc, localDoc, options = {}) {
  const maxChanges = Number(options.maxChanges) > 0 ? Number(options.maxChanges) : DM_MAX_DIFF_CHANGES;
  const keyField = options.keyField || '';

  if (!remoteDoc) {
    return {
      isNew: true,
      hasChanges: true,
      totalChanges: 1,
      truncated: false,
      changes: [{ kind: 'added', path: '(new document)', before: null, after: 'Ready for initial publish' }]
    };
  }

  const allChanges = [];
  dmDiffValues_(dmStripEnvelope(remoteDoc), dmStripEnvelope(localDoc), '', keyField, allChanges);

  return {
    isNew: false,
    hasChanges: allChanges.length > 0,
    totalChanges: allChanges.length,
    truncated: allChanges.length > maxChanges,
    changes: allChanges.slice(0, maxChanges)
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DM_MAX_DIFF_CHANGES,
    DM_DIFF_IGNORED_KEYS,
    dmStripEnvelope,
    dmDiffDocuments
  };
}
