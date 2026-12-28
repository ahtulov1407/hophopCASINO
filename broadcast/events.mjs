import { broadcastRandom, generatorVersion, periods } from './timeline.mjs';

const isScore = (pair) => Array.isArray(pair) && pair.length === 2 &&
  pair.every((value) => Number.isSafeInteger(value) && value >= 0);
const rating = (value) => Number.isInteger(value) && value >= 1 && value <= 100;
const validTeam = (team) => typeof team?.name === 'string' && team.name.length &&
  [team.ATK, team.DEF, team.STB, team.FRM].every(rating) &&
  (Array.isArray(team.UNP)
    ? team.UNP.length === 2 && team.UNP.every(rating) && team.UNP[0] <= team.UNP[1]
    : rating(team.UNP));

function reconstructPenalties({ goals, kicks }) {
  const total = kicks[0] + kicks[1];
  const winner = goals[0] > goals[1] ? 0 : 1;
  const baseCount = Math.min(total, 10);
  const extraPairs = (total - baseCount) / 2;
  const path = [];
  function choose(hits, n) {
    if (n === baseCount) {
      if (!extraPairs) return hits.every((hit, side) => hit === goals[side]);
      return hits[0] === hits[1] && goals[winner] === goals[1 - winner] + 1 &&
        goals[1 - winner] - hits[0] >= 0 && goals[1 - winner] - hits[0] < extraPairs;
    }
    const side = n % 2;
    const attempts = [Math.ceil((n + 1) / 2), Math.floor((n + 1) / 2)];
    for (const scored of [true, false]) {
      const next = [...hits];
      next[side] += Number(scored);
      if (next[side] > goals[side] || (!extraPairs && next[side] + kicks[side] - attempts[side] < goals[side])) continue;
      const clinched = next.some((g, i) => g > next[1 - i] + 5 - attempts[1 - i]);
      if (clinched !== (n + 1 === total)) continue;
      path.push({ side, scored });
      if (choose(next, n + 1)) return true;
      path.pop();
    }
    return false;
  }
  if (!choose([0, 0], 0)) throw new Error('Legacy shootout cannot be reconstructed');
  const hitsBeforeSuddenDeath = path.filter(({ side, scored }) => side === 0 && scored).length;
  for (let pair = 0; pair < extraPairs; pair++) {
    for (const side of [0, 1]) path.push({
      side, scored: pair < goals[1 - winner] - hitsBeforeSuddenDeath ||
        (pair === extraPairs - 1 && side === winner),
    });
  }
  return path;
}

function shootoutSequence(result) {
  if (!result.penalties) return { kicks: [], reconstructed: false };
  const { goals, kicks } = result.penalties;
  if (!isScore(goals) || !isScore(kicks) || goals.some((goal, i) => goal > kicks[i]) ||
      goals[0] === goals[1] || !kicks[1] || kicks[0] < kicks[1] || kicks[0] > kicks[1] + 1 ||
      (kicks[0] > 5 && kicks[0] !== kicks[1])) throw new Error('Invalid shootout totals');
  const sequence = result.penaltyKicks ?? reconstructPenalties(result.penalties);
  const seen = [0, 0];
  const hits = [0, 0];
  sequence.forEach(({ side, scored }, i) => {
    if (side !== i % 2 || typeof scored !== 'boolean') throw new Error('Invalid shootout sequence');
    seen[side]++;
    hits[side] += Number(scored);
    const done = i < 10
      ? hits.some((g, team) => g > hits[1 - team] + 5 - seen[1 - team])
      : side === 1 && hits[0] !== hits[1];
    if (done !== (i === sequence.length - 1)) throw new Error('Invalid shootout ending');
  });
  if (seen.some((count, side) => count !== kicks[side] || hits[side] !== goals[side])) {
    throw new Error('Shootout sequence does not match the result');
  }
  return { kicks: sequence, reconstructed: !result.penaltyKicks };
}

const picked = (rng, probability) => Number(rng() >= probability);
const target = (side, progress, y) => [side === 0 ? progress : 105 - progress, y];
const intensity = ({ ATK, DEF, STB, FRM, UNP }) =>
  (ATK + DEF + STB + FRM + (Array.isArray(UNP) ? (UNP[0] + UNP[1]) / 2 : UNP)) / 500;

export function createTimeline({ matchId, seed, teams, result }) {
  if (typeof matchId !== 'string' || !matchId || !['string', 'number'].includes(typeof seed) ||
      (typeof seed === 'number' && !Number.isFinite(seed)) ||
      !Array.isArray(teams) || teams.length !== 2 || !teams.every(validTeam) || !isScore(result?.regulation) ||
      (result.extraTime !== null && !isScore(result.extraTime))) throw new Error('Invalid broadcast input');
  const finalScore = result.regulation.map((goals, i) => goals + (result.extraTime?.[i] ?? 0));
  const decision = result.penalties?.goals ?? finalScore;
  if ((result.extraTime && result.regulation[0] !== result.regulation[1]) ||
      (result.penalties && (!result.extraTime || finalScore[0] !== finalScore[1])) ||
      (result.finalScore && finalScore.some((value, i) => value !== result.finalScore[i])) ||
      result.winner !== (decision[0] === decision[1] ? null : decision[0] > decision[1] ? 0 : 1)) {
    throw new Error('Inconsistent score');
  }
  const { kicks, reconstructed } = shootoutSequence(result);
  const rng = broadcastRandom(matchId, seed);
  const windows = periods(Boolean(result.extraTime));
  const events = [];
  function add(at, type, period, properties = {}) {
    const minute = period
      ? Math.min(period.minute + period.minutes, period.minute + Math.floor(
        (at - period.start) * period.minutes / (period.end - period.start)))
      : windows.at(-1).minute + windows.at(-1).minutes;
    events.push({ at, type, minute, phase: period?.name ?? 'post', ...properties });
  }
  const goalTimes = windows.map(() => []);
  for (const [phase, score] of [result.regulation, result.extraTime ?? [0, 0]].entries()) {
    score.forEach((goals, side) => {
      for (let i = 0; i < goals; i++) {
        const index = phase * 2 + picked(rng, 0.5);
        const period = windows[index];
        goalTimes[index].push({ side, at: period.start + 3 + rng() * (period.end - period.start - 6) });
      }
    });
  }
  const activity = teams.map(intensity);
  const edge = (self, other) => self.ATK + self.FRM * 0.35 + self.STB * 0.2 - other.DEF * 0.28;
  const advantages = [edge(teams[0], teams[1]), edge(teams[1], teams[0])];
  const homeShare = Math.max(0.25, Math.min(0.75, 0.5 + (advantages[0] - advantages[1]) / 260));
  for (const [index, period] of windows.entries()) {
    const goals = goalTimes[index].sort((a, b) => a.at - b.at);
    const pace = 1.65 + activity.reduce((a, b) => a + b, 0);
    let side = index % 2;
    add(period.start, 'KICK_OFF', period, { side, ball: [52.5, 34], owner: side });
    for (let at = period.start + 2; at < period.end - 1; at += pace * (0.55 + rng())) {
      if (goals.some((goal) => Math.abs(at - goal.at) < 2.8)) continue;
      if (rng() < 0.27) {
        side = 1 - side;
        add(at, 'INTERCEPTION', period, { side, owner: side, ball: target(side, 27 + rng() * 43, 13 + rng() * 42) });
        continue;
      }
      if (rng() < 0.12) side = picked(rng, homeShare);
      const roll = rng();
      const y = 9 + rng() * 50;
      const actions = [
        [0.44, 'PASS', 23 + rng() * 58], [0.63, 'ATTACK', 76 + rng() * 10],
        [0.73, 'FOUL', 50], [0.79, 'OFFSIDE', 87], [0.86, 'CORNER', 104.7],
        [0.93, 'SHOT_WIDE', 104.5], [1, 'SHOT', 91],
      ];
      const [, type, x] = actions.find(([limit]) => roll < limit);
      const point = type === 'CORNER' ? target(side, x, y < 34 ? 0.7 : 67.3) :
        type === 'SHOT_WIDE' ? target(side, x, y < 34 ? 25 : 43) : target(side, x, y);
      add(at, type, period, { side, owner: side, ball: point });
      if (type === 'SHOT') {
        add(at + 0.55, 'SAVE', period, { side: 1 - side, owner: 1 - side, ball: target(side, 102, 34) });
        side = 1 - side;
      } else if (type === 'FOUL') {
        side = 1 - side;
        add(at + 0.55, 'FREE_KICK', period, { side, owner: side, ball: point });
      } else if (type === 'OFFSIDE' || type === 'SHOT_WIDE') {
        side = 1 - side;
        add(at + 0.55, type === 'OFFSIDE' ? 'FREE_KICK' : 'PASS', period,
          { side, owner: side, ball: type === 'OFFSIDE' ? point : target(side, 11, 34) });
      }
    }
    for (const [i, { at, side }] of goals.entries()) {
      const space = at - (goals[i - 1]?.at ?? period.start);
      const lead = Math.min(1.05, space * 0.45);
      add(at - lead, 'SHOT', period, { side, owner: side, ball: target(side, 89, 28 + rng() * 12) });
      add(at, 'GOAL', period, { side, owner: side, ball: target(side, 105.15, 31.7 + rng() * 4.6) });
      const next = goals[i + 1]?.at ?? period.end;
      if (next - at > 0.8) {
        add(at + Math.min(0.9, (next - at) * 0.3), 'KICK_OFF', period,
          { side: 1 - side, owner: 1 - side, ball: [52.5, 34] });
      }
    }
    if (index === 0 || index === 2) {
      add(period.end, 'HALF_TIME', period, { owner: null, ball: [52.5, 34] });
    } else if (index === 1) {
      add(period.end, 'REGULATION_END', period, { owner: null, ball: [52.5, 34] });
      if (result.extraTime) add(period.end, 'EXTRA_TIME', period, { owner: null });
    }
  }
  const playEnd = windows.at(-1).end;
  if (kicks.length) {
    add(playEnd, 'PENALTY_SHOOTOUT', null, { reconstructed, owner: null, ball: [94, 34] });
    for (const [index, kick] of kicks.entries()) {
      add(playEnd + index * 3, 'PENALTY_READY', null, { side: kick.side, ball: [94, 34] });
      add(playEnd + (index + 1) * 3, 'PENALTY_KICK', null,
        { ...kick, ball: kick.scored ? [105.15, 34] : [104.7, 40] });
    }
  }
  const duration = playEnd + kicks.length * 3;
  add(duration, 'FULL_TIME', null, { owner: null });
  events.sort((a, b) => a.at - b.at);
  return { matchId, seed, version: generatorVersion, duration, periods: windows, events, reconstructed };
}
