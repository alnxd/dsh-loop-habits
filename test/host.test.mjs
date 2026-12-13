/**
 * Host-side tests: state sanitising, actions, derived snapshots and the HTTP
 * contract the panel depends on. Everything runs against a throwaway DSH_HOME.
 *
 * Run: node test/host.test.mjs
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';

import {
  applyAction,
  buildDetail,
  buildSnapshot,
  handleAction,
  handleHabit,
  handleState,
  parseFrequencyInput,
  sanitizeState,
} from '../index.js';
import { ENTRY, dayAt, formatDay } from '../engine.js';

const TODAY = dayAt(2026, 12, 12);

const tempHome = await mkdtemp(join(tmpdir(), 'loop-habits-test-'));
process.env.DSH_HOME = tempHome;

test.after(async () => {
  await rm(tempHome, { recursive: true, force: true });
});

function createState() {
  const state = sanitizeState(null);
  applyAction(state, { action: 'create', name: 'Read', question: 'Did you read today?', color: 11 }, TODAY);
  return state;
}

test('sanitizeState drops unknown habits and unparsable days', () => {
  const state = sanitizeState({
    version: 1,
    habits: [
      { id: 'h_1', name: '  Read   daily  ', color: 99, frequency: { numerator: 3, denominator: 7 } },
      { id: 'h_1', name: 'Duplicate' },
      { id: '', name: 'No id' },
      null,
    ],
    entries: {
      h_1: { '2026-12-12': 2, '2026-12-11': 0, '2026-02-30': 2, '2026-12-10': 9, evil: 2 },
      h_missing: { '2026-12-12': 2 },
    },
  });
  assert.equal(state.habits.length, 1);
  assert.equal(state.habits[0].name, 'Read daily');
  assert.equal(state.habits[0].color, 8);
  assert.deepEqual(state.habits[0].frequency, { numerator: 3, denominator: 7 });
  assert.deepEqual(state.entries.h_1, { '2026-12-11': 0, '2026-12-12': 2 });
  assert.equal(state.entries.h_missing, undefined);
});

test('a created habit starts empty and sorts newest last', () => {
  const state = createState();
  applyAction(state, { action: 'create', name: 'Walk', frequency: { numerator: 3, denominator: 7 } }, TODAY);
  const snapshot = buildSnapshot(state, TODAY);
  assert.equal(snapshot.habits.length, 2);
  assert.equal(snapshot.habits[0].name, 'Read');
  assert.equal(snapshot.habits[1].name, 'Walk');
  assert.deepEqual(snapshot.habits[1].frequency, { numerator: 3, denominator: 7 });
  assert.equal(snapshot.habits[0].score, 0);
  assert.equal(snapshot.habits[0].currentStreak, 0);
  assert.equal(snapshot.doneToday, 0);
  assert.equal(snapshot.today, '2026-12-12');
  // Seven cells, ending with today.
  assert.equal(snapshot.habits[0].week.length, 7);
  assert.equal(snapshot.habits[0].week[6].day, '2026-12-12');
});

test('toggling cycles manual -> skip -> no -> manual', () => {
  const state = createState();
  const habitId = state.habits[0].id;
  const cycle = () => {
    const outcome = applyAction(state, { action: 'toggle', id: habitId }, TODAY);
    return outcome.value;
  };
  assert.equal(cycle(), ENTRY.YES_MANUAL);
  assert.equal(cycle(), ENTRY.SKIP);
  assert.equal(cycle(), ENTRY.NO);
  assert.equal(cycle(), ENTRY.YES_MANUAL);

  // A recorded yes today makes the score non-zero and the check-in visible.
  const snapshot = buildSnapshot(state, TODAY);
  assert.ok(snapshot.habits[0].score > 0);
  assert.equal(snapshot.habits[0].todayValue, ENTRY.YES_MANUAL);
  assert.equal(snapshot.doneToday, 1);
});

test('backfill accepts past days and refuses the future', () => {
  const state = createState();
  const habitId = state.habits[0].id;
  applyAction(state, { action: 'toggle', id: habitId, day: '2026-12-10', value: 'yes' }, TODAY);
  assert.equal(state.entries[habitId]['2026-12-10'], ENTRY.YES_MANUAL);
  assert.throws(
    () => applyAction(state, { action: 'toggle', id: habitId, day: '2026-12-13', value: 'yes' }, TODAY),
    /未来/
  );
  assert.throws(
    () => applyAction(state, { action: 'toggle', id: habitId, day: 'not-a-day', value: 'yes' }, TODAY),
    /日期格式/
  );
});

test('habits resolve by id, exact name, or a unique prefix', () => {
  const state = createState();
  applyAction(state, { action: 'create', name: 'Run 5k' }, TODAY);
  applyAction(state, { action: 'toggle', id: 'Read' }, TODAY);
  assert.equal(state.entries[state.habits[0].id]['2026-12-12'], ENTRY.YES_MANUAL);
  applyAction(state, { action: 'toggle', id: 'Run' }, TODAY);
  assert.equal(state.entries[state.habits[1].id]['2026-12-12'], ENTRY.YES_MANUAL);
  assert.throws(() => applyAction(state, { action: 'toggle', id: 'Write' }, TODAY), /没有找到/);
});

test('update renames, reschedules and archives; delete removes entries', () => {
  const state = createState();
  const habitId = state.habits[0].id;
  applyAction(state, { action: 'toggle', id: habitId, value: 'yes' }, TODAY);
  applyAction(
    state,
    { action: 'update', id: habitId, name: 'Read books', frequency: { numerator: 1, denominator: 7 }, color: 3 },
    TODAY
  );
  const habit = state.habits[0];
  assert.equal(habit.name, 'Read books');
  assert.equal(habit.color, 3);
  assert.deepEqual(habit.frequency, { numerator: 1, denominator: 7 });

  applyAction(state, { action: 'update', id: habitId, archived: true }, TODAY);
  const snapshot = buildSnapshot(state, TODAY);
  assert.equal(snapshot.habits[0].archived, true);
  assert.equal(snapshot.activeCount, 0);

  applyAction(state, { action: 'delete', id: habitId }, TODAY);
  assert.equal(state.habits.length, 0);
  assert.equal(state.entries[habitId], undefined);
});

test('detail exposes score history, weeks, streaks and the calendar window', () => {
  const state = createState();
  const habitId = state.habits[0].id;
  for (let offset = 0; offset < 60; offset += 1) {
    applyAction(
      state,
      { action: 'toggle', id: habitId, day: formatDay(TODAY - offset), value: 'yes' },
      TODAY
    );
  }
  const detail = buildDetail(state, habitId, TODAY);
  assert.equal(detail.name, 'Read');
  assert.ok(detail.score > 0.9);
  assert.equal(detail.currentStreak, 60);
  assert.equal(detail.totalCheckmarks, 60);
  assert.equal(detail.scores.length, 91);
  assert.equal(detail.cells.length, 182);
  assert.equal(detail.weeks.length, 12);
  assert.ok(detail.bestStreaks[0].length >= 60);
  assert.equal(detail.scorePreviousMonth > 0, true);
  assert.equal(buildDetail(state, 'missing', TODAY), null);
});

test('frequency input accepts the documented spellings', () => {
  assert.deepEqual(parseFrequencyInput(undefined), { numerator: 1, denominator: 1 });
  assert.deepEqual(parseFrequencyInput('daily'), { numerator: 1, denominator: 1 });
  assert.deepEqual(parseFrequencyInput('每天'), { numerator: 1, denominator: 1 });
  assert.deepEqual(parseFrequencyInput('3/week'), { numerator: 3, denominator: 7 });
  assert.deepEqual(parseFrequencyInput('2 times per week'), { numerator: 2, denominator: 7 });
  assert.deepEqual(parseFrequencyInput('weekly'), { numerator: 1, denominator: 7 });
  assert.deepEqual(parseFrequencyInput('1/30'), { numerator: 1, denominator: 30 });
  assert.deepEqual(parseFrequencyInput({ numerator: 2, denominator: 5 }), { numerator: 2, denominator: 5 });
});

test('unknown actions are refused', () => {
  const state = createState();
  assert.throws(() => applyAction(state, { action: 'nope' }, TODAY), /未知操作/);
  assert.throws(() => applyAction(state, { action: 'create', name: '   ' }, TODAY), /名称/);
});

/* ------------------------------------------------------------------ *
 * HTTP contract
 * ------------------------------------------------------------------ */

function fakeRequest({ method = 'GET', url = '/', headers = {}, body, noHeaders = false } = {}) {
  const request = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  request.method = method;
  request.url = url;
  request.headers = noHeaders ? {} : { host: '127.0.0.1:43210', ...headers };
  return request;
}

function fakeResponse() {
  const response = {
    status: 0,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers ?? {};
    },
    end(chunk) {
      this.body = chunk === undefined ? '' : String(chunk);
    },
  };
  return response;
}

function waitForResponse(response) {
  return new Promise((resolvePromise) => {
    const timer = setInterval(() => {
      if (response.status !== 0) {
        clearInterval(timer);
        resolvePromise(response);
      }
    }, 5);
  });
}

test('GET /state returns an empty snapshot on a fresh install', async () => {
  const response = fakeResponse();
  handleState(fakeRequest({ url: '/dsh-loop-habits/state' }), response);
  await waitForResponse(response);
  const body = JSON.parse(response.body);
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(Array.isArray(body.snapshot.habits), true);
});

test('POST /action creates, toggles and reports a detail', async () => {
  let response = fakeResponse();
  handleAction(fakeRequest({
    method: 'POST',
    url: '/dsh-loop-habits/action',
    headers: { 'content-type': 'application/json' },
    body: { action: 'create', name: 'Meditate', color: 15 },
  }), response);
  await waitForResponse(response);
  let body = JSON.parse(response.body);
  assert.equal(body.ok, true);
  const habitId = body.snapshot.habits.find((habit) => habit.name === 'Meditate').id;
  assert.equal(body.detail.name, 'Meditate');

  response = fakeResponse();
  handleAction(fakeRequest({
    method: 'POST',
    url: '/dsh-loop-habits/action',
    headers: { 'content-type': 'application/json' },
    body: { action: 'toggle', id: habitId, value: 'yes' },
  }), response);
  await waitForResponse(response);
  body = JSON.parse(response.body);
  assert.equal(body.snapshot.habits.find((habit) => habit.id === habitId).todayValue, ENTRY.YES_MANUAL);

  response = fakeResponse();
  handleHabit(fakeRequest({ url: `/dsh-loop-habits/habit?id=${habitId}` }), response);
  await waitForResponse(response);
  assert.equal(JSON.parse(response.body).detail.id, habitId);
});

test('a write requires a JSON content type and an exact same-origin', async () => {
  const plain = fakeResponse();
  handleAction(fakeRequest({
    method: 'POST',
    url: '/dsh-loop-habits/action',
    headers: { 'content-type': 'text/plain' },
    body: { action: 'create', name: 'X' },
  }), plain);
  await waitForResponse(plain);
  assert.equal(plain.status, 415);

  const otherPort = fakeResponse();
  handleAction(fakeRequest({
    method: 'POST',
    url: '/dsh-loop-habits/action',
    headers: {
      'content-type': 'application/json',
      origin: 'http://127.0.0.1:9999',
    },
    body: { action: 'create', name: 'Y' },
  }), otherPort);
  await waitForResponse(otherPort);
  assert.equal(otherPort.status, 403);

  const sameOrigin = fakeResponse();
  handleAction(fakeRequest({
    method: 'POST',
    url: '/dsh-loop-habits/action',
    headers: {
      'content-type': 'application/json',
      origin: 'http://127.0.0.1:43210',
    },
    body: { action: 'create', name: 'Z' },
  }), sameOrigin);
  await waitForResponse(sameOrigin);
  assert.equal(sameOrigin.status, 200);

  // The Desktop protocol proxy strips Host and Origin; that path stays open.
  const proxied = fakeResponse();
  handleState(fakeRequest({ url: '/dsh-loop-habits/state', noHeaders: true }), proxied);
  await waitForResponse(proxied);
  assert.equal(proxied.status, 200);
});

test('the total habit cap refuses a write it could not read back', () => {
  const raw = { version: 1, habits: [], entries: {} };
  for (let index = 0; index < 200; index += 1) {
    raw.habits.push({ id: 'h_' + index, name: 'Habit ' + index, archived: index < 3 });
  }
  const state = sanitizeState(raw);
  assert.throws(() => applyAction(state, { action: 'create', name: 'Overflow' }, TODAY), /上限/);
  assert.equal(state.habits.length, 200);
});

test('routes refuse cross-site posts and know-unknown habits', async () => {
  const refused = fakeResponse();
  handleAction(fakeRequest({
    method: 'POST',
    url: '/dsh-loop-habits/action',
    headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
    body: { action: 'create', name: 'X' },
  }), refused);
  await waitForResponse(refused);
  assert.equal(refused.status, 403);

  const missing = fakeResponse();
  handleHabit(fakeRequest({ url: '/dsh-loop-habits/habit?id=nope' }), missing);
  await waitForResponse(missing);
  assert.equal(missing.status, 404);
});

test('settings default on, survive sanitising, and reach the snapshot', () => {
  assert.deepEqual(sanitizeState(null).settings, { sidebarBadge: true, badgeAnimation: true });

  const kept = sanitizeState({
    version: 1,
    habits: [],
    entries: {},
    settings: { sidebarBadge: false, badgeAnimation: 'no' },
  });
  assert.equal(kept.settings.sidebarBadge, false);
  assert.equal(kept.settings.badgeAnimation, true);

  const state = createState();
  applyAction(state, { action: 'settings', sidebarBadge: false }, TODAY);
  assert.equal(buildSnapshot(state, TODAY).settings.sidebarBadge, false);
  assert.equal(buildSnapshot(state, TODAY).settings.badgeAnimation, true);

  applyAction(state, { action: 'settings', badgeAnimation: false }, TODAY);
  assert.deepEqual(buildSnapshot(state, TODAY).settings, { sidebarBadge: false, badgeAnimation: false });
});

test('POST /action writes the settings switch through to the state file', async () => {
  const response = fakeResponse();
  handleAction(fakeRequest({
    method: 'POST',
    url: '/dsh-loop-habits/action',
    headers: { 'content-type': 'application/json' },
    body: { action: 'settings', sidebarBadge: false },
  }), response);
  await waitForResponse(response);
  assert.equal(JSON.parse(response.body).snapshot.settings.sidebarBadge, false);

  const reloaded = fakeResponse();
  handleState(fakeRequest({ url: '/dsh-loop-habits/state' }), reloaded);
  await waitForResponse(reloaded);
  assert.equal(JSON.parse(reloaded.body).snapshot.settings.sidebarBadge, false);

  // Leave the shared temp home back on the defaults for later tests.
  const reset = fakeResponse();
  handleAction(fakeRequest({
    method: 'POST',
    url: '/dsh-loop-habits/action',
    headers: { 'content-type': 'application/json' },
    body: { action: 'settings', sidebarBadge: true },
  }), reset);
  await waitForResponse(reset);
  assert.equal(JSON.parse(reset.body).snapshot.settings.sidebarBadge, true);
});
