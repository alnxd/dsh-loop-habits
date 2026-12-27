#!/usr/bin/env node
/**
 * Scan the installed DSH docs and sources, including Desktop's app.asar when
 * launched with Electron's Node (see scripts/dsh-scan.ps1).
 *
 * Commands:
 *   version
 *   guides [--from=<ver>] [--to=<ver>] [--lang=zh|en] [--limit=8] [keyword ...]
 *   ls [path]
 *   grep <needle> <path> [--limit=60]
 *
 * Paths may be absolute or relative to DSH_INSTALL_DIR.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

import { compareVersions, parseVersion } from './lib/semver.mjs';

const installDir = typeof process.env.DSH_INSTALL_DIR === 'string' && process.env.DSH_INSTALL_DIR.length > 0
  ? resolve(process.env.DSH_INSTALL_DIR)
  : null;

// Plain Node cannot read inside app.asar. When the install lives there, relay
// the whole command to Electron's Node (which supports asar) and inherit stdio.
const inAsar = installDir !== null && /\.asar(?:[\\/]|$)/i.test(installDir);
if (inAsar && process.versions.electron === undefined) {
  const electron = process.env.DSH_NODE_EXECUTABLE;
  if (typeof electron === 'string' && electron.length > 0 && existsSync(electron)) {
    const relay = spawnSync(electron, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'inherit',
      windowsHide: true,
    });
    if (relay.error !== undefined) {
      console.error(`cannot launch DSH_NODE_EXECUTABLE for app.asar access: ${relay.error.message}`);
      process.exit(1);
    }
    process.exit(relay.status ?? 1);
  }
}

const USAGE = `Usage:
  dsh-scan.mjs version
  dsh-scan.mjs guides [--from=<ver>] [--to=<ver>] [--lang=zh|en] [--limit=8] [keyword ...]
  dsh-scan.mjs ls [path]
  dsh-scan.mjs grep <needle> <path> [--limit=60]

Paths may be absolute or relative to DSH_INSTALL_DIR (or to the node_modules
root, so @deepseek-ai/dsh-tools/src works). guides scans the installed upgrade
guide; --to is exclusive. When DSH_INSTALL_DIR points inside app.asar, the
script relays itself through DSH_NODE_EXECUTABLE automatically.`;

function die(message) {
  console.error(message);
  process.exit(1);
}

function requireInstallDir() {
  if (installDir === null) die('DSH_INSTALL_DIR is not set; run this from a DSH-launched shell or set it explicitly.');
  if (!existsSync(installDir)) die(`DSH_INSTALL_DIR does not exist: ${installDir}`);
  return installDir;
}

function resolveTarget(input) {
  requireInstallDir();
  if (input === undefined || input.length === 0) return installDir;
  if (isAbsolute(input)) return input;
  const candidates = [
    join(installDir, input),
    join(installDir, '..', '..', input), // node_modules root: @deepseek-ai/dsh-tools
    join(installDir, '..', input), // scope dir: dsh-tools
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

function takeFlag(argv, name, fallback) {
  const prefix = `--${name}=`;
  const found = argv.find((arg) => arg.startsWith(prefix));
  return found === undefined ? fallback : found.slice(prefix.length);
}

function listDirectory(dir, limit = 200) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    die(`cannot list ${dir}: ${error.message}`);
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries.slice(0, limit)) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      console.log(`D ${entry.name}`);
    } else {
      let size = '?';
      try {
        size = String(statSync(full).size);
      } catch {
        // ignore unreadable entry size
      }
      console.log(`F ${entry.name} ${size}`);
    }
  }
  if (entries.length > limit) console.log(`... ${entries.length - limit} more entries omitted`);
}

function listVersionDirs(guideRoot, from, to) {
  const fromVersion = from === null ? null : parseVersion(from);
  const toVersion = to === null ? null : parseVersion(to);
  if (from !== null && fromVersion === null) die(`invalid --from version: ${from}`);
  if (to !== null && toVersion === null) die(`invalid --to version: ${to}`);
  const dirs = readdirSync(guideRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('v'))
    .map((entry) => entry.name);
  const selected = dirs.filter((name) => {
    const version = parseVersion(name.slice(1));
    if (version === null) return false;
    if (fromVersion !== null && compareVersions(version, fromVersion) < 0) return false;
    if (toVersion !== null && compareVersions(version, toVersion) >= 0) return false;
    return true;
  });
  selected.sort((a, b) => compareVersions(parseVersion(a.slice(1)), parseVersion(b.slice(1))));
  return selected;
}

function commandGuides(argv) {
  requireInstallDir();
  const guideRoot = join(installDir, 'docs', 'upgrade-guide');
  if (!existsSync(guideRoot)) die(`upgrade guide directory not found: ${guideRoot}`);

  const from = takeFlag(argv, 'from', null);
  const to = takeFlag(argv, 'to', null);
  const lang = takeFlag(argv, 'lang', 'zh');
  const limitText = takeFlag(argv, 'limit', '8');
  const limit = Number(limitText);
  if (!Number.isInteger(limit) || limit < 1) die(`invalid --limit: ${limitText}`);
  const terms = argv.filter((arg) => !arg.startsWith('--'));
  const lowered = terms.map((term) => term.toLowerCase());
  const versionDirs = listVersionDirs(guideRoot, from, to);

  let files = 0;
  let hits = 0;
  for (const versionDir of versionDirs) {
    const versionPath = join(guideRoot, versionDir);
    const items = readdirSync(versionPath, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const item of items) {
      const itemPath = join(versionPath, item);
      const candidates = lang === 'en' ? ['guide.md', 'guide.zh.md'] : ['guide.zh.md', 'guide.md'];
      const fileName = candidates.find((candidate) => existsSync(join(itemPath, candidate)));
      if (fileName === undefined) continue;
      files += 1;
      if (lowered.length === 0) {
        console.log(`${versionDir}/${item}/${fileName}`);
        continue;
      }
      const lines = readFileSync(join(itemPath, fileName), 'utf8').split(/\r?\n/);
      const matched = [];
      for (let index = 0; index < lines.length && matched.length < limit; index += 1) {
        const text = lines[index];
        const lower = text.toLowerCase();
        if (lowered.some((term) => lower.includes(term))) {
          const trimmed = text.trim();
          matched.push(`${index + 1}: ${trimmed.length > 220 ? `${trimmed.slice(0, 217)}...` : trimmed}`);
        }
      }
      if (matched.length > 0) {
        hits += matched.length;
        console.log(`\n### ${versionDir}/${item}/${fileName}`);
        console.log(matched.join('\n'));
      }
    }
  }
  console.log(`\n${hits} hit(s) in ${files} guide file(s) under ${guideRoot}`);
  if (terms.length > 0 && hits === 0) {
    console.log('no guide matched; try fewer/different keywords or widen --from/--to');
  }
}

const TEXT_EXTENSIONS = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.json', '.md', '.yml', '.yaml'];
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const DEFAULT_MAX_FILES = 400;

function collectFiles(path, files, state) {
  if (state.files.length >= state.maxFiles) return;
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return;
  }
  if (stat.isDirectory()) {
    let entries;
    try {
      entries = readdirSync(path, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      if (state.files.length >= state.maxFiles) return;
      const full = join(path, entry.name);
      if (entry.isDirectory()) {
        collectFiles(full, files, state);
      } else if (TEXT_EXTENSIONS.some((extension) => entry.name.endsWith(extension))) {
        let size;
        try {
          size = statSync(full).size;
        } catch {
          continue;
        }
        if (size <= MAX_FILE_BYTES) {
          files.push(full);
          state.files.push(full);
        }
      }
    }
  } else if (stat.isFile() && stat.size <= MAX_FILE_BYTES) {
    files.push(path);
    state.files.push(path);
  }
}

function commandGrep(argv) {
  const limitText = takeFlag(argv, 'limit', '60');
  const limit = Number(limitText);
  if (!Number.isInteger(limit) || limit < 1) die(`invalid --limit: ${limitText}`);
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  if (positional.length < 2) die('grep needs <needle> and <path>');
  const needle = positional[0];
  if (needle.length === 0) die('needle must not be empty');
  const target = resolveTarget(positional[1]);
  if (!existsSync(target)) die(`path does not exist: ${target}`);

  const files = [];
  const state = { files: [], maxFiles: DEFAULT_MAX_FILES };
  collectFiles(target, files, state);
  const lowered = needle.toLowerCase();
  let hits = 0;
  let truncated = false;
  outer: for (const file of files) {
    let lines;
    try {
      lines = readFileSync(file, 'utf8').split(/\r?\n/);
    } catch {
      continue;
    }
    let printedHeader = false;
    for (let index = 0; index < lines.length; index += 1) {
      const text = lines[index];
      if (!text.toLowerCase().includes(lowered)) continue;
      if (hits >= limit) {
        truncated = true;
        break outer;
      }
      if (!printedHeader) {
        console.log(`\n### ${file}`);
        printedHeader = true;
      }
      const trimmed = text.trim();
      console.log(`${index + 1}: ${trimmed.length > 220 ? `${trimmed.slice(0, 217)}...` : trimmed}`);
      hits += 1;
    }
  }
  console.log(`\n${hits} hit(s) in ${files.length} file(s)${truncated ? ' (limit reached)' : ''}`);
  if (state.files.length >= state.maxFiles) console.log(`note: stopped after ${state.maxFiles} files; narrow the path for complete results`);
}

function commandVersion() {
  const dir = requireInstallDir();
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  } catch (error) {
    die(`cannot read ${join(dir, 'package.json')}: ${error.message}`);
  }
  if (manifest.name !== '@deepseek-ai/dsh') {
    die(`${dir}/package.json is ${String(manifest.name)}, not @deepseek-ai/dsh`);
  }
  console.log(`${manifest.name} ${manifest.version}`);
}

const argv = process.argv.slice(2);
const command = argv[0];

if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
  console.log(USAGE);
  process.exit(command === undefined ? 1 : 0);
} else if (command === 'version') {
  commandVersion();
} else if (command === 'guides') {
  commandGuides(argv.slice(1));
} else if (command === 'ls') {
  const target = resolveTarget(argv[1]);
  if (!existsSync(target)) die(`path does not exist: ${target}`);
  listDirectory(target);
} else if (command === 'grep') {
  commandGrep(argv.slice(1));
} else {
  die(`unknown command: ${command}\n\n${USAGE}`);
}
