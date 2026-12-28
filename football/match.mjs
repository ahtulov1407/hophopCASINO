import { integer, random } from './random.mjs';
import { strength } from './teams.mjs';

const clampForm = (form) => Math.min(100, Math.max(10, form));

export function initialForm(team, rng = random) {
  return clampForm(team.FRM + integer(-10, 10, rng));
}

export function nextForm(team, opponent, outcome) {
  return clampForm(team.FRM + outcome * Math.round(strength(opponent) / 10));
}

export function lockMatch(first, second, rng = random) {
  return [first, second].map((team) => ({
    ...team,
    UNP: Array.isArray(team.UNP) ? integer(...team.UNP, rng) : team.UNP,
  }));
}

export function goalModel(team, opponent) {
  if (!Number.isInteger(team.UNP) || team.UNP < 1 || team.UNP > 100) {
    throw new Error('Match UNP must be locked before use');
  }
  return {
    mean: 1.3 * team.ATK / opponent.DEF * (1 + 0.006 * (team.FRM - 75)),
    stability: 0.5 * (100 - team.STB) / 100,
    unpredictability: 0.6 * team.UNP / 100,
  };
}

function intensity({ mean, stability, unpredictability }, rng) {
  return mean * (1 + stability * (rng() + rng() - 1)) *
    (1 + unpredictability * (2 * rng() - 1));
}

function poisson(mean, rng) {
  const threshold = Math.exp(-mean);
  let product = 1;
  let goals = 0;
  while ((product *= 1 - rng()) > threshold) goals++;
  return goals;
}

export function penalties(first, second, rng = random, sequence) {
  const chances = [first, second].map(({ STB }) => (60 + 0.2 * STB) / 100);
  const kicks = [0, 0];
  const goals = [0, 0];
  function kick(side) {
    kicks[side]++;
    const scored = rng() < chances[side];
    goals[side] += Number(scored);
    sequence?.push({ side, scored });
  }
  for (let round = 0; round < 5; round++) {
    for (const side of [0, 1]) {
      kick(side);
      if (goals.some((score, i) => score > goals[1 - i] + 5 - kicks[1 - i])) {
        return { goals, kicks };
      }
    }
  }
  while (goals[0] === goals[1]) {
    kick(0);
    kick(1);
  }
  return { goals, kicks };
}

export function simulateMatch([first, second], knockout, rng = random) {
  const rates = [intensity(goalModel(first, second), rng), intensity(goalModel(second, first), rng)];
  const regulation = rates.map((rate) => poisson(rate, rng));
  const result = {
    rates, regulation, extraTime: null, finalScore: [...regulation], penalties: null, winner: null,
  };
  if (knockout && regulation[0] === regulation[1]) {
    result.extraTime = rates.map((rate) => poisson(rate / 3, rng));
    result.finalScore = regulation.map((goals, side) => goals + result.extraTime[side]);
    if (result.finalScore[0] === result.finalScore[1]) {
      result.penaltyKicks = [];
      result.penalties = penalties(first, second, rng, result.penaltyKicks);
    }
  }
  const decidedBy = result.penalties?.goals ?? result.finalScore;
  if (decidedBy[0] !== decidedBy[1]) result.winner = decidedBy[0] > decidedBy[1] ? 0 : 1;
  return result;
}
