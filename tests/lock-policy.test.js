'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SPB_WHOLE_LOCK,
  SPB_LOCK_TTL_MS,
  spbNormalizeLockPart,
  spbPruneExpiredLocks,
  spbFindLockConflict,
  spbFindChangeLockBlocker,
  spbAcquireTaskLock,
  spbReleaseTaskLock
} = require('../apps/sprint-board/core/lock-policy');

test('exports expected whole-task scope and TTL constants', () => {
  assert.equal(SPB_WHOLE_LOCK, '*');
  assert.equal(SPB_LOCK_TTL_MS, 90 * 1000);
});

test('spbNormalizeLockPart maps blank and wildcard scopes to *', () => {
  assert.equal(spbNormalizeLockPart(null), '*');
  assert.equal(spbNormalizeLockPart(undefined), '*');
  assert.equal(spbNormalizeLockPart(''), '*');
  assert.equal(spbNormalizeLockPart('   '), '*');
  assert.equal(spbNormalizeLockPart('*'), '*');
  assert.equal(spbNormalizeLockPart(' * '), '*');
  assert.equal(spbNormalizeLockPart('  Artist  '), 'Artist');
  assert.equal(spbNormalizeLockPart('Programmer'), 'Programmer');
});

test('spbPruneExpiredLocks drops expired, non-numeric, and empty task entries without mutating input', () => {
  const now = 10_000;
  const input = {
    T1: {
      Artist: { sid: 's1', by: 'Rina', expiresAt: 10_001 },
      Programmer: { sid: 's2', by: 'Budi', expiresAt: 10_000 }
    },
    T2: {
      '*': { sid: 's3', by: 'Dina', expiresAt: NaN },
      QA: null
    },
    T3: {
      '*': { sid: 's4', by: 'Eko', expiresAt: 9_999 }
    }
  };

  assert.deepEqual(spbPruneExpiredLocks(null, now), {});
  assert.deepEqual(spbPruneExpiredLocks(input, now), {
    T1: { Artist: { sid: 's1', by: 'Rina', expiresAt: 10_001 } }
  });
  assert.equal('T2' in input, true);
  assert.equal('T3' in input, true);
  assert.equal('Programmer' in input.T1, true);
});

test('spbFindLockConflict enforces whole-task vs per-division concurrency rules', () => {
  const now = 5_000;
  assert.equal(spbFindLockConflict(null, 'Artist', 's9', now), null);
  assert.equal(spbFindLockConflict('invalid', '*', 's9', now), null);

  const divisionLocks = {
    Artist: { sid: 's1', by: 'Rina', expiresAt: 6_000 },
    QA: { sid: 's2', by: '', expiresAt: 6_000 },
    Old: { sid: 's3', by: 'Old', expiresAt: 5_000 }
  };

  assert.equal(spbFindLockConflict(divisionLocks, 'Artist', 's1', now), null);
  assert.deepEqual(spbFindLockConflict(divisionLocks, '*', 's1', now), { part: 'QA', by: 'Someone', sid: 's2' });
  assert.equal(spbFindLockConflict(divisionLocks, 'Programmer', 's9', now), null);
  assert.equal(spbFindLockConflict(divisionLocks, 'Old', 's9', now), null);
  assert.deepEqual(spbFindLockConflict(divisionLocks, 'Artist', 's9', now), {
    part: 'Artist',
    by: 'Rina',
    sid: 's1'
  });
  assert.deepEqual(spbFindLockConflict(divisionLocks, '*', 's9', now), {
    part: 'Artist',
    by: 'Rina',
    sid: 's1'
  });
  assert.deepEqual(spbFindLockConflict(divisionLocks, '', 's9', now), {
    part: 'Artist',
    by: 'Rina',
    sid: 's1'
  });
  assert.deepEqual(spbFindLockConflict(divisionLocks, 'QA', 's9', now), {
    part: 'QA',
    by: 'Someone',
    sid: 's2'
  });

  const wholeLock = { '*': { sid: 's1', by: 'Rina', expiresAt: 6_000 } };
  assert.equal(spbFindLockConflict(wholeLock, 'Programmer', 's1', now), null);
  assert.deepEqual(spbFindLockConflict(wholeLock, 'Programmer', 's9', now), {
    part: '*',
    by: 'Rina',
    sid: 's1'
  });
});

test('spbFindChangeLockBlocker checks delete and update diffs against active locks', () => {
  const now = 5_000;
  const locks = { Artist: { sid: 's1', by: 'Rina', expiresAt: 9_000 } };

  assert.equal(spbFindChangeLockBlocker({ op: 'delete' }, locks, '', now), null);
  assert.equal(spbFindChangeLockBlocker({ op: 'delete' }, null, 's2', now), null);
  assert.equal(spbFindChangeLockBlocker({ op: 'delete' }, locks, 's1', now), null);
  assert.deepEqual(spbFindChangeLockBlocker({ op: 'delete' }, locks, 's2', now), {
    part: 'Artist',
    by: 'Rina',
    sid: 's1'
  });

  const op = { op: 'update', base: { id: 1 }, next: { id: 1 } };
  assert.deepEqual(
    spbFindChangeLockBlocker(op, locks, 's2', now, () => ({ generalChanged: true, changedDivisions: [] })),
    { part: 'Artist', by: 'Rina', sid: 's1' }
  );
  assert.deepEqual(
    spbFindChangeLockBlocker(op, locks, 's2', now, () => ({
      generalChanged: false,
      changedDivisions: ['Programmer', 'Artist']
    })),
    { part: 'Artist', by: 'Rina', sid: 's1' }
  );
  assert.equal(
    spbFindChangeLockBlocker(op, locks, 's2', now, () => ({
      generalChanged: false,
      changedDivisions: ['Programmer']
    })),
    null
  );
  assert.equal(spbFindChangeLockBlocker(op, locks, 's2', now, null), null);
  assert.equal(spbFindChangeLockBlocker({ op: 'create' }, locks, 's2', now), null);
});

test('spbAcquireTaskLock acquires, refreshes, upgrades division locks, prunes expired, and reports conflicts', () => {
  const now = 1_000;
  const initial = {
    STALE: { '*': { sid: 'old', by: 'Old', expiresAt: 1_000 } }
  };

  const res1 = spbAcquireTaskLock(initial, {
    taskKey: 'T1',
    part: 'Artist',
    sid: 's1',
    by: '',
    nowMs: now
  });
  assert.equal(res1.ok, true);
  assert.equal(res1.conflict, null);
  assert.deepEqual(res1.lockMap, {
    T1: { Artist: { sid: 's1', by: 'Teammate', expiresAt: now + SPB_LOCK_TTL_MS } }
  });
  assert.equal('STALE' in initial, true);

  const res2 = spbAcquireTaskLock(res1.lockMap, {
    taskKey: 'T1',
    part: 'Programmer',
    sid: 's1',
    by: 'Rina',
    nowMs: now + 500,
    ttlMs: 5_000
  });
  assert.equal(res2.ok, true);
  assert.deepEqual(Object.keys(res2.lockMap.T1).sort(), ['Artist', 'Programmer']);
  assert.equal(res2.lockMap.T1.Programmer.expiresAt, now + 5_500);

  const conflict = spbAcquireTaskLock(res2.lockMap, {
    taskKey: 'T1',
    part: 'Artist',
    sid: 's2',
    by: 'Budi',
    nowMs: now + 600
  });
  assert.equal(conflict.ok, false);
  assert.deepEqual(conflict.conflict, { part: 'Artist', by: 'Teammate', sid: 's1' });
  assert.deepEqual(Object.keys(conflict.lockMap.T1).sort(), ['Artist', 'Programmer']);

  const otherDiv = spbAcquireTaskLock(res2.lockMap, {
    taskKey: 'T1',
    part: 'QA',
    sid: 's2',
    by: 'Budi',
    nowMs: now + 600
  });
  assert.equal(otherDiv.ok, true);
  assert.deepEqual(Object.keys(otherDiv.lockMap.T1).sort(), ['Artist', 'Programmer', 'QA']);

  const upgradeBlocked = spbAcquireTaskLock(otherDiv.lockMap, {
    taskKey: 'T1',
    part: '*',
    sid: 's1',
    by: 'Rina',
    nowMs: now + 700
  });
  assert.equal(upgradeBlocked.ok, false);
  assert.deepEqual(upgradeBlocked.conflict, { part: 'QA', by: 'Budi', sid: 's2' });

  const upgraded = spbAcquireTaskLock(res2.lockMap, {
    taskKey: 'T1',
    part: '*',
    sid: 's1',
    by: 'Rina',
    nowMs: now + 1_000,
    ttlMs: 3_000
  });
  assert.equal(upgraded.ok, true);
  assert.deepEqual(upgraded.lockMap, {
    T1: { '*': { sid: 's1', by: 'Rina', expiresAt: now + 4_000 } }
  });
});

test('spbReleaseTaskLock releases matching sid and part locks, pruning empty tasks safely', () => {
  const initial = {
    T1: {
      Artist: { sid: 's1', by: 'Rina', expiresAt: 9_000 },
      Programmer: { sid: 's1', by: 'Rina', expiresAt: 9_000 },
      QA: { sid: 's2', by: 'Budi', expiresAt: 9_000 }
    }
  };

  assert.deepEqual(spbReleaseTaskLock(null, { taskKey: 'T1', sid: 's1' }), {});
  assert.deepEqual(spbReleaseTaskLock(initial, { taskKey: 'T9', sid: 's1' }), initial);

  const wrongOwner = spbReleaseTaskLock(initial, { taskKey: 'T1', part: 'Artist', sid: 's2' });
  assert.equal('Artist' in wrongOwner.T1, true);

  const releaseOne = spbReleaseTaskLock(initial, { taskKey: 'T1', part: 'Artist', sid: 's1' });
  assert.deepEqual(Object.keys(releaseOne.T1).sort(), ['Programmer', 'QA']);

  const releaseAllS1 = spbReleaseTaskLock(releaseOne, { taskKey: 'T1', sid: 's1' });
  assert.deepEqual(Object.keys(releaseAllS1.T1), ['QA']);

  const releaseEmpty = spbReleaseTaskLock(releaseAllS1, { taskKey: 'T1', sid: 's2' });
  assert.deepEqual(releaseEmpty, {});
  assert.deepEqual(Object.keys(initial.T1).sort(), ['Artist', 'Programmer', 'QA']);
});