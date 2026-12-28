import { blackjack, blackjackActions, blackjackDecision, blackjackMove, points } from '../cards/blackjack.mjs';
import { rank, shuffledDeck } from '../cards/deck.mjs';

import { reviewCache, reviewDecision } from '../cards/blackjack-review.mjs';

const strategies = ['heuristic', 'stand17', 'errors10', 'exact'];
const hands = Number(process.argv[2] ?? 10_000_000);
const selections = process.argv[3] ? [process.argv[3]] : strategies;
if (!Number.isSafeInteger(hands) || hands < 2 || selections.some((id) => !strategies.includes(id))) {
  throw new Error('Usage: node tests/cards-qualification.mjs [hands >= 2] [heuristic|stand17|errors10|exact]');
}

function seeded(seed) {
  let word = seed;
  return (limit) => {
    const bound = 2 ** 32 - (2 ** 32 % limit);
    let next;
    do {
      word ^= word << 13;
      word ^= word >>> 17;
      word ^= word << 5;
      next = word >>> 0;
    } while (next >= bound);
    return next % limit;
  };
}

function select(state, legal) {
  const { cards } = state.hands[state.active];
  const { soft, total } = points(cards);
  const up = rank(state.dealer[0]);
  const first = rank(cards[0]);
  if (legal.includes('surrender') && !soft && ((total === 16 && up >= 9) || (total === 15 && up >= 10 && up <= 13))) {
    return 'surrender';
  }
  if (legal.includes('split') &&
      (first === 14 || (first === 8 && up < 14) || (first === 9 && [2, 3, 4, 5, 6, 8, 9].includes(up)) ||
       (first === 7 && up <= 8) || (first === 6 && up <= 6) || (first === 4 && [5, 6].includes(up)) ||
       (first <= 3 && up <= 7))) return 'split';
  if (legal.includes('double') && (soft ?
    (total >= 13 && total <= 18 && up >= (total >= 17 ? 3 : total >= 15 ? 4 : 5) && up <= 6) :
    (total === 11 || (total === 10 && up < 10) || (total === 9 && up <= 6)))) return 'double';
  if (soft) return total > 18 || (total === 18 && up <= 8) ? 'stand' : 'hit';
  if (total >= 17 || (total >= 13 && up <= 6) || (total === 12 && up >= 4 && up <= 6)) return 'stand';
  return 'hit';
}

for (const strategy of selections) {
  const seed = 0x3276ea91;
  const draw = seeded(seed);
  const errors = seeded(0x102fc431);
  let revenues = 0;
  let turnover = 0;
  let net = 0;
  let netSquares = 0;
  let payoutSquares = 0;
  let debitSquares = 0;
  let cross = 0;
  let cache;
  let up = 0;
  let until = 0;
  for (let i = 0; i < hands; i++) {
    const deck = shuffledDeck(1, draw);
    if (strategy === 'exact') {
      if (i === until) {
        up++;
        until = up === 10 ? hands : Math.round(hands * up / 13);
        while (until <= i && up < 10) until = Math.round(hands * ++up / 13);
        cache = reviewCache(up);
      }
      const representative = up === 1 ? 12 : up - 2;
      const at = deck.indexOf(representative);
      [deck[1], deck[at]] = [deck[at], deck[1]];
    }
    const state = blackjack(100, 100000, deck, 0);
    while (state.phase !== 'COMPLETED') {
      const legal = blackjackActions(state, 100000);
      const action = strategy === 'exact' ? reviewDecision({ ...blackjackDecision(state, 100000), surrenderValue: -0.5 }, cache).best :
        strategy === 'stand17' ? points(state.hands[state.active].cards).total >= 17 ? 'stand' : 'hit'
        : strategy === 'errors10' && errors(10) === 0 ? legal[errors(legal.length)] : select(state, legal);
      blackjackMove(state, action, 100000, 0);
    }
    const debit = state.hands.reduce((sum, hand) => sum + hand.stake, 0) / 100;
    const returned = state.returned / 100;
    const profit = returned - debit;
    net += profit;
    netSquares += profit ** 2;
    revenues += returned;
    turnover += debit;
    payoutSquares += returned ** 2;
    debitSquares += debit ** 2;
    cross += debit * returned;
  }
  const initial = 1 + net / hands;
  const total = revenues / turnover;
  const initialError = Math.sqrt((netSquares - net ** 2 / hands) / (hands - 1) / hands);
  const totalError = Math.sqrt((payoutSquares - 2 * total * cross + total ** 2 * debitSquares) /
    (hands - 1) / hands) / (turnover / hands);
  const bounds = (value, error) => [value - 1.96 * error, value + 1.96 * error];
  console.log(JSON.stringify({ strategy, seed, hands, initial, initial95: bounds(initial, initialError),
    total, total95: bounds(total, totalError), net, turnover, returns: revenues }));
}
