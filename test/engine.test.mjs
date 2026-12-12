/**
 * Engine tests. Every expected number below is copied from the original
 * `uhabits-core` Kotlin test suite, so a pass means the JavaScript port computes
 * what Loop Habit Tracker itself computes:
 *
 *   - ScoreTest                 -> "Score.compute" block
 *   - ScoreListTest             -> "daily", "skip", "non-daily" blocks
 *   - EntryListTest             -> "interval computation" block
 *   - StreakListTest            -> "streaks" block
 *
 * Run: node --test test/
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ENTRY,
  bestStreaks,
  buildEntriesFromInterval,
  buildIntervals,
  computeEntries,
  computeHabit,
  computeScore,
  dayAt,
  formatDay,
  monthLength,
  nextToggleValue,
  normalizeFrequency,
  parseDayKey,
  snapIntervalsTogether,
  startOfMonth,
  startOfWeek,
  weekdayOf,
} from '../engine.js';

const EPSILON = 1e-6;
const TODAY = dayAt(2015, 1, 25); // the fixed "today" of BaseUnitTest.setUp()

function closeTo(actual, expected, epsilon = EPSILON) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${expected} ± ${epsilon}, got ${actual} (diff ${Math.abs(actual - expected)})`
  );
}

/** Habit fixtures: originalEntries from the Kotlin `check(offset)` helpers. */
function habitWith(marks, frequency) {
  const entries = new Map();
  for (const mark of marks) entries.set(TODAY - mark, ENTRY.YES_MANUAL);
  return computeHabit({ frequency }, entries, TODAY);
}

function scoreValues(result, count) {
  const values = [];
  for (let offset = 0; offset < count; offset += 1) values.push(result.scoreAt(TODAY - offset));
  return values;
}

test('Score.compute matches the Kotlin values', () => {
  // test_compute_withDailyHabit
  closeTo(computeScore(1, 0, 1), 0.051922);
  closeTo(computeScore(1, 0.5, 1), 0.525961);
  closeTo(computeScore(1, 0.75, 1), 0.762981);
  closeTo(computeScore(1, 0, 0), 0.0);
  closeTo(computeScore(1, 0.5, 0), 0.474039);
  closeTo(computeScore(1, 0.75, 0), 0.711058);

  // test_compute_withNonDailyHabit (1 repetition every 3 days)
  closeTo(computeScore(1 / 3, 0, 1), 0.030314);
  closeTo(computeScore(1 / 3, 0.5, 1), 0.515157);
  closeTo(computeScore(1 / 3, 0.75, 1), 0.757578);
  closeTo(computeScore(1 / 3, 0, 0), 0.0);
  closeTo(computeScore(1 / 3, 0.5, 0), 0.484842);
  closeTo(computeScore(1 / 3, 0.75, 0), 0.727263);
});

test('daily score decays exactly like Loop (YesNoScoreListTest.test_getValue)', () => {
  const offsets = [];
  for (let i = 0; i < 20; i += 1) offsets.push(i);
  const result = habitWith(offsets, { numerator: 1, denominator: 1 });
  const expected = [
    0.655747, 0.636894, 0.617008, 0.596033, 0.573910,
    0.550574, 0.525961, 0.5, 0.472617, 0.443734,
    0.41327, 0.381137, 0.347244, 0.311495, 0.273788,
    0.234017, 0.192067, 0.14782, 0.101149, 0.051922,
  ];
  const actual = scoreValues(result, 20);
  expected.forEach((value, index) => closeTo(actual[index], value));
  // Before the first repetition (and after the last) the score is zero.
  assert.equal(result.scoreAt(TODAY - 20), 0);
  assert.equal(result.scoreAt(TODAY - 21), 0);
});

test('skips are carried without decaying (test_getValueWithSkip)', () => {
  const entries = new Map();
  for (let i = 0; i < 20; i += 1) entries.set(TODAY - i, ENTRY.YES_MANUAL);
  for (const day of [5, 10, 11]) entries.set(TODAY - day, ENTRY.SKIP);
  const result = computeHabit({ frequency: { numerator: 1, denominator: 1 } }, entries, TODAY);
  const expected = [
    0.596033, 0.57391, 0.550574, 0.525961, 0.5,
    0.472617, 0.472617, 0.443734, 0.41327, 0.381137,
    0.347244, 0.347244, 0.347244, 0.311495, 0.273788,
    0.234017, 0.192067, 0.14782, 0.101149, 0.051922,
  ];
  const actual = scoreValues(result, 20);
  expected.forEach((value, index) => closeTo(actual[index], value));
});

test('a single check before a skip keeps the whole tail of scores (test_getValueWithSkip2)', () => {
  const entries = new Map([[TODAY - 5, ENTRY.YES_MANUAL], [TODAY - 4, ENTRY.SKIP]]);
  const result = computeHabit({ frequency: { numerator: 1, denominator: 1 } }, entries, TODAY);
  const expected = [0.041949, 0.044247, 0.04667, 0.049226, 0.051922, 0.051922, 0.0];
  const actual = scoreValues(result, 7);
  expected.forEach((value, index) => closeTo(actual[index], value));
});

test('skips do not affect a non-daily score (test_skipDoesNotAffectNonDailyScore)', () => {
  const frequency = { numerator: 6, denominator: 7 };
  const offsets = [];
  for (let i = 0; i < 500; i += 1) offsets.push(i);
  const entries = new Map();
  for (const offset of offsets) entries.set(TODAY - offset, ENTRY.YES_MANUAL);
  const initial = computeHabit({ frequency }, entries, TODAY).score;

  const skipped = new Map(entries);
  for (const day of [2, 3, 4, 5]) skipped.set(TODAY - day, ENTRY.SKIP);
  closeTo(computeHabit({ frequency }, skipped, TODAY).score, initial);
});

test('an imperfect 3x/week habit converges to 66% (test_imperfectNonDaily)', () => {
  const offsets = [];
  for (let week = 0; week < 100; week += 1) {
    offsets.push(week * 7, week * 7 + 1);
  }
  closeTo(habitWith(offsets, { numerator: 3, denominator: 7 }).score, 2 / 3);
  closeTo(habitWith(offsets, { numerator: 4, denominator: 7 }).score, 0.5);
});

test('a perfect weekly habit on shifting weekdays converges to 100% (test_irregularNonDaily)', () => {
  // The original checks day 0 and day 13 of every 14-day block (1/week, shifting).
  const offsets = [];
  for (let k = 0; k < 100; k += 1) offsets.push(k * 14, k * 14 + 13);
  closeTo(habitWith(offsets, { numerator: 1, denominator: 7 }).score, 1.0, 1e-3);
});

test('high scores are reached in reasonable time (shouldAchieveHighScoreInReasonableTime)', () => {
  const daily = [];
  for (let i = 0; i < 90; i += 1) daily.push(i);
  assert.ok(habitWith(daily, { numerator: 1, denominator: 1 }).score > 0.99);

  const weekly = [];
  for (let i = 0; i < 39; i += 1) weekly.push(7 * i);
  assert.ok(habitWith(weekly, { numerator: 1, denominator: 7 }).score > 0.99);

  const monthly = [];
  for (let i = 0; i < 18; i += 1) monthly.push(30 * i);
  assert.ok(habitWith(monthly, { numerator: 1, denominator: 30 }).score > 0.99);
});

test('recompute reacts to a frequency change (test_recompute)', () => {
  const entries = new Map([
    [TODAY, ENTRY.YES_MANUAL],
    [TODAY - 1, ENTRY.YES_MANUAL],
  ]);
  closeTo(computeHabit({ frequency: { numerator: 1, denominator: 1 } }, entries, TODAY).score, 0.101149);
  closeTo(computeHabit({ frequency: { numerator: 1, denominator: 2 } }, entries, TODAY).score, 0.054816);
});

test('interval computation matches EntryListTest.testComputeBoolean', () => {
  const entries = new Map([
    [TODAY - 4, ENTRY.YES_MANUAL],
    [TODAY - 9, ENTRY.YES_MANUAL],
    [TODAY - 10, ENTRY.YES_MANUAL],
  ]);
  const computed = computeEntries({ numerator: 1, denominator: 3 }, entries);
  const expected = new Map([
    [TODAY - 2, ENTRY.YES_AUTO],
    [TODAY - 3, ENTRY.YES_AUTO],
    [TODAY - 4, ENTRY.YES_MANUAL],
    [TODAY - 7, ENTRY.YES_AUTO],
    [TODAY - 8, ENTRY.YES_AUTO],
    [TODAY - 9, ENTRY.YES_MANUAL],
    [TODAY - 10, ENTRY.YES_MANUAL],
    [TODAY - 11, ENTRY.YES_AUTO],
    [TODAY - 12, ENTRY.YES_AUTO],
  ]);
  assert.deepEqual(
    [...computed.entries()].sort((left, right) => right[0] - left[0]),
    [...expected.entries()].sort((left, right) => right[0] - left[0])
  );
});

test('explicit values win over computed intervals (testAddFromInterval)', () => {
  const day = (offset) => TODAY - offset;
  const original = [
    { day: day(1), value: ENTRY.YES_MANUAL },
    { day: day(2), value: ENTRY.NO },
    { day: day(4), value: ENTRY.NO },
    { day: day(5), value: ENTRY.YES_MANUAL },
    { day: day(10), value: ENTRY.YES_MANUAL },
    { day: day(11), value: ENTRY.NO },
  ];
  const intervals = [
    { begin: day(2), center: day(2), end: day(1) },
    { begin: day(6), center: day(5), end: day(4) },
    { begin: day(10), center: day(8), end: day(8) },
  ];
  const actual = buildEntriesFromInterval(original, intervals);
  const expected = new Map([
    [day(1), ENTRY.YES_MANUAL],
    [day(2), ENTRY.YES_AUTO],
    [day(4), ENTRY.YES_AUTO],
    [day(5), ENTRY.YES_MANUAL],
    [day(6), ENTRY.YES_AUTO],
    [day(8), ENTRY.YES_AUTO],
    [day(9), ENTRY.YES_AUTO],
    [day(10), ENTRY.YES_MANUAL],
    [day(11), ENTRY.NO],
  ]);
  assert.deepEqual(
    [...actual.entries()].sort((left, right) => right[0] - left[0]),
    [...expected.entries()].sort((left, right) => right[0] - left[0])
  );
});

test('intervals snap together the way Loop does (testSnapIntervalsTogether)', () => {
  const day = (offset) => TODAY - offset;
  const intervals = [
    { begin: day(8), center: day(8), end: day(2) },
    { begin: day(12), center: day(12), end: day(6) },
    { begin: day(20), center: day(20), end: day(14) },
    { begin: day(27), center: day(27), end: day(21) },
  ];
  snapIntervalsTogether(intervals);
  // The older windows slide back until they touch their newer neighbour.
  assert.deepEqual(intervals[1], { begin: day(15), center: day(12), end: day(9) });
  assert.deepEqual(intervals[2], { begin: day(22), center: day(20), end: day(16) });
  assert.deepEqual(intervals[3], { begin: day(29), center: day(27), end: day(23) });
});

test('best streaks match StreakListTest', () => {
  // fixtures.createLongHabit(), then frequency DAILY, exactly like the test's setUp.
  const marks = [
    0, 1, 3, 5, 7, 8, 9, 10, 12, 14, 15, 17, 19, 20, 26, 27,
    28, 50, 51, 52, 53, 54, 58, 60, 63, 65, 70, 71, 72, 73, 74, 75, 80,
    81, 83, 89, 90, 91, 95, 102, 103, 108, 109, 120,
  ];
  const result = habitWith(marks, { numerator: 1, denominator: 1 });
  const all = result.streaks;
  assert.deepEqual(bestStreaks(all, 4).map((streak) => streak.length), [4, 3, 5, 6]);
  assert.deepEqual(bestStreaks(all, 2).map((streak) => streak.length), [5, 6]);
});

test('streaks ignore gaps without data (testGetBest_withUnknowns)', () => {
  const entries = new Map([
    [TODAY, ENTRY.YES_MANUAL],
    [TODAY - 5, ENTRY.NO],
  ]);
  const result = computeHabit({ frequency: { numerator: 1, denominator: 1 } }, entries, TODAY);
  const best = bestStreaks(result.streaks, 5);
  assert.equal(best.length, 1);
  assert.equal(best[0].length, 1);
});

test('date helpers round-trip and align with Loop', () => {
  assert.equal(formatDay(dayAt(2026, 12, 12)), '2026-12-12');
  assert.equal(parseDayKey('2026-12-12'), dayAt(2026, 12, 12));
  assert.equal(parseDayKey('2026-02-30'), null);
  assert.equal(parseDayKey('12/12/2026'), null);
  // 2026-12-12 is a Saturday (6); 2026-12-14 a Monday (1).
  assert.equal(weekdayOf(dayAt(2026, 12, 12)), 6);
  assert.equal(weekdayOf(dayAt(2026, 12, 14)), 1);
  // Monday-first week containing Saturday 2026-12-12 starts on Monday the 7th.
  assert.equal(startOfWeek(dayAt(2026, 12, 12), 1), dayAt(2026, 12, 7));
  assert.equal(startOfMonth(dayAt(2026, 12, 12)), dayAt(2026, 12, 1));
  assert.equal(monthLength(dayAt(2024, 2, 10)), 29);
  assert.equal(monthLength(dayAt(2025, 2, 10)), 28);
});

test('frequencies normalize like the Kotlin model', () => {
  assert.deepEqual(normalizeFrequency(1, 1), { numerator: 1, denominator: 1 });
  assert.deepEqual(normalizeFrequency(3, 7), { numerator: 3, denominator: 7 });
  assert.deepEqual(normalizeFrequency(7, 7), { numerator: 1, denominator: 1 });
  assert.deepEqual(normalizeFrequency(0, 0), { numerator: 1, denominator: 1 });
  assert.deepEqual(normalizeFrequency(9, 3), { numerator: 1, denominator: 1 });
  assert.deepEqual(normalizeFrequency(1, 30), { numerator: 1, denominator: 30 });
});

test('toggling cycles manual -> skip -> no -> manual', () => {
  assert.equal(nextToggleValue(ENTRY.UNKNOWN), ENTRY.YES_MANUAL);
  assert.equal(nextToggleValue(ENTRY.YES_AUTO), ENTRY.YES_MANUAL);
  assert.equal(nextToggleValue(ENTRY.YES_MANUAL), ENTRY.SKIP);
  assert.equal(nextToggleValue(ENTRY.SKIP), ENTRY.NO);
  assert.equal(nextToggleValue(ENTRY.NO), ENTRY.YES_MANUAL);
});

test('buildIntervals covers monthly windows', () => {
  const entries = [
    { day: dayAt(2026, 3, 31), value: ENTRY.YES_MANUAL },
    { day: dayAt(2026, 3, 1), value: ENTRY.YES_MANUAL },
  ];
  entries.sort((left, right) => right.day - left.day);
  const intervals = buildIntervals({ numerator: 1, denominator: 30 }, entries);
  assert.equal(intervals.length, 2);
  // A window that begins on the last day of a month spans into the next one.
  assert.equal(intervals[0].begin, dayAt(2026, 3, 31));
  assert.equal(intervals[0].end, dayAt(2026, 4, 29));
});
