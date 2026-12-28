import { assertDeck, rank, takeCard } from './deck.mjs';

export const inactivityMs = 5 * 60 * 1000;
const value = (card) => rank(card) === 14 ? 1 : Math.min(rank(card), 10);

export function points(cards) {
  const hard = cards.reduce((sum, card) => sum + value(card), 0);
  const soft = hard <= 11 && cards.some((card) => rank(card) === 14);
  return { total: hard + (soft ? 10 : 0), soft };
}

const natural = (cards) => cards.length === 2 && points(cards).total === 21;
const hand = (cards, stake) => ({ cards, stake, status: 'open', doubled: false });

export function blackjack(stake, available, deck, now) {
  if (!Number.isSafeInteger(stake) || stake < 100 || stake % 100 || stake > available) {
    throw new RangeError('Ставка должна быть целым числом долларов в пределах доступных фишек.');
  }
  assertDeck(deck);
  const state = { deck, cursor: 0, phase: 'DEALING', initial: stake, dealer: [], hands: [],
    active: 0, split: false, deadline: now + inactivityMs, moves: [], returned: 0 };
  const first = takeCard(state);
  state.dealer.push(takeCard(state));
  state.hands.push(hand([first, takeCard(state)], stake));
  state.dealer.push(takeCard(state));
  if (natural(state.dealer) || natural(state.hands[0].cards)) settle(state);
  else state.phase = 'PLAYER TURN';
  return state;
}

export function blackjackActions(state, available) {
  if (state.phase !== 'PLAYER TURN') return [];
  const current = state.hands[state.active];
  const actions = ['stand', 'hit'];
  if (current.cards.length !== 2) return actions;
  if (available >= current.stake) {
    actions.push('double');
    if (!state.split && value(current.cards[0]) === value(current.cards[1])) actions.push('split');
  }
  if (!state.split && state.moves.length === 0) actions.push('surrender');
  return actions;
}

export function blackjackDecision(state, available) {
  const current = state.hands[state.active];
  return { up: state.dealer[0], cards: current.cards.slice(),
    known: state.hands.flatMap(({ cards }) => cards), allowed: blackjackActions(state, available),
    spare: Math.floor(available / current.stake), surrenderValue: current.stake % 200 ? 0 : -0.5,
    pending: state.split && state.active === 0 ? state.hands[1].cards[0] : null };
}

export function blackjackMove(state, move, available, now) {
  if (!blackjackActions(state, available).includes(move)) throw new Error('Действие недоступно.');
  const current = state.hands[state.active];
  state.moves.push({ hand: state.active, move, at: now, ...blackjackDecision(state, available) });
  state.deadline = now + inactivityMs;
  let debit = 0;
  if (move === 'split') {
    state.split = true;
    debit = current.stake;
    const second = current.cards.pop();
    current.cards.push(takeCard(state));
    state.hands.push(hand([second], debit));
    if (rank(second) === 14) {
      state.hands[1].cards.push(takeCard(state));
      for (const item of state.hands) item.status = 'standing';
      dealerTurn(state);
    } else advance(state);
    return debit;
  }
  if (move === 'hit' || move === 'double') current.cards.push(takeCard(state));
  if (move === 'double') {
    debit = current.stake;
    current.stake += debit;
    current.doubled = true;
  }
  if (move === 'surrender') current.status = 'surrendered';
  else if (points(current.cards).total > 21) current.status = 'bust';
  else if (move !== 'hit' || points(current.cards).total === 21) current.status = 'standing';
  advance(state);
  return debit;
}

function advance(state) {
  if (state.hands[state.active].status === 'open' && points(state.hands[state.active].cards).total < 21) return;
  if (state.hands[state.active].status === 'open') state.hands[state.active].status = 'standing';
  if (++state.active < state.hands.length) {
    state.hands[state.active].cards.push(takeCard(state));
    advance(state);
  } else dealerTurn(state);
}

function dealerTurn(state) {
  state.phase = 'DEALER TURN';
  if (state.hands.some(({ status }) => status === 'standing')) {
    while (points(state.dealer).total < 17) state.dealer.push(takeCard(state));
  }
  settle(state);
}

function settle(state) {
  state.phase = 'SETTLEMENT';
  const dealerTotal = points(state.dealer).total;
  const dealerNatural = natural(state.dealer);
  for (const item of state.hands) {
    const total = points(item.cards).total;
    const playerNatural = !state.split && natural(item.cards);
    let result = 'loss';
    let returned = 0;
    if (item.status === 'surrendered') {
      result = 'surrender';
      returned = item.stake / 2;
    } else if (total <= 21) {
      if (playerNatural && !dealerNatural) {
        result = 'natural';
        returned = item.stake * 5 / 2;
      } else if ((playerNatural && dealerNatural) || (!dealerNatural && total === dealerTotal)) {
        result = 'push';
        returned = item.stake;
      } else if (!dealerNatural && (dealerTotal > 21 || total > dealerTotal)) {
        result = 'win';
        returned = item.stake * 2;
      }
    }
    Object.assign(item, { result, returned, natural: playerNatural });
    state.returned += returned;
  }
  state.phase = 'COMPLETED';
  state.deadline = null;
}

export function blackjackView(state, available) {
  const done = state.phase === 'COMPLETED';
  return { phase: state.phase, initial: state.initial, active: state.active,
    dealer: done ? state.dealer : [state.dealer[0], null], hands: state.hands,
    deadline: state.deadline, returned: done ? state.returned : null, decisions: done ? state.moves : [],
    actions: blackjackActions(state, available) };
}
