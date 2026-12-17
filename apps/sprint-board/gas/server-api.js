/**
 * @fileoverview Public google.script.run API endpoints for StudioOps Sprint Plan Board.
 * Every endpoint enforces requireWebAuth_ or requireWebRole_ as its first guard.
 */

function getSprintBoardBootstrap(authToken) {
  const session = requireWebAuth_(authToken);
  const projects = spbGetProjectList_();
  const assignees = spbGetAssigneeOptions_();
  const referenceLinks = spbReadReferenceLinks_();

  const sprintsByProject = {};
  projects.forEach((p) => {
    try {
      sprintsByProject[p.code] = spbListSprints_(p.code);
    } catch (err) {
      sprintsByProject[p.code] = ['Sprint 1'];
    }
  });

  return {
    success: true,
    session,
    projects,
    assignees,
    sprintsByProject,
    referenceLinks,
    spreadsheetUrl: spbGetPlanningSpreadsheet_().getUrl()
  };
}

function getWebSprintData(projectCode, sprintName, authToken) {
  requireWebAuth_(authToken);
  const sprints = spbListSprints_(projectCode);
  const targetSprint = spbClean(sprintName) || sprints[sprints.length - 1] || 'Sprint 1';
  const tasks = spbReadSprintTasks_(projectCode, targetSprint);
  const revision = spbGetBoardRevision_(projectCode, targetSprint);
  const locks = spbReadLocks_(projectCode, targetSprint);
  const targetBuilds = spbReadTargetBuilds_(projectCode);

  return {
    success: true,
    projectCode: spbClean(projectCode).toUpperCase(),
    sprint: targetSprint,
    sprints,
    tasks,
    revision,
    locks,
    targetBuilds
  };
}

function applyWebSprintChanges(projectCode, sprintName, changes, authToken) {
  requireWebRole_(authToken, ['Admin', 'Editor']);
  const code = spbClean(projectCode).toUpperCase();
  const sprint = spbClean(sprintName);
  if (!code || !sprint) throw new Error('Project and Sprint are required.');

  return soWithScriptLock_(() => {
    const sheetTasks = spbReadSprintTasks_(code, sprint);
    const locksByKey = spbReadLocks_(code, sprint);

    const applied = spbApplyBoardChanges({
      sheetTasks,
      changes,
      locksByKey,
      nowMs: Date.now(),
      findLockBlockerFn: spbFindChangeLockBlocker
    });

    const anySaved = applied.results.some((r) => r.ok);
    if (anySaved) {
      spbWriteSprintTasks_(code, sprint, applied.tasks);
    }

    const revision = spbGetBoardRevision_(code, sprint);
    const freshTasks = anySaved ? spbReadSprintTasks_(code, sprint) : applied.tasks;

    return {
      success: true,
      revision,
      results: applied.results,
      tasks: freshTasks,
      locks: locksByKey
    };
  });
}

function pollWebBoard(projectCode, sprintName, knownRevision, heldLocks, sid, authToken) {
  const session = requireWebAuth_(authToken);
  const code = spbClean(projectCode).toUpperCase();
  const sprint = spbClean(sprintName);

  const locks = spbHeartbeatLocks_(code, sprint, heldLocks, sid, session.displayName);
  const revision = spbGetBoardRevision_(code, sprint);
  const changed = Number(knownRevision) !== revision;

  return {
    success: true,
    revision,
    changed,
    locks,
    tasks: changed ? spbReadSprintTasks_(code, sprint) : null
  };
}

function lockWebTask(projectCode, sprintName, taskKey, part, sid, authToken) {
  const session = requireWebRole_(authToken, ['Admin', 'Editor']);
  return spbAcquireLock_(projectCode, sprintName, taskKey, part, sid, session.displayName);
}

function releaseWebTask(projectCode, sprintName, taskKey, part, sid, authToken) {
  requireWebAuth_(authToken);
  return spbReleaseLock_(projectCode, sprintName, taskKey, part, sid);
}

function saveWebTargetBuild(payload, authToken) {
  requireWebRole_(authToken, ['Admin', 'Editor']);
  return soWithScriptLock_(() => {
    spbSaveTargetBuild_(payload);
    return {
      success: true,
      targetBuilds: spbReadTargetBuilds_(payload && payload.project)
    };
  });
}

function searchWebSprintTasks(query, projectCode, authToken) {
  requireWebAuth_(authToken);
  const q = spbClean(query).toLowerCase();
  if (!q) return { success: true, matches: [] };

  const projects = projectCode
    ? [spbGetProjectConfig_(projectCode)].filter(Boolean)
    : spbGetProjectList_();

  const matches = [];
  projects.forEach((p) => {
    const sprints = spbListSprints_(p.code);
    sprints.forEach((s) => {
      const tasks = spbReadSprintTasks_(p.code, s);
      tasks.forEach((t) => {
        const divText = SPB_DIVISIONS.map((d) => {
          const det = t.divisions && t.divisions[d];
          return det ? `${d} ${det.assignee} ${det.dod}` : '';
        }).join(' ');
        const haystack = `${t.category} ${t.name} ${divText}`.toLowerCase();
        if (haystack.indexOf(q) >= 0) {
          matches.push({
            project: p.code,
            sprint: s,
            task: t
          });
        }
      });
    });
  });

  return { success: true, matches: matches.slice(0, 100) };
}
