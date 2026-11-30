'use strict';

/**
 * Version numbers as the registries list them. Only plain releases (three whole numbers, an optional leading `v`) take part in "the
 * latest": a pre-release such as `0.0.0-stage` is listed by npm and must never be shown as what to install.
 */

const PLAIN_VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)$/;

/** @returns {boolean} true for `1.11.151` and `v1.11.151`, false for `0.0.0-stage`, `2.0` and `latest`. */
function isPlainVersion(version) {
  return PLAIN_VERSION_PATTERN.test(String(version));
}

/** `v1.11.151` becomes `1.11.151`: Go modules and git tags carry the `v`, the people reading the docs do not need it. */
function stripVersionPrefix(version) {
  return String(version).replace(/^v/, '');
}

/**
 * Orders two plain versions the way semver does (major, then minor, then patch).
 *
 * @returns {number} negative when `left` is older, positive when it is newer, 0 when they are the same
 */
function compareVersions(left, right) {
  const leftParts = PLAIN_VERSION_PATTERN.exec(String(left));
  const rightParts = PLAIN_VERSION_PATTERN.exec(String(right));
  if (!leftParts || !rightParts) throw new Error(`Cannot compare "${left}" with "${right}": both have to be plain versions such as 1.11.151.`);
  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(leftParts[index]) - Number(rightParts[index]);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * The highest plain version of a list, without the leading `v`; `null` when the list has none (so a registry that only lists
 * pre-releases is reported, not guessed at).
 */
function highestPlainVersion(versions) {
  const plainVersions = (versions || []).filter(isPlainVersion).map(stripVersionPrefix);
  if (plainVersions.length === 0) return null;
  return plainVersions.reduce((highest, version) => (compareVersions(version, highest) > 0 ? version : highest));
}

module.exports = { compareVersions, highestPlainVersion, isPlainVersion, stripVersionPrefix };
