// The game page (#6). Plain ES module, no build step. The server decides everything: legality,
// the position and the move list. This script only draws the state the API returns and sends
// the player's clicks; after every request it redraws from the server's answer.

const $ = (id) => document.getElementById(id);
const form = $("start");
const gameView = $("game");
const boardEl = $("board");
const movesEl = $("moves");
const infoEl = $("info");
const messageEl = $("message");
const promotionEl = $("promotion");

const GLYPHS = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙", k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const FILES = "abcdefgh";
const OVER = { checkmate: "Checkmate", stalemate: "Stalemate", draw: "Draw" };

let game = null; // the last state the server returned
let selected = null; // the square of the piece the player picked
let pendingPromotion = null; // { from, to } while the promotion choice is open
let busy = false;

async function api(method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await fetch(path, init);
  let data = null;
  try {
    data = await res.json();
  } catch {
    // not JSON: fall through to the status line
  }
  if (!res.ok) throw new Error((data && data.error) || `The server answered ${res.status}.`);
  return data;
}

/** The pieces on the board, by square ("e4" -> "P"), from the FEN. */
function piecesFrom(fen) {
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

const isMine = (piece) => piece && (game.color === "white" ? piece === piece.toUpperCase() : piece === piece.toLowerCase());
const myTurn = () => game && game.status === "playing" && game.turn === game.color;

function setMessage(text, isError = false) {
  messageEl.textContent = text;
  messageEl.classList.toggle("error", isError);
}

function drawBoard() {
  const pieces = piecesFrom(game.fen);
  const ranks = game.color === "white" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const files = game.color === "white" ? [...FILES] : [...FILES].reverse();
  boardEl.replaceChildren();
  for (const rank of ranks) {
    for (const file of files) {
      const square = file + rank;
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "square " + ((FILES.indexOf(file) + rank) % 2 === 0 ? "light" : "dark");
      if (game.lastMove && (game.lastMove.from === square || game.lastMove.to === square)) cell.classList.add("last");
      if (selected === square) cell.classList.add("selected");
      cell.dataset.square = square;
      const piece = pieces[square];
      cell.textContent = piece ? GLYPHS[piece] : "";
      cell.setAttribute("aria-label", piece ? `${square} ${piece}` : square);
      cell.addEventListener("click", () => onSquare(square, pieces));
      boardEl.append(cell);
    }
  }
}

function drawMoves() {
  movesEl.replaceChildren();
  for (let i = 0; i < game.moves.length; i += 2) {
    const li = document.createElement("li");
    li.textContent = game.moves[i] + (game.moves[i + 1] ? "  " + game.moves[i + 1] : "");
    movesEl.append(li);
  }
}

function render(state) {
  game = state;
  selected = null;
  pendingPromotion = null;
  promotionEl.hidden = true;
  form.hidden = true;
  gameView.hidden = false;
  const side = game.color === "white" ? "White" : "Black";
  // The picker's own label, so a rating below the floor reads "(approximate)" here too.
  const label = form.strength.querySelector(`option[value="${game.strength}"]`)?.textContent ?? String(game.strength);
  infoEl.textContent = `You play ${side} against the bot at ${label}.`;
  drawBoard();
  drawMoves();
  $("takeback").disabled = busy;
  if (game.status !== "playing") {
    const winner = game.result === "1-0" ? "White" : game.result === "0-1" ? "Black" : null;
    setMessage(`${OVER[game.status]}. ${winner ? `${winner} wins` : "Drawn"} (${game.result}).`);
  } else {
    setMessage(myTurn() ? "Your move." : "");
  }
}

async function request(method, path, body) {
  busy = true;
  setMessage("The bot is thinking…");
  try {
    render(await api(method, path, body));
  } catch (err) {
    // Redraw from the server's own state, so a refused move leaves the board as it was.
    try {
      render(await api("GET", `/api/games/${game.id}`));
    } catch {
      // keep the last drawn state
    }
    setMessage(err.message, true);
  } finally {
    busy = false;
    $("takeback").disabled = false;
  }
}

function onSquare(square, pieces) {
  if (busy || !myTurn()) return;
  if (isMine(pieces[square])) {
    selected = selected === square ? null : square;
    drawBoard();
    return;
  }
  if (!selected) return;
  const from = selected;
  const piece = pieces[from];
  if ((piece === "P" && square[1] === "8") || (piece === "p" && square[1] === "1")) {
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

$("takeback").addEventListener("click", () => {
  if (!busy && game) void request("POST", `/api/games/${game.id}/takeback`);
});

function showStart() {
  game = null;
  gameView.hidden = true;
  form.hidden = false;
  history.replaceState(null, "", location.pathname);
  setMessage("");
}

$("new-game").addEventListener("click", showStart);

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  busy = true;
  setMessage("Starting…");
  try {
    const state = await api("POST", "/api/games", { color: form.color.value, strength: Number(form.strength.value) });
    history.replaceState(null, "", `?game=${encodeURIComponent(state.id)}`);
    busy = false;
    render(state);
  } catch (err) {
    busy = false;
    setMessage(err.message, true);
  }
});

const id = new URLSearchParams(location.search).get("game");
if (id) {
  api("GET", `/api/games/${encodeURIComponent(id)}`).then(render, (err) => {
    showStart();
    setMessage(`Could not reopen that game: ${err.message}`, true);
  });
} else {
  showStart();
}
