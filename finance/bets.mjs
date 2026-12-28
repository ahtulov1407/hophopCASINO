import { potentialPayout } from './payout.mjs';

export function marketCategory(id) {
  if (['1', 'X', '2'].includes(id)) return '1X2';
  if (/^score:(?:[0-6]:[0-6]|other)$/.test(id)) return 'score';
  if (/^(over|under):[0-5]\.5$/.test(id)) return 'total';
  if (/^btts:(yes|no)$/.test(id)) return 'btts';
  throw new Error('Unknown outcome');
}

export function winningMarkets([a, b]) {
  const winners = new Set([
    a > b ? '1' : a < b ? '2' : 'X',
    a <= 6 && b <= 6 ? `score:${a}:${b}` : 'score:other',
    a && b ? 'btts:yes' : 'btts:no',
  ]);
  for (let i = 0; i < 6; i++) winners.add(`${a + b > i ? 'over' : 'under'}:${i}.5`);
  return winners;
}

export function quoteBet(stage, match, outcome, amount) {
  const market = stage?.prepared?.[match]?.markets.find(({ id }) => id === outcome);
  if (!market) throw new Error('Prepare the match before placing a bet');
  return {
    category: marketCategory(outcome), outcome, amount, probability: market.probability,
    odds: market.odds, potential: potentialPayout(amount, market.probability),
  };
}
