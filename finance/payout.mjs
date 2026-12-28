// Divide by the exact IEEE-754 value supplied by the probability engine.
export function potentialPayout(stake, probability) {
  if (typeof stake !== 'bigint' || stake < 1n) throw new RangeError('Expected a positive whole stake');
  if (typeof probability !== 'number' || !(probability > 0 && probability <= 1)) {
    throw new RangeError('Invalid probability');
  }
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, probability);
  const bits = view.getBigUint64(0);
  const exponent = (bits >> 52n) & 0x7ffn;
  const fraction = bits & ((1n << 52n) - 1n);
  const significand = exponent === 0n ? fraction : (1n << 52n) + fraction;
  const shift = exponent === 0n ? 1074n : 1075n - exponent;
  return ((stake << shift) + significand - 1n) / significand;
}
