import { goalModel } from './match.mjs';

const quadratures = new Map();
const fixedOdds = new Intl.NumberFormat('en-US', {
  useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2,
});

function legendre(order, x) {
  let previous = 0;
  let current = 1;
  for (let k = 1; k <= order; k++) {
    [previous, current] = [current, ((2 * k - 1) * x * current - (k - 1) * previous) / k];
  }
  return [current, order * (previous - x * current) / (1 - x * x)];
}

function quadrature(order) {
  if (!quadratures.has(order)) {
    const nodes = [];
    for (let i = 1; i <= order / 2; i++) {
      let x = Math.cos(Math.PI * (i - 0.25) / (order + 0.5));
      for (let iteration = 0; iteration < 12; iteration++) {
        const [p, slope] = legendre(order, x);
        const step = p / slope;
        x -= step;
        if (Math.abs(step) < 1e-15) break;
      }
      const [, slope] = legendre(order, x);
      const weight = 1 / ((1 - x * x) * slope ** 2);
      nodes.push([(1 - x) / 2, weight], [(1 + x) / 2, weight]);
    }
    quadratures.set(order, nodes);
  }
  return quadratures.get(order);
}

function addPoisson(distribution, mean, weight) {
  let term = Math.exp(-mean);
  const zero = term;
  let precision = zero;
  for (let goals = 0; ; goals++) {
    distribution[goals] = (distribution[goals] ?? 0) + weight * term;
    if (goals === 6) precision = Math.min(zero, term);
    const ratio = mean / (goals + 1);
    // The omitted tail is bounded by the geometric series with the current ratio.
    if (goals >= 7 && ratio < 1 && term * ratio / (1 - ratio) < precision * 1e-15) break;
    term *= ratio;
  }
}

function marginal(model, order) {
  const distribution = [];
  const nodes = quadrature(order);
  // Split the triangular density at zero. On each half its density is linear.
  const stability = model.stability === 0 ? [[0, 1]] : nodes.flatMap(
    ([t, w]) => [[-model.stability * t, w * (1 - t)], [model.stability * t, w * (1 - t)]],
  );
  for (const [shift, weight] of stability) {
    for (const [u, w] of nodes) {
      const mean = model.mean * (1 + shift) * (1 + model.unpredictability * (2 * u - 1));
      addPoisson(distribution, mean, weight * w);
    }
  }
  return distribution;
}

function markets(first, second) {
  let win = 0;
  let draw = 0;
  let loss = 0;
  let other = 0;
  let both = 0;
  let notBoth = 0;
  const totals = Array(6).fill(0);
  const exact = [];
  // Sum positive terms directly, including small complementary probabilities.
  for (let a = 0; a < first.length; a++) {
    for (let b = 0; b < second.length; b++) {
      const p = first[a] * second[b];
      if (a > b) win += p;
      else if (a === b) draw += p;
      else loss += p;
      if (a > 0 && b > 0) both += p;
      else notBoth += p;
      if (a > 6 || b > 6) other += p;
      else exact.push([`score:${a}:${b}`, p]);
      if (a + b <= 5) totals[a + b] += p;
    }
  }
  const tail = first.slice(6).reduce((sum, p) => sum + p, 0) *
    second.reduce((sum, p) => sum + p, 0) +
    first.slice(0, 6).reduce((sum, p, a) =>
      sum + p * second.slice(6 - a).reduce((subtotal, q) => subtotal + q, 0), 0);
  return [['1', win], ['X', draw], ['2', loss], ...exact, ['score:other', other],
    ...totals.flatMap((_, i) => [
      [`over:${i + 0.5}`, tail + totals.slice(i + 1).reduce((sum, p) => sum + p, 0)],
      [`under:${i + 0.5}`, totals.slice(0, i + 1).reduce((sum, p) => sum + p, 0)],
    ]),
    ['btts:yes', both], ['btts:no', notBoth]];
}

export function calculateMarkets([first, second]) {
  const a = goalModel(first, second);
  const b = goalModel(second, first);
  let previous = markets(marginal(a, 8), marginal(b, 8));
  for (const order of [16, 32, 64, 128]) {
    const current = markets(marginal(a, order), marginal(b, order));
    if (current.every(([, p], i) => Math.abs(p - previous[i][1]) <= 1e-8 * p)) {
      return current.map(([id, probability]) => {
        const odds = 1 / probability;
        const displayOdds = odds < 1e21 ? odds.toFixed(2) : fixedOdds.format(odds);
        return { id, probability, odds, displayOdds };
      });
    }
    previous = current;
  }
  throw new Error('Probability integration did not converge');
}
