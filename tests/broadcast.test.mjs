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
import { attackDirection, chooseAction, progress } from '../broadcast/tactics.mjs';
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
  for (const { at: time, side, phase } of events.filter(({ type }) => type === 'GOAL')) {
    const before = at(time - 0.00001).ball[0];
    assert.ok(before >= 0 && before <= 105);
    assert.ok(attackDirection(side, phase) > 0 ? at(time).ball[0] > 105 : at(time).ball[0] < 0);
  }
  assert.equal(new Set(roster.map(({ name }) => name)).size, 84);
  for (const first of roster) for (const second of roster) {
    const [a, b] = matchIdentity([first, second]);
    assert.ok(a.initials && b.initials && contrast(a.shirt, b.shirt) >= 3);
    assert.ok(new Set([a.shirt, b.shirt, a.keeper, b.keeper]).size === 4);
  }
});

function sceneAt(events) {
  const scene = sceneFor(events);
  return (time) => structuredClone(scene(time, eventIndex(events, time)));
}

const separation = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const kickoff = { at: 0, type: 'KICK_OFF', side: 0, owner: 0, ball: [52.5, 34] };

test('R01: a stationary ball and a dribble retain the same nearby owner', () => {
  const at = sceneAt([
    kickoff,
    { at: 4, type: 'ATTACK', side: 0, owner: 0, ball: [59, 38] },
    { at: 7, type: 'OFFSIDE', side: 0, owner: 0, ball: [59, 38] },
    { at: 7.55, type: 'FREE_KICK', side: 1, owner: 1, ball: [59, 38] },
  ]);
  const start = at(0);
  for (const time of [1, 2.6, 3.2, 3.45, 3.7, 3.99, 4, 5, 6, 7, 7.25, 7.549]) {
    const snapshot = at(time);
    assert.equal(snapshot.owner, start.owner);
    assert.equal(snapshot.receiver, null);
    assert.ok(separation(snapshot.players[snapshot.owner], snapshot.ball) <= 1.66);
  }
  assert.deepEqual(at(5).players[start.owner], at(7.549).players[start.owner]);
  const freeKick = at(7.55);
  assert.equal(Math.floor(freeKick.owner / 11), 1);
  assert.ok(separation(freeKick.players[freeKick.owner], freeKick.ball) <= 1.66);
});

test('R01: a receiver runs to the incoming pass and takes possession at arrival', () => {
  const at = sceneAt([
    kickoff,
    { at: 4, type: 'PASS', side: 0, owner: 0, ball: [69.5, 28] },
    { at: 8, type: 'ATTACK', side: 0, owner: 0, ball: [74, 30] },
  ]);
  const sender = at(0).owner;
  const release = 4 - 1.35;
  const flight = at(3.325);
  const receiver = flight.receiver;
  assert.equal(flight.owner, null);
  assert.notEqual(receiver, null);
  assert.notEqual(receiver, sender);
  assert.equal(Math.floor(receiver / 11), 0);
  assert.deepEqual(at(release - 0.001).players[sender], at(0).players[sender]);
  // The R00 ball curve reaches precisely the same midway position and endpoint.
  assert.ok(separation(flight.ball, [61, 31]) < 1e-8);
  assert.deepEqual(at(4).ball, [69.5, 28]);
  assert.ok(separation(at(2.6).players[receiver], [69.5, 28]) >
    separation(at(3.9).players[receiver], [69.5, 28]));
  assert.equal(at(3.9).receiver, receiver);
  assert.equal(at(4).owner, receiver);
  assert.equal(at(4).receiver, null);
  assert.equal(at(6).owner, receiver);
  assert.ok(separation(at(4).players[receiver], at(4).ball) <= 1.66);
  for (const edge of [4 - 2.6, release, 4]) {
    const [before, after] = [at(edge - 0.001), at(edge + 0.001)];
    for (let i = 0; i < 22; i++) assert.ok(separation(before.players[i], after.players[i]) < 0.08);
  }
});

test('R01: team lines shift coherently and an interception has a stable receiver', () => {
  const at = sceneAt([
    kickoff,
    { at: 4, type: 'ATTACK', side: 0, owner: 0, ball: [58, 42] },
    { at: 8, type: 'INTERCEPTION', side: 1, owner: 1, ball: [61, 46] },
    { at: 12, type: 'PASS', side: 1, owner: 1, ball: [48, 38] },
  ]);
  const start = at(0);
  const attacking = at(4);
  for (const startOfLine of [1, 5]) {
    const first = attacking.players[startOfLine];
    assert.ok(first[0] > start.players[startOfLine][0]);
    assert.ok(first[1] > start.players[startOfLine][1]);
    for (let i = startOfLine + 1; i < startOfLine + 4; i++) {
      assert.equal(attacking.players[i][0], first[0]);
      assert.ok(Math.abs((attacking.players[i][1] - first[1]) -
        (start.players[i][1] - start.players[startOfLine][1])) < 1e-10);
    }
  }
  const receiving = at(7.4);
  assert.equal(receiving.owner, null);
  assert.equal(Math.floor(receiving.receiver / 11), 1);
  assert.equal(at(8).owner, receiving.receiver);
  assert.equal(at(9).owner, receiving.receiver);
  const passReceiver = at(11.4).receiver;
  for (let time = 0; time <= 11.95; time += 0.05) {
    const [a, b] = [at(time), at(time + 0.05)];
    const approaching = time < 8 ? receiving.receiver : passReceiver;
    for (let i = 0; i < 22; i++) {
      if ([a.owner, b.owner, a.receiver, b.receiver, approaching].includes(i)) continue;
      assert.ok(separation(a.players[i], b.players[i]) <= 0.35, `player ${i} at ${time}s`);
    }
  }
  const longAttack = sceneAt([kickoff, { at: 4, type: 'ATTACK', side: 0, owner: 0, ball: [81, 49] }]);
  assert.notEqual(longAttack(4).owner, longAttack(0).owner);
  assert.equal(longAttack(3.8).owner, null);
  assert.equal(longAttack(3.8).receiver, longAttack(4).owner);
});

test('R01: generated matches maintain possession bounds through shots, corners and restarts', () => {
  for (const input of [fixture([8, 3]), fixture([2, 2], [1, 0]),
    fixture([1, 1], [0, 0], { goals: [5, 4], kicks: [5, 5] }, caseKicks)]) {
    const { events, duration } = createTimeline(input);
    const scene = sceneFor(events);
    for (let time = 0; time <= duration; time += 0.05) {
      const { players, ball, owner, receiver } = scene(time, eventIndex(events, time));
      if (owner !== null) assert.ok(separation(players[owner], ball) <= 2.5);
      if (receiver !== null) {
        assert.equal(owner, null);
        assert.ok(receiver >= 0 && receiver < 22);
      }
    }
  }
});

test('D05: after reception the lines keep moving on individual continuous tracks', () => {
  const at = sceneAt([kickoff,
    { at: 4, type: 'PASS', side: 0, owner: 0, ball: [67, 25], motion: 'short' },
    { at: 9, type: 'ATTACK', side: 0, owner: 0, ball: [72, 29], motion: 'carry' },
  ]);
  const received = at(4);
  const moving = at(5);
  assert.equal(received.owner, moving.owner);
  assert.deepEqual(received.ball, moving.ball);
  assert.deepEqual(received.players[received.owner], moving.players[moving.owner]);
  const distances = moving.players.map((point, i) => separation(point, received.players[i]));
  assert.ok(distances.filter((meters) => meters > 0.02).length >= 18);
  assert.ok(new Set(distances.map((meters) => meters.toFixed(2))).size >= 10);
  for (const [i, point] of at(4.001).players.entries()) {
    assert.ok(separation(point, at(3.999).players[i]) < 0.03);
  }
});

test('D06: pressure covers the lane, an unsuccessful tackle retains and a successful tackle transfers', () => {
  const pressure = { at: 4, type: 'PRESS', side: 1, owner: 0, ball: [52.5, 34], lane: [64, 28] };
  for (const won of [false, true]) {
    const type = won ? 'TACKLE_WON' : 'TACKLE_MISSED';
    const at = sceneAt([kickoff, pressure, { ...pressure, at: 5, type, owner: Number(won) }]);
    const press = at(4);
    assert.equal(press.owner, at(0).owner);
    const { presser, screen, cover, lane } = press.press;
    assert.equal(new Set([presser, screen, cover]).size, 3);
    assert.ok([presser, screen, cover].every((i) => i > 11 && i < 22));
    assert.ok(separation(press.players[presser], press.ball) <= 1.3);
    assert.ok(separation(press.players[screen], [(press.ball[0] + lane[0]) / 2, (press.ball[1] + lane[1]) / 2]) < 1);
    assert.ok(press.players[cover][0] > press.players[presser][0]);
    assert.equal(at(5).owner, won ? presser : press.owner);
    assert.ok(separation(at(5).players[at(5).owner], at(5).ball) <= 1.66);
  }
  const timeline = createTimeline(fixture([2, 1]));
  const at = sceneAt(timeline.events);
  const attempts = timeline.events.filter(({ type }) => type.startsWith('TACKLE_'));
  assert.deepEqual(new Set(attempts.map(({ type }) => type)), new Set(['TACKLE_WON', 'TACKLE_MISSED']));
  for (const event of attempts) {
    const before = at(event.at - 0.001);
    const after = at(event.at);
    assert.ok(before.press?.active);
    assert.equal(after.owner, event.type === 'TACKLE_WON' ? before.press.presser : before.owner);
  }
});

test('D07: every opening, half and goal restart has both teams in their half and opponents outside the circle', () => {
  const inputs = [fixture([8, 3]), fixture([2, 2], [1, 0]), fixture([0, 0], [75, 43])];
  for (const input of inputs) {
    const { events } = createTimeline(input);
    const at = sceneAt(events);
    for (const [index, event] of events.entries()) {
      if (event.type === 'GOAL') {
        assert.equal(events[index + 1].type, 'KICK_OFF');
        assert.equal(events[index + 1].side, 1 - event.side);
      }
      if (event.type !== 'KICK_OFF') continue;
      const state = at(event.at);
      assert.deepEqual(state.ball, [52.5, 34]);
      assert.equal(Math.floor(state.owner / 11), event.side);
      for (let i = 0; i < 22; i++) {
        const side = Math.floor(i / 11);
        assert.ok(progress(attackDirection(side, event.phase), state.players[i]) <= 52.5);
        if (side !== event.side) assert.ok(separation(state.players[i], state.ball) >= 9.15 + 1.29);
      }
    }
  }
});

test('D08: action speeds differ, arcs bend both ways and still reach at the event time', () => {
  const start = [52.5, 34];
  const target = [61.5, 34];
  for (const [motion, speed] of [['carry', 7], ['short', 18], ['long', 24], ['cross', 15], ['shot', 30]]) {
    const at = sceneAt([kickoff,
      { at: 4, type: motion === 'carry' ? 'ATTACK' : 'PASS', side: 0, owner: 0, ball: target, motion },
    ]);
    const launch = 4 - 9 / speed;
    assert.deepEqual(at(launch - 0.01).ball, start, motion);
    assert.ok(at(launch + 0.05).ball[0] > start[0], motion);
    assert.deepEqual(at(4).ball, target, motion);
  }
  const curve = (bend) => sceneAt([kickoff,
    { at: 4, type: 'PASS', side: 0, owner: 0, ball: [76, 34], motion: 'cross', curve: bend },
  ]);
  assert.ok(curve(0.7)(3.3).ball[1] > 34);
  assert.ok(curve(-0.7)(3.3).ball[1] < 34);
  assert.equal(curve(0)(3.3).ball[1], 34);
  for (const bend of [-0.7, 0, 0.7]) {
    const at = curve(bend);
    assert.ok(separation(at(3.999).ball, at(4).ball) < 0.001);
    assert.equal(at(3.9).receiver, at(4).owner);
  }
});

test('D09: shooting lane, forward support and relief passes are chosen in context', () => {
  const rng = () => 0.5;
  const shooting = { ball: [84, 34], direction: 1, pressure: 0.35, markers: [[91, 51]] };
  assert.equal(chooseAction(shooting, rng).type, 'SHOT');
  assert.equal(chooseAction({ ...shooting, ball: [21, 34], direction: -1 }, rng).type, 'SHOT');
  const blocked = chooseAction({ ...shooting, markers: [[91, 34]], teammates: [{ ball: [94, 48] }] }, rng);
  assert.equal(blocked.type, 'PASS');
  assert.deepEqual(blocked.ball, [94, 48]);
  const trapped = { ball: [70, 34], direction: 1, pressure: 0.9, markers: [[76, 34]],
    teammates: [{ ball: [83, 34] }, { ball: [56, 49] }] };
  assert.equal(chooseAction(trapped, rng).reason, 'escape-pressure');
  assert.notEqual(chooseAction({ ...trapped, pressure: 0.20 }, rng).reason, 'escape-pressure');
  const generated = createTimeline(fixture([8, 3])).events.filter(({ type }) => type === 'PASS');
  for (const event of generated) assert.ok(['open-partner', 'escape-pressure', 'corner-delivery'].includes(event.reason));
});

test('D10: directions and keepers swap after the halves; both sides take penalties at one goal', () => {
  const { events, duration } = createTimeline(fixture([1, 1], [1, 1], { goals: [5, 4], kicks: [5, 5] }, caseKicks));
  const at = sceneAt(events);
  assert.deepEqual([0, 130, 250, 295].map((time) => at(time).players[0][0]), [5, 100, 100, 5]);
  assert.deepEqual([0, 130, 250, 295].map((time) => at(time).players[11][0]), [100, 5, 5, 100]);
  for (const { type, at: time, side, phase, scored } of events) {
    if (type === 'SAVE') {
      assert.equal(at(time).owner, side * 11);
      assert.ok(progress(attackDirection(side, phase), at(time).ball) < 16.5);
    }
    if (type === 'GOAL') assert.ok(progress(attackDirection(side, phase), at(time).ball) > 105);
    if (type === 'PENALTY_KICK') {
      assert.ok(at(time).ball[0] >= 104.7);
      assert.ok(at(time).players[(1 - side) * 11][0] > 100);
      assert.equal(at(time).ball[0] > 105, scored);
    }
  }
  const stats = statisticsFor(events)(duration);
  assert.deepEqual(stats.score, [2, 2]);
  assert.deepEqual(stats.penalties, [5, 4]);
  assert.equal(duration, 365);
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
  const oldData = { ...data, matchId: 'legacy-checkpoint' };
  stored.set('hophop:broadcast:v1:legacy-checkpoint', JSON.stringify({
    signature: JSON.stringify([oldData.seed, oldData.teams, oldData.result]),
    playback: { position: 87, status: 'playing' },
  }));
  const legacy = createBroadcast(oldData, { ...fake, visibility, storage }).playback;
  assert.equal(legacy.view().position, 87);
  assert.equal(legacy.view().status, 'paused');
  legacy.destroy();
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
