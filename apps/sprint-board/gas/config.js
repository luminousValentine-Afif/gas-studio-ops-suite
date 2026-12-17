/**
 * @fileoverview Configuration, project registry, and shared directory integration for Sprint Plan Board.
 */

const SPB_CONFIG = {
  APP_TITLE: 'StudioOps Sprint Plan Board',
  get SPREADSHEET_ID() {
    return soGetScriptProp_('PLANNING_SPREADSHEET_ID', true);
  },
  TARGET_BUILD_SHEET: 'TargetBuild',
  REFERENCE_LINKS_SHEET: 'ReferenceLinks'
};

const SPB_PROJECT_REGISTRY = {
  ORB: {
    code: 'ORB',
    shortName: 'ORB',
    displayName: 'Orbital Drift',
    logSheetName: 'LogORB',
    enabled: true
  },
  KNG: {
    code: 'KNG',
    shortName: 'KNG',
    displayName: 'Kingdom Craft',
    logSheetName: 'LogKNG',
    enabled: true
  },
  VLT: {
    code: 'VLT',
    shortName: 'VLT',
    displayName: 'Volt Runner',
    logSheetName: 'LogVLT',
    enabled: true
  }
};

const SPB_FALLBACK_ASSIGNEES = {
  'Game Designer': ['Maya Lin'],
  Artist: ["Liam O'Connor", 'Priya Nair'],
  Programmer: ['Noah Kim', 'Sofia Patel']
};

function spbGetProjectConfig_(projectCode) {
  const code = spbClean(projectCode).toUpperCase();
  const entry = SPB_PROJECT_REGISTRY[code];
  return entry && entry.enabled !== false ? entry : null;
}

function spbGetProjectList_() {
  const codes = Object.keys(SPB_PROJECT_REGISTRY).filter((c) => SPB_PROJECT_REGISTRY[c].enabled !== false);
  let shared = null;
  try {
    shared = readProjectDirectory_().projects;
  } catch (err) {
    shared = null;
  }

  const byId = {};
  (shared || []).forEach((p) => { byId[p.id] = p; });

  const ordered = shared
    ? shared.filter((p) => p.active && codes.indexOf(p.id) >= 0).map((p) => p.id)
        .concat(codes.filter((c) => !byId[c]))
    : codes;

  return ordered.map((code) => {
    const reg = SPB_PROJECT_REGISTRY[code];
    const dir = byId[code];
    return {
      code: reg.code,
      shortName: (dir && dir.code) || reg.shortName,
      displayName: (dir && dir.name) || reg.displayName,
      logSheetName: reg.logSheetName
    };
  });
}

function spbGetAssigneeOptions_() {
  try {
    const peopleDir = readPeopleDirectory_();
    if (peopleDir && Array.isArray(peopleDir.people) && peopleDir.people.length > 0) {
      return soGroupAssigneesByDivision(peopleDir.people, SPB_DIVISIONS);
    }
  } catch (err) {}

  return JSON.parse(JSON.stringify(SPB_FALLBACK_ASSIGNEES));
}
