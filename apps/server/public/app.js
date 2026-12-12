// The game page (#6). Plain ES module, no build step. The server decides everything: legality,
// the position and the move list. This script draws the state the API returns (through board.js)
// and sends the player's clicks; after every request it redraws from the server's answer.
// A game's address is /games/<id> (NFR-14.d). While the server can't be reached the page says it is
// reconnecting and keeps retrying; it offers a new game only when the server says the game doesn't
// exist (NFR-14.e). Starting a new game while one is in progress abandons it (FR-5.a).
import { api, gameIdFromLocation, isPromotion, loadGame, materialView, piecesFrom, RECONNECTING, submit, view } from "/board.js";

const $ = (id) => document.getElementById(id);
const form = $("start");
const gameView = $("game");
const boardEl = $("board");
const movesEl = $("moves");
const commentsEl = $("comments");
const infoEl = $("info");
const messageEl = $("message");
const promotionEl = $("promotion");
const takebackButton = $("takeback");
const materialTopEl = $("material-top");
const materialBottomEl = $("material-bottom");

const GLYPHS = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙", k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };

let game = null; // the last state the server returned
let selected = null; // the square of the piece the player picked
let pendingPromotion = null; // { from, to } while the promotion choice is open
let busy = false;
let toAbandon = null; // the id of a game in progress the player left with "New game"

const fetchFn = (path, init) => fetch(path, init);
const isMine = (piece) => piece && (game.color === "white" ? piece === piece.toUpperCase() : piece === piece.toLowerCase());
const myTurn = () => game && game.status === "playing" && game.turn === game.color;

function setMessage(text, isError = false) {
  messageEl.textContent = text;
  messageEl.classList.toggle("error", isError);
}

function drawBoard() {
  boardEl.replaceChildren();
  for (const sq of view(game).squares) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = `square ${sq.light ? "light" : "dark"}`;
    if (sq.last) cell.classList.add("last");
    if (selected === sq.square) cell.classList.add("selected");
    cell.dataset.square = sq.square;
    cell.textContent = sq.piece ? GLYPHS[sq.piece] : "";
    cell.setAttribute("aria-label", sq.piece ? `${sq.square} ${sq.piece}` : sq.square);
    cell.addEventListener("click", () => onSquare(sq.square));
    boardEl.append(cell);
  }
}

/** The material strips (FR-20): each side's captures and, for the side ahead, "+N". */
function drawMaterial() {
  const strips = materialView(game.material, game.color);
  for (const [el, strip] of [[materialTopEl, strips.top], [materialBottomEl, strips.bottom]]) {
    const pieces = document.createElement("span");
    pieces.className = "captured";
    pieces.textContent = strip.pieces.map((p) => GLYPHS[p]).join("");
    const balance = document.createElement("span");
    balance.className = "balance";
    balance.textContent = strip.balance;
    el.replaceChildren(pieces, balance);
    el.setAttribute("aria-label", `${strip.side === "white" ? "White" : "Black"} captured ${strip.pieces.join(" ") || "nothing"}${strip.balance ? `, ${strip.balance}` : ""}`);
  }
}

function render(state) {
  game = state;
  selected = null;
  pendingPromotion = null;
  promotionEl.hidden = true;
  form.hidden = true;
  gameView.hidden = false;
  const drawn = view(game);
  const side = game.color === "white" ? "White" : "Black";
  // The picker's own label, so a rating below the floor reads "(approximate)" here too.
  const label = form.strength.querySelector(`option[value="${game.strength}"]`)?.textContent ?? String(game.strength);
  infoEl.textContent = `You play ${side} against the bot at ${label}.`;
  drawBoard();
  drawMaterial();
  movesEl.replaceChildren(
    ...drawn.moveRows.map((row) => {
      const li = document.createElement("li");
      li.textContent = row;
      return li;
    }),
  );
  commentsEl.replaceChildren(
    ...drawn.commentRows.map((row) => {
      const li = document.createElement("li");
      li.textContent = row;
      return li;
    }),
  );
  commentsEl.hidden = drawn.commentRows.length === 0;
  takebackButton.hidden = game.status === "abandoned"; // a saved, abandoned game is read-only
  setMessage(drawn.message);
}

/**
 * Open a game by id, retrying while the server can't be reached. Only a game the server says
 * doesn't exist brings back the start form.
 */
async function open(id) {
  busy = true;
  const out = await loadGame({ fetchFn, id, onReconnecting: (text) => setMessage(text) });
  busy = false;
  if (out.outcome === "ok") {
    render(out.state);
  } else if (out.outcome === "missing") {
    showStart();
    setMessage("There is no game at that address any more; start a new one.", true);
  } else {
    setMessage(`Could not open that game: ${out.error}`, true);
  }
}

async function request(method, path, body) {
  busy = true;
  takebackButton.disabled = true;
  setMessage("The bot is thinking…");
  const { state, error, unreachable } = await submit(fetchFn, method, path, body, game.id);
  takebackButton.disabled = false;
  if (unreachable) {
    // The move may or may not have arrived: draw whatever the server has once it answers again.
    setMessage(RECONNECTING);
    busy = false;
    await open(game.id);
    return;
  }
  busy = false;
  if (state) render(state);
  else drawBoard();
  if (error) setMessage(error, true);
}

function onSquare(square) {
  if (busy || pendingPromotion || !myTurn()) return;
  const pieces = piecesFrom(game.fen);
  if (isMine(pieces[square])) {
    selected = selected === square ? null : square;
    drawBoard();
    return;
  }
  if (!selected) return;
  const from = selected;
  if (isPromotion(pieces, from, square)) {
    pendingPromotion = { from, to: square };
    promotionEl.hidden = false;
    return;
  }
  void request("POST", `/api/games/${game.id}/moves`, { from, to: square });
}

promotionEl.addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (!button || !pendingPromotion) return;
  const { from, to } = pendingPromotion;
  pendingPromotion = null;
  promotionEl.hidden = true;
  if (button.dataset.piece) void request("POST", `/api/games/${game.id}/moves`, { from, to, promotion: button.dataset.piece });
  else {
    selected = null;
    drawBoard();
  }
});

takebackButton.addEventListener("click", () => {
  if (!busy && !pendingPromotion && game) void request("POST", `/api/games/${game.id}/takeback`);
});

function showStart() {
  game = null;
  gameView.hidden = true;
  form.hidden = false;
  history.replaceState(null, "", "/");
  setMessage("");
}

$("new-game").addEventListener("click", () => {
  if (busy) return;
  toAbandon = game && game.status === "playing" ? game.id : null;
  showStart();
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  busy = true;
  setMessage("Starting…");
  try {
    if (toAbandon) {
      // The game left in progress is saved as abandoned before the next one starts.
      await api(fetchFn, "POST", `/api/games/${encodeURIComponent(toAbandon)}/abandon`).catch(() => undefined);
      toAbandon = null;
    }
    const state = await api(fetchFn, "POST", "/api/games", { color: form.color.value, strength: Number(form.strength.value) });
    history.replaceState(null, "", `/games/${encodeURIComponent(state.id)}`);
    busy = false;
    render(state);
  } catch (err) {
    busy = false;
    setMessage(err.message, true);
  }
});

const id = gameIdFromLocation(location.pathname, location.search);
if (id) {
  if (location.pathname !== `/games/${id}`) history.replaceState(null, "", `/games/${encodeURIComponent(id)}`);
  void open(id);
} else {
  showStart();
}
