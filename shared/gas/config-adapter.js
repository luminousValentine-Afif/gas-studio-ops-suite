/**
 * @fileoverview Google Apps Script infrastructure helpers (PropertiesService, SpreadsheetApp, LockService).
 * Internal helpers end with '_' so Apps Script does not expose them to google.script.run.
 */

const soSpreadsheetMemo_ = {};
let soScriptLockDepth_ = 0;

/**
 * Reads a Script Property, optionally throwing if missing.
 * @param {string} key
 * @param {boolean} [required=false]
 * @returns {string}
 */
function soGetScriptProp_(key, required = false) {
  const value = soCleanText(PropertiesService.getScriptProperties().getProperty(key));
  if (required && !value) {
    throw new Error(`Script Property "${key}" is not configured.`);
  }
  return value;
}

/**
 * Returns the centralized Auth & Directory Spreadsheet ID.
 * @returns {string}
 */
function soGetAuthSpreadsheetId_() {
  return soGetScriptProp_('WEB_AUTH_SPREADSHEET_ID', true);
}

/**
 * Returns the registered System ID for the running web app.
 * @returns {string}
 */
function soGetAuthSystemId_() {
  return soGetScriptProp_('WEB_AUTH_SYSTEM_ID', true);
}

/**
 * Opens a Google Spreadsheet once per execution and memoizes the handle.
 * @param {string} spreadsheetId
 * @returns {GoogleAppsScript.Spreadsheet.Spreadsheet}
 */
function soOpenSpreadsheetMemo_(spreadsheetId) {
  const id = soCleanText(spreadsheetId);
  if (!id) throw new Error('Spreadsheet ID cannot be empty.');
  if (!soSpreadsheetMemo_[id]) {
    soSpreadsheetMemo_[id] = SpreadsheetApp.openById(id);
  }
  return soSpreadsheetMemo_[id];
}

/**
 * Reads all display values from a named sheet tab as a 2D string matrix.
 * Returns [] if the tab is missing or empty.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} sheetName
 * @returns {string[][]}
 */
function soReadSheetMatrix_(ss, sheetName) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return [];

  return sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
}

/**
 * Re-entrant Script Lock wrapper ensuring atomic multi-step sheet mutations.
 * @template T
 * @param {function(): T} fn
 * @param {number} [waitMs=30000]
 * @returns {T}
 */
function soWithScriptLock_(fn, waitMs = 30000) {
  if (soScriptLockDepth_ > 0) {
    soScriptLockDepth_++;
    try {
      return fn();
    } finally {
      soScriptLockDepth_--;
    }
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(waitMs)) {
    throw new Error('Server is busy processing another write. Please retry in a few seconds.');
  }

  soScriptLockDepth_ = 1;
  try {
    return fn();
  } finally {
    soScriptLockDepth_ = 0;
    try {
      SpreadsheetApp.flush();
    } catch (flushErr) {
      // Ignore flush failures during cleanup
    }
    lock.releaseLock();
  }
}
