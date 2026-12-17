/**
 * @fileoverview Configuration and multi-project resolution for StudioOps Data Manager.
 */

const DM_APP_CONFIG = {
  APP_TITLE: 'StudioOps Data Manager',
  TIMEZONE: 'UTC',
  DATA_SPREADSHEET_PREFIX: 'StudioOps Data Manager - Data',
  META_SHEET: '_Types',
  LISTS_SHEET: '_Lists',
  LOG_SHEET: '_Log',
  MAX_TYPES: 30,
  MAX_LOG_ROWS: 3000,
  LOG_TRIM_ROWS: 500,
  DATETIME_OFFSET_HOURS: 8,
  PUBLISH_DOC_ID: 'current',
  DEV_SUFFIX: '_dev',
  MAX_DOC_BYTES: 900000,
  PROTECTED_COLLECTIONS: ['events']
};

const DM_SEED_PROJECTS = [
  { code: 'ORB', label: 'ORB', name: 'Orbital Drift', firebaseProjectId: '', archived: false },
  { code: 'KNG', label: 'KNG', name: 'Kingdom Craft', firebaseProjectId: '', archived: false },
  { code: 'VLT', label: 'VLT', name: 'Volt Runner', firebaseProjectId: '', archived: false }
];

const DM_FIREBASE_ID_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const DM_PROJECT_SETTING_KEY = 'Firebase Project ID';

let dmActiveProjectCode_ = 'ORB';

function dmReadProjects_() {
  const dir = readProjectDirectory_();
  const systemId = soGetScriptProp_('WEB_AUTH_SYSTEM_ID', false);

  if (dir && Array.isArray(dir.projects) && dir.projects.length > 0) {
    return dir.projects.map((p) => ({
      code: p.id,
      label: p.code || p.id,
      name: p.name,
      archived: p.active === false,
      firebaseProjectId: projectDirSetting_(p, systemId, DM_PROJECT_SETTING_KEY)
    }));
  }

  try {
    const raw = soGetScriptProp_('DM_PROJECTS', false);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((p) => ({
          code: String(p.code || '').toUpperCase(),
          label: p.label || String(p.code || '').toUpperCase(),
          name: p.name || String(p.code || ''),
          archived: p.archived === true,
          firebaseProjectId: soCleanText(p.firebaseProjectId)
        }));
      }
    }
  } catch (err) {}

  return DM_SEED_PROJECTS.slice();
}

function dmGetProject_(code) {
  const wanted = soCleanText(code).toUpperCase();
  return dmReadProjects_().find((p) => p.code === wanted) || null;
}

function dmFirebaseIdOf_(project) {
  if (project && project.firebaseProjectId) return project.firebaseProjectId;
  return soGetScriptProp_('FIREBASE_PROJECT_ID', false);
}

function dmProjectsForClient_() {
  return dmReadProjects_()
    .filter((p) => !p.archived)
    .map((p) => {
      const fb = dmFirebaseIdOf_(p);
      return {
        code: p.code,
        label: p.label,
        name: p.name,
        firebaseProjectId: fb,
        firebaseReady: DM_FIREBASE_ID_PATTERN.test(fb)
      };
    });
}

function dmUseProject_(code) {
  const project = dmGetProject_(code);
  if (!project) throw new Error('Unknown project code.');
  if (project.archived) throw new Error(`Project "${project.label}" is archived.`);

  if (dmActiveProjectCode_ !== project.code) {
    dmActiveProjectCode_ = project.code;
    dmInvalidateAllCaches_();
  }
  return project;
}

function dmActiveProject_() {
  return dmGetProject_(dmActiveProjectCode_) || { code: dmActiveProjectCode_, label: dmActiveProjectCode_, name: dmActiveProjectCode_, firebaseProjectId: '' };
}

function dmStorePropKey_(code) {
  return `DATA_SPREADSHEET_ID_${String(code || dmActiveProjectCode_).toUpperCase()}`;
}

function dmGetClientConfig_() {
  return {
    appTitle: DM_APP_CONFIG.APP_TITLE,
    maxTypes: DM_APP_CONFIG.MAX_TYPES,
    maxFields: DM_MAX_FIELDS,
    maxExtras: DM_MAX_EXTRAS,
    maxSequence: DM_MAX_SEQUENCE,
    maxListItems: DM_MAX_LIST_ITEMS,
    maxListProps: DM_MAX_LIST_PROPS,
    keyPattern: DM_KEY_PATTERN.source,
    fieldTypes: DM_FIELD_TYPES,
    autoRules: DM_AUTO_RULES,
    automations: Object.keys(DM_AUTOMATION_KINDS).map((k) => DM_AUTOMATION_KINDS[k]),
    starts: dmGetStarterCatalog()
  };
}
