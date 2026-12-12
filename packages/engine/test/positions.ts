/** Fixed test positions. */
export const POSITIONS = {
  /** 1.e4 e5 2.Nf3 Nc6, white to move. */
  opening: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
  /** A Queen's Gambit Declined middlegame, white to move. */
  middlegame: "r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R2QKB1R w KQ - 0 8",
  /** White pawn on e7 can promote. */
  promotion: "8/4P1k1/8/8/8/8/5K2/8 w - - 0 1",
  /** Black is in check from the bishop on b5. */
  check: "rnbqkbnr/ppp2ppp/8/1B1pp3/4P3/8/PPPP1PPP/RNBQK1NR b KQkq - 1 3",
} as const;

/** Fool's mate: white is checkmated and has no legal moves. */
export const CHECKMATE = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3";

export const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
