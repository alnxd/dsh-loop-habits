/**
 * Host half of the Loop Habit Tracker bundle.
 *
 * Loop Habit Tracker is an Android app whose engine lives in `uhabits-core`
 * (Kotlin). This plugin brings that engine to DSH: `engine.js` is a faithful
 * port of it, and this file owns the only persistent copy of the habits
 * (`<DSH_HOME>/loop-habits/state.json`), the HTTP routes the browser panel
 * calls, and the Agent tools that read and change the same store.
 *
 * Routes (all exact, so they sit outside the host's `/api` fence):
 *
 *   GET  /dsh-loop-habits/state   -> { ok, snapshot }
 *   GET  /dsh-loop-habits/habit   -> { ok, detail }   (?id=<habit id>)
 *   POST /dsh-loop-habits/action  -> { ok, snapshot }  body: { action, ... }
 *
 * The panel and the tools share one store, so a check-in made in chat shows up
 * in the panel the next time it reads.
 *
 * @module dsh-loop-habits
 */

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import {
  ENTRY,
  STORED_VALUES,
  bestStreaks,
  computeHabit,
  completedOn,
  dayOfDate,
  formatDay,
  nextToggleValue,
  normalizeFrequency,
  parseDayKey,
  startOfWeek,
  valueOn,
} from './engine.js';

const ROUTE_STATE = '/dsh-loop-habits/state';
const ROUTE_ACTION = '/dsh-loop-habits/action';
const ROUTE_HABIT = '/dsh-loop-habits/habit';

const MAX_BODY_BYTES = 512 * 1024;
const MAX_HABITS = 200;
const MAX_NAME = 80;
const MAX_QUESTION = 200;
const MAX_ID = 64;
const MAX_ENTRIES_PER_HABIT = 6000;
const MAX_COLOR = 19;
const STATE_VERSION = 1;

/** Defaults for the panel's own switches; a stored state may override them. */
const DEFAULT_SETTINGS = Object.freeze({ sidebarBadge: true, badgeAnimation: true });

/** Panel window: how many recent days the detailed views cover. */
const DETAIL_DAYS = 182;
const SCORE_DAYS = 91;
const HISTORY_WEEKS = 12;

/* ------------------------------------------------------------------ *
 * Storage
 * ------------------------------------------------------------------ */

/** Resolve the DSH home the same way the harness does: `DSH_HOME`, else `~/.dsh`. */
function dshHome() {
  const configured = process.env.DSH_HOME;
  const raw = typeof configured === 'string' && configured.trim().length > 0
    ? configured.trim()
    : join(homedir(), '.dsh');
  if (raw === '~') return homedir();
  if (raw.startsWith('~/') || raw.startsWith('\\')) return join(homedir(), raw.slice(2));
  if (raw.startsWith('~\\')) return join(homedir(), raw.slice(2));
  return resolve(raw);
}

/** The single state file this plugin writes. */
function stateFile() {
  return join(dshHome(), 'loop-habits', 'state.json');
}

function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, limit);
}

function cleanId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID ? value : '';
}

function cleanColor(value, fallback = 8) {
  const index = Number(value);
  return Number.isInteger(index) && index >= 0 && index <= MAX_COLOR ? index : fallback;
}

/** Keep only the shape this plugin understands; drop everything else. */
export function sanitizeState(raw) {
  const clean = { version: STATE_VERSION, habits: [], entries: {}, settings: { ...DEFAULT_SETTINGS } };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return clean;

  const ids = new Set();
  if (Array.isArray(raw.habits)) {
    for (const item of raw.habits) {
      if (clean.habits.length >= MAX_HABITS) break;
      if (item === null || typeof item !== 'object') continue;
      const id = cleanId(item.id);
      const name = cleanText(item.name, MAX_NAME);
      if (id.length === 0 || name.length === 0 || ids.has(id)) continue;
      ids.add(id);
      const frequency = normalizeFrequency(
        item.frequency !== null && typeof item.frequency === 'object' ? item.frequency.numerator : 1,
        item.frequency !== null && typeof item.frequency === 'object' ? item.frequency.denominator : 1
      );
      clean.habits.push({
        id,
        name,
        question: cleanText(item.question, MAX_QUESTION),
        color: cleanColor(item.color),
        frequency,
        createdAt: Number.isFinite(item.createdAt) ? Math.trunc(item.createdAt) : Date.now(),
        position: Number.isFinite(item.position) ? Math.trunc(item.position) : clean.habits.length,
        archived: item.archived === true,
      });
    }
  }

  const source = raw.entries !== null && typeof raw.entries === 'object' && !Array.isArray(raw.entries)
    ? raw.entries
    : {};
  for (const [habitId, days] of Object.entries(source)) {
    if (!ids.has(habitId)) continue;
    if (days === null || typeof days !== 'object' || Array.isArray(days)) continue;
    const kept = {};
    const keys = Object.keys(days).filter((key) => parseDayKey(key) !== null).sort();
    for (const key of keys.slice(-MAX_ENTRIES_PER_HABIT)) {
      const value = Number(days[key]);
      if (STORED_VALUES.includes(value)) kept[key] = value;
    }
    if (Object.keys(kept).length > 0) clean.entries[habitId] = kept;
  }

  if (raw.settings !== null && typeof raw.settings === 'object' && !Array.isArray(raw.settings)) {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (typeof raw.settings[key] === 'boolean') clean.settings[key] = raw.settings[key];
    }
  }

  return clean;
}

/** Read the state file, tolerating a first run and a corrupt file alike. */
async function readState() {
  let text;
  try {
    text = await readFile(stateFile(), 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return sanitizeState(null);
    throw error;
  }
  try {
    return sanitizeState(JSON.parse(text));
  } catch {
    // A corrupt file must not lock the user out of the panel; the next save rewrites it.
    return sanitizeState(null);
  }
}

/** Writes are serialized and land through a rename, so a reader never sees half a file. */
let writeChain = Promise.resolve();
function writeState(state) {
  const run = async () => {
    const file = stateFile();
    await mkdir(dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    await rename(temporary, file);
  };
  writeChain = writeChain.then(run, run);
  return writeChain;
}

/** Mutate the store under one serialized read-modify-write. */
let mutationChain = Promise.resolve();
function mutate(mutator) {
  const run = async () => {
    const state = await readState();
    const result = mutator(state);
    await writeState(state);
    return result;
  };
  const next = mutationChain.then(run, run);
  mutationChain = next.catch(() => undefined);
  return next;
}

/* ------------------------------------------------------------------ *
 * Derived values
 * ------------------------------------------------------------------ */

function entriesOf(state, habitId) {
  const source = state.entries[habitId];
  const entries = new Map();
  if (source === null || typeof source !== 'object') return entries;
  for (const [key, value] of Object.entries(source)) {
    const day = parseDayKey(key);
    if (day !== null) entries.set(day, value);
  }
  return entries;
}

function sortHabits(habits) {
  return habits.slice().sort(
    (left, right) => left.position - right.position || left.createdAt - right.createdAt
  );
}

function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Everything the panel needs to draw the habit list. */
export function buildSnapshot(state, today = dayOfDate(new Date())) {
  const habits = [];
  let doneToday = 0;
  for (const habit of sortHabits(state.habits)) {
    const result = computeHabit(habit, entriesOf(state, habit.id), today);
    const todayValue = valueOn(result, today);
    if (todayValue === ENTRY.YES_MANUAL) doneToday += 1;
    const week = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const day = today - offset;
      week.push({
        day: formatDay(day),
        value: valueOn(result, day),
        completed: completedOn(result, day),
      });
    }
    habits.push({
      id: habit.id,
      name: habit.name,
      question: habit.question,
      color: habit.color,
      frequency: result.frequency,
      archived: habit.archived,
      position: habit.position,
      score: round(result.score),
      currentStreak: result.currentStreak,
      totalCheckmarks: result.totalCheckmarks,
      todayValue,
      week,
    });
  }
  return {
    version: STATE_VERSION,
    today: formatDay(today),
    habits,
    doneToday,
    activeCount: habits.filter((habit) => !habit.archived).length,
    settings: { ...DEFAULT_SETTINGS, ...(state.settings ?? {}) },
  };
}

/** Everything the detail view needs: charts, calendar, streaks. */
export function buildDetail(state, habitId, today = dayOfDate(new Date())) {
  const habit = state.habits.find((candidate) => candidate.id === habitId);
  if (habit === undefined) return null;
  const entries = entriesOf(state, habit.id);
  const result = computeHabit(habit, entries, today);

  const cells = [];
  for (let offset = DETAIL_DAYS - 1; offset >= 0; offset -= 1) {
    const day = today - offset;
    cells.push({
      day: formatDay(day),
      value: valueOn(result, day),
      completed: completedOn(result, day),
    });
  }

  const scores = [];
  for (let offset = SCORE_DAYS - 1; offset >= 0; offset -= 1) {
    const day = today - offset;
    scores.push({ day: formatDay(day), score: round(result.scoreAt(day)) });
  }

  // History bars: manual check-ins per week, newest week last.
  const weeks = [];
  const currentWeekStart = startOfWeek(today, 1);
  for (let index = HISTORY_WEEKS - 1; index >= 0; index -= 1) {
    const start = currentWeekStart - index * 7;
    let count = 0;
    for (let day = start; day <= start + 6 && day <= today; day += 1) {
      if (entries.get(day) === ENTRY.YES_MANUAL) count += 1;
    }
    weeks.push({ day: formatDay(start), count });
  }

  const score = result.score;
  return {
    id: habit.id,
    name: habit.name,
    question: habit.question,
    color: habit.color,
    frequency: result.frequency,
    archived: habit.archived,
    createdAt: habit.createdAt,
    score: round(score),
    scorePreviousMonth: round(score - result.scoreAt(today - 30)),
    scorePreviousYear: round(score - result.scoreAt(today - 365)),
    currentStreak: result.currentStreak,
    totalCheckmarks: result.totalCheckmarks,
    bestStreaks: bestStreaks(result.streaks, 5).map((streak) => ({
      start: formatDay(streak.start),
      end: formatDay(streak.end),
      length: streak.length,
    })),
    cells,
    scores,
    weeks,
  };
}

/* ------------------------------------------------------------------ *
 * Actions
 * ------------------------------------------------------------------ */

class ActionError extends Error {}

const DAY_VALUES = new Map([
  ['yes', ENTRY.YES_MANUAL],
  ['no', ENTRY.NO],
  ['skip', ENTRY.SKIP],
]);

function newHabitId() {
  return `h_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

/** Resolve a habit by exact id, exact name, or a unique case-insensitive name. */
function resolveHabit(state, reference) {
  const text = cleanText(reference, MAX_ID);
  if (text.length === 0) throw new ActionError('缺少习惯名称或 id');
  const byId = state.habits.find((habit) => habit.id === text);
  if (byId !== undefined) return byId;
  const exact = state.habits.filter((habit) => habit.name === text);
  if (exact.length === 1) return exact[0];
  const loose = state.habits.filter((habit) => habit.name.toLowerCase() === text.toLowerCase());
  if (loose.length === 1) return loose[0];
  const prefix = state.habits.filter((habit) => habit.name.toLowerCase().startsWith(text.toLowerCase()));
  if (prefix.length === 1) return prefix[0];
  throw new ActionError(`没有找到习惯「${text}」`);
}

/** Exported for tests: one action against an in-memory state, no I/O. */
export function applyAction(state, payload, today) {
  const action = cleanText(payload.action, 32);
  switch (action) {
    case 'create': {
      // Count every stored habit, not just active ones: sanitizeState keeps at
      // most MAX_HABITS rows, so a 201st write would be silently dropped on the
      // next read together with its check-ins.
      if (state.habits.length >= MAX_HABITS) {
        throw new ActionError('习惯数量已达上限');
      }
      const name = cleanText(payload.name, MAX_NAME);
      if (name.length === 0) throw new ActionError('习惯名称不能为空');
      const frequency = normalizeFrequency(
        payload.frequency !== null && typeof payload.frequency === 'object' ? payload.frequency.numerator : 1,
        payload.frequency !== null && typeof payload.frequency === 'object' ? payload.frequency.denominator : 1
      );
      const habit = {
        id: newHabitId(),
        name,
        question: cleanText(payload.question, MAX_QUESTION),
        color: cleanColor(payload.color),
        frequency,
        createdAt: Date.now(),
        position: state.habits.length,
        archived: false,
      };
      state.habits.push(habit);
      return { habitId: habit.id };
    }
    case 'update': {
      const habit = resolveHabit(state, payload.id);
      if (payload.name !== undefined) {
        const name = cleanText(payload.name, MAX_NAME);
        if (name.length === 0) throw new ActionError('习惯名称不能为空');
        habit.name = name;
      }
      if (payload.question !== undefined) habit.question = cleanText(payload.question, MAX_QUESTION);
      if (payload.color !== undefined) habit.color = cleanColor(payload.color, habit.color);
      if (payload.frequency !== undefined && payload.frequency !== null && typeof payload.frequency === 'object') {
        habit.frequency = normalizeFrequency(payload.frequency.numerator, payload.frequency.denominator);
      }
      if (payload.archived !== undefined) habit.archived = payload.archived === true;
      return {
        habitId: habit.id,
        habit: {
          name: habit.name,
          question: habit.question,
          frequency: habit.frequency,
          archived: habit.archived,
        },
      };
    }
    case 'delete': {
      const habit = resolveHabit(state, payload.id);
      state.habits = state.habits.filter((candidate) => candidate.id !== habit.id);
      delete state.entries[habit.id];
      return { habitId: habit.id };
    }
    case 'toggle': {
      const habit = resolveHabit(state, payload.id);
      const day = payload.day === undefined
        ? today
        : parseDayKey(cleanText(payload.day, 10));
      if (day === null) throw new ActionError('日期格式应为 YYYY-MM-DD');
      if (day > today) throw new ActionError('不能给未来的日期打卡');
      if (day < today - MAX_ENTRIES_PER_HABIT) throw new ActionError('日期太久远');
      const key = formatDay(day);
      const entries = entriesOf(state, habit.id);
      let value;
      if (payload.value === undefined || payload.value === 'cycle') {
        const computed = computeHabit(habit, entries, today);
        value = nextToggleValue(valueOn(computed, day));
      } else {
        value = DAY_VALUES.get(cleanText(payload.value, 8));
        if (value === undefined) throw new ActionError('value 只能是 yes / no / skip / cycle');
      }
      const next = { ...(state.entries[habit.id] ?? {}) };
      next[key] = value;
      state.entries[habit.id] = next;
      return { habitId: habit.id, day: key, value };
    }
    case 'settings': {
      const settings = state.settings ?? (state.settings = { ...DEFAULT_SETTINGS });
      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (payload[key] !== undefined) settings[key] = payload[key] === true;
      }
      return { settings: { ...settings } };
    }
    default:
      throw new ActionError(`未知操作：${action || '(空)'}`);
  }
}

/* ------------------------------------------------------------------ *
 * Tools
 * ------------------------------------------------------------------ */

const FREQUENCY_PRESETS = new Map([
  ['daily', { numerator: 1, denominator: 1 }],
  ['每天', { numerator: 1, denominator: 1 }],
  ['weekly', { numerator: 1, denominator: 7 }],
  ['每周', { numerator: 1, denominator: 7 }],
]);

/** Parse "daily", "3/week", "weekly", "2 times per week", "每周3次", "1/30" or {numerator, denominator}. */
export function parseFrequencyInput(value) {
  if (value === undefined || value === null || value === '') return { numerator: 1, denominator: 1 };
  if (typeof value === 'object') return normalizeFrequency(value.numerator ?? value.times, value.denominator ?? value.days);
  const text = cleanText(value, 40).toLowerCase();
  const preset = FREQUENCY_PRESETS.get(text);
  if (preset !== undefined) return preset;
  const ratio = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
  if (ratio !== null) return normalizeFrequency(Number(ratio[1]), Number(ratio[2]));
  const everyNDays = /^每\s*(\d+)\s*天\s*(\d+)\s*次$/.exec(text);
  if (everyNDays !== null) return normalizeFrequency(Number(everyNDays[2]), Number(everyNDays[1]));
  const perWeek = /^(?:每(?:周|星期)|(\d+)\s*(?:x|times?|次)?)\s*(?:\/|per|a|each)?\s*(?:week|周|星期)$/.exec(text);
  if (perWeek !== null) {
    const count = perWeek[1] === undefined ? 1 : Number(perWeek[1]);
    return normalizeFrequency(count, 7);
  }
  const bare = /^(\d+)\s*(?:x|times?|次)?$/.exec(text);
  if (bare !== null) return normalizeFrequency(Number(bare[1]), 7);
  return { numerator: 1, denominator: 1 };
}

function frequencyText(frequency) {
  const { numerator, denominator } = frequency;
  if (numerator === 1 && denominator === 1) return 'daily';
  if (denominator === 7) return `${numerator}x per week`;
  if (denominator === 30) return `${numerator}x per month`;
  return `${numerator} every ${denominator} days`;
}

function signedPercent(value) {
  const percent = Math.round(value * 100);
  return `${percent >= 0 ? '+' : ''}${percent}%`;
}

function recentGlyphs(recent) {
  return recent
    .map((cell) => (cell.value === 'yes' ? 'Y' : cell.value === 'no' ? 'N' : cell.value === 'skip' ? 'S' : '-'))
    .join('');
}

/**
 * Register one tool. The definition is written directly (parameters is a full
 * JSON Schema) so the plugin does not depend on a DSH package at load time.
 */
function toolDefinition(definition) {
  return {
    name: definition.name,
    description: definition.description,
    parameters: {
      type: 'object',
      properties: definition.parameters,
      required: definition.required ?? [],
      additionalProperties: false,
    },
    output: definition.output,
    execute: definition.execute,
  };
}

function textResult(text) {
  return [{ type: 'text', text }];
}

function registerTools(ctx) {
  ctx.inject(['tools'], (toolCtx) => {
    const today = () => dayOfDate(new Date());

    toolCtx.effect(() => toolCtx.tools.register(toolDefinition({
      name: 'habit_list',
      description:
        'List Loop habits with their score, current streak and whether today is done. Use it before changing a habit so the habit name is exact.',
      parameters: {
        includeArchived: {
          type: 'boolean',
          description: 'Also list archived habits. Defaults to false.',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            count: { type: 'number' },
            empty: { type: 'boolean' },
            habits: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  question: { type: 'string' },
                  score: { type: 'number' },
                  scorePercent: { type: 'number' },
                  currentStreak: { type: 'number' },
                  totalCheckmarks: { type: 'number' },
                  frequency: { type: 'string' },
                  todayDone: { type: 'boolean' },
                  archived: { type: 'boolean' },
                },
              },
            },
          },
        },
        render(_args, value) {
          if (value.empty) return textResult('No habits yet. Create one with habit_create.');
          const lines = [`${value.count} habit(s):`];
          for (const habit of value.habits) {
            lines.push(
              `- ${habit.name} | id ${habit.id} | score ${habit.scorePercent}% | streak ${habit.currentStreak}d | ` +
                `${habit.frequency} | today ${habit.todayDone ? 'done' : 'not done'}${habit.archived ? ' | archived' : ''}`
            );
          }
          return textResult(lines.join('\n'));
        },
      },
      async execute(args) {
        const state = await readState();
        const snapshot = buildSnapshot(state, today());
        const habits = snapshot.habits.filter(
          (habit) => args.includeArchived === true || !habit.archived
        );
        return {
          count: habits.length,
          empty: habits.length === 0,
          habits: habits.map((habit) => ({
            id: habit.id,
            name: habit.name,
            question: habit.question,
            score: habit.score,
            scorePercent: Math.round(habit.score * 100),
            currentStreak: habit.currentStreak,
            totalCheckmarks: habit.totalCheckmarks,
            frequency: frequencyText(habit.frequency),
            todayDone: habit.todayValue === ENTRY.YES_MANUAL,
            archived: habit.archived,
          })),
        };
      },
    })), 'loop-habits: habit_list');

    toolCtx.effect(() => toolCtx.tools.register(toolDefinition({
      name: 'habit_create',
      description:
        'Create a Loop habit. Its score and streak start empty; check in with habit_checkin.',
      parameters: {
        name: { type: 'string', description: 'Habit name, such as "Read for 20 minutes".' },
        question: {
          type: 'string',
          description: 'Optional prompt shown on the habit, such as "Did you read today?".',
        },
        frequency: {
          type: 'string',
          description:
            'Schedule: "daily" (default), "3/week", "weekly", or "N/M" for N times every M days.',
        },
        color: {
          type: 'number',
          description: 'Palette index 0-19 (0 red, 8 teal, 11 blue, 13 purple, 15 pink). Defaults to teal.',
        },
      },
      required: ['name'],
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            question: { type: 'string' },
            frequency: { type: 'string' },
          },
        },
        render(_args, value) {
          return textResult(`Created habit "${value.name}" (${value.frequency}).`);
        },
      },
      async execute(args) {
        const name = cleanText(args.name, MAX_NAME);
        const frequency = parseFrequencyInput(args.frequency);
        const payload = {
          action: 'create',
          name,
          question: cleanText(args.question, MAX_QUESTION),
          color: cleanColor(args.color),
          frequency,
        };
        const outcome = await mutate((state) => applyAction(state, payload, today()));
        return {
          id: outcome.habitId,
          name,
          question: payload.question,
          frequency: frequencyText(frequency),
        };
      },
    })), 'loop-habits: habit_create');

    toolCtx.effect(() => toolCtx.tools.register(toolDefinition({
      name: 'habit_checkin',
      description:
        'Record one day of a habit. Without day it records today; without value it cycles manual -> skip -> no -> manual.',
      parameters: {
        habit: { type: 'string', description: 'Habit name or id.' },
        day: {
          type: 'string',
          description: 'Date as YYYY-MM-DD. Defaults to today; future dates are refused.',
        },
        value: {
          type: 'string',
          enum: ['yes', 'no', 'skip', 'cycle'],
          description: 'What to record. Defaults to cycle.',
        },
      },
      required: ['habit'],
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            habit: { type: 'string' },
            day: { type: 'string' },
            recorded: { type: 'string' },
            score: { type: 'number' },
            scorePercent: { type: 'number' },
            currentStreak: { type: 'number' },
          },
        },
        render(_args, value) {
          return textResult(
            `${value.habit} on ${value.day}: ${value.recorded}. Score ${value.scorePercent}%, streak ${value.currentStreak}d.`
          );
        },
      },
      async execute(args) {
        const reference = cleanText(args.habit, MAX_NAME);
        const day = args.day === undefined ? undefined : cleanText(args.day, 10);
        const value = args.value === undefined ? 'cycle' : cleanText(args.value, 8);
        if (!DAY_VALUES.has(value) && value !== 'cycle') {
          throw new Error('value must be yes, no, skip or cycle');
        }
        const outcome = await mutate((state) =>
          applyAction(state, { action: 'toggle', id: reference, day, value }, today())
        );
        const state = await readState();
        const snapshot = buildSnapshot(state, today());
        const habit = snapshot.habits.find((candidate) => candidate.id === outcome.habitId);
        return {
          habit: habit === undefined ? reference : habit.name,
          day: outcome.day,
          recorded: outcome.value === ENTRY.YES_MANUAL ? 'done' : outcome.value === ENTRY.NO ? 'missed' : 'skipped',
          score: habit === undefined ? 0 : habit.score,
          scorePercent: habit === undefined ? 0 : Math.round(habit.score * 100),
          currentStreak: habit === undefined ? 0 : habit.currentStreak,
        };
      },
    })), 'loop-habits: habit_checkin');

    toolCtx.effect(() => toolCtx.tools.register(toolDefinition({
      name: 'habit_update',
      description: 'Rename a habit, change its question, schedule, colour, or archive it.',
      parameters: {
        habit: { type: 'string', description: 'Habit name or id.' },
        name: { type: 'string', description: 'New name.' },
        question: { type: 'string', description: 'New question; an empty string clears it.' },
        frequency: {
          type: 'string',
          description: 'New schedule: "daily", "3/week", "weekly", or "N/M".',
        },
        color: { type: 'number', description: 'Palette index 0-19.' },
        archived: { type: 'boolean', description: 'true hides it from the active list.' },
      },
      required: ['habit'],
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            question: { type: 'string' },
            frequency: { type: 'string' },
            archived: { type: 'boolean' },
          },
        },
        render(_args, value) {
          return textResult(
            `Updated "${value.name}" (${value.frequency}${value.archived ? ', archived' : ''}).`
          );
        },
      },
      async execute(args) {
        const reference = cleanText(args.habit, MAX_NAME);
        const payload = { action: 'update', id: reference };
        if (args.name !== undefined) payload.name = cleanText(args.name, MAX_NAME);
        if (args.question !== undefined) payload.question = cleanText(args.question, MAX_QUESTION);
        if (args.frequency !== undefined) payload.frequency = parseFrequencyInput(args.frequency);
        if (args.color !== undefined) payload.color = cleanColor(args.color);
        if (args.archived !== undefined) payload.archived = args.archived === true;
        const outcome = await mutate((state) => applyAction(state, payload, today()));
        return {
          id: outcome.habitId,
          name: outcome.habit.name,
          question: outcome.habit.question,
          frequency: frequencyText(outcome.habit.frequency),
          archived: outcome.habit.archived,
        };
      },
    })), 'loop-habits: habit_update');

    toolCtx.effect(() => toolCtx.tools.register(toolDefinition({
      name: 'habit_delete',
      description: 'Delete a habit and all of its check-ins. This cannot be undone.',
      parameters: {
        habit: { type: 'string', description: 'Habit name or id.' },
      },
      required: ['habit'],
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
          },
        },
        render(_args, value) {
          return textResult(`Deleted habit "${value.name}".`);
        },
      },
      async execute(args) {
        const reference = cleanText(args.habit, MAX_NAME);
        const state = await readState();
        const habit = resolveHabit(state, reference);
        const name = habit.name;
        await mutate((current) => applyAction(current, { action: 'delete', id: reference }, today()));
        return { id: habit.id, name };
      },
    })), 'loop-habits: habit_delete');

    toolCtx.effect(() => toolCtx.tools.register(toolDefinition({
      name: 'habit_stats',
      description:
        'Read one habit in detail: Loop score, current and best streaks, total check-ins, and the last 14 days.',
      parameters: {
        habit: { type: 'string', description: 'Habit name or id.' },
      },
      required: ['habit'],
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            question: { type: 'string' },
            frequency: { type: 'string' },
            score: { type: 'number' },
            scorePercent: { type: 'number' },
            monthChange: { type: 'number' },
            yearChange: { type: 'number' },
            currentStreak: { type: 'number' },
            totalCheckmarks: { type: 'number' },
            bestStreaks: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  start: { type: 'string' },
                  end: { type: 'string' },
                  length: { type: 'number' },
                },
              },
            },
            recent: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  day: { type: 'string' },
                  value: { type: 'string' },
                },
              },
            },
          },
        },
        render(_args, value) {
          const lines = [`${value.name} — ${value.frequency}`];
          if (value.question.length > 0) lines.push(value.question);
          lines.push(
            `Score ${value.scorePercent}% (month ${signedPercent(value.monthChange / 100)}, year ${signedPercent(value.yearChange / 100)})`
          );
          lines.push(`Current streak ${value.currentStreak}d · total ${value.totalCheckmarks}`);
          if (value.bestStreaks.length > 0) {
            lines.push(
              `Best streaks: ${value.bestStreaks
                .map((streak) => `${streak.length}d (${streak.start} → ${streak.end})`)
                .join(', ')}`
            );
          }
          lines.push(`Last 14 days: ${recentGlyphs(value.recent)} (Y done, N missed, S skipped, - open)`);
          return textResult(lines.join('\n'));
        },
      },
      async execute(args) {
        const reference = cleanText(args.habit, MAX_NAME);
        const state = await readState();
        const habit = resolveHabit(state, reference);
        const detail = buildDetail(state, habit.id, today());
        return {
          id: detail.id,
          name: detail.name,
          question: detail.question,
          frequency: frequencyText(detail.frequency),
          score: detail.score,
          scorePercent: Math.round(detail.score * 100),
          monthChange: Math.round(detail.scorePreviousMonth * 100),
          yearChange: Math.round(detail.scorePreviousYear * 100),
          currentStreak: detail.currentStreak,
          totalCheckmarks: detail.totalCheckmarks,
          bestStreaks: detail.bestStreaks,
          recent: detail.cells.slice(-14).map((cell) => ({
            day: cell.day,
            value: cell.value === ENTRY.YES_MANUAL ? 'yes' : cell.value === ENTRY.NO ? 'no' : cell.value === ENTRY.SKIP ? 'skip' : 'open',
          })),
        };
      },
    })), 'loop-habits: habit_stats');
  });
}

/* ------------------------------------------------------------------ *
 * HTTP
 * ------------------------------------------------------------------ */

/** `[::1]:3080` -> `[::1]`; `127.0.0.1:3080` -> `127.0.0.1`. */
function loopbackAuthority(authority) {
  if (typeof authority !== 'string' || authority.length === 0) return false;
  const lower = authority.toLowerCase();
  const name = lower.startsWith('[') ? lower.slice(0, lower.indexOf(']') + 1) : lower.split(':')[0];
  return name === '127.0.0.1' || name === 'localhost' || name === '[::1]';
}

/**
 * Admission for a route outside the host's `/api` fence.
 *
 * The browser's own cross-site statement is refused; when an Origin is present
 * it must be the exact same origin as the Host, not merely another loopback
 * port (a page served by any other local service is same-site and could
 * otherwise fire a blind POST). An absent Host and Origin is tolerated because
 * the Desktop protocol proxy strips them; a request with one but not the other
 * cannot be matched and is refused.
 */
function admit(request) {
  if (request.headers['sec-fetch-site'] === 'cross-site') return false;
  const host = request.headers.host;
  const origin = request.headers.origin;
  if (host !== undefined && !loopbackAuthority(host)) return false;
  if (typeof origin === 'string' && origin.length > 0) {
    if (host === undefined) return false;
    try {
      if (new URL(origin).host !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function readBody(request) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      rejectPromise(error);
    };
    request.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(new Error('body too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (settled) return;
      settled = true;
      resolvePromise(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', fail);
  });
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  response.end(body);
}

export function handleState(request, response) {
  if (!admit(request)) {
    sendJson(response, 403, { ok: false, error: 'refused' });
    return;
  }
  if (request.method !== 'GET') {
    response.writeHead(405, { allow: 'GET', 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ ok: false, error: 'method not allowed' }));
    return;
  }
  readState()
    .then((state) => sendJson(response, 200, { ok: true, snapshot: buildSnapshot(state) }))
    .catch((error) => sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) }));
}

export function handleHabit(request, response) {
  if (!admit(request)) {
    sendJson(response, 403, { ok: false, error: 'refused' });
    return;
  }
  if (request.method !== 'GET') {
    response.writeHead(405, { allow: 'GET', 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ ok: false, error: 'method not allowed' }));
    return;
  }
  let id = '';
  try {
    id = new URL(request.url, 'http://localhost').searchParams.get('id') ?? '';
  } catch {
    id = '';
  }
  readState()
    .then((state) => {
      const detail = buildDetail(state, id);
      if (detail === null) sendJson(response, 404, { ok: false, error: 'habit not found' });
      else sendJson(response, 200, { ok: true, detail });
    })
    .catch((error) => sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) }));
}

export async function handleAction(request, response) {
  try {
    if (!admit(request)) {
      sendJson(response, 403, { ok: false, error: 'refused' });
      return;
    }
    if (request.method !== 'POST') {
      response.writeHead(405, { allow: 'POST', 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ ok: false, error: 'method not allowed' }));
      return;
    }
    // A JSON content type forces a CORS preflight on cross-origin pages, which
    // this route never answers; a no-cors form/text POST cannot reach the store.
    const contentType = request.headers['content-type'];
    if (typeof contentType !== 'string' || !/^application\/json\b/i.test(contentType)) {
      sendJson(response, 415, { ok: false, error: 'content-type must be application/json' });
      return;
    }
    let payload;
    try {
      payload = JSON.parse(await readBody(request));
    } catch {
      sendJson(response, 400, { ok: false, error: 'invalid body' });
      return;
    }
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      sendJson(response, 400, { ok: false, error: 'invalid body' });
      return;
    }
    const outcome = await mutate((state) => applyAction(state, payload, dayOfDate(new Date())));
    const state = await readState();
    const body = { ok: true, snapshot: buildSnapshot(state) };
    if (outcome.habitId !== undefined) {
      const detail = buildDetail(state, outcome.habitId);
      if (detail !== null) body.detail = detail;
    }
    sendJson(response, 200, body);
  } catch (error) {
    if (error instanceof ActionError) {
      sendJson(response, 400, { ok: false, error: error.message });
      return;
    }
    sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}

export function apply(ctx) {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'exact', path: ROUTE_STATE, handler: handleState }),
      'loop-habits: state route'
    );
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'exact', path: ROUTE_HABIT, handler: handleHabit }),
      'loop-habits: habit route'
    );
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'exact', path: ROUTE_ACTION, handler: handleAction }),
      'loop-habits: action route'
    );
  });

  registerTools(ctx);
}
