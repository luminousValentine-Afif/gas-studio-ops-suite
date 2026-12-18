/**
 * @fileoverview Pure LiveOps schema compiler, record normalizer, envelope builder, and content fingerprint.
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

const DM_MAX_FIELDS = 12;
const DM_MAX_EXTRAS = 10;
const DM_MAX_SEQUENCE = 500;
const DM_MAX_UPDATE_HISTORY = 50;
const DM_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const DM_ENVELOPE_KEYS = ['schemaVersion', 'type', 'createdAt', 'updatedAt', 'publishedBy'];

const DM_FIELD_TYPES = [
  { key: 'date', label: 'Date', kind: 'date', hint: 'Calendar date (YYYY-MM-DD)' },
  { key: 'time', label: 'Time', kind: 'time', hint: '24-hour time (HH:MM)' },
  { key: 'datetime', label: 'Date & Time', kind: 'datetime', hint: 'UTC+8 game reset timestamp' },
  { key: 'id', label: 'ID', kind: 'text', hint: 'Must be unique across records' },
  { key: 'name', label: 'Name', kind: 'text', hint: 'Display title or label' },
  { key: 'kind', label: 'Kind', kind: 'text', hint: 'Classification tag' },
  { key: 'category', label: 'Category', kind: 'text', hint: 'Grouping label' },
  { key: 'type', label: 'Type', kind: 'text', hint: 'Subtype identifier' },
  { key: 'boolean', label: 'Boolean', kind: 'boolean', hint: 'Checkbox exported as true/false' },
  { key: 'amount', label: 'Amount', kind: 'number', hint: 'Non-negative decimal or integer' },
  { key: 'duration', label: 'Duration', kind: 'number', hint: 'Duration in minutes' },
  { key: 'integer', label: 'Integer', kind: 'integer', hint: 'Whole number with optional min/max' },
  { key: 'rewards', label: 'Reward List', kind: 'rewards', hint: 'Array of { reward, amount, itemId }' },
  { key: 'choice', label: 'Choice', kind: 'choice', hint: 'Dropdown backed by a Choice List' }
];

const DM_AUTO_RULES = [
  { kind: 'ceilDiv', label: 'Divide & Ceil (ceilDiv)', valueLabel: 'Divisor', outputType: 'integer' },
  { kind: 'multipleOf', label: 'Is Multiple Of (multipleOf)', valueLabel: 'Step', outputType: 'boolean' }
];

/**
 * @typedef {Object} DmAutoRule
 * @property {'ceilDiv'|'multipleOf'} kind
 * @property {string} source
 * @property {number} value
 */

/**
 * @typedef {Object} DmFieldDef
 * @property {number} col
 * @property {string} key
 * @property {string} label
 * @property {string} type
 * @property {boolean} [required]
 * @property {boolean} [unique]
 * @property {number|null} [min]
 * @property {number|null} [max]
 * @property {string} [optionSet]
 * @property {boolean} [includeItemId]
 * @property {number|null} [minItems]
 * @property {number|null} [maxItems]
 * @property {'timestamp'|'unixSeconds'} [outputAs]
 * @property {DmAutoRule|null} [auto]
 * @property {string} [wrapAs]
 */

/**
 * @typedef {Object} DmExtraDef
 * @property {string} key
 * @property {string} label
 * @property {string} type
 * @property {'doc'|'items'} [place]
 * @property {'timestamp'|'unixSeconds'} [outputAs]
 * @property {string} [after]
 * @property {*} [defaultValue]
 */

/**
 * @typedef {Object} DmShapeDef
 * @property {'rows'|'fields'} layout
 * @property {string} listKey
 * @property {string} typeValue
 * @property {string} keyField
 * @property {{ from: number, to: number }|null} sequence
 */

/**
 * @typedef {Object} DmSchemaSpec
 * @property {DmFieldDef[]} fields
 * @property {DmExtraDef[]} extras
 * @property {DmShapeDef} shape
 * @property {Object|null} period
 * @property {Object|null} automation
 */

/**
 * @typedef {Object} DmEnvelopeMeta
 * @property {number} schemaVersion
 * @property {string} createdAt
 * @property {Array<{ date: string, by: string }>} updatedAt
 * @property {string} publishedBy
 */

function dmClean_(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function dmFieldTypeInfo_(typeKey) {
  for (let i = 0; i < DM_FIELD_TYPES.length; i++) {
    if (DM_FIELD_TYPES[i].key === typeKey) return DM_FIELD_TYPES[i];
  }
  return null;
}

/**
 * Computes an auto-fill rule value from a source field in the record.
 * @param {DmAutoRule|null|undefined} rule
 * @param {Object<string, *>} record
 * @returns {number|boolean|null}
 */
function dmAutoValue(rule, record) {
  if (!rule || !rule.kind || !rule.source || !record) return null;
  const raw = record[rule.source];
  if (raw === '' || raw === null || raw === undefined) return null;
  const num = Number(raw);
  const param = Number(rule.value);
  if (!Number.isFinite(num) || !Number.isFinite(param) || param <= 0) return null;

  if (rule.kind === 'ceilDiv') {
    return Math.ceil(num / param);
  }
  if (rule.kind === 'multipleOf') {
    return num % param === 0;
  }
  return null;
}

function dmIsValidCalendarDateTime_(year, month, day, hour, minute, second) {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) || month < 1 || month > 12 ||
    !Number.isInteger(day) || day < 1 || day > 31 ||
    !Number.isInteger(hour) || hour < 0 || hour > 23 ||
    !Number.isInteger(minute) || minute < 0 || minute > 59 ||
    !Number.isInteger(second) || second < 0 || second > 59
  ) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Parses a datetime string ('mm/dd/yyyy hh:mm:ss' or ISO) in UTC+offsetHours.
 * @param {*} text
 * @param {number} [offsetHours=8]
 * @returns {{ valid: boolean, iso: string, unixSeconds: number|null, normalizedText: string }}
 */
function dmParseDatetimeToIso(text, offsetHours = 8) {
  const clean = dmClean_(text);
  if (!clean) {
    return { valid: true, iso: '', unixSeconds: null, normalizedText: '' };
  }

  // Match mm/dd/yyyy hh:mm(:ss)?
  const mdy = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (mdy) {
    const month = Number(mdy[1]);
    const day = Number(mdy[2]);
    const year = Number(mdy[3]);
    const hour = Number(mdy[4]);
    const minute = Number(mdy[5]);
    const second = Number(mdy[6] || 0);

    if (!dmIsValidCalendarDateTime_(year, month, day, hour, minute, second)) {
      return { valid: false, iso: '', unixSeconds: null, normalizedText: clean };
    }

    const utcMs = Date.UTC(year, month - 1, day, hour - offsetHours, minute, second);
    const d = new Date(utcMs);
    const pad = (n) => String(n).padStart(2, '0');
    const normalizedText = `${pad(month)}/${pad(day)}/${year} ${pad(hour)}:${pad(minute)}:${pad(second)}`;

    return {
      valid: true,
      iso: d.toISOString(),
      unixSeconds: Math.floor(utcMs / 1000),
      normalizedText
    };
  }

  // Match HTML datetime-local 'yyyy-mm-ddThh:mm(:ss)?'
  const isoLocal = clean.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (isoLocal) {
    const year = Number(isoLocal[1]);
    const month = Number(isoLocal[2]);
    const day = Number(isoLocal[3]);
    const hour = Number(isoLocal[4]);
    const minute = Number(isoLocal[5]);
    const second = Number(isoLocal[6] || 0);
    if (!dmIsValidCalendarDateTime_(year, month, day, hour, minute, second)) {
      return { valid: false, iso: '', unixSeconds: null, normalizedText: clean };
    }
    const utcMs = Date.UTC(year, month - 1, day, hour - offsetHours, minute, second);
    const pad = (n) => String(n).padStart(2, '0');
    const normalizedText = `${pad(month)}/${pad(day)}/${year} ${pad(hour)}:${pad(minute)}:${pad(second)}`;
    return {
      valid: true,
      iso: new Date(utcMs).toISOString(),
      unixSeconds: Math.floor(utcMs / 1000),
      normalizedText
    };
  }

  // Guard ISO-8601 strings with explicit timezone against calendar rollovers (e.g. 2026-02-30T00:00:00Z)
  const isoZoned = clean.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i);
  if (isoZoned) {
    const year = Number(isoZoned[1]);
    const month = Number(isoZoned[2]);
    const day = Number(isoZoned[3]);
    const hour = Number(isoZoned[4]);
    const minute = Number(isoZoned[5]);
    const second = Number(isoZoned[6] || 0);
    if (!dmIsValidCalendarDateTime_(year, month, day, hour, minute, second)) {
      return { valid: false, iso: '', unixSeconds: null, normalizedText: clean };
    }
  }

  // Match full ISO-8601 string with Z or offset
  const parsed = Date.parse(clean);
  if (Number.isFinite(parsed)) {
    const d = new Date(parsed);
    return {
      valid: true,
      iso: d.toISOString(),
      unixSeconds: Math.floor(parsed / 1000),
      normalizedText: clean
    };
  }

  return { valid: false, iso: '', unixSeconds: null, normalizedText: clean };
}

/**
 * Validates and normalizes a complete Data Type structure specification.
 * @param {Object} input
 * @returns {{ ok: boolean, schema: DmSchemaSpec|null, error: string }}
 */
function dmNormalizeStructure(input) {
  const src = input || {};
  const rawFields = Array.isArray(src.fields) ? src.fields : [];
  if (rawFields.length === 0) {
    return { ok: false, schema: null, error: 'At least one field is required.' };
  }
  if (rawFields.length > DM_MAX_FIELDS) {
    return { ok: false, schema: null, error: `Maximum ${DM_MAX_FIELDS} fields allowed per type.` };
  }

  const seenKeysLower = Object.create(null);
  const usedCols = Object.create(null);
  let maxCol = 3; // columns 1..3 are reserved for _id, _updated, _created

  rawFields.forEach((f) => {
    const c = Number(f && f.col);
    if (Number.isInteger(c) && c >= 4 && c > maxCol) maxCol = c;
  });

  const fields = [];
  for (let i = 0; i < rawFields.length; i++) {
    const f = rawFields[i] || {};
    const label = dmClean_(f.label);
    const key = dmClean_(f.key);
    const type = dmClean_(f.type);

    if (!label) return { ok: false, schema: null, error: `Field #${i + 1}: Label is required.` };
    if (!DM_KEY_PATTERN.test(key)) {
      return { ok: false, schema: null, error: `Field "${label}": Invalid key "${key}".` };
    }
    if (DM_ENVELOPE_KEYS.indexOf(key) >= 0) {
      return { ok: false, schema: null, error: `Field key "${key}" is reserved by the envelope.` };
    }

    const lower = key.toLowerCase();
    if (seenKeysLower[lower]) {
      return { ok: false, schema: null, error: `Duplicate field key "${key}".` };
    }
    seenKeysLower[lower] = true;

    if (!dmFieldTypeInfo_(type)) {
      return { ok: false, schema: null, error: `Field "${key}": Unsupported type "${type}".` };
    }

    let col = Number(f.col);
    if (!Number.isInteger(col) || col < 4 || usedCols[col]) {
      maxCol++;
      col = maxCol;
    }
    usedCols[col] = true;

    const cleanField = {
      col,
      key,
      label,
      type,
      required: Boolean(f.required),
      unique: Boolean(f.unique || type === 'id')
    };

    if (type === 'integer') {
      cleanField.min = f.min !== '' && f.min !== null && f.min !== undefined ? Number(f.min) : null;
      cleanField.max = f.max !== '' && f.max !== null && f.max !== undefined ? Number(f.max) : null;
    }

    if (type === 'rewards') {
      cleanField.optionSet = dmClean_(f.optionSet) || 'reward_types';
      cleanField.includeItemId = f.includeItemId !== false;
      cleanField.minItems = f.minItems !== '' && f.minItems !== null && f.minItems !== undefined ? Number(f.minItems) : 0;
      cleanField.maxItems = f.maxItems !== '' && f.maxItems !== null && f.maxItems !== undefined ? Number(f.maxItems) : 10;
    }

    if (type === 'choice') {
      cleanField.optionSet = dmClean_(f.optionSet);
      if (!cleanField.optionSet) {
        return { ok: false, schema: null, error: `Choice field "${key}" must select a Choice List.` };
      }
    }

    if (type === 'datetime') {
      cleanField.outputAs = f.outputAs === 'unixSeconds' ? 'unixSeconds' : 'timestamp';
    }

    if (f.auto && f.auto.kind && f.auto.source) {
      cleanField.auto = {
        kind: dmClean_(f.auto.kind),
        source: dmClean_(f.auto.source),
        value: Number(f.auto.value) || 1
      };
    }

    if (dmClean_(f.wrapAs)) {
      cleanField.wrapAs = dmClean_(f.wrapAs);
    }

    fields.push(cleanField);
  }

  // Normalize extras
  const rawExtras = Array.isArray(src.extras) ? src.extras : [];
  if (rawExtras.length > DM_MAX_EXTRAS) {
    return { ok: false, schema: null, error: `Maximum ${DM_MAX_EXTRAS} document extras allowed.` };
  }

  const extras = [];
  const seenExtras = Object.create(null);
  for (let i = 0; i < rawExtras.length; i++) {
    const ex = rawExtras[i] || {};
    const key = dmClean_(ex.key);
    const label = dmClean_(ex.label) || key;
    const type = dmClean_(ex.type) || 'name';
    if (!DM_KEY_PATTERN.test(key)) {
      return { ok: false, schema: null, error: `Document extra "${label}": Invalid key "${key}".` };
    }
    if (DM_ENVELOPE_KEYS.indexOf(key) >= 0 || seenExtras[key.toLowerCase()]) {
      return { ok: false, schema: null, error: `Document extra key "${key}" is invalid or duplicate.` };
    }
    seenExtras[key.toLowerCase()] = true;
    extras.push({
      key,
      label,
      type,
      place: ex.place === 'items' ? 'items' : 'doc',
      outputAs: ex.outputAs === 'unixSeconds' ? 'unixSeconds' : 'timestamp',
      after: dmClean_(ex.after),
      defaultValue: ex.defaultValue !== undefined ? ex.defaultValue : ''
    });
  }

  // Normalize shape
  const rawShape = src.shape || {};
  const layout = rawShape.layout === 'fields' ? 'fields' : 'rows';
  const listKey = dmClean_(rawShape.listKey) || 'items';
  if (!DM_KEY_PATTERN.test(listKey) || DM_ENVELOPE_KEYS.indexOf(listKey) >= 0) {
    return { ok: false, schema: null, error: `Invalid container listKey "${listKey}".` };
  }

  const keyField = dmClean_(rawShape.keyField);
  if (keyField && !fields.some((f) => f.key === keyField)) {
    return { ok: false, schema: null, error: `Key field "${keyField}" must reference a defined field.` };
  }
  if (keyField) {
    fields.forEach((f) => {
      if (f.key === keyField) {
        f.required = true;
        f.unique = true;
      }
    });
  }

  let sequence = null;
  if (rawShape.sequence && rawShape.sequence.from !== undefined && rawShape.sequence.to !== undefined) {
    const from = Number(rawShape.sequence.from);
    const to = Number(rawShape.sequence.to);
    if (!Number.isInteger(from) || !Number.isInteger(to) || to < from || to - from + 1 > DM_MAX_SEQUENCE) {
      return { ok: false, schema: null, error: `Sequence range must be integers within 1..${DM_MAX_SEQUENCE} steps.` };
    }
    if (!keyField) {
      return { ok: false, schema: null, error: 'Sequence requires a Key Field.' };
    }
    sequence = { from, to };
  }

  if (layout === 'fields' && !keyField) {
    return { ok: false, schema: null, error: 'Per-field layout ("fields") requires a Key Field.' };
  }

  return {
    ok: true,
    schema: {
      fields,
      extras,
      shape: {
        layout,
        listKey,
        typeValue: dmClean_(rawShape.typeValue),
        keyField,
        sequence
      },
      period: src.period || null,
      automation: src.automation || null
    },
    error: ''
  };
}

/**
 * Coerces and validates a raw input record against the type's field definitions.
 * @param {Object<string, *>} rawRecord
 * @param {DmFieldDef[]} fields
 * @param {Object<string, Object>} [choiceListsMap={}]
 * @returns {{ valid: boolean, record: Object<string, *>, errors: string[] }}
 */
function dmNormalizeRecord(rawRecord, fields, choiceListsMap = {}) {
  const input = rawRecord || {};
  const record = {};
  const errors = [];

  fields.forEach((field) => {
    const info = dmFieldTypeInfo_(field.type);
    const kind = info ? info.kind : 'text';
    let val = input[field.key];

    if (kind === 'boolean') {
      if (val === '' || val === null || val === undefined) {
        const auto = dmAutoValue(field.auto, record);
        record[field.key] = auto !== null ? Boolean(auto) : false;
      } else {
        const upper = String(val).trim().toUpperCase();
        record[field.key] = val === true || upper === 'TRUE' || upper === 'YES' || upper === '1';
      }
      return;
    }

    if (kind === 'integer') {
      if (val === '' || val === null || val === undefined) {
        const auto = dmAutoValue(field.auto, record);
        val = auto !== null ? auto : null;
      }
      if (val === null || val === '') {
        record[field.key] = null;
        if (field.required) errors.push(`${field.label} is required.`);
        return;
      }
      const num = Number(val);
      if (!Number.isInteger(num)) {
        errors.push(`${field.label} must be an integer.`);
        record[field.key] = null;
        return;
      }
      if (field.min !== null && field.min !== undefined && num < field.min) {
        errors.push(`${field.label} must be >= ${field.min}.`);
      }
      if (field.max !== null && field.max !== undefined && num > field.max) {
        errors.push(`${field.label} must be <= ${field.max}.`);
      }
      record[field.key] = num;
      return;
    }

    if (kind === 'number') {
      if (val === '' || val === null || val === undefined) {
        record[field.key] = null;
        if (field.required) errors.push(`${field.label} is required.`);
        return;
      }
      const num = Number(val);
      if (!Number.isFinite(num) || num < 0) {
        errors.push(`${field.label} must be a non-negative number.`);
        record[field.key] = null;
        return;
      }
      record[field.key] = num;
      return;
    }

    if (kind === 'datetime') {
      const parsed = dmParseDatetimeToIso(val);
      if (!parsed.valid) {
        errors.push(`${field.label} has an invalid date/time.`);
        record[field.key] = dmClean_(val);
        return;
      }
      if (!parsed.normalizedText && field.required) {
        errors.push(`${field.label} is required.`);
      }
      record[field.key] = parsed.normalizedText || null;
      return;
    }

    if (kind === 'rewards') {
      let arr = [];
      if (Array.isArray(val)) arr = val;
      else if (typeof val === 'string' && val.trim()) {
        try {
          const parsed = JSON.parse(val);
          if (Array.isArray(parsed)) arr = parsed;
        } catch (err) {
          errors.push(`${field.label} contains invalid JSON.`);
        }
      }

      const list = choiceListsMap[field.optionSet];
      const includeItemId = field.includeItemId !== false;
      const normalizedRewards = [];

      arr.forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object') return;
        const rewardMissing = typeof entry.reward === 'boolean' || dmClean_(entry.reward) === '';
        const amountMissing = typeof entry.amount === 'boolean' || dmClean_(entry.amount) === '';
        const rewardId = rewardMissing ? NaN : Number(entry.reward);
        const amount = amountMissing ? NaN : Number(entry.amount);
        if (!Number.isInteger(rewardId) || rewardId < 0 || !Number.isInteger(amount) || amount < 1) {
          errors.push(`${field.label} #${idx + 1}: Invalid reward or amount.`);
          return;
        }

        const itemObj = list && Array.isArray(list.items)
          ? list.items.find((it) => Number(it.id) === rewardId)
          : null;

        let itemId = dmClean_(entry.itemId);
        if (itemObj && itemObj.itemList) {
          if (!includeItemId) {
            errors.push(`${field.label} #${idx + 1}: "${itemObj.name}" requires itemId, which is disabled on this field.`);
            return;
          }
          if (!itemId) {
            errors.push(`${field.label} #${idx + 1}: Item selection is required for "${itemObj.name}".`);
          }
        } else {
          itemId = '';
        }

        const out = { reward: rewardId, amount };
        if (includeItemId) out.itemId = itemId;
        normalizedRewards.push(out);
      });

      if (field.maxItems && normalizedRewards.length > field.maxItems) {
        errors.push(`${field.label} allows at most ${field.maxItems} items.`);
      }
      record[field.key] = normalizedRewards;
      return;
    }

    if (kind === 'choice') {
      if (val === '' || val === null || val === undefined) {
        record[field.key] = null;
        if (field.required) errors.push(`${field.label} is required.`);
        return;
      }
      const list = choiceListsMap[field.optionSet];
      if (list && list.idType === 'number') {
        const num = Number(val);
        if (!Number.isFinite(num)) {
          errors.push(`${field.label} must be a numeric choice ID.`);
          record[field.key] = null;
          return;
        }
        record[field.key] = num;
      } else {
        record[field.key] = dmClean_(val);
      }
      return;
    }

    // Default text types (id, name, kind, category, type, date, time)
    const text = dmClean_(val);
    if (!text) {
      record[field.key] = null;
      if (field.required) errors.push(`${field.label} is required.`);
    } else {
      record[field.key] = text;
    }
  });

  return { valid: errors.length === 0, record, errors };
}

/**
 * Checks publish-readiness issues across records, sequence completeness, and extras.
 * @param {DmSchemaSpec} schema
 * @param {Array<Object<string, *>>} records
 * @param {Object<string, *>} [extrasValues={}]
 * @returns {string[]}
 */
function dmGetSchemaIssues(schema, records, extrasValues = {}) {
  const issues = [];
  const fields = schema && Array.isArray(schema.fields) ? schema.fields : [];
  const shape = (schema && schema.shape) || {};
  const list = Array.isArray(records) ? records : [];

  // Check unique constraints and required/minItems per record
  const uniqueMaps = Object.create(null);
  fields.forEach((f) => {
    if (f.unique) uniqueMaps[f.key] = Object.create(null);
  });

  list.forEach((rec, idx) => {
    const keyVal = shape.keyField ? rec[shape.keyField] : null;
    const rowLabel = shape.keyField && keyVal !== null && keyVal !== undefined && keyVal !== ''
      ? `${shape.keyField}=${keyVal}`
      : `Row #${idx + 1}`;
    fields.forEach((f) => {
      const val = rec[f.key];
      if (f.required && (val === null || val === undefined || val === '')) {
        issues.push(`${rowLabel}: Missing required field "${f.label}".`);
      }
      if (f.type === 'rewards' && f.minItems > 0) {
        const count = Array.isArray(val) ? val.length : 0;
        if (count < f.minItems) {
          issues.push(`${rowLabel}: "${f.label}" needs at least ${f.minItems} item(s).`);
        }
      }
      if (f.unique && val !== null && val !== undefined && val !== '') {
        const k = String(val).toLowerCase();
        if (uniqueMaps[f.key][k]) {
          issues.push(`${rowLabel}: Duplicate "${f.label}" value "${val}".`);
        }
        uniqueMaps[f.key][k] = true;
      }
    });
  });

  // Check sequence completeness
  if (shape.keyField && shape.sequence) {
    const present = Object.create(null);
    list.forEach((rec) => {
      const k = Number(rec[shape.keyField]);
      if (Number.isInteger(k)) present[k] = true;
    });
    const missing = [];
    for (let n = shape.sequence.from; n <= shape.sequence.to; n++) {
      if (!present[n]) missing.push(n);
    }
    if (missing.length > 0) {
      const sample = missing.slice(0, 6).join(', ');
      issues.push(`Incomplete ${shape.keyField} sequence: missing ${missing.length} step(s) (${sample}${missing.length > 6 ? ', ...' : ''}).`);
    }
  }

  // Check document extras ordering (`after`)
  const extras = schema && Array.isArray(schema.extras) ? schema.extras : [];
  extras.forEach((ex) => {
    if (ex.type === 'datetime' && ex.after) {
      const cur = dmParseDatetimeToIso(extrasValues[ex.key]);
      const prev = dmParseDatetimeToIso(extrasValues[ex.after]);
      if (cur.iso && prev.iso && Date.parse(cur.iso) <= Date.parse(prev.iso)) {
        issues.push(`"${ex.label}" must be after "${ex.after}".`);
      }
    }
  });

  return issues;
}

function dmFormatExtraValue_(extra, rawValue) {
  if (extra.type === 'datetime') {
    const parsed = dmParseDatetimeToIso(rawValue);
    if (!parsed.valid || !parsed.iso) return null;
    return extra.outputAs === 'unixSeconds' ? parsed.unixSeconds : parsed.iso;
  }
  if (extra.type === 'integer') {
    if (rawValue === '' || rawValue === null || rawValue === undefined) return null;
    const n = Number(rawValue);
    return Number.isInteger(n) ? n : null;
  }
  if (extra.type === 'boolean') {
    return Boolean(rawValue);
  }
  const clean = dmClean_(rawValue);
  return clean === '' ? null : clean;
}

function dmSortRecordsByKey_(records, keyField) {
  return (Array.isArray(records) ? records.slice() : []).sort((a, b) => {
    if (keyField) {
      const ka = Number(a[keyField]);
      const kb = Number(b[keyField]);
      if (Number.isFinite(ka) && Number.isFinite(kb) && ka !== kb) return ka - kb;
    }
    return (Number(a._id) || 0) - (Number(b._id) || 0);
  });
}

/**
 * Compiles a Data Type's records, extras, and metadata into the uniform JSON envelope.
 * @param {Object} params
 * @param {string} params.typeId
 * @param {DmSchemaSpec} params.schema
 * @param {Array<Object<string, *>>} params.records
 * @param {Object<string, *>} [params.extrasValues={}]
 * @param {Partial<DmEnvelopeMeta>} [params.meta={}]
 * @returns {Object}
 */
function dmBuildDocument({ typeId, schema, records, extrasValues = {}, meta = {} }) {
  const shape = schema.shape || { layout: 'rows', listKey: 'items', typeValue: '' };
  const fields = schema.fields || [];
  const extras = schema.extras || [];
  const listKey = shape.listKey || 'items';

  const sorted = dmSortRecordsByKey_(records, shape.keyField);

  const formatFieldVal = (field, raw) => {
    if (field.type === 'datetime') {
      const parsed = dmParseDatetimeToIso(raw);
      if (!parsed.valid || !parsed.iso) return null;
      return field.outputAs === 'unixSeconds' ? parsed.unixSeconds : parsed.iso;
    }
    return raw === undefined ? null : raw;
  };

  let container;
  if (shape.layout === 'fields') {
    container = {};
    extras.filter((ex) => ex.place === 'items').forEach((ex) => {
      container[ex.key] = dmFormatExtraValue_(ex, extrasValues[ex.key]);
    });
    fields.forEach((f) => {
      if (f.key === shape.keyField) return;
      container[f.key] = sorted.map((rec) => {
        const val = formatFieldVal(f, rec[f.key]);
        return f.wrapAs ? { [f.wrapAs]: val } : val;
      });
    });
  } else {
    container = sorted.map((rec) => {
      const obj = {};
      fields.forEach((f) => {
        obj[f.key] = formatFieldVal(f, rec[f.key]);
      });
      return obj;
    });
  }

  const doc = {
    schemaVersion: Number(meta.schemaVersion) || 1,
    type: shape.typeValue || typeId,
    createdAt: meta.createdAt || '(assigned on first publish)',
    updatedAt: Array.isArray(meta.updatedAt) ? meta.updatedAt.slice(0, DM_MAX_UPDATE_HISTORY) : [],
    publishedBy: meta.publishedBy || '(assigned on publish)'
  };

  extras.filter((ex) => ex.place !== 'items').forEach((ex) => {
    doc[ex.key] = dmFormatExtraValue_(ex, extrasValues[ex.key]);
  });

  doc[listKey] = container;
  return doc;
}

/**
 * Merges a subset of records (identified by `shape.keyField`) into an existing published document.
 * @param {Object} existingDoc
 * @param {DmSchemaSpec} schema
 * @param {Array<Object<string, *>>} selectedRecords
 * @param {Partial<DmEnvelopeMeta>} meta
 * @returns {Object}
 */
function dmMergePartialDocument(existingDoc, schema, selectedRecords, meta) {
  const shape = schema.shape || {};
  const keyField = shape.keyField;
  if (!keyField) {
    throw new Error('Partial publish requires a Key Field in the schema.');
  }

  const listKey = shape.listKey || 'items';
  const existingContainer = existingDoc[listKey] && typeof existingDoc[listKey] === 'object' && !Array.isArray(existingDoc[listKey])
    ? existingDoc[listKey]
    : null;
  const preservedExtras = Object.create(null);
  (schema.extras || []).forEach((ex) => {
    const rawVal = ex.place === 'items'
      ? (existingContainer ? existingContainer[ex.key] : undefined)
      : existingDoc[ex.key];
    if (ex.type === 'datetime' && typeof rawVal === 'number' && Number.isFinite(rawVal)) {
      preservedExtras[ex.key] = new Date(rawVal * 1000).toISOString();
    } else if (rawVal !== undefined) {
      preservedExtras[ex.key] = rawVal;
    }
  });

  const sortedSelected = dmSortRecordsByKey_(selectedRecords, keyField);
  const freshDoc = dmBuildDocument({
    typeId: existingDoc.type,
    schema,
    records: sortedSelected,
    extrasValues: preservedExtras,
    meta
  });

  if (shape.layout === 'rows') {
    const existingItems = Array.isArray(existingDoc[listKey]) ? existingDoc[listKey].slice() : [];
    const byKey = Object.create(null);
    existingItems.forEach((item, idx) => {
      if (item && item[keyField] !== undefined) byKey[String(item[keyField])] = idx;
    });
    (freshDoc[listKey] || []).forEach((item) => {
      const k = String(item[keyField]);
      if (byKey[k] !== undefined) {
        existingItems[byKey[k]] = item;
      } else {
        existingItems.push(item);
      }
    });
    existingItems.sort((a, b) => (Number(a[keyField]) || 0) - (Number(b[keyField]) || 0));
    freshDoc[listKey] = existingItems;
  } else if (shape.layout === 'fields') {
    if (!shape.sequence || !Number.isInteger(shape.sequence.from)) {
      throw new Error('Partial publish for "fields" layout requires a numeric sequence in the schema.');
    }

    const seqFrom = shape.sequence.from;
    const slotIndices = sortedSelected.map((rec) => {
      const keyVal = Number(rec[keyField]);
      const slotIdx = keyVal - seqFrom;
      if (!Number.isInteger(keyVal) || slotIdx < 0) {
        throw new Error(`Invalid sequence key "${rec[keyField]}" for partial publish in "fields" layout.`);
      }
      return slotIdx;
    });

    const mergedContainer = Object.assign({}, freshDoc[listKey]);
    const prevFields = existingContainer || {};
    (schema.fields || []).forEach((f) => {
      if (f.key === keyField) return;
      const mergedArr = Array.isArray(prevFields[f.key]) ? prevFields[f.key].slice() : [];
      const freshArr = Array.isArray(freshDoc[listKey][f.key]) ? freshDoc[listKey][f.key] : [];
      for (let i = 0; i < slotIndices.length; i++) {
        const slotIdx = slotIndices[i];
        while (mergedArr.length < slotIdx) {
          mergedArr.push(null);
        }
        mergedArr[slotIdx] = freshArr[i];
      }
      mergedContainer[f.key] = mergedArr;
    });
    freshDoc[listKey] = mergedContainer;
  }

  return freshDoc;
}

/**
 * Computes a deterministic FNV-1a hex fingerprint ignoring envelope metadata keys.
 * @param {Object} doc
 * @returns {string}
 */
function dmContentFingerprint(doc) {
  const payload = {};
  Object.keys(doc || {}).forEach((k) => {
    if (DM_ENVELOPE_KEYS.indexOf(k) < 0) payload[k] = doc[k];
  });
  const canonical = JSON.stringify(payload);
  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Formats a compiled document with compact one-line-per-item array rendering.
 * @param {Object} doc
 * @returns {string}
 */
function dmFormatCompactJson(doc) {
  function fmt(val, indent) {
    if (val === null || typeof val !== 'object') return JSON.stringify(val);
    if (Array.isArray(val)) {
      if (val.length === 0) return '[]';
      const inline = JSON.stringify(val);
      if (inline.length <= 100 && val.every((v) => v === null || typeof v !== 'object')) {
        return inline;
      }
      const pad = ' '.repeat(indent + 2);
      const closePad = ' '.repeat(indent);
      const lines = val.map((item) => {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const single = JSON.stringify(item);
          if (single.length <= 160) return `${pad}${single}`;
        }
        return `${pad}${fmt(item, indent + 2)}`;
      });
      return `[\n${lines.join(',\n')}\n${closePad}]`;
    }
    const keys = Object.keys(val);
    if (keys.length === 0) return '{}';
    const pad = ' '.repeat(indent + 2);
    const closePad = ' '.repeat(indent);
    const lines = keys.map((k) => `${pad}${JSON.stringify(k)}: ${fmt(val[k], indent + 2)}`);
    return `{\n${lines.join(',\n')}\n${closePad}}`;
  }
  return fmt(doc, 0);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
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
  };
}
