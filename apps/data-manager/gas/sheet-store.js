/**
 * @fileoverview Per-project Google Sheets storage adapter for _Types, _Lists, data_<type>, and _Log.
 */

const DM_TYPES_HEADERS_ = [
  'Type ID', 'Name', 'Fields', 'Created At', 'Updated At',
  'Published At', 'Published By', 'Published Count', 'Published Hash',
  'Published Mode', 'Template', 'Extras', 'Schema', 'Doc Version'
];

const DM_LISTS_HEADERS_ = [
  'List ID', 'Name', 'Id Type', 'Items JSON', 'Updated At',
  'Published At', 'Published By', 'Published Count', 'Published Hash',
  'Doc Version', 'Sheet'
];

const DM_LOG_HEADERS_ = ['Timestamp', 'Actor', 'Action', 'Type', 'Detail'];

let dmTypeEntriesCache_ = null;
let dmListsCache_ = null;
let dmCreatedCheckedCache_ = {};

function dmInvalidateAllCaches_() {
  dmTypeEntriesCache_ = null;
  dmListsCache_ = null;
  dmCreatedCheckedCache_ = {};
}

function dmInvalidateTypeCache_() {
  dmTypeEntriesCache_ = null;
}

function dmInvalidateListCache_() {
  dmListsCache_ = null;
}

function dmNowStamp_() {
  const tz = Session.getScriptTimeZone() || 'UTC';
  return Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss');
}

function dmCellText_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    const tz = Session.getScriptTimeZone() || 'UTC';
    return Utilities.formatDate(value, tz, 'yyyy-MM-dd HH:mm:ss');
  }
  return soCleanText(value);
}

function dmGetDataSpreadsheet_() {
  const propKey = dmStorePropKey_();
  let ssId = soGetScriptProp_(propKey, false);

  if (!ssId) {
    const project = dmActiveProject_();
    const ss = SpreadsheetApp.create(`${DM_APP_CONFIG.DATA_SPREADSHEET_PREFIX} (${project.code})`);
    ssId = ss.getId();
    PropertiesService.getScriptProperties().setProperty(propKey, ssId);
    dmEnsureMetaSheet_(ss);
    dmEnsureListsSheet_(ss);
  }

  return soOpenSpreadsheetMemo_(ssId);
}

function dmEnsureMetaSheet_(ss) {
  let sheet = ss.getSheetByName(DM_APP_CONFIG.META_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(DM_APP_CONFIG.META_SHEET);
    sheet.getRange(1, 1, 1, DM_TYPES_HEADERS_.length).setValues([DM_TYPES_HEADERS_]);
    sheet.getRange(1, 1, 1, DM_TYPES_HEADERS_.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function dmEnsureListsSheet_(ss) {
  let sheet = ss.getSheetByName(DM_APP_CONFIG.LISTS_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(DM_APP_CONFIG.LISTS_SHEET);
    sheet.getRange(1, 1, 1, DM_LISTS_HEADERS_.length).setValues([DM_LISTS_HEADERS_]);
    sheet.getRange(1, 1, 1, DM_LISTS_HEADERS_.length).setFontWeight('bold');
    sheet.setFrozenRows(1);

    // Seed default fictional Northstar Indie Works Choice Lists
    const stamp = dmNowStamp_();
    const rows = DM_DEFAULT_LISTS.map((l) => [
      l.id,
      l.name,
      l.idType,
      JSON.stringify(l.config && l.config.props && l.config.props.length ? { config: l.config, items: l.items } : l.items),
      stamp,
      '', '', '', '', 0,
      `List - ${l.name}`
    ]);
    if (rows.length > 0) {
      sheet.getRange(2, 1, rows.length, DM_LISTS_HEADERS_.length).setNumberFormat('@').setValues(rows);
    }
  }
  return sheet;
}

function dmReadTypeEntries_() {
  if (dmTypeEntriesCache_) return dmTypeEntriesCache_;

  const ss = dmGetDataSpreadsheet_();
  const sheet = dmEnsureMetaSheet_(ss);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    dmTypeEntriesCache_ = [];
    return dmTypeEntriesCache_;
  }

  const values = sheet.getRange(2, 1, lastRow - 1, DM_TYPES_HEADERS_.length).getValues();
  const entries = [];

  values.forEach((row, idx) => {
    const id = dmCellText_(row[0]);
    if (!id) return;

    let fields = [];
    try { fields = JSON.parse(dmCellText_(row[2]) || '[]'); } catch (err) {}

    let extrasValues = {};
    try { extrasValues = JSON.parse(dmCellText_(row[11]) || '{}'); } catch (err) {}

    let schemaExtra = {};
    try { schemaExtra = JSON.parse(dmCellText_(row[12]) || '{}'); } catch (err) {}

    entries.push({
      row: idx + 2,
      id,
      name: dmCellText_(row[1]) || id,
      schema: {
        fields: Array.isArray(fields) ? fields : [],
        extras: Array.isArray(schemaExtra.extras) ? schemaExtra.extras : [],
        shape: schemaExtra.shape || { layout: 'rows', listKey: 'items', typeValue: '' },
        period: schemaExtra.period || null,
        automation: schemaExtra.automation || null
      },
      extrasValues,
      createdAt: dmCellText_(row[3]),
      updatedAt: dmCellText_(row[4]),
      publishedAt: dmCellText_(row[5]),
      publishedBy: dmCellText_(row[6]),
      publishedCount: Number(row[7]) || 0,
      publishedHash: dmCellText_(row[8]),
      publishedMode: dmCellText_(row[9]) || 'full',
      template: dmCellText_(row[10]),
      docVersion: Number(row[13]) || 0
    });
  });

  dmTypeEntriesCache_ = entries;
  return entries;
}

function dmReadLists_() {
  if (dmListsCache_) return dmListsCache_;

  const ss = dmGetDataSpreadsheet_();
  const sheet = dmEnsureListsSheet_(ss);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    dmListsCache_ = [];
    return dmListsCache_;
  }

  const values = sheet.getRange(2, 1, lastRow - 1, DM_LISTS_HEADERS_.length).getValues();
  const lists = [];

  values.forEach((row, idx) => {
    const id = dmCellText_(row[0]);
    if (!id) return;

    let rawItems = [];
    let config = { idKey: 'id', nameKey: 'name', sendActive: true, props: [] };
    try {
      const parsed = JSON.parse(dmCellText_(row[3]) || '[]');
      if (Array.isArray(parsed)) {
        rawItems = parsed;
      } else if (parsed && typeof parsed === 'object') {
        rawItems = Array.isArray(parsed.items) ? parsed.items : [];
        if (parsed.config) config = parsed.config;
      }
    } catch (err) {}

    lists.push({
      row: idx + 2,
      id,
      name: dmCellText_(row[1]) || id,
      idType: dmCellText_(row[2]) === 'text' ? 'text' : 'number',
      config,
      items: rawItems,
      updatedAt: dmCellText_(row[4]),
      publishedAt: dmCellText_(row[5]),
      publishedBy: dmCellText_(row[6]),
      publishedCount: Number(row[7]) || 0,
      publishedHash: dmCellText_(row[8]),
      docVersion: Number(row[9]) || 0,
      sheetName: dmCellText_(row[10]) || `List - ${dmCellText_(row[1]) || id}`
    });
  });

  dmListsCache_ = lists;
  return lists;
}

function dmListsMap_() {
  const map = {};
  dmReadLists_().forEach((l) => { map[l.id] = l; });
  return map;
}

function dmGetDataSheet_(typeEntry, createIfMissing = true) {
  const ss = dmGetDataSpreadsheet_();
  const sheetName = `data_${typeEntry.id}`;
  let sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    if (!createIfMissing) return null;
    sheet = ss.insertSheet(sheetName);
    dmWriteDataHeaders_(sheet, typeEntry.schema.fields);
    return sheet;
  }

  if (!dmCreatedCheckedCache_[sheetName]) {
    dmCreatedCheckedCache_[sheetName] = true;
    const h3 = dmCellText_(sheet.getRange(1, 3).getValue());
    if (h3 !== '_created') {
      sheet.insertColumnAfter(2);
      sheet.getRange(1, 3).setValue('_created').setFontWeight('bold');
      const lastRow = sheet.getLastRow();
      if (lastRow >= 2) {
        const updatedVals = sheet.getRange(2, 2, lastRow - 1, 1).getValues();
        sheet.getRange(2, 3, lastRow - 1, 1).setNumberFormat('@').setValues(updatedVals);
      }
    }
  }
  return sheet;
}

function dmWriteDataHeaders_(sheet, fields) {
  const maxCol = fields.reduce((acc, f) => Math.max(acc, Number(f.col) || 3), 3);
  const headers = new Array(maxCol).fill('');
  headers[0] = '_id';
  headers[1] = '_updated';
  headers[2] = '_created';
  fields.forEach((f) => {
    headers[f.col - 1] = f.key;
  });
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sheet.setFrozenRows(1);
}

function dmReadRecords_(typeEntry) {
  const sheet = dmGetDataSheet_(typeEntry, false);
  if (!sheet) return [];
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 3) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  const fields = typeEntry.schema.fields || [];
  const listsMap = dmListsMap_();
  const records = [];

  values.forEach((row) => {
    const idNum = Number(row[0]);
    if (!Number.isInteger(idNum) || idNum <= 0) return;

    const raw = {};
    fields.forEach((f) => {
      const val = f.col <= row.length ? row[f.col - 1] : '';
      raw[f.key] = val instanceof Date ? dmCellText_(val) : val;
    });

    const normalized = dmNormalizeRecord(raw, fields, listsMap).record;
    normalized._id = idNum;
    normalized._updated = dmCellText_(row[1]);
    normalized._created = dmCellText_(row[2]);
    records.push(normalized);
  });

  return records;
}

function dmSaveRecord_(typeId, rawRecord, actorName) {
  const entry = dmReadTypeEntries_().find((t) => t.id === typeId);
  if (!entry) throw new Error(`Data type "${typeId}" not found.`);

  const listsMap = dmListsMap_();
  const norm = dmNormalizeRecord(rawRecord, entry.schema.fields, listsMap);
  if (!norm.valid) {
    throw new Error(norm.errors.join(' '));
  }

  const sheet = dmGetDataSheet_(entry, true);
  const records = dmReadRecords_(entry);
  const stamp = dmNowStamp_();
  const targetId = Number(rawRecord && rawRecord._id);
  const isUpdate = Number.isInteger(targetId) && targetId > 0;
  let beforeRecord = null;
  let rowNumber = -1;

  if (isUpdate) {
    const lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < ids.length; i++) {
        if (Number(ids[i][0]) === targetId) {
          rowNumber = i + 2;
          break;
        }
      }
    }
    if (rowNumber < 2) throw new Error(`Record #${targetId} not found.`);
    beforeRecord = records.find((r) => r._id === targetId) || null;
  }

  // Enforce unique field rules
  entry.schema.fields.forEach((f) => {
    if (!f.unique) return;
    const candidate = norm.record[f.key];
    if (candidate === null || candidate === undefined || candidate === '') return;
    const conflict = records.find((r) => r._id !== targetId && String(r[f.key]).toLowerCase() === String(candidate).toLowerCase());
    if (conflict) {
      throw new Error(`Duplicate value "${candidate}" for unique field "${f.label}".`);
    }
  });

  const nextId = isUpdate
    ? targetId
    : records.reduce((max, r) => Math.max(max, r._id || 0), 0) + 1;

  const maxCol = Math.max(3, entry.schema.fields.reduce((m, f) => Math.max(m, f.col), 3));
  const rowVals = new Array(maxCol).fill('');
  rowVals[0] = nextId;
  rowVals[1] = stamp;
  rowVals[2] = isUpdate && beforeRecord ? beforeRecord._created : stamp;

  entry.schema.fields.forEach((f) => {
    const val = norm.record[f.key];
    rowVals[f.col - 1] = f.type === 'rewards' ? JSON.stringify(val || []) : (val === null ? '' : val);
  });

  if (isUpdate) {
    sheet.getRange(rowNumber, 1, 1, maxCol).setValues([rowVals]);
    dmLogChange_(actorName, 'Update record', typeId, { id: nextId, before: beforeRecord, after: norm.record });
  } else {
    const appendRow = Math.max(2, sheet.getLastRow() + 1);
    sheet.getRange(appendRow, 2, 1, 2).setNumberFormat('@');
    sheet.getRange(appendRow, 1, 1, maxCol).setValues([rowVals]);
    dmLogChange_(actorName, 'Add record', typeId, { id: nextId, after: norm.record });
  }

  dmTouchTypeUpdated_(entry.row, stamp);
  return nextId;
}

function dmDeleteRecord_(typeId, recordId, actorName) {
  const entry = dmReadTypeEntries_().find((t) => t.id === typeId);
  if (!entry) throw new Error(`Data type "${typeId}" not found.`);

  const targetId = Number(recordId);
  const sheet = dmGetDataSheet_(entry, false);
  if (!sheet) throw new Error('Data sheet does not exist.');

  const records = dmReadRecords_(entry);
  const beforeRecord = records.find((r) => r._id === targetId);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error(`Record #${targetId} not found.`);

  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (Number(ids[i][0]) === targetId) {
      sheet.deleteRow(i + 2);
      dmLogChange_(actorName, 'Delete record', typeId, { id: targetId, before: beforeRecord || null });
      dmTouchTypeUpdated_(entry.row, dmNowStamp_());
      return true;
    }
  }
  throw new Error(`Record #${targetId} not found.`);
}

function dmTouchTypeUpdated_(metaRow, stamp) {
  const ss = dmGetDataSpreadsheet_();
  const sheet = dmEnsureMetaSheet_(ss);
  sheet.getRange(metaRow, 5).setNumberFormat('@').setValue(stamp);
  dmInvalidateTypeCache_();
}

function dmCreateType_(payload, actorName) {
  const existing = dmReadTypeEntries_();
  if (existing.length >= DM_APP_CONFIG.MAX_TYPES) {
    throw new Error(`Maximum ${DM_APP_CONFIG.MAX_TYPES} data types reached.`);
  }

  const name = soCleanText(payload && payload.name);
  if (!name) throw new Error('Data type name is required.');

  const startKey = soCleanText(payload && payload.startFrom);
  const preset = startKey && DM_STARTER_PRESETS[startKey] ? DM_STARTER_PRESETS[startKey] : null;
  const id = soUniqueSlug(payload && payload.id ? payload.id : name, new Set(existing.map((e) => e.id)));

  const initialSchema = preset
    ? preset.schema
    : {
        fields: [{ col: 4, key: 'id', label: 'ID', type: 'id', required: true, unique: true }],
        extras: [],
        shape: { layout: 'rows', listKey: 'items', typeValue: id }
      };

  const norm = dmNormalizeStructure(initialSchema);
  if (!norm.ok) throw new Error(norm.error);

  const stamp = dmNowStamp_();
  const ss = dmGetDataSpreadsheet_();
  const sheet = dmEnsureMetaSheet_(ss);
  const rowVals = [
    id,
    name,
    JSON.stringify(norm.schema.fields),
    stamp,
    stamp,
    '', '', 0, '', 'full',
    preset ? preset.id : '',
    '{}',
    JSON.stringify({ shape: norm.schema.shape, extras: norm.schema.extras, period: norm.schema.period, automation: norm.schema.automation }),
    0
  ];
  const nextRow = Math.max(2, sheet.getLastRow() + 1);
  sheet.getRange(nextRow, 4, 1, 2).setNumberFormat('@');
  sheet.getRange(nextRow, 1, 1, rowVals.length).setValues([rowVals]);
  dmInvalidateTypeCache_();

  const newEntry = dmReadTypeEntries_().find((t) => t.id === id);
  dmGetDataSheet_(newEntry, true);

  if (preset && typeof preset.seedRecords === 'function') {
    const seeds = preset.seedRecords();
    seeds.forEach((rec) => dmSaveRecord_(id, rec, actorName));
  }

  dmLogChange_(actorName, 'Create type', id, { name, preset: preset ? preset.id : '' });
  return id;
}

function dmSaveStructure_(typeId, payload, actorName) {
  const entry = dmReadTypeEntries_().find((t) => t.id === typeId);
  if (!entry) throw new Error(`Data type "${typeId}" not found.`);

  const merged = {
    fields: payload.fields !== undefined ? payload.fields : entry.schema.fields,
    extras: payload.extras !== undefined ? payload.extras : entry.schema.extras,
    shape: payload.shape !== undefined ? payload.shape : entry.schema.shape,
    period: payload.period !== undefined ? payload.period : entry.schema.period,
    automation: payload.automation !== undefined ? payload.automation : entry.schema.automation
  };

  const norm = dmNormalizeStructure(merged);
  if (!norm.ok) throw new Error(norm.error);

  const ss = dmGetDataSpreadsheet_();
  const metaSheet = dmEnsureMetaSheet_(ss);
  const stamp = dmNowStamp_();

  metaSheet.getRange(entry.row, 3).setValue(JSON.stringify(norm.schema.fields));
  metaSheet.getRange(entry.row, 5).setNumberFormat('@').setValue(stamp);
  metaSheet.getRange(entry.row, 13).setValue(JSON.stringify({
    shape: norm.schema.shape,
    extras: norm.schema.extras,
    period: norm.schema.period,
    automation: norm.schema.automation
  }));
  dmInvalidateTypeCache_();

  const dataSheet = dmGetDataSheet_(entry, true);
  dmWriteDataHeaders_(dataSheet, norm.schema.fields);
  dmLogChange_(actorName, 'Update structure', typeId, { fieldCount: norm.schema.fields.length });
  return true;
}

function dmSaveExtras_(typeId, extrasValues, actorName) {
  const entry = dmReadTypeEntries_().find((t) => t.id === typeId);
  if (!entry) throw new Error(`Data type "${typeId}" not found.`);

  const ss = dmGetDataSpreadsheet_();
  const metaSheet = dmEnsureMetaSheet_(ss);
  metaSheet.getRange(entry.row, 12).setValue(JSON.stringify(extrasValues || {}));
  dmTouchTypeUpdated_(entry.row, dmNowStamp_());
  dmLogChange_(actorName, 'Update document info', typeId, extrasValues || {});
  return true;
}

function dmDeleteType_(typeId, actorName) {
  const entry = dmReadTypeEntries_().find((t) => t.id === typeId);
  if (!entry) throw new Error(`Data type "${typeId}" not found.`);

  const ss = dmGetDataSpreadsheet_();
  const dataSheet = ss.getSheetByName(`data_${typeId}`);
  if (dataSheet) ss.deleteSheet(dataSheet);

  dmEnsureMetaSheet_(ss).deleteRow(entry.row);
  dmInvalidateTypeCache_();
  dmLogChange_(actorName, 'Delete type', typeId, { name: entry.name });
  return true;
}

function dmSaveList_(rawList, actorName) {
  const lists = dmReadLists_();
  const allMap = dmListsMap_();
  const norm = dmNormalizeChoiceList(rawList, allMap);
  if (!norm.ok) throw new Error(norm.error);

  const list = norm.list;
  const existing = lists.find((l) => l.id === list.id);
  const stamp = dmNowStamp_();
  const ss = dmGetDataSpreadsheet_();
  const sheet = dmEnsureListsSheet_(ss);

  const storedJson = JSON.stringify(
    list.config && (list.config.props.length > 0 || list.config.idKey !== 'id' || list.config.nameKey !== 'name' || !list.config.sendActive)
      ? { config: list.config, items: list.items }
      : list.items
  );
  const companionName = `List - ${list.name}`;

  if (existing) {
    sheet.getRange(existing.row, 2, 1, 4).setValues([[list.name, list.idType, storedJson, stamp]]);
    sheet.getRange(existing.row, 11).setValue(companionName);
  } else {
    if (lists.length >= DM_MAX_LISTS) throw new Error(`Maximum ${DM_MAX_LISTS} Choice Lists reached.`);
    const nextRow = Math.max(2, sheet.getLastRow() + 1);
    sheet.getRange(nextRow, 1, 1, DM_LISTS_HEADERS_.length).setValues([[
      list.id, list.name, list.idType, storedJson, stamp, '', '', 0, '', 0, companionName
    ]]);
  }

  dmWriteReadableListTab_(ss, companionName, list);
  dmInvalidateListCache_();
  dmLogChange_(actorName, existing ? 'Update list' : 'Create list', list.id, { count: list.items.length });
  return list.id;
}

function dmWriteReadableListTab_(ss, tabName, list) {
  let tab = ss.getSheetByName(tabName);
  if (!tab) tab = ss.insertSheet(tabName);
  tab.clearContents();
  const headers = ['ID', 'Name', 'Active', 'Item List'];
  const rows = [headers].concat(
    list.items.map((it) => [it.id, it.name, it.active !== false, it.itemList || ''])
  );
  tab.getRange(1, 1, rows.length, headers.length).setValues(rows);
  tab.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  tab.setFrozenRows(1);
}

function dmDeleteList_(listId, actorName) {
  const lists = dmReadLists_();
  const target = lists.find((l) => l.id === listId);
  if (!target) throw new Error(`Choice List "${listId}" not found.`);

  const types = dmReadTypeEntries_();
  const recordsByType = {};
  types.forEach((t) => { recordsByType[t.id] = dmReadRecords_(t); });
  const usages = dmFindListUsages(listId, types, recordsByType, lists);

  if (usages.usedByTypes.length > 0 || usages.usedByLists.length > 0) {
    throw new Error(`Cannot delete "${target.name}" — referenced by: ${usages.usedByTypes.concat(usages.usedByLists).join(', ')}.`);
  }

  const ss = dmGetDataSpreadsheet_();
  const companion = ss.getSheetByName(target.sheetName);
  if (companion) ss.deleteSheet(companion);
  dmEnsureListsSheet_(ss).deleteRow(target.row);
  dmInvalidateListCache_();
  dmLogChange_(actorName, 'Delete list', listId, { name: target.name });
  return true;
}

function dmLogChange_(actorName, action, target, detail) {
  try {
    const ss = dmGetDataSpreadsheet_();
    let sheet = ss.getSheetByName(DM_APP_CONFIG.LOG_SHEET);
    if (!sheet) {
      sheet = ss.insertSheet(DM_APP_CONFIG.LOG_SHEET);
      sheet.getRange(1, 1, 1, DM_LOG_HEADERS_.length).setValues([DM_LOG_HEADERS_]).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }

    const detailStr = JSON.stringify(detail || {}).slice(0, 4000);
    const nextRow = Math.max(2, sheet.getLastRow() + 1);
    sheet.getRange(nextRow, 1, 1, 5).setNumberFormat('@').setValues([[
      dmNowStamp_(), actorName || 'System', action, target || '', detailStr
    ]]);

    if (nextRow > DM_APP_CONFIG.MAX_LOG_ROWS) {
      sheet.deleteRows(2, DM_APP_CONFIG.LOG_TRIM_ROWS);
    }
  } catch (err) {
    console.warn('DataManager _Log write skipped:', err && err.message ? err.message : err);
  }
}

function dmReadLog_(limit = 200) {
  const ss = dmGetDataSpreadsheet_();
  const sheet = ss.getSheetByName(DM_APP_CONFIG.LOG_SHEET);
  if (!sheet) return [];

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const count = Math.min(limit, lastRow - 1);
  const startRow = lastRow - count + 1;
  const rows = sheet.getRange(startRow, 1, count, 5).getValues();
  const entries = [];

  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    let parsedDetail = null;
    try { parsedDetail = JSON.parse(dmCellText_(r[4]) || 'null'); } catch (err) {}
    const action = dmCellText_(r[2]);
    entries.push({
      row: startRow + i,
      timestamp: dmCellText_(r[0]),
      actor: dmCellText_(r[1]),
      action,
      type: dmCellText_(r[3]),
      detail: parsedDetail,
      canRestore: (action === 'Update record' || action === 'Delete record') && Boolean(parsedDetail && parsedDetail.before)
    });
  }
  return entries;
}

function dmRestoreFromLog_(logRow, actorName) {
  const ss = dmGetDataSpreadsheet_();
  const sheet = ss.getSheetByName(DM_APP_CONFIG.LOG_SHEET);
  if (!sheet || logRow < 2 || logRow > sheet.getLastRow()) {
    throw new Error('Log entry not found.');
  }

  const row = sheet.getRange(logRow, 1, 1, 5).getValues()[0];
  const action = dmCellText_(row[2]);
  const typeId = dmCellText_(row[3]);
  const detail = JSON.parse(dmCellText_(row[4]) || '{}');

  if (!detail || !detail.before) {
    throw new Error('This log entry cannot be restored.');
  }

  if (action === 'Update record') {
    const payload = Object.assign({}, detail.before, { _id: detail.id });
    dmSaveRecord_(typeId, payload, actorName);
  } else if (action === 'Delete record') {
    const payload = Object.assign({}, detail.before);
    delete payload._id;
    dmSaveRecord_(typeId, payload, actorName);
  } else {
    throw new Error(`Unsupported restore action: ${action}`);
  }

  dmLogChange_(actorName, 'Restore record', typeId, { fromRow: logRow, originalAction: action, id: detail.id });
  return true;
}
