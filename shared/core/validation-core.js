/**
 * @fileoverview Pure string, slug, CSV, and workspace validation helpers.
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

const SO_PROJECT_ID_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;
const SO_SLUG_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
const SO_TRUTHY_VALUES = ['TRUE', 'YES', 'Y', '1', 'ACTIVE'];
const SO_FALSY_VALUES = ['FALSE', 'NO', 'N', '0', 'INACTIVE', 'ARCHIVED'];
const SO_WORKSPACE_STATUSES = ['active', 'beta', 'coming_soon', 'hidden'];

/**
 * @typedef {Object} SoWorkspaceEntry
 * @property {string} id
 * @property {string} label
 * @property {string} title
 * @property {string} description
 * @property {string} buttonText
 * @property {string} url
 * @property {'active'|'beta'|'coming_soon'|'hidden'} status
 */

/**
 * Trims and stringifies any input value safely.
 * @param {*} value
 * @returns {string}
 */
function soCleanText(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/**
 * Normalizes a human display name for case- and accent-insensitive comparisons.
 * @param {*} name
 * @returns {string}
 */
function soNormalizeNameKey(name) {
  return soCleanText(name)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Returns true if the cell value represents an enabled boolean flag.
 * @param {*} value
 * @returns {boolean}
 */
function soIsTruthy(value) {
  if (value === true) return true;
  if (value === false) return false;
  const upper = soCleanText(value).toUpperCase();
  return SO_TRUTHY_VALUES.indexOf(upper) >= 0;
}

/**
 * Returns true if the cell value explicitly represents a disabled/archived flag.
 * @param {*} value
 * @returns {boolean}
 */
function soIsFalsy(value) {
  if (value === false) return true;
  if (value === true) return false;
  const upper = soCleanText(value).toUpperCase();
  return SO_FALSY_VALUES.indexOf(upper) >= 0;
}

/**
 * Converts arbitrary text into a safe lowercase identifier (max 40 chars).
 * @param {*} text
 * @param {string} [fallbackPrefix='item']
 * @returns {string}
 */
function soSlugify(text, fallbackPrefix = 'item') {
  const prefix = soCleanText(fallbackPrefix).toLowerCase().replace(/[^a-z0-9_]/g, '') || 'item';
  let slug = soCleanText(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');

  if (!slug) slug = prefix;
  if (!/^[a-z]/.test(slug)) slug = `${prefix}_${slug}`;
  return slug.slice(0, 40).replace(/_+$/g, '') || prefix;
}

/**
 * Generates a unique slug given a Set or lookup map of existing identifiers.
 * @param {string} base
 * @param {Set<string>|Object<string, *>} existingSet
 * @returns {string}
 */
function soUniqueSlug(base, existingSet) {
  const has = (key) => (existingSet instanceof Set ? existingSet.has(key) : Boolean(existingSet && existingSet[key]));
  const cleanBase = soSlugify(base);
  if (!has(cleanBase)) return cleanBase;

  let index = 2;
  while (index < 10000) {
    const suffix = `_${index}`;
    const candidate = `${cleanBase.slice(0, 40 - suffix.length)}${suffix}`;
    if (!has(candidate)) return candidate;
    index++;
  }
  return `${cleanBase.slice(0, 32)}_${Date.now().toString().slice(-6)}`;
}

/**
 * RFC 4180 compliant CSV parser (handles BOM, quoted fields, doubled quotes, CRLF/LF).
 * @param {string} text
 * @returns {string[][]}
 */
function soParseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const source = String(text || '').replace(/^\uFEFF/, '');

  for (let i = 0; i < source.length; i++) {
    const ch = source.charAt(i);
    if (inQuotes) {
      if (ch === '"') {
        if (source.charAt(i + 1) === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source.charAt(i + 1) === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * Converts a 2D sheet matrix (first row = headers) into trimmed objects, skipping blank rows.
 * @param {Array<Array<*>>} rows
 * @returns {Array<Object<string, string>>}
 */
function soRowsToObjects(rows) {
  if (!Array.isArray(rows) || rows.length < 2) return [];

  const headers = rows[0].map((h) => soCleanText(h));
  const objects = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const obj = {};
    let hasValue = false;

    for (let c = 0; c < headers.length; c++) {
      const header = headers[c];
      if (!header) continue;
      const val = soCleanText(row[c]);
      obj[header] = val;
      if (val !== '') hasValue = true;
    }

    if (hasValue) objects.push(obj);
  }

  return objects;
}

/**
 * Validates and normalizes Workspaces CSV rows into safe switcher entries.
 * Returns null when the input is malformed or missing required columns.
 * @param {string[][]} rows
 * @returns {SoWorkspaceEntry[]|null}
 */
function soNormalizeWorkspacesCsv(rows) {
  if (!Array.isArray(rows) || rows.length < 2) return null;

  const head = rows[0].map((h) => soCleanText(h).toLowerCase());
  const col = {};
  ['id', 'label', 'title', 'description', 'buttontext', 'url', 'status'].forEach((k) => {
    col[k] = head.indexOf(k);
  });

  if (col.id < 0 || col.title < 0) return null;

  const seen = {};
  const entries = [];

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const get = (key) => (col[key] < 0 ? '' : soCleanText(r[col[key]]));

    const id = get('id').toLowerCase();
    const title = get('title');
    if (!/^[a-z0-9_-]+$/.test(id) || !title || seen[id]) continue;

    let url = get('url');
    if (!/^https:\/\/[^\s]+$/i.test(url)) url = '';

    let status = get('status').toLowerCase().replace(/[\s-]+/g, '_');
    if (!status) status = url ? 'active' : 'coming_soon';
    if (SO_WORKSPACE_STATUSES.indexOf(status) < 0) status = 'coming_soon';
    if (status === 'hidden') continue;
    if (!url && status === 'active') status = 'coming_soon';

    seen[id] = true;
    entries.push({
      id,
      label: get('label') || title,
      title,
      description: get('description'),
      buttonText: get('buttontext') || (status === 'coming_soon' ? 'Coming Soon' : `Open ${title}`),
      url,
      status
    });
  }

  return entries.length > 0 ? entries : null;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SO_PROJECT_ID_PATTERN,
    SO_SLUG_PATTERN,
    SO_TRUTHY_VALUES,
    SO_FALSY_VALUES,
    SO_WORKSPACE_STATUSES,
    soCleanText,
    soNormalizeNameKey,
    soIsTruthy,
    soIsFalsy,
    soSlugify,
    soUniqueSlug,
    soParseCsv,
    soRowsToObjects,
    soNormalizeWorkspacesCsv
  };
}
