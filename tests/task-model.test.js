'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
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
} = require('../apps/sprint-board/core/task-model');

test('exports expected division list and unassigned label constants', () => {
  assert.deepEqual(SPB_DIVISIONS, ['Game Designer', 'Artist', 'Programmer']);
  assert.equal(SPB_UNASSIGNED, 'Unassigned');
});

test('spbClean and spbTaskKey trim strings and normalize canonical keys', () => {
  assert.equal(spbClean(null), '');
  assert.equal(spbClean(undefined), '');
  assert.equal(spbClean('  Combat  '), 'Combat');
  assert.equal(spbClean(42), '42');

  assert.equal(spbTaskKey('  Feature ', ' Boss AI  '), 'feature|boss ai');
  assert.equal(spbTaskKey(null, 'Untyped'), '|untyped');
});

test('spbNormalizeAssignee maps blank and Unassigned variants to empty string', () => {
  assert.equal(spbNormalizeAssignee(null), '');
  assert.equal(spbNormalizeAssignee(''), '');
  assert.equal(spbNormalizeAssignee('   '), '');
  assert.equal(spbNormalizeAssignee('Unassigned'), '');
  assert.equal(spbNormalizeAssignee(' unassigned '), '');
  assert.equal(spbNormalizeAssignee('  Rina  '), 'Rina');
});

test('spbNormalizePoint validates non-negative finite numbers and rounds to 2 decimals', () => {
  assert.equal(spbNormalizePoint(''), null);
  assert.equal(spbNormalizePoint(null), null);
  assert.equal(spbNormalizePoint(undefined), null);
  assert.equal(spbNormalizePoint('abc'), null);
  assert.equal(spbNormalizePoint(NaN), null);
  assert.equal(spbNormalizePoint(Infinity), null);
  assert.equal(spbNormalizePoint(-1), null);

  assert.equal(spbNormalizePoint(0), 0);
  assert.equal(spbNormalizePoint('0'), 0);
  assert.equal(spbNormalizePoint('2.5'), 2.5);
  assert.equal(spbNormalizePoint(1.236), 1.24);
  assert.equal(spbNormalizePoint(1.234), 1.23);
});

test('spbNormalizeDivisionDetail, spbNormalizeTask, and spbCloneTask normalize and isolate copies', () => {
  assert.deepEqual(spbNormalizeDivisionDetail(null), {
    assignee: '',
    dod: '',
    point: null
  });
  assert.deepEqual(
    spbNormalizeDivisionDetail({ assignee: 'unassigned', dod: '  Ship SFX  ', point: '3.456' }),
    { assignee: '', dod: 'Ship SFX', point: 3.46 }
  );

  const raw = {
    id: ' t_1 ',
    category: ' Feature ',
    name: ' Inventory ',
    picked: 1,
    order: 'not-a-number',
    divisions: {
      Artist: { assignee: ' Dina ', dod: ' Icons ', point: 2 },
      QA: { assignee: 'Eko', dod: 'Test', point: 1 }
    }
  };

  const normalized = spbNormalizeTask(raw, 7);
  assert.deepEqual(normalized, {
    id: 't_1',
    category: 'Feature',
    name: 'Inventory',
    picked: true,
    divisions: {
      Artist: { assignee: 'Dina', dod: 'Icons', point: 2 }
    },
    order: 7
  });
  assert.equal('QA' in normalized.divisions, false);

  const undefinedOrder = spbNormalizeTask({ category: 'Bug', name: 'Crash' }, 4);
  assert.equal(undefinedOrder.order, 4);

  assert.equal(spbCloneTask(null), null);
  const cloned = spbCloneTask(normalized);
  cloned.divisions.Artist.assignee = 'Changed';
  assert.equal(normalized.divisions.Artist.assignee, 'Dina');
});

test('spbComputeDivisionTotals aggregates picked, not-picked, assignee, and no-division counts', () => {
  const emptyTotals = spbComputeDivisionTotals(null);
  assert.deepEqual(emptyTotals.noDivision, { pickedCount: 0, notPickedCount: 0 });
  assert.deepEqual(emptyTotals.byDivision.Artist, {
    pickedPoints: 0,
    notPickedPoints: 0,
    pickedCount: 0,
    notPickedCount: 0,
    byAssignee: {}
  });

  const tasks = [
    {
      category: 'Feat',
      name: 'HUD',
      picked: true,
      divisions: {
        Artist: { assignee: 'Dina', dod: 'Mockup', point: 3 },
        Programmer: { assignee: 'Unassigned', dod: 'Bind state', point: 5 }
      }
    },
    {
      category: 'Feat',
      name: 'Audio',
      picked: false,
      divisions: {
        Artist: { assignee: 'Dina', dod: 'UI sfx', point: 1.5 },
        'Game Designer': { assignee: '', dod: 'Spec', point: null }
      }
    },
    {
      category: 'Chore',
      name: 'Plan A',
      picked: true,
      divisions: {}
    },
    {
      category: 'Chore',
      name: 'Plan B',
      picked: false,
      divisions: {}
    }
  ];

  const totals = spbComputeDivisionTotals(tasks);
  assert.deepEqual(totals.noDivision, { pickedCount: 1, notPickedCount: 1 });
  assert.deepEqual(totals.byDivision.Artist, {
    pickedPoints: 3,
    notPickedPoints: 1.5,
    pickedCount: 1,
    notPickedCount: 1,
    byAssignee: {
      Dina: { pickedPoints: 3, notPickedPoints: 1.5 }
    }
  });
  assert.deepEqual(totals.byDivision.Programmer, {
    pickedPoints: 5,
    notPickedPoints: 0,
    pickedCount: 1,
    notPickedCount: 0,
    byAssignee: {
      Unassigned: { pickedPoints: 5, notPickedPoints: 0 }
    }
  });
  assert.deepEqual(totals.byDivision['Game Designer'], {
    pickedPoints: 0,
    notPickedPoints: 0,
    pickedCount: 0,
    notPickedCount: 1,
    byAssignee: {
      Unassigned: { pickedPoints: 0, notPickedPoints: 0 }
    }
  });
});

test('spbContentSnapshot ignores ephemeral id/order/array order and detects content changes', () => {
  assert.equal(spbContentSnapshot(null), '[]');

  const a = [
    { id: 't_1', category: 'B', name: 'Task 2', picked: false, order: 0, divisions: {} },
    {
      id: 't_2',
      category: 'A',
      name: 'Task 1',
      picked: true,
      order: 1,
      divisions: { Artist: { assignee: 'Dina', dod: 'Art', point: 2 } }
    }
  ];
  const b = [
    {
      id: 't_99',
      category: 'A',
      name: 'Task 1',
      picked: true,
      order: 9,
      divisions: { Artist: { assignee: 'Dina', dod: 'Art', point: 2 } }
    },
    { id: 't_100', category: 'B', name: 'Task 2', picked: false, order: 8, divisions: {} }
  ];

  assert.equal(spbContentSnapshot(a), spbContentSnapshot(b));

  b[0].divisions.Artist.point = 3;
  assert.notEqual(spbContentSnapshot(a), spbContentSnapshot(b));
});

test('spbParseTargetBuilds parses milestones, normalizes project codes, and skips invalid rows', () => {
  assert.deepEqual(spbParseTargetBuilds([]), []);
  assert.deepEqual(spbParseTargetBuilds([['Sprint', 'Project']]), []);
  assert.deepEqual(spbParseTargetBuilds([['Sprint', 'Title'], ['Sprint 1', 'ORB']]), []);

  const matrix = [
    [' Sprint ', ' Project ', 'Target Version', 'Release Date', 'Goals', 'Notes'],
    ['Sprint 12', 'orb', 'v0.12.0', '2026-12-20', 'Boss rush', 'QA freeze'],
    ['', 'ORB', 'ignored', '', '', ''],
    ['Sprint 12', '', 'ignored', '', '', ''],
    ['Sprint 13', 'kng']
  ];

  assert.deepEqual(spbParseTargetBuilds(matrix), [
    {
      sprint: 'Sprint 12',
      project: 'ORB',
      targetVersion: 'v0.12.0',
      releaseDate: '2026-12-20',
      goals: 'Boss rush',
      notes: 'QA freeze'
    },
    {
      sprint: 'Sprint 13',
      project: 'KNG',
      targetVersion: '',
      releaseDate: '',
      goals: '',
      notes: ''
    }
  ]);

  const minimal = [
    ['Sprint', 'Project'],
    ['Sprint 1', 'vlt']
  ];
  assert.deepEqual(spbParseTargetBuilds(minimal), [
    {
      sprint: 'Sprint 1',
      project: 'VLT',
      targetVersion: '',
      releaseDate: '',
      goals: '',
      notes: ''
    }
  ]);
});

test('spbParseReferenceLinks parses links keyed by uppercase project ID', () => {
  assert.deepEqual(spbParseReferenceLinks([]), {});
  assert.deepEqual(spbParseReferenceLinks([['Project']]), {});
  assert.deepEqual(spbParseReferenceLinks([['Image'], ['https://img']]), {});

  const matrix = [
    [' Project ', 'Image', 'Feedback', 'Polish'],
    [' orb ', 'https://img.example/orb', 'https://fb.example/orb', 'https://pol.example/orb'],
    ['   ', 'ignored', '', ''],
    ['kng', 'https://img.example/kng']
  ];

  assert.deepEqual(spbParseReferenceLinks(matrix), {
    ORB: {
      project: 'ORB',
      image: 'https://img.example/orb',
      feedback: 'https://fb.example/orb',
      polish: 'https://pol.example/orb'
    },
    KNG: {
      project: 'KNG',
      image: 'https://img.example/kng',
      feedback: '',
      polish: ''
    }
  });
});

test('regression: spbNormalizeTask treats null/empty order as fallbackOrder and spbComputeDivisionTotals skips null tasks', () => {
  assert.equal(spbNormalizeTask({ category: 'Feat', name: 'A', order: null }, 5).order, 5);
  assert.equal(spbNormalizeTask({ category: 'Feat', name: 'B', order: '' }, 6).order, 6);
  assert.equal(spbNormalizeTask({ category: 'Feat', name: 'C', order: false }, 7).order, 7);
  assert.equal(spbNormalizeTask({ category: 'Feat', name: 'D', order: 0 }, 8).order, 0);

  const totals = spbComputeDivisionTotals([
    null,
    undefined,
    {
      category: 'Feat',
      name: 'Proto Safe',
      picked: true,
      divisions: {
        Artist: { assignee: 'toString', dod: 'Test', point: 2 }
      }
    }
  ]);
  assert.deepEqual(totals.byDivision.Artist.byAssignee.toString, {
    pickedPoints: 2,
    notPickedPoints: 0
  });
});
