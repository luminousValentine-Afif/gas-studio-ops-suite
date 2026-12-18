'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SHARED_SUBDIRS = ['core', 'gas', 'ui'];

/**
 * Discovers GAS applications under `appsDir` (directories containing `appsscript.json`).
 * @param {string} appsDir
 * @returns {Array<{ name: string, dir: string }>}
 */
function discoverApps(appsDir) {
  if (!fs.existsSync(appsDir)) return [];
  const entries = fs.readdirSync(appsDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      name: entry.name,
      dir: path.join(appsDir, entry.name)
    }))
    .filter((app) => fs.existsSync(path.join(app.dir, 'appsscript.json')))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function collectRelativeFiles(dir, prefix = '') {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    const rel = prefix ? path.posix.join(prefix, entry.name) : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectRelativeFiles(full, rel));
    } else if (entry.isFile()) {
      files.push(rel);
    }
  }
  return files;
}

function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  let count = 0;
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      count += copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
      count += 1;
    }
  }
  return count;
}

function computeAppDrift(sharedRoot, targetSharedRoot) {
  const expectedFiles = [];
  for (const sub of SHARED_SUBDIRS) {
    const subFiles = collectRelativeFiles(path.join(sharedRoot, sub), sub);
    expectedFiles.push(...subFiles);
  }
  const actualFiles = collectRelativeFiles(targetSharedRoot);
  const expectedSet = new Set(expectedFiles);
  const actualSet = new Set(actualFiles);

  const missing = expectedFiles.filter((rel) => !actualSet.has(rel));
  const extra = actualFiles.filter((rel) => !expectedSet.has(rel));
  const modified = [];

  for (const rel of expectedFiles) {
    if (!actualSet.has(rel)) continue;
    const srcBuf = fs.readFileSync(path.join(sharedRoot, rel));
    const dstBuf = fs.readFileSync(path.join(targetSharedRoot, rel));
    if (!srcBuf.equals(dstBuf)) modified.push(rel);
  }

  return {
    inSync: missing.length === 0 && extra.length === 0 && modified.length === 0,
    expectedCount: expectedFiles.length,
    missing,
    extra,
    modified
  };
}

/**
 * Mirrors `shared/{core,gas,ui}` into each app's `shared/` directory for `clasp push`.
 * @param {Object} [options={}]
 * @param {string} [options.rootDir]
 * @param {boolean} [options.dryRun=false]
 * @param {boolean} [options.check=false]
 * @returns {{ ok: boolean, mode: string, sourceFileCount: number, apps: Array<Object> }}
 */
function syncShared(options = {}) {
  const rootDir = path.resolve(options.rootDir || path.join(__dirname, '..'));
  const dryRun = Boolean(options.dryRun);
  const check = Boolean(options.check);
  const sharedRoot = path.join(rootDir, 'shared');
  const appsDir = path.join(rootDir, 'apps');

  for (const sub of SHARED_SUBDIRS) {
    const subDir = path.join(sharedRoot, sub);
    if (!fs.existsSync(subDir) || !fs.statSync(subDir).isDirectory()) {
      throw new Error(`Missing shared directory: ${subDir}`);
    }
  }

  const apps = discoverApps(appsDir);
  if (apps.length === 0) {
    throw new Error(`No GAS applications (apps/*/appsscript.json) found under ${appsDir}`);
  }

  let sourceFileCount = 0;
  for (const sub of SHARED_SUBDIRS) {
    sourceFileCount += collectRelativeFiles(path.join(sharedRoot, sub), sub).length;
  }

  const appResults = [];
  let allOk = true;

  for (const app of apps) {
    const targetSharedRoot = path.join(app.dir, 'shared');

    if (check) {
      const drift = computeAppDrift(sharedRoot, targetSharedRoot);
      if (!drift.inSync) allOk = false;
      appResults.push({ name: app.name, targetDir: targetSharedRoot, ...drift });
      continue;
    }

    if (dryRun) {
      appResults.push({
        name: app.name,
        targetDir: targetSharedRoot,
        plannedFiles: sourceFileCount
      });
      continue;
    }

    fs.rmSync(targetSharedRoot, { recursive: true, force: true });
    fs.mkdirSync(targetSharedRoot, { recursive: true });
    let copiedFiles = 0;
    for (const sub of SHARED_SUBDIRS) {
      copiedFiles += copyDirRecursive(path.join(sharedRoot, sub), path.join(targetSharedRoot, sub));
    }
    appResults.push({
      name: app.name,
      targetDir: targetSharedRoot,
      copiedFiles
    });
  }

  return {
    ok: allOk,
    mode: check ? 'check' : (dryRun ? 'dry-run' : 'sync'),
    sourceFileCount,
    apps: appResults
  };
}

function main(argv = process.argv.slice(2)) {
  const dryRun = argv.includes('--dry-run');
  const check = argv.includes('--check');
  const unknown = argv.filter((arg) => arg !== '--dry-run' && arg !== '--check');

  if (unknown.length > 0) {
    console.error(`Unknown option(s): ${unknown.join(', ')}`);
    console.error('Usage: node scripts/sync-shared.js [--dry-run] [--check]');
    process.exitCode = 1;
    return;
  }

  const result = syncShared({ dryRun, check });

  if (result.mode === 'check') {
    for (const app of result.apps) {
      if (app.inSync) {
        console.log(`[OK] apps/${app.name}/shared is in sync (${app.expectedCount} files).`);
      } else {
        console.error(
          `[DRIFT] apps/${app.name}/shared: missing=${app.missing.length}, extra=${app.extra.length}, modified=${app.modified.length}`
        );
      }
    }
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (result.mode === 'dry-run') {
    for (const app of result.apps) {
      console.log(`[DRY-RUN] Would sync ${app.plannedFiles} shared files -> apps/${app.name}/shared`);
    }
    return;
  }

  for (const app of result.apps) {
    console.log(`[SYNCED] ${app.copiedFiles} shared files -> apps/${app.name}/shared`);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  SHARED_SUBDIRS,
  discoverApps,
  syncShared
};
