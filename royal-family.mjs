export const lineCounts = Object.freeze([5, 10, 25, 50, 100]);
export const stakes = Object.freeze([1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]);
export const symbols = Object.freeze(['♣', '♠', '♦', '♥', '🎀', 'Я', '🐴🎩', '♛']);

const lines = [];
const seen = new Set();
function add(line) {
  const key = line.join(',');
  if (!seen.has(key)) {
    seen.add(key);
    lines.push(line);
  }
}
for (let row = 0; row < 5; row++) add(Array(8).fill(row));
[[0, 1, 2, 3, 3, 2, 1, 0], [4, 3, 2, 1, 1, 2, 3, 4], [1, 2, 1, 2, 1, 2, 1, 2],
  [0, 0, 1, 1, 2, 2, 3, 3], [2, 1, 0, 1, 2, 3, 4, 3]].forEach(add);
let seed = 123456;
function nextLineRandom() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
while (lines.length < 100) {
  const line = [Math.floor(nextLineRandom() * 5)];
  while (line.length < 8) {
    line.push(Math.max(0, Math.min(4, line.at(-1) + Math.floor(nextLineRandom() * 3) - 1)));
  }
  add(line);
}

export function royalCost(count, stake) {
  if (!lineCounts.includes(count) || !stakes.includes(stake)) throw new Error('Invalid Royal Family stake');
  return BigInt(count * stake);
}

export function royalDraw() {
  return Array.from(crypto.getRandomValues(new Uint32Array(40)), (value) => value % 8);
}

export function royalPayout(board, count, stake) {
  const payQuarters = [0, 0, 0, 2, 3, 4, 8, 12, 20];
  const jp = [10, 25, 50, 75];
  let ordinaryQuarters = 0;
  const jacks = [];
  for (const line of lines.slice(0, count)) {
    const symbols = line.map((row, column) => board[row * 8 + column]);
    if (symbols[0] >= 4 && symbols.every((value) => value === symbols[0])) {
      jacks.push(symbols[0] - 4);
      continue;
    }
    for (let i = 0; i < 8;) {
      let end = i + 1;
      while (end < 8 && symbols[end] === symbols[i]) end++;
      if (symbols[i] < 4) ordinaryQuarters += payQuarters[end - i] * stake;
      i = end;
    }
  }
  const legend = new Set(jacks).size === 4;
  const jackpot = (legend ? 100 : jacks.reduce((sum, index) => sum + jp[index], 0)) * count * stake;
  return { legend, payout: BigInt(jackpot + Math.floor((ordinaryQuarters + 3) / 4)) };
}
