/**
 * Loop Habit Tracker's habit engine, ported from `uhabits-core` (Kotlin) to plain
 * JavaScript. Every rule here mirrors a specific function of the original:
 *
 *   - `computeScore`  <- models/Score.kt (Score.compute)
 *   - `buildIntervals`, `snapIntervalsTogether`, `buildComputed`
 *                     <- models/EntryList.kt (recomputeFrom and companions)
 *   - `computeScores` <- models/ScoreList.kt (ScoreList.recompute)
 *   - `buildStreaks`  <- models/StreakList.kt (StreakList.recompute)
 *
 * A day is an integer count of days since 1970-01-01 UTC, so month and weekday
 * arithmetic needs no time-zone logic and "the same day" is one number.
 *
 * @module dsh-loop-habits/engine
 */

/** Values stored on one day of a habit, identical to Entry.kt's constants. */
export const ENTRY = Object.freeze({
  /** No data: the day is outside every repetition interval. */
  UNKNOWN: -1,
  /** The user did not perform the habit on a day they were expected to. */
  NO: 0,
  /** Not performed, but not expected either (inside a repetition interval). */
  YES_AUTO: 1,
  /** The user performed the habit. */
  YES_MANUAL: 2,
  /** The day does not apply (skipped on purpose). */
  SKIP: 3,
});

export const DAY_MS = 86400000;

/** Values a habit may store explicitly; YES_AUTO and UNKNOWN are always derived. */
export const STORED_VALUES = Object.freeze([ENTRY.NO, ENTRY.YES_MANUAL, ENTRY.SKIP]);

/** Inclusive range helpers. */
export function dayAt(year, month, date) {
  return Math.round(Date.UTC(year, month - 1, date) / DAY_MS);
}

/** Integer day of a local wall-clock date; the panel and the host both live here. */
export function dayOfDate(date) {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

/** `"2026-12-12"` -> day number, or null when the text is not a real calendar date. */
export function parseDayKey(text) {
  if (typeof text !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const day = dayAt(year, month, date);
  const check = new Date(day * DAY_MS);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date) {
    return null;
  }
  return day;
}

/** Day number -> `"2026-12-12"`. */
export function formatDay(day) {
  const date = new Date(day * DAY_MS);
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dateOfMonth = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${dateOfMonth}`;
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(day) {
  return new Date(day * DAY_MS).getUTCDay();
}

export function dayOfMonth(day) {
  return new Date(day * DAY_MS).getUTCDate();
}

/** Number of days in the month that contains `day`. */
export function monthLength(day) {
  const date = new Date(day * DAY_MS);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
}

/** Start of the week that contains `day`, using `firstWeekday` (1 = Monday … 7 = Sunday). */
export function startOfWeek(day, firstWeekday) {
  const weekday = weekdayOf(day);
  // weekdayOf: 0 = Sunday. `firstWeekday` uses ISO numbering.
  const isoWeekday = weekday === 0 ? 7 : weekday;
  return day - ((isoWeekday - firstWeekday + 7) % 7);
}

/** Start of the month that contains `day`. */
export function startOfMonth(day) {
  const date = new Date(day * DAY_MS);
  return dayAt(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

/**
 * A habit's repetition schedule: `numerator` repetitions every `denominator`
 * days. `Frequency(3, 7)` is "3 times per week"; `Frequency(1, 1)` is daily.
 */
export function normalizeFrequency(numerator, denominator) {
  let num = Number.isFinite(numerator) ? Math.trunc(numerator) : 1;
  let den = Number.isFinite(denominator) ? Math.trunc(denominator) : 1;
  num = Math.min(31, Math.max(1, num));
  den = Math.min(31, Math.max(1, den));
  if (num > den) num = den;
  if (num === den) return { numerator: 1, denominator: 1 };
  return { numerator: num, denominator: den };
}

/** Convenience wrapper for a stored frequency object. */
export function frequencyOf(frequency) {
  const value = frequency !== null && typeof frequency === 'object' ? frequency : {};
  return normalizeFrequency(value.numerator, value.denominator);
}

/**
 * Score.compute: one day's score from the previous day's score and today's
 * completion ratio (0..1). `frequency` is repetitions per day.
 */
export function computeScore(frequency, previousScore, checkmarkValue) {
  const multiplier = Math.pow(0.5, Math.sqrt(frequency) / 13);
  return previousScore * multiplier + checkmarkValue * (1 - multiplier);
}

/** Entry.nextToggleValue with skip enabled and question marks disabled. */
export function nextToggleValue(value) {
  switch (value) {
    case ENTRY.YES_AUTO:
      return ENTRY.YES_MANUAL;
    case ENTRY.YES_MANUAL:
      return ENTRY.SKIP;
    case ENTRY.SKIP:
      return ENTRY.NO;
    case ENTRY.NO:
      return ENTRY.YES_MANUAL;
    case ENTRY.UNKNOWN:
      return ENTRY.YES_MANUAL;
    default:
      return ENTRY.YES_MANUAL;
  }
}

/**
 * EntryList.buildIntervals: the `[begin, end]` window that each group of
 * `numerator` consecutive manual checkmarks covers, newest window first.
 */
export function buildIntervals(frequency, entries) {
  const filtered = entries.filter((entry) => entry.value === ENTRY.YES_MANUAL);
  const num = frequency.numerator;
  const den = frequency.denominator;
  const intervals = [];
  for (let i = num - 1; i < filtered.length; i += 1) {
    const begin = filtered[i].day;
    const center = filtered[i - num + 1].day;
    let size = den;
    if (den === 30 || den === 31) {
      size = dayOfMonth(begin) === monthLength(begin) ? monthLength(begin + 1) : monthLength(begin);
    }
    if (center - begin < size) {
      intervals.push({ begin, center, end: begin + size - 1 });
    }
  }
  return intervals;
}

/**
 * EntryList.snapIntervalsTogether: slide each older window backwards so gaps
 * disappear and streaks are maximised. Mutates `intervals` in place.
 */
export function snapIntervalsTogether(intervals) {
  for (let i = 1; i < intervals.length; i += 1) {
    const current = intervals[i];
    const next = intervals[i - 1];
    const gapNextToCurrent = current.end - next.begin;
    const gapCenterToEnd = current.end - current.center;
    if (gapNextToCurrent >= 0) {
      const shift = Math.min(gapCenterToEnd, gapNextToCurrent + 1);
      intervals[i] = {
        begin: current.begin - shift,
        center: current.center,
        end: current.end - shift,
      };
    }
  }
  return intervals;
}

/**
 * EntryList.buildEntriesFromInterval: paint AUTO days over every window, then
 * copy the user's explicit values over them using the original precedence rule.
 */
export function buildEntriesFromInterval(originalEntries, intervals) {
  const result = new Map();
  if (originalEntries.length === 0) return result;

  let from = originalEntries[0].day;
  let to = originalEntries[0].day;
  for (const entry of originalEntries) {
    if (entry.day < from) from = entry.day;
    if (entry.day > to) to = entry.day;
  }
  for (const interval of intervals) {
    if (interval.begin < from) from = interval.begin;
    if (interval.end > to) to = interval.end;
  }

  for (let day = from; day <= to; day += 1) result.set(day, ENTRY.UNKNOWN);
  for (const interval of intervals) {
    for (let day = interval.begin; day <= interval.end; day += 1) result.set(day, ENTRY.YES_AUTO);
  }
  for (const entry of originalEntries) {
    const existing = result.get(entry.day);
    const value =
      existing === ENTRY.UNKNOWN || entry.value === ENTRY.SKIP || entry.value === ENTRY.YES_MANUAL
        ? entry.value
        : ENTRY.YES_AUTO;
    result.set(entry.day, value);
  }

  // Keep only days that carry information; the gaps stay implicit (UNKNOWN).
  for (const [day, value] of result) {
    if (value === ENTRY.UNKNOWN) result.delete(day);
  }
  return result;
}

/**
 * Full boolean-habit computation: `entries` is `Map<day, storedValue>`.
 * Returns the computed value of every informative day.
 */
export function computeEntries(frequency, entries) {
  const original = [];
  for (const [day, value] of entries) original.push({ day, value });
  original.sort((left, right) => right.day - left.day);
  if (original.length === 0) return new Map();
  const intervals = buildIntervals(frequency, original);
  snapIntervalsTogether(intervals);
  return buildEntriesFromInterval(original, intervals);
}

/**
 * ScoreList.recompute: fold the score from the oldest informative day up to
 * `today + 30` (the original's window) so the score at `today` matches Loop.
 */
export function computeScores(frequency, from, to, valueOf) {
  const scores = new Map();
  const freq = frequency.numerator / frequency.denominator;
  let numerator = frequency.numerator;
  let denominator = frequency.denominator;

  // Smooth irregular non-daily schedules exactly as the original does.
  if (freq < 1) {
    numerator *= 2;
    denominator *= 2;
  }

  const window = [];
  let rollingSum = 0;
  let previousValue = 0;

  for (let day = from; day <= to; day += 1) {
    const value = valueOf(day);
    if (value !== ENTRY.SKIP) {
      window.push(value);
      if (window.length > denominator) {
        const oldest = window.shift();
        if (oldest === ENTRY.YES_MANUAL) rollingSum -= 1;
      }
      if (value === ENTRY.YES_MANUAL) rollingSum += 1;
      const percentageCompleted = Math.min(1, rollingSum / numerator);
      previousValue = computeScore(freq, previousValue, percentageCompleted);
    }
    scores.set(day, previousValue);
  }
  return scores;
}

/**
 * StreakList.recompute: consecutive completed days, newest run first.
 * Only days up to and including `today` count.
 */
export function buildStreaks(completed, from, to, today) {
  const dates = [];
  for (let day = to; day >= from; day -= 1) {
    if (day <= today && completed.get(day) === true) dates.push(day);
  }
  const streaks = [];
  if (dates.length === 0) return streaks;
  let begin = dates[0];
  let end = dates[0];
  for (let i = 1; i < dates.length; i += 1) {
    const current = dates[i];
    if (current === begin - 1) {
      begin = current;
    } else {
      streaks.push({ start: begin, end, length: end - begin + 1 });
      begin = current;
      end = current;
    }
  }
  streaks.push({ start: begin, end, length: end - begin + 1 });
  return streaks;
}

/**
 * StreakList.getBest: keep the longest `limit` runs, then return them newest
 * first, exactly like the original (a tie on length prefers the newer run).
 */
export function bestStreaks(streaks, limit = 10) {
  const selected = streaks
    .slice()
    .sort((left, right) => right.length - left.length || right.end - left.end)
    .slice(0, Math.max(0, limit));
  selected.sort((left, right) => right.end - left.end);
  return selected;
}

/** The run that reaches today, or yesterday while today is still open. */
export function currentStreak(streaks, today) {
  for (const streak of streaks) {
    if (streak.end === today || streak.end === today - 1) return streak.length;
  }
  return 0;
}

/**
 * Compute every derived value of one habit.
 *
 * @param {{frequency: {numerator: number, denominator: number}}} habit
 * @param {Map<number, number>} entries stored explicit entries
 * @param {number} today day number of "today" in the user's time zone
 */
export function computeHabit(habit, entries, today) {
  const frequency = frequencyOf(habit.frequency);
  const computed = computeEntries(frequency, entries);

  const completed = new Map();
  for (const [day, value] of computed) {
    completed.set(day, value !== ENTRY.NO && value !== ENTRY.UNKNOWN);
  }

  let from = null;
  for (const day of computed.keys()) {
    if (from === null || day < from) from = day;
  }
  if (from === null) from = today;
  const to = today + 30;
  if (from > to) from = to;

  const scores = computeScores(frequency, from, to, (day) =>
    computed.has(day) ? computed.get(day) : ENTRY.UNKNOWN
  );

  const streaks = buildStreaks(completed, from, to, today);

  let totalCheckmarks = 0;
  for (const value of entries.values()) {
    if (value === ENTRY.YES_MANUAL) totalCheckmarks += 1;
  }

  return {
    frequency,
    computed,
    completed,
    scores,
    streaks,
    today,
    score: scores.has(today) ? scores.get(today) : 0,
    scoreAt: (day) => (scores.has(day) ? scores.get(day) : 0),
    currentStreak: currentStreak(streaks, today),
    bestStreaks: bestStreaks(streaks, 10),
    totalCheckmarks,
  };
}

/** Value of one day, defaulting to UNKNOWN like `EntryList.get`. */
export function valueOn(result, day) {
  return result.computed.has(day) ? result.computed.get(day) : ENTRY.UNKNOWN;
}

/** Whether one day counts as completed, defaulting to false. */
export function completedOn(result, day) {
  return result.completed.get(day) === true;
}
