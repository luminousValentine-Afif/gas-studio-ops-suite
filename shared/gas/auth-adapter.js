/**
 * @fileoverview Google Apps Script adapter for StudioOps RBAC authentication & audit logging.
 * Delegates pure validation/matching rules to shared/core/auth-core.js.
 */

const SO_AUTH_SYS_CACHE_KEY_ = 'STUDIOOPS_AUTH_SYSTEM_V1';
const SO_AUTH_SYS_CACHE_SEC_ = 60;
const SO_AUTH_FAIL_CACHE_KEY_ = 'STUDIOOPS_AUTH_FAILURES_V1';
const SO_TOKEN_PROP_PREFIX_ = 'STUDIOOPS_TOKEN_';

/**
 * Generates a cryptographically strong hex session token.
 * @returns {string}
 */
function soGenerateSessionToken_() {
  const seed = `${Utilities.getUuid()}:${Utilities.getUuid()}:${Date.now()}`;
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed, Utilities.Charset.UTF_8);
  return bytes
    .map((b) => ((b < 0 ? b + 256 : b).toString(16)).padStart(2, '0'))
    .join('');
}

/**
 * Reads and caches the current app's Systems row for 60 seconds.
 * @returns {SoSystemConfig|null}
 */
function soReadSystemConfigCached_() {
  const systemId = soGetAuthSystemId_();
  const cacheKey = `${SO_AUTH_SYS_CACHE_KEY_}:${systemId}`;
  const cache = CacheService.getScriptCache();

  try {
    const cached = cache.get(cacheKey);
    if (cached) return JSON.parse(cached);
  } catch (err) {
    // Fall through to sheet read
  }

  const ss = soOpenSpreadsheetMemo_(soGetAuthSpreadsheetId_());
  const rows = soReadSheetMatrix_(ss, 'Systems');
  const system = soParseSystemConfig(soRowsToObjects(rows), systemId);

  if (system) {
    try {
      cache.put(cacheKey, JSON.stringify(system), SO_AUTH_SYS_CACHE_SEC_);
    } catch (err) {
      // Cache write failure is non-fatal
    }
  }
  return system;
}

/**
 * Checks brute-force lockout state and optionally records a failed attempt.
 * @param {boolean} recordFailure
 * @returns {SoLockoutEvaluation}
 */
function soCheckLockout_(recordFailure = false) {
  const nowMs = Date.now();
  const cache = CacheService.getScriptCache();
  let timestamps = [];

  try {
    const raw = cache.get(SO_AUTH_FAIL_CACHE_KEY_);
    if (raw) timestamps = JSON.parse(raw);
  } catch (err) {
    timestamps = [];
  }

  const evaluation = soEvaluateLockout(timestamps, nowMs);
  if (recordFailure) {
    const updated = evaluation.recentFailures.concat([nowMs]);
    try {
      cache.put(SO_AUTH_FAIL_CACHE_KEY_, JSON.stringify(updated), Math.ceil(SO_LOCKOUT_WINDOW_MS / 1000));
    } catch (err) {
      // Ignore cache failure
    }
    return soEvaluateLockout(updated, nowMs);
  }

  return evaluation;
}

/**
 * Appends a security audit row to Auth Spreadsheet > AuditLog.
 * Never throws so login behavior is resilient if AuditLog is absent.
 * @param {string} systemId
 * @param {string} userId
 * @param {string} displayName
 * @param {string} status
 * @param {string} message
 */
function soWriteAuditLog_(systemId, userId, displayName, status, message) {
  try {
    const ss = soOpenSpreadsheetMemo_(soGetAuthSpreadsheetId_());
    let sheet = ss.getSheetByName('AuditLog');
    if (!sheet) {
      sheet = ss.insertSheet('AuditLog');
      sheet.getRange(1, 1, 1, 6).setValues([
        ['Timestamp', 'System ID', 'User ID', 'Display Name', 'Status', 'Message']
      ]);
      sheet.setFrozenRows(1);
    }

    const tz = Session.getScriptTimeZone() || 'UTC';
    const stamp = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss');
    sheet.appendRow([stamp, systemId, userId, displayName, status, message]);
  } catch (err) {
    console.warn('StudioOps audit log skipped:', err && err.message ? err.message : err);
  }
}

/**
 * Saves an authenticated session token in Script Properties.
 * @param {string} token
 * @param {SoAuthSession} session
 */
function soSaveSessionToken_(token, session) {
  PropertiesService.getScriptProperties().setProperty(
    `${SO_TOKEN_PROP_PREFIX_}${token}`,
    JSON.stringify(session)
  );
  soCleanupExpiredTokens_();
}

/**
 * Loads and validates a stored session token from Script Properties.
 * @param {string} token
 * @returns {SoAuthSession|null}
 */
function soLoadSessionToken_(token) {
  const clean = soCleanText(token);
  if (!clean) return null;

  const props = PropertiesService.getScriptProperties();
  const key = `${SO_TOKEN_PROP_PREFIX_}${clean}`;
  const raw = props.getProperty(key);
  if (!raw) return null;

  try {
    const session = JSON.parse(raw);
    if (!soIsSessionValid(session, Date.now())) {
      props.deleteProperty(key);
      return null;
    }
    return session;
  } catch (err) {
    props.deleteProperty(key);
    return null;
  }
}

/**
 * Opportunistically removes expired session tokens from Script Properties.
 */
function soCleanupExpiredTokens_() {
  try {
    const props = PropertiesService.getScriptProperties();
    const all = props.getProperties();
    const nowMs = Date.now();
    Object.keys(all).forEach((key) => {
      if (key.indexOf(SO_TOKEN_PROP_PREFIX_) !== 0) return;
      try {
        const session = JSON.parse(all[key]);
        if (!soIsSessionValid(session, nowMs)) {
          props.deleteProperty(key);
        }
      } catch (err) {
        props.deleteProperty(key);
      }
    });
  } catch (err) {
    // Non-fatal cleanup
  }
}

/**
 * Enforces an authenticated session for any public GAS endpoint.
 * @param {string} authToken
 * @returns {SoAuthSession}
 */
function requireWebAuth_(authToken) {
  const system = soReadSystemConfigCached_();
  if (!system || !system.active) {
    throw new Error('UNAUTHORIZED: This application is currently disabled or unconfigured.');
  }

  if (!system.authEnabled) {
    return {
      systemId: system.systemId,
      userId: '',
      displayName: 'Open Access',
      division: '',
      role: 'Admin',
      authEnabled: false,
      issuedAt: Date.now(),
      expiresAt: Date.now() + 3600000
    };
  }

  const session = soLoadSessionToken_(authToken);
  if (!session || session.systemId !== system.systemId) {
    throw new Error('UNAUTHORIZED: Session expired or invalid. Please sign in again.');
  }

  return session;
}

/**
 * Enforces both authentication and one of the required RBAC roles.
 * @param {string} authToken
 * @param {SoRole[]} allowedRoles
 * @returns {SoAuthSession}
 */
function requireWebRole_(authToken, allowedRoles) {
  const session = requireWebAuth_(authToken);
  if (!soHasRequiredRole(session, allowedRoles)) {
    throw new Error(`FORBIDDEN: Requires role ${allowedRoles.join(' or ')}.`);
  }
  return session;
}

/**
 * Public endpoint: returns public auth state without exposing secrets.
 * @returns {{ authEnabled: boolean, systemName: string, systemId: string, active: boolean }}
 */
function getWebAuthState() {
  try {
    const system = soReadSystemConfigCached_();
    if (!system) {
      return { active: false, authEnabled: true, systemId: soGetAuthSystemId_(), systemName: 'StudioOps App' };
    }
    return {
      active: system.active,
      authEnabled: system.authEnabled,
      systemId: system.systemId,
      systemName: system.systemName
    };
  } catch (err) {
    return { active: false, authEnabled: true, systemId: '', systemName: 'StudioOps App', error: err.message };
  }
}

/**
 * Public endpoint: verifies an access code and issues a session token.
 * @param {string} accessCode
 * @returns {{ success: boolean, token: string, session: SoAuthSession|null, authEnabled: boolean, message: string }}
 */
function verifyWebAccessCode(accessCode) {
  const lockout = soCheckLockout_(false);
  if (lockout.locked) {
    const waitSec = Math.max(1, Math.ceil(lockout.remainingMs / 1000));
    return {
      success: false,
      token: '',
      session: null,
      authEnabled: true,
      message: `Too many failed attempts. Please wait ${waitSec}s and try again.`
    };
  }

  const system = soReadSystemConfigCached_();
  const ss = soOpenSpreadsheetMemo_(soGetAuthSpreadsheetId_());
  const usersMap = soBuildUsersMap(soRowsToObjects(soReadSheetMatrix_(ss, 'Users')));
  const accessObjects = soRowsToObjects(soReadSheetMatrix_(ss, 'AccessCodes'));

  const result = soVerifyAccessMatch({
    system,
    usersMap,
    accessObjects,
    accessCode,
    nowMs: Date.now()
  });

  if (!result.ok) {
    if (result.status === 'FAILED') soCheckLockout_(true);
    soWriteAuditLog_(
      system ? system.systemId : soGetScriptProp_('WEB_AUTH_SYSTEM_ID', false),
      '',
      '',
      result.status,
      result.message
    );
    return {
      success: false,
      token: '',
      session: null,
      authEnabled: result.authEnabled,
      message: result.message
    };
  }

  let token = '';
  if (result.authEnabled && result.session) {
    token = soGenerateSessionToken_();
    soSaveSessionToken_(token, result.session);
  }

  soWriteAuditLog_(
    result.session.systemId,
    result.session.userId,
    result.session.displayName,
    'SUCCESS',
    result.message
  );

  return {
    success: true,
    token,
    session: result.session,
    authEnabled: result.authEnabled,
    message: result.message
  };
}

/**
 * Public endpoint: validates a saved client token on page load.
 * @param {string} authToken
 * @returns {{ success: boolean, session: SoAuthSession|null, authEnabled: boolean }}
 */
function checkWebAuthSession(authToken) {
  try {
    const session = requireWebAuth_(authToken);
    return {
      success: true,
      session,
      authEnabled: session.authEnabled
    };
  } catch (err) {
    return {
      success: false,
      session: null,
      authEnabled: true
    };
  }
}
