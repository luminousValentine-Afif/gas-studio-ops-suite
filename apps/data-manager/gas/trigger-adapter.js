/**
 * @fileoverview Daily Mission automation runner and Apps Script time-based trigger installer.
 */

const DM_TRIGGER_UID_PROP_ = 'DM_AUTOMATION_TRIGGER_UID';

function dmBuildMissionScheduleForActiveProject_(typeId, options) {
  const entry = dmReadTypeEntries_().find((t) => t.id === typeId);
  if (!entry) throw new Error(`Data type "${typeId}" not found.`);

  const records = dmReadRecords_(entry);
  const pool = records.map((r) => ({
    id: r.id || r._id,
    missionType: r.missionType,
    category: r.category,
    difficulty: r.difficulty,
    active: r.active !== false
  }));

  const opts = options || {};
  const startDate = soCleanText(opts.startDate) || dmFormatUtcOffsetDate(Date.now(), DM_APP_CONFIG.DATETIME_OFFSET_HOURS);
  const days = Math.min(30, Math.max(1, Number(opts.days) || 7));
  const seed = Number(opts.seed) || Math.floor(Date.now() / 86400000);

  const assignments = dmGenerateDailyMissionWindow({ pool, startDate, days, seed });
  const docs = dmBuildDailyMissionDocs({
    typeId: entry.id,
    dayAssignments: assignments,
    meta: {
      schemaVersion: entry.docVersion + 1,
      publishedBy: opts.actorName || 'Automation'
    },
    offsetHours: DM_APP_CONFIG.DATETIME_OFFSET_HOURS
  });

  return { entry, assignments, docs };
}

function dmRunQuestSetPublish_(typeId, options) {
  const built = dmBuildMissionScheduleForActiveProject_(typeId, options);
  const fbId = dmRequireFirebaseProjectId_();
  const collection = dmFirestoreCollectionName_(built.entry.id);

  const writes = built.docs.map((item) => ({
    collection,
    docId: item.date,
    doc: item.document
  }));

  dmFirestoreCommitBatch_(fbId, writes);
  dmLogChange_(options && options.actorName ? options.actorName : 'Automation', 'Automation batch publish', typeId, {
    collection,
    days: built.docs.length,
    startDate: built.docs[0] ? built.docs[0].date : ''
  });

  return {
    collection,
    count: writes.length,
    startDate: built.docs[0] ? built.docs[0].date : ''
  };
}

/**
 * Time-based daily trigger entry point. Verifies triggerUid before executing.
 * @param {GoogleAppsScript.Events.TimeDriven} e
 */
function automationTick(e) {
  const savedUid = soGetScriptProp_(DM_TRIGGER_UID_PROP_, false);
  const eventUid = e && e.triggerUid ? String(e.triggerUid) : '';
  if (!savedUid || !eventUid || savedUid !== eventUid) {
    throw new Error('automationTick may only be invoked by the registered project trigger.');
  }

  const projects = dmReadProjects_().filter((p) => !p.archived);
  projects.forEach((proj) => {
    try {
      dmUseProject_(proj.code);
      const types = dmReadTypeEntries_().filter((t) => t.schema && t.schema.automation && t.schema.automation.enabled);
      types.forEach((t) => {
        if (t.schema.automation.kind === 'quest_set') {
          dmRunQuestSetPublish_(t.id, { days: 7, actorName: 'Daily Trigger' });
        }
      });
    } catch (err) {
      console.warn(`Automation skipped for ${proj.code}:`, err && err.message ? err.message : err);
    }
  });
}

/**
 * Manual editor setup: installs a single daily midnight trigger for automationTick.
 */
function setupDataManagerTrigger() {
  removeDataManagerTrigger();
  const trigger = ScriptApp.newTrigger('automationTick')
    .timeBased()
    .atHour(0)
    .everyDays(1)
    .create();
  PropertiesService.getScriptProperties().setProperty(DM_TRIGGER_UID_PROP_, trigger.getUniqueId());
  Logger.log('Installed automationTick daily trigger: ' + trigger.getUniqueId());
}

/**
 * Manual editor helper: removes all automationTick triggers.
 */
function removeDataManagerTrigger() {
  ScriptApp.getProjectTriggers().forEach((trigger) => {
    if (trigger.getHandlerFunction() === 'automationTick') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
  PropertiesService.getScriptProperties().deleteProperty(DM_TRIGGER_UID_PROP_);
}
