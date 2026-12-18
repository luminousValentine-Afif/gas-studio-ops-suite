/**
 * @fileoverview Pure 21-column Log<PROJECT> sprint block encoder/decoder.
 * Supports Picked Task subtotals, Point Not Pick persistence, and Area No Division (cols 19-21).
 * Zero Google Apps Script dependencies — safe for Node.js, TypeScript, and Python porting.
 */

const SPB_LOG_COLUMNS = 21;
const SPB_CODEC_DIVISIONS = ['Game Designer', 'Artist', 'Programmer'];
const SPB_DIV_COL_STARTS = {
  'Game Designer': 0,
  Artist: 6,
  Programmer: 12
};
const SPB_NODIV_COL_START = 18;

function spbCodecClean_(v) {
  return v === null || v === undefined ? '' : String(v).trim();
}

function spbCodecKey_(cat, name) {
  return `${spbCodecClean_(cat).toLowerCase()}|${spbCodecClean_(name).toLowerCase()}`;
}

/**
 * Locates all vertical Sprint blocks in a Log<PROJECT> sheet matrix.
 * @param {Array<Array<*>>} matrix
 * @returns {Array<{ sprint: string, startRow: number, endRow: number }>}
 */
function spbFindSprintBlocks(matrix) {
  if (!Array.isArray(matrix) || matrix.length === 0) return [];
  const starts = [];

  for (let r = 0; r < matrix.length; r++) {
    const firstCell = spbCodecClean_(matrix[r] && matrix[r][0]);
    if (/^Sprint\s+\S+/i.test(firstCell)) {
      starts.push({ sprint: firstCell, startRow: r });
    }
  }

  return starts.map((item, idx) => ({
    sprint: item.sprint,
    startRow: item.startRow,
    endRow: idx + 1 < starts.length ? starts[idx + 1].startRow - 1 : matrix.length - 1
  }));
}

/**
 * Decodes a single 21-column sprint block into unified multi-division tasks.
 * @param {Array<Array<*>>} blockRows
 * @returns {Array<Object>}
 */
function spbDecodeSprintBlock(blockRows) {
  const byKey = Object.create(null);
  const ordered = [];

  function ensureTask(cat, name, picked) {
    const k = spbCodecKey_(cat, name);
    if (!byKey[k]) {
      byKey[k] = {
        id: `t_${ordered.length + 1}`,
        category: spbCodecClean_(cat),
        name: spbCodecClean_(name),
        picked: Boolean(picked),
        divisions: {},
        order: ordered.length
      };
      ordered.push(byKey[k]);
    } else if (picked) {
      byKey[k].picked = true;
    }
    return byKey[k];
  }

  SPB_CODEC_DIVISIONS.forEach((div) => {
    const colStart = SPB_DIV_COL_STARTS[div];
    let section = ''; // 'picked' | 'notPicked'
    let currentAssignee = '';
    let hasPointCol = true;

    for (let r = 1; r < blockRows.length; r++) {
      const row = blockRows[r] || [];
      const c0 = spbCodecClean_(row[colStart]);
      const c1 = spbCodecClean_(row[colStart + 1]);
      const c2 = spbCodecClean_(row[colStart + 2]);
      const c3 = spbCodecClean_(row[colStart + 3]);
      const c4 = spbCodecClean_(row[colStart + 4]);

      if (!c0 && !c1 && !c2 && !c3 && !c4) continue;
      if (c0 === div) continue;
      if (/^Total Point$/i.test(c0)) continue;

      if (/^Picked Task$/i.test(c0)) {
        section = 'picked';
        currentAssignee = '';
        continue;
      }
      if (/^Not Pick(?:ed)? Task$/i.test(c0)) {
        section = 'notPicked';
        currentAssignee = '';
        continue;
      }

      if (/^No$/i.test(c0) && /Category/i.test(c1)) {
        hasPointCol = !/^Assignee$/i.test(c4);
        continue;
      }

      // Assignee group header row (col 0 populated, cols 1..4 blank)
      if (c0 && !c1 && !c2 && !c3 && !c4) {
        currentAssignee = c0.toLowerCase() === 'unassigned' ? '' : c0;
        continue;
      }

      // Task row: col 0 is numeric index, col 2 is task name
      if (/^\d+$/.test(c0) && c2) {
        const picked = section === 'picked';
        const task = ensureTask(c1, c2, picked);
        let assignee = currentAssignee;
        let point = null;

        if (hasPointCol) {
          point = c4 !== '' && Number.isFinite(Number(c4)) ? Number(c4) : null;
        } else {
          assignee = c4.toLowerCase() === 'unassigned' ? '' : c4;
        }

        task.divisions[div] = {
          assignee,
          dod: c3,
          point
        };
      }
    }
  });

  // Decode Area No Division (cols 19-21, index 18-20)
  let noDivSection = '';
  for (let r = 1; r < blockRows.length; r++) {
    const row = blockRows[r] || [];
    const s0 = spbCodecClean_(row[SPB_NODIV_COL_START]);
    const s1 = spbCodecClean_(row[SPB_NODIV_COL_START + 1]);
    const s2 = spbCodecClean_(row[SPB_NODIV_COL_START + 2]);

    if (!s0 && !s1 && !s2) continue;
    if (/^No Division$/i.test(s0)) continue;
    if (/^Picked Task$/i.test(s0)) { noDivSection = 'picked'; continue; }
    if (/^Not Pick(?:ed)? Task$/i.test(s0)) { noDivSection = 'notPicked'; continue; }
    if (/^No$/i.test(s0) && /Category/i.test(s1)) continue;

    if (/^\d+$/.test(s0) && s2) {
      ensureTask(s1, s2, noDivSection === 'picked');
    }
  }

  return ordered;
}

/**
 * Encodes a list of Sprint Board tasks into a rectangular 21-column block matrix.
 * @param {string} sprintName
 * @param {Array<Object>} tasks
 * @returns {Array<Array<string|number>>}
 */
function spbEncodeSprintBlock(sprintName, tasks) {
  const columns = {};
  const list = Array.isArray(tasks) ? tasks : [];

  function buildDivisionColumn(div) {
    const colRows = [];
    colRows.push([div, '', '', '', '']);

    const buildSection = (isPicked) => {
      colRows.push([isPicked ? 'Picked Task' : 'Not Pick Task', '', '', '', '']);
      const grouped = Object.create(null);
      const order = [];
      let totalPts = 0;

      list.forEach((t) => {
        if (Boolean(t.picked) !== isPicked) return;
        const detail = t.divisions && t.divisions[div];
        if (!detail) return;
        const assignee = spbCodecClean_(detail.assignee) || 'Unassigned';
        if (!grouped[assignee]) {
          grouped[assignee] = [];
          order.push(assignee);
        }
        grouped[assignee].push({ category: t.category, name: t.name, dod: detail.dod || '', point: detail.point });
        if (Number.isFinite(Number(detail.point))) totalPts += Number(detail.point);
      });

      order.sort((a, b) => {
        if (a === 'Unassigned') return 1;
        if (b === 'Unassigned') return -1;
        return a.localeCompare(b);
      });

      let seq = 1;
      order.forEach((assignee) => {
        colRows.push([assignee, '', '', '', '']);
        colRows.push(['No', 'Category', 'Name Task', 'DoD', 'Point']);
        grouped[assignee].forEach((item) => {
          colRows.push([
            seq++,
            item.category,
            item.name,
            item.dod,
            item.point === null || item.point === undefined ? '' : item.point
          ]);
        });
      });

      if (isPicked) {
        colRows.push(['Total Point', '', '', '', totalPts]);
      }
    };

    buildSection(true);
    buildSection(false);
    return colRows;
  }

  function buildNoDivisionColumn() {
    const colRows = [];
    colRows.push(['No Division', '', '']);

    const appendSection = (isPicked) => {
      colRows.push([isPicked ? 'Picked Task' : 'Not Pick Task', '', '']);
      colRows.push(['No', 'Category', 'Name Task']);
      let seq = 1;
      list.forEach((t) => {
        if (Boolean(t.picked) !== isPicked) return;
        const hasDiv = SPB_CODEC_DIVISIONS.some((d) => Boolean(t.divisions && t.divisions[d]));
        if (hasDiv) return;
        colRows.push([seq++, t.category || '', t.name || '']);
      });
    };

    appendSection(true);
    appendSection(false);
    return colRows;
  }

  SPB_CODEC_DIVISIONS.forEach((div) => {
    columns[div] = buildDivisionColumn(div);
  });
  const noDivRows = buildNoDivisionColumn();

  const bodyHeight = Math.max(
    columns['Game Designer'].length,
    columns.Artist.length,
    columns.Programmer.length,
    noDivRows.length
  );

  const matrix = [];
  const titleRow = new Array(SPB_LOG_COLUMNS).fill('');
  titleRow[0] = spbCodecClean_(sprintName) || 'Sprint 1';
  matrix.push(titleRow);

  for (let r = 0; r < bodyHeight; r++) {
    const row = new Array(SPB_LOG_COLUMNS).fill('');
    SPB_CODEC_DIVISIONS.forEach((div) => {
      const start = SPB_DIV_COL_STARTS[div];
      const cellRow = columns[div][r];
      if (cellRow) {
        for (let c = 0; c < 5; c++) row[start + c] = cellRow[c];
      }
    });
    if (noDivRows[r]) {
      for (let c = 0; c < 3; c++) row[SPB_NODIV_COL_START + c] = noDivRows[r][c];
    }
    matrix.push(row);
  }

  return matrix;
}

/**
 * Carries over all unpicked tasks (preserving Point Not Pick and No Division items) to a new sprint.
 * @param {Array<Object>} previousTasks
 * @returns {Array<Object>}
 */
function spbRolloverNotPickedTasks(previousTasks) {
  return (Array.isArray(previousTasks) ? previousTasks : [])
    .filter((t) => !t.picked)
    .map((t, idx) => ({
      id: `t_${idx + 1}`,
      category: spbCodecClean_(t.category),
      name: spbCodecClean_(t.name),
      picked: false,
      divisions: JSON.parse(JSON.stringify(t.divisions || {})),
      order: idx
    }));
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SPB_LOG_COLUMNS,
    SPB_DIV_COL_STARTS,
    SPB_NODIV_COL_START,
    spbFindSprintBlocks,
    spbDecodeSprintBlock,
    spbEncodeSprintBlock,
    spbRolloverNotPickedTasks
  };
}
