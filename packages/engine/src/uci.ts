/** Pure parsing of the UCI output lines the Engine needs. */

/**
 * From an `info … multipv N … pv m1 m2 …` line: the rank and the first move of the line.
 * Lines whose score is only a `lowerbound` or `upperbound` are provisional (an aspiration
 * window failed), so they never yield a candidate.
 */
export function parseCandidate(line: string): { rank: number; move: string } | null {
  const tokens = line.trim().split(/\s+/);
  if (tokens[0] !== "info" || tokens[1] === "string") return null;
  const pv = tokens.indexOf("pv");
  const before = pv >= 0 ? tokens.slice(0, pv) : tokens;
  if (before.includes("lowerbound") || before.includes("upperbound")) return null;
  const move = pv >= 0 ? tokens[pv + 1] : undefined;
  if (move === undefined) return null;
  const mp = tokens.indexOf("multipv");
  const rank = mp >= 0 && mp < pv ? Number(tokens[mp + 1]) : 1;
  if (!Number.isInteger(rank) || rank < 1) return null;
  return { rank, move };
}

/** From `bestmove e2e4 [ponder e7e5]`: the move. Null for any other line. */
export function parseBestMove(line: string): string | null {
  const m = /^bestmove\s+(\S+)/.exec(line.trim());
  return m ? m[1]! : null;
}
