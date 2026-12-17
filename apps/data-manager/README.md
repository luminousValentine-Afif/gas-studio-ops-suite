# StudioOps Data Manager (LiveOps CMS)

A schema-driven **LiveOps Configuration CMS** built on Google Apps Script and Google Sheets. Game designers and producers define custom data schemas, manage relational Choice Lists, preview semantic diffs, and publish deterministic JSON envelopes directly to Firestore (or export clean JSON) without code deployments.

---

## Key Capabilities

- **Dynamic Schema Engine (`core/schema-engine.js`):** Define up to 12 fields per type (`integer`, `boolean`, `datetime`, `rewards`, `choice`, etc.), document-level extras (`startDate`, `endDate`, `purchaseBonus`), sequence completeness checks (`from..to`), and auto-fill formulas (`ceilDiv`, `multipleOf`).
- **Choice Lists & Custom Properties (`core/choice-lists.js`):** Centralized `id + name` enums (`reward_types`, `skin_items`, `rarity_tiers`) with referential-integrity protection and companion readable spreadsheet tabs (`List - <Name>`).
- **Uniform JSON Envelope & Semantic Diff (`core/diff-engine.js`):** Compiles every type into `{ schemaVersion, type, createdAt, updatedAt[], publishedBy, items }` and compares local records against remote Firestore documents path-by-path before publishing.
- **Pluggable Daily Automation (`core/automation-core.js`):** Includes a deterministic `quest_set` Daily Mission generator (2 Easy, 2 Medium, 1 Hard per day with category diversity and anti-repeat window) plus atomic Firestore batch commits.
- **Multi-Project & Audit Trail (`gas/sheet-store.js`):** One Google Spreadsheet per project (`ORB`, `KNG`, `VLT`) with year/month record grouping, background save queue, and one-click row restoration from `_Log`.

---

## Directory Layout

```text
apps/data-manager/
├── appsscript.json        # GAS V8 manifest with explicit Sheets/Firestore/Trigger scopes
├── .clasp.json.example    # Copy to .clasp.json (gitignored) and set your scriptId
├── .claspignore
├── core/                  # Pure ES6 + JSDoc domain logic (zero GAS globals; Node/TS/Python portable)
│   ├── schema-engine.js
│   ├── choice-lists.js
│   ├── diff-engine.js
│   ├── automation-core.js
│   └── presets.js
├── gas/                   # Google Apps Script adapters & public endpoints
│   ├── config.js
│   ├── code.js
│   ├── sheet-store.js
│   ├── firestore-adapter.js
│   ├── trigger-adapter.js
│   └── server-api.js
└── ui/                    # HtmlService UI partials
    ├── Index.html
    ├── Styles.html
    └── ClientApp.html
```

---

## Deploying with `clasp` & `shared/`

1. Copy `shared/core/`, `shared/gas/`, and `shared/ui/` into `apps/data-manager/shared/` (preserving `skipSubdirectories: false` in `.clasp.json`).
2. Copy `.clasp.json.example` to `.clasp.json` and replace `YOUR_SCRIPT_ID_HERE` with your Apps Script project ID.
3. Configure **Script Properties** in Apps Script:
   - `WEB_AUTH_SPREADSHEET_ID` = ID of `StudioOps - Auth & Directory`
   - `WEB_AUTH_SYSTEM_ID` = `DATA_MANAGER`
   - `FIREBASE_PROJECT_ID` = *(Optional)* Default GCP/Firebase project ID
   - `FIRESTORE_ENV` = `dev` (appends `_dev` suffix) or `prod`
4. Run `clasp push` and `clasp deploy`.

---

## Importing Pure Logic in Node.js / TypeScript

All files in `core/` export cleanly via CommonJS with zero GAS dependencies:

```js
const { dmBuildDocument, dmGetSchemaIssues } = require('./core/schema-engine');
const { dmDiffDocuments } = require('./core/diff-engine');
const { dmGenerateDailyMissionWindow } = require('./core/automation-core');
```
