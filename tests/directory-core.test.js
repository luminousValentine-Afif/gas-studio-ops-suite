'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  soParseProjectsDirectory,
  soGetProjectSetting,
  soParsePeopleDirectory,
  soGroupAssigneesByDivision
} = require('../shared/core/directory-core');

test('soParseProjectsDirectory rejects empty input, missing ID column, and blank rows', () => {
  assert.deepEqual(soParseProjectsDirectory([]), {
    ok: false,
    projects: null,
    error: 'Projects tab is empty.'
  });
  assert.deepEqual(soParseProjectsDirectory([['Project ID', 'Name']]), {
    ok: false,
    projects: null,
    error: 'Projects tab is empty.'
  });
  assert.deepEqual(soParseProjectsDirectory([['Code', 'Name'], ['ORB', 'Orbital']]), {
    ok: false,
    projects: null,
    error: 'Missing required "Project ID" column in Projects tab.'
  });
  assert.deepEqual(soParseProjectsDirectory([['Project ID', 'Name'], ['  ', '  ']]), {
    ok: false,
    projects: null,
    error: 'No valid projects found in Projects tab.'
  });
});

test('soParseProjectsDirectory parses defaults, sorts entries, and attaches settings', () => {
  const projectRows = [
    ['Project ID', 'Code', 'Name', 'Active', 'Sort Order'],
    ['vlt', '', 'Vault Run', 'TRUE', '20'],
    ['', '', '', '', ''],
    ['ORB', 'ORB', 'Orbital', '', ''],
    ['KNG', 'KN2', 'Knightfall', 'archived', '10'],
    ['DRT', '', 'Dart Rogue', 'no', '20']
  ];
  const settingsRows = [
    ['Project ID', 'System ID', 'Key', 'Value'],
    ['orb', 'sprint_board', 'sheetId', 'abc123'],
    ['ORB', 'data_manager', 'env', 'staging'],
    ['ZZZ', 'sprint_board', 'sheetId', 'ignored'],
    ['KNG', '', 'k', 'v'],
    ['KNG', 'sprint_board', '', 'v']
  ];

  const result = soParseProjectsDirectory(projectRows, settingsRows);
  assert.equal(result.ok, true);
  assert.equal(result.error, '');
  assert.deepEqual(
    result.projects.map((p) => p.id),
    ['KNG', 'VLT', 'DRT', 'ORB']
  );
  assert.equal('rowIndex' in result.projects[0], false);
  assert.deepEqual(result.projects[0], {
    id: 'KNG',
    code: 'KN2',
    name: 'Knightfall',
    active: false,
    sortOrder: 10,
    settings: {}
  });
  assert.deepEqual(result.projects[3].settings, {
    sprint_board: { sheetId: 'abc123' },
    data_manager: { env: 'staging' }
  });
});

test('soParseProjectsDirectory rejects invalid or duplicate IDs, codes, names, and sort orders', () => {
  const invalidId = soParseProjectsDirectory([
    ['Project ID', 'Name'],
    ['1x', 'Bad']
  ]);
  assert.equal(invalidId.ok, false);
  assert.match(invalidId.error, /Row 2: Invalid Project ID "1X"/);

  const dupId = soParseProjectsDirectory([
    ['Project ID', 'Name'],
    ['ORB', 'One'],
    ['orb', 'Two']
  ]);
  assert.equal(dupId.ok, false);
  assert.match(dupId.error, /Row 3: Duplicate Project ID "ORB"/);

  const invalidCode = soParseProjectsDirectory([
    ['Project ID', 'Code', 'Name'],
    ['ORB', 'a', 'Orbital']
  ]);
  assert.equal(invalidCode.ok, false);
  assert.match(invalidCode.error, /Row 2: Invalid Code "A"/);

  const dupCode = soParseProjectsDirectory([
    ['Project ID', 'Code', 'Name'],
    ['ORB', 'X1', 'One'],
    ['KNG', 'x1', 'Two']
  ]);
  assert.equal(dupCode.ok, false);
  assert.match(dupCode.error, /Row 3: Duplicate display Code "X1"/);

  const missingName = soParseProjectsDirectory([
    ['Project ID', 'Name'],
    ['ORB', '   ']
  ]);
  assert.equal(missingName.ok, false);
  assert.match(missingName.error, /Row 2: Missing Name for project "ORB"/);

  const badSort = soParseProjectsDirectory([
    ['Project ID', 'Name', 'Sort Order'],
    ['ORB', 'Orbital', 'abc']
  ]);
  assert.equal(badSort.ok, false);
  assert.match(badSort.error, /Row 2: Sort Order "abc" is not a number/);
});

test('soGetProjectSetting reads nested keys safely and blocks prototype lookup', () => {
  const project = { settings: { data_manager: { env: 'prod' } } };
  assert.equal(soGetProjectSetting(project, ' data_manager ', 'env'), 'prod');
  assert.equal(soGetProjectSetting(project, 'data_manager', 'missing'), '');
  assert.equal(soGetProjectSetting(project, 'data_manager', 'toString'), '');
  assert.equal(soGetProjectSetting(project, 'unknown', 'env'), '');
  assert.equal(soGetProjectSetting(project, '', 'env'), '');
  assert.equal(soGetProjectSetting(null, 'data_manager', 'env'), '');
});

test('soParsePeopleDirectory rejects empty input, missing columns, and zero assignments', () => {
  assert.deepEqual(soParsePeopleDirectory([]), {
    ok: false,
    people: null,
    error: 'Users tab is empty.'
  });
  assert.equal(
    soParsePeopleDirectory([['Display Name'], ['Rina']]).ok,
    false
  );
  assert.deepEqual(
    soParsePeopleDirectory([['Display Name', 'Projects'], ['Rina', '']]),
    { ok: false, people: null, error: 'No active users have assigned Projects.' }
  );
  assert.deepEqual(
    soParsePeopleDirectory([
      ['Display Name', 'Active', 'Projects'],
      ['Rina', 'FALSE', 'ORB']
    ]),
    { ok: false, people: null, error: 'No active users have assigned Projects.' }
  );
});

test('soParsePeopleDirectory parses active users, deduplicates projects, and strips Email/Job', () => {
  const rows = [
    ['User ID', 'Display Name', 'Email', 'Job', 'Division', 'Active', 'Projects', 'Daily Report', 'Asset PIC'],
    ['U01', 'Rina', 'rina@example.test', 'Lead', 'Game Designer', 'TRUE', 'orb, kng, ORB', 'YES', 'FALSE'],
    ['U02', 'Budi', 'budi@example.test', 'Dev', 'Programmer', '0', 'ORB', 'TRUE', 'TRUE'],
    ['U03', 'Dina', 'dina@example.test', 'Art', 'Artist', 'active', 'KNG', '', '1'],
    ['U04', 'Tari', 'tari@example.test', 'PM', 'Producer', 'Y', '', 'TRUE', 'N']
  ];

  const result = soParsePeopleDirectory(rows, ['ORB', 'KNG']);
  assert.equal(result.ok, true);
  assert.equal(result.error, '');
  assert.equal(result.people.length, 3);
  assert.deepEqual(result.people[0], {
    userId: 'U01',
    name: 'Rina',
    division: 'Game Designer',
    projects: ['ORB', 'KNG'],
    dailyReport: true,
    assetPic: false
  });
  assert.equal('Email' in result.people[0], false);
  assert.equal('Job' in result.people[0], false);
  assert.deepEqual(result.people[1], {
    userId: 'U03',
    name: 'Dina',
    division: 'Artist',
    projects: ['KNG'],
    dailyReport: false,
    assetPic: true
  });
  assert.deepEqual(result.people[2], {
    userId: 'U04',
    name: 'Tari',
    division: 'Producer',
    projects: [],
    dailyReport: true,
    assetPic: false
  });
});

test('soParsePeopleDirectory handles missing optional columns', () => {
  const result = soParsePeopleDirectory([
    ['Display Name', 'Projects'],
    ['', 'ORB, VLT']
  ]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.people, [
    {
      userId: 'ROW_2',
      name: 'ROW_2',
      division: '',
      projects: ['ORB', 'VLT'],
      dailyReport: null,
      assetPic: null
    }
  ]);
});

test('soParsePeopleDirectory rejects invalid/unknown projects and duplicate names', () => {
  const badPid = soParsePeopleDirectory([
    ['Display Name', 'Projects'],
    ['Rina', 'bad!']
  ]);
  assert.equal(badPid.ok, false);
  assert.match(badPid.error, /Row 2: Invalid project ID "BAD!" for "Rina"/);

  const unknownPid = soParsePeopleDirectory(
    [['Display Name', 'Projects'], ['Rina', 'VLT']],
    ['ORB', 'KNG']
  );
  assert.equal(unknownPid.ok, false);
  assert.match(unknownPid.error, /Row 2: Unknown project ID "VLT" for "Rina"/);

  const dupActive = soParsePeopleDirectory([
    ['Display Name', 'Projects'],
    ['José  Álvarez', 'ORB'],
    ['jose alvarez', 'KNG']
  ]);
  assert.equal(dupActive.ok, false);
  assert.match(dupActive.error, /Row 3: Duplicate active Display Name "jose alvarez"/);

  const dupDaily = soParsePeopleDirectory([
    ['Display Name', 'Projects', 'Daily Report'],
    ['Rina', '', 'TRUE'],
    ['rina', '', 'YES']
  ]);
  assert.equal(dupDaily.ok, false);
  assert.match(dupDaily.error, /Row 3: Duplicate Daily Report name "rina"/);

  const dupAsset = soParsePeopleDirectory([
    ['Display Name', 'Projects', 'Asset PIC'],
    ['Dina', '', '1'],
    ['  DINA  ', '', 'ACTIVE']
  ]);
  assert.equal(dupAsset.ok, false);
  assert.match(dupAsset.error, /Row 3: Duplicate Asset PIC name "DINA"/);
});

test('soGroupAssigneesByDivision groups unique assigned people and supports custom divisions', () => {
  const people = [
    { name: 'Rina', division: 'Game Designer', projects: ['ORB'] },
    { name: 'Rina', division: 'Game Designer', projects: ['KNG'] },
    { name: 'Tari', division: 'Game Designer', projects: [] },
    { name: 'Dina', division: 'Artist', projects: ['KNG'] },
    { name: 'Eko', division: 'QA', projects: ['ORB'] },
    { name: 'Proto', division: 'toString', projects: ['ORB'] },
    null
  ];

  assert.deepEqual(soGroupAssigneesByDivision(people), {
    'Game Designer': ['Rina'],
    Artist: ['Dina'],
    Programmer: []
  });
  assert.deepEqual(soGroupAssigneesByDivision(people, ['QA']), { QA: ['Eko'] });
  assert.deepEqual(soGroupAssigneesByDivision(null), {
    'Game Designer': [],
    Artist: [],
    Programmer: []
  });
});