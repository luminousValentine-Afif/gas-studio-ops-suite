# Sprint Plan Board Schema

The Sprint Planning Spreadsheet (`PLANNING_SPREADSHEET_ID`) stores sprint blocks in per-project log tabs (`LogORB`, `LogKNG`, `LogVLT`), plus `TargetBuild` and `ReferenceLinks`.

---

## 1. Per-Project Log Tabs (`Log<PROJECT_ID>`)

Each sprint is appended vertically as a **21-column block** (Columns `A` through `U`):

| Columns | Section | Block Structure |
|---|---|---|
| **A–E (1–5)** | `Game Designer` | `Picked Task` (grouped by Assignee → `No \| Category \| Name Task \| DoD \| Point` → `Total Point`) followed by `Not Pick Task` (grouped by Assignee or `Unassigned` → `No \| Category \| Name Task \| DoD \| Point`) |
| **F (6)** | Spacer | Empty separator column |
| **G–K (7–11)** | `Artist` | Same 5-column layout as `Game Designer` |
| **L (12)** | Spacer | Empty separator column |
| **M–Q (13–17)** | `Programmer` | Same 5-column layout as `Game Designer` |
| **R (18)** | Spacer | Empty separator column |
| **S–U (19–21)** | `No Division` | `Picked Task` (`No \| Category \| Name Task`) and `Not Pick Task` (`No \| Category \| Name Task`) for tasks not yet assigned to a discipline |

### Block Rules
- **Header Row:** Column `A` starts with the sprint identifier (e.g., `Sprint 12`).
- **Task Identity Key:** Tasks spanning multiple divisions share the same normalized `(Category, Name Task)` pair and are merged automatically by `task-model.js` and `merge-engine.js`.
- **Unassigned Not-Picked Tasks:** Grouped under `Unassigned` in the `Not Pick Task` section so backlog story points remain preserved across sprint rollovers.

---

## 2. Tab: `TargetBuild`
Milestone targets per project and sprint, edited directly in the web app.

| Column | Type | Description |
|---|---|---|
| `Sprint` | String | Sprint label (e.g., `Sprint 12`) |
| `Project` | String | Project ID (`ORB`, `KNG`, `VLT`) |
| `Target Version` | String | Build tag (e.g., `v0.12.0-rc1`) |
| `Release Date` | Date | Target milestone date (`yyyy-mm-dd`) |
| `Goals` | Text | Multi-line release goals |
| `Notes` | Text | Release notes / blockers |

---

## 3. Tab: `ReferenceLinks`
Quick reference links displayed in the Sprint Board drawer.

| Column | Type | Description |
|---|---|---|
| `Project` | String | Project ID (`ORB`, `KNG`, `VLT`) |
| `Image` | URL / ID | Architecture or feature preview image URL |
| `Feedback` | URL | External feedback form or doc link |
| `Polish` | URL | Bug & polish tracker sheet link |
