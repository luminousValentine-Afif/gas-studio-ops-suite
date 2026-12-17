# Auth & Shared Directory Schema

This spreadsheet serves as the single source of truth for **authentication**, **role-based access control (RBAC)**, **shared projects**, and **team member directories** across all StudioOps apps.

Column headers are matched **by name** (case-sensitive header names below; column order is flexible).

---

## Tab 1: `Systems`
Configures each web app registered with the Auth Spreadsheet.

| Column | Type | Required | Description |
|---|---|---|---|
| `System ID` | String | Yes | Unique uppercase identifier matching Script Property `WEB_AUTH_SYSTEM_ID` (e.g., `SPRINT_BOARD`, `DATA_MANAGER`) |
| `System Name` | String | Yes | Human-readable display name |
| `Active` | Boolean | Yes | `TRUE`/`YES`/`1`/`ACTIVE` enables the system; `FALSE` blocks all logins |
| `Auth Enabled` | Boolean | Yes | `TRUE` enforces access-code login; `FALSE` runs in open-access mode (`Admin` role) |
| `Session Minutes` | Integer | No | Session token TTL in minutes (default `360` = 6 hours; format cell as integer `0`) |

---

## Tab 2: `Users`
Central directory of studio members. Rows are **never deleted**; departing members are marked `Active = FALSE`.

| Column | Type | Required | Description |
|---|---|---|---|
| `User ID` | String | Yes | Immutable identifier (e.g., `U001`, `U002`) |
| `Display Name` | String | Yes | Unique display name shown in task assignees, audit logs, and publish envelopes (max 40 chars) |
| `Division` | String | Yes | Team discipline (`Producer`, `Game Designer`, `Artist`, `Programmer`) |
| `Email` | Email | No | Studio email address |
| `Job` | String | No | Role tier used by optional approval workflows (`Head`, `TA / PM`, `Lead`, `Member`) |
| `Active` | Boolean | Yes | `TRUE` if currently active on the team |
| `Projects` | CSV List | Yes | Comma-separated Project IDs the user belongs to (e.g., `ORB, KNG, VLT`) |
| `Daily Report` | Boolean | No | `TRUE` if included in Daily Report standup roster |
| `Asset PIC` | Boolean | No | `TRUE` if eligible as an Asset Library PIC |

---

## Tab 3: `AccessCodes`
Per-system access codes and RBAC roles.

| Column | Type | Required | Description |
|---|---|---|---|
| `System ID` | String | Yes | Target system (`SPRINT_BOARD`, `DATA_MANAGER`, etc.) |
| `User ID` | String | Yes | Foreign key to `Users.User ID` |
| `Access Code` | Plain Text | Yes | Secret login code (6–64 non-whitespace chars; format column as Plain Text `@`) |
| `Role` | Enum | Yes | `Admin`, `Editor`, or `Viewer` (blank or unrecognized values safely downgrade to `Viewer`) |
| `Active` | Boolean | Yes | `TRUE` to allow login with this row |
| `Expired At` | Plain Text | No | Optional expiration timestamp parseable by `new Date()` (e.g., `2027-12-31 23:59 +00:00`) |

---

## Tab 4: `Projects`
Shared project registry read by `ProjectDirectory`.

| Column | Type | Required | Description |
|---|---|---|---|
| `Project ID` | String | Yes | Immutable key (`^[A-Z][A-Z0-9]{1,9}$`, e.g., `ORB`, `KNG`, `VLT`) |
| `Code` | String | No | Display code pill (same regex; defaults to `Project ID` if blank) |
| `Name` | String | Yes | Full project title (e.g., `Orbital Drift`) |
| `Active` | Boolean | No | Blank/`TRUE` = active; `FALSE`/`NO`/`0`/`ARCHIVED` = archived (hidden from UI) |
| `Sort Order` | Integer | No | Ascending display order |

---

## Tab 5: `ProjectSettings`
Per-project, per-system key/value configuration (avoids hardcoding external IDs in code).

| Column | Type | Required | Description |
|---|---|---|---|
| `Project ID` | String | Yes | Foreign key to `Projects.Project ID` |
| `System ID` | String | Yes | Foreign key to `Systems.System ID` |
| `Key` | String | Yes | Setting key (e.g., `Firebase Project ID`) |
| `Value` | String | Yes | Setting value (e.g., `your-firebase-project-id`) |

---

## Tab 6: `AuditLog`
Append-only security log written by `auth-adapter.js`. Read by position (`Timestamp, System ID, User ID, Display Name, Status, Message`).
