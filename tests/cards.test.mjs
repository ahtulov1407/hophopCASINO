import assert from 'node:assert/strict';
import test from 'node:test';
import { blackjack, blackjackActions, blackjackMove, blackjackView, points } from '../cards/blackjack.mjs';
import { assertDeck, shuffledDeck } from '../cards/deck.mjs';
import { bestHand, compareRanks, rankFive } from '../cards/poker-rank.mjs';
import { poker, pokerActions, pokerMove, pokerView } from '../cards/poker.mjs';
import { botMove } from '../cards/coach.mjs';

const ordered = (...prefix) => [...prefix, ...Array.from({ length: 52 }, (_, i) => i)
  .filter((i) => !prefix.includes(i))];
const now = 100_000;

test('CardEngine: 52 unique cards, injected Fisher–Yates, multiple decks and duplicate rejection', () => {
  const identity = shuffledDeck(2, (limit) => limit - 1);
  assert.deepEqual(identity, Array.from({ length: 104 }, (_, i) => i));
  assertDeck(identity, 2);
  assert.throws(() => assertDeck([...identity.slice(0, 103), 0], 2));
  assert.equal(new Set(shuffledDeck()).size, 52);
});

test('Blackjack: all 1326 starting pairs and exact natural probability', () => {
  let total = 0;
  let naturals = 0;
  for (let a = 0; a < 52; a++) {
    for (let b = a + 1; b < 52; b++) {
      const expected = (a % 13 === 12 && b % 13 >= 8 && b % 13 <= 11) ||
        (b % 13 === 12 && a % 13 >= 8 && a % 13 <= 11);
      const actual = points([a, b]).total === 21;
      assert.equal(actual, expected);
      naturals += Number(actual);
      total++;
    }
  }
  assert.equal(total, 1326);
  assert.equal(naturals, 64);
  assert.equal((100 * naturals / total).toFixed(4), '4.8265');
});

test('Blackjack: dealer peek before actions, paid natural and two naturals push', () => {
  const dealerNatural = blackjack(100, 100, ordered(0, 12, 14, 8), now);
  assert.equal(dealerNatural.phase, 'COMPLETED');
  assert.equal(dealerNatural.returned, 0);
  assert.deepEqual(blackjackActions(dealerNatural, 1000), []);
  const playerNatural = blackjack(100, 100, ordered(12, 0, 8, 1), now);
  assert.equal(playerNatural.returned, 250);
  const twoNaturals = blackjack(100, 100, ordered(12, 25, 8, 21), now);
  assert.equal(twoNaturals.returned, 100);
});

test('Blackjack: S17, surrender, double/push, split aces and equal ten-point cards', () => {
  const surrender = blackjack(300, 300, ordered(8, 21, 0, 13), now);
  assert.deepEqual(blackjackView(surrender, 0).dealer, [21, null]);
  assert.deepEqual(blackjackActions(surrender, 0), ['stand', 'hit', 'surrender']);
  blackjackMove(surrender, 'surrender', 0, now + 1);
  assert.equal(surrender.returned, 150);
  const double = blackjack(100, 100, ordered(0, 12, 3, 4, 8), now);
  assert.equal(blackjackMove(double, 'double', 100, now + 1), 100);
  assert.equal(double.dealer.length, 2);
  assert.equal(double.returned, 200);
  const aces = blackjack(100, 100, ordered(12, 5, 25, 21, 8, 9), now);
  blackjackMove(aces, 'split', 100, now + 1);
  assert.equal(aces.returned, 400);
  assert.ok(aces.hands.every((hand) => hand.cards.length === 2 && !hand.natural));
  const tens = blackjack(100, 100, ordered(8, 5, 9, 21, 0, 1), now);
  blackjackMove(tens, 'split', 100, now + 1);
  assert.ok(blackjackActions(tens, 100).includes('double'));
  assert.ok(!blackjackActions(tens, 100).includes('split'));
  assert.ok(!blackjackActions(tens, 100).includes('surrender'));
});

test('Poker: exact 2,598,960 five-card combinations match the complete distribution', () => {
  const counts = Array(10).fill(0);
  for (let a = 0; a < 48; a++)
    for (let b = a + 1; b < 49; b++)
      for (let c = b + 1; c < 50; c++)
        for (let d = c + 1; d < 51; d++)
          for (let e = d + 1; e < 52; e++) counts[rankFive([a, b, c, d, e]).category]++;
  assert.deepEqual(counts, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 36, 4]);
});

test('Poker: wheel, kicker, ties and mandatory Omaha 2+3', () => {
  assert.deepEqual(rankFive([12, 13, 27, 41, 3]), { category: 4, key: [5] });
  assert.equal(compareRanks(rankFive([12, 13, 27, 41, 3]), rankFive([25, 0, 14, 28, 42])), 0);
  assert.ok(compareRanks(rankFive([0, 13, 25, 35, 44]), rankFive([0, 13, 24, 35, 44])) > 0);
  const board = [8, 9, 10, 11, 12];
  assert.equal(bestHand('holdem', [13, 27], board).category, 9);
  const omaha = bestHand('omaha', [13, 27, 41, 30], board);
  assert.equal(omaha.cards.filter((card) => board.includes(card)).length, 3);
  assert.ok(omaha.category < 9);
});

test('Poker: incomplete all-in, no reopening for prior raiser, side pots and hidden state', () => {
  const state = poker({ variant: 'holdem', dealer: 0, bb: 10, stacks: [70, 27, 100], deck: ordered() });
  assert.deepEqual(pokerActions(state).raise, { min: 20, max: 70 });
  pokerMove(state, 'raise', 20);
  assert.deepEqual(pokerActions(state).raise, { min: 27, max: 27 });
  pokerMove(state, 'all-in');
  assert.deepEqual(pokerActions(state).raise, { min: 37, max: 100 });
  pokerMove(state, 'call');
  assert.equal(pokerActions(state).raise, null);
  const shown = pokerView(state);
  assert.equal(shown.deck, undefined);
  assert.deepEqual(shown.seats[1].cards, [null, null]);
  pokerMove(state, 'call');
  pokerMove(state, 'raise', 30);
  pokerMove(state, 'call');
  while (state.active !== null) pokerMove(state, 'check');
  assert.deepEqual(state.pots.map(({ amount }) => amount), [81, 60]);
  assert.equal(state.seats.reduce((sum, { stack }) => sum + stack, 0), 197);
});

test('Poker: Draw ante and fixed limit, 6-way full exchange, capped Omaha and uncalled excess', () => {
  const draw = poker({ variant: 'draw', dealer: 0, bb: 10, stacks: Array(6).fill(100), deck: ordered() });
  assert.equal(pokerView(draw).pot, 30);
  assert.deepEqual(pokerActions(draw).raise, { min: 10, max: 10 });
  while (draw.phase === 'preflop') pokerMove(draw, 'check');
  while (draw.phase === 'exchange') pokerMove(draw, 'exchange', [0, 1, 2, 3, 4]);
  assert.equal(new Set(draw.seats.flatMap(({ cards }) => cards)).size, 30);
  assert.deepEqual(pokerActions(draw).raise, { min: 20, max: 20 });
  const omaha = poker({ variant: 'omaha', dealer: 0, bb: 10, stacks: [100, 100], deck: ordered() });
  assert.deepEqual(pokerActions(omaha).raise, { min: 20, max: 30 });
  pokerMove(omaha, 'raise', 30);
  pokerMove(omaha, 'fold');
  assert.equal(omaha.pots.at(-1).refund, true);
  assert.deepEqual(omaha.seats.map(({ stack }) => stack), [110, 90]);
  assert.deepEqual(pokerView(omaha).seats[1].cards, [null, null, null, null]);
});

test('Poker: 600 bot hands across all variants conserve chips', () => {
  for (const variant of ['holdem', 'omaha', 'draw']) {
    for (let i = 0; i < 200; i++) {
      const stacks = Array.from({ length: 2 + i % 5 }, (_, j) => 10 + (i * 13 + j * 23) % 130);
      const state = poker({ variant, stacks, bb: 10, dealer: 0, deck: shuffledDeck() });
      let moves = 0;
      while (state.active !== null) {
        const seat = state.active;
        pokerMove(state, ...botMove(pokerView(state, seat), seat, 'balanced', 'pro'));
        assert.ok(++moves < 500);
      }
      assert.equal(state.seats.reduce((a, b) => a + b.stack, 0), stacks.reduce((a, b) => a + b, 0));
    }
  }
});

test('Poker: split pot odd chip travels clockwise and fixed-limit half raise reopens betting', () => {
  const tie = poker({ variant: 'holdem', dealer: 0, bb: 10, stacks: [50, 50, 50],
    deck: ordered(0, 1, 2, 13, 14, 15, 20, 8, 9, 10, 21, 11, 22, 12) });
  pokerMove(tie, 'call');
  pokerMove(tie, 'fold');
  while (tie.active !== null) pokerMove(tie, 'check');
  assert.deepEqual(tie.seats.map(({ stack }) => stack), [52, 45, 53]);

  const fixed = poker({ variant: 'draw', dealer: 0, bb: 10, stacks: [100, 100, 21], deck: ordered() });
  pokerMove(fixed, 'raise', 10);
  pokerMove(fixed, 'all-in');
  pokerMove(fixed, 'call');
  assert.equal(fixed.active, 1);
  assert.deepEqual(pokerActions(fixed).raise, { min: 26, max: 26 });
});

test('Shuffle: empirical first-position distribution and independence of consecutive deals', () => {
  const trials = 20_800;
  const ranks = new Array(52).fill(0);
  let repeats = 0;
  let previous;
  for (let i = 0; i < trials; i++) {
    const [card] = shuffledDeck();
    ranks[card]++;
    if (previous === card) repeats++;
    previous = card;
  }
  const expected = trials / 52;
  const chiSquare = ranks.reduce((sum, n) => sum + (n - expected) ** 2 / expected, 0);
  const mean = (trials - 1) / 52;
  const z = (repeats - mean) / Math.sqrt(mean * (1 - 1 / 52));
  console.log(`Shuffle baseline: ${trials} deals, chi2=${chiSquare.toFixed(3)}, adjacent repeat z=${z.toFixed(3)}`);
  assert.ok(chiSquare < 125);
  assert.ok(Math.abs(z) < 6);
});

test('Poker: cumulative short all-ins reopen no-limit raising at one full raise', () => {
  const state = poker({ variant: 'holdem', dealer: 0, bb: 10, stacks: [27, 31, 100, 100], deck: ordered() });
  assert.equal(state.active, 3);
  pokerMove(state, 'raise', 20);
  pokerMove(state, 'all-in');
  pokerMove(state, 'all-in');
  pokerMove(state, 'call');
  assert.equal(state.active, 3);
  assert.deepEqual(pokerActions(state).raise, { min: 41, max: 100 });
});
