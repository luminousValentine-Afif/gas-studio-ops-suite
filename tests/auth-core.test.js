'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SO_VALID_ROLES,
  SO_DEFAULT_SESSION_MINUTES,
  SO_LOCKOUT_MAX_FAILURES,
  SO_LOCKOUT_WINDOW_MS,
  soNormalizeRole,
  soParseSessionMinutes,
  soParseExpiryTimestamp,
  soEvaluateLockout,
  soBuildUsersMap,
  soParseSystemConfig,
  soVerifyAccessMatch,
  soIsSessionValid,
  soHasRequiredRole
} = require('../shared/core/auth-core');

test('exports expected role, session, and lockout constants', () => {
  assert.deepEqual(SO_VALID_ROLES, ['Admin', 'Editor', 'Viewer']);
  assert.equal(SO_DEFAULT_SESSION_MINUTES, 360);
  assert.equal(SO_LOCKOUT_MAX_FAILURES, 10);
  assert.equal(SO_LOCKOUT_WINDOW_MS, 5 * 60 * 1000);
});

test('soNormalizeRole normalizes known roles and downgrades unknown values to Viewer', () => {
  assert.equal(soNormalizeRole('  ADMIN  '), 'Admin');
  assert.equal(soNormalizeRole('Editor'), 'Editor');
  assert.equal(soNormalizeRole('viewer'), 'Viewer');
  assert.equal(soNormalizeRole('owner'), 'Viewer');
  assert.equal(soNormalizeRole(''), 'Viewer');
  assert.equal(soNormalizeRole(null), 'Viewer');
  assert.equal(soNormalizeRole(undefined), 'Viewer');
});

test('soParseSessionMinutes handles defaults, integers, and rejects invalid formats', () => {
  assert.deepEqual(soParseSessionMinutes(''), { valid: true, minutes: 360, reason: '' });
  assert.deepEqual(soParseSessionMinutes('   '), { valid: true, minutes: 360, reason: '' });
  assert.deepEqual(soParseSessionMinutes(null), { valid: true, minutes: 360, reason: '' });
  assert.deepEqual(soParseSessionMinutes(undefined), { valid: true, minutes: 360, reason: '' });
  assert.deepEqual(soParseSessionMinutes('120'), { valid: true, minutes: 120, reason: '' });
  assert.deepEqual(soParseSessionMinutes(45), { valid: true, minutes: 45, reason: '' });

  for (const bad of ['1,440', '-10', '12.5', '60m']) {
    assert.deepEqual(soParseSessionMinutes(bad), {
      valid: false,
      minutes: 0,
      reason: 'Session Minutes must be a positive integer.'
    });
  }

  for (const zero of ['0', '00']) {
    assert.deepEqual(soParseSessionMinutes(zero), {
      valid: false,
      minutes: 0,
      reason: 'Session Minutes must be greater than zero.'
    });
  }
});

test('soParseExpiryTimestamp handles blank, valid ISO, and invalid date strings', () => {
  assert.deepEqual(soParseExpiryTimestamp(''), { hasExpiry: false, timestampMs: null, valid: true });
  assert.deepEqual(soParseExpiryTimestamp(null), { hasExpiry: false, timestampMs: null, valid: true });
  assert.deepEqual(soParseExpiryTimestamp(undefined), { hasExpiry: false, timestampMs: null, valid: true });

  const iso = '2026-12-31T23:59:59Z';
  assert.deepEqual(soParseExpiryTimestamp(iso), {
    hasExpiry: true,
    timestampMs: Date.parse(iso),
    valid: true
  });

  assert.deepEqual(soParseExpiryTimestamp('not-a-date'), {
    hasExpiry: true,
    timestampMs: null,
    valid: false
  });
});

test('soEvaluateLockout enforces sliding window, sorting, and exact boundary unlock', () => {
  const now = 1_000_000;
  assert.deepEqual(soEvaluateLockout(null, now), {
    locked: false,
    remainingMs: 0,
    recentFailures: []
  });

  const below = Array.from({ length: 9 }, (_, i) => now - (i + 1) * 1000);
  const belowResult = soEvaluateLockout(below, now);
  assert.equal(belowResult.locked, false);
  assert.equal(belowResult.remainingMs, 0);
  assert.equal(belowResult.recentFailures.length, 9);

  const oldest = now - 200_000;
  const failures = [
    now - SO_LOCKOUT_WINDOW_MS - 1,
    'bad',
    NaN,
    now - 1000,
    oldest,
    now - 60_000,
    now - 50_000,
    now - 40_000,
    now - 30_000,
    now - 20_000,
    now - 10_000,
    now - 5000,
    now - 2000
  ];
  const locked = soEvaluateLockout(failures, now);
  assert.equal(locked.locked, true);
  assert.equal(locked.remainingMs, 100_000);
  assert.equal(locked.recentFailures.length, 10);
  assert.equal(locked.recentFailures[0], oldest);
  assert.equal(locked.recentFailures[9], now - 1000);

  const boundaryCutoff = now - SO_LOCKOUT_WINDOW_MS;
  const boundaryFailures = [boundaryCutoff, ...Array.from({ length: 9 }, (_, i) => now - (i + 1) * 1000)];
  const boundary = soEvaluateLockout(boundaryFailures, now);
  assert.equal(boundary.recentFailures.length, 10);
  assert.equal(boundary.remainingMs, 0);
  assert.equal(boundary.locked, false);
});

test('soBuildUsersMap indexes valid users, normalizes Active flags, and skips blank IDs', () => {
  assert.deepEqual(soBuildUsersMap(null), {});

  const rows = [
    {
      'User ID': ' U01 ',
      'Display Name': 'Rina',
      Division: 'Game Designer',
      Email: 'rina@example.test',
      Job: 'Lead',
      Active: 'yes'
    },
    {
      'User ID': 'U02',
      'Display Name': '',
      Active: 'FALSE'
    },
    {
      'User ID': '   ',
      'Display Name': 'Ignored',
      Active: 'TRUE'
    }
  ];

  assert.deepEqual(soBuildUsersMap(rows), {
    U01: {
      userId: 'U01',
      displayName: 'Rina',
      division: 'Game Designer',
      email: 'rina@example.test',
      job: 'Lead',
      active: true
    },
    U02: {
      userId: 'U02',
      displayName: 'U02',
      division: '',
      email: '',
      job: '',
      active: false
    }
  });
});

test('soParseSystemConfig reads matching System ID and handles invalid session minutes', () => {
  assert.equal(soParseSystemConfig(null, 'dm'), null);
  assert.equal(soParseSystemConfig([], 'dm'), null);

  const rows = [
    {
      'System ID': ' dm ',
      'System Name': 'Data Manager',
      Active: 'ACTIVE',
      'Auth Enabled': '1',
      'Session Minutes': ''
    },
    {
      'System ID': 'sb',
      'System Name': '',
      Active: 'NO',
      'Auth Enabled': 'FALSE',
      'Session Minutes': '1,440'
    }
  ];

  assert.equal(soParseSystemConfig(rows, ''), null);
  assert.equal(soParseSystemConfig(rows, 'unknown'), null);
  assert.deepEqual(soParseSystemConfig(rows, 'dm'), {
    systemId: 'dm',
    systemName: 'Data Manager',
    active: true,
    authEnabled: true,
    sessionMinutes: 360
  });
  assert.deepEqual(soParseSystemConfig(rows, 'sb'), {
    systemId: 'sb',
    systemName: 'sb',
    active: false,
    authEnabled: false,
    sessionMinutes: 0
  });
});

test('soVerifyAccessMatch handles unregistered, disabled, open-access, and bad session config', () => {
  const now = Date.parse('2026-12-17T12:00:00Z');

  assert.deepEqual(
    soVerifyAccessMatch({ system: null, usersMap: {}, accessObjects: [], accessCode: 'x', nowMs: now }),
    {
      ok: false,
      status: 'DENIED',
      authEnabled: true,
      message: 'System is not registered in Auth Spreadsheet.',
      session: null
    }
  );

  assert.deepEqual(
    soVerifyAccessMatch({
      system: { systemId: 'sb', systemName: 'Sprint Board', active: false, authEnabled: true, sessionMinutes: 60 },
      usersMap: {},
      accessObjects: [],
      accessCode: 'x',
      nowMs: now
    }),
    {
      ok: false,
      status: 'DENIED',
      authEnabled: true,
      message: 'Sprint Board is currently disabled.',
      session: null
    }
  );

  assert.deepEqual(
    soVerifyAccessMatch({
      system: { systemId: 'dm', systemName: 'Data Manager', active: true, authEnabled: false, sessionMinutes: 0 },
      usersMap: {},
      accessObjects: [],
      accessCode: '',
      nowMs: now
    }),
    {
      ok: true,
      status: 'SUCCESS',
      authEnabled: false,
      message: 'Authentication disabled; open access granted.',
      session: {
        systemId: 'dm',
        userId: '',
        displayName: 'Open Access',
        division: '',
        role: 'Admin',
        authEnabled: false,
        issuedAt: now,
        expiresAt: now + 360 * 60 * 1000
      }
    }
  );

  assert.deepEqual(
    soVerifyAccessMatch({
      system: { systemId: 'dm', systemName: 'Data Manager', active: true, authEnabled: true, sessionMinutes: 0 },
      usersMap: {},
      accessObjects: [],
      accessCode: 'CODE-1',
      nowMs: now
    }),
    {
      ok: false,
      status: 'DENIED',
      authEnabled: true,
      message: 'Invalid Session Minutes configuration in Systems sheet.',
      session: null
    }
  );
});

test('soVerifyAccessMatch validates code, expiry, user status, and creates RBAC session', () => {
  const now = Date.parse('2026-12-17T12:00:00Z');
  const system = { systemId: 'dm', systemName: 'Data Manager', active: true, authEnabled: true, sessionMinutes: 120 };
  const usersMap = {
    U01: { userId: 'U01', displayName: 'Rina', division: 'Game Designer', email: '', job: '', active: true },
    U02: { userId: 'U02', displayName: 'Budi', division: 'Programmer', email: '', job: '', active: false }
  };
  const accessObjects = [
    { 'System ID': 'sb', 'User ID': 'U01', 'Access Code': 'OTHER', Role: 'Admin', Active: 'TRUE', 'Expired At': '' },
    { 'System ID': 'dm', 'User ID': 'U01', 'Access Code': 'OFF', Role: 'Admin', Active: 'FALSE', 'Expired At': '' },
    { 'System ID': 'dm', 'User ID': 'U01', 'Access Code': 'EXPIRED', Role: 'Editor', Active: 'TRUE', 'Expired At': '2026-12-17T11:59:59Z' },
    { 'System ID': 'dm', 'User ID': 'U01', 'Access Code': 'BAD-EXPIRY', Role: 'Editor', Active: 'TRUE', 'Expired At': 'not-a-date' },
    { 'System ID': 'dm', 'User ID': 'toString', 'Access Code': 'PROTO-USER', Role: 'Admin', Active: 'TRUE', 'Expired At': '' },
    { 'System ID': 'dm', 'User ID': 'U01', 'Access Code': 'BOUNDARY', Role: 'unknown', Active: 'TRUE', 'Expired At': '2026-12-17T12:00:00Z' },
    { 'System ID': 'dm', 'User ID': 'U02', 'Access Code': 'INACTIVE-USER', Role: 'Admin', Active: 'TRUE', 'Expired At': '' },
    { 'System ID': 'dm', 'User ID': 'U99', 'Access Code': 'MISSING-USER', Role: 'Admin', Active: 'TRUE', 'Expired At': '' },
    { 'System ID': 'dm', 'User ID': 'U01', 'Access Code': ' CODE-1 ', Role: 'editor', Active: 'YES', 'Expired At': '' }
  ];

  assert.equal(
    soVerifyAccessMatch({ system, usersMap, accessObjects, accessCode: '   ', nowMs: now }).message,
    'Access code is required.'
  );
  assert.equal(
    soVerifyAccessMatch({ system, usersMap, accessObjects, accessCode: 'OFF', nowMs: now }).message,
    'Invalid or inactive access code.'
  );
  assert.equal(
    soVerifyAccessMatch({ system, usersMap, accessObjects, accessCode: 'OTHER', nowMs: now }).message,
    'Invalid or inactive access code.'
  );
  assert.equal(
    soVerifyAccessMatch({ system, usersMap, accessObjects, accessCode: 'EXPIRED', nowMs: now }).message,
    'Access code has expired.'
  );
  assert.equal(
    soVerifyAccessMatch({ system, usersMap, accessObjects, accessCode: 'BAD-EXPIRY', nowMs: now }).message,
    'Access code has an invalid expiration date.'
  );
  assert.equal(
    soVerifyAccessMatch({ system, usersMap, accessObjects, accessCode: 'PROTO-USER', nowMs: now }).message,
    'User account is missing or inactive.'
  );
  assert.equal(
    soVerifyAccessMatch({ system, usersMap, accessObjects, accessCode: 'INACTIVE-USER', nowMs: now }).message,
    'User account is missing or inactive.'
  );
  assert.equal(
    soVerifyAccessMatch({ system, usersMap, accessObjects, accessCode: 'MISSING-USER', nowMs: now }).message,
    'User account is missing or inactive.'
  );

  const boundary = soVerifyAccessMatch({ system, usersMap, accessObjects, accessCode: 'BOUNDARY', nowMs: now });
  assert.equal(boundary.ok, true);
  assert.equal(boundary.session.role, 'Viewer');

  const ok = soVerifyAccessMatch({ system, usersMap, accessObjects, accessCode: '  CODE-1 ', nowMs: now });
  assert.deepEqual(ok, {
    ok: true,
    status: 'SUCCESS',
    authEnabled: true,
    message: 'Login succeeded.',
    session: {
      systemId: 'dm',
      userId: 'U01',
      displayName: 'Rina',
      division: 'Game Designer',
      role: 'Editor',
      authEnabled: true,
      issuedAt: now,
      expiresAt: now + 120 * 60 * 1000
    }
  });
});

test('soIsSessionValid and soHasRequiredRole enforce expiry boundaries and RBAC checks', () => {
  assert.equal(soIsSessionValid(null, 1000), false);
  assert.equal(soIsSessionValid({ systemId: 'dm', role: 'Admin', expiresAt: '1000' }, 1000), false);
  assert.equal(soIsSessionValid({ systemId: 'dm', expiresAt: 1000 }, 1000), false);
  assert.equal(soIsSessionValid({ role: 'Admin', expiresAt: 1000 }, 1000), false);
  assert.equal(soIsSessionValid({ systemId: 'dm', role: 'Admin', expiresAt: 1000 }, 1000), true);
  assert.equal(soIsSessionValid({ systemId: 'dm', role: 'Admin', expiresAt: 1000 }, 1001), false);

  assert.equal(soHasRequiredRole(null, ['Admin']), false);
  assert.equal(soHasRequiredRole({ role: 'Admin' }, []), false);
  assert.equal(soHasRequiredRole({ role: 'Admin' }, null), false);
  assert.equal(soHasRequiredRole({ role: 'Editor' }, ['Admin', 'Editor']), true);
  assert.equal(soHasRequiredRole({ role: 'Viewer' }, ['Admin', 'Editor']), false);
});