/**
 * @fileoverview Pure optimistic locking policy (whole-task vs per-division concurrency rules).
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

const SPB_WHOLE_LOCK = '*';
const SPB_LOCK_TTL_MS = 90 * 1000;

/**
 * @typedef {Object} SpbLockEntry
 * @property {string} sid
 * @property {string} by
 * @property {number} expiresAt
 */

/**
 * Normalizes a requested lock scope to '*' (whole task) or a division name.
 * @param {string} part
 * @returns {string}
 */
function spbNormalizeLockPart(part) {
  const clean = String(part === null || part === undefined ? '' : part).trim();
  if (!clean || clean === SPB_WHOLE_LOCK) return SPB_WHOLE_LOCK;
  return clean;
}

/**
 * Returns a copy of a board's lock map with all expired entries removed.
 * @param {Object<string, Object<string, SpbLockEntry>>} lockMap
 * @param {number} nowMs
 * @returns {Object<string, Object<string, SpbLockEntry>>}
 */
function spbPruneExpiredLocks(lockMap, nowMs) {
  const cleaned = {};
  Object.keys(lockMap || {}).forEach((taskKey) => {
    const byPart = lockMap[taskKey] || {};
    const validParts = {};
    Object.keys(byPart).forEach((part) => {
      const entry = byPart[part];
      if (entry && typeof entry.expiresAt === 'number' && entry.expiresAt > nowMs) {
        validParts[part] = entry;
      }
    });
    if (Object.keys(validParts).length > 0) {
      cleaned[taskKey] = validParts;
    }
  });
  return cleaned;
}

/**
 * Checks whether a requested lock scope conflicts with another tab's active lock.
 * - '*' conflicts with ANY lock on that task.
 * - Division lock conflicts with '*' or the same division lock.
 * @param {Object<string, SpbLockEntry>|null|undefined} taskLocks
 * @param {string} requestedPart
 * @param {string} requesterSid
 * @param {number} nowMs
 * @returns {{ part: string, by: string, sid: string }|null}
 */
function spbFindLockConflict(taskLocks, requestedPart, requesterSid, nowMs) {
  if (!taskLocks || typeof taskLocks !== 'object') return null;
  const scope = spbNormalizeLockPart(requestedPart);

  const parts = Object.keys(taskLocks);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const entry = taskLocks[part];
    if (!entry || entry.expiresAt <= nowMs) continue;
    if (requesterSid && entry.sid === requesterSid) continue;

    if (scope === SPB_WHOLE_LOCK || part === SPB_WHOLE_LOCK || part === scope) {
      return { part, by: entry.by || 'Someone', sid: entry.sid };
    }
  }
  return null;
}

/**
 * Server-side lock check executed during save/delete to close live-polling windows.
 * @param {{ op: string, base?: Object, next?: Object, sid?: string }} changeOp
 * @param {Object<string, SpbLockEntry>|null|undefined} taskLocks
 * @param {string} requesterSid
 * @param {number} nowMs
 * @param {function(Object, Object): { generalChanged: boolean, changedDivisions: string[] }} diffPartsFn
 * @returns {{ part: string, by: string, sid: string }|null}
 */
function spbFindChangeLockBlocker(changeOp, taskLocks, requesterSid, nowMs, diffPartsFn) {
  if (!requesterSid || !taskLocks) return null;

  if (changeOp.op === 'delete') {
    return spbFindLockConflict(taskLocks, SPB_WHOLE_LOCK, requesterSid, nowMs);
  }

  if (changeOp.op === 'update' && changeOp.base && changeOp.next && typeof diffPartsFn === 'function') {
    const diff = diffPartsFn(changeOp.base, changeOp.next);
    if (diff.generalChanged) {
      return spbFindLockConflict(taskLocks, SPB_WHOLE_LOCK, requesterSid, nowMs);
    }
    for (let i = 0; i < diff.changedDivisions.length; i++) {
      const blocker = spbFindLockConflict(taskLocks, diff.changedDivisions[i], requesterSid, nowMs);
      if (blocker) return blocker;
    }
  }

  return null;
}

/**
 * Attempts to acquire or refresh a scoped lock for a task.
 * @param {Object<string, Object<string, SpbLockEntry>>} lockMap
 * @param {{ taskKey: string, part: string, sid: string, by: string, nowMs: number, ttlMs?: number }} req
 * @returns {{ ok: boolean, conflict: { part: string, by: string, sid: string }|null, lockMap: Object }}
 */
function spbAcquireTaskLock(lockMap, req) {
  const nowMs = req.nowMs;
  const ttlMs = req.ttlMs || SPB_LOCK_TTL_MS;
  const cleanMap = spbPruneExpiredLocks(lockMap, nowMs);
  const scope = spbNormalizeLockPart(req.part);
  const existingTaskLocks = cleanMap[req.taskKey] || {};

  const conflict = spbFindLockConflict(existingTaskLocks, scope, req.sid, nowMs);
  if (conflict) {
    return { ok: false, conflict, lockMap: cleanMap };
  }

  // If upgrading from division locks on the same tab to '*', replace same-sid division locks
  const updatedTaskLocks = {};
  Object.keys(existingTaskLocks).forEach((p) => {
    if (scope === SPB_WHOLE_LOCK && existingTaskLocks[p].sid === req.sid) return;
    updatedTaskLocks[p] = existingTaskLocks[p];
  });

  updatedTaskLocks[scope] = {
    sid: req.sid,
    by: req.by || 'Teammate',
    expiresAt: nowMs + ttlMs
  };
  cleanMap[req.taskKey] = updatedTaskLocks;

  return { ok: true, conflict: null, lockMap: cleanMap };
}

/**
 * Releases a scoped lock owned by requesterSid.
 * @param {Object<string, Object<string, SpbLockEntry>>} lockMap
 * @param {{ taskKey: string, part?: string, sid: string }} req
 * @returns {Object}
 */
function spbReleaseTaskLock(lockMap, req) {
  const copy = Object.assign({}, lockMap || {});
  const taskLocks = copy[req.taskKey];
  if (!taskLocks) return copy;

  const scope = req.part ? spbNormalizeLockPart(req.part) : '';
  const nextTaskLocks = {};

  Object.keys(taskLocks).forEach((p) => {
    const entry = taskLocks[p];
    const sameSid = entry && entry.sid === req.sid;
    const matchesPart = !scope || p === scope;
    if (!(sameSid && matchesPart)) {
      nextTaskLocks[p] = entry;
    }
  });

  if (Object.keys(nextTaskLocks).length > 0) {
    copy[req.taskKey] = nextTaskLocks;
  } else {
    delete copy[req.taskKey];
  }
  return copy;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SPB_WHOLE_LOCK,
    SPB_LOCK_TTL_MS,
    spbNormalizeLockPart,
    spbPruneExpiredLocks,
    spbFindLockConflict,
    spbFindChangeLockBlocker,
    spbAcquireTaskLock,
    spbReleaseTaskLock
  };
}
