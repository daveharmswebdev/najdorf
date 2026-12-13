// The game page (#6). Plain ES module, no build step. The server decides everything: legality,
// the position and the move list. This script draws the state the API returns (through board.js)
// and sends the player's clicks; after every request it redraws from the server's answer.
// A game's address is /games/<id> (NFR-14.d). While the server can't be reached the page says it is
// reconnecting and keeps retrying; it offers a new game only when the server says the game doesn't
// exist (NFR-14.e). Starting a new game while one is in progress abandons it (FR-5.a).
// The layout is the old chess tutor's (#31): the board is always drawn (the starting position before
// a game), the new-game card is always there, and the top bar's New game only moves focus to it.
import { headline, isPromotion, materialView, openGame, openGameById, piecesFrom, previewState, RECONNECTING, startNewGame, submit, view } from "/board.js";
import { PIECES } from "/pieces.js";

const $ = (id) => document.getElementById(id);
const form = $("start");
const boardEl = $("board");
const movesEl = $("moves");
const commentsEl = $("comments");
const infoEl = $("info");
const messageEl = $("message");
const promotionEl = $("promotion");
const takebackButton = $("takeback");
const materialTopEl = $("material-top");
const materialBottomEl = $("material-bottom");
const noMovesEl = $("no-moves");

/** The captured pieces on the Bot and You rows are drawn as glyphs, as in the old app. */
const GLYPHS = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙", k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };

let game = null; // the last state the server returned
let selected = null; // the square of the piece the player picked
let pendingPromotion = null; // { from, to } while the promotion choice is open
let busy = false;
let toAbandon = null; // the id of a game left for a new one whose abandon the server has not yet confirmed

const fetchFn = (path, init) => fetch(path, init);
const isMine = (piece) => piece && (game.color === "white" ? piece === piece.toUpperCase() : piece === piece.toLowerCase());
const myTurn = () => game && game.status === "playing" && game.turn === game.color;

function setMessage(text, isError = false) {
  messageEl.textContent = text;
  messageEl.classList.toggle("error", isError);
}

/** The game on the board, or the starting position from the chosen side before a game. */
const shown = () => game ?? previewState(form.color.value === "black" ? "black" : "white");

function coordinate(kind, text) {
  const span = document.createElement("span");
  span.className = `coord ${kind}`;
  span.setAttribute("aria-hidden", "true");
  span.textContent = text;
  return span;
}

function drawBoard() {
  boardEl.replaceChildren();
  for (const sq of view(shown()).squares) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = `square ${sq.light ? "light" : "dark"}`;
    if (sq.last) cell.classList.add("last");
    if (selected === sq.square) cell.classList.add("selected");
    cell.dataset.square = sq.square;
    // The piece drawings are constant markup from pieces.js, never text from the server.
    cell.innerHTML = sq.piece ? PIECES[sq.piece] : "";
    if (sq.rankLabel) cell.append(coordinate("rank", sq.rankLabel));
    if (sq.fileLabel) cell.append(coordinate("file", sq.fileLabel));
    cell.setAttribute("aria-label", sq.piece ? `${sq.square} ${sq.piece}` : sq.square);
    cell.addEventListener("click", () => onSquare(sq.square));
    boardEl.append(cell);
  }
}

/** The Bot and You rows' colour dots, the bot's rating pill, the headline and the top bar's summary. */
function drawShell() {
  const state = shown();
  const sides = state.color === "white" ? ["black", "white"] : ["white", "black"];
  for (const [el, side] of [[$("dot-top"), sides[0]], [$("dot-bottom"), sides[1]]]) {
    el.dataset.piece = side;
    el.setAttribute("aria-label", `${side === "white" ? "White" : "Black"} pieces`);
  }
  const label = game ? (form.strength.querySelector(`option[value="${game.strength}"]`)?.textContent ?? String(game.strength)) : "";
  const pill = $("bot-strength");
  pill.hidden = !game;
  pill.textContent = label;
  pill.title = game ? `Bot strength ${label}` : "";
  const words = headline(game, label);
  $("headline-label").textContent = words.label;
  $("headline").textContent = words.title;
  $("summary").textContent = words.summary;
  infoEl.textContent = game
    ? `You play ${game.color === "white" ? "White" : "Black"} against the bot at ${label}.`
    : "Choose your side and the bot's strength, then start a game.";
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

/** The move list: one row per move number, the number printed once, the latest move highlighted. */
function drawMoves(drawn) {
  const total = game ? game.moves.length : 0;
  movesEl.replaceChildren(
    ...drawn.moveTable.map((row, i) => {
      const li = document.createElement("li");
      const number = document.createElement("span");
      number.className = "move-no";
      number.textContent = row.number;
      li.append(number);
      for (const [j, san] of [row.white, row.black].entries()) {
        const ply = document.createElement("span");
        ply.className = 2 * i + j === total - 1 ? "ply current" : "ply";
        ply.textContent = san ?? "";
        li.append(ply);
      }
      return li;
    }),
  );
  noMovesEl.hidden = total > 0;
}

function render(state) {
  game = state;
  selected = null;
  pendingPromotion = null;
  promotionEl.hidden = true;
  const drawn = view(game);
  // The picker's own label, so a rating below the floor reads "(approximate)" here too (drawShell).
  drawShell();
  drawBoard();
  drawMaterial();
  drawMoves(drawn);
  commentsEl.replaceChildren(
    ...drawn.commentRows.map((row) => {
      const li = document.createElement("li");
      li.textContent = row;
      return li;
    }),
  );
  commentsEl.hidden = drawn.commentRows.length === 0;
  takebackButton.hidden = game.status === "abandoned"; // a saved, abandoned game is read-only
  takebackButton.disabled = false;
  setMessage(drawn.message);
}

/** What board.js's controller does to the page: the DOM effects it is given. */
const effects = {
  fetchFn,
  onReconnecting: (text) => setMessage(text),
  showGame: (state) => render(state),
  showStart: () => showStart(),
  showError: (text) => setMessage(text, true),
};

/**
 * Open a game by id, retrying while the server can't be reached or fails. Only a game the server
 * says doesn't exist brings back the start form (decided in board.js: openGameById).
 */
async function open(id) {
  busy = true;
  await openGameById(id, effects);
  busy = false;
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

/** No game: the starting position from the chosen side, an empty move list, the new-game card. */
function showStart() {
  game = null;
  selected = null;
  pendingPromotion = null;
  promotionEl.hidden = true;
  history.replaceState(null, "", "/");
  drawShell();
  drawBoard();
  for (const el of [materialTopEl, materialBottomEl]) el.replaceChildren();
  drawMoves(view(shown()));
  commentsEl.replaceChildren();
  commentsEl.hidden = true;
  takebackButton.hidden = false;
  takebackButton.disabled = true;
  setMessage("Choose a side and start a new game.");
}

// The top bar's New game moves focus to the new-game card; it never starts or leaves a game itself.
$("top-new-game").addEventListener("click", () => {
  form.scrollIntoView({ block: "start" });
  (form.querySelector('input[name="color"]:checked') ?? form.querySelector("button")).focus({ preventScroll: true });
});

// Before a game, the board turns to the side the player picks.
form.addEventListener("change", (e) => {
  if (!game && e.target.name === "color") {
    drawShell();
    drawBoard();
  }
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  busy = true;
  setMessage("Starting…");
  // The game left in progress is abandoned (and saved) before the next one starts; until the server
  // confirms it, it stays pending and no new game is created (board.js: startNewGame).
  // A game in progress is left (abandoned) by starting another (FR-5.a).
  const pendingAbandon = toAbandon ?? (game && game.status === "playing" ? game.id : null);
  const out = await startNewGame({
    ...effects,
    pendingAbandon,
    color: form.color.value,
    strength: Number(form.strength.value),
    replaceUrl: (url) => history.replaceState(null, "", url),
  });
  toAbandon = out.pendingAbandon;
  busy = false;
});

busy = true;
void openGame({
  ...effects,
  location: { pathname: location.pathname, search: location.search },
  replaceUrl: (url) => history.replaceState(null, "", url),
}).finally(() => {
  busy = false;
});
