# StudioOps Workspace
![CI](https://github.com/luminousValentine-Afif/gas-studio-ops-suite/actions/workflows/ci.yml/badge.svg)

A modular, open-source **Google Apps Script (GAS)** operations suite designed for indie game studios and small product teams. It transforms standard Google Spreadsheets into zero-infrastructure, multi-user web applications complete with **role-based access control (RBAC)**, **optimistic concurrency**, **schema-driven LiveOps publishing**, and a **clean porting boundary** for migrating to TypeScript or Python.

---

## The Problem Solved

Small-to-mid-sized studios often run daily operations, sprint planning, and game economy balancing directly inside Google Sheets because spreadsheets are flexible, familiar, and free to host. However, raw spreadsheets break down quickly at team scale:

1. **Concurrent Edit Collisions:** Multiple leads editing the same sprint tab overwrite each other or corrupt formulas.
2. **Lack of Granular Access Control:** Sharing a spreadsheet gives all-or-nothing access instead of per-system `Admin` / `Editor` / `Viewer` roles with auditable sessions.
3. **Schema Drift & Manual JSON Copy-Paste:** LiveOps designers editing reward tables or daily quests manually often ship malformed JSON or break client contracts.
4. **Vendor Lock-in:** Typical Apps Script projects mix `SpreadsheetApp` calls directly inside business rules, making unit testing and future migration to Node/Python painful.

**StudioOps Workspace** solves all four by layering structured web apps over Google Sheets while isolating **100% pure ES6 domain logic (`core/*.js`)** from **Google Workspace adapters (`gas/*.js`)** and **HtmlService UIs (`ui/*.html`)**.

---

## Architecture Overview

```mermaid
flowchart TD
    UI["Browser UI (ui/*.html + shared/ui Mono Sharp 7-Theme Kit)"]
    GAS["GAS Adapters & APIs (gas/*.js + shared/gas)"]
    CORE["Pure Domain Core (core/*.js + shared/core — Zero GAS Dependencies)"]
    AUTH["Auth & Directory Sheet (Systems, Users, AccessCodes, Projects, AuditLog)"]
    PLAN["Sprint Planning Sheet (LogORB, LogKNG, LogVLT, TargetBuild)"]
    DATA["LiveOps Data Sheet (_Types, _Lists, data_*, _Log)"]
    CACHE["GAS CacheService & LockService (90s Locks, 5m Directory Cache)"]
    EXT["Optional Integrations (Firestore REST API / Published Workspaces CSV)"]

    UI -->|"google.script.run(..., authToken)"| GAS
    GAS -->|"Validates, Merges, Compiles Schemas"| CORE
    GAS -->|"Reads & Writes Batches"| AUTH
    GAS -->|"Reads & Writes Sprint Blocks"| PLAN
    GAS -->|"Reads & Writes Dynamic Tables"| DATA
    GAS -->|"Short-Lived Locks & Revisions"| CACHE
    GAS -->|"HTTPS REST PATCH / :commit / :runQuery"| EXT
    UI -.->|"Fetches Workspace Switcher Menu"| EXT
```

### Key Architectural Principles
- **Strict 3-Layer Separation:**
  - `core/*.js`: Pure ES6 + JSDoc with zero `SpreadsheetApp`, `PropertiesService`, `CacheService`, or `HtmlService` calls. Runs natively in Apps Script's V8 global scope *and* exports via CommonJS (`module.exports`) for Node.js tests or TypeScript/Python porting.
  - `gas/*.js`: Thin Google Apps Script adapters handling `LockService`, `CacheService`, `PropertiesService`, `SpreadsheetApp`, `UrlFetchApp`, and `HtmlService`.
  - `ui/*.html`: Vanilla HTML/CSS/JS partials rendered via `HtmlService` templates (`<?!= include('...') ?>`) using the shared **Mono Sharp** 7-theme design system.
- **Layered Directory Resilience:** Shared Project and People directories resolve in order: `In-Execution Memo -> CacheService (5m) -> Auth Sheet -> Last-Good ScriptProperty Backup -> Static Fallback`, preventing accidental sheet typos from taking down production apps.

---

## Included Modules (Flagship Suite)

| Module | Path | Key Capabilities |
|---|---|---|
| **Shared Platform Layer** | `shared/` | Application-layer access-code RBAC (`Admin` / `Editor` / `Viewer`), brute-force lockout, audit logging, cached Project & People directories, Mono Sharp 7-theme CSS tokens (`Light`, `Ocean`, `Grape`, `Aurora`, `Dark`, `Midnight`, `Neon`), toast/modal/loading kit, and CSV-driven Workspace Switcher. |
| **Sprint Plan Board** | `apps/sprint-board/` | Multi-project sprint planning (`ORB`, `KNG`, `VLT`) with **per-division optimistic locking** (`Game Designer`, `Artist`, `Programmer`, or whole task), **3-way merge conflict resolution**, background autosave queue, 5s/15s adaptive revision polling, per-tab partial undo/redo (`Ctrl+Z` / `Ctrl+Y`), Picked / Not Picked / No Division 21-column sheet codec, and Target Build notes. |
| **Data Manager (LiveOps CMS)** | `apps/data-manager/` | Schema-driven configuration CMS: dynamic field editor (14 field types + auto-fill rules like `ceilDiv`/`multipleOf`), Choice Lists with custom properties, multi-period grouping, uniform JSON envelope (`schemaVersion`, `createdAt`, `updatedAt[]`, `publishedBy`), semantic local-vs-remote diff viewer, change log with one-click row restore, pluggable Daily Mission scheduler (`quest_set`), and optional Firestore REST publisher with `updateTime` preconditions. |
| **Sheet Schemas & Dummy Data** | `dummy-schemas/` | Complete CSV blueprints, JSON envelope samples, and `SCHEMA.md` specifications for Auth/Directory, Sprint Board, Data Manager, and Daily Report reference layouts using fictional **Northstar Indie Works** data. |

---

## Quick Start & Google Sheet Setup

### Prerequisites
- A Google account with access to Google Sheets & Google Apps Script
- Node.js (v18+) and [`@google/clasp`](https://github.com/google/clasp) installed globally:
  ```bash
  npm install -g @google/clasp
  clasp login
  ```

### Step 1: Create the Google Spreadsheets
1. Create an **Auth & Directory Spreadsheet** and import the 6 CSV files from `dummy-schemas/auth-directory/`:
   - `Systems`, `Users`, `AccessCodes`, `Projects`, `ProjectSettings`, `AuditLog`
2. Create a **Sprint Planning Spreadsheet** and import the CSVs from `dummy-schemas/sprint-board/`:
   - `LogORB` (and optional `LogKNG`, `LogVLT`), `TargetBuild`, `ReferenceLinks`
3. *(Optional)* Data Manager auto-creates its per-project Data Spreadsheets on first run, or you can pre-seed one using `dummy-schemas/data-manager/`.
4. *(Optional)* Publish `dummy-schemas/workspaces.template.csv` via **File > Share > Publish to web > CSV** for the topbar Workspace Switcher.

See [`dummy-schemas/README.md`](dummy-schemas/README.md) for detailed column descriptions and sample demo access codes.

### Step 2: Configure Apps Script & Script Properties
For each app you want to deploy (`apps/sprint-board` or `apps/data-manager`):
1. Copy `.clasp.json.example` to `.clasp.json` and insert your Apps Script project's `scriptId` (obtained from `clasp create --type webapp` or an existing Apps Script project).
2. Ensure `shared/` files are included/copied into the app push folder or configured in your clasp workflow (see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)).
3. Open **Project Settings > Script Properties** in the Apps Script editor and set:

| Script Property | Used By | Description |
|---|---|---|
| `WEB_AUTH_SPREADSHEET_ID` | Both apps | ID of the Auth & Directory Spreadsheet |
| `WEB_AUTH_SYSTEM_ID` | Both apps | `SPRINT_BOARD` or `DATA_MANAGER` (must match `Systems` tab) |
| `PLANNING_SPREADSHEET_ID` | Sprint Board | ID of the Sprint Planning Spreadsheet |
| `FIREBASE_PROJECT_ID` | Data Manager | *(Optional)* Default GCP/Firebase project ID for REST publishing |
| `FIRESTORE_ENV` | Data Manager | *(Optional)* `dev` (appends `_dev` collection suffix) or `prod` |

### Step 3: Push & Deploy
```bash
cd apps/sprint-board
clasp push
clasp deploy --description "Initial StudioOps v1.0.0"
```
Repeat for `apps/data-manager`. Open the generated `/exec` Web App URL and unlock with a demo access code from `dummy-schemas/auth-directory/AccessCodes.csv` (e.g., `DEMO-ADMIN-001`).

---

## Security & Secret Hygiene

- **Web App Execution Model:** Apps Script web apps run as `executeAs: USER_DEPLOYING` with `access: ANYONE_ANONYMOUS` so external/non-Workspace Google accounts do not hit Google OAuth consent walls. **Every public server endpoint enforces `requireWebAuth_(authToken)` or `requireWebRole_(authToken, ['Admin', 'Editor'])` on its first line**, while internal helpers end with `_` (preventing client invocation via `google.script.run`).
- **Zero Committed Secrets:** `.gitignore` strictly blocks `.clasp.json`, `.clasprc.json`, `.env*`, and `secrets/`. All spreadsheet IDs, Firebase project IDs, and API keys live exclusively in **Script Properties**.
- **Demo Access Codes:** `dummy-schemas/auth-directory/AccessCodes.csv` contains clearly labeled `DEMO-*` codes for local testing—always replace them before production use.

---

## Multi-Language Porting Roadmap

Because all business rules live in zero-dependency `core/*.js` modules, StudioOps can be ported incrementally off Google Apps Script without rewriting domain logic:

- **Phase 1 — TypeScript / Node.js Core (`packages/core`):**
  - Add `.ts` type annotations directly from the existing JSDoc `@typedef` blocks in `core/*.js`.
  - Swap `gas/*.js` adapters with PostgreSQL/Prisma repositories and Redis for `LockStore` / `CacheService` 90-second task locks.
- **Phase 2 — Python / FastAPI Service (`studioops_core/`):**
  - Translate `merge-engine.js`, `schema-engine.js`, `diff-engine.js`, and `automation-core.js` 1:1 into typed Python dataclasses + Pydantic models.
  - Replace `google.script.run` calls in `ui/` with REST/WebSocket `fetch()` endpoints.
- **Phase 3 — Real-Time WebSockets:**
  - Replace Sprint Board's 5s/15s `CacheService` revision polling with Server-Sent Events (SSE) or WebSockets while keeping `merge-engine.js` conflict semantics intact.

See [`docs/PORTING_GUIDE.md`](docs/PORTING_GUIDE.md) for the exact module-to-interface mapping.
