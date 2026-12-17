/**
 * @fileoverview Public google.script.run API endpoints for StudioOps Data Manager.
 * Every endpoint enforces requireWebAuth_ / requireWebRole_ and multi-project isolation.
 */

function dmRunWrite_(projectCode, authToken, action) {
  const session = requireWebRole_(authToken, ['Admin', 'Editor']);
  return soWithScriptLock_(() => {
    dmUseProject_(projectCode);
    return action(session);
  });
}

function dmBuildProjectSnapshotPayload_() {
  const project = dmActiveProject_();
  const types = dmReadTypeEntries_();
  const lists = dmReadLists_();
  const recordsByType = {};
  const previewsByType = {};

  types.forEach((t) => {
    recordsByType[t.id] = dmReadRecords_(t);
    previewsByType[t.id] = dmBuildPreviewForType_(t.id);
  });

  return {
    project: {
      code: project.code,
      label: project.label,
      name: project.name,
      firebaseProjectId: dmFirebaseIdOf_(project),
      firebaseReady: DM_FIREBASE_ID_PATTERN.test(dmFirebaseIdOf_(project))
    },
    spreadsheetUrl: dmGetDataSpreadsheet_().getUrl(),
    types,
    lists,
    recordsByType,
    previewsByType
  };
}

/**
 * Public: returns Home screen project cards and client config.
 */
function getDataManagerHome(authToken) {
  const session = requireWebAuth_(authToken);
  return {
    success: true,
    session,
    config: dmGetClientConfig_(),
    projects: dmProjectsForClient_()
  };
}

/**
 * Public: loads all types, records, lists, and JSON previews for a single project.
 */
function getProjectSnapshot(projectCode, authToken) {
  const session = requireWebAuth_(authToken);
  dmUseProject_(projectCode);
  return {
    success: true,
    session,
    config: dmGetClientConfig_(),
    projects: dmProjectsForClient_(),
    snapshot: dmBuildProjectSnapshotPayload_()
  };
}

function createDataType(projectCode, payload, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    const newId = dmCreateType_(payload, session.displayName);
    return { success: true, typeId: newId, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}

function saveDataStructure(projectCode, typeId, payload, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    dmSaveStructure_(typeId, payload, session.displayName);
    return { success: true, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}

function saveDataExtras(projectCode, typeId, extrasValues, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    dmSaveExtras_(typeId, extrasValues, session.displayName);
    return { success: true, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}

function deleteDataType(projectCode, typeId, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    dmDeleteType_(typeId, session.displayName);
    return { success: true, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}

function saveDataRecord(projectCode, typeId, record, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    const recordId = dmSaveRecord_(typeId, record, session.displayName);
    return { success: true, recordId, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}

function deleteDataRecord(projectCode, typeId, recordId, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    dmDeleteRecord_(typeId, recordId, session.displayName);
    return { success: true, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}

function saveChoiceList(projectCode, listPayload, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    const listId = dmSaveList_(listPayload, session.displayName);
    return { success: true, listId, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}

function deleteChoiceList(projectCode, listId, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    dmDeleteList_(listId, session.displayName);
    return { success: true, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}

function getPublishPreview(projectCode, typeId, authToken) {
  requireWebAuth_(authToken);
  dmUseProject_(projectCode);
  return { success: true, preview: dmBuildPreviewForType_(typeId) };
}

function getPublishDiff(projectCode, typeId, authToken) {
  requireWebAuth_(authToken);
  dmUseProject_(projectCode);
  return { success: true, diff: dmGetPublishDiff_(typeId) };
}

function publishDataType(projectCode, typeId, selectedKeys, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    const result = dmPublishType_(typeId, session.displayName, selectedKeys);
    return { success: true, publish: result, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}

function publishChoiceList(projectCode, listId, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    const result = dmPublishList_(listId, session.displayName);
    return { success: true, publish: result, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}

function previewAutomation(projectCode, typeId, options, authToken) {
  const session = requireWebAuth_(authToken);
  dmUseProject_(projectCode);
  const built = dmBuildMissionScheduleForActiveProject_(typeId, Object.assign({}, options, { actorName: session.displayName }));
  return {
    success: true,
    assignments: built.assignments,
    sampleJson: built.docs[0] ? dmFormatCompactJson(built.docs[0].document) : '{}'
  };
}

function runAutomationNow(projectCode, typeId, options, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    const result = dmRunQuestSetPublish_(typeId, Object.assign({}, options, { actorName: session.displayName }));
    return { success: true, automation: result, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}

function getChangeLog(projectCode, authToken) {
  requireWebAuth_(authToken);
  dmUseProject_(projectCode);
  return { success: true, entries: dmReadLog_(200) };
}

function restoreChangeLogEntry(projectCode, logRow, authToken) {
  return dmRunWrite_(projectCode, authToken, (session) => {
    dmRestoreFromLog_(Number(logRow), session.displayName);
    return { success: true, snapshot: dmBuildProjectSnapshotPayload_() };
  });
}
