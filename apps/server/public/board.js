// The page's logic that does not touch the DOM (#6): what to draw from a game state the server
// returned, and how a move is sent. app.js draws what these return; the tests drive them with a
// stub fetch. Nothing here decides legality: the server does.

const FILES = "abcdefgh";
const OVER = { checkmate: "Checkmate", stalemate: "Stalemate", draw: "Draw" };

/** The pieces on the board, by square ("e4" -> "P"), from a FEN. */
export function piecesFrom(fen) {
  const pieces = {};
  fen.split(" ")[0].split("/").forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += Number(ch);
      else pieces[FILES[f++] + (8 - r)] = ch;
    }
  });
  return pieces;
}

/** The move list as numbered rows: ["1. e4 e5", "2. Nf3"]. */
export function moveRows(moves) {
  const rows = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push(`${i / 2 + 1}. ${moves[i]}${i + 1 < moves.length ? ` ${moves[i + 1]}` : ""}`);
  }
  return rows;
}

/**
 * What each side's material strip shows (FR-20), oriented like the board: the player's side at the
 * bottom, the opponent's at the top. A side's strip holds the pieces it captured, as FEN letters in
 * the captured pieces' colour (White's captures are Black's pieces, so lowercase), and "+N" only
 * for the side that is ahead; equal material shows no number.
 */
export function materialView(material, color) {
  const strip = (side) => ({
    side,
    pieces: material.captured[side].map((p) => (side === "white" ? p.toLowerCase() : p.toUpperCase())),
    balance: material.balance.leader === side && material.balance.pawns > 0 ? `+${material.balance.pawns}` : "",
  });
  const other = color === "white" ? "black" : "white";
  return { top: strip(other), bottom: strip(color) };
}

/** What to draw for a game state: the 64 squares in display order (oriented to the player), the move rows, the status line, the material strips. */
export function view(state) {
  const pieces = piecesFrom(state.fen);
  const ranks = state.color === "white" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const files = state.color === "white" ? [...FILES] : [...FILES].reverse();
  const last = state.lastMove ? [state.lastMove.from, state.lastMove.to] : [];
  const squares = [];
  for (const rank of ranks) {
    for (const file of files) {
      const square = file + rank;
      squares.push({
        square,
        piece: pieces[square] ?? null,
        light: (FILES.indexOf(file) + rank) % 2 === 0,
        last: last.includes(square),
      });
    }
  }
  let message = "";
  if (state.status !== "playing") {
    const winner = state.result === "1-0" ? "White" : state.result === "0-1" ? "Black" : null;
    message = `${OVER[state.status]}. ${winner ? `${winner} wins` : "Drawn"} (${state.result}).`;
  } else if (state.turn === state.color) {
    message = "Your move.";
  }
  return { squares, moveRows: moveRows(state.moves), message, material: materialView(state.material, state.color) };
}

const isWhite = (piece) => piece === piece.toUpperCase();

/**
 * Whether moving from `from` to `to` is a promotion the pawn could make, so the page should ask
 * for a piece: a pawn one step from its last rank, moving straight ahead to an empty square or
 * capturing an enemy piece (never a king) on an adjacent file.
 */
export function isPromotion(pieces, from, to) {
  const piece = pieces[from];
  if (piece !== "P" && piece !== "p") return false;
  const white = piece === "P";
  if (from[1] !== (white ? "7" : "2") || to[1] !== (white ? "8" : "1")) return false;
  const df = Math.abs(FILES.indexOf(from[0]) - FILES.indexOf(to[0]));
  const target = pieces[to];
  if (df === 0) return !target;
  if (df !== 1 || !target || target.toLowerCase() === "k") return false;
  return isWhite(target) !== white;
}

async function call(fetchFn, method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await fetchFn(path, init);
  let data = null;
  try {
    data = await res.json();
  } catch {
    // not JSON: the status line below says what happened
  }
  if (!res.ok) throw new Error((data && data.error) || `The server answered ${res.status}.`);
  return data;
}

/** One API request returning the game state; throws with the server's one-line error. */
export function api(fetchFn, method, path, body) {
  return call(fetchFn, method, path, body);
}

/**
 * Send a request that changes the game (a move, a takeback). On success, the state the server
 * returned. On refusal, the server's message and the game as the server now has it (re-fetched),
 * so a refused move leaves the board as it was. `state` is null only if the re-fetch fails too.
 */
export async function submit(fetchFn, method, path, body, gameId) {
  try {
    return { state: await call(fetchFn, method, path, body), error: null };
  } catch (err) {
    let state = null;
    try {
      state = await call(fetchFn, "GET", `/api/games/${encodeURIComponent(gameId)}`);
    } catch {
      // keep state null: the caller keeps what it last drew
    }
    return { state, error: err.message };
  }
}
