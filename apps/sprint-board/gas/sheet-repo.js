/**
 * @fileoverview Google Sheets repository adapter for Log<PROJECT>, TargetBuild, and ReferenceLinks.
 */

function spbGetPlanningSpreadsheet_() {
  return soOpenSpreadsheetMemo_(SPB_CONFIG.SPREADSHEET_ID);
}

function spbGetLogSheet_(projectCode) {
  const proj = spbGetProjectConfig_(projectCode);
  if (!proj) throw new Error(`Unknown project "${projectCode}".`);

  const ss = spbGetPlanningSpreadsheet_();
  let sheet = ss.getSheetByName(proj.logSheetName);
  if (!sheet) {
    sheet = ss.insertSheet(proj.logSheetName);
    const seed = spbEncodeSprintBlock('Sprint 1', []);
    sheet.getRange(1, 1, seed.length, SPB_LOG_COLUMNS).setValues(seed);
  }
  return sheet;
}

function spbListSprints_(projectCode) {
  const sheet = spbGetLogSheet_(projectCode);
  const lastRow = sheet.getLastRow();
  if (lastRow < 1) return ['Sprint 1'];

  const matrix = sheet.getRange(1, 1, lastRow, 1).getDisplayValues();
  const blocks = spbFindSprintBlocks(matrix);
  if (blocks.length === 0) return ['Sprint 1'];
  return blocks.map((b) => b.sprint);
}

function spbReadSprintTasks_(projectCode, sprintName) {
  const sheet = spbGetLogSheet_(projectCode);
  const lastRow = sheet.getLastRow();
  if (lastRow < 1) return [];

  const matrix = sheet.getRange(1, 1, lastRow, SPB_LOG_COLUMNS).getDisplayValues();
  const blocks = spbFindSprintBlocks(matrix);
  const wanted = spbClean(sprintName);

  const match = blocks.find((b) => b.sprint.toLowerCase() === wanted.toLowerCase());
  if (match) {
    const slice = matrix.slice(match.startRow, match.endRow + 1);
    return spbDecodeSprintBlock(slice);
  }

  // Brand-new sprint: roll over unpicked tasks from the latest existing sprint
  if (blocks.length > 0) {
    const prevBlock = blocks[blocks.length - 1];
    const prevSlice = matrix.slice(prevBlock.startRow, prevBlock.endRow + 1);
    return spbRolloverNotPickedTasks(spbDecodeSprintBlock(prevSlice));
  }

  return [];
}

function spbWriteSprintTasks_(projectCode, sprintName, tasks) {
  const sheet = spbGetLogSheet_(projectCode);
  const lastRow = sheet.getLastRow();
  const matrix = lastRow >= 1 ? sheet.getRange(1, 1, lastRow, SPB_LOG_COLUMNS).getDisplayValues() : [];
  const blocks = spbFindSprintBlocks(matrix);
  const wanted = spbClean(sprintName) || 'Sprint 1';
  const encoded = spbEncodeSprintBlock(wanted, tasks);

  const match = blocks.find((b) => b.sprint.toLowerCase() === wanted.toLowerCase());
  if (!match) {
    const startRow = lastRow >= 1 ? lastRow + 2 : 1;
    sheet.getRange(startRow, 1, encoded.length, SPB_LOG_COLUMNS).setValues(encoded);
  } else {
    const existingHeight = match.endRow - match.startRow + 1;
    const sheetStartRow = match.startRow + 1;
    const delta = encoded.length - existingHeight;

    if (delta > 0) {
      sheet.insertRowsAfter(sheetStartRow + existingHeight - 1, delta);
    } else if (delta < 0) {
      sheet.deleteRows(sheetStartRow + encoded.length, Math.abs(delta));
    }
    sheet.getRange(sheetStartRow, 1, encoded.length, SPB_LOG_COLUMNS).setValues(encoded);
  }

  spbBumpBoardRevision_(projectCode, wanted);
}

function spbReadTargetBuilds_(projectCode) {
  const ss = spbGetPlanningSpreadsheet_();
  const matrix = soReadSheetMatrix_(ss, SPB_CONFIG.TARGET_BUILD_SHEET);
  const all = spbParseTargetBuilds(matrix);
  if (!projectCode) return all;
  const code = spbClean(projectCode).toUpperCase();
  return all.filter((tb) => tb.project === code);
}

function spbSaveTargetBuild_(payload) {
  const sprint = spbClean(payload && payload.sprint);
  const project = spbClean(payload && payload.project).toUpperCase();
  if (!sprint || !project) throw new Error('Sprint and Project are required for Target Build.');

  const ss = spbGetPlanningSpreadsheet_();
  let sheet = ss.getSheetByName(SPB_CONFIG.TARGET_BUILD_SHEET);
  const headers = ['Sprint', 'Project', 'Target Version', 'Release Date', 'Goals', 'Notes'];

  if (!sheet) {
    sheet = ss.insertSheet(SPB_CONFIG.TARGET_BUILD_SHEET);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }

  const rowValues = [
    sprint,
    project,
    spbClean(payload.targetVersion),
    spbClean(payload.releaseDate),
    spbClean(payload.goals),
    spbClean(payload.notes)
  ];

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const rows = sheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
    for (let i = 0; i < rows.length; i++) {
      if (spbClean(rows[i][0]).toLowerCase() === sprint.toLowerCase() && spbClean(rows[i][1]).toUpperCase() === project) {
        sheet.getRange(i + 2, 1, 1, rowValues.length).setValues([rowValues]);
        return rowValues;
      }
    }
  }

  sheet.appendRow(rowValues);
  return rowValues;
}

function spbReadReferenceLinks_() {
  const ss = spbGetPlanningSpreadsheet_();
  const matrix = soReadSheetMatrix_(ss, SPB_CONFIG.REFERENCE_LINKS_SHEET);
  return spbParseReferenceLinks(matrix);
}
