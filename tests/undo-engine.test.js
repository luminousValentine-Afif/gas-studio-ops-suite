'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SPB_UNDO_LIMIT,
  spbCreateUndoState,
  spbPushUndoStep,
  spbApplyUndoOrRedo
} = require('../apps/sprint-board/core/undo-engine');

function makeTask(overrides = {}) {
  return {
    id: 't_1',
    category: 'Feature',
    name: 'Inventory UI',
    picked: true,
    divisions: {
      Artist: { assignee: 'Dina', dod: 'Icons', point: 2 },
      Programmer: { assignee: 'Budi', dod: 'Grid', point: 3 }
    },
    order: 0,
    ...overrides
  };
}

test('exports undo stack limit and creates empty state', () => {
  assert.equal(SPB_UNDO_LIMIT, 20);
  assert.deepEqual(spbCreateUndoState(), { past: [], future: [] });
});

test('spbPushUndoStep clones step, clears future, and enforces 20-step limit', () => {
  let state = spbPushUndoStep(null, {
    label: 'Step 0',
    items: [{ before: null, after: makeTask({ name: 'T0' }) }]
  });
  state = { ...state, future: [{ label: 'Stale redo', items: [] }] };

  const sourceStep = {
    label: 'Step 1',
    items: [{ before: null, after: makeTask({ name: 'T1' }) }]
  };
  state = spbPushUndoStep(state, sourceStep);
  sourceStep.items[0].after.name = 'Mutated Outside';

  assert.deepEqual(state.future, []);
  assert.equal(state.past.length, 2);
  assert.equal(state.past[1].items[0].after.name, 'T1');

  for (let i = 2; i <= 22; i++) {
    state = spbPushUndoStep(state, { label: `Step ${i}`, items: [] });
  }
  assert.equal(state.past.length, SPB_UNDO_LIMIT);
  assert.equal(state.past[0].label, 'Step 3');
  assert.equal(state.past[19].label, 'Step 22');
});

test('spbApplyUndoOrRedo rejects empty stacks cleanly', () => {
  const tasks = [makeTask()];
  const empty = spbCreateUndoState();

  const undoRes = spbApplyUndoOrRedo(empty, 'undo', tasks);
  assert.equal(undoRes.ok, false);
  assert.equal(undoRes.reason, 'Nothing to undo.');
  assert.equal(undoRes.label, '');
  assert.strictEqual(undoRes.tasks, tasks);

  const redoRes = spbApplyUndoOrRedo(null, 'redo', tasks);
  assert.equal(redoRes.ok, false);
  assert.equal(redoRes.reason, 'Nothing to redo.');
});

test('spbApplyUndoOrRedo reverts and reapplies only the changed division while keeping teammate edits', () => {
  const baseTask = makeTask();
  const afterArtistEdit = makeTask({
    divisions: {
      Artist: { assignee: 'Dina', dod: 'Icons + Badges', point: 4 },
      Programmer: { assignee: 'Budi', dod: 'Grid', point: 3 }
    }
  });

  const state = spbPushUndoStep(spbCreateUndoState(), {
    label: 'Update Artist',
    items: [{ before: baseTask, after: afterArtistEdit }]
  });

  // Teammate concurrently updated Programmer on the live board
  const currentBoard = [
    makeTask({
      divisions: {
        Artist: { assignee: 'Dina', dod: 'Icons + Badges', point: 4 },
        Programmer: { assignee: 'Eko', dod: 'Grid + DragDrop', point: 5 }
      }
    })
  ];

  const undone = spbApplyUndoOrRedo(state, 'undo', currentBoard);
  assert.equal(undone.ok, true);
  assert.equal(undone.label, 'Update Artist');
  assert.deepEqual(undone.tasks[0].divisions.Artist, { assignee: 'Dina', dod: 'Icons', point: 2 });
  assert.deepEqual(undone.tasks[0].divisions.Programmer, { assignee: 'Eko', dod: 'Grid + DragDrop', point: 5 });
  assert.equal(undone.state.past.length, 0);
  assert.equal(undone.state.future.length, 1);

  // Original currentBoard must remain untouched
  assert.equal(currentBoard[0].divisions.Artist.point, 4);

  const redone = spbApplyUndoOrRedo(undone.state, 'redo', undone.tasks);
  assert.equal(redone.ok, true);
  assert.deepEqual(redone.tasks[0].divisions.Artist, { assignee: 'Dina', dod: 'Icons + Badges', point: 4 });
  assert.deepEqual(redone.tasks[0].divisions.Programmer, { assignee: 'Eko', dod: 'Grid + DragDrop', point: 5 });
  assert.equal(redone.state.past.length, 1);
  assert.equal(redone.state.future.length, 0);
});

test('spbApplyUndoOrRedo removes a newly added division on undo and restores it on redo', () => {
  const before = makeTask({
    divisions: { Artist: { assignee: 'Dina', dod: 'Icons', point: 2 } }
  });
  const after = makeTask({
    divisions: {
      Artist: { assignee: 'Dina', dod: 'Icons', point: 2 },
      'Game Designer': { assignee: 'Rina', dod: 'Balance', point: 1 }
    }
  });

  const state = spbPushUndoStep(spbCreateUndoState(), {
    label: 'Add GD',
    items: [{ before, after }]
  });

  const undone = spbApplyUndoOrRedo(state, 'undo', [after]);
  assert.equal(undone.ok, true);
  assert.equal('Game Designer' in undone.tasks[0].divisions, false);

  const redone = spbApplyUndoOrRedo(undone.state, 'redo', undone.tasks);
  assert.equal(redone.ok, true);
  assert.deepEqual(redone.tasks[0].divisions['Game Designer'], {
    assignee: 'Rina',
    dod: 'Balance',
    point: 1
  });
});

test('spbApplyUndoOrRedo supports metadata edits, task add, and task delete', () => {
  const renamedBefore = makeTask({ category: 'Feature', name: 'Old Name', picked: false });
  const renamedAfter = makeTask({ category: 'Core', name: 'New Name', picked: true });
  let state = spbPushUndoStep(spbCreateUndoState(), {
    label: 'Rename & Pick',
    items: [{ before: renamedBefore, after: renamedAfter }]
  });

  const metaUndo = spbApplyUndoOrRedo(state, 'undo', [renamedAfter]);
  assert.equal(metaUndo.ok, true);
  assert.equal(metaUndo.tasks[0].category, 'Feature');
  assert.equal(metaUndo.tasks[0].name, 'Old Name');
  assert.equal(metaUndo.tasks[0].picked, false);

  // Add task -> undo removes it, redo restores it
  const added = makeTask({ category: 'Bug', name: 'Fix Crash' });
  state = spbPushUndoStep(spbCreateUndoState(), {
    label: 'Add Task',
    items: [{ before: null, after: added }]
  });
  const addUndo = spbApplyUndoOrRedo(state, 'undo', [added]);
  assert.equal(addUndo.ok, true);
  assert.deepEqual(addUndo.tasks, []);

  const addRedo = spbApplyUndoOrRedo(addUndo.state, 'redo', addUndo.tasks);
  assert.equal(addRedo.ok, true);
  assert.equal(addRedo.tasks.length, 1);
  assert.equal(addRedo.tasks[0].name, 'Fix Crash');

  // Delete task -> undo restores it, redo removes it
  state = spbPushUndoStep(spbCreateUndoState(), {
    label: 'Delete Task',
    items: [{ before: added, after: null }]
  });
  const delUndo = spbApplyUndoOrRedo(state, 'undo', []);
  assert.equal(delUndo.ok, true);
  assert.equal(delUndo.tasks.length, 1);

  const delRedo = spbApplyUndoOrRedo(delUndo.state, 'redo', delUndo.tasks);
  assert.equal(delRedo.ok, true);
  assert.deepEqual(delRedo.tasks, []);
});

test('spbApplyUndoOrRedo preserves stack when locked and discards step on peer conflicts', () => {
  const before = makeTask();
  const after = makeTask({
    divisions: {
      Artist: { assignee: 'Dina', dod: 'Updated Icons', point: 4 },
      Programmer: { assignee: 'Budi', dod: 'Grid', point: 3 }
    }
  });
  const state = spbPushUndoStep(spbCreateUndoState(), {
    label: 'Edit Artist',
    items: [{ before, after }]
  });

  // Locked -> keeps stack intact
  const locked = spbApplyUndoOrRedo(state, 'undo', [after], (key, part) => key === 'feature|inventory ui' && part === 'Artist');
  assert.equal(locked.ok, false);
  assert.match(locked.reason, /locked by another teammate/);
  assert.equal(locked.state.past.length, 1);

  // Missing task -> discards step
  const missing = spbApplyUndoOrRedo(state, 'undo', []);
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /no longer exists/);
  assert.equal(missing.state.past.length, 0);

  // Same division modified by teammate -> discards step
  const peerDivChanged = makeTask({
    divisions: {
      Artist: { assignee: 'Dina', dod: 'Peer Overwrite', point: 8 },
      Programmer: { assignee: 'Budi', dod: 'Grid', point: 3 }
    }
  });
  const divConflict = spbApplyUndoOrRedo(state, 'undo', [peerDivChanged]);
  assert.equal(divConflict.ok, false);
  assert.match(divConflict.reason, /Artist was changed by a teammate/);
  assert.equal(divConflict.state.past.length, 0);

  // Metadata changed by teammate -> discards step and leaves multi-item earlier items unmutated
  const t2Before = makeTask({ id: 't_2', category: 'UI', name: 'Menu', picked: false, divisions: {} });
  const t2After = makeTask({ id: 't_2', category: 'UI', name: 'Menu', picked: true, divisions: {} });
  const multiState = spbPushUndoStep(spbCreateUndoState(), {
    label: 'Batch',
    items: [
      { before, after },
      { before: t2Before, after: t2After }
    ]
  });
  const board = [after, makeTask({ id: 't_2', category: 'UI', name: 'Menu', picked: false, divisions: {} })];
  const metaConflict = spbApplyUndoOrRedo(multiState, 'undo', board);
  assert.equal(metaConflict.ok, false);
  assert.match(metaConflict.reason, /metadata was changed by a teammate/);
  assert.equal(metaConflict.state.past.length, 0);
  assert.equal(board[0].divisions.Artist.dod, 'Updated Icons');
});
