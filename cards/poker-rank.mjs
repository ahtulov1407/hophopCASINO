import { rank, suit } from './deck.mjs';

export const combinationNames = ['Старшая карта', 'Пара', 'Две пары', 'Тройка', 'Стрит',
  'Флеш', 'Фулл-хаус', 'Каре', 'Стрит-флеш', 'Роял-флеш'];

export function rankFive(cards) {
  const values = cards.map(rank).sort((a, b) => b - a);
  const counts = new Array(15).fill(0);
  for (const value of values) counts[value]++;
  const groups = [...new Set(values)].sort((a, b) => counts[b] - counts[a] || b - a);
  const [a, b] = groups;
  const flush = cards.every((card) => suit(card) === suit(cards[0]));
  const straight = groups.length === 5 &&
    (a - values[4] === 4 ? a : a === 14 && b === 5 && values[4] === 2 ? 5 : 0);
  if (flush && straight) return { category: straight === 14 ? 9 : 8, key: [straight] };
  if (counts[a] === 4) return { category: 7, key: groups };
  if (counts[a] === 3 && counts[b] === 2) return { category: 6, key: groups };
  if (flush) return { category: 5, key: values };
  if (straight) return { category: 4, key: [straight] };
  if (counts[a] === 3) return { category: 3, key: groups };
  if (counts[a] === 2 && counts[b] === 2) return { category: 2, key: groups };
  if (counts[a] === 2) return { category: 1, key: groups };
  return { category: 0, key: values };
}

export function compareRanks(a, b) {
  if (a.category !== b.category) return a.category - b.category;
  for (let i = 0; i < a.key.length; i++) {
    if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i];
  }
  return 0;
}

function subsets(cards, count, visit, first = 0, picked = []) {
  if (picked.length === count) {
    visit(picked);
    return;
  }
  for (let i = first; i <= cards.length - count + picked.length; i++) {
    subsets(cards, count, visit, i + 1, [...picked, cards[i]]);
  }
}

export function bestHand(variant, hole, board) {
  let best = null;
  function score(cards) {
    const value = { ...rankFive(cards), cards };
    if (!best || compareRanks(value, best) > 0) best = value;
  }
  if (variant === 'omaha') {
    subsets(hole, 2, (pair) => subsets(board, 3, (trio) => score([...pair, ...trio])));
  } else subsets([...hole, ...board], 5, score);
  return best;
}
