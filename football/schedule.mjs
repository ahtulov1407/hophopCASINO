import { integer, random, shuffle } from './random.mjs';

// Feasible region slots for the permanent roster. Valid same-pot swaps below
// randomize the region layout as well as the assignment of individual teams.
const regionSlots = [
  ['CONMEBOL', 'CONCACAF', 'CAF', 'UEFA'],
  ['UEFA', 'AFC', 'UEFA', 'CONMEBOL'],
  ['UEFA', 'UEFA', 'CAF', 'CONCACAF'],
  ['UEFA', 'CONMEBOL', 'CAF', 'AFC'],
  ['UEFA', 'CAF', 'AFC', 'CONMEBOL'],
  ['CONMEBOL', 'UEFA', 'CAF', 'CONCACAF'],
  ['UEFA', 'AFC', 'UEFA', 'CAF'],
  ['CONMEBOL', 'UEFA', 'UEFA', 'AFC'],
  ['UEFA', 'CAF', 'UEFA', 'CONCACAF'],
  ['UEFA', 'AFC', 'UEFA', 'OFC'],
  ['UEFA', 'CONCACAF', 'UEFA', 'CONMEBOL'],
  ['UEFA', 'UEFA', 'CONMEBOL', 'AFC'],
];

export function drawGroups(teams, rng = random) {
  const pots = [1, 2, 3, 4].map((pot) => shuffle(teams.filter((team) => team.pot === pot), rng));
  if (teams.length !== 48 || pots.some((pot) => pot.length !== 12)) {
    throw new Error('World Cup requires four pots of twelve');
  }
  const groups = regionSlots.map((regions) => regions.map((region, pot) => {
    const index = pots[pot].findIndex((team) => team.region === region);
    if (index < 0) throw new Error('World Cup roster does not match the region slot template');
    return pots[pot].splice(index, 1)[0];
  }));
  const fits = (group, pot, { region }) =>
    group.filter((team, i) => i !== pot && team.region === region).length < (region === 'UEFA' ? 2 : 1);
  for (let attempt = 0; attempt < 192; attempt++) {
    const pot = integer(0, 3, rng);
    const a = integer(0, 11, rng);
    const b = (a + integer(1, 11, rng)) % 12;
    if (fits(groups[a], pot, groups[b][pot]) && fits(groups[b], pot, groups[a][pot])) {
      [groups[a][pot], groups[b][pot]] = [groups[b][pot], groups[a][pot]];
    }
  }
  return shuffle(groups, rng).map((group) => group.map((team) => team.name));
}

export function groupRounds(groups) {
  return [[[0, 3], [1, 2]], [[0, 2], [3, 1]], [[0, 1], [2, 3]]]
    .map((round) => groups.flatMap((group) => round.map(([a, b]) => [group[a], group[b]])));
}

export function leagueRounds(teams, rng = random) {
  if (teams.length !== 36) throw new Error('Champions Cup requires 36 clubs');
  const circle = shuffle(teams.map(({ name }) => name), rng);
  return Array.from({ length: 8 }, () => {
    const round = Array.from({ length: 18 }, (_, i) => [circle[i], circle[35 - i]]);
    circle.splice(1, 0, circle.pop());
    return round;
  });
}

export function seedOrder(size) {
  let seeds = [1];
  for (let count = 2; count <= size; count *= 2) {
    seeds = seeds.flatMap((seed) => [seed, count + 1 - seed]);
  }
  return seeds;
}

export function pairAdjacent(names) {
  return Array.from({ length: names.length / 2 }, (_, i) => names.slice(i * 2, i * 2 + 2));
}

export function worldBracket(qualified, groups) {
  const groupOf = new Map(groups.flatMap((group, i) => group.map((name) => [name, i])));
  const top = qualified.slice(0, 16);
  const lower = qualified.slice(16).reverse();
  const assigned = new Map();
  function place(seed, seen) {
    for (const opponent of lower) {
      if (groupOf.get(opponent) === groupOf.get(seed) || seen.has(opponent)) continue;
      seen.add(opponent);
      if (!assigned.has(opponent) || place(assigned.get(opponent), seen)) {
        assigned.set(opponent, seed);
        return true;
      }
    }
    return false;
  }
  for (const seed of top) {
    if (!place(seed, new Set())) throw new Error('No valid World Cup knockout bracket');
  }
  const opponentOf = new Map([...assigned].map(([opponent, seed]) => [seed, opponent]));
  return pairAdjacent(seedOrder(32).map((seed) =>
    seed <= 16 ? top[seed - 1] : opponentOf.get(top[32 - seed])));
}
