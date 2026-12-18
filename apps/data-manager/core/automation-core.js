/**
 * @fileoverview Pure pluggable Daily Mission generator & schedule helpers (quest_set automation).
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

const DM_AUTOMATION_KINDS = {
  quest_set: {
    kind: 'quest_set',
    label: 'Daily Mission Scheduler (5/day)',
    description: 'Selects 5 balanced missions per day (2 Easy, 2 Medium, 1 Hard) without repeating across adjacent days.'
  }
};

/**
 * Formats a UTC epoch timestamp in the target offset (default UTC+8) as YYYY-MM-DD.
 * @param {number} epochMs
 * @param {number} [offsetHours=8]
 * @returns {string}
 */
function dmFormatUtcOffsetDate(epochMs, offsetHours = 8) {
  const shifted = new Date(epochMs + offsetHours * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Adds deltaDays calendar days to a YYYY-MM-DD string.
 * @param {string} ymd
 * @param {number} deltaDays
 * @returns {string}
 */
function dmAddDays(ymd, deltaDays) {
  const match = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error(`Invalid YYYY-MM-DD date: "${ymd}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new Error(`Invalid YYYY-MM-DD date: "${ymd}"`);
  }
  const ms = Date.UTC(year, month - 1, day + Number(deltaDays || 0));
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const outDay = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${outDay}`;
}

/**
 * Deterministic Mulberry32 PRNG for reproducible test runs and daily mission rolls.
 * @param {number} seed
 * @returns {function(): number}
 */
function dmCreateSeededRng(seed) {
  let state = (Number(seed) || 1) >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dmShuffleWithRng_(arr, rng) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Generates a multi-day Daily Mission schedule from a mission pool.
 * Expects pool entries: { id, missionType, category, difficulty, active }.
 * Default quotas: difficulty 1 (Easy) = 2, difficulty 2 (Medium) = 2, difficulty 3 (Hard) = 1.
 * @param {Object} params
 * @param {Array<Object>} params.pool
 * @param {string} params.startDate
 * @param {number} [params.days=7]
 * @param {Array<string|number>} [params.previousDayIds=[]]
 * @param {number} [params.seed=1]
 * @param {Object<string, number>} [params.quotas]
 * @returns {Array<{ date: string, missions: Array<Object> }>}
 */
function dmGenerateDailyMissionWindow({
  pool,
  startDate,
  days = 7,
  previousDayIds = [],
  seed = 1,
  quotas = { 1: 2, 2: 2, 3: 1 }
}) {
  const activePool = (Array.isArray(pool) ? pool : []).filter((m) => m && m.active !== false);
  const totalNeeded = Object.keys(quotas || {}).reduce((sum, k) => sum + Math.max(0, Number(quotas[k]) || 0), 0);
  if (totalNeeded > 0 && activePool.length < totalNeeded) {
    throw new Error(`Daily Mission pool needs at least ${totalNeeded} active missions.`);
  }

  const rng = dmCreateSeededRng(seed);
  const usedInWindow = new Set();
  let lastDayIds = new Set((previousDayIds || []).map(String));
  const schedule = [];

  for (let dayIdx = 0; dayIdx < days; dayIdx++) {
    const date = dmAddDays(startDate, dayIdx);
    const chosen = [];
    const chosenIds = new Set();
    const usedCategories = new Set();

    Object.keys(quotas).forEach((diffKey) => {
      const needed = Number(quotas[diffKey]) || 0;
      const tierCandidates = dmShuffleWithRng_(
        activePool.filter((m) => String(m.difficulty) === String(diffKey)),
        rng
      );

      for (let pick = 0; pick < needed; pick++) {
        // Priority: unused in window + not yesterday + fresh category -> fallback gracefully
        const candidate =
          tierCandidates.find((m) => !chosenIds.has(String(m.id)) && !usedInWindow.has(String(m.id)) && !lastDayIds.has(String(m.id)) && !usedCategories.has(String(m.category))) ||
          tierCandidates.find((m) => !chosenIds.has(String(m.id)) && !usedInWindow.has(String(m.id)) && !lastDayIds.has(String(m.id))) ||
          tierCandidates.find((m) => !chosenIds.has(String(m.id)) && !lastDayIds.has(String(m.id))) ||
          tierCandidates.find((m) => !chosenIds.has(String(m.id)));

        if (!candidate) {
          throw new Error(`Not enough missions in difficulty tier "${diffKey}" to fill ${date}.`);
        }

        chosen.push(candidate);
        chosenIds.add(String(candidate.id));
        usedInWindow.add(String(candidate.id));
        usedCategories.add(String(candidate.category));
      }
    });

    lastDayIds = chosenIds;
    schedule.push({ date, missions: chosen });
  }

  return schedule;
}

/**
 * Compiles generated daily mission assignments into one uniform envelope document per day.
 * @param {Object} params
 * @param {string} params.typeId
 * @param {Array<{ date: string, missions: Array<Object> }>} params.dayAssignments
 * @param {Object} [params.meta={}]
 * @param {number} [params.offsetHours=8]
 * @returns {Array<{ date: string, startDate: string, endDate: string, document: Object }>}
 */
function dmBuildDailyMissionDocs({ typeId, dayAssignments, meta = {}, offsetHours = 8 }) {
  return (dayAssignments || []).map((entry) => {
    const [y, m, d] = entry.date.split('-').map(Number);
    const startUtc = new Date(Date.UTC(y, m - 1, d, 0 - offsetHours, 0, 0)).toISOString();
    const endUtc = new Date(Date.UTC(y, m - 1, d, 23 - offsetHours, 59, 59)).toISOString();

    return {
      date: entry.date,
      startDate: startUtc,
      endDate: endUtc,
      document: {
        schemaVersion: Number(meta.schemaVersion) || 1,
        type: typeId || 'daily_missions',
        createdAt: meta.createdAt || startUtc,
        updatedAt: Array.isArray(meta.updatedAt) ? meta.updatedAt : [],
        publishedBy: meta.publishedBy || 'Automation',
        startDate: startUtc,
        endDate: endUtc,
        items: entry.missions.map((q) => ({
          missionType: q.missionType,
          category: q.category,
          difficulty: q.difficulty
        }))
      }
    };
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DM_AUTOMATION_KINDS,
    dmFormatUtcOffsetDate,
    dmAddDays,
    dmCreateSeededRng,
    dmGenerateDailyMissionWindow,
    dmBuildDailyMissionDocs
  };
}
