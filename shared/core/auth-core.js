/**
 * @fileoverview Pure RBAC authentication, session validation, and lockout logic.
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

const SO_VALID_ROLES = ['Admin', 'Editor', 'Viewer'];
const SO_DEFAULT_SESSION_MINUTES = 360;
const SO_LOCKOUT_MAX_FAILURES = 10;
const SO_LOCKOUT_WINDOW_MS = 5 * 60 * 1000;

/**
 * @typedef {'Admin'|'Editor'|'Viewer'} SoRole
 */

/**
 * @typedef {Object} SoSessionMinutesCheck
 * @property {boolean} valid
 * @property {number} minutes
 * @property {string} reason
 */

/**
 * @typedef {Object} SoSystemConfig
 * @property {string} systemId
 * @property {string} systemName
 * @property {boolean} active
 * @property {boolean} authEnabled
 * @property {number} sessionMinutes
 */

/**
 * @typedef {Object} SoUserRecord
 * @property {string} userId
 * @property {string} displayName
 * @property {string} division
 * @property {string} email
 * @property {string} job
 * @property {boolean} active
 */

/**
 * @typedef {Object} SoAuthSession
 * @property {string} systemId
 * @property {string} userId
 * @property {string} displayName
 * @property {string} division
 * @property {SoRole} role
 * @property {boolean} authEnabled
 * @property {number} issuedAt
 * @property {number} expiresAt
 */

/**
 * @typedef {Object} SoAuthVerifyResult
 * @property {boolean} ok
 * @property {'SUCCESS'|'FAILED'|'DENIED'} status
 * @property {boolean} authEnabled
 * @property {string} message
 * @property {SoAuthSession|null} session
 */

/**
 * @typedef {Object} SoLockoutEvaluation
 * @property {boolean} locked
 * @property {number} remainingMs
 * @property {number[]} recentFailures
 */

/**
 * Normalizes a role string to 'Admin', 'Editor', or 'Viewer'.
 * Unknown or blank roles safely downgrade to 'Viewer'.
 * @param {*} rawRole
 * @returns {SoRole}
 */
function soNormalizeRole(rawRole) {
  const text = String(rawRole === null || rawRole === undefined ? '' : rawRole).trim().toLowerCase();
  if (text === 'admin') return 'Admin';
  if (text === 'editor') return 'Editor';
  return 'Viewer';
}

/**
 * Validates and parses a Session Minutes setting.
 * Blank falls back to SO_DEFAULT_SESSION_MINUTES (360). Rejects formatted numbers like '1,440'.
 * @param {*} rawValue
 * @returns {SoSessionMinutesCheck}
 */
function soParseSessionMinutes(rawValue) {
  const text = String(rawValue === null || rawValue === undefined ? '' : rawValue).trim();
  if (!text) {
    return { valid: true, minutes: SO_DEFAULT_SESSION_MINUTES, reason: '' };
  }

  if (!/^\d+$/.test(text)) {
    return { valid: false, minutes: 0, reason: 'Session Minutes must be a positive integer.' };
  }

  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { valid: false, minutes: 0, reason: 'Session Minutes must be greater than zero.' };
  }

  return { valid: true, minutes: parsed, reason: '' };
}

/**
 * Parses an optional Expired At date string.
 * @param {*} rawValue
 * @returns {{ hasExpiry: boolean, timestampMs: number|null, valid: boolean }}
 */
function soParseExpiryTimestamp(rawValue) {
  const text = String(rawValue === null || rawValue === undefined ? '' : rawValue).trim();
  if (!text) {
    return { hasExpiry: false, timestampMs: null, valid: true };
  }

  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) {
    return { hasExpiry: true, timestampMs: null, valid: false };
  }

  return { hasExpiry: true, timestampMs: parsed, valid: true };
}

/**
 * Evaluates sliding-window brute-force lockout state.
 * @param {number[]} failureTimestamps
 * @param {number} nowMs
 * @returns {SoLockoutEvaluation}
 */
function soEvaluateLockout(failureTimestamps, nowMs) {
  const cutoff = nowMs - SO_LOCKOUT_WINDOW_MS;
  const recentFailures = (Array.isArray(failureTimestamps) ? failureTimestamps : [])
    .filter((ts) => typeof ts === 'number' && Number.isFinite(ts) && ts >= cutoff)
    .sort((a, b) => a - b);

  if (recentFailures.length >= SO_LOCKOUT_MAX_FAILURES) {
    const oldest = recentFailures[0];
    const remainingMs = Math.max(0, oldest + SO_LOCKOUT_WINDOW_MS - nowMs);
    return { locked: remainingMs > 0, remainingMs, recentFailures };
  }

  return { locked: false, remainingMs: 0, recentFailures };
}

/**
 * Builds a lookup map of Users keyed by User ID.
 * @param {Array<Object<string, string>>} userObjects
 * @returns {Object<string, SoUserRecord>}
 */
function soBuildUsersMap(userObjects) {
  const map = {};
  (Array.isArray(userObjects) ? userObjects : []).forEach((row) => {
    const userId = String(row['User ID'] || '').trim();
    if (!userId) return;

    const activeRaw = String(row['Active'] || '').trim().toUpperCase();
    const active = ['TRUE', 'YES', 'Y', '1', 'ACTIVE'].indexOf(activeRaw) >= 0;

    map[userId] = {
      userId,
      displayName: String(row['Display Name'] || '').trim() || userId,
      division: String(row['Division'] || '').trim(),
      email: String(row['Email'] || '').trim(),
      job: String(row['Job'] || '').trim(),
      active
    };
  });
  return map;
}

/**
 * Extracts configuration for a single System ID from Systems sheet objects.
 * @param {Array<Object<string, string>>} systemObjects
 * @param {string} systemId
 * @returns {SoSystemConfig|null}
 */
function soParseSystemConfig(systemObjects, systemId) {
  const targetId = String(systemId || '').trim();
  if (!targetId || !Array.isArray(systemObjects)) return null;

  for (let i = 0; i < systemObjects.length; i++) {
    const row = systemObjects[i];
    if (String(row['System ID'] || '').trim() !== targetId) continue;

    const activeRaw = String(row['Active'] || '').trim().toUpperCase();
    const authRaw = String(row['Auth Enabled'] || '').trim().toUpperCase();
    const truthy = ['TRUE', 'YES', 'Y', '1', 'ACTIVE'];

    const sessionCheck = soParseSessionMinutes(row['Session Minutes']);
    const sessionMinutes = sessionCheck.valid ? sessionCheck.minutes : 0;

    return {
      systemId: targetId,
      systemName: String(row['System Name'] || '').trim() || targetId,
      active: truthy.indexOf(activeRaw) >= 0,
      authEnabled: truthy.indexOf(authRaw) >= 0,
      sessionMinutes
    };
  }

  return null;
}

/**
 * Verifies an access code against system config, user directory, and access rules.
 * @param {Object} params
 * @param {SoSystemConfig|null} params.system
 * @param {Object<string, SoUserRecord>} params.usersMap
 * @param {Array<Object<string, string>>} params.accessObjects
 * @param {string} params.accessCode
 * @param {number} params.nowMs
 * @returns {SoAuthVerifyResult}
 */
function soVerifyAccessMatch({ system, usersMap, accessObjects, accessCode, nowMs }) {
  if (!system) {
    return {
      ok: false,
      status: 'DENIED',
      authEnabled: true,
      message: 'System is not registered in Auth Spreadsheet.',
      session: null
    };
  }

  if (!system.active) {
    return {
      ok: false,
      status: 'DENIED',
      authEnabled: system.authEnabled,
      message: `${system.systemName} is currently disabled.`,
      session: null
    };
  }

  const ttlMs = (system.sessionMinutes > 0 ? system.sessionMinutes : SO_DEFAULT_SESSION_MINUTES) * 60 * 1000;

  if (!system.authEnabled) {
    return {
      ok: true,
      status: 'SUCCESS',
      authEnabled: false,
      message: 'Authentication disabled; open access granted.',
      session: {
        systemId: system.systemId,
        userId: '',
        displayName: 'Open Access',
        division: '',
        role: 'Admin',
        authEnabled: false,
        issuedAt: nowMs,
        expiresAt: nowMs + ttlMs
      }
    };
  }

  if (system.sessionMinutes <= 0) {
    return {
      ok: false,
      status: 'DENIED',
      authEnabled: true,
      message: 'Invalid Session Minutes configuration in Systems sheet.',
      session: null
    };
  }

  const codeInput = String(accessCode === null || accessCode === undefined ? '' : accessCode).trim();
  if (!codeInput) {
    return {
      ok: false,
      status: 'FAILED',
      authEnabled: true,
      message: 'Access code is required.',
      session: null
    };
  }

  const truthy = ['TRUE', 'YES', 'Y', '1', 'ACTIVE'];
  let matchedRow = null;

  for (let i = 0; i < (accessObjects || []).length; i++) {
    const row = accessObjects[i];
    if (String(row['System ID'] || '').trim() !== system.systemId) continue;
    if (truthy.indexOf(String(row['Active'] || '').trim().toUpperCase()) < 0) continue;
    if (String(row['Access Code'] || '').trim() === codeInput) {
      matchedRow = row;
      break;
    }
  }

  if (!matchedRow) {
    return {
      ok: false,
      status: 'FAILED',
      authEnabled: true,
      message: 'Invalid or inactive access code.',
      session: null
    };
  }

  const expiry = soParseExpiryTimestamp(matchedRow['Expired At']);
  if (expiry.hasExpiry && !expiry.valid) {
    return {
      ok: false,
      status: 'FAILED',
      authEnabled: true,
      message: 'Access code has an invalid expiration date.',
      session: null
    };
  }
  if (expiry.hasExpiry && nowMs > expiry.timestampMs) {
    return {
      ok: false,
      status: 'FAILED',
      authEnabled: true,
      message: 'Access code has expired.',
      session: null
    };
  }

  const userId = String(matchedRow['User ID'] || '').trim();
  const user = usersMap && Object.prototype.hasOwnProperty.call(usersMap, userId)
    ? usersMap[userId]
    : null;
  if (!user || !user.active) {
    return {
      ok: false,
      status: 'FAILED',
      authEnabled: true,
      message: 'User account is missing or inactive.',
      session: null
    };
  }

  const role = soNormalizeRole(matchedRow['Role']);

  return {
    ok: true,
    status: 'SUCCESS',
    authEnabled: true,
    message: 'Login succeeded.',
    session: {
      systemId: system.systemId,
      userId: user.userId,
      displayName: user.displayName,
      division: user.division,
      role,
      authEnabled: true,
      issuedAt: nowMs,
      expiresAt: nowMs + ttlMs
    }
  };
}

/**
 * Validates that a session object is structurally intact and unexpired.
 * @param {SoAuthSession|null|undefined} session
 * @param {number} nowMs
 * @returns {boolean}
 */
function soIsSessionValid(session, nowMs) {
  if (!session || typeof session !== 'object') return false;
  if (!session.systemId || !session.role) return false;
  if (typeof session.expiresAt !== 'number' || !Number.isFinite(session.expiresAt)) return false;
  return nowMs <= session.expiresAt;
}

/**
 * Checks if a session satisfies any of the allowed RBAC roles.
 * @param {SoAuthSession|null|undefined} session
 * @param {SoRole[]} allowedRoles
 * @returns {boolean}
 */
function soHasRequiredRole(session, allowedRoles) {
  if (!session || !Array.isArray(allowedRoles) || allowedRoles.length === 0) return false;
  return allowedRoles.indexOf(session.role) >= 0;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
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
  };
}
