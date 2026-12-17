# Data Manager (LiveOps CMS) Schema

Each project in **Data Manager** owns one Google Spreadsheet (`DATA_SPREADSHEET_ID_<PROJECT_ID>`), auto-created on first open or seeded from these templates.

---

## 1. Tab: `_Types`
Registry of schema-driven LiveOps configuration types.

| Column | Type | Description |
|---|---|---|
| `Type ID` | Slug | Collection/type identifier (`^[a-z][a-z0-9_]{0,39}$`, e.g., `login_bonus`) |
| `Name` | String | Human-readable label |
| `Fields` | JSON Array | Field definitions (`col`, `key`, `label`, `type`, `required`, `unique`, `auto`, `optionSet`, etc.) |
| `Created At` | Plain Text | Timestamp (`yyyy-mm-dd HH:mm:ss`) |
| `Updated At` | Plain Text | Timestamp (`yyyy-mm-dd HH:mm:ss`) |
| `Published At` | Plain Text | Last Firestore publish timestamp |
| `Published By` | String | Display Name of publisher |
| `Published Count` | Integer | Record count in last publish |
| `Published Hash` | String | Content fingerprint hash (ignores envelope metadata) |
| `Published Mode` | String | `full` or `partial` |
| `Template` | String | Optional starter preset ID (`login_bonus`, `daily_missions`, `season_track`) |
| `Extras` | JSON Object | Current document-level info values (e.g., `startDate`, `endDate`, `purchaseBonus`) |
| `Schema` | JSON Object | `{ shape, extras, period, automation }` full schema specification |
| `Doc Version` | Integer | Auto-incremented `schemaVersion` counter |

---

## 2. Tab: `_Lists`
Reusable **Choice Lists** (`id` + `name` pairs) with optional custom properties (`config`).

| Column | Type | Description |
|---|---|---|
| `List ID` | Slug | Unique list identifier (e.g., `reward_types`, `skin_items`) |
| `Name` | String | Display name |
| `Id Type` | Enum | `number` or `text` |
| `Items JSON` | JSON | Array of items, or `{ config, items }` when custom properties are enabled |
| `Updated At` | Plain Text | Timestamp |
| `Published At` | Plain Text | Last Firestore publish timestamp |
| `Published By` | String | Display Name of publisher |
| `Published Count` | Integer | Item count |
| `Published Hash` | String | Content fingerprint hash |
| `Doc Version` | Integer | Auto-incremented `schemaVersion` counter |
| `Sheet` | String | Name of companion readable sheet (`List - <Name>`) |

---

## 3. Tab: `data_<typeId>`
One data sheet per type (e.g., `data_login_bonus`):
- Fixed leading columns: `_id` (integer), `_updated` (plain text), `_created` (plain text)
- Dynamic field columns mapped by `field.col` (non-numeric fields formatted as Plain Text `@`)
- Companion readable columns `<Label> (readable)` to the right of raw JSON/choice columns for spreadsheet legibility

---

## 4. Tab: `_Log`
Append-only change log (`Timestamp | Actor | Action | Type | Detail JSON`) supporting one-click row restoration for `update` and `delete` actions.

---

## 5. Firestore Output Envelope (`sample-firestore-doc.json`)
Every published type (and published Choice List) compiles to a deterministic JSON envelope:
```json
{
  "schemaVersion": 2,
  "type": "login_bonus",
  "createdAt": "2026-12-01T00:00:00Z",
  "updatedAt": [{ "date": "2026-12-10T08:00:00Z", "by": "Maya Lin" }],
  "publishedBy": "Maya Lin",
  "items": []
}
```
