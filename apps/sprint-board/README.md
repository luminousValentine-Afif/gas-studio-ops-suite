# StudioOps Sprint Plan Board

A collaborative, multi-project **Sprint Plan Board** built on Google Apps Script and Google Sheets. Teams across **Game Designer**, **Artist**, and **Programmer** disciplines can plan sprints concurrently without overwriting each other—backed by **per-division optimistic locking**, **3-way conflict resolution**, **per-tab partial Undo/Redo**, and a **21-column human-readable Google Sheet codec**.

---

## Key Capabilities

- **3-Way Per-Division Merge (`core/merge-engine.js`):** Two teammates editing different divisions (`Artist` vs `Programmer`) on the exact same task merge seamlessly on save; only conflicting edits to the same division or task metadata trigger a conflict warning.
- **Scoped Task Locking (`core/lock-policy.js` + `gas/live-sync-adapter.js`):** Opening a task from a division column acquires a 90-second division lock (`"Artist"`), whereas opening from `No Division` or expanding to `"Edit All Divisions"` acquires a whole-task lock (`"*"`).
- **21-Column Sprint Block Codec (`core/log-codec.js`):** Encodes and decodes `Log<PROJECT>` blocks (`LogORB`, `LogKNG`, `LogVLT`) including **Picked Task** subtotals, **Point Not Pick** backlog preservation, and **Area No Division** (`Cols S–U`) with automatic sprint rollover.
- **Per-Tab Partial Undo/Redo (`core/undo-engine.js`):** `Ctrl+Z` / `Ctrl+Y` reverts only the fields or division modified by that tab's action, safely rejecting the undo if another teammate modified or locked that section in the meantime.
- **Target Build & Global Search (`core/task-model.js`):** Integrated milestone planning (`TargetBuild` sheet), Reference Links drawer, and cross-sprint task/assignee search.

---

## Directory Layout

```text
apps/sprint-board/
├── appsscript.json        # GAS V8 manifest
├── .clasp.json.example    # Copy to .clasp.json (gitignored) and set your scriptId
├── .claspignore
├── core/                  # Pure ES6 + JSDoc domain logic (zero GAS globals; Node/TS/Python portable)
│   ├── task-model.js
│   ├── lock-policy.js
│   ├── merge-engine.js
│   ├── log-codec.js
│   └── undo-engine.js
├── gas/                   # Google Apps Script adapters & public endpoints
│   ├── config.js
│   ├── code.js
│   ├── sheet-repo.js
│   ├── live-sync-adapter.js
│   └── server-api.js
└── ui/                    # HtmlService UI partials
    ├── Index.html
    ├── Styles.html
    └── ClientApp.html
```

---

## Deploying with `clasp` & `shared/`

1. Copy `shared/core/`, `shared/gas/`, and `shared/ui/` into `apps/sprint-board/shared/` (preserving `skipSubdirectories: false` in `.clasp.json`).
2. Copy `.clasp.json.example` to `.clasp.json` and replace `YOUR_SCRIPT_ID_HERE` with your Apps Script project ID.
3. Configure **Script Properties** in Apps Script:
   - `WEB_AUTH_SPREADSHEET_ID` = ID of `StudioOps - Auth & Directory`
   - `WEB_AUTH_SYSTEM_ID` = `SPRINT_BOARD`
   - `PLANNING_SPREADSHEET_ID` = ID of `StudioOps - Sprint Planning`
4. Run `clasp push` and `clasp deploy`.

---

## Importing Pure Logic in Node.js / TypeScript

All files in `core/` export cleanly via CommonJS with zero GAS dependencies:

```js
const { spbApplyBoardChanges } = require('./core/merge-engine');
const { spbDecodeSprintBlock, spbEncodeSprintBlock } = require('./core/log-codec');
const { spbAcquireTaskLock, spbFindLockConflict } = require('./core/lock-policy');
```
