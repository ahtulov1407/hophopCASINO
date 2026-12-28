export const ranks = '23456789TJQKA';
export const suits = '♣♦♥♠';
const cardCount = 52;
const uint32Range = 2 ** 32;

export const rank = (card) => card % 13 + 2;
export const suit = (card) => Math.floor(card / 13) % 4;
export const cardLabel = (card) => `${rank(card) === 10 ? '10' : ranks[card % 13]}${suits[suit(card)]}`;

export function assertDeck(deck, count = 1) {
  if (!Array.isArray(deck) || deck.length !== count * cardCount ||
      new Set(deck).size !== deck.length ||
      deck.some((card) => !Number.isInteger(card) || card < 0 || card >= deck.length)) {
    throw new Error('Повреждён порядок колоды.');
  }
}

export function randomBelow(limit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > uint32Range) throw new RangeError('Invalid random range');
  const bound = uint32Range - uint32Range % limit;
  const word = new Uint32Array(1);
  do { crypto.getRandomValues(word); } while (word[0] >= bound);
  return word[0] % limit;
}

export function shuffledDeck(count = 1, below = randomBelow) {
  if (!Number.isSafeInteger(count) || count < 1 || count * cardCount >= uint32Range) {
    throw new RangeError('Invalid deck count');
  }
  const deck = Array.from({ length: count * cardCount }, (_, card) => card);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = below(i + 1);
    if (!Number.isInteger(j) || j < 0 || j > i) throw new RangeError('Invalid shuffle index');
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function takeCard(state) {
  if (state.cursor >= state.deck.length) throw new Error('Колода закончилась.');
  return state.deck[state.cursor++];
}
