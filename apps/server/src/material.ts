// Material count (#20, FR-20): the pieces each side has captured and the balance in pawns, from
// the game alone. A plain piece count with standard values; no engine is involved (FR-20.d).
import type { Chess } from "chess.js";

export type PieceLetter = "p" | "n" | "b" | "r" | "q";

export interface Material {
  /** The pieces each side has taken from the other, by value (pawns first), then in the order taken. */
  captured: { white: PieceLetter[]; black: PieceLetter[] };
  /** White's material on the board minus Black's, given to the side ahead; leader null when equal. */
  balance: { leader: "white" | "black" | null; pawns: number };
}

/** Pawn 1, knight and bishop 3, rook 5, queen 9; the king is not counted. */
export const PIECE_VALUES: Readonly<Record<string, number>> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/**
 * The material of a game: captures from its verbose history (so en passant and captured promoted
 * pieces come out right), the balance from the pieces now on the board (so promotions count as
 * the new piece, and a game started from a position counts what is there).
 */
export function materialOf(chess: Chess): Material {
  const white: PieceLetter[] = [];
  const black: PieceLetter[] = [];
  for (const move of chess.history({ verbose: true })) {
    if (move.captured) (move.color === "w" ? white : black).push(move.captured as PieceLetter);
  }
  // Array.prototype.sort is stable: equal values keep the order taken.
  const byValue = (a: PieceLetter, b: PieceLetter) => PIECE_VALUES[a]! - PIECE_VALUES[b]!;
  white.sort(byValue);
  black.sort(byValue);

  let diff = 0;
  for (const row of chess.board()) {
    for (const square of row) {
      if (square) diff += (square.color === "w" ? 1 : -1) * PIECE_VALUES[square.type]!;
    }
  }
  return {
    captured: { white, black },
    balance: { leader: diff > 0 ? "white" : diff < 0 ? "black" : null, pawns: Math.abs(diff) },
  };
}
