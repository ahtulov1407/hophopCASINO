import { createCasino } from '../finance/casino.mjs';
import { draw, evaluate, modes } from './r03/draw.mjs';

export const stakes = [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

export async function connectRoyalBank(user) {
  const { bank } = await createCasino(user);
  return {
    ...bank,
    spin(operation, count, stake) {
      if (!modes.includes(count) || !stakes.includes(stake)) throw new RangeError('Invalid bet');
      return bank.settleSpin('royal-family', operation, BigInt(count * stake), () => {
        const board = draw(count);
        const result = evaluate(board, count, stake);
        const payout = (BigInt(result.ordinary + result.jackpot) + 99n) / 100n;
        return { board, result, payout };
      }, { interestPercent: 1n });
    },
  };
}
