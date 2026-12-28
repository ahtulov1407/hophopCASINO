import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createBroadcast, createTimeline, createPlayback, fromCommittedMatch, matchIdentity } from '../broadcast/index.mjs';
import { createAudio } from '../broadcast/audio.mjs';
import { commentate } from '../broadcast/commentary.mjs';
import { statisticsFor } from '../broadcast/statistics.mjs';
import { sceneFor, formation } from '../broadcast/scene.mjs';
import { contrast } from '../broadcast/teams.mjs';
import { eventIndex, matchClock } from '../broadcast/timeline.mjs';
import { parseTeams } from '../football/index.mjs';
import { penalties, simulateMatch } from '../football/match.mjs';

const roster = [['world-cup', 'world'], ['champions-cup', 'champions']].flatMap(([file, format]) =>
  parseTeams(readFileSync(new URL(`../football/data/${file}.csv`, import.meta.url), 'utf8'), format));
const teams = roster.slice(0, 2);

function fixture(regulation, extraTime = null, shootout = null, penaltyKicks) {
  const finalScore = regulation.map((value, i) => value + (extraTime?.[i] ?? 0));
  const decision = shootout?.goals ?? finalScore;
  return {
    matchId: 'test:0:0', seed: 214, teams, result: {
      regulation, extraTime, penalties: shootout, finalScore,
      winner: decision[0] === decision[1] ? null : decision[0] > decision[1] ? 0 : 1,
      ...(penaltyKicks ? { penaltyKicks } : {}),
    },
  };
}
const caseKicks = Array.from({ length: 10 }, (_, i) => ({ side: i % 2, scored: i < 9 }));

test('T02–T05: score, zero, eight goals, extra-time scores and exact clock boundaries', () => {
  for (const [regulation, extraTime] of [
    [[2, 1], null], [[0, 0], null], [[8, 3], null], [[2, 2], [1, 0]], [[0, 0], [75, 43]],
  ]) {
    const data = fixture(regulation, extraTime);
    const timeline = createTimeline(data);
    const stats = statisticsFor(timeline.events);
    assert.equal(timeline.duration, extraTime ? 335 : 250);
    assert.deepEqual(timeline.events.filter((e) => e.type === 'HALF_TIME').map((e) => e.at),
      extraTime ? [120, 290] : [120]);
    assert.equal(timeline.events.find((e) => e.type === 'REGULATION_END').at, 250);
    assert.deepEqual(stats(250).score, regulation);
    assert.deepEqual(stats(timeline.duration).score, data.result.finalScore);
    assert.deepEqual([0, 60, 120, 129, 130, 249, 250].map((s) => matchClock(timeline, s)),
      [0, 22, 45, 45, 45, 89, 90]);
    if (extraTime) {
      assert.deepEqual([250, 289, 290, 294, 295, 335].map((s) => matchClock(timeline, s)),
        [90, 104, 105, 105, 105, 120]);
    }
  }
});

test('T06: recorded, early and sudden-death penalties, and labelled legacy reconstruction', () => {
  const summary = { goals: [5, 4], kicks: [5, 5] };
  const timeline = createTimeline(fixture([1, 1], [0, 0], summary, caseKicks));
  assert.equal(timeline.duration, 365);
  assert.equal(timeline.reconstructed, false);
  assert.deepEqual(timeline.events.filter(({ type }) => type === 'PENALTY_KICK')
    .map(({ side, scored, at }) => [side, scored, at]), caseKicks.map(({ side, scored }, i) => [side, scored, 338 + i * 3]));
  const stats = statisticsFor(timeline.events)(365);
  assert.deepEqual(stats.score, [1, 1]);
  assert.deepEqual(stats.penalties, [5, 4]);
  assert.deepEqual(stats.penaltyKicks, [5, 5]);
  assert.ok(timeline.events.filter(({ type }) => type === 'PENALTY_READY').every((e) => !('scored' in e)));
  const invalid = caseKicks.map((kick) => ({ ...kick, scored: true }));
  assert.throws(() => createTimeline(fixture([1, 1], [0, 0], summary, invalid)), /shootout/);
  const early = fixture([1, 1], [0, 0], { goals: [3, 0], kicks: [3, 3] });
  const legacy = createTimeline(early);
  assert.equal(legacy.reconstructed, true);
  assert.match(commentate(legacy, early.teams).find((text) => text?.includes('Серия пенальти')), /восстановлен/);
  assert.equal(legacy.duration, 353);
  assert.equal(createTimeline(fixture([0, 0], [0, 0], { goals: [6, 5], kicks: [6, 6] })).duration, 371);
  let state = 519;
  const rng = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 70; i++) {
    const sequence = [];
    const actual = penalties(...teams, rng, sequence);
    const a = createTimeline(fixture([1, 1], [0, 0], actual, sequence));
    const b = createTimeline(fixture([1, 1], [0, 0], actual));
    assert.deepEqual(statisticsFor(a.events)(a.duration), statisticsFor(b.events)(b.duration));
  }
  const draws = [...Array(6).fill(0.5), 0.99, 0.99, 0.99, 0.99, 0, 0.99, 0, 0.99, 0, 0.99];
  const sports = simulateMatch(teams, true, () => draws.shift());
  assert.equal(sports.penaltyKicks.length, sports.penalties.kicks.reduce((a, b) => a + b));
  assert.deepEqual(sports.penaltyKicks.map(({ scored }) => scored), [true, false, true, false, true, false]);
});

test('T07–T09 and T18: chronological, reproducible events and statistics without mutation or spoilers', () => {
  const input = fixture([2, 1]);
  const original = structuredClone(input);
  const timeline = createTimeline(input);
  assert.deepEqual(createTimeline(input), timeline);
  assert.notDeepEqual(createTimeline({ ...input, seed: 215 }).events, timeline.events);
  assert.deepEqual(input, original);
  const stats = statisticsFor(timeline.events);
  assert.deepEqual(stats(0).score, [0, 0]);
  assert.equal(commentate(timeline, teams).length, timeline.events.length);
  for (const [i, event] of timeline.events.entries()) {
    assert.ok(event.at >= (timeline.events[i - 1]?.at ?? 0) && event.at <= timeline.duration);
    const current = stats(event.at, i);
    assert.equal(current.possession[0] + current.possession[1], 100);
    for (const side of [0, 1]) {
      assert.ok(current.score[side] <= current.onTarget[side] && current.onTarget[side] <= current.shots[side]);
    }
  }
  const alternate = input.teams.map((team) => ({ ...team, ATK: 10, DEF: 10, STB: 10, FRM: 10, UNP: 10 }));
  assert.notDeepEqual(createTimeline({ ...input, teams: alternate }).events, timeline.events);
  const byTime = statisticsFor([
    { type: 'KICK_OFF', at: 0, owner: 0 }, { type: 'PASS', at: 3, owner: 1 }, { type: 'HALF_TIME', at: 4, owner: null },
  ]);
  assert.deepEqual(byTime(10).possession, [75, 25]);
  const types = new Set(Array.from({ length: 15 }, (_, seed) =>
    createTimeline({ ...input, seed }).events.map(({ type }) => type)).flat());
  for (const type of ['PASS', 'INTERCEPTION', 'ATTACK', 'SHOT', 'SHOT_WIDE', 'SAVE', 'GOAL',
    'CORNER', 'FOUL', 'FREE_KICK', 'OFFSIDE', 'KICK_OFF', 'HALF_TIME', 'REGULATION_END', 'FULL_TIME']) {
    assert.ok(types.has(type), type);
  }
});

test('T10–T12: trajectories, goal-line crossing and shirt contrast for all 84 teams', () => {
  const { events, duration } = createTimeline(fixture([8, 3]));
  const scene = sceneFor(events);
  const at = (s) => scene(s, eventIndex(events, s));
  assert.deepEqual(at(0).players, [...formation(0), ...formation(1)]);
  assert.equal(at(0).players.length, 22);
  const start = structuredClone(at(0));
  assert.ok(events.some(({ at: time }) => JSON.stringify(at(time).players) !== JSON.stringify(start.players)));
  for (let s = 0; s <= duration; s += 0.53) {
    const { players, ball } = at(s);
    assert.ok(players.every(([x, y]) => x >= 0 && x <= 105 && y >= 0 && y <= 68));
    assert.ok(ball[0] >= -2 && ball[0] <= 107 && ball[1] >= 0 && ball[1] <= 68);
  }
  for (const { at: time, side } of events.filter(({ type }) => type === 'GOAL')) {
    const before = at(time - 0.00001).ball[0];
    assert.ok(before >= 0 && before <= 105);
    assert.ok(side === 0 ? at(time).ball[0] > 105 : at(time).ball[0] < 0);
  }
  assert.equal(new Set(roster.map(({ name }) => name)).size, 84);
  for (const first of roster) for (const second of roster) {
    const [a, b] = matchIdentity([first, second]);
    assert.ok(a.initials && b.initials && contrast(a.shirt, b.shirt) >= 3);
    assert.ok(new Set([a.shirt, b.shirt, a.keeper, b.keeper]).size === 4);
  }
});

function clock() {
  let tick;
  let time = 0;
  return {
    now: () => time, requestFrame(cb) { tick = cb; return 1; }, cancelFrame() { tick = undefined; },
    pass(ms) { time += ms; const callback = tick; tick = undefined; callback?.(time); },
    pending: () => Boolean(tick),
  };
}

test('T13–T15: controls, pause on hide, scoped checkpoints and restored outcomes', () => {
  const fake = clock();
  const visibility = new EventTarget();
  visibility.hidden = false;
  const stored = new Map();
  const storage = { getItem: (key) => stored.get(key), setItem: (key, value) => stored.set(key, value) };
  const data = fixture([2, 1]);
  const observed = [];
  const { playback } = createBroadcast(data, { ...fake, visibility, storage, onEvent: (e) => observed.push(e.type) });
  playback.start();
  fake.pass(3000);
  assert.equal(playback.view().position, 3);
  playback.pause();
  assert.equal(fake.pending(), false);
  fake.pass(8000);
  assert.equal(playback.view().position, 3);
  playback.resume();
  fake.pass(2000);
  visibility.hidden = true;
  visibility.dispatchEvent(new Event('visibilitychange'));
  assert.equal(playback.view().position, 5);
  assert.equal(fake.pending(), false);
  playback.destroy();
  visibility.hidden = false;
  const { playback: reopened } = createBroadcast(data, { ...fake, visibility, storage });
  assert.equal(reopened.view().status, 'paused');
  assert.equal(reopened.view().position, 5);
  reopened.skip();
  assert.deepEqual(reopened.view().stats.score, [2, 1]);
  assert.equal(reopened.view().status, 'skipped');
  reopened.destroy();
  assert.equal(createBroadcast(data, { ...fake, storage }).playback.view().status, 'skipped');
  assert.equal(createBroadcast({ ...data, seed: 215 }, { ...fake, storage }).playback.view().status, 'idle');
  const natural = createPlayback(createTimeline(data), { ...fake, rate: 1000 });
  natural.start();
  fake.pass(250);
  assert.equal(natural.view().status, 'finished');
  assert.equal(fake.pending(), false);
  assert.ok(observed.length > 0 && !observed.includes('FULL_TIME'));
});

test('T16 and T17: audio failure remains optional and adapter requires a committed input', async () => {
  const fake = clock();
  const audio = createAudio({ Context: class { constructor() { throw new Error('test failure'); } }, storage: null });
  audio.setEnabled(true);
  assert.equal(await audio.resume(), false);
  const { result } = fixture([0, 0]);
  const summary = { at: '2026-12-28T15:00:00Z', tournament: 'committed', stage: 1, matches: [{ result, locked: teams }] };
  assert.throws(() => fromCommittedMatch({ ...summary, at: null }, 0, 40), /Committed/);
  const data = fromCommittedMatch(summary, 0, 40);
  const { playback } = createBroadcast(data, { ...fake, onEvent: (event) => audio.play(event) });
  playback.start();
  fake.pass(1000);
  playback.finish();
  assert.deepEqual(playback.view().stats.score, [0, 0]);
  assert.equal(data.matchId, 'committed:1:0');
});
