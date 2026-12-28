import { points } from '../cards/blackjack.mjs';
import { reviewCache, reviewDecision } from '../cards/blackjack-review.mjs';
import { rank } from '../cards/deck.mjs';

const value = (card) => rank(card) === 14 ? 1 : Math.min(rank(card), 10);
const groups = new Map();
for (let a = 0; a < 52; a++) {
  for (let b = a + 1; b < 52; b++) {
    for (let up = 0; up < 52; up++) {
      if (up === a || up === b) continue;
      const key = [...[value(a), value(b)].sort((x, y) => x - y), value(up)].join(',');
      const group = groups.get(key);
      if (group) group.weight++;
      else groups.set(key, { cards: [a, b], up, weight: 1 });
    }
  }
}

let net = 0;
let roundedNet = 0;
let weight = 0;
let cache;
for (const group of [...groups.values()].sort((a, b) => value(a.up) - value(b.up))) {
  const { cards, up } = group;
  const upValue = value(up);
  if (cache?.up !== upValue) cache = reviewCache(upValue);
  const complement = upValue === 1 ? 10 : upValue === 10 ? 1 : 0;
  const dealerNatural = complement
    ? ((complement === 10 ? 16 : 4) - cards.filter((card) => value(card) === complement).length) / 49 : 0;
  const natural = points(cards).total === 21;
  let outcome = natural ? (1 - dealerNatural) * 1.5 : -dealerNatural;
  let rounded = natural ? (1 - dealerNatural) * 2 : -dealerNatural;
  if (!natural) {
    const allowed = ['hit', 'stand', 'double', 'surrender'];
    if (value(cards[0]) === value(cards[1])) allowed.push('split');
    const review = reviewDecision({ cards, up, allowed }, cache);
    const optimal = review.choices[review.best];
    outcome += (1 - dealerNatural) * optimal;
    rounded += (1 - dealerNatural) * Math.max(0, optimal);
  }
  net += outcome * group.weight;
  roundedNet += rounded * group.weight;
  weight += group.weight;
}

console.log(JSON.stringify({ cases: weight, groups: groups.size, initialRtp: 1 + net / weight,
  split: 'all equal point values', roundedOneDollarInitialRtp: 1 + roundedNet / weight }));
