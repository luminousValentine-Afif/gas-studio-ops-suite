'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  spbDiffTaskParts,
  spbMergeTaskChange,
  spbApplyBoardChanges
} = require('../apps/sprint-board/core/merge-engine');
const { spbFindChangeLockBlocker } = require('../apps/sprint-board/core/lock-policy');

function makeTask(overrides = {}) {
  return {
    id: 't_1',
    category: 'Feature',
    name: 'Crafting',
    picked: true,
    divisions: {
      'Game Designer': { assignee: 'Rina', dod: 'Recipes', point: 2 },
      Artist: { assignee: 'Dina', dod: 'Icons', point: 3 }
    },
    order: 0,
    ...overrides
  };
}

test('spbDiffTaskParts compares metadata and divisions with normalization equivalence', () => {
  const base = makeTask({
    divisions: {
      'Game Designer': { assignee: '', dod: 'Recipes', point: null },
      Artist: { assignee: 'Dina', dod: 'Icons', point: 3 }
    }
  });
  const equivalent = makeTask({
    category: ' feature ',
    name: ' crafting ',
    divisions: {
      'Game Designer': { assignee: 'Unassigned', dod: ' Recipes ', point: '' },
      Artist: { assignee: 'Dina', dod: 'Icons', point: '3' }
    }
  });

  assert.deepEqual(spbDiffTaskParts(base, equivalent), {
    generalChanged: false,
    changedDivisions: []
  });

  const modified = makeTask({
    picked: false,
    divisions: {
      'Game Designer': { assignee: 'Rina', dod: 'Recipes', point: 2 },
      Programmer: { assignee: 'Budi', dod: 'Logic', point: 5 }
    }
  });
  assert.deepEqual(spbDiffTaskParts(base, modified), {
    generalChanged: true,
    changedDivisions: ['Game Designer', 'Artist', 'Programmer']
  });

  assert.deepEqual(spbDiffTaskParts(null, modified), {
    generalChanged: true,
    changedDivisions: ['Game Designer', 'Programmer']
  });
});

test('spbMergeTaskChange merges non-overlapping edits and flags true conflicts', () => {
  const base = makeTask();

  // Client edits Artist, sheet edits Programmer + picked=false -> clean merge
  const sheetA = makeTask({
    picked: false,
    divisions: {
      'Game Designer': { assignee: 'Rina', dod: 'Recipes', point: 2 },
      Artist: { assignee: 'Dina', dod: 'Icons', point: 3 },
      Programmer: { assignee: 'Budi', dod: 'Backend', point: 5 }
    }
  });
  const nextA = makeTask({
    divisions: {
      'Game Designer': { assignee: 'Rina', dod: 'Recipes', point: 2 },
      Artist: { assignee: 'Dina', dod: 'Icons + VFX', point: 4 }
    }
  });

  const merged = spbMergeTaskChange(base, sheetA, nextA);
  assert.equal(merged.conflict, false);
  assert.equal(merged.mergedTask.picked, false);
  assert.deepEqual(merged.mergedTask.divisions.Artist, { assignee: 'Dina', dod: 'Icons + VFX', point: 4 });
  assert.deepEqual(merged.mergedTask.divisions.Programmer, { assignee: 'Budi', dod: 'Backend', point: 5 });

  // Client removes Artist when sheet did not touch Artist -> Artist removed cleanly
  const nextDeleteDiv = makeTask({
    divisions: {
      'Game Designer': { assignee: 'Rina', dod: 'Recipes', point: 2 }
    }
  });
  const mergedDel = spbMergeTaskChange(base, sheetA, nextDeleteDiv);
  assert.equal(mergedDel.conflict, false);
  assert.equal('Artist' in mergedDel.mergedTask.divisions, false);

  // Convergent identical general edit -> no conflict
  const sheetRenamed = makeTask({ name: 'Alchemy' });
  const nextRenamed = makeTask({ name: 'Alchemy' });
  const convergent = spbMergeTaskChange(base, sheetRenamed, nextRenamed);
  assert.equal(convergent.conflict, false);
  assert.equal(convergent.mergedTask.name, 'Alchemy');

  // Conflicting general edit -> conflict with sheetTask returned
  const sheetGenConflict = makeTask({ category: 'Core' });
  const nextGenConflict = makeTask({ category: 'Meta' });
  const genRes = spbMergeTaskChange(base, sheetGenConflict, nextGenConflict);
  assert.equal(genRes.conflict, true);
  assert.match(genRes.reason, /title, category, or pick status/);
  assert.strictEqual(genRes.mergedTask, sheetGenConflict);

  // Conflicting division edit -> conflict naming division
  const sheetDivConflict = makeTask({
    divisions: {
      ...base.divisions,
      Artist: { assignee: 'Alex', dod: 'Icons', point: 3 }
    }
  });
  const divRes = spbMergeTaskChange(base, sheetDivConflict, nextA);
  assert.equal(divRes.conflict, true);
  assert.match(divRes.reason, /Conflicting edits in Artist/);
  assert.strictEqual(divRes.mergedTask, sheetDivConflict);
});

test('spbApplyBoardChanges orders deletes first, enforces conflicts, and respects locks without mutating input', () => {
  const originalSheet = [
    makeTask({ id: 't_1', category: 'Feature', name: 'Old Task', order: 0 }),
    makeTask({ id: 't_2', category: 'Bug', name: 'Desync', picked: false, divisions: {}, order: 1 })
  ];
  const snapshotBefore = JSON.stringify(originalSheet);

  // Delete then re-add same key in single batch (ordered after add in input)
  const batch1 = spbApplyBoardChanges({
    sheetTasks: originalSheet,
    changes: [
      {
        op: 'add',
        key: 'feature|old task',
        next: makeTask({ id: 't_new', category: 'Feature', name: 'Old Task', picked: false })
      },
      {
        op: 'delete',
        key: 'feature|old task',
        base: makeTask({ id: 't_1', category: 'Feature', name: 'Old Task', order: 0 })
      }
    ]
  });
  assert.equal(batch1.results.length, 2);
  assert.equal(batch1.results[0].op, 'delete');
  assert.equal(batch1.results[0].ok, true);
  assert.equal(batch1.results[1].op, 'add');
  assert.equal(batch1.results[1].ok, true);
  assert.equal(batch1.tasks.length, 2);
  assert.equal(JSON.stringify(originalSheet), snapshotBefore);

  // Validation & conflict branches across delete, add, update
  const batch2 = spbApplyBoardChanges({
    sheetTasks: originalSheet,
    changes: [
      { op: 'delete', key: 'missing|task' },
      { op: 'delete', key: 'feature|old task', base: makeTask({ picked: false }) },
      { op: 'add', key: 'new|empty', next: { category: 'New', name: '  ' } },
      { op: 'add', key: 'bug|desync', next: { category: 'BUG', name: 'desync' } },
      { op: 'update', key: 'bug|desync', next: { category: 'Bug', name: '' } },
      { op: 'update', key: 'missing|id', next: { category: 'X', name: 'Y' } },
      { op: 'update', key: 'bug|desync', next: { category: 'Feature', name: 'Old Task' } },
      {
        op: 'update',
        key: 'bug|desync',
        next: { category: 'Bug', name: 'Desync', picked: true, divisions: {} }
      }
    ]
  });

  const byMsg = batch2.results;
  assert.equal(byMsg[0].ok, true);
  assert.equal(byMsg[0].message, 'Already deleted.');
  assert.equal(byMsg[1].conflict, true);
  assert.match(byMsg[1].message, /Cannot delete/);
  assert.equal(byMsg[2].ok, false);
  assert.equal(byMsg[2].conflict, false);
  assert.equal(byMsg[3].conflict, true);
  assert.match(byMsg[3].message, /already exists/);
  assert.equal(byMsg[4].ok, false);
  assert.equal(byMsg[4].conflict, false);
  assert.equal(byMsg[5].conflict, true);
  assert.match(byMsg[5].message, /deleted by another teammate/);
  assert.equal(byMsg[6].conflict, true);
  assert.match(byMsg[6].message, /Another task named/);
  assert.equal(byMsg[7].ok, true);
  assert.equal(byMsg[7].message, 'Updated.');
  assert.equal(batch2.tasks[1].picked, true);
});

test('spbApplyBoardChanges integrates with spbFindChangeLockBlocker for division vs whole locks', () => {
  const sheet = [makeTask()];
  const nowMs = 10_000;
  const locksByKey = {
    'feature|crafting': {
      Artist: { sid: 'tab-A', by: 'Dina', expiresAt: 20_000 }
    },
    'bug|crash': {
      '*': { sid: 'tab-A', by: 'Dina', expiresAt: 20_000 }
    }
  };

  const base = makeTask();
  const editArtist = makeTask({
    divisions: {
      ...base.divisions,
      Artist: { assignee: 'Dina', dod: 'Changed', point: 9 }
    }
  });
  const editProgrammer = makeTask({
    divisions: {
      ...base.divisions,
      Programmer: { assignee: 'Budi', dod: 'Added', point: 4 }
    }
  });

  const res = spbApplyBoardChanges({
    sheetTasks: [
      ...sheet,
      makeTask({ id: 't_2', category: 'Bug', name: 'Crash', divisions: {} })
    ],
    locksByKey,
    nowMs,
    findLockBlockerFn: spbFindChangeLockBlocker,
    changes: [
      { op: 'update', key: 'feature|crafting', sid: 'tab-B', base, next: editArtist },
      { op: 'update', key: 'feature|crafting', sid: 'tab-B', base, next: editProgrammer },
      { op: 'delete', key: 'bug|crash', sid: 'tab-B' }
    ]
  });

  assert.equal(res.results[0].op, 'delete');
  assert.equal(res.results[0].ok, false);
  assert.equal(res.results[0].conflict, true);
  assert.match(res.results[0].message, /Dina \(All Divisions\)/);

  assert.equal(res.results[1].op, 'update');
  assert.equal(res.results[1].ok, false);
  assert.equal(res.results[1].conflict, true);
  assert.match(res.results[1].message, /Dina \(Artist\)/);

  assert.equal(res.results[2].op, 'update');
  assert.equal(res.results[2].ok, true);
  assert.equal(res.results[2].message, 'Merged.');
});

test('regression: spbApplyBoardChanges handles null locksByKey and prototype-named keys safely', () => {
  const res = spbApplyBoardChanges({
    sheetTasks: [
      { id: 't_1', category: 'Core', name: 'toString', picked: false, divisions: {}, order: null }
    ],
    locksByKey: null,
    changes: [
      {
        op: 'update',
        key: 'core|tostring',
        next: { category: 'Core', name: 'toString', picked: true, divisions: {} }
      }
    ]
  });
  assert.equal(res.results[0].ok, true);
  assert.equal(res.tasks[0].picked, true);
  assert.equal(res.tasks[0].order, 0);
});
