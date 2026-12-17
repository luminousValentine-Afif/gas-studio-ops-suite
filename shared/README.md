# StudioOps Shared Platform Layer (`shared/`)

This folder holds reusable platform primitives shared across **StudioOps Workspace** apps (`apps/sprint-board`, `apps/data-manager`, and future modules).

---

## Directory Layout

| Path | Layer | Purpose |
|---|---|---|
| `core/validation-core.js` | Pure JS + JSDoc | String trimming, accent-folding name keys, slug generation, RFC 4180 CSV parser, workspace CSV normalizer |
| `core/auth-core.js` | Pure JS + JSDoc | Role normalization (`Admin`/`Editor`/`Viewer`), `Session Minutes` validation, expiry checks, sliding-window lockout math, access-code matcher |
| `core/directory-core.js` | Pure JS + JSDoc | `Projects`/`ProjectSettings` and `Users` directory parsers with strict validation & division grouping |
| `gas/config-adapter.js` | GAS Adapter | Memoized `SpreadsheetApp.openById`, `PropertiesService` helpers, re-entrant `LockService` wrapper |
| `gas/auth-adapter.js` | GAS Adapter | Application-layer RBAC (`requireWebAuth_`, `requireWebRole_`), `AuditLog` writer, public `getWebAuthState` / `verifyWebAccessCode` / `checkWebAuthSession` |
| `gas/directory-adapter.js` | GAS Adapter | 5-stage resilient cascade (`Memo -> CacheService 5m -> Auth Sheet -> Last-Good ScriptProperty -> null`) |
| `ui/tokens.html` | Design System | Mono Sharp v2.0 CSS custom properties for 7 themes (`light`, `ocean`, `grape`, `aurora`, `dark`, `midnight`, `neon`) |
| `ui/kit-style.html` | Shared CSS | Topbar, loading overlay, toasts, auth gate, modal backdrop, skeleton shimmer |
| `ui/kit-script.html` | Shared JS | `StudioOpsKit` (`showToast`, `trackLoading`, `initModalA11y`, `applyTheme`) |
| `ui/topbar.html` | Shared Header | Fixed 56px navigation header with inline SVG emblem, 7-theme picker, CSV Workspace Switcher, and `StudioOpsTopbar.setLogout` slot |

---

## Using `shared/` in Google Apps Script (`clasp`)

Apps Script V8 projects compile all `.js` files inside a project's `rootDir` into a single global scope and resolve `<?!= include('...') ?>` relative to `rootDir`.

When deploying an app (e.g., `apps/sprint-board` or `apps/data-manager`):
1. Copy `shared/core/*`, `shared/gas/*`, and `shared/ui/*` into a `shared/` subfolder inside the app's working deploy directory (preserving `.clasp.json` `skipSubdirectories: false`), **or**
2. Use a build/sync script to mirror `shared/` into each app folder prior to `clasp push`.
3. In the app's `Index.html`, include UI partials via their path:
   ```html
   <?!= include('shared/ui/tokens'); ?>
   <?!= include('shared/ui/kit-style'); ?>
   <?!= include('shared/ui/kit-script'); ?>
   <?!= include('shared/ui/topbar'); ?>
   ```

---

## Testing & Porting `shared/core/` in Node.js / TypeScript

Every file in `shared/core/` contains **zero** Google Apps Script globals and exports cleanly via CommonJS:

```js
const { soVerifyAccessMatch } = require('./shared/core/auth-core');
const { soParseProjectsDirectory } = require('./shared/core/directory-core');
```
