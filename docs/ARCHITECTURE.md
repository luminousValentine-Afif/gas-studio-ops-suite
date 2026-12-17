# StudioOps Workspace Architecture

This document describes the internal architecture, concurrency model, and Google Apps Script (GAS) design patterns used across **StudioOps Workspace**.

---

## 1. Three-Layer Separation (`core` / `gas` / `ui`)

Every application in `apps/` and every module in `shared/` follows a strict three-tier boundary:

```text
ui/*.html      -->  Vanilla HTML/CSS/JS rendered by HtmlService; communicates via google.script.run
   │
gas/*.js       -->  Thin GAS adapters (SpreadsheetApp, LockService, CacheService, PropertiesService, UrlFetchApp)
   │
core/*.js      -->  Pure ES6 business logic + JSDoc types (ZERO Google Workspace globals)
```

### Universal Pure Module Pattern
Google Apps Script V8 loads all `.js` files inside a project into a **single flat global scope** (no native ES `import`/`export` or `require` in the GAS runtime). At the same time, keeping `core/*.js` testable in Node.js and easy to port to TypeScript/Python requires module boundaries.

Every `core/*.js` file uses this pattern:
1. Top-level pure functions and constants use clear, non-colliding prefixes (e.g., `spb*` for Sprint Board, `dm*` for Data Manager, `soAuth*` / `soDir*` for Shared).
2. Internal helpers inside `gas/*.js` end with a trailing underscore (`_`), which tells Apps Script **not** to expose them to client `google.script.run` calls.
3. The bottom of every `core/*.js` file includes a guarded CommonJS export:
   ```javascript
   if (typeof module !== 'undefined' && module.exports) {
     module.exports = {
       /* exported symbols */
     };
   }
   ```
This lets the exact same file run untouched in **both** Google Apps Script V8 and Node.js unit test runners.

---

## 2. Shared Platform Layer (`shared/`)

### A. Application-Layer RBAC (`auth-core.js` + `auth-adapter.js`)
- Reads `Systems`, `Users`, and `AccessCodes` from the centralized Auth Spreadsheet (`WEB_AUTH_SPREADSHEET_ID`).
- **Per-System Roles:** Roles (`Admin`, `Editor`, `Viewer`) are resolved per `(System ID, User ID)` pair in `AccessCodes` (unrecognized or blank roles safely downgrade to `Viewer`).
- **Session Lifecycle:** Verified access codes issue opaque tokens stored in `PropertiesService` with configurable `Session Minutes` TTL (default `360` minutes). Failed attempts trigger a time-windowed lockout (`10` failures in `5` minutes).
- **Audit Trail:** Every login, invalid code, expired code, and inactive user attempt is appended to `AuditLog`.

### B. Layered Directory Caching (`directory-core.js` + `directory-adapter.js`)
Both `ProjectDirectory` and `PeopleDirectory` follow a 5-stage read cascade so transient spreadsheet errors or human typos in sheet headers never break active web apps:

1. **Per-Execution Memo:** In-memory variable cleared on each GAS invocation.
2. **Script Cache (`CacheService`):** 5-minute TTL (`300s`).
3. **Spreadsheet Read & Strict Validation:** Pure validators in `directory-core.js` verify required columns, ID regexes (`^[A-Z][A-Z0-9]{1,9}$`), and duplicate active names.
4. **Last-Good Snapshot (`PropertiesService`):** If sheet validation fails, the adapter logs a warning, caches the failure for 60s (avoiding repeated failed reads), and falls back to the last known valid JSON stored in Script Properties.
5. **Static Seed Fallback:** If no snapshot exists yet, callers fall back to minimal local defaults.

### C. Mono Sharp 7-Theme UI Kit (`shared/ui/`)
- `tokens.html` defines CSS custom properties (`--bgColor-*`, `--fgColor-*`, `--borderColor-*`, `--accent-*`, `--control-*`) for 7 themes:
  - Light modes: `light`, `ocean`, `grape`, `aurora`
  - Dark modes: `dark`, `midnight`, `neon`
- `kit-style.html` & `kit-script.html` provide unified loading overlays (with tracked async keys and 10s safety timeout), accessible modals (focus/Escape handling), skeleton cards, and toast notifications.
- `topbar.html` renders a fixed 56px navigation header with an inline SVG StudioOps emblem, theme switcher, documentation link, logout button slot (`StudioOpsTopbar.setLogout`), and a CSV-driven Workspace Switcher.

---

## 3. Sprint Plan Board Architecture (`apps/sprint-board/`)

### A. 21-Column Sprint Block Sheet Codec (`log-codec.js`)
Instead of a flat task table, `Log<PROJECT>` tabs store human-readable sprint blocks arranged side by side:
- Columns **1–5 (`A–E`)**: `Game Designer` (Picked tasks grouped by assignee + subtotal, then Not Picked tasks grouped by assignee)
- Column **6 (`F`)**: Spacer
- Columns **7–11 (`G–K`)**: `Artist`
- Column **12 (`L`)**: Spacer
- Columns **13–17 (`M–Q`)**: `Programmer`
- Column **18 (`R`)**: Spacer
- Columns **19–21 (`S–U`)**: `No Division` (`Picked Task` and `Not Picked Task` blocks with `No | Category | Name Task`)

### B. Collaborative Editing Concurrency (`merge-engine.js`, `lock-policy.js`, `live-sync-adapter.js`)
1. **Per-Division & Whole-Task Locks:**
   - Opening a task modal from a division column acquires a **division-scoped lock** (`"Artist"`) for 90 seconds in `CacheService`, allowing another teammate to simultaneously edit `"Programmer"` on the same task.
   - Opening a task from the unassigned list or `No Division` column acquires a **whole-task lock** (`"*"`), which conflicts with all division locks and quick pick/unpick actions.
2. **3-Way Merge on Save (`merge-engine.js`):**
   - Client autosave sends `{ key, base, next, sid }` where `base` is the last known server snapshot of that task.
   - Inside `LockService.getScriptLock()`, `applyWebSprintChanges` checks active locks for other tabs (`sid`) and runs a 3-way field/division comparison between `base`, `sheet`, and `next`.
   - Non-overlapping division edits are cleanly merged; conflicting edits on the same division or general metadata return `conflict: true` with the authoritative sheet task so the client never silently overwrites another user's work.
3. **Adaptive Polling & Per-Tab Undo (`undo-engine.js`):**
   - `pollWebBoard` checks a lightweight revision counter in `CacheService` (5s active / 15s idle / paused when tab hidden).
   - `undo-engine.js` tracks per-tab changes (`20`-step stack) and restores only the specific task fields/divisions modified in that step—rejecting the undo if another user edited that same division in the meantime.

---

## 4. Data Manager Architecture (`apps/data-manager/`)

### A. Schema Compiler (`schema-engine.js`)
Game designers can define new LiveOps config types entirely from the UI without code deployments. Each type stores a JSON `Schema` defining:
- **Fields (`fields[]`, max 12):** Physical sheet column index (`col`), JSON key (`^[A-Za-z][A-Za-z0-9_]{0,39}$`), type (14 types including `datetime`, `integer`, `boolean`, `rewards`, `choice`), validation bounds, and auto-fill formulas (`ceilDiv`, `multipleOf`).
- **Document Extras (`extras[]`, max 10):** Top-level metadata fields such as `startDate`, `endDate`, or `purchaseBonus`.
- **Shape (`shape`):** Either `rows` (`items: [...]`) or `fields` (`items: { fieldA: [...], fieldB: [...] }`), plus `keyField` sequence completeness checks (`from..to`) and partial-publish support.

### B. Uniform Publish Envelope & Semantic Diff (`diff-engine.js`, `firestore-adapter.js`)
All published types wrap records in a deterministic envelope:
```json
{
  "schemaVersion": 4,
  "type": "login_bonus",
  "createdAt": "2026-11-18T00:00:00Z",
  "updatedAt": [{ "date": "2026-12-01T08:30:00Z", "by": "Maya Lin" }],
  "publishedBy": "Alex Rivera",
  "items": []
}
```
Before publishing, `diff-engine.js` normalizes local records and remote Firestore fields into canonical JSON and generates a human-readable table of `added` / `changed` / `removed` paths. Firestore writes use `updateTime` preconditions (`currentDocument.updateTime`) or atomic `:commit` batches (e.g., 7 daily documents for `daily_missions`) to prevent clobbering concurrent publishes.
