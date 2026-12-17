# Daily Report Reference Schema

This folder documents the Google Sheet layout for the **Daily Report** module (Phase 2 extension in the StudioOps roadmap). It is included here so anyone extending the suite or porting the reporting pipeline has exact column specifications and sample data.

---

## 1. Tab: `HistoryLog` (Fixed-Key-Column Layout)
Stores daily standup entries grouped into vertical sections by date + sprint.

- **Output Columns (`1 .. maxMembers * 2`):** Two columns per member (`Status/Progress`, `Formatted Report`), up to `maxMembers = 60` (`1..120`). Unused member columns remain hidden.
- **Member Key Columns (`firstKeyCol + i`):** Starting at column `121` (`DQ`) through `180`, storing per-member task tracking keys (`Sprint|Date|Member|Task`) so adding new members never shifts existing columns.
- **Date Key Column (`firstKeyCol + maxMembers`):** Fixed at column `181` (`FY`) to identify each date section header row in `O(1)` column lookup.

---

## 2. Tabs: `AllTask` & `AllTaskMemberMap`
`AllTask` arranges each member's current sprint tasks in a fixed 4-column grid (`Task Name | DoD | Point | Status`), with `AllTaskMemberMap` indexing each member's grid coordinates (`Member | Status | Header Row | Start Col | Data Start Row | Max Task | Total Row`).

---

## 3. Tab: `Announcement`
Team announcements supporting lightweight markdown-style headings (`## Section`) and bold (`**text**`):

| Column | Type | Description |
|---|---|---|
| `ID` | String | Unique announcement ID (`ANN-001`) |
| `Date` | Date | Display date (`yyyy-mm-dd`) |
| `Source` | String | Meeting source (`Morning Meeting`, `Sprint Planning`, `Retrospective`, `Other`) |
| `Author` | String | Display Name of author |
| `Title` | String | Headline |
| `Body` | Text | Multi-line body (`## Heading` + bullet lines) |
| `Active` | Boolean | `TRUE` = visible, `FALSE` = soft-deleted |
| `UpdatedAt` | Plain Text | Last edit timestamp |

---

## 4. Tab: `LeaveRequests` (14-Column Approval Workflow)
Tracks Leave and Swap-Day requests with 3-tier lead approval (`Lead`, `TA / PM`, `Head`, mapped via `Users.Job`):

1. `ID`
2. `SubmittedAt`
3. `Member`
4. `Type` (`Leave` or `Swap Day`)
5. `LeaveDate`
6. `BackupDate` *(deprecated / left blank)*
7. `Reason`
8. `Status` (`Pending`, `Approved`, `Rejected`)
9. `FinalDate`
10. `LeadDecision`
11. `TADecision`
12. `HeadDecision`
13. `ProposedSwapDate`
14. `ApprovedSwapDate`
