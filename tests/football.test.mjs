import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { mountRoyal } from '../royal-ui.mjs';
import {
  advanceStage, calculateMarkets, createTournament, lockMatch, parseTeams, prepareStage,
  simulateMatch, strength, tournamentTables,
} from '../football/index.mjs';
import { goalModel, initialForm, nextForm, penalties } from '../football/match.mjs';
import { standings } from '../football/standings.mjs';

const roster = Object.fromEntries([['world', 'world-cup'], ['champions', 'champions-cup']]
  .map(([format, file]) => [format, parseTeams(readFileSync(
    new URL(`../football/data/${file}.csv`, import.meta.url), 'utf8',
  ), format)]));

function seeded(seed) {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 2 ** 32;
  };
}

const fromSequence = (...values) => () => {
  assert.ok(values.length, 'Unexpected random draw');
  return values.shift();
};

test('CSV: 84 unique teams with valid ratings and five special UNP ranges', () => {
  const all = [...roster.world, ...roster.champions];
  assert.equal(roster.world.length, 48);
  assert.equal(roster.champions.length, 36);
  assert.equal(new Set(all.map(({ name }) => name)).size, 84);
  for (const { ATK, DEF, STB, FRM, UNP } of all) {
    for (const value of [ATK, DEF, STB, FRM, ...[UNP].flat()]) {
      assert.ok(Number.isInteger(value) && value >= 1 && value <= 100);
    }
  }
  assert.deepEqual(all.filter(({ UNP }) => Array.isArray(UNP)).map(({ name }) => name),
    ['Russia', 'Moscow Red', 'Petersburg Aurora', 'Krasnodar Bulls', 'Siberia Frost']);
  assert.ok(all.filter(({ UNP }) => Array.isArray(UNP))
    .every(({ UNP }) => UNP[0] === 25 && UNP[1] === 90));
  assert.throws(() => parseTeams('bad header', 'world'));
});

test('World Cup draw: randomized, balanced, and valid over 128 reproducible draws', () => {
  const draws = new Set();
  for (let i = 1; i <= 128; i++) {
    const state = createTournament('world', roster.world, seeded(i));
    draws.add(JSON.stringify(state.groups));
    assert.equal(state.groups.length, 12);
    assert.equal(new Set(state.groups.flat()).size, 48);
    for (const group of state.groups) {
      const members = group.map((name) => state.teams[name]);
      assert.deepEqual(members.map(({ pot }) => pot), [1, 2, 3, 4]);
      assert.ok(members.filter(({ region }) => region === 'UEFA').length <= 2);
      const rest = members.map(({ region }) => region).filter((region) => region !== 'UEFA');
      assert.equal(new Set(rest).size, rest.length);
    }
    for (const { fixtures } of state.stages.slice(0, 3)) {
      assert.equal(fixtures.length, 24);
      assert.equal(new Set(fixtures.flat()).size, 48);
    }
    assert.equal(new Set(state.stages.slice(0, 3).flatMap(({ fixtures }) =>
      fixtures.map((pair) => [...pair].sort().join('|')))).size, 72);
  }
  assert.equal(draws.size, 128);
});

test('Champions Cup schedule: eight rounds, each club has eight distinct opponents', () => {
  const state = createTournament('champions', roster.champions, seeded(9));
  const pairs = new Set();
  for (const { fixtures } of state.stages.slice(0, 8)) {
    assert.equal(fixtures.length, 18);
    assert.equal(new Set(fixtures.flat()).size, 36);
    for (const pair of fixtures) pairs.add([...pair].sort().join('|'));
  }
  assert.equal(pairs.size, 144);
});

test('Table: points, goal difference, head-to-head and fixed lottery', () => {
  const game = (a, b, x, y) => ({ teams: [a, b], result: { regulation: [x, y] } });
  const lottery = { A: 2, B: 0, C: 1, D: 3 };
  const games = [game('A', 'B', 1, 0), game('A', 'C', 0, 1),
    game('B', 'D', 1, 0), game('C', 'D', 0, 0)];
  const rows = standings(Object.keys(lottery), games, lottery);
  assert.deepEqual(rows.map(({ name }) => name), ['C', 'A', 'B', 'D']);
  assert.deepEqual(rows.map(({ points, gd, gf, ga, played }) => [points, gd, gf, ga, played]),
    [[4, 1, 1, 0, 2], [3, 0, 1, 1, 2], [3, 0, 1, 1, 2], [1, -1, 0, 1, 2]]);
  assert.deepEqual(standings(Object.keys(lottery), [], lottery).map(({ name }) => name),
    ['B', 'C', 'A', 'D']);
});

test('Form and Dzyuba coefficient: integer endpoints, per-side locking and clamping', () => {
  const russia = roster.world.find(({ name }) => name === 'Russia');
  const moscow = roster.champions.find(({ name }) => name === 'Moscow Red');
  const argentina = roster.world[0];
  assert.equal(strength(argentina), 95);
  assert.equal(initialForm({ FRM: 11 }, fromSequence(0)), 10);
  assert.equal(initialForm({ FRM: 94 }, fromSequence(20 / 2 ** 32)), 100);
  assert.equal(nextForm(russia, argentina, 1), 90);
  assert.equal(nextForm(russia, argentina, -1), 70);
  assert.equal(nextForm(russia, argentina, 0), 80);
  assert.equal(nextForm({ FRM: 12 }, argentina, -1), 10);
  assert.equal(nextForm({ FRM: 99 }, argentina, 1), 100);
  assert.throws(() => goalModel(russia, argentina), /locked/);
  assert.deepEqual(lockMatch(russia, moscow, fromSequence(0, 65 / 2 ** 32)).map(({ UNP }) => UNP), [25, 90]);
  assert.deepEqual(lockMatch(russia, moscow, fromSequence(65 / 2 ** 32, 0)).map(({ UNP }) => UNP), [90, 25]);
  assert.deepEqual(russia.UNP, [25, 90]);
  assert.equal(lockMatch(argentina, argentina, fromSequence())[0].UNP, 20);
});

test('Knockout extra time, early penalty decision, sudden death and scores above six', () => {
  const team = { ATK: 75, DEF: 75, STB: 100, FRM: 75, UNP: 25 };
  const flat = Array(6).fill(0.5);
  const extra = simulateMatch([team, team], true, fromSequence(...flat, 0.9, 0.9, 0, 0, 0.9, 0.9));
  assert.deepEqual(extra.regulation, [0, 0]);
  assert.deepEqual(extra.extraTime, [2, 0]);
  assert.equal(extra.winner, 0);
  const shootout = simulateMatch([team, team], true,
    fromSequence(...flat, 0.9, 0.9, 0.9, 0.9, 0, 0.9, 0, 0.9, 0, 0.9));
  assert.deepEqual(shootout.extraTime, [0, 0]);
  assert.deepEqual(shootout.penalties, { goals: [3, 0], kicks: [3, 3] });
  assert.deepEqual(penalties(team, team, fromSequence(...Array(10).fill(0), 0.79, 0.8)),
    { goals: [6, 5], kicks: [6, 6] });
  const high = simulateMatch([team, team], false, fromSequence(...flat, ...Array(12).fill(0), 0.9, 0.9));
  assert.deepEqual(high.regulation, [12, 0]);
});

test('Knockout finalScore includes extra time and excludes shootout goals', () => {
  const team = { ATK: 75, DEF: 75, STB: 100, FRM: 75, UNP: 25 };
  const tied = [...Array(6).fill(0.5), 0, 0.9, 0, 0.9];
  const wonInExtraTime = simulateMatch([team, team], true,
    fromSequence(...tied, 0.9, 0, 0, 0.9));
  assert.deepEqual(wonInExtraTime.regulation, [1, 1]);
  assert.deepEqual(wonInExtraTime.extraTime, [0, 2]);
  assert.deepEqual(wonInExtraTime.finalScore, [1, 3]);
  assert.equal(wonInExtraTime.penalties, null);
  assert.equal(wonInExtraTime.winner, 1);
  const wonOnPenalties = simulateMatch([team, team], true,
    fromSequence(...tied, 0, 0.9, 0, 0.9, 0, 0.9, 0, 0.9, 0, 0.9));
  assert.deepEqual(wonOnPenalties.regulation, [1, 1]);
  assert.deepEqual(wonOnPenalties.extraTime, [1, 1]);
  assert.deepEqual(wonOnPenalties.finalScore, [2, 2]);
  assert.deepEqual(wonOnPenalties.penalties, { goals: [3, 0], kicks: [3, 3] });
  assert.equal(wonOnPenalties.winner, 0);
  const regulationOnly = simulateMatch([team, team], false, fromSequence(...tied));
  assert.deepEqual(regulationOnly.finalScore, [1, 1]);
  assert.equal(regulationOnly.extraTime, null);
  assert.equal(regulationOnly.penalties, null);
  assert.equal(regulationOnly.winner, null);
  assert.deepEqual(JSON.parse(JSON.stringify(wonOnPenalties)), wonOnPenalties);
});

test('Skipping an unprepared or a restored prepared stage never calculates markets', (t) => {
  const initial = createTournament('world', roster.world, seeded(37));
  const prepared = prepareStage(initial, seeded(42));
  const restored = JSON.parse(JSON.stringify(prepared));
  assert.deepEqual(restored, prepared);
  assert.equal(restored.stages[0].prepared[0].markets.length, 67);
  const oddsFormatting = t.mock.method(Number.prototype, 'toFixed');
  const unpreparedResult = advanceStage(initial, { skip: true, rng: seeded(42) });
  const preparedResult = advanceStage(restored, { skip: true, rng: seeded(7) });
  assert.equal(oddsFormatting.mock.callCount(), 0);
  assert.equal(unpreparedResult.stages[0].results.length, 24);
  assert.equal(preparedResult.stages[0].results.length, 24);
  for (const [i, match] of preparedResult.stages[0].results.entries()) {
    assert.deepEqual(match.locked, restored.stages[0].prepared[i].locked);
  }
  assert.deepEqual(preparedResult.stages[0].results.map(({ locked }) => locked),
    unpreparedResult.stages[0].results.map(({ locked }) => locked));
  advanceStage(initial, { rng: seeded(42) });
  assert.equal(oddsFormatting.mock.callCount(), 24 * 67);
});

for (const [format, sizes] of [
  ['world', [24, 24, 24, 16, 8, 4, 2, 1, 1]],
  ['champions', [18, 18, 18, 18, 18, 18, 18, 18, 8, 8, 4, 2, 1]],
]) {
  test(`${format}: complete tournament, qualification, fixed bracket, skip and JSON resume`, () => {
    const rng = seeded(246810);
    let state = createTournament(format, roster[format], rng);
    const leagueStages = format === 'world' ? 3 : 8;
    const winners = (stage) => stage.results.map(({ teams, result }) => teams[result.winner]);
    for (const [i, size] of sizes.entries()) {
      const stage = state.stages[i];
      assert.equal(stage.fixtures.length, size);
      assert.equal(new Set(stage.fixtures.flat()).size, 2 * size);
      if (i === 0) {
        state = prepareStage(state, rng);
        assert.equal(prepareStage(state, fromSequence()), state);
        const restored = JSON.parse(JSON.stringify(state));
        assert.deepEqual(restored, state);
        assert.deepEqual(advanceStage(restored, { rng: seeded(321) }),
          advanceStage(state, { rng: seeded(321) }));
        state = restored;
      }
      if (i === leagueStages) {
        const tables = tournamentTables(state);
        const participants = stage.fixtures.flat();
        if (format === 'world') {
          assert.equal(state.qualification.length, 32);
          const crossGroup = (a, b) => b.points - a.points || b.gd - a.gd || b.gf - a.gf ||
            state.lottery[a.name] - state.lottery[b.name];
          const thirds = tables.map((table) => table[2]).sort(crossGroup).slice(0, 8);
          assert.deepEqual(new Set(participants),
            new Set([...tables.flatMap((table) => table.slice(0, 2)), ...thirds].map(({ name }) => name)));
          for (const [a, b] of stage.fixtures) {
            assert.ok(!state.groups.some((group) => group.includes(a) && group.includes(b)));
          }
        } else {
          const top = tables[0].map(({ name }) => name);
          assert.deepEqual(state.qualification, top.slice(0, 24));
          assert.deepEqual(new Set(participants), new Set(top.slice(8, 24)));
        }
      }
      if (format === 'champions' && i === leagueStages + 1) {
        assert.deepEqual(new Set(stage.fixtures.flat()),
          new Set([...state.qualification.slice(0, 8), ...winners(state.stages[i - 1])]));
      }
      const before = state;
      state = advanceStage(state, { rng, skip: i % 2 === 0 });
      assert.equal(before.cursor, i);
      assert.equal(state.stages[i].skipped, i % 2 === 0);
      for (const { teams, locked, result } of state.stages[i].results) {
        const prepared = before.stages[i].prepared?.find(
          (match) => match.locked[0].name === locked[0].name);
        if (prepared) assert.deepEqual(locked, prepared.locked);
        assert.equal(locked[0].FRM, before.teams[teams[0]].FRM);
        assert.equal(state.teams[teams[0]].FRM, nextForm(locked[0], locked[1],
          result.winner === null ? 0 : result.winner === 0 ? 1 : -1));
        assert.ok(!Object.hasOwn(result, 'events'));
      }
    }
    assert.equal(state.stages.length, sizes.length);
    assert.equal(state.stages.flatMap(({ results }) => results).length, format === 'world' ? 104 : 167);
    assert.ok(tournamentTables(state).flat().every(({ played }) => played === leagueStages));
    assert.equal(state.champion, winners(state.stages.at(-1))[0]);
    if (format === 'world') {
      assert.equal(state.thirdPlace, winners(state.stages.at(-2))[0]);
      assert.deepEqual(state.stages.at(-1).fixtures[0], winners(state.stages.at(-3)));
    } else assert.equal(state.thirdPlace, null);
    assert.equal(advanceStage(state, { rng: fromSequence() }), state);
    assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
  });

  test(`${format}: all-skipped tournament matches normal play after restoring JSON`, () => {
    const initial = createTournament(format, roster[format], seeded(72));
    let normal = initial;
    let skipped = initial;
    for (const [i, size] of sizes.entries()) {
      normal = advanceStage(normal, { rng: seeded(420 + i) });
      skipped = advanceStage(skipped, { skip: true, rng: seeded(420 + i) });
      skipped = JSON.parse(JSON.stringify(skipped));
      const { skipped: skippedFlag, ...stage } = skipped.stages[i];
      assert.equal(skippedFlag, true);
      assert.equal(stage.results.length, size);
      assert.deepEqual({ ...stage, skipped: false }, normal.stages[i]);
      assert.deepEqual(skipped.teams, normal.teams);
      assert.deepEqual(skipped.qualification, normal.qualification);
      assert.deepEqual(tournamentTables(skipped), tournamentTables(normal));
      assert.deepEqual(skipped.stages[i + 1], normal.stages[i + 1]);
    }
    assert.equal(skipped.cursor, sizes.length);
    assert.ok(skipped.champion);
    assert.equal(skipped.champion, normal.champion);
    assert.equal(skipped.thirdPlace, normal.thirdPlace);
  });
}

// Independent composite Simpson integration on the two halves of the triangular PDF.
function referenceMarginal(team, opponent) {
  const n = 64;
  const goals = new Float64Array(64);
  const simpson = (i) => (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) / (3 * n);
  for (const sign of [-1, 1]) {
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n; j++) {
        const t = i / n;
        const u = 2 * j / n - 1;
        const lambda = (1.3 * team.ATK / opponent.DEF) * (1 + 0.006 * (team.FRM - 75)) *
          (1 + sign * t * (100 - team.STB) / 200) * (1 + u * team.UNP * 0.006);
        let p = Math.exp(-lambda) * simpson(i) * simpson(j) * (1 - t);
        for (let k = 0; k < goals.length; k++) {
          goals[k] += p;
          p *= lambda / (k + 1);
        }
      }
    }
  }
  return goals;
}

test('Each of the 67 outcomes agrees with independent numerical integration to 0.01%', () => {
  const russia = { ...roster.world.find(({ name }) => name === 'Russia'), UNP: 90 };
  const siberia = { ...roster.champions.at(19), UNP: 90 };
  const low = { ATK: 1, DEF: 100, STB: 1, FRM: 10, UNP: 100 };
  const strong = { ATK: 100, DEF: 80, STB: 1, FRM: 100, UNP: 100 };
  let worst = 0;
  for (const [a, b] of [[roster.world[0], roster.world[1]], [russia, siberia],
    [roster.world.at(-1), russia], [low, low], [low, strong]]) {
    const first = referenceMarginal(a, b);
    const second = referenceMarginal(b, a);
    const outcomes = calculateMarkets([a, b]);
    assert.equal(outcomes.length, 67);
    assert.equal(new Set(outcomes.map(({ id }) => id)).size, 67);
    const probabilities = new Map(outcomes.map(({ id, probability }) => [id, probability]));
    const close = (total) => assert.ok(Math.abs(total - 1) < 1e-12);
    const sum = (ids) => ids.reduce((total, id) => total + probabilities.get(id), 0);
    close(sum(['1', 'X', '2']));
    close(sum([...probabilities.keys()].filter((id) => id.startsWith('score:'))));
    close(sum(['btts:yes', 'btts:no']));
    for (let t = 0.5; t <= 5.5; t++) close(sum([`over:${t}`, `under:${t}`]));
    for (const { id, probability, odds, displayOdds } of outcomes) {
      const [type, x, y] = id.split(':');
      let reference = 0;
      for (const [i, p] of first.entries()) {
        for (const [j, q] of second.entries()) {
          const matches = ({
            1: i > j, X: i === j, 2: i < j,
            score: x === 'other' ? Math.max(i, j) > 6 : i === +x && j === +y,
            over: i + j > +x, under: i + j < +x, btts: (i > 0 && j > 0) === (x === 'yes'),
          })[type];
          if (matches) reference += p * q;
        }
      }
      const error = Math.abs(probability / reference - 1);
      worst = Math.max(worst, error);
      assert.ok(error <= 0.0001, `${id}: relative error ${error}`);
      assert.ok(probability > 0 && probability < 1);
      assert.ok(Math.abs(probability * odds - 1) < 1e-14);
      assert.match(displayOdds, /^\d+\.\d{2}$/);
      if (odds < 1e21) assert.equal(displayOdds, odds.toFixed(2));
      else assert.equal(Number(displayOdds), odds);
    }
  }
  console.log(`Maximum observed relative difference: ${(100 * worst).toPrecision(4)}%`);
});

test('Performance: calculate all 67 markets for each of 24 matches in a stage', () => {
  const state = createTournament('world', roster.world, seeded(87654));
  const samples = Array.from({ length: 20 }, (_, i) => {
    const start = performance.now();
    const prepared = prepareStage(state, seeded(243 + i));
    const elapsed = performance.now() - start;
    assert.equal(prepared.stages[0].prepared.length, 24);
    assert.ok(prepared.stages[0].prepared.every(({ markets }) => markets.length === 67));
    return elapsed;
  }).sort((a, b) => a - b);
  const median = (samples[9] + samples[10]) / 2;
  console.log(`24 matches / 1608 markets (n=20): median ${median.toFixed(2)} ms, ` +
    `p95 ${samples[18].toFixed(2)} ms, max ${samples[19].toFixed(2)} ms`);
});

test('Production Web Crypto path prepares and advances a stage without injected RNG', () => {
  const state = createTournament('world', roster.world);
  const prepared = prepareStage(state);
  const played = advanceStage(prepared, { skip: true });
  assert.equal(played.cursor, 1);
  assert.equal(played.stages[0].results.length, 24);
  const match = played.stages[0].results.find(({ teams }) => teams.includes('Russia'));
  const { UNP } = match.locked.find(({ name }) => name === 'Russia');
  assert.ok(Number.isInteger(UNP) && UNP >= 25 && UNP <= 90);
});

test('Royal Family smoke: launch, spin, virtual loan and repayment use the wallet', async () => {
  const nodes = new Map();
  const calls = [];
  const history = [];
  const wallet = { balance: 1_000_000n, available: 1_000_000n, capital: 1_000_000n, debt: 0n };
  const getElementById = (id) => {
    if (!nodes.has(id)) nodes.set(id, {
      value: id === 'mode' ? '25' : '',
      add() {},
      replaceChildren(...children) { this.children = children; },
    });
    return nodes.get(id);
  };
  function log(type, balance) {
    history.push({ at: '2026-12-28', type, delta: { balance }, totals: wallet });
  }
  await mountRoyal({
    royalAccount: async () => ({ wallet, history }),
    async royalLoan() {
      calls.push('loan');
      wallet.debt = 1_000_000n;
      log('LOAN', 1_000_000n);
    },
    async royalRepay(amount) {
      calls.push(['repay', amount]);
      wallet.debt -= amount;
      log('REPAYMENT', -amount);
    },
    async royalSpin(lines, stake) {
      calls.push(['spin', lines, stake]);
      log('GAME_DEBIT', -BigInt(lines * stake));
      return { board: Array(40).fill(0), payout: 0n, legend: false };
    },
  }, {
    document: { getElementById, createElement: () => ({}) },
    confirm: () => true, prompt: () => '1',
  });
  assert.equal(nodes.get('board').children.length, 40);
  await nodes.get('loan').onclick();
  await nodes.get('repay').onclick();
  await nodes.get('spin').onclick();
  assert.deepEqual(calls, ['loan', ['repay', 1n], ['spin', 25, 10]]);
  assert.match(nodes.get('history').textContent, /Вращение[\s\S]+Погашение[\s\S]+Заём/);
  assert.equal(wallet.debt, 999999n);
});
