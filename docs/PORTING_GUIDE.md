# Multi-Language Porting Guide

Because all domain rules in **StudioOps Workspace** are isolated inside zero-dependency `core/*.js` modules with JSDoc type annotations, migrating off Google Apps Script to a dedicated backend (TypeScript/Node.js or Python/FastAPI) can be done cleanly module by module.

---

## 1. Module-to-Target Mapping

| StudioOps JS Module | Responsibility | TypeScript Target (`packages/core/`) | Python Target (`studioops_core/`) |
|---|---|---|---|
| `shared/core/validation-core.js` | String cleanup, slugify, CSV parser, ID/pattern regexes | `validation.ts` | `validation.py` |
| `shared/core/auth-core.js` | Role normalization, expiry parsing, lockout window math, session tokens | `auth.ts` | `auth.py` |
| `shared/core/directory-core.js` | Project & People row parsing, uniqueness & active-status validation | `directory.ts` | `directory.py` |
| `apps/sprint-board/core/task-model.js` | Task normalization, canonical keys, snapshot equality | `sprint/task_model.ts` | `sprint/task_model.py` |
| `apps/sprint-board/core/lock-policy.js` | Whole-task vs per-division lock conflict matrix | `sprint/lock_policy.ts` | `sprint/lock_policy.py` |
| `apps/sprint-board/core/merge-engine.js` | 3-way per-division merge & conflict detection | `sprint/merge_engine.ts` | `sprint/merge_engine.py` |
| `apps/sprint-board/core/log-codec.js` | 21-column sprint block encoder/decoder | `sprint/log_codec.ts` *(legacy import/export only)* | `sprint/log_codec.py` *(legacy import/export only)* |
| `apps/sprint-board/core/undo-engine.js` | Partial-field undo/redo stack & conflict guard | `sprint/undo_engine.ts` *(client-side or server)* | `sprint/undo_engine.py` |
| `apps/data-manager/core/schema-engine.js` | Schema normalizer, completeness validator, JSON envelope compiler | `cms/schema_engine.ts` | `cms/schema_engine.py` |
| `apps/data-manager/core/choice-lists.js` | Choice list normalization, custom properties, referential integrity | `cms/choice_lists.ts` | `cms/choice_lists.py` |
| `apps/data-manager/core/diff-engine.js` | Semantic JSON diffing (`added` / `changed` / `removed`) | `cms/diff_engine.ts` | `cms/diff_engine.py` |
| `apps/data-manager/core/automation-core.js` | Daily Mission selector (`quest_set`) & schedule evaluator | `cms/automation.ts` | `cms/automation.py` |

---

## 2. Adapter Interface Contracts

When replacing `shared/gas/` and `apps/*/gas/`, implement these repository/port interfaces against your target database (e.g., PostgreSQL + Redis):

### Shared Platform Ports
```typescript
export interface AuthRepository {
  getSystemConfig(systemId: string): Promise<SystemConfig | null>;
  findAccessEntry(systemId: string, accessCode: string): Promise<AccessMatch | null>;
  saveSession(token: string, session: AuthSession, ttlSeconds: number): Promise<void>;
  getSession(token: string): Promise<AuthSession | null>;
  appendAuditLog(entry: AuditLogEntry): Promise<void>;
}

export interface DirectoryRepository {
  readProjects(): Promise<ProjectRecord[]>;
  readPeople(): Promise<PersonRecord[]>;
}
```

### Sprint Board Ports
```typescript
export interface SprintBoardRepository {
  getSprintTasks(projectCode: string, sprint: string): Promise<SprintTask[]>;
  withBoardLock<T>(projectCode: string, sprint: string, fn: () => Promise<T>): Promise<T>;
  saveSprintTasks(projectCode: string, sprint: string, tasks: SprintTask[]): Promise<void>;
}

export interface TaskLockStore {
  getRevision(projectCode: string, sprint: string): Promise<number>;
  bumpRevision(projectCode: string, sprint: string): Promise<number>;
  getLocks(projectCode: string, sprint: string): Promise<Record<string, TaskLockMap>>;
  acquireLock(lockRequest: LockRequest, ttlSeconds: number): Promise<LockResult>;
  releaseLock(lockRequest: LockRequest): Promise<void>;
}
```

### Data Manager Ports
```typescript
export interface DataTypeStore {
  listTypes(projectCode: string): Promise<DataTypeEntry[]>;
  saveTypeSchema(projectCode: string, typeId: string, schema: SchemaSpec): Promise<void>;
  listRecords(projectCode: string, typeId: string): Promise<DataRecord[]>;
  upsertRecord(projectCode: string, typeId: string, record: DataRecord): Promise<DataRecord>;
  listChoiceLists(projectCode: string): Promise<ChoiceList[]>;
  appendChangeLog(projectCode: string, entry: ChangeLogEntry): Promise<void>;
}

export interface DocumentPublisher {
  fetchCurrent(projectId: string, collection: string, docId: string): Promise<PublishedDoc | null>;
  commitDocument(projectId: string, collection: string, docId: string, doc: object, updateTime?: string): Promise<PublishResult>;
}
```

---

## 3. Recommended Migration Sequence

1. **Copy `core/*.js` into a Node/TypeScript workspace** and write unit tests against all functions using your existing `dummy-schemas/` data as fixtures.
2. **Swap `gas/*.js` for HTTP/REST controllers** (Fastify, Express, or FastAPI). Because `server-api.js` functions already use explicit request arguments + `authToken`, each public GAS function maps 1:1 to a `POST /api/...` or `GET /api/...` endpoint.
3. **Replace `google.script.run` in `ui/*.html`** with a tiny wrapper (`rpcCall(fnName, ...args)`) that posts to your new REST API instead of `google.script.run`.
4. **Replace Sheets storage with SQL/Firestore**:
   - `Auth & Directory` → `systems`, `users`, `access_codes`, `projects`, `project_settings`, `audit_logs` tables.
   - `Sprint Board` → `sprint_tasks` + `task_divisions` tables (obsoleting `log-codec.js` while keeping `merge-engine.js` and `lock-policy.js` intact).
   - `Data Manager` → `data_types` (JSONB schema), `data_records` (JSONB payload), `choice_lists`, and `change_logs`.
