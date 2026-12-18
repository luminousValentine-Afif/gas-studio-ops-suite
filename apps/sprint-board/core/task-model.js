/**
 * @fileoverview Pure Sprint Board task models, division totals, and TargetBuild / ReferenceLinks parsers.
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

const SPB_DIVISIONS = ['Game Designer', 'Artist', 'Programmer'];
const SPB_UNASSIGNED = 'Unassigned';

/**
 * @typedef {Object} SpbDivisionDetail
 * @property {string} assignee
 * @property {string} dod
 * @property {number|null} point
 */

/**
 * @typedef {Object} SpbTask
 * @property {string} id
 * @property {string} category
 * @property {string} name
 * @property {boolean} picked
 * @property {Object<string, SpbDivisionDetail>} divisions
 * @property {number} order
 */

/**
 * @typedef {Object} SpbTargetBuild
 * @property {string} sprint
 * @property {string} project
 * @property {string} targetVersion
 * @property {string} releaseDate
 * @property {string} goals
 * @property {string} notes
 */

/**
 * @typedef {Object} SpbReferenceLink
 * @property {string} project
 * @property {string} image
 * @property {string} feedback
 * @property {string} polish
 */

/**
 * @typedef {Object} SpbChangeOp
 * @property {'add'|'update'|'delete'} op
 * @property {string} key
 * @property {string} [sid]
 * @property {SpbTask|null} [base]
 * @property {SpbTask|null} [next]
 */

/**
 * Trims a value to a string safely.
 * @param {*} value
 * @returns {string}
 */
function spbClean(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

/**
 * Canonical case-insensitive identity key for matching tasks across divisions and saves.
 * @param {string} category
 * @param {string} name
 * @returns {string}
 */
function spbTaskKey(category, name) {
  return `${spbClean(category).toLowerCase()}|${spbClean(name).toLowerCase()}`;
}

/**
 * Normalizes assignee display name, mapping 'Unassigned' to ''.
 * @param {*} assignee
 * @returns {string}
 */
function spbNormalizeAssignee(assignee) {
  const clean = spbClean(assignee);
  if (!clean || clean.toLowerCase() === SPB_UNASSIGNED.toLowerCase()) return '';
  return clean;
}

/**
 * Normalizes story point values (non-negative finite number or null).
 * @param {*} point
 * @returns {number|null}
 */
function spbNormalizePoint(point) {
  if (point === '' || point === null || point === undefined) return null;
  const num = Number(point);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100) / 100;
}

/**
 * Normalizes one division's detail object.
 * @param {Object|null|undefined} raw
 * @returns {SpbDivisionDetail}
 */
function spbNormalizeDivisionDetail(raw) {
  const src = raw || {};
  return {
    assignee: spbNormalizeAssignee(src.assignee),
    dod: spbClean(src.dod),
    point: spbNormalizePoint(src.point)
  };
}

/**
 * Normalizes a full task entity, preserving only valid divisions.
 * @param {Object} raw
 * @param {number} [fallbackOrder=0]
 * @returns {SpbTask}
 */
function spbNormalizeTask(raw, fallbackOrder = 0) {
  const src = raw || {};
  const divisions = {};
  const rawDivs = src.divisions || {};

  SPB_DIVISIONS.forEach((div) => {
    if (rawDivs[div]) {
      divisions[div] = spbNormalizeDivisionDetail(rawDivs[div]);
    }
  });

  const hasOrder =
    src.order !== '' &&
    src.order !== null &&
    src.order !== undefined &&
    typeof src.order !== 'boolean';
  const parsedOrder = hasOrder ? Number(src.order) : NaN;

  return {
    id: spbClean(src.id),
    category: spbClean(src.category),
    name: spbClean(src.name),
    picked: Boolean(src.picked),
    divisions,
    order: Number.isFinite(parsedOrder) ? parsedOrder : fallbackOrder
  };
}

/**
 * Deep-clones a normalized task without mutating the source.
 * @param {SpbTask|null|undefined} task
 * @returns {SpbTask|null}
 */
function spbCloneTask(task) {
  if (!task) return null;
  return spbNormalizeTask(JSON.parse(JSON.stringify(task)), task.order || 0);
}

/**
 * Computes picked points, Point Not Pick totals, and task counts per division & assignee.
 * @param {SpbTask[]} tasks
 * @returns {{
 *   byDivision: Object<string, { pickedPoints: number, notPickedPoints: number, pickedCount: number, notPickedCount: number, byAssignee: Object<string, { pickedPoints: number, notPickedPoints: number }> }>,
 *   noDivision: { pickedCount: number, notPickedCount: number }
 * }}
 */
function spbComputeDivisionTotals(tasks) {
  const byDivision = {};
  SPB_DIVISIONS.forEach((div) => {
    byDivision[div] = { pickedPoints: 0, notPickedPoints: 0, pickedCount: 0, notPickedCount: 0, byAssignee: {} };
  });
  const noDivision = { pickedCount: 0, notPickedCount: 0 };

  (Array.isArray(tasks) ? tasks : []).forEach((task) => {
    if (!task || typeof task !== 'object') return;
    const divs = task.divisions || {};
    const activeDivs = SPB_DIVISIONS.filter((d) => Boolean(divs[d]));

    if (activeDivs.length === 0) {
      if (task.picked) noDivision.pickedCount++;
      else noDivision.notPickedCount++;
      return;
    }

    activeDivs.forEach((div) => {
      const detail = divs[div];
      const pts = spbNormalizePoint(detail.point) || 0;
      const assigneeKey = spbNormalizeAssignee(detail.assignee) || SPB_UNASSIGNED;
      const bucket = byDivision[div];

      if (!Object.prototype.hasOwnProperty.call(bucket.byAssignee, assigneeKey)) {
        bucket.byAssignee[assigneeKey] = { pickedPoints: 0, notPickedPoints: 0 };
      }

      if (task.picked) {
        bucket.pickedCount++;
        bucket.pickedPoints += pts;
        bucket.byAssignee[assigneeKey].pickedPoints += pts;
      } else {
        bucket.notPickedCount++;
        bucket.notPickedPoints += pts;
        bucket.byAssignee[assigneeKey].notPickedPoints += pts;
      }
    });
  });

  return { byDivision, noDivision };
}

/**
 * Builds a deterministic content snapshot omitting ephemeral client IDs for change detection.
 * @param {SpbTask[]} tasks
 * @returns {string}
 */
function spbContentSnapshot(tasks) {
  const normalized = (Array.isArray(tasks) ? tasks : [])
    .map((t) => {
      const n = spbNormalizeTask(t, t.order || 0);
      return {
        category: n.category,
        name: n.name,
        picked: n.picked,
        divisions: n.divisions
      };
    })
    .sort((a, b) => spbTaskKey(a.category, a.name).localeCompare(spbTaskKey(b.category, b.name)));

  return JSON.stringify(normalized);
}

/**
 * Parses TargetBuild sheet matrix into structured milestone objects.
 * @param {Array<Array<*>>} matrix
 * @returns {SpbTargetBuild[]}
 */
function spbParseTargetBuilds(matrix) {
  if (!Array.isArray(matrix) || matrix.length < 2) return [];
  const head = matrix[0].map((h) => spbClean(h).toLowerCase());
  const idx = (name) => head.indexOf(name);

  const iSprint = idx('sprint');
  const iProj = idx('project');
  const iVer = idx('target version');
  const iDate = idx('release date');
  const iGoals = idx('goals');
  const iNotes = idx('notes');

  if (iSprint < 0 || iProj < 0) return [];

  const out = [];
  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const sprint = spbClean(row[iSprint]);
    const project = spbClean(row[iProj]).toUpperCase();
    if (!sprint || !project) continue;

    out.push({
      sprint,
      project,
      targetVersion: iVer >= 0 ? spbClean(row[iVer]) : '',
      releaseDate: iDate >= 0 ? spbClean(row[iDate]) : '',
      goals: iGoals >= 0 ? spbClean(row[iGoals]) : '',
      notes: iNotes >= 0 ? spbClean(row[iNotes]) : ''
    });
  }
  return out;
}

/**
 * Parses ReferenceLinks sheet matrix keyed by Project ID.
 * @param {Array<Array<*>>} matrix
 * @returns {Object<string, SpbReferenceLink>}
 */
function spbParseReferenceLinks(matrix) {
  if (!Array.isArray(matrix) || matrix.length < 2) return {};
  const head = matrix[0].map((h) => spbClean(h).toLowerCase());
  const iProj = head.indexOf('project');
  const iImg = head.indexOf('image');
  const iFb = head.indexOf('feedback');
  const iPol = head.indexOf('polish');

  if (iProj < 0) return {};
  const map = {};

  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const project = spbClean(row[iProj]).toUpperCase();
    if (!project) continue;
    map[project] = {
      project,
      image: iImg >= 0 ? spbClean(row[iImg]) : '',
      feedback: iFb >= 0 ? spbClean(row[iFb]) : '',
      polish: iPol >= 0 ? spbClean(row[iPol]) : ''
    };
  }
  return map;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SPB_DIVISIONS,
    SPB_UNASSIGNED,
    spbClean,
    spbTaskKey,
    spbNormalizeAssignee,
    spbNormalizePoint,
    spbNormalizeDivisionDetail,
    spbNormalizeTask,
    spbCloneTask,
    spbComputeDivisionTotals,
    spbContentSnapshot,
    spbParseTargetBuilds,
    spbParseReferenceLinks
  };
}
