// Same fixed estimate as Studio, not a live FX quote. USD caps have four
// decimal places in the kernel. Round *down* from whole fen, never up.
export const USD_TO_RMB = 7.25;

export function allowanceUsd(value: string): number | undefined {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,4})(?:\.\d{1,2})?$/.test(value)) return;
  const fen = Math.round(Number(value) * 100);
  if (fen > 1_000_000 * USD_TO_RMB) return;
  return Math.floor(fen * 10_000 / (100 * USD_TO_RMB)) / 10_000;
}
