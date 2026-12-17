/**
 * @fileoverview Pure Project & People directory parsers and validators.
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

/**
 * @typedef {Object} SoProjectEntry
 * @property {string} id
 * @property {string} code
 * @property {string} name
 * @property {boolean} active
 * @property {number|null} sortOrder
 * @property {Object<string, Object<string, string>>} settings
 */

/**
 * @typedef {Object} SoProjectDirectoryResult
 * @property {boolean} ok
 * @property {SoProjectEntry[]|null} projects
 * @property {string} error
 */

/**
 * @typedef {Object} SoPersonEntry
 * @property {string} userId
 * @property {string} name
 * @property {string} division
 * @property {string[]} projects
 * @property {boolean|null} dailyReport
 * @property {boolean|null} assetPic
 */

/**
 * @typedef {Object} SoPeopleDirectoryResult
 * @property {boolean} ok
 * @property {SoPersonEntry[]|null} people
 * @property {string} error
 */

const SO_DIR_ID_REGEX = /^[A-Z][A-Z0-9]{1,9}$/;
const SO_DIR_FALSE_SET = ['FALSE', 'NO', 'N', '0', 'INACTIVE', 'ARCHIVED'];
const SO_DIR_TRUE_SET = ['TRUE', 'YES', 'Y', '1', 'ACTIVE'];

/**
 * Internal string cleaner for standalone usage without requiring import coupling.
 * @param {*} value
 * @returns {string}
 */
function soDirClean_(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

/**
 * Internal accent-folding name normalizer.
 * @param {*} name
 * @returns {string}
 */
function soDirNameKey_(name) {
  return soDirClean_(name)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Parses Projects and optional ProjectSettings sheet matrices into validated entries.
 * Rejects the entire sheet if any project row has an invalid/duplicate ID or code.
 * @param {Array<Array<*>>} projectRows
 * @param {Array<Array<*>>} [settingsRows=[]]
 * @returns {SoProjectDirectoryResult}
 */
function soParseProjectsDirectory(projectRows, settingsRows = []) {
  if (!Array.isArray(projectRows) || projectRows.length < 2) {
    return { ok: false, projects: null, error: 'Projects tab is empty.' };
  }

  const headers = projectRows[0].map((h) => soDirClean_(h));
  const idxId = headers.indexOf('Project ID');
  const idxCode = headers.indexOf('Code');
  const idxName = headers.indexOf('Name');
  const idxActive = headers.indexOf('Active');
  const idxSort = headers.indexOf('Sort Order');

  if (idxId < 0) {
    return { ok: false, projects: null, error: 'Missing required "Project ID" column in Projects tab.' };
  }

  const seenIds = {};
  const seenCodes = {};
  const projects = [];

  for (let r = 1; r < projectRows.length; r++) {
    const row = projectRows[r] || [];
    const isBlank = row.every((cell) => soDirClean_(cell) === '');
    if (isBlank) continue;

    const id = soDirClean_(row[idxId]).toUpperCase();
    if (!SO_DIR_ID_REGEX.test(id)) {
      return { ok: false, projects: null, error: `Row ${r + 1}: Invalid Project ID "${id}".` };
    }
    if (seenIds[id]) {
      return { ok: false, projects: null, error: `Row ${r + 1}: Duplicate Project ID "${id}".` };
    }
    seenIds[id] = true;

    const code = (idxCode >= 0 ? soDirClean_(row[idxCode]).toUpperCase() : '') || id;
    if (!SO_DIR_ID_REGEX.test(code)) {
      return { ok: false, projects: null, error: `Row ${r + 1}: Invalid Code "${code}".` };
    }
    if (seenCodes[code]) {
      return { ok: false, projects: null, error: `Row ${r + 1}: Duplicate display Code "${code}".` };
    }
    seenCodes[code] = true;

    const name = idxName >= 0 ? soDirClean_(row[idxName]) : '';
    if (!name) {
      return { ok: false, projects: null, error: `Row ${r + 1}: Missing Name for project "${id}".` };
    }

    const activeText = idxActive >= 0 ? soDirClean_(row[idxActive]).toUpperCase() : '';
    const active = SO_DIR_FALSE_SET.indexOf(activeText) < 0;

    let sortOrder = null;
    if (idxSort >= 0) {
      const sortText = soDirClean_(row[idxSort]);
      if (sortText !== '') {
        const parsedSort = Number(sortText);
        if (!Number.isFinite(parsedSort)) {
          return { ok: false, projects: null, error: `Row ${r + 1}: Sort Order "${sortText}" is not a number.` };
        }
        sortOrder = parsedSort;
      }
    }

    projects.push({
      id,
      code,
      name,
      active,
      sortOrder,
      rowIndex: r,
      settings: {}
    });
  }

  if (projects.length === 0) {
    return { ok: false, projects: null, error: 'No valid projects found in Projects tab.' };
  }

  // Attach ProjectSettings if available
  if (Array.isArray(settingsRows) && settingsRows.length >= 2) {
    const sHeaders = settingsRows[0].map((h) => soDirClean_(h));
    const sId = sHeaders.indexOf('Project ID');
    const sSys = sHeaders.indexOf('System ID');
    const sKey = sHeaders.indexOf('Key');
    const sVal = sHeaders.indexOf('Value');

    if (sId >= 0 && sSys >= 0 && sKey >= 0 && sVal >= 0) {
      const byId = {};
      projects.forEach((p) => { byId[p.id] = p; });

      for (let r = 1; r < settingsRows.length; r++) {
        const row = settingsRows[r] || [];
        const pid = soDirClean_(row[sId]).toUpperCase();
        const sysId = soDirClean_(row[sSys]);
        const key = soDirClean_(row[sKey]);
        const val = soDirClean_(row[sVal]);
        if (!pid || !sysId || !key || !byId[pid]) continue;
        if (!byId[pid].settings[sysId]) byId[pid].settings[sysId] = {};
        byId[pid].settings[sysId][key] = val;
      }
    }
  }

  projects.sort((a, b) => {
    const sa = a.sortOrder === null ? Number.MAX_SAFE_INTEGER : a.sortOrder;
    const sb = b.sortOrder === null ? Number.MAX_SAFE_INTEGER : b.sortOrder;
    return sa !== sb ? sa - sb : a.rowIndex - b.rowIndex;
  });

  const cleanProjects = projects.map(({ rowIndex, ...rest }) => rest);
  return { ok: true, projects: cleanProjects, error: '' };
}

/**
 * Safely reads a per-system setting value from a project entry.
 * @param {SoProjectEntry|null|undefined} project
 * @param {string} systemId
 * @param {string} key
 * @returns {string}
 */
function soGetProjectSetting(project, systemId, key) {
  const sys = soDirClean_(systemId);
  if (!project || !project.settings || !sys) return '';
  const bySystem = project.settings[sys];
  if (!bySystem || !Object.prototype.hasOwnProperty.call(bySystem, key)) return '';
  return bySystem[key];
}

/**
 * Parses Users sheet matrix into validated active PeopleDirectory entries.
 * Strips sensitive fields (Email, Job) from the cached projection.
 * @param {Array<Array<*>>} userRows
 * @param {string[]|null} [knownProjectIds=null]
 * @returns {SoPeopleDirectoryResult}
 */
function soParsePeopleDirectory(userRows, knownProjectIds = null) {
  if (!Array.isArray(userRows) || userRows.length < 2) {
    return { ok: false, people: null, error: 'Users tab is empty.' };
  }

  const headers = userRows[0].map((h) => soDirClean_(h));
  const idxUserId = headers.indexOf('User ID');
  const idxName = headers.indexOf('Display Name');
  const idxDivision = headers.indexOf('Division');
  const idxActive = headers.indexOf('Active');
  const idxProjects = headers.indexOf('Projects');
  const idxDailyReport = headers.indexOf('Daily Report');
  const idxAssetPic = headers.indexOf('Asset PIC');

  if (idxName < 0 || idxProjects < 0) {
    return {
      ok: false,
      people: null,
      error: 'Missing required "Display Name" or "Projects" column in Users tab.'
    };
  }

  const knownSet = Array.isArray(knownProjectIds) && knownProjectIds.length > 0
    ? new Set(knownProjectIds.map((p) => soDirClean_(p).toUpperCase()))
    : null;

  const projectNameKeys = new Set();
  const dailyReportNameKeys = new Set();
  const assetPicNameKeys = new Set();
  const people = [];
  let anyHasProjects = false;

  for (let r = 1; r < userRows.length; r++) {
    const row = userRows[r] || [];
    const isBlank = row.every((cell) => soDirClean_(cell) === '');
    if (isBlank) continue;

    const activeText = idxActive >= 0 ? soDirClean_(row[idxActive]).toUpperCase() : 'TRUE';
    if (SO_DIR_TRUE_SET.indexOf(activeText) < 0) continue;

    const userId = idxUserId >= 0 ? soDirClean_(row[idxUserId]) : `ROW_${r + 1}`;
    const name = soDirClean_(row[idxName]) || userId;
    const division = idxDivision >= 0 ? soDirClean_(row[idxDivision]) : '';
    const nameKey = soDirNameKey_(name);

    const rawProjects = soDirClean_(row[idxProjects]);
    const projects = [];
    if (rawProjects) {
      const tokens = rawProjects.split(',');
      for (let t = 0; t < tokens.length; t++) {
        const pid = soDirClean_(tokens[t]).toUpperCase();
        if (!pid) continue;
        if (!SO_DIR_ID_REGEX.test(pid)) {
          return { ok: false, people: null, error: `Row ${r + 1}: Invalid project ID "${pid}" for "${name}".` };
        }
        if (knownSet && !knownSet.has(pid)) {
          return { ok: false, people: null, error: `Row ${r + 1}: Unknown project ID "${pid}" for "${name}".` };
        }
        if (projects.indexOf(pid) < 0) projects.push(pid);
      }
    }

    if (projects.length > 0) {
      anyHasProjects = true;
      if (projectNameKeys.has(nameKey)) {
        return { ok: false, people: null, error: `Row ${r + 1}: Duplicate active Display Name "${name}".` };
      }
      projectNameKeys.add(nameKey);
    }

    let dailyReport = null;
    if (idxDailyReport >= 0) {
      dailyReport = SO_DIR_TRUE_SET.indexOf(soDirClean_(row[idxDailyReport]).toUpperCase()) >= 0;
      if (dailyReport) {
        if (dailyReportNameKeys.has(nameKey)) {
          return { ok: false, people: null, error: `Row ${r + 1}: Duplicate Daily Report name "${name}".` };
        }
        dailyReportNameKeys.add(nameKey);
      }
    }

    let assetPic = null;
    if (idxAssetPic >= 0) {
      assetPic = SO_DIR_TRUE_SET.indexOf(soDirClean_(row[idxAssetPic]).toUpperCase()) >= 0;
      if (assetPic) {
        if (assetPicNameKeys.has(nameKey)) {
          return { ok: false, people: null, error: `Row ${r + 1}: Duplicate Asset PIC name "${name}".` };
        }
        assetPicNameKeys.add(nameKey);
      }
    }

    people.push({
      userId,
      name,
      division,
      projects,
      dailyReport,
      assetPic
    });
  }

  if (!anyHasProjects) {
    return { ok: false, people: null, error: 'No active users have assigned Projects.' };
  }

  return { ok: true, people, error: '' };
}

/**
 * Groups active people assigned to projects by division name.
 * @param {SoPersonEntry[]} people
 * @param {string[]} [divisions=['Game Designer', 'Artist', 'Programmer']]
 * @returns {Object<string, string[]>}
 */
function soGroupAssigneesByDivision(people, divisions = ['Game Designer', 'Artist', 'Programmer']) {
  const grouped = {};
  divisions.forEach((div) => { grouped[div] = []; });

  (Array.isArray(people) ? people : []).forEach((person) => {
    if (!person || !person.projects || person.projects.length === 0) return;
    if (!Object.prototype.hasOwnProperty.call(grouped, person.division)) return;
    if (grouped[person.division].indexOf(person.name) < 0) {
      grouped[person.division].push(person.name);
    }
  });

  return grouped;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    soParseProjectsDirectory,
    soGetProjectSetting,
    soParsePeopleDirectory,
    soGroupAssigneesByDivision
  };
}
