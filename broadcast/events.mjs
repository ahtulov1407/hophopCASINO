import { broadcastRandom, generatorVersion, periods } from './timeline.mjs';
import { attackDirection, center, chooseAction, clamp, defensiveRead, pitchPoint, progress } from './tactics.mjs';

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
        goalTimes[index].push({ side, draw: rng() });
      }
    });
  }
  const activity = teams.map(intensity);
  const curl = () => (rng() < 0.5 ? -1 : 1) * (0.18 + rng() * 0.55);
  for (const [index, period] of windows.entries()) {
    const draws = goalTimes[index].sort((a, b) => a.draw - b.draw);
    const spacing = (period.end - period.start - 5) / Math.max(1, draws.length);
    const goals = draws.map(({ side, draw }, i) => ({
      side, at: period.start + 2.5 + (draws.length === 1 ? draw : i + 0.22 + draw * 0.56) * spacing,
    }));
    const pace = 1.65 + activity.reduce((a, b) => a + b, 0);
    let side = index % 2;
    let ball = center;
    let last = period.start;
    let lastType;
    function play(at, type, point, properties = {}) {
      add(at, type, period, { side, owner: side, ball: point, ...properties });
      ball = point;
      last = at;
      lastType = type;
    }
    play(period.start, 'KICK_OFF', center, { motion: 'reset' });
    function fill(until) {
      for (let at = last + 1.25; at + 0.95 < until; at += pace * (0.62 + rng() * 0.8)) {
        const direction = attackDirection(side, period.name);
        const x = progress(direction, ball);
        if (lastType === 'CORNER') {
          play(at, 'PASS', pitchPoint(direction, 92, 29 + rng() * 10),
            { motion: 'cross', curve: curl(), reason: 'corner-delivery' });
          continue;
        }
        const defense = teams[1 - side];
        const { pressure, lane, markers } = defensiveRead(ball, direction, defense, rng);
        const roll = rng();
        if (pressure > 0.49 && roll < 0.29) {
          const presser = 1 - side;
          play(at, 'PRESS', ball, { side: presser, lane });
          const won = rng() < clamp(0.28 + (defense.DEF - teams[side].STB) / 210 + pressure * 0.26, 0.15, 0.75);
          if (won) side = presser;
          play(at + 0.52, won ? 'TACKLE_WON' : 'TACKLE_MISSED', ball, { side: presser, lane });
          continue;
        }
        const action = chooseAction({ ball, direction, pressure, markers }, rng);
        if (roll > 0.96 && pressure > 0.47) {
          play(at, 'FOUL', ball, { side: 1 - side });
          play(at + 0.58, 'FREE_KICK', ball);
        } else if (roll > 0.82 && x > 60 && action.type === 'PASS' &&
                   progress(direction, action.ball) - x > 9) {
          play(at, 'OFFSIDE', action.ball, { motion: action.motion });
          side = 1 - side;
          play(at + 0.55, 'FREE_KICK', ball);
        } else if (action.type === 'SHOT') {
          const outcome = rng();
          if (outcome < 0.58) {
            play(at, 'SHOT', ball, { reason: action.reason });
            side = 1 - side;
            play(at + 0.72, 'SAVE', pitchPoint(direction, 101.5, 32 + rng() * 4),
              { motion: 'shot', curve: rng() < 0.4 ? curl() : 0 });
          } else {
            play(at, 'ATTACK', ball, { reason: action.reason });
            play(at + 0.62, 'SHOT_WIDE', pitchPoint(direction, 105, rng() < 0.5 ? 26 : 42),
              { owner: null, motion: 'shot', curve: curl() });
            if (outcome > 0.81) {
              play(at + 0.90, 'CORNER', pitchPoint(direction, 104.7, ball[1] < 34 ? 0.7 : 67.3),
                { motion: 'reset' });
            } else {
              side = 1 - side;
              play(at + 0.90, 'FREE_KICK', pitchPoint(direction, 99.5, 34), { motion: 'reset' });
            }
          }
        } else if (action.type === 'PASS' && pressure > 0.60 && roll < 0.42) {
          side = 1 - side;
          play(at, 'INTERCEPTION', [ball[0] + (action.ball[0] - ball[0]) * 0.64,
            ball[1] + (action.ball[1] - ball[1]) * 0.64],
          { motion: action.motion, reason: 'cut-lane', lane: action.ball });
        } else {
          const motion = action.motion ?? 'carry';
          play(at, action.type, action.ball, {
            motion, reason: action.reason, ...(motion === 'cross' || (motion === 'long' && rng() < 0.45) ? { curve: curl() } : {}),
          });
        }
      }
    }
    for (const [i, { at, side }] of goals.entries()) {
      const lead = Math.min(0.91, (at - last) * 0.33);
      fill(at - lead - 0.15);
      const direction = attackDirection(side, period.name);
      add(at - lead, 'SHOT', period, { side, owner: side, ball: pitchPoint(direction, 88, 27 + rng() * 14),
        motion: 'long', reason: 'committed-chance' });
      add(at, 'GOAL', period, { side, owner: null, ball: pitchPoint(direction, 105.15, 31.7 + rng() * 4.6),
        motion: 'shot', curve: rng() < 0.55 ? curl() : 0 });
      const next = goals[i + 1]?.at ?? period.end;
      restartAfterGoal(at + Math.min(2.2, (next - at) * 0.38), 1 - side);
    }
    function restartAfterGoal(at, team) {
      side = team;
      play(at, 'KICK_OFF', center, { motion: 'reset' });
    }
    fill(period.end);
    if (index === 0 || index === 2) {
      add(period.end, 'HALF_TIME', period, { owner: null, ball: [52.5, 34] });
    } else if (index === 1) {
      add(period.end, 'REGULATION_END', period, { owner: null, ball: [52.5, 34] });
      if (result.extraTime) add(period.end, 'EXTRA_TIME', period, { owner: null });
    }
  }
  const playEnd = windows.at(-1).end;
  if (kicks.length) {
    add(playEnd, 'PENALTY_SHOOTOUT', null,
      { side: kicks[0].side, reconstructed, owner: null, ball: [94, 34], motion: 'reset' });
    for (const [index, kick] of kicks.entries()) {
      add(playEnd + index * 3 + (index ? 0.38 : 0), 'PENALTY_READY', null,
        { side: kick.side, ball: [94, 34], motion: 'reset' });
      add(playEnd + (index + 1) * 3, 'PENALTY_KICK', null,
        { ...kick, ball: kick.scored ? [105.15, 34] : [104.7, 40], motion: 'shot' });
    }
  }
  const duration = playEnd + kicks.length * 3;
  add(duration, 'FULL_TIME', null, { owner: null });
  events.sort((a, b) => a.at - b.at);
  return { matchId, seed, version: generatorVersion, duration, periods: windows, events, reconstructed };
}
