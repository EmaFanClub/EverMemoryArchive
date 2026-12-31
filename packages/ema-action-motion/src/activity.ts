// Single short phrase, 10 ms power frames. This is an activity estimator,
// NOT a classifier of what the speaker feels or which expression to use.
export const context = [-8, -5, -3, -2, -1, 0, 1, 2, 3, 5, 8];
export function features(power: readonly number[]) {
  const peak = Math.max(0, ...power);
  // Centre at -20 dB relative to the clip. No dependency on input gain.
  const db = power.map((p) => 10 * Math.log10(Math.max(1e-6, p / (peak || 1))));
  return db.map((_, i) => context.map((j) => 1 + Math.max(-40, db[i + j] ?? -40) / 20));
}
// Rows end in a bias, then the last row combines the hidden activations.
export function score(net: readonly (readonly number[])[], x: readonly number[], h: number[] = []) {
  const out = net[net.length - 1];
  let z = out[out.length - 1];
  for (let i = 0; i < net.length - 1; i++) {
    const row = net[i];
    let s = row[row.length - 1];
    for (let j = 0; j < x.length; j++) s += x[j] * row[j];
    h[i] = Math.tanh(s);
    z += out[i] * h[i];
  }
  return 1 / (1 + Math.exp(-z));
}
export function centre(prob: readonly number[]) {
  let total = 0,
    moment = 0;
  for (let i = 0; i < prob.length; i++) {
    total += prob[i];
    moment += (i + 0.5) * 10 * prob[i];
  }
  return total > 0 ? moment / total : null;
}
