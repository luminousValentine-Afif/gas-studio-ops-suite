'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SPB_LOG_COLUMNS,
  SPB_DIV_COL_STARTS,
  SPB_NODIV_COL_START,
  spbFindSprintBlocks,
  spbDecodeSprintBlock,
  spbEncodeSprintBlock,
  spbRolloverNotPickedTasks
} = require('../apps/sprint-board/core/log-codec');

test('exports expected 21-column layout constants', () => {
  assert.equal(SPB_LOG_COLUMNS, 21);
  assert.deepEqual(SPB_DIV_COL_STARTS, {
    'Game Designer': 0,
    Artist: 6,
    Programmer: 12
  });
  assert.equal(SPB_NODIV_COL_START, 18);
});

test('spbFindSprintBlocks locates multiple sprint headers and ignores invalid rows', () => {
  assert.deepEqual(spbFindSprintBlocks(null), []);
  assert.deepEqual(spbFindSprintBlocks([]), []);
  assert.deepEqual(spbFindSprintBlocks([['Sprint'], ['Category']]), []);

  const matrix = [
    ['Note', 'ignore'],
    ['Sprint 10'],
    ['Game Designer'],
    ['Sprint 11-RC'],
    ['Game Designer'],
    ['row']
  ];
  assert.deepEqual(spbFindSprintBlocks(matrix), [
    { sprint: 'Sprint 10', startRow: 1, endRow: 2 },
    { sprint: 'Sprint 11-RC', startRow: 3, endRow: 5 }
  ]);
});

test('spbEncodeSprintBlock and spbDecodeSprintBlock round-trip multi-division and no-division tasks', () => {
  const tasks = [
    {
      category: 'Feature',
      name: 'Boss Arena',
      picked: true,
      divisions: {
        'Game Designer': { assignee: 'Rina', dod: 'Phase design', point: 3 },
        Artist: { assignee: 'Dina', dod: 'Arena props', point: 5 },
        Programmer: { assignee: '', dod: 'Boss state machine', point: 8 }
      }
    },
    {
      category: 'Feature',
      name: 'Shop UI',
      picked: true,
      divisions: {
        Artist: { assignee: 'Alex', dod: 'Icons', point: 0 }
      }
    },
    {
      category: 'Bug',
      name: 'Audio Glitch',
      picked: false,
      divisions: {
        Programmer: { assignee: 'Budi', dod: 'Fix mixer', point: null }
      }
    },
    {
      category: 'Research',
      name: 'Shader Spike',
      picked: true,
      divisions: {}
    },
    {
      category: 'Backlog',
      name: 'Localization',
      picked: false,
      divisions: {}
    }
  ];

  const matrix = spbEncodeSprintBlock('', tasks);
  assert.equal(matrix[0][0], 'Sprint 1');
  for (const row of matrix) {
    assert.equal(row.length, SPB_LOG_COLUMNS);
  }

  // Verify Artist column sorting (Alex before Dina) and Total Point row = 5
  const artistSlice = matrix.map((r) => r.slice(6, 11));
  const alexIdx = artistSlice.findIndex((r) => r[0] === 'Alex');
  const dinaIdx = artistSlice.findIndex((r) => r[0] === 'Dina');
  assert.ok(alexIdx > 0 && dinaIdx > alexIdx);

  const totalArtistRow = artistSlice.find((r) => r[0] === 'Total Point');
  assert.deepEqual(totalArtistRow, ['Total Point', '', '', '', 5]);

  // Verify No Division column contains Shader Spike under Picked and Localization under Not Pick
  const noDivSlice = matrix.map((r) => r.slice(18, 21));
  assert.equal(noDivSlice[1][0], 'No Division');
  assert.ok(noDivSlice.some((r) => r[1] === 'Research' && r[2] === 'Shader Spike'));
  assert.ok(noDivSlice.some((r) => r[1] === 'Backlog' && r[2] === 'Localization'));

  const decoded = spbDecodeSprintBlock(matrix);
  assert.equal(decoded.length, 5);

  const byKey = Object.fromEntries(decoded.map((t) => [`${t.category}|${t.name}`, t]));
  assert.equal(byKey['Feature|Boss Arena'].picked, true);
  assert.deepEqual(byKey['Feature|Boss Arena'].divisions, {
    'Game Designer': { assignee: 'Rina', dod: 'Phase design', point: 3 },
    Artist: { assignee: 'Dina', dod: 'Arena props', point: 5 },
    Programmer: { assignee: '', dod: 'Boss state machine', point: 8 }
  });
  assert.deepEqual(byKey['Feature|Shop UI'].divisions.Artist, {
    assignee: 'Alex',
    dod: 'Icons',
    point: 0
  });
  assert.equal(byKey['Bug|Audio Glitch'].picked, false);
  assert.deepEqual(byKey['Bug|Audio Glitch'].divisions.Programmer, {
    assignee: 'Budi',
    dod: 'Fix mixer',
    point: null
  });
  assert.equal(byKey['Research|Shader Spike'].picked, true);
  assert.deepEqual(byKey['Research|Shader Spike'].divisions, {});
  assert.equal(byKey['Backlog|Localization'].picked, false);
  assert.deepEqual(byKey['Backlog|Localization'].divisions, {});
});

test('spbDecodeSprintBlock handles legacy Assignee column, Not Picked Task header, and cross-division picked', () => {
  const row = () => new Array(SPB_LOG_COLUMNS).fill('');
  const block = [
    (() => { const r = row(); r[0] = 'Sprint 5'; return r; })(),
    (() => { const r = row(); r[0] = 'Game Designer'; r[6] = 'Artist'; r[18] = 'No Division'; return r; })(),
    (() => { const r = row(); r[0] = 'Not Picked Task'; r[6] = 'Picked Task'; r[18] = 'Not Picked Task'; return r; })(),
    (() => { const r = row(); r[0] = 'No'; r[1] = 'Category'; r[2] = 'Name Task'; r[3] = 'DoD'; r[4] = 'Assignee'; r[6] = 'Rina'; r[18] = 'No'; r[19] = 'Category'; r[20] = 'Name Task'; return r; })(),
    (() => { const r = row(); r[0] = '1'; r[1] = 'Core'; r[2] = 'Combo'; r[3] = 'Spec'; r[4] = 'Budi'; r[6] = 'No'; r[7] = 'Category'; r[8] = 'Name Task'; r[9] = 'DoD'; r[10] = 'Point'; r[18] = '1'; r[19] = 'Misc'; r[20] = 'Docs'; return r; })(),
    (() => { const r = row(); r[0] = '2'; r[1] = 'Core'; r[2] = 'Solo'; r[3] = 'Notes'; r[4] = 'Unassigned'; r[6] = '1'; r[7] = 'Core'; r[8] = 'Combo'; r[9] = 'VFX'; r[10] = 'N/A'; return r; })()
  ];

  const decoded = spbDecodeSprintBlock(block);
  const combo = decoded.find((t) => t.name === 'Combo');
  const solo = decoded.find((t) => t.name === 'Solo');
  const docs = decoded.find((t) => t.name === 'Docs');

  assert.equal(combo.picked, true);
  assert.deepEqual(combo.divisions['Game Designer'], { assignee: 'Budi', dod: 'Spec', point: null });
  assert.deepEqual(combo.divisions.Artist, { assignee: 'Rina', dod: 'VFX', point: null });

  assert.equal(solo.picked, false);
  assert.deepEqual(solo.divisions['Game Designer'], { assignee: '', dod: 'Notes', point: null });

  assert.equal(docs.picked, false);
  assert.deepEqual(docs.divisions, {});
});

test('spbRolloverNotPickedTasks carries over unpicked tasks with re-indexed ids and deep-cloned divisions', () => {
  assert.deepEqual(spbRolloverNotPickedTasks(null), []);

  const input = [
    { id: 't_1', category: 'Feat', name: 'Picked One', picked: true, divisions: {}, order: 0 },
    {
      id: 't_9',
      category: ' Feat ',
      name: ' Backlog One ',
      picked: false,
      divisions: { Artist: { assignee: 'Dina', dod: 'Idle', point: 3 } },
      order: 5
    },
    { id: 't_10', category: 'Idea', name: 'No Div Idea', picked: false, divisions: {}, order: 6 }
  ];

  const rolled = spbRolloverNotPickedTasks(input);
  assert.equal(rolled.length, 2);
  assert.deepEqual(rolled[0], {
    id: 't_1',
    category: 'Feat',
    name: 'Backlog One',
    picked: false,
    divisions: { Artist: { assignee: 'Dina', dod: 'Idle', point: 3 } },
    order: 0
  });
  assert.deepEqual(rolled[1], {
    id: 't_2',
    category: 'Idea',
    name: 'No Div Idea',
    picked: false,
    divisions: {},
    order: 1
  });

  rolled[0].divisions.Artist.point = 99;
  assert.equal(input[1].divisions.Artist.point, 3);
});

test('regression: spbEncodeSprintBlock and spbDecodeSprintBlock handle prototype-named tasks and assignees', () => {
  const tasks = [
    {
      category: 'Core',
      name: 'toString',
      picked: true,
      divisions: {
        Artist: { assignee: 'constructor', dod: 'Assets', point: 2 }
      }
    }
  ];
  const matrix = spbEncodeSprintBlock('Sprint 9', tasks);
  const decoded = spbDecodeSprintBlock(matrix);
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0].name, 'toString');
  assert.equal(decoded[0].divisions.Artist.assignee, 'constructor');
});
