import { rank } from './deck.mjs';

const value = (card) => rank(card) === 14 ? 1 : Math.min(rank(card), 10);
const weights = Array.from({ length: 11 }, (_, i) => i ? 5 ** (i - 1) : 0);

function dealerMemo(split) {
  const capacity = split ? 2 ** 20 : 2 ** 13;
  return { keys: new Float64Array(capacity), values: new Float64Array(capacity), mask: capacity - 1 };
}

function slot(key, mask) {
  let bits = (key % 2 ** 32) ^ (key / 2 ** 32);
  bits = Math.imul(bits ^ (bits >>> 16), 0x21f0aaad);
  return (bits ^ (bits >>> 15)) & mask;
}

function add(total, soft, card) {
  total += card;
  if (card === 1 && total <= 11) {
    total += 10;
    soft = true;
  }
  if (total > 21 && soft) {
    total -= 10;
    soft = false;
  }
  return [total, soft];
}

// The undealt composition includes the unseen hole card. The failed dealer peek
// restricts its possible ranks. Integrate over those ranks before every draw.
export function reviewCache(up) {
  return { up, dealer: dealerMemo(true), stand: new Map(), player: new Map(),
    pairs: new Map(), results: new Map() };
}

export function reviewDecision(decision, cache) {
  const counts = [0, 4, 4, 4, 4, 4, 4, 4, 4, 4, 16];
  const up = value(decision.up);
  const known = decision.known ?? decision.cards;
  for (const card of [decision.up, ...known]) counts[value(card)]--;
  const forbidden = up === 1 ? 10 : up === 10 ? 1 : 0;
  let [player, soft] = [0, false];
  for (const card of decision.cards) [player, soft] = add(player, soft, value(card));
  const size = 51 - known.length;
  const code = counts.reduce((sum, n, card) => sum + n * weights[card], 0);
  if (cache && up !== cache.up) throw new Error('Review cache requires matching dealer rank');
  const standCache = cache?.stand ?? new Map();
  const playerCache = cache?.player ?? new Map();
  const spare = decision.spare ?? 3;
  const pending = decision.pending == null ? 0 : value(decision.pending);
  const pair = decision.allowed.includes('split') ? value(decision.cards[0]) : pending;
  const { keys, values, mask } = cache?.dealer ?? dealerMemo(pair > 1);
  const permissions = Number(decision.allowed.includes('double')) +
    Number(decision.allowed.includes('surrender')) * 2 + Number(pending !== 0) * 4;
  const decisionKey = (((code * 64 + player * 2 + Number(soft)) * 16 + pair) * 32 +
    permissions * 4 + Math.min(spare, 3)) * 2 + Number(decision.surrenderValue === 0);
  const previous = cache?.results.get(decisionKey);
  if (previous) return previous;
  let splitCache = cache?.pairs.get(pair);
  if (!splitCache) {
    splitCache = { first: new Map(), opening: new Map() };
    if (pair) cache?.pairs.set(pair, splitCache);
  }
  const { first: firstCache, opening: openingCache } = splitCache;

  function dealer(total, softAce, left, composition, target) {
    if (total > 21) return 1;
    if (total >= 17) return Math.sign(target - total);
    const key = composition * 2048 + target * 64 + total * 2 + Number(softAce);
    const index = slot(key, mask);
    if (keys[index] === key) return values[index];
    let result = 0;
    for (let card = 1; card <= 10; card++) {
      const n = counts[card];
      if (!n) continue;
      counts[card]--;
      const [next, nextSoft] = add(total, softAce, card);
      result += n / left * dealer(next, nextSoft, left - 1, composition - weights[card], target);
      counts[card]++;
    }
    keys[index] = key;
    values[index] = result;
    return result;
  }

  function stand(target, left, composition) {
    if (target > 21) return -1;
    target = Math.max(16, target);
    const key = composition * 32 + target;
    if (standCache.has(key)) return standCache.get(key);
    const eligible = left - counts[forbidden];
    const [open, softAce] = add(0, false, up);
    let result = 0;
    for (let hole = 1; hole <= 10; hole++) {
      const n = counts[hole];
      if (!n || hole === forbidden) continue;
      counts[hole]--;
      const [total, nextSoft] = add(open, softAce, hole);
      result += n / eligible * dealer(total, nextSoft, left - 1, composition - weights[hole], target);
      counts[hole]++;
    }
    standCache.set(key, result);
    return result;
  }

  function draw(target, softAce, left, composition, visit) {
    const eligible = left - counts[forbidden];
    let result = 0;
    for (let card = 1; card <= 10; card++) {
      const n = counts[card];
      if (!n || eligible === Number(card !== forbidden)) continue;
      const probability = n * (eligible - Number(card !== forbidden)) / (eligible * (left - 1));
      counts[card]--;
      const [total, nextSoft] = add(target, softAce, card);
      result += probability * visit(total, nextSoft, left - 1, composition - weights[card]);
      counts[card]++;
    }
    return result;
  }

  function optimal(target, softAce, left, composition) {
    if (target >= 21) return stand(target, left, composition);
    const key = composition * 64 + target * 2 + Number(softAce);
    if (!playerCache.has(key)) playerCache.set(key,
      Math.max(stand(target, left, composition), draw(target, softAce, left, composition, optimal)));
    return playerCache.get(key);
  }

  const standDraw = (total, softAce, left, composition) => stand(total, left, composition);

  function optimalOpening(left, composition, canDouble) {
    const key = composition * 2 + Number(canDouble);
    if (openingCache.has(key)) return openingCache.get(key);
    const result = draw(pair === 1 ? 11 : pair, pair === 1, left, composition,
      (total, softAce, rest, next) => {
        if (pair === 1 || total >= 21) return stand(total, rest, next);
        const value = optimal(total, softAce, rest, next);
        return canDouble ? Math.max(value, 2 * draw(total, softAce, rest, next, standDraw)) : value;
      });
    openingCache.set(key, result);
    return result;
  }

  // At the end of the first hand its payoff has the same expectation before
  // the second hand draws, by averaging over the exposed cards. The second
  // hand may use their information to choose its own optimal actions.
  function finishFirst(total, left, composition, multiplier, canDoubleSecond) {
    return multiplier * stand(total, left, composition) + optimalOpening(left, composition, canDoubleSecond);
  }

  function firstHit(canDoubleSecond) {
    return function visit(total, softAce, left, composition) {
      if (total >= 21) return finishFirst(total, left, composition, 1, canDoubleSecond);
      const key = composition * 128 + total * 4 + Number(softAce) * 2 + Number(canDoubleSecond);
      if (!firstCache.has(key)) firstCache.set(key,
        Math.max(finishFirst(total, left, composition, 1, canDoubleSecond),
          draw(total, softAce, left, composition, visit)));
      return firstCache.get(key);
    };
  }

  let choices;
  if (pending) {
    choices = {
      stand: finishFirst(player, size, code, 1, spare >= 1),
      hit: draw(player, soft, size, code, firstHit(spare >= 1)),
    };
    if (decision.allowed.includes('double')) choices.double = draw(player, soft, size, code,
      (total, softAce, left, composition) => finishFirst(total, left, composition, 2, spare >= 2));
  } else {
    choices = { stand: stand(player, size, code), hit: draw(player, soft, size, code, optimal) };
    if (decision.allowed.includes('double')) choices.double = 2 * draw(player, soft, size, code, standDraw);
    if (decision.allowed.includes('surrender')) choices.surrender = decision.surrenderValue ?? -0.5;
    if (pair === 1) choices.split = 2 * draw(11, true, size, code, standDraw);
    else if (pair) choices.split = draw(pair, false, size, code, (total, softAce, left, composition) => {
      const value = firstHit(spare >= 2)(total, softAce, left, composition);
      return spare >= 2 && total < 21 ? Math.max(value, draw(total, softAce, left, composition,
        (next, nextSoft, rest, remaining) => finishFirst(next, rest, remaining, 2, spare >= 3))) : value;
    });
  }
  const result = { choices, best: Object.keys(choices).reduce((a, b) => choices[a] >= choices[b] ? a : b) };
  cache?.results.set(decisionKey, result);
  return result;
}
