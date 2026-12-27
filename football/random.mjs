export function random() {
  return globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
}

export function integer(min, max, rng = random) {
  // Rejection removes the bias of mapping 2^32 values onto unequal bucket sizes.
  const span = max - min + 1;
  const cutoff = 2 ** 32 - (2 ** 32 % span);
  let value;
  do value = Math.floor(rng() * 2 ** 32); while (value >= cutoff);
  return min + value % span;
}

export function shuffle(items, rng = random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = integer(0, i, rng);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
