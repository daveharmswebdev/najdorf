// PGN of a saved game (FR-5.a): chess.js writes it, from the start position and the moves, with the
// Seven Tag Roster and a Termination tag. And the comments a stored PGN holds, by ply (FR-5.c).
import { Chess } from "chess.js";

const DEFAULT_FEN = new Chess().fen();
const UCI = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

/** A chess.js position with the UCI moves played from the start position; throws on a move that is not legal. */
export function replay(startFen: string, moves: readonly string[]): Chess {
  const chess = new Chess(startFen);
  for (const uci of moves) {
    const m = UCI.exec(uci);
    if (!m) throw new Error(`stored move ${uci} is not UCI`);
    chess.move(m[3] ? { from: m[1]!, to: m[2]!, promotion: m[3] } : { from: m[1]!, to: m[2]! });
  }
  return chess;
}

export interface PgnInput {
  startFen: string;
  moves: readonly string[];
  color: "white" | "black";
  strength: number;
  createdAt: number;
  /** "1-0", "0-1", "1/2-1/2" or "*". */
  result: string;
  termination: string;
}

const pad = (n: number): string => String(n).padStart(2, "0");

export function buildPgn(input: PgnInput): string {
  const chess = replay(input.startFen, input.moves);
  const date = new Date(input.createdAt);
  const bot = `Najdorf bot (${input.strength})`;
  chess.setHeader("Event", "Najdorf game");
  chess.setHeader("Site", "Najdorf");
  chess.setHeader("Date", `${date.getUTCFullYear()}.${pad(date.getUTCMonth() + 1)}.${pad(date.getUTCDate())}`);
  chess.setHeader("Round", "-");
  chess.setHeader("White", input.color === "white" ? "Player" : bot);
  chess.setHeader("Black", input.color === "black" ? "Player" : bot);
  chess.setHeader("Result", input.result);
  if (input.startFen !== DEFAULT_FEN) {
    chess.setHeader("SetUp", "1");
    chess.setHeader("FEN", input.startFen);
  }
  chess.setHeader("Termination", input.termination);
  return chess.pgn();
}

/** The comments in a PGN, each at the ply it follows (0: before the first move). */
export function commentsOf(pgn: string): { ply: number; text: string }[] {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const plyOf = new Map<string, number>();
  const history = chess.history({ verbose: true });
  if (history[0]) plyOf.set(history[0].before, 0);
  history.forEach((m, i) => plyOf.set(m.after, i + 1));
  return chess
    .getComments()
    .map((c) => ({ ply: plyOf.get(c.fen) ?? 0, text: c.comment }))
    .sort((a, b) => a.ply - b.ply);
}
