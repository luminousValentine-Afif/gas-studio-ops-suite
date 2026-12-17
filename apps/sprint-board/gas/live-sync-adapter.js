/**
 * @fileoverview CacheService-backed board revision counter & 90-second task lock manager.
 */

const SPB_REV_PREFIX_ = 'STUDIOOPS_SPB_REV:';
const SPB_LOCK_PREFIX_ = 'STUDIOOPS_SPB_LOCKS:';
const SPB_REV_TTL_SEC_ = 6 * 3600;
const SPB_LOCK_CACHE_TTL_SEC_ = 180;

function spbBoardKey_(projectCode, sprintName) {
  return `${spbClean(projectCode).toUpperCase()}:${spbClean(sprintName).toLowerCase()}`;
}

function spbGetBoardRevision_(projectCode, sprintName) {
  const key = SPB_REV_PREFIX_ + spbBoardKey_(projectCode, sprintName);
  try {
    const val = CacheService.getScriptCache().get(key);
    return val ? Number(val) || 1 : 1;
  } catch (err) {
    return 1;
  }
}

function spbBumpBoardRevision_(projectCode, sprintName) {
  const key = SPB_REV_PREFIX_ + spbBoardKey_(projectCode, sprintName);
  const nextRev = spbGetBoardRevision_(projectCode, sprintName) + 1;
  try {
    CacheService.getScriptCache().put(key, String(nextRev), SPB_REV_TTL_SEC_);
  } catch (err) {}
  return nextRev;
}

function spbReadLocks_(projectCode, sprintName) {
  const key = SPB_LOCK_PREFIX_ + spbBoardKey_(projectCode, sprintName);
  try {
    const raw = CacheService.getScriptCache().get(key);
    if (!raw) return {};
    return spbPruneExpiredLocks(JSON.parse(raw), Date.now());
  } catch (err) {
    return {};
  }
}

function spbWriteLocks_(projectCode, sprintName, lockMap) {
  const key = SPB_LOCK_PREFIX_ + spbBoardKey_(projectCode, sprintName);
  const pruned = spbPruneExpiredLocks(lockMap, Date.now());
  try {
    CacheService.getScriptCache().put(key, JSON.stringify(pruned), SPB_LOCK_CACHE_TTL_SEC_);
  } catch (err) {}
  return pruned;
}

function spbAcquireLock_(projectCode, sprintName, taskKey, part, sid, actorName) {
  return soWithScriptLock_(() => {
    const current = spbReadLocks_(projectCode, sprintName);
    const res = spbAcquireTaskLock(current, {
      taskKey: spbClean(taskKey).toLowerCase(),
      part,
      sid,
      by: actorName,
      nowMs: Date.now(),
      ttlMs: SPB_LOCK_TTL_MS
    });
    const saved = spbWriteLocks_(projectCode, sprintName, res.lockMap);
    return { ok: res.ok, conflict: res.conflict, locks: saved };
  });
}

function spbReleaseLock_(projectCode, sprintName, taskKey, part, sid) {
  return soWithScriptLock_(() => {
    const current = spbReadLocks_(projectCode, sprintName);
    const next = spbReleaseTaskLock(current, {
      taskKey: spbClean(taskKey).toLowerCase(),
      part,
      sid
    });
    const saved = spbWriteLocks_(projectCode, sprintName, next);
    return { ok: true, locks: saved };
  });
}

function spbHeartbeatLocks_(projectCode, sprintName, heldLocks, sid, actorName) {
  if (!Array.isArray(heldLocks) || heldLocks.length === 0 || !sid) {
    return spbReadLocks_(projectCode, sprintName);
  }
  return soWithScriptLock_(() => {
    let lockMap = spbReadLocks_(projectCode, sprintName);
    const nowMs = Date.now();
    heldLocks.forEach((h) => {
      if (!h || !h.key) return;
      const res = spbAcquireTaskLock(lockMap, {
        taskKey: spbClean(h.key).toLowerCase(),
        part: h.part || SPB_WHOLE_LOCK,
        sid,
        by: actorName,
        nowMs,
        ttlMs: SPB_LOCK_TTL_MS
      });
      lockMap = res.lockMap;
    });
    return spbWriteLocks_(projectCode, sprintName, lockMap);
  });
}
