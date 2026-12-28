import { cardLabel, rank, randomBelow } from './deck.mjs';
import { bestHand, combinationNames, compareRanks } from './poker-rank.mjs';

export const styles = ['aggressive', 'cautious', 'balanced', 'mathematical', 'unpredictable', 'conservative'];
export const difficulties = ['novice', 'amateur', 'pro'];
const pressure = { aggressive: 0.18, cautious: -0.07, balanced: 0, mathematical: 0.05,
  unpredictable: 0.12, conservative: -0.15 };

function retain(cards) {
  const values = cards.map(rank);
  const repeated = values.filter((value, i) => values.indexOf(value) !== i);
  return cards.flatMap((card, i) => repeated.length
    ? repeated.includes(rank(card)) ? [] : [i]
    : rank(card) >= 12 ? [] : [i]);
}

export function assessment(view, player = 0) {
  const cards = view.seats[player].cards;
  const best = bestHand(view.variant, cards, view.board);
  if (best) return { best, label: combinationNames[best.category] };
  if (!cards.length) return { best: null, label: 'Место выбыло' };
  const ranks = cards.map(rank);
  const pairs = ranks.length - new Set(ranks).size;
  return { best, label: pairs ? 'Предварительно: совпадающие достоинства' :
    `Предварительно: ${cardLabel(cards.reduce((a, b) => rank(a) >= rank(b) ? a : b))}` };
}

export function botMove(view, player, style, difficulty) {
  const { actions, seats, pot, dealer, bb, log } = view;
  const { cards } = seats[player];
  if (actions.exchange) {
    const { best } = assessment(view, player);
    return ['exchange', best.category >= 4 ? [] : retain(cards)];
  }
  const { best } = assessment(view, player);
  const high = Math.max(...cards.map(rank));
  const pair = new Set(cards.map(rank)).size < cards.length;
  const position = (player - dealer - 1 + seats.length) % seats.length / seats.length;
  const priorRaises = log.filter(({ move, phase }) => move === 'raise' && phase === view.phase).length;
  const strength = best ? 0.19 + best.category * 0.14 + best.key[0] * 0.008 :
    0.13 + high * 0.023 + Number(pair) * 0.19;
  const noise = { novice: 0.38, amateur: 0.21, pro: 0.095 }[difficulty];
  const score = strength + pressure[style] + position * 0.08 - priorRaises * 0.035 +
    (randomBelow(1001) / 1000 - 0.5) * (style === 'unpredictable' ? noise * 2 : noise);
  if (actions.raise && score > 0.63) {
    const { min, max } = actions.raise;
    return ['raise', Math.min(max, min + (score > 0.9 ? bb : 0))];
  }
  if (actions.check) return ['check'];
  return [score > 0.18 + actions.call / (pot + actions.call) ? 'call' : 'fold'];
}

export function coaching(view, samples = 240) {
  const { best, label } = assessment(view);
  const { actions, board, variant, pot, seats, log, dealer, active } = view;
  const hole = seats[0].cards;
  const unavailable = new Set([...hole, ...board]);
  const candidates = Array.from({ length: 52 }, (_, i) => i).filter((card) => !unavailable.has(card));
  const exchange = variant === 'draw' && view.phase === 'exchange' && best.category < 4 ? retain(hole) : [];
  const draws = variant === 'draw' ? exchange.length : 5 - board.length;
  let improvements = 0;
  if (draws && view.phase !== 'completed') {
    for (let trial = 0; trial < samples; trial++) {
      const remaining = candidates.slice();
      const next = Array.from({ length: draws }, () => remaining.splice(randomBelow(remaining.length), 1)[0]);
      const proposed = hole.slice();
      exchange.forEach((index, i) => { proposed[index] = next[i]; });
      const value = bestHand(variant, proposed, variant === 'draw' ? board : [...board, ...next]);
      improvements += Number(best ? compareRanks(value, best) > 0 : value.category > 0);
    }
  }
  const raises = log.filter(({ move, phase }) => move === 'raise' && phase === view.phase).length;
  const late = dealer === 0;
  const counts = board.map((_, i) => board.filter((card) => Math.floor(card / 13) === Math.floor(board[i] / 13)).length);
  const threat = [
    ...(Math.max(...counts) >= 3 ? ['На столе возможен флеш.'] : []),
    ...(new Set(board.map(rank)).size < board.length ? ['Повтор ранга допускает фулл-хаус или каре.'] : []),
    ...(raises ? [`Повышений на этой улице: ${raises}. Учитывайте силу диапазонов соперников.`] : []),
  ].join(' ');
  let advice = late ? 'Вы на баттоне.' : 'Учитывайте, кто действует после вас.';
  if (actions?.exchange) advice += exchange.length
    ? ` Рассмотрите обмен ${exchange.length} карт, сохранив совпадающие достоинства или старшие карты.`
    : ' Рассмотрите игру без обмена.';
  else if (active === 0 && actions) {
    if (actions.check) advice += ' Чек сохраняет стек. Со старшей комбинацией можно рассмотреть ставку.';
    else advice += ` Для колла нужно около ${Math.round(actions.call / (pot + actions.call) * 100)}% эквити. Оценка улучшения не равна эквити.`;
  }
  return { label, best, advice, threat, estimate: draws && view.phase !== 'completed'
    ? { improvements, samples, metric: best ? 'Улучшение комбинации' : 'Пара или лучше' } : null };
}
