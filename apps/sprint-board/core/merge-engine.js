/**
 * @fileoverview Pure 3-way per-division merge engine & optimistic conflict resolution.
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

const SPB_MERGE_DIVISIONS = ['Game Designer', 'Artist', 'Programmer'];

function spbMergeClean_(v) {
  return v === null || v === undefined ? '' : String(v).trim();
}

function spbMergeKey_(cat, name) {
  return `${spbMergeClean_(cat).toLowerCase()}|${spbMergeClean_(name).toLowerCase()}`;
}

function spbSameDivisionDetail_(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const normAss = (x) => {
    const c = spbMergeClean_(x);
    return c.toLowerCase() === 'unassigned' ? '' : c;
  };
  const normPt = (p) => (p === '' || p === null || p === undefined ? null : Number(p));

  return (
    normAss(a.assignee) === normAss(b.assignee) &&
    spbMergeClean_(a.dod) === spbMergeClean_(b.dod) &&
    normPt(a.point) === normPt(b.point)
  );
}

function spbSameGeneral_(a, b) {
  if (!a || !b) return false;
  return (
    spbMergeClean_(a.category).toLowerCase() === spbMergeClean_(b.category).toLowerCase() &&
    spbMergeClean_(a.name).toLowerCase() === spbMergeClean_(b.name).toLowerCase() &&
    Boolean(a.picked) === Boolean(b.picked)
  );
}

function spbMergeOrder_(primaryOrder, fallbackOrder) {
  const candidates = [primaryOrder, fallbackOrder];
  for (let i = 0; i < candidates.length; i++) {
    const val = candidates[i];
    if (val === '' || val === null || val === undefined || typeof val === 'boolean') continue;
    const num = Number(val);
    if (Number.isFinite(num)) return num;
  }
  return 0;
}

/**
 * Identifies which sections (general metadata vs individual divisions) changed between two task snapshots.
 * @param {Object} baseTask
 * @param {Object} targetTask
 * @returns {{ generalChanged: boolean, changedDivisions: string[] }}
 */
function spbDiffTaskParts(baseTask, targetTask) {
  const generalChanged = !spbSameGeneral_(baseTask, targetTask);
  const changedDivisions = [];
  const baseDivs = (baseTask && baseTask.divisions) || {};
  const targetDivs = (targetTask && targetTask.divisions) || {};

  SPB_MERGE_DIVISIONS.forEach((div) => {
    if (!spbSameDivisionDetail_(baseDivs[div], targetDivs[div])) {
      changedDivisions.push(div);
    }
  });

  return { generalChanged, changedDivisions };
}

/**
 * Performs a 3-way merge across general metadata and each division independently.
 * Non-overlapping edits (e.g. User A edits Artist while User B edits Programmer) merge cleanly.
 * @param {Object} baseTask
 * @param {Object} sheetTask
 * @param {Object} nextTask
 * @returns {{ conflict: boolean, reason: string, mergedTask: Object }}
 */
function spbMergeTaskChange(baseTask, sheetTask, nextTask) {
  const clientChangedGeneral = !spbSameGeneral_(baseTask, nextTask);
  const sheetChangedGeneral = !spbSameGeneral_(baseTask, sheetTask);

  if (clientChangedGeneral && sheetChangedGeneral && !spbSameGeneral_(sheetTask, nextTask)) {
    return {
      conflict: true,
      reason: 'Task title, category, or pick status was updated by another teammate.',
      mergedTask: sheetTask
    };
  }

  const mergedDivisions = {};
  const conflictDivisions = [];
  const bDivs = (baseTask && baseTask.divisions) || {};
  const sDivs = (sheetTask && sheetTask.divisions) || {};
  const nDivs = (nextTask && nextTask.divisions) || {};

  SPB_MERGE_DIVISIONS.forEach((div) => {
    const clientChanged = !spbSameDivisionDetail_(bDivs[div], nDivs[div]);
    const sheetChanged = !spbSameDivisionDetail_(bDivs[div], sDivs[div]);

    if (clientChanged && sheetChanged && !spbSameDivisionDetail_(sDivs[div], nDivs[div])) {
      conflictDivisions.push(div);
      return;
    }

    const winner = clientChanged ? nDivs[div] : sDivs[div];
    if (winner) {
      mergedDivisions[div] = JSON.parse(JSON.stringify(winner));
    }
  });

  if (conflictDivisions.length > 0) {
    return {
      conflict: true,
      reason: `Conflicting edits in ${conflictDivisions.join(', ')} — your copy was out of date.`,
      mergedTask: sheetTask
    };
  }

  const genSource = clientChangedGeneral ? nextTask : sheetTask;
  return {
    conflict: false,
    reason: '',
    mergedTask: {
      id: sheetTask.id || nextTask.id || '',
      category: spbMergeClean_(genSource.category),
      name: spbMergeClean_(genSource.name),
      picked: Boolean(genSource.picked),
      divisions: mergedDivisions,
      order: spbMergeOrder_(sheetTask.order, nextTask.order)
    }
  };
}

/**
 * Applies an ordered batch of client change operations onto the authoritative sheet task list.
 * Deletes execute before updates/adds so renames never collide with removed keys.
 * @param {Object} params
 * @param {Array<Object>} params.sheetTasks
 * @param {Array<Object>} params.changes
 * @param {Object} [params.locksByKey={}]
 * @param {number} [params.nowMs=Date.now()]
 * @param {function} [params.findLockBlockerFn]
 * @returns {{ tasks: Array<Object>, results: Array<{ key: string, op: string, ok: boolean, conflict: boolean, message: string, task: Object|null }> }}
 */
function spbApplyBoardChanges({ sheetTasks, changes, locksByKey = {}, nowMs = Date.now(), findLockBlockerFn }) {
  const safeLocks = locksByKey && typeof locksByKey === 'object' ? locksByKey : {};
  const working = (Array.isArray(sheetTasks) ? sheetTasks : []).map((t, idx) => ({
    id: t.id || `t_${idx + 1}`,
    category: spbMergeClean_(t.category),
    name: spbMergeClean_(t.name),
    picked: Boolean(t.picked),
    divisions: JSON.parse(JSON.stringify(t.divisions || {})),
    order: spbMergeOrder_(t.order, idx)
  }));

  const findIndexByKey = (key) => working.findIndex((t) => spbMergeKey_(t.category, t.name) === key);
  const results = [];

  // Process deletes first, then updates and adds
  const orderedOps = (Array.isArray(changes) ? changes : []).slice().sort((a, b) => {
    const rank = (op) => (op === 'delete' ? 0 : 1);
    return rank(a.op) - rank(b.op);
  });

  orderedOps.forEach((ch) => {
    const key = spbMergeClean_(ch.key).toLowerCase();
    const taskLocks = Object.prototype.hasOwnProperty.call(safeLocks, key) ? safeLocks[key] : undefined;

    if (typeof findLockBlockerFn === 'function') {
      const blocker = findLockBlockerFn(ch, taskLocks, ch.sid || '', nowMs, spbDiffTaskParts);
      if (blocker) {
        const idx = findIndexByKey(key);
        results.push({
          key,
          op: ch.op,
          ok: false,
          conflict: true,
          message: `Task is currently being edited by ${blocker.by} (${blocker.part === '*' ? 'All Divisions' : blocker.part}).`,
          task: idx >= 0 ? working[idx] : null
        });
        return;
      }
    }

    if (ch.op === 'delete') {
      const idx = findIndexByKey(key);
      if (idx < 0) {
        results.push({ key, op: 'delete', ok: true, conflict: false, message: 'Already deleted.', task: null });
        return;
      }
      if (ch.base) {
        const sheetDiff = spbDiffTaskParts(ch.base, working[idx]);
        if (sheetDiff.generalChanged || sheetDiff.changedDivisions.length > 0) {
          results.push({
            key,
            op: 'delete',
            ok: false,
            conflict: true,
            message: 'Cannot delete: task was modified by another teammate.',
            task: working[idx]
          });
          return;
        }
      }
      working.splice(idx, 1);
      results.push({ key, op: 'delete', ok: true, conflict: false, message: 'Deleted.', task: null });
      return;
    }

    if (ch.op === 'add') {
      const next = ch.next;
      if (!next || !spbMergeClean_(next.name)) {
        results.push({ key, op: 'add', ok: false, conflict: false, message: 'Task name is required.', task: null });
        return;
      }
      const nextKey = spbMergeKey_(next.category, next.name);
      const dupIdx = findIndexByKey(nextKey);
      if (dupIdx >= 0) {
        results.push({
          key,
          op: 'add',
          ok: false,
          conflict: true,
          message: `Task "${next.name}" already exists in category "${next.category}".`,
          task: working[dupIdx]
        });
        return;
      }
      const added = {
        id: next.id || `t_${Date.now()}_${working.length}`,
        category: spbMergeClean_(next.category),
        name: spbMergeClean_(next.name),
        picked: Boolean(next.picked),
        divisions: JSON.parse(JSON.stringify(next.divisions || {})),
        order: working.length
      };
      working.push(added);
      results.push({ key, op: 'add', ok: true, conflict: false, message: 'Added.', task: added });
      return;
    }

    if (ch.op === 'update') {
      const idx = findIndexByKey(key);
      const next = ch.next;
      if (!next || !spbMergeClean_(next.name)) {
        results.push({ key, op: 'update', ok: false, conflict: false, message: 'Task name is required.', task: idx >= 0 ? working[idx] : null });
        return;
      }
      if (idx < 0) {
        results.push({
          key,
          op: 'update',
          ok: false,
          conflict: true,
          message: 'Task was deleted by another teammate.',
          task: null
        });
        return;
      }

      const nextKey = spbMergeKey_(next.category, next.name);
      if (nextKey !== key && findIndexByKey(nextKey) >= 0) {
        results.push({
          key,
          op: 'update',
          ok: false,
          conflict: true,
          message: `Another task named "${next.name}" already exists in "${next.category}".`,
          task: working[idx]
        });
        return;
      }

      if (!ch.base) {
        working[idx] = {
          id: working[idx].id,
          category: spbMergeClean_(next.category),
          name: spbMergeClean_(next.name),
          picked: Boolean(next.picked),
          divisions: JSON.parse(JSON.stringify(next.divisions || {})),
          order: working[idx].order
        };
        results.push({ key, op: 'update', ok: true, conflict: false, message: 'Updated.', task: working[idx] });
        return;
      }

      const merged = spbMergeTaskChange(ch.base, working[idx], next);
      if (merged.conflict) {
        results.push({ key, op: 'update', ok: false, conflict: true, message: merged.reason, task: working[idx] });
        return;
      }

      working[idx] = merged.mergedTask;
      results.push({ key, op: 'update', ok: true, conflict: false, message: 'Merged.', task: working[idx] });
    }
  });

  return { tasks: working, results };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    spbDiffTaskParts,
    spbMergeTaskChange,
    spbApplyBoardChanges
  };
}
