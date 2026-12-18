/**
 * @fileoverview Pure per-tab partial-field Undo/Redo engine for collaborative Sprint Board editing.
 * Only reverts the specific task fields/divisions modified in a step and guards against clobbering peers.
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

const SPB_UNDO_LIMIT = 20;
const SPB_UNDO_DIVISIONS = ['Game Designer', 'Artist', 'Programmer'];

/**
 * @typedef {Object} SpbUndoItem
 * @property {Object|null} before
 * @property {Object|null} after
 */

/**
 * @typedef {Object} SpbUndoStep
 * @property {string} label
 * @property {SpbUndoItem[]} items
 */

/**
 * @typedef {Object} SpbUndoState
 * @property {SpbUndoStep[]} past
 * @property {SpbUndoStep[]} future
 */

function spbUndoClean_(v) {
  return v === null || v === undefined ? '' : String(v).trim();
}

function spbUndoKey_(cat, name) {
  return `${spbUndoClean_(cat).toLowerCase()}|${spbUndoClean_(name).toLowerCase()}`;
}

function spbUndoSameDiv_(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const normAss = (x) => {
    const c = spbUndoClean_(x);
    return c.toLowerCase() === 'unassigned' ? '' : c;
  };
  const normPt = (p) => (p === '' || p === null || p === undefined ? null : Number(p));
  return (
    normAss(a.assignee) === normAss(b.assignee) &&
    spbUndoClean_(a.dod) === spbUndoClean_(b.dod) &&
    normPt(a.point) === normPt(b.point)
  );
}

function spbUndoChangedParts_(fromTask, toTask) {
  if (!fromTask || !toTask) return ['*'];
  const parts = [];
  if (
    spbUndoClean_(fromTask.category).toLowerCase() !== spbUndoClean_(toTask.category).toLowerCase() ||
    spbUndoClean_(fromTask.name).toLowerCase() !== spbUndoClean_(toTask.name).toLowerCase() ||
    Boolean(fromTask.picked) !== Boolean(toTask.picked)
  ) {
    parts.push('*');
  }
  const fDivs = fromTask.divisions || {};
  const tDivs = toTask.divisions || {};
  SPB_UNDO_DIVISIONS.forEach((div) => {
    if (!spbUndoSameDiv_(fDivs[div], tDivs[div])) parts.push(div);
  });
  return parts;
}

/**
 * Creates an empty per-board Undo/Redo stack.
 * @returns {SpbUndoState}
 */
function spbCreateUndoState() {
  return { past: [], future: [] };
}

/**
 * Pushes a new reversible step onto the Undo stack and clears Redo history.
 * @param {SpbUndoState} state
 * @param {SpbUndoStep} step
 * @returns {SpbUndoState}
 */
function spbPushUndoStep(state, step) {
  const prev = state || spbCreateUndoState();
  const nextPast = prev.past.concat([JSON.parse(JSON.stringify(step))]).slice(-SPB_UNDO_LIMIT);
  return { past: nextPast, future: [] };
}

/**
 * Executes an Undo or Redo step against the current board task list.
 * Rejects if a target part is locked by another teammate (keeps stack) or was altered by another user (discards step).
 * @param {SpbUndoState} state
 * @param {'undo'|'redo'} direction
 * @param {Array<Object>} currentTasks
 * @param {function(string, string): boolean} [isLockedFn]
 * @returns {{ ok: boolean, reason: string, state: SpbUndoState, tasks: Array<Object>, label: string }}
 */
function spbApplyUndoOrRedo(state, direction, currentTasks, isLockedFn) {
  const st = state || spbCreateUndoState();
  const stack = direction === 'redo' ? st.future : st.past;
  if (stack.length === 0) {
    return { ok: false, reason: `Nothing to ${direction}.`, state: st, tasks: currentTasks, label: '' };
  }

  const step = stack[stack.length - 1];
  const working = JSON.parse(JSON.stringify(currentTasks || []));

  // Pre-validate every item in the step before mutating
  for (let i = 0; i < step.items.length; i++) {
    const item = step.items[i];
    const source = direction === 'redo' ? item.before : item.after;
    const target = direction === 'redo' ? item.after : item.before;
    const parts = spbUndoChangedParts_(source, target);

    if (source) {
      const sKey = spbUndoKey_(source.category, source.name);
      const curIdx = working.findIndex((t) => spbUndoKey_(t.category, t.name) === sKey);
      if (curIdx < 0) {
        return {
          ok: false,
          reason: `Cannot ${direction} "${step.label}" — task no longer exists on the board.`,
          state: {
            past: direction === 'undo' ? st.past.slice(0, -1) : st.past,
            future: direction === 'redo' ? st.future.slice(0, -1) : st.future
          },
          tasks: currentTasks,
          label: step.label
        };
      }

      if (typeof isLockedFn === 'function') {
        const blocked = parts.some((part) => isLockedFn(sKey, part));
        if (blocked) {
          return {
            ok: false,
            reason: `Cannot ${direction} right now — task is locked by another teammate.`,
            state: st,
            tasks: currentTasks,
            label: step.label
          };
        }
      }

      // Guard against overwriting peer modifications on the same parts
      const curTask = working[curIdx];
      if (parts.indexOf('*') >= 0) {
        const sameMeta =
          spbUndoClean_(curTask.category).toLowerCase() === spbUndoClean_(source.category).toLowerCase() &&
          spbUndoClean_(curTask.name).toLowerCase() === spbUndoClean_(source.name).toLowerCase() &&
          Boolean(curTask.picked) === Boolean(source.picked);
        if (!sameMeta) {
          return {
            ok: false,
            reason: `Cannot ${direction} "${step.label}" — task metadata was changed by a teammate.`,
            state: {
              past: direction === 'undo' ? st.past.slice(0, -1) : st.past,
              future: direction === 'redo' ? st.future.slice(0, -1) : st.future
            },
            tasks: currentTasks,
            label: step.label
          };
        }
      }

      const checkDivs = target ? parts : ['*'].concat(SPB_UNDO_DIVISIONS);
      for (let p = 0; p < checkDivs.length; p++) {
        const div = checkDivs[p];
        if (div === '*') continue;
        if (!spbUndoSameDiv_((curTask.divisions || {})[div], (source.divisions || {})[div])) {
          return {
            ok: false,
            reason: `Cannot ${direction} "${step.label}" — ${div} was changed by a teammate.`,
            state: {
              past: direction === 'undo' ? st.past.slice(0, -1) : st.past,
              future: direction === 'redo' ? st.future.slice(0, -1) : st.future
            },
            tasks: currentTasks,
            label: step.label
          };
        }
      }
    } else if (target) {
      const tKey = spbUndoKey_(target.category, target.name);
      const existsIdx = working.findIndex((t) => spbUndoKey_(t.category, t.name) === tKey);
      if (existsIdx >= 0) {
        return {
          ok: false,
          reason: `Cannot ${direction} "${step.label}" — task already exists on the board.`,
          state: {
            past: direction === 'undo' ? st.past.slice(0, -1) : st.past,
            future: direction === 'redo' ? st.future.slice(0, -1) : st.future
          },
          tasks: currentTasks,
          label: step.label
        };
      }
      if (typeof isLockedFn === 'function' && isLockedFn(tKey, '*')) {
        return {
          ok: false,
          reason: `Cannot ${direction} right now — task is locked by another teammate.`,
          state: st,
          tasks: currentTasks,
          label: step.label
        };
      }
    }
  }

  // Apply partial transitions cleanly
  step.items.forEach((item) => {
    const source = direction === 'redo' ? item.before : item.after;
    const target = direction === 'redo' ? item.after : item.before;

    if (!source && target) {
      working.push(JSON.parse(JSON.stringify(target)));
      return;
    }

    const sKey = spbUndoKey_(source.category, source.name);
    const curIdx = working.findIndex((t) => spbUndoKey_(t.category, t.name) === sKey);
    if (curIdx < 0) return;

    if (source && !target) {
      working.splice(curIdx, 1);
      return;
    }

    const parts = spbUndoChangedParts_(source, target);
    const curTask = working[curIdx];
    if (parts.indexOf('*') >= 0) {
      curTask.category = target.category;
      curTask.name = target.name;
      curTask.picked = target.picked;
    }
    if (!curTask.divisions) curTask.divisions = {};
    parts.forEach((part) => {
      if (part === '*') return;
      const tDiv = target.divisions && target.divisions[part];
      if (tDiv) curTask.divisions[part] = JSON.parse(JSON.stringify(tDiv));
      else delete curTask.divisions[part];
    });
  });

  const nextState = direction === 'undo'
    ? { past: st.past.slice(0, -1), future: st.future.concat([step]) }
    : { past: st.past.concat([step]), future: st.future.slice(0, -1) };

  return { ok: true, reason: '', state: nextState, tasks: working, label: step.label };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SPB_UNDO_LIMIT,
    spbCreateUndoState,
    spbPushUndoStep,
    spbApplyUndoOrRedo
  };
}
