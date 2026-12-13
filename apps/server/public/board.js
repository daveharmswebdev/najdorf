// The page's logic that does not touch the DOM (#6): what to draw from a game state the server
// returned, and how a move is sent. app.js draws what these return; the tests drive them with a
// stub fetch. Nothing here decides legality: the server does.
//
// Reconnecting (NFR-14.e): a request the server can't answer (fetch rejects, or 502/503/504 from
// the proxy in front of it) is "unreachable": the page says it is reconnecting and retries the
// game with backoff, without limit. Only a 404 for the game ("missing") offers a new game.

const FILES = "abcdefgh";
const OVER = { checkmate: "Checkmate", stalemate: "Stalemate", draw: "Draw", abandoned: "Abandoned" };
const GAME_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** What the page says while the server can't be reached. */
export const RECONNECTING = "Reconnecting…";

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

/** The move list as a table, one row per move number: [{ number: "1.", white: "e4", black: "e5" }, …]. */
export function moveTable(moves) {
  const rows = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push({ number: `${i / 2 + 1}.`, white: moves[i], black: i + 1 < moves.length ? moves[i + 1] : null });
  }
  return rows;
}

/** The move list as numbered rows: ["1. e4 e5", "2. Nf3"]. */
export function moveRows(moves) {
  return moveTable(moves).map((r) => [r.number, r.white, r.black].filter(Boolean).join(" "));
}

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** What the board shows before a game starts: the starting position from the chosen side, no game to play. */
export function previewState(color) {
  return {
    id: "",
    color,
    strength: 0,
    fen: START_FEN,
    moves: [],
    turn: "white",
    status: "playing",
    result: null,
    lastMove: null,
    material: { captured: { white: [], black: [] }, balance: { leader: null, pawns: 0 } },
  };
}

const SIDE = { white: "White", black: "Black" };

/**
 * The words above the board and in the top bar, written by code from the game state (or null for no
 * game): the small label ("Move 2 · White to play"), the headline, and the top bar's one-line
 * summary. `strengthLabel` is the picker's own label for the game's strength.
 */
export function headline(state, strengthLabel) {
  if (!state) return { label: "New game", title: "Pick a side and start a game.", summary: "No game in progress" };
  const playing = state.status === "playing";
  const summary = `You ${playing ? "have" : "had"} ${SIDE[state.color]} · Bot ${strengthLabel}`;
  if (state.status === "abandoned") return { label: "Game abandoned", title: "This game was abandoned.", summary };
  if (!playing) return { label: `Game over · ${state.result}`, title: view(state).message, summary };
  const n = Number(state.fen.split(" ")[5]);
  const label = `Move ${Number.isInteger(n) && n > 0 ? n : 1} · ${SIDE[state.turn]} to play`;
  if (state.turn !== state.color) return { label, title: "The bot is thinking…", summary };
  const last = state.moves.length - 1;
  const botMoved = last >= 0 && (last % 2 === 0 ? "white" : "black") !== state.color;
  const played = botMoved ? ` The bot played ${Math.floor(last / 2) + 1}${last % 2 === 0 ? "." : "…"}${state.moves[last]}.` : "";
  return { label, title: `Your move.${played}`, summary };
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

/** What to draw for a game state: the 64 squares in display order (oriented to the player), with their coordinates, the move rows, the status line, the material strips. */
export function view(state) {
  const pieces = piecesFrom(state.fen);
  const ranks = state.color === "white" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const files = state.color === "white" ? [...FILES] : [...FILES].reverse();
  const last = state.lastMove ? [state.lastMove.from, state.lastMove.to] : [];
  const squares = [];
  for (const [row, rank] of ranks.entries()) {
    for (const [col, file] of files.entries()) {
      const square = file + rank;
      squares.push({
        square,
        piece: pieces[square] ?? null,
        light: (FILES.indexOf(file) + rank) % 2 === 0,
        last: last.includes(square),
        // The coordinates: ranks down the left-hand file, files along the bottom rank, as the player sees them.
        rankLabel: col === 0 ? String(rank) : null,
        fileLabel: row === 7 ? file : null,
      });
    }
  }
  let message = "";
  if (state.status === "abandoned") {
    message = "Abandoned: you left this game to start another.";
  } else if (state.status !== "playing") {
    const winner = state.result === "1-0" ? "White" : state.result === "0-1" ? "Black" : null;
    message = `${OVER[state.status]}. ${winner ? `${winner} wins` : "Drawn"} (${state.result}).`;
  } else if (state.turn === state.color) {
    message = "Your move.";
  }
  return {
    squares,
    moveRows: moveRows(state.moves),
    moveTable: moveTable(state.moves),
    message,
    material: materialView(state.material, state.color),
    commentRows: commentRows(state.moves, state.comments ?? []),
  };
}

/** The comments of a saved game, each labelled with the move it follows: "2. g4: …", "2... Qh4#: …". */
export function commentRows(moves, comments) {
  return comments.map(({ ply, text }) => {
    if (ply <= 0) return `Start: ${text}`;
    const number = Math.ceil(ply / 2);
    const label = ply % 2 === 1 ? `${number}. ${moves[ply - 1] ?? ""}` : `${number}... ${moves[ply - 1] ?? ""}`;
    return `${label.trimEnd()}: ${text}`;
  });
}

/** The game a page address names: /games/<id>, or the old /?game=<id>; null for none. */
export function gameIdFromLocation(pathname, search) {
  const m = /^\/games\/([^/]+)\/?$/.exec(pathname);
  const id = m ? m[1] : new URLSearchParams(search).get("game");
  return id !== null && GAME_ID.test(id) ? id : null;
}

/**
 * What a response (or a fetch that threw) means for the page: "ok" (2xx), "missing" (404: the game
 * doesn't exist), "unreachable" (no answer, or 502/503/504 from the proxy), "failing" (any other
 * 5xx: the server is up but in trouble, worth retrying), "refused" (any other 4xx).
 */
export function classify(outcome) {
  if (outcome instanceof Error || !outcome || typeof outcome.status !== "number") return "unreachable";
  if (outcome.ok) return "ok";
  if (outcome.status === 404) return "missing";
  if (outcome.status === 502 || outcome.status === 503 || outcome.status === 504) return "unreachable";
  if (outcome.status >= 500) return "failing";
  return "refused";
}

/** What the page says while the server answers with an error it may recover from (a 500). */
export const SERVER_TROUBLE = "The server ran into a problem; trying again…";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function errorOf(res) {
  try {
    const data = await res.json();
    if (data && data.error) return data.error;
  } catch {
    // not JSON
  }
  return `The server answered ${res.status}.`;
}

/**
 * Send a request until the server gives an answer worth acting on: while it is unreachable or
 * failing, say so (onReconnecting) and try again after `sleep`, 1 s doubling to 10 s, without limit.
 * Resolves to { kind, res } with kind "ok", "missing" or "refused".
 */
async function untilAnswered(send, { sleep = wait, onReconnecting = () => undefined, firstDelay = 1000, maxDelay = 10000 }) {
  let delay = firstDelay;
  for (;;) {
    let res;
    try {
      res = await send();
    } catch (err) {
      res = err instanceof Error ? err : new Error(String(err));
    }
    const kind = classify(res);
    if (kind === "ok" || kind === "missing" || kind === "refused") return { kind, res };
    onReconnecting(kind === "unreachable" ? RECONNECTING : SERVER_TROUBLE);
    await sleep(delay);
    delay = Math.min(delay * 2, maxDelay);
  }
}

/**
 * Open a game: GET it, retrying while the server can't be reached or fails (untilAnswered).
 * Resolves to { outcome: "ok", state }, { outcome: "missing" } (offer a new game), or
 * { outcome: "refused", error }.
 */
export async function loadGame({ fetchFn, id, ...retry }) {
  for (;;) {
    const { kind, res } = await untilAnswered(() => fetchFn(`/api/games/${encodeURIComponent(id)}`, { method: "GET", headers: {} }), retry);
    if (kind === "missing") return { outcome: "missing" };
    if (kind === "refused") return { outcome: "refused", error: await errorOf(res) };
    try {
      return { outcome: "ok", state: await res.json() };
    } catch {
      // a body cut off on the way: ask again
      (retry.onReconnecting ?? (() => undefined))(RECONNECTING);
      await (retry.sleep ?? wait)(retry.firstDelay ?? 1000);
    }
  }
}

/** Open the game with this id and show it (the page's controller; app.js passes the DOM effects). */
export async function openGameById(id, { showGame, showStart, showError, ...rest }) {
  const out = await loadGame({ id, ...rest });
  if (out.outcome === "ok") {
    showGame(out.state);
  } else if (out.outcome === "missing") {
    // The only answer that offers a new game: the server says this game doesn't exist (NFR-14.e).
    showStart();
    showError("There is no game at that address any more; start a new one.");
  } else {
    showStart();
    showError(`Could not open that game: ${out.error}`);
  }
  return out.outcome;
}

/**
 * What the page does when it loads: open the game its address names (/games/<id>, or the old
 * /?game=<id>, rewritten through replaceUrl), or show the start form when it names none.
 * Resolves to "start", "ok", "missing" or "refused".
 */
export async function openGame({ location, replaceUrl = () => undefined, ...effects }) {
  const id = gameIdFromLocation(location.pathname, location.search);
  if (!id) {
    effects.showStart();
    return "start";
  }
  if (location.pathname !== `/games/${id}`) replaceUrl(`/games/${encodeURIComponent(id)}`);
  return openGameById(id, effects);
}

/**
 * Start a new game from the start form. A game the player left in progress (pendingAbandon) is
 * abandoned first (FR-5.a): retried while the server can't be reached or fails; settled by 2xx,
 * 404 (gone) or 409 (already over). Any other refusal shows the error, keeps it pending and creates
 * nothing. Once the old game is abandoned it is no longer playable, so if the new game then fails to
 * start the page goes back to the start state (showStart) before showing the error (#31).
 * Resolves to { pendingAbandon, state }: the abandon still owed, and the new game or null.
 */
export async function startNewGame({ fetchFn, pendingAbandon, color, strength, showGame, showStart = () => undefined, showError, replaceUrl = () => undefined, ...retry }) {
  if (pendingAbandon) {
    const { kind, res } = await untilAnswered(
      () => fetchFn(`/api/games/${encodeURIComponent(pendingAbandon)}/abandon`, { method: "POST", headers: {} }),
      retry,
    );
    if (kind === "refused" && res.status !== 409) {
      showError(`Your last game could not be closed, so no new game was started: ${await errorOf(res)}`);
      return { pendingAbandon, state: null };
    }
  }
  // Sent once, not retried: a lost answer could otherwise start two games. The player can press again.
  let state;
  try {
    state = await call(fetchFn, "POST", "/api/games", { color, strength });
  } catch (err) {
    if (pendingAbandon) showStart();
    showError(err.kind === "unreachable" ? "The server can't be reached, so the new game was not started; please try again." : err.message);
    return { pendingAbandon: null, state: null };
  }
  replaceUrl(`/games/${encodeURIComponent(state.id)}`);
  showGame(state);
  return { pendingAbandon: null, state };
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

/** An error carrying what classify() said about the failed request. */
class RequestError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind;
  }
}

async function call(fetchFn, method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetchFn(path, init);
  } catch (err) {
    throw new RequestError(err instanceof Error ? err.message : String(err), "unreachable");
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    // not JSON: the status line below says what happened
  }
  if (!res.ok) throw new RequestError((data && data.error) || `The server answered ${res.status}.`, classify(res));
  return data;
}

/** One API request returning the game state; throws with the server's one-line error. */
export function api(fetchFn, method, path, body) {
  return call(fetchFn, method, path, body);
}

/**
 * Send a request that changes the game (a move, a takeback). On success, the state the server
 * returned. On refusal, the server's message and the game as the server now has it (re-fetched),
 * so a refused move leaves the board as it was. `state` is null only if the re-fetch fails too;
 * `unreachable` is true when that was because the server can't be reached: the page then
 * reconnects (loadGame) instead of showing an error.
 */
export async function submit(fetchFn, method, path, body, gameId) {
  try {
    return { state: await call(fetchFn, method, path, body), error: null, unreachable: false };
  } catch (err) {
    let state = null;
    let unreachable = false;
    try {
      state = await call(fetchFn, "GET", `/api/games/${encodeURIComponent(gameId)}`);
    } catch (again) {
      // keep state null: the caller keeps what it last drew
      unreachable = again instanceof RequestError && again.kind === "unreachable";
    }
    return { state, error: err.message, unreachable };
  }
}
