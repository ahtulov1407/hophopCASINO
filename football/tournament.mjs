import { initialForm, lockMatch, nextForm, simulateMatch } from './match.mjs';
import { calculateMarkets } from './probabilities.mjs';
import { random, shuffle } from './random.mjs';
import { drawGroups, groupRounds, leagueRounds, pairAdjacent, seedOrder, worldBracket } from './schedule.mjs';
import { compareOverall, standings } from './standings.mjs';

const knockoutStages = {
  world: ['round-of-32', 'round-of-16', 'quarterfinals', 'semifinals', 'third-place', 'final'],
  champions: ['playoffs', 'round-of-16', 'quarterfinals', 'semifinals', 'final'],
};

const league = (stage) => stage.id.startsWith('round:');
const winner = ({ teams, result }) => teams[result.winner];
const loser = ({ teams, result }) => teams[1 - result.winner];

export function createTournament(format, roster, rng = random) {
  if (!Object.hasOwn(knockoutStages, format)) throw new Error('Unknown tournament format');
  const teams = Object.fromEntries(roster.map((team) => [
    team.name, { ...team, FRM: initialForm(team, rng) },
  ]));
  if (Object.keys(teams).length !== roster.length) throw new Error('Duplicate team name');
  const groups = format === 'world' ? drawGroups(roster, rng) : null;
  const schedule = groups ? groupRounds(groups) : leagueRounds(roster, rng);
  const lottery = Object.fromEntries(shuffle(Object.keys(teams), rng).map((name, i) => [name, i]));
  return {
    version: 1, format, teams, groups, lottery, cursor: 0, champion: null, thirdPlace: null,
    qualification: null,
    stages: [
      ...schedule.map((fixtures, i) => ({ id: `round:${i + 1}`, fixtures })),
      ...knockoutStages[format].map((id) => ({ id, fixtures: null })),
    ],
  };
}

export function tournamentTables(state) {
  const fixtures = state.stages.filter(league).flatMap((stage) => stage.results ?? []);
  return (state.groups ?? [Object.keys(state.teams)])
    .map((names) => standings(names, fixtures, state.lottery));
}

function replaceStage(state, index, stage) {
  const stages = [...state.stages];
  stages[index] = stage;
  return { ...state, stages };
}

export function prepareStage(state, rng = random) {
  const stage = state.stages[state.cursor];
  if (!stage || stage.prepared) return state;
  const prepared = stage.fixtures.map(([a, b]) => {
    const locked = lockMatch(state.teams[a], state.teams[b], rng);
    return { locked, markets: calculateMarkets(locked) };
  });
  return replaceStage(state, state.cursor, { ...stage, prepared });
}

function qualify(state) {
  const tables = tournamentTables(state);
  if (state.format === 'world') {
    const compare = (a, b) => compareOverall(a, b) || state.lottery[a.name] - state.lottery[b.name];
    const namesAt = (rank) => tables.map((table) => table[rank]).sort(compare).map(({ name }) => name);
    const qualification = [...namesAt(0), ...namesAt(1), ...namesAt(2).slice(0, 8)];
    return { qualification, fixtures: worldBracket(qualification, state.groups) };
  }
  const qualification = tables[0].slice(0, 24).map(({ name }) => name);
  const fixtures = qualification.slice(8, 16).map((name, i) => [name, qualification[23 - i]]);
  return { qualification, fixtures };
}

export function advanceStage(state, { skip = false, rng = random } = {}) {
  if (!state.stages[state.cursor]) return state;
  if (!skip) state = prepareStage(state, rng);
  const stage = state.stages[state.cursor];
  const lockedMatches = stage.prepared?.map(({ locked }) => locked) ??
    stage.fixtures.map(([a, b]) => lockMatch(state.teams[a], state.teams[b], rng));
  const knockout = !league(stage);
  const teams = { ...state.teams };
  const results = stage.fixtures.map((names, i) => {
    const locked = lockedMatches[i];
    const result = simulateMatch(locked, knockout, rng);
    for (const [side, name] of names.entries()) {
      const outcome = result.winner === null ? 0 : result.winner === side ? 1 : -1;
      teams[name] = { ...teams[name], FRM: nextForm(locked[side], locked[1 - side], outcome) };
    }
    return { teams: names, locked, result };
  });
  let next = replaceStage(state, state.cursor, { id: stage.id, fixtures: stage.fixtures, results, skipped: skip });
  next = { ...next, teams, cursor: state.cursor + 1 };
  const upcoming = next.stages[next.cursor];
  if (!upcoming) return { ...next, champion: winner(results[0]) };
  if (league(upcoming)) return next;

  let fixtures;
  if (!knockout) {
    const qualified = qualify(next);
    next = { ...next, qualification: qualified.qualification };
    fixtures = qualified.fixtures;
  } else if (stage.id === 'playoffs') {
    const seeds = [...next.qualification.slice(0, 8), ...results.map(winner).reverse()];
    fixtures = pairAdjacent(seedOrder(16).map((seed) => seeds[seed - 1]));
  } else if (upcoming.id === 'third-place') {
    fixtures = [results.map(loser)];
    next = replaceStage(next, next.cursor + 1, {
      ...next.stages[next.cursor + 1], fixtures: [results.map(winner)],
    });
  } else if (stage.id === 'third-place') {
    return { ...next, thirdPlace: winner(results[0]) };
  } else {
    fixtures = pairAdjacent(results.map(winner));
  }
  return replaceStage(next, next.cursor, { ...upcoming, fixtures });
}
