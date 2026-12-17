# StudioOps Workspace — Sheet Schemas & Dummy Data

This directory contains ready-to-import CSV blueprints, JSON envelope samples, and detailed column specifications (`SCHEMA.md`) so anyone can recreate the backing Google Spreadsheets for **StudioOps Workspace** from scratch.

All sample entities belong to the fictional studio **Northstar Indie Works** (`@northstar.example`) and three fictional game projects:
- `ORB` — **Orbital Drift** (Sci-fi puzzle)
- `KNG` — **Kingdom Craft** (Fantasy strategy)
- `VLT` — **Volt Runner** (Arcade action)

---

## 1. Spreadsheet Setup Guide

### A. Auth & Shared Directory Spreadsheet (Required by All Apps)
1. Create a new blank Google Spreadsheet named **`StudioOps - Auth & Directory`**.
2. Create 6 tabs and import (`File > Import > Upload > Replace current sheet`) the corresponding CSVs from `dummy-schemas/auth-directory/`:
   - `Systems` ← `Systems.csv`
   - `Users` ← `Users.csv`
   - `AccessCodes` ← `AccessCodes.csv`
   - `Projects` ← `Projects.csv`
   - `ProjectSettings` ← `ProjectSettings.csv`
   - `AuditLog` ← `AuditLog.csv`
3. Format the `Access Code` and `Expired At` columns in `AccessCodes` as **Plain text** (`Format > Number > Plain text`) so Google Sheets does not reformat dates or strip leading zeroes.
4. Copy the Spreadsheet ID from the URL (`https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit`).

### B. Sprint Planning Spreadsheet (Required by `apps/sprint-board`)
1. Create a Google Spreadsheet named **`StudioOps - Sprint Planning`**.
2. Import the tabs from `dummy-schemas/sprint-board/`:
   - `LogORB` ← `LogORB.csv` (duplicate and clear data rows to create `LogKNG` and `LogVLT` tabs)
   - `TargetBuild` ← `TargetBuild.csv`
   - `ReferenceLinks` ← `ReferenceLinks.csv`
3. Copy its Spreadsheet ID into Script Property `PLANNING_SPREADSHEET_ID`.

### C. LiveOps Data Spreadsheet (Optional — Auto-Created by `apps/data-manager`)
- On first use per project, **Data Manager** automatically creates a Spreadsheet named `StudioOps Data Manager - Data (<PROJECT_ID>)` and saves its ID into Script Property `DATA_SPREADSHEET_ID_<PROJECT_ID>`.
- Alternatively, create one manually and import `_Types.csv`, `_Lists.csv`, and `data_login_bonus.csv` from `dummy-schemas/data-manager/` to inspect the structure immediately.

### D. Optional Workspace Switcher Sheet
- Import `workspaces.template.csv` into a tab named `Workspaces`, replace `YOUR_DEPLOYMENT_ID` with your deployed `/exec` URLs, and publish via **File > Share > Publish to web > Workspaces > CSV**.

---

## 2. Script Properties Reference

Set these inside **Apps Script Editor > Project Settings > Script Properties** (never commit them to Git):

| Property Key | App(s) | Required | Example / Notes |
|---|---|---|---|
| `WEB_AUTH_SPREADSHEET_ID` | All | Yes | Spreadsheet ID of `StudioOps - Auth & Directory` |
| `WEB_AUTH_SYSTEM_ID` | All | Yes | `SPRINT_BOARD` or `DATA_MANAGER` (must match `Systems.csv`) |
| `PLANNING_SPREADSHEET_ID` | Sprint Board | Yes | Spreadsheet ID of `StudioOps - Sprint Planning` |
| `DATA_SPREADSHEET_ID_<ID>` | Data Manager | Auto | Auto-populated when a project (`ORB`, `KNG`, `VLT`) is first opened |
| `FIREBASE_PROJECT_ID` | Data Manager | Optional | Fallback Firebase/GCP project ID if `ProjectSettings` is not configured |
| `FIRESTORE_ENV` | Data Manager | Optional | `dev` (appends `_dev` to collection names) or `prod` |
| `WORKSPACES_CSV_URL` | Topbar UI | Optional | Published CSV link from `workspaces.template.csv` |

---

## 3. Demo Access Codes (Testing Only)

Imported from `dummy-schemas/auth-directory/AccessCodes.csv`:
- **Admin (Sprint Board & Data Manager):** `DEMO-ADMIN-001` (`Alex Rivera`)
- **Editor (Sprint Board & Data Manager):** `DEMO-EDIT-002` (`Maya Lin`)
- **Viewer (Sprint Board & Data Manager):** `DEMO-VIEW-006` (`Sofia Patel`)

> **Important:** Replace all `DEMO-*` codes before sharing a live deployment.
