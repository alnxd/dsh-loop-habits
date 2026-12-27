#!/usr/bin/env node
/**
 * Release preflight for dsh-loop-habits.
 *
 * Checks the package manifest and runtime assets, verifies that engines.dsh
 * accepts the running DSH version, runs the test files with inherited stdio,
 * requires a clean working tree (unless --allow-dirty), and validates the
 * `npm pack --dry-run` file list.
 *
 * Child output is redirected to temporary files instead of pipes so the script
 * also works inside the DSH sandbox, where piped child stdio may fail with EPERM.
 *
 * Usage:
 *   node scripts/release-check.mjs [--allow-dirty] [--dsh-version=X.Y.Z]
 */

import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

import { parseVersion, satisfies } from './lib/semver.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cacheRoot = join(root, 'node_modules', '.cache');
const captureDir = join(cacheRoot, 'release-check');
const npmCacheDir = join(cacheRoot, 'npm');
mkdirSync(captureDir, { recursive: true });

const args = process.argv.slice(2);
const allowDirty = args.includes('--allow-dirty');
const versionOverride = args.find((arg) => arg.startsWith('--dsh-version='));

const failures = [];
const warnings = [];

function ok(message) {
  console.log(`[ok] ${message}`);
}
function warn(message) {
  warnings.push(message);
  console.log(`[warn] ${message}`);
}
function fail(message) {
  failures.push(message);
  console.error(`[fail] ${message}`);
}

let captureCounter = 0;

/** Spawn a command and capture stdout via a temp file (no pipes). */
function capture(command, commandArgs, options = {}) {
  captureCounter += 1;
  const file = join(captureDir, `capture-${process.pid}-${captureCounter}.out`);
  const fd = openSync(file, 'w');
  let result;
  try {
    result = spawnSync(command, commandArgs, {
      cwd: root,
      env: { ...process.env, ...options.env },
      stdio: ['ignore', fd, 'inherit'],
      windowsHide: true,
    });
  } finally {
    closeSync(fd);
  }
  let stdout = '';
  try {
    stdout = readFileSync(file, 'utf8');
  } finally {
    rmSync(file, { force: true });
  }
  return { status: result.status, error: result.error, stdout };
}

/** Resolve an export target, allowing a single `*` segment. */
function exportTargetExists(target) {
  if (typeof target !== 'string' || target.length === 0) return false;
  if (!target.includes('*')) return existsSync(join(root, target));
  const dir = dirname(target);
  if (!existsSync(join(root, dir))) return false;
  try {
    return readdirSync(join(root, dir)).some((name) => name.endsWith('.json'));
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * 1. Manifest and runtime assets
 * ------------------------------------------------------------------ */

let pkg = null;
try {
  pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
} catch (error) {
  fail(`cannot read package.json: ${error.message}`);
}

if (pkg !== null) {
  if (typeof pkg.name !== 'string' || pkg.name.length === 0) fail('package.json name is missing');
  else ok(`package ${pkg.name}@${pkg.version}`);

  if (typeof pkg.type !== 'string' || pkg.type.length === 0) fail('package.json type is missing');
  if (parseVersion(String(pkg.version ?? '')) === null) fail(`package.json version is not valid SemVer: ${pkg.version}`);
  if (typeof pkg.engines?.dsh !== 'string' || pkg.engines.dsh.trim().length === 0) {
    fail('package.json engines.dsh is missing or empty');
  } else {
    ok(`engines.dsh = ${pkg.engines.dsh}`);
  }
  if (typeof pkg.engines?.node !== 'string' || pkg.engines.node.trim().length === 0) {
    warn('package.json engines.node is missing');
  }

  const exportsMap = pkg.exports ?? {};
  for (const key of ['.', './client', './locale/*.json', './icon']) {
    const target = exportsMap[key];
    if (!exportTargetExists(target)) fail(`exports[${JSON.stringify(key)}] does not resolve to a file: ${String(target)}`);
  }
  ok('runtime exports resolve');

  const patch = pkg.dsh?.bundle?.patch;
  if (typeof patch !== 'string' || !existsSync(join(root, patch))) fail(`dsh.bundle.patch is missing: ${String(patch)}`);
  if (pkg.dsh?.client?.platform !== 'web') warn('dsh.client.platform is not "web"');
  else ok('dsh.client.platform = web');

  const requiredAssets = [
    'index.js',
    'engine.js',
    'client.js',
    'cordis.patch.yml',
    'locale/zh.json',
    'locale/en.json',
    'icon.svg',
    'README.md',
    'LICENSE',
    'docs/DETAIL.md',
    'docs/DETAIL.zh.md',
    'docs/preview.svg',
  ];
  const missingAssets = requiredAssets.filter((rel) => !existsSync(join(root, rel)));
  if (missingAssets.length > 0) fail(`missing runtime assets: ${missingAssets.join(', ')}`);
  else ok(`runtime assets present (${requiredAssets.length})`);
}

/* ------------------------------------------------------------------ *
 * 2. Running DSH compatibility
 * ------------------------------------------------------------------ */

let dshVersion = null;
let versionUnavailableReason = null;
if (versionOverride !== undefined) {
  dshVersion = versionOverride.slice('--dsh-version='.length);
} else if (typeof process.env.DSH_INSTALL_DIR === 'string' && process.env.DSH_INSTALL_DIR.length > 0) {
  let manifest = null;
  let readError = null;
  try {
    manifest = JSON.parse(readFileSync(join(process.env.DSH_INSTALL_DIR, 'package.json'), 'utf8'));
  } catch (error) {
    readError = error;
  }
  if (manifest !== null && manifest.name === '@deepseek-ai/dsh') {
    dshVersion = manifest.version;
  } else if (manifest !== null) {
    versionUnavailableReason = `DSH_INSTALL_DIR/package.json is ${String(manifest.name)}, not @deepseek-ai/dsh`;
  } else {
    // Desktop's DSH_INSTALL_DIR lives inside app.asar, which plain Node cannot
    // read. Ask the Electron runtime (via dsh-scan) for the version instead.
    const electron = process.env.DSH_NODE_EXECUTABLE;
    if (typeof electron === 'string' && electron.length > 0 && existsSync(electron)) {
      const scan = capture(electron, [join(root, 'scripts', 'dsh-scan.mjs'), 'version'], {
        env: { ELECTRON_RUN_AS_NODE: '1' },
      });
      const match = scan.error === undefined && scan.status === 0
        ? /^@deepseek-ai\/dsh\s+(\S+)\s*$/.exec(scan.stdout.trim())
        : null;
      if (match !== null) dshVersion = match[1];
      else versionUnavailableReason = `cannot read DSH version via DSH_INSTALL_DIR (${readError.message}) or DSH_NODE_EXECUTABLE`;
    } else {
      versionUnavailableReason = `cannot read DSH_INSTALL_DIR/package.json (${readError.message}) and DSH_NODE_EXECUTABLE is unavailable`;
    }
  }
} else {
  versionUnavailableReason = 'running DSH version unavailable (set DSH_INSTALL_DIR or pass --dsh-version=X.Y.Z)';
}

if (dshVersion === null) {
  warn(`${versionUnavailableReason}; compatibility check skipped`);
} else if (parseVersion(dshVersion) === null) {
  fail(`running DSH version is not valid SemVer: ${dshVersion}`);
} else if (pkg !== null && typeof pkg.engines?.dsh === 'string') {
  if (satisfies(dshVersion, pkg.engines.dsh)) ok(`DSH ${dshVersion} satisfies engines.dsh ${pkg.engines.dsh}`);
  else fail(`DSH ${dshVersion} is NOT accepted by engines.dsh ${pkg.engines.dsh}`);
}

/* ------------------------------------------------------------------ *
 * 3. Tests (children inherit stdio)
 * ------------------------------------------------------------------ */

for (const rel of ['test/engine.test.mjs', 'test/host.test.mjs']) {
  if (!existsSync(join(root, rel))) {
    fail(`missing test file: ${rel}`);
    continue;
  }
  const result = spawnSync(process.execPath, [rel], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env },
    windowsHide: true,
  });
  if (result.error !== undefined) fail(`${rel} failed to start: ${result.error.message}`);
  else if (result.status !== 0) fail(`${rel} failed with exit code ${result.status}`);
  else ok(`tests passed: ${rel}`);
}

/* ------------------------------------------------------------------ *
 * 4. Git working tree
 * ------------------------------------------------------------------ */

const gitStatus = capture('git', ['status', '--porcelain', '--untracked-files=normal']);
if (gitStatus.error !== undefined) {
  warn(`git check skipped: ${gitStatus.error.message}`);
} else if (gitStatus.status !== 0) {
  fail(`git status failed with exit code ${gitStatus.status}`);
} else if (gitStatus.stdout.trim().length > 0) {
  if (allowDirty) warn('git working tree is dirty (allowed by --allow-dirty)');
  else fail(`git working tree is not clean; commit first or pass --allow-dirty:\n${gitStatus.stdout.trimEnd()}`);
} else {
  ok('git working tree is clean');
}

/* ------------------------------------------------------------------ *
 * 5. npm pack --dry-run
 * ------------------------------------------------------------------ */

function findNpmCli() {
  const fromEnv = process.env.npm_execpath;
  if (typeof fromEnv === 'string' && /\.[cm]?js$/.test(fromEnv) && existsSync(fromEnv)) return fromEnv;
  const nodeDir = dirname(process.execPath);
  const candidates = process.platform === 'win32'
    ? [join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')]
    : [
        join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        join(nodeDir, '..', 'libexec', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

const REQUIRED_PACKED = [
  'LICENSE',
  'README.md',
  'client.js',
  'cordis.patch.yml',
  'docs/DETAIL.md',
  'docs/DETAIL.zh.md',
  'docs/preview.svg',
  'engine.js',
  'icon.svg',
  'index.js',
  'locale/en.json',
  'locale/zh.json',
  'package.json',
];

const npmCli = findNpmCli();
if (npmCli === null) {
  warn('npm CLI not found; npm pack dry-run skipped');
} else {
  const pack = capture(process.execPath, [
    npmCli,
    'pack',
    '--dry-run',
    '--json',
    '--cache',
    npmCacheDir,
    '--loglevel=error',
  ]);
  if (pack.error !== undefined) {
    fail(`npm pack failed to start: ${pack.error.message}`);
  } else if (pack.status !== 0) {
    fail(`npm pack --dry-run failed with exit code ${pack.status}`);
  } else {
    let meta = null;
    try {
      meta = JSON.parse(pack.stdout);
    } catch (error) {
      fail(`cannot parse npm pack output: ${error.message}`);
    }
    const entry = Array.isArray(meta) ? meta[0] : null;
    if (entry === null || typeof entry !== 'object' || !Array.isArray(entry.files)) {
      fail('npm pack returned unexpected metadata');
    } else {
      const packed = new Set(entry.files.map((file) => file.path));
      const missing = REQUIRED_PACKED.filter((path) => !packed.has(path));
      if (missing.length > 0) fail(`tarball is missing required files: ${missing.join(', ')}`);
      else ok(`npm pack dry-run: ${entry.files.length} files, ${entry.size} bytes packed`);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Summary
 * ------------------------------------------------------------------ */

console.log('');
if (warnings.length > 0) console.log(`${warnings.length} warning(s)`);
if (failures.length > 0) {
  console.error(`release check failed: ${failures.length} problem(s)`);
  for (const failure of failures) console.error(`- ${failure.split('\n')[0]}`);
  process.exit(1);
}
console.log('release check passed. Next: commit/push, publish, then poll the registry for latest + engines.dsh + gitHead.');
