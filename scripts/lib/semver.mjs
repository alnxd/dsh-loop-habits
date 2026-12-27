/**
 * Minimal SemVer helpers for DSH engines ranges.
 *
 * Supports the range forms that appear in plugin manifests: OR (`||`),
 * whitespace-joined comparators, `^`, `~`, `>=`, `<=`, `>`, `<`, `=`, and bare
 * versions. Prerelease versions are admitted only when a comparator with the
 * same major.minor.patch tuple itself carries a prerelease suffix, matching
 * node-semver's default rule. Build metadata is ignored.
 */

/** @param {string} input */
export function parseVersion(input) {
  if (typeof input !== 'string') return null;
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(input.trim());
  if (match === null) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined
      ? []
      : match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part)),
  };
}

/** @param {ReturnType<typeof parseVersion>} left @param {ReturnType<typeof parseVersion>} right */
export function compareVersions(left, right) {
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  }
  const a = left.prerelease;
  const b = right.prerelease;
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1;
  if (b.length === 0) return -1;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    if (index >= a.length) return -1;
    if (index >= b.length) return 1;
    const x = a[index];
    const y = b[index];
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x < y ? -1 : 1;
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** @param {string} token */
function expandComparator(token) {
  const match = /^(>=|<=|>|<|=|\^|~)?\s*(.+)$/.exec(token);
  if (match === null) return null;
  const op = match[1] ?? '=';
  const version = parseVersion(match[2]);
  if (version === null) return null;
  if (op === '^') {
    let upper;
    if (version.major > 0) upper = { major: version.major + 1, minor: 0, patch: 0, prerelease: [] };
    else if (version.minor > 0) upper = { major: 0, minor: version.minor + 1, patch: 0, prerelease: [] };
    else upper = { major: 0, minor: 0, patch: version.patch + 1, prerelease: [] };
    return [{ op: '>=', version }, { op: '<', version: upper }];
  }
  if (op === '~') {
    return [
      { op: '>=', version },
      { op: '<', version: { major: version.major, minor: version.minor + 1, patch: 0, prerelease: [] } },
    ];
  }
  return [{ op, version }];
}

/** @param {ReturnType<typeof parseVersion>} version @param {{ op: string, version: ReturnType<typeof parseVersion> }} comparator */
function testComparator(version, comparator) {
  const result = compareVersions(version, comparator.version);
  switch (comparator.op) {
    case '>=': return result >= 0;
    case '<=': return result <= 0;
    case '>': return result > 0;
    case '<': return result < 0;
    default: return result === 0;
  }
}

/** @param {string} versionText @param {string} rangeText */
export function satisfies(versionText, rangeText) {
  const version = parseVersion(versionText);
  if (version === null || typeof rangeText !== 'string') return false;
  for (const branch of rangeText.split('||')) {
    const rawTokens = branch.trim().split(/\s+/).filter(Boolean);
    if (rawTokens.length === 0) continue;
    const tokens = [];
    for (let index = 0; index < rawTokens.length; index += 1) {
      let token = rawTokens[index];
      if (/^(>=|<=|>|<|=|\^|~)$/.test(token) && index + 1 < rawTokens.length) {
        token += rawTokens[index + 1];
        index += 1;
      }
      tokens.push(token);
    }
    const comparators = [];
    let valid = true;
    for (const token of tokens) {
      const expanded = expandComparator(token);
      if (expanded === null) {
        valid = false;
        break;
      }
      comparators.push(...expanded);
    }
    if (!valid) continue;
    if (!comparators.every((comparator) => testComparator(version, comparator))) continue;
    if (version.prerelease.length > 0) {
      const allowed = comparators.some((comparator) => comparator.version.prerelease.length > 0
        && comparator.version.major === version.major
        && comparator.version.minor === version.minor
        && comparator.version.patch === version.patch);
      if (!allowed) continue;
    }
    return true;
  }
  return false;
}
