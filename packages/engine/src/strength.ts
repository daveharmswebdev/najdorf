/** The strengths a player can choose, in Elo-like points. */
export const MIN_STRENGTH = 500;
export const MAX_STRENGTH = 2500;
export const STRENGTH_STEP = 100;
/** Stockfish's lowest UCI_Elo. Below this the Engine weakens moves in code (FR-3.c). */
export const UCI_ELO_FLOOR = 1320;

/**
 * Throws a RangeError unless strength is in MIN..MAX and a multiple of STRENGTH_STEP, or is
 * exactly UCI_ELO_FLOOR (1320, Stockfish's own lowest UCI_Elo, which the FR-3.b and NFR-3.a
 * checks exercise as the boundary).
 */
export function assertStrength(strength: number): void {
  if (strength === UCI_ELO_FLOOR) return;
  if (
    !Number.isInteger(strength) ||
    strength < MIN_STRENGTH ||
    strength > MAX_STRENGTH ||
    strength % STRENGTH_STEP !== 0
  ) {
    throw new RangeError(
      `strength must be ${MIN_STRENGTH}..${MAX_STRENGTH} in steps of ${STRENGTH_STEP}, got ${strength}`,
    );
  }
}
