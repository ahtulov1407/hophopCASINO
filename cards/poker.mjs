import { assertDeck, takeCard } from './deck.mjs';
import { bestHand, compareRanks } from './poker-rank.mjs';

export const variants = { holdem: 'Texas Hold’em NL', omaha: 'Omaha PL', draw: 'Five Card Draw FL' };
export const levels = { training: 2, bronze: 10, silver: 50, gold: 200, royal: 1000 };
const streets = ['preflop', 'flop', 'turn', 'river'];
const totalPot = ({ seats }) => seats.reduce((sum, { committed }) => sum + committed, 0);
const asMoney = (value) => Number.isSafeInteger(value) && value >= 0;

export function clockwise(seats, from, predicate) {
  for (let offset = 1; offset <= seats.length; offset++) {
    const index = (from + offset) % seats.length;
    if (predicate(seats[index], index)) return index;
  }
  return null;
}

function pay(seat, amount, street = true) {
  const paid = Math.min(amount, seat.stack);
  seat.stack -= paid;
  seat.committed += paid;
  if (street) seat.street += paid;
}

export function poker({ variant, stacks, dealer, bb, deck }) {
  if (!Object.hasOwn(variants, variant) || stacks.length < 2 || stacks.length > 6 ||
      !stacks.every(asMoney) || stacks.filter(Boolean).length < 2 || !stacks[dealer] ||
      !asMoney(bb) || bb === 0 || bb % 2) throw new RangeError('Недопустимые параметры стола.');
  assertDeck(deck);
  const seats = stacks.map((stack) => ({ stack, start: stack, committed: 0, street: 0,
    cards: [], folded: stack === 0, actedAt: null, action: '', exchanged: null, blind: null }));
  const state = { variant, dealer, bb, deck, cursor: 0, seats, board: [], discards: [],
    phase: 'preflop', current: 0, minRaise: bb, fullBets: 0, fullLevel: 0, active: null, log: [], pots: [] };
  const inHand = (seat) => !seat.folded;
  const first = clockwise(seats, dealer, inHand);
  const order = [first];
  for (let i = 1; i < stacks.filter(Boolean).length; i++) {
    order.push(clockwise(seats, order.at(-1), inHand));
  }
  const cards = variant === 'omaha' ? 4 : variant === 'draw' ? 5 : 2;
  for (let i = 0; i < cards; i++) {
    for (const index of order) seats[index].cards.push(takeCard(state));
  }
  if (variant === 'draw') {
    for (const index of order) pay(seats[index], bb / 2, false);
    advance(state, dealer);
  } else {
    const small = order.length === 2 ? dealer : first;
    const big = clockwise(seats, small, inHand);
    seats[small].blind = 'SB';
    seats[big].blind = 'BB';
    pay(seats[small], bb / 2);
    pay(seats[big], bb);
    state.current = bb;
    advance(state, big);
  }
  return state;
}

function canAct(seat) {
  return !seat.folded && seat.stack > 0;
}

function bettingUnit(state) {
  return state.variant === 'draw' && state.phase === 'after draw' ? 2 * state.bb : state.bb;
}

export function pokerActions(state) {
  if (state.active === null || state.phase === 'completed') return null;
  if (state.phase === 'exchange') return { exchange: true };
  const seat = state.seats[state.active];
  const call = Math.min(seat.stack, state.current - seat.street);
  const fixed = state.variant === 'draw';
  const unit = bettingUnit(state);
  const reopenAt = fixed ? unit / 2 : state.minRaise;
  const reopened = seat.actedAt === null || state.current - seat.actedAt >= reopenAt;
  const contestable = state.seats.some((other) => other !== seat && canAct(other));
  let max = seat.street + seat.stack;
  if (state.variant === 'omaha') max = Math.min(max, state.current + totalPot(state) + call);
  if (fixed) {
    max = Math.min(max, state.fullLevel + unit);
  }
  const canRaise = reopened && contestable && max > state.current && (!fixed || state.fullBets < 4);
  const min = fixed ? max : Math.max(state.current + state.minRaise, state.bb);
  const short = max < min && max === seat.street + seat.stack;
  const raise = canRaise && (max >= min || short) ? { min: Math.min(min, max), max } : null;
  return { fold: true, check: call === 0, call, raise,
    allIn: seat.stack === call || Boolean(raise && seat.street + seat.stack <= raise.max) };
}

export function pokerMove(state, move, amount) {
  const actions = pokerActions(state);
  if (!actions) throw new Error('Торги завершены.');
  const index = state.active;
  const seat = state.seats[index];
  if (actions.exchange) {
    exchange(state, index, move, amount);
    return;
  }
  if (move === 'all-in' && actions.allIn) {
    amount = seat.street + seat.stack;
    move = seat.stack === actions.call ? 'call' : 'raise';
  }
  if (move === 'fold') seat.folded = true;
  else if (move === 'check' && actions.check) { /* No transfer. */ }
  else if (move === 'call' && actions.call > 0) pay(seat, actions.call);
  else if (move === 'raise' && actions.raise && Number.isSafeInteger(amount) &&
      amount >= actions.raise.min && amount <= actions.raise.max) {
    const increase = amount - state.current;
    const unit = bettingUnit(state);
    if (state.variant === 'draw') {
      if (amount - state.fullLevel >= unit / 2) {
        state.fullBets++;
        state.fullLevel = amount;
      }
    } else if (increase >= state.minRaise) state.minRaise = increase;
    pay(seat, amount - seat.street);
    state.current = amount;
  } else throw new Error('Недопустимое действие или размер ставки.');
  seat.actedAt = state.current;
  seat.action = move;
  state.log.push({ seat: index, phase: state.phase, move, amount: seat.street });
  advance(state, index);
}

function advance(state, from) {
  const live = state.seats.filter((seat) => !seat.folded);
  if (live.length === 1) return finish(state, false);
  const able = live.filter(canAct).length;
  if (able === 1) {
    const pending = live.find(canAct);
    state.current = Math.max(pending.street, ...live.filter((seat) => seat !== pending).map((seat) => seat.street));
  }
  state.active = clockwise(state.seats, from, (seat) => canAct(seat) &&
    (able > 1 ? seat.actedAt === null || seat.street < state.current :
      seat.street < Math.max(...live.filter((other) => other !== seat).map((other) => other.street))));
  if (state.active !== null) return;
  if (state.variant === 'draw' && state.phase === 'preflop') {
    state.phase = 'exchange';
    state.active = clockwise(state.seats, state.dealer, (seat) => !seat.folded);
    return;
  }
  if (state.phase === 'river' || state.phase === 'after draw') return finish(state, true);
  state.phase = streets[streets.indexOf(state.phase) + 1];
  takeCard(state); // Burn.
  const cards = state.phase === 'flop' ? 3 : 1;
  for (let i = 0; i < cards; i++) state.board.push(takeCard(state));
  nextStreet(state);
}

function nextStreet(state) {
  state.current = 0;
  state.minRaise = bettingUnit(state);
  state.fullBets = 0;
  state.fullLevel = 0;
  for (const seat of state.seats) {
    seat.street = 0;
    seat.actedAt = null;
  }
  advance(state, state.dealer);
}

function exchange(state, index, move, positions) {
  if (move !== 'exchange' || !Array.isArray(positions) || new Set(positions).size !== positions.length ||
      positions.some((position) => !Number.isInteger(position) || position < 0 || position >= 5)) {
    throw new Error('Недопустимый обмен.');
  }
  const seat = state.seats[index];
  const discarded = positions.map((position) => seat.cards[position]);
  for (const position of positions) {
    if (state.cursor < state.deck.length) seat.cards[position] = takeCard(state);
    else {
      // The order of recycled discards also comes from the original permutation.
      const next = state.deck.find((card) => state.discards.includes(card));
      if (next === undefined) throw new Error('Недостаточно карт для обмена.');
      state.discards.splice(state.discards.indexOf(next), 1);
      seat.cards[position] = next;
    }
  }
  state.discards.push(...discarded);
  seat.exchanged = positions.length;
  seat.action = 'exchange';
  state.log.push({ seat: index, phase: state.phase, move, amount: positions.length });
  state.active = clockwise(state.seats, index, (other) => !other.folded && other.exchanged === null);
  if (state.active === null) {
    state.phase = 'after draw';
    nextStreet(state);
  }
}

function finish(state, showdown) {
  state.phase = 'completed';
  state.active = null;
  const order = state.seats.map((_, i) => (state.dealer + 1 + i) % state.seats.length);
  const ranks = state.seats.map((seat) => showdown && !seat.folded
    ? bestHand(state.variant, seat.cards, state.board) : null);
  state.showdown = showdown;
  const levels = [...new Set(state.seats.map((seat) => seat.committed).filter(Boolean))].sort((a, b) => a - b);
  let lower = 0;
  for (const level of levels) {
    const contributors = order.filter((i) => state.seats[i].committed >= level);
    const amount = (level - lower) * contributors.length;
    lower = level;
    const eligible = contributors.filter((i) => !state.seats[i].folded);
    let winners = contributors.length === 1 || !eligible.length ? contributors : eligible;
    if (showdown && eligible.length > 1) {
      const best = eligible.reduce((a, b) => compareRanks(ranks[a], ranks[b]) >= 0 ? a : b);
      winners = eligible.filter((i) => compareRanks(ranks[i], ranks[best]) === 0);
    }
    const share = Math.floor(amount / winners.length);
    const odd = amount % winners.length;
    winners.forEach((i, j) => { state.seats[i].stack += share + Number(j < odd); });
    state.pots.push({ amount, winners, refund: contributors.length === 1 || !eligible.length });
  }
}

export function pokerView(state, viewer = 0) {
  const revealed = state.phase === 'completed' && state.showdown;
  return { variant: state.variant, phase: state.phase, dealer: state.dealer, bb: state.bb,
    active: state.active, board: state.board, pot: totalPot(state), pots: state.pots, log: state.log,
    actions: state.active === viewer ? pokerActions(state) : null,
    seats: state.seats.map(({ cards, ...seat }, index) => ({ ...seat,
      cards: viewer === index || (revealed && !seat.folded) ? cards : cards.map(() => null) })) };
}
