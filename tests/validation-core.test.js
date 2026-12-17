'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SO_PROJECT_ID_PATTERN,
  SO_SLUG_PATTERN,
  soCleanText,
  soNormalizeNameKey,
  soIsTruthy,
  soIsFalsy,
  soSlugify,
  soUniqueSlug,
  soParseCsv,
  soRowsToObjects,
  soNormalizeWorkspacesCsv
} = require('../shared/core/validation-core');

test('patterns match valid project IDs and slugs', () => {
  assert.match('ORB', SO_PROJECT_ID_PATTERN);
  assert.match('VLT2', SO_PROJECT_ID_PATTERN);
  assert.doesNotMatch('orb', SO_PROJECT_ID_PATTERN);
  assert.doesNotMatch('1AB', SO_PROJECT_ID_PATTERN);
  assert.doesNotMatch('A', SO_PROJECT_ID_PATTERN);

  assert.match('login_bonus_v2', SO_SLUG_PATTERN);
  assert.doesNotMatch('LoginBonus', SO_SLUG_PATTERN);
  assert.doesNotMatch('2fast', SO_SLUG_PATTERN);
});

test('soCleanText trims values and coerces nullish to empty string', () => {
  assert.equal(soCleanText(null), '');
  assert.equal(soCleanText(undefined), '');
  assert.equal(soCleanText('  StudioOps  '), 'StudioOps');
  assert.equal(soCleanText(0), '0');
});

test('soNormalizeNameKey strips accents and collapses whitespace', () => {
  assert.equal(soNormalizeNameKey('  José   Álvarez  '), 'jose alvarez');
  assert.equal(soNormalizeNameKey('Northstar   Indie'), 'northstar indie');
  assert.equal(soNormalizeNameKey(null), '');
});

test('soIsTruthy and soIsFalsy recognize spreadsheet flags', () => {
  assert.equal(soIsTruthy(true), true);
  assert.equal(soIsTruthy(' yes '), true);
  assert.equal(soIsTruthy('ACTIVE'), true);
  assert.equal(soIsTruthy(1), true);
  assert.equal(soIsTruthy('false'), false);
  assert.equal(soIsTruthy('maybe'), false);

  assert.equal(soIsFalsy(false), true);
  assert.equal(soIsFalsy('n'), true);
  assert.equal(soIsFalsy('archived'), true);
  assert.equal(soIsFalsy(0), true);
  assert.equal(soIsFalsy('true'), false);
  assert.equal(soIsFalsy(''), false);
});

test('soSlugify normalizes identifiers and respects 40-char limit', () => {
  assert.equal(soSlugify('Login Bonus v2!'), 'login_bonus_v2');
  assert.equal(soSlugify('   ', 'field'), 'field');
  assert.equal(soSlugify('123 Event'), 'item_123_event');
  assert.equal(soSlugify('a'.repeat(50)).length, 40);
  assert.equal(soSlugify(`${'a'.repeat(39)} b`), 'a'.repeat(39));
});

test('soUniqueSlug avoids collisions for Set and plain object maps', () => {
  assert.equal(soUniqueSlug('Login Bonus', new Set()), 'login_bonus');
  assert.equal(soUniqueSlug('Login Bonus', new Set(['login_bonus'])), 'login_bonus_2');
  assert.equal(
    soUniqueSlug('Login Bonus', { login_bonus: true, login_bonus_2: true }),
    'login_bonus_3'
  );
  const longBase = 'a'.repeat(40);
  assert.equal(soUniqueSlug(longBase, new Set([longBase])), `${'a'.repeat(38)}_2`);
});

test('soParseCsv handles BOM, quoted commas, doubled quotes, and CRLF', () => {
  const input = '\uFEFFid,name,note\r\nORB,"Orbital, ""Prime""","line1\nline2"\nKNG,Knight,ok\n';
  assert.deepEqual(soParseCsv(input), [
    ['id', 'name', 'note'],
    ['ORB', 'Orbital, "Prime"', 'line1\nline2'],
    ['KNG', 'Knight', 'ok']
  ]);
  assert.deepEqual(soParseCsv(''), []);
  assert.deepEqual(soParseCsv('a,'), [['a', '']]);
});

test('soRowsToObjects maps headers, skips empty headers and blank rows', () => {
  const rows = [
    [' id ', '', 'name '],
    [' ORB ', 'ignored', ' Orbital '],
    ['  ', '', '  '],
    ['KNG', 'x', 'Knight']
  ];
  assert.deepEqual(soRowsToObjects(rows), [
    { id: 'ORB', name: 'Orbital' },
    { id: 'KNG', name: 'Knight' }
  ]);
  assert.deepEqual(soRowsToObjects([['only_header']]), []);
});

test('soNormalizeWorkspacesCsv validates URLs, statuses, and duplicates', () => {
  assert.equal(soNormalizeWorkspacesCsv([['title']]), null);
  assert.equal(soNormalizeWorkspacesCsv([['id', 'title']]), null);

  const rows = [
    ['ID', 'Label', 'Title', 'Description', 'ButtonText', 'URL', 'Status'],
    ['dm', 'DM', 'Data Manager', 'LiveOps tables', '', 'https://example.com/dm', 'active'],
    ['dm', 'Dup', 'Duplicate', '', '', 'https://example.com/dup', 'active'],
    ['sb', '', 'Sprint Board', 'Task board', '', 'http://insecure.example.com', 'active'],
    ['dr', '', 'Daily Report', '', '', '', ''],
    ['hid', '', 'Hidden App', '', '', 'https://example.com/h', 'hidden'],
    ['bad id!', '', 'Invalid ID', '', '', 'https://example.com/bad', 'active']
  ];

  assert.deepEqual(soNormalizeWorkspacesCsv(rows), [
    {
      id: 'dm',
      label: 'DM',
      title: 'Data Manager',
      description: 'LiveOps tables',
      buttonText: 'Open Data Manager',
      url: 'https://example.com/dm',
      status: 'active'
    },
    {
      id: 'sb',
      label: 'Sprint Board',
      title: 'Sprint Board',
      description: 'Task board',
      buttonText: 'Coming Soon',
      url: '',
      status: 'coming_soon'
    },
    {
      id: 'dr',
      label: 'Daily Report',
      title: 'Daily Report',
      description: '',
      buttonText: 'Coming Soon',
      url: '',
      status: 'coming_soon'
    }
  ]);
});