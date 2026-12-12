/**
 * Code-controlled weakening below UCI_ELO_FLOOR (FR-3.c).
 *
 * Stockfish cannot play below UCI_Elo 1320, so for 500..1300 it searches with MultiPV and returns
 * its N best candidate moves (rank 1 = best). Code then picks one candidate with a seeded PRNG.
 *
 * The curve: with t = (strength - 500) / (1320 - 500), which runs from 0 at 500 to ~0.976 at 1300,
 * and r = 1 - 0.9 * t, candidate rank i (0-based) gets weight r^i, normalised to sum to 1.
 *   - At 500, r = 1: every candidate is equally likely (worst play the engine's list allows).
 *   - At 1300, r ≈ 0.12: the best move is chosen about 88% of the time with 5 candidates.
 * It is monotonic: as strength rises, r falls, so the best candidate's probability strictly rises
 * and every "worse than best" tail probability falls. Within one strength a worse candidate is
 * never more likely than a better one. The move is always one the engine itself proposed.
 */

import { MIN_STRENGTH, UCI_ELO_FLOOR } from "./strength.ts";

/** How many candidates to ask the engine for below the floor. */
export const CANDIDATES = 5;

/** Probability of picking each candidate rank (index 0 = engine's best) at this strength. */
export function pickProbabilities(strength: number, count: number): number[] {
  if (count < 1) return [];
  const t = Math.min(1, Math.max(0, (strength - MIN_STRENGTH) / (UCI_ELO_FLOOR - MIN_STRENGTH)));
  const r = 1 - 0.9 * t;
  const weights = Array.from({ length: count }, (_, i) => r ** i);
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => w / total);
}

/** A small seeded PRNG (mulberry32): same seed, same sequence of numbers in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pick an index from a probability list using one draw from `random`. */
export function pickIndex(probabilities: readonly number[], random: () => number): number {
  const u = random();
  let acc = 0;
  for (const [i, p] of probabilities.entries()) {
    acc += p;
    if (u < acc) return i;
  }
  return probabilities.length - 1;
}
