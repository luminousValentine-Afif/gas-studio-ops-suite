/**
 * @fileoverview Resilient 5-stage GAS cache/last-good adapter for Project & People directories.
 * Cascade: In-Execution Memo -> CacheService (5m) -> Auth Sheet -> Last-Good ScriptProperty -> null.
 */

const SO_DIR_CACHE_TTL_SEC_ = 300;
const SO_DIR_FAIL_TTL_SEC_ = 60;

const SO_PROJ_CACHE_KEY_ = 'STUDIOOPS_PROJECTS_V1';
const SO_PROJ_FAIL_KEY_ = 'STUDIOOPS_PROJECTS_FAIL_V1';
const SO_PROJ_LAST_GOOD_KEY_ = 'STUDIOOPS_PROJECTS_LAST_GOOD';

const SO_PEOPLE_CACHE_KEY_ = 'STUDIOOPS_PEOPLE_V1';
const SO_PEOPLE_FAIL_KEY_ = 'STUDIOOPS_PEOPLE_FAIL_V1';
const SO_PEOPLE_LAST_GOOD_KEY_ = 'STUDIOOPS_PEOPLE_LAST_GOOD';

let soProjectDirMemo_ = null;
let soPeopleDirMemo_ = null;

/**
 * Reads the shared Project directory using the 5-stage resilient cascade.
 * @returns {{ projects: SoProjectEntry[]|null, source: 'sheet'|'lastGood'|'none', cached: boolean, error: string }}
 */
function readProjectDirectory_() {
  if (!soProjectDirMemo_) {
    soProjectDirMemo_ = loadProjectDirectory_();
  }
  return soProjectDirMemo_;
}

/**
 * Reads a project-specific setting value for a given System ID.
 * @param {SoProjectEntry|null|undefined} project
 * @param {string} systemId
 * @param {string} key
 * @returns {string}
 */
function projectDirSetting_(project, systemId, key) {
  return soGetProjectSetting(project, systemId, key);
}

/**
 * Clears in-execution memo and ScriptCache for ProjectDirectory.
 */
function clearProjectDirectoryCache_() {
  soProjectDirMemo_ = null;
  try {
    const cache = CacheService.getScriptCache();
    cache.remove(SO_PROJ_CACHE_KEY_);
    cache.remove(SO_PROJ_FAIL_KEY_);
  } catch (err) {
    // Ignore cache errors
  }
}

/**
 * Reads the shared People directory using the 5-stage resilient cascade.
 * @returns {{ people: SoPersonEntry[]|null, source: 'sheet'|'lastGood'|'none', cached: boolean, error: string }}
 */
function readPeopleDirectory_() {
  if (!soPeopleDirMemo_) {
    soPeopleDirMemo_ = loadPeopleDirectory_();
  }
  return soPeopleDirMemo_;
}

/**
 * Clears in-execution memo and ScriptCache for PeopleDirectory.
 */
function clearPeopleDirectoryCache_() {
  soPeopleDirMemo_ = null;
  try {
    const cache = CacheService.getScriptCache();
    cache.remove(SO_PEOPLE_CACHE_KEY_);
    cache.remove(SO_PEOPLE_FAIL_KEY_);
  } catch (err) {
    // Ignore cache errors
  }
}

function loadProjectDirectory_() {
  const cache = CacheService.getScriptCache();

  try {
    const cached = cache.get(SO_PROJ_CACHE_KEY_);
    if (cached) {
      return { projects: JSON.parse(cached), source: 'sheet', cached: true, error: '' };
    }
    const failReason = cache.get(SO_PROJ_FAIL_KEY_);
    if (failReason) {
      return fallbackLastGoodProjects_(failReason);
    }
  } catch (err) {
    // Proceed to sheet read
  }

  try {
    const ss = soOpenSpreadsheetMemo_(soGetAuthSpreadsheetId_());
    const projectRows = soReadSheetMatrix_(ss, 'Projects');
    const settingsRows = soReadSheetMatrix_(ss, 'ProjectSettings');
    const parsed = soParseProjectsDirectory(projectRows, settingsRows);

    if (!parsed.ok || !parsed.projects) {
      throw new Error(parsed.error || 'Projects directory validation failed.');
    }

    const serialized = JSON.stringify(parsed.projects);
    try {
      cache.put(SO_PROJ_CACHE_KEY_, serialized, SO_DIR_CACHE_TTL_SEC_);
    } catch (err) {}
    try {
      PropertiesService.getScriptProperties().setProperty(SO_PROJ_LAST_GOOD_KEY_, serialized);
    } catch (err) {}

    return { projects: parsed.projects, source: 'sheet', cached: false, error: '' };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    console.warn('StudioOps ProjectDirectory fallback:', msg);
    try {
      cache.put(SO_PROJ_FAIL_KEY_, msg, SO_DIR_FAIL_TTL_SEC_);
    } catch (cacheErr) {}
    return fallbackLastGoodProjects_(msg);
  }
}

function fallbackLastGoodProjects_(errorMessage) {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(SO_PROJ_LAST_GOOD_KEY_);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return { projects: parsed, source: 'lastGood', cached: false, error: errorMessage || '' };
      }
    }
  } catch (err) {}

  return { projects: null, source: 'none', cached: false, error: errorMessage || '' };
}

function loadPeopleDirectory_() {
  const cache = CacheService.getScriptCache();

  try {
    const cached = cache.get(SO_PEOPLE_CACHE_KEY_);
    if (cached) {
      return { people: JSON.parse(cached), source: 'sheet', cached: true, error: '' };
    }
    const failReason = cache.get(SO_PEOPLE_FAIL_KEY_);
    if (failReason) {
      return fallbackLastGoodPeople_(failReason);
    }
  } catch (err) {
    // Proceed to sheet read
  }

  try {
    const ss = soOpenSpreadsheetMemo_(soGetAuthSpreadsheetId_());
    const userRows = soReadSheetMatrix_(ss, 'Users');
    const projDir = readProjectDirectory_();
    const knownProjectIds = projDir.projects ? projDir.projects.map((p) => p.id) : null;

    const parsed = soParsePeopleDirectory(userRows, knownProjectIds);
    if (!parsed.ok || !parsed.people) {
      throw new Error(parsed.error || 'People directory validation failed.');
    }

    const serialized = JSON.stringify(parsed.people);
    try {
      cache.put(SO_PEOPLE_CACHE_KEY_, serialized, SO_DIR_CACHE_TTL_SEC_);
    } catch (err) {}
    try {
      PropertiesService.getScriptProperties().setProperty(SO_PEOPLE_LAST_GOOD_KEY_, serialized);
    } catch (err) {}

    return { people: parsed.people, source: 'sheet', cached: false, error: '' };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    console.warn('StudioOps PeopleDirectory fallback:', msg);
    try {
      cache.put(SO_PEOPLE_FAIL_KEY_, msg, SO_DIR_FAIL_TTL_SEC_);
    } catch (cacheErr) {}
    return fallbackLastGoodPeople_(msg);
  }
}

function fallbackLastGoodPeople_(errorMessage) {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(SO_PEOPLE_LAST_GOOD_KEY_);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return { people: parsed, source: 'lastGood', cached: false, error: errorMessage || '' };
      }
    }
  } catch (err) {}

  return { people: null, source: 'none', cached: false, error: errorMessage || '' };
}
