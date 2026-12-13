// The server (#6): the game page, its script and styles, the game API, and Render's health check.
// GET /api/health stays exactly as it was: Render polls it. A game's address is /games/<id> (NFR-14.d);
// /games lists the saved games (FR-5.c).
import { readdirSync, readFileSync } from "node:fs";
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createEngine } from "@najdorf/engine";
import { createGames, DEFAULT_STRENGTH, GameError, type Games, isApproximate, type SavedGame, STRENGTHS } from "./games.ts";
import { type Board, loadBoard, renderBoard } from "./promises.ts";
import { escapeHtml as escape, shell } from "./shell.ts";

export interface ServerOptions {
  /** The running version: the deployed commit, or "dev" locally. */
  version: string;
  /** The games this server plays. Defaults to games against the real engine. */
  games?: Games;
  /**
   * The promise board served at /promises (#18). Defaults to the board of this checkout, with no
   * deployed commit. null: it could not be built, and /promises answers 503.
   */
  promises?: Board | null;
}

const PUBLIC = new URL("../public/", import.meta.url);
const TYPES: Record<string, string> = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
/** Every script and stylesheet in public/ (not the .d.ts types), served as is: the files the look check reads. */
const ASSETS: Record<string, { type: string; body: string }> = Object.fromEntries(
  readdirSync(PUBLIC)
    .filter((f) => !f.endsWith(".d.ts") && TYPES[f.slice(f.lastIndexOf("."))])
    .map((f) => [`/${f}`, { type: TYPES[f.slice(f.lastIndexOf("."))]!, body: readFileSync(new URL(f, PUBLIC), "utf8") }]),
);

/** The strength picker: every choosable rating, those below the UCI_Elo floor marked approximate (FR-1.b, FR-3.d). */
function strengthOptions(): string {
  return STRENGTHS.map((s) => {
    const label = isApproximate(s) ? `${s} (approximate)` : `${s}`;
    return `<option value="${s}"${s === DEFAULT_STRENGTH ? " selected" : ""}>${label}</option>`;
  }).join("\n        ");
}

/**
 * The game page (#6; the old chess tutor's layout, #31): the Bot row, the board and the You row in
 * the board column; the new-game card, the status card and the Moves card beside it. app.js draws
 * the board and rewrites the headline, the summary and the cards from each server state.
 */
function page(version: string): string {
  const body = `  <div class="columns">
    <div class="board-column">
      <div class="board-side top">
        <span class="side-dot" id="dot-top" role="img" aria-label="Black pieces"></span>
        <span class="side-name">Bot</span>
        <span class="rating-pill" id="bot-strength" hidden></span>
        <div id="material-top" class="material"></div>
      </div>
      <div id="board" role="grid" aria-label="Chess board"></div>
      <div class="board-side bottom">
        <span class="side-dot" id="dot-bottom" role="img" aria-label="White pieces"></span>
        <span class="side-name">You</span>
        <div id="material-bottom" class="material"></div>
      </div>
      <div id="promotion" hidden>
        <span>Promote to</span>
        <button type="button" data-piece="q">Queen</button>
        <button type="button" data-piece="r">Rook</button>
        <button type="button" data-piece="b">Bishop</button>
        <button type="button" data-piece="n">Knight</button>
        <button type="button" data-piece="">Cancel</button>
      </div>
    </div>
    <aside class="side">
      <form id="start" class="panel new-game">
        <fieldset class="play-as">
          <legend>Play as</legend>
          <div class="switch">
            <label class="switch-option"><input type="radio" name="color" value="white" checked><span>White</span></label>
            <label class="switch-option"><input type="radio" name="color" value="black"><span>Black</span></label>
          </div>
        </fieldset>
        <label class="strength">Bot strength (Lichess-style rating)
          <select name="strength">
            ${strengthOptions()}
          </select>
        </label>
        <p class="note">Below 1320 the bot's strength is approximate.</p>
        <button type="submit">Start game</button>
      </form>
      <div class="panel status">
        <p id="message" role="status"></p>
      </div>
      <div class="panel" id="game">
        <h2>Moves</h2>
        <p class="muted" id="no-moves">No moves yet.</p>
        <ol id="moves" aria-label="Moves"></ol>
        <ol id="comments" aria-label="Comments" hidden></ol>
        <div class="actions">
          <button type="button" id="takeback" disabled>Take back</button>
        </div>
      </div>
    </aside>
  </div>`;
  return shell({
    title: "Najdorf",
    summary: "No game in progress",
    label: "New game",
    heading: "Pick a side and start a game.",
    deck: `<p class="headline-deck" id="info">Choose your side and the bot's strength, then start a game.</p>`,
    body,
    footer: `Version ${escape(version)} · <a href="/games">Saved games</a> · <a href="/promises">Promises</a>`,
    scripts: `<script type="module" src="/app.js"></script>\n`,
    gamePage: true,
  });
}

const STATUS_LABEL: Record<SavedGame["status"], string> = {
  checkmate: "Checkmate",
  stalemate: "Stalemate",
  draw: "Draw",
  abandoned: "Abandoned",
};

/** The saved games (FR-5.c): finished and abandoned, newest first, each a link to its address. */
function savedPage(version: string, saved: SavedGame[]): string {
  const rows = saved.map((g) => {
    const strength = isApproximate(g.strength) ? `${g.strength} (approximate)` : String(g.strength);
    const result = g.status === "abandoned" ? "Abandoned" : `${STATUS_LABEL[g.status]}, ${g.result}`;
    return `<tr class="saved"><td>${new Date(g.endedAt).toISOString().slice(0, 10)}</td><td>${g.color === "white" ? "White" : "Black"}</td><td>${escape(strength)}</td><td>${escape(result)}</td><td><a href="/games/${encodeURIComponent(g.id)}">Open</a></td></tr>`;
  });
  const body = `  ${
    rows.length === 0
      ? `<p>No saved games yet. A game is saved when it ends, or when you leave it to start another.</p>`
      : `<div class="table-wrap panel"><table class="saved-games">
    <thead><tr><th>Date</th><th>You played</th><th>Bot strength</th><th>Result</th><th></th></tr></thead>
    <tbody>
    ${rows.join("\n    ")}
    </tbody>
  </table></div>`
  }
  <p><a href="/">Play</a></p>`;
  return shell({
    title: "Saved games · Najdorf",
    summary: `${saved.length} saved ${saved.length === 1 ? "game" : "games"}`,
    label: "Your games",
    heading: "Saved games",
    body,
    footer: `Version ${escape(version)} · <a href="/promises">Promises</a>`,
  });
}

const GAME_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Request bodies are small JSON objects: at most this many bytes. */
const MAX_BODY = 4096;

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > MAX_BODY) throw new GameError(413, "The request body is too large.");
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  if (body.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new GameError(400, "The request body is not valid JSON.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new GameError(400, "The request body must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

const json = (res: ServerResponse, status: number, value: unknown): void => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(value));
};

const text = (res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void => {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", ...headers }).end(body);
};

type Route = { methods: string[]; handle: (req: IncomingMessage, res: ServerResponse, id: string) => Promise<void> | void };

const sendHtml = (res: ServerResponse, body: string): void =>
  void res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(body);

export function createServer({ version, games = createGames({ createEngine: () => createEngine() }), promises }: ServerOptions): Server {
  const html = page(version);
  // Built once: the deployed files don't change while the server runs.
  let promisesHtml: string | null = null;
  try {
    const board = promises === undefined ? loadBoard({ sha: null }) : promises;
    if (board) promisesHtml = renderBoard(board);
  } catch (err) {
    console.error(`The promise board could not be built: ${err instanceof Error ? err.message : String(err)}`);
  }

  function route(path: string, search: URLSearchParams): Route | null {
    if (path === "/api/health") {
      return { methods: ["GET", "HEAD"], handle: (_q, res) => json(res, 200, { ok: true, version }) };
    }
    if (path === "/") {
      // An old address, /?game=<id>, now lives at /games/<id>.
      const old = search.get("game");
      if (old !== null && GAME_ID.test(old)) {
        return { methods: ["GET", "HEAD"], handle: (_q, res) => void res.writeHead(302, { location: `/games/${old}` }).end() };
      }
      return { methods: ["GET", "HEAD"], handle: (_q, res) => sendHtml(res, html) };
    }
    if (path === "/games") {
      return { methods: ["GET", "HEAD"], handle: (_q, res) => sendHtml(res, savedPage(version, games.saved())) };
    }
    const at = /^\/games\/([^/]+)$/.exec(path);
    if (at) {
      // The game page, which opens the game in its address (NFR-14.d); app.js says if it doesn't exist.
      return GAME_ID.test(at[1]!) ? { methods: ["GET", "HEAD"], handle: (_q, res) => sendHtml(res, html) } : null;
    }
    if (path === "/promises") {
      return {
        methods: ["GET", "HEAD"],
        handle: (_q, res) =>
          promisesHtml === null
            ? text(res, 503, "The promise board could not be built; the game still works.\n")
            : void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(promisesHtml),
      };
    }
    const asset = ASSETS[path];
    if (asset) {
      return { methods: ["GET", "HEAD"], handle: (_q, res) => void res.writeHead(200, { "content-type": asset.type }).end(asset.body) };
    }
    if (path === "/api/games") {
      return {
        methods: ["POST"],
        handle: async (req, res) => {
          const body = await readJson(req);
          json(res, 201, await games.create({ color: body.color, strength: body.strength }));
        },
      };
    }
    const m = /^\/api\/games\/([A-Za-z0-9_-]{1,64})(\/moves|\/takeback|\/abandon|\/pgn)?$/.exec(path);
    if (!m) return null;
    const action = m[2];
    if (!action) return { methods: ["GET", "HEAD"], handle: async (_q, res, id) => json(res, 200, await games.get(id)) };
    if (action === "/moves") {
      return { methods: ["POST"], handle: async (req, res, id) => json(res, 200, await games.move(id, await readJson(req))) };
    }
    if (action === "/abandon") {
      return { methods: ["POST"], handle: async (_q, res, id) => json(res, 200, await games.abandon(id)) };
    }
    if (action === "/pgn") {
      return {
        methods: ["GET", "HEAD"],
        handle: async (_q, res, id) =>
          text(res, 200, await games.pgn(id), { "content-disposition": `inline; filename="najdorf-${id}.pgn"`, "cache-control": "no-store" }),
      };
    }
    return { methods: ["POST"], handle: async (_q, res, id) => json(res, 200, await games.takeback(id)) };
  }

  return createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const r = route(path, url.searchParams);
    if (!r) {
      if (path.startsWith("/api/")) json(res, 404, { error: "Not found." });
      else text(res, 404, "Not found\n");
      return;
    }
    if (!r.methods.includes(req.method ?? "GET")) {
      text(res, 405, "Method not allowed\n", { allow: r.methods.join(", ") });
      return;
    }
    const id = /^\/api\/games\/([^/]+)/.exec(path)?.[1] ?? "";
    Promise.resolve()
      .then(() => r.handle(req, res, id))
      .catch((err: unknown) => {
        if (res.headersSent) return;
        if (err instanceof GameError) json(res, err.status, { error: err.message });
        else {
          console.error(err);
          json(res, 500, { error: "Something went wrong on the server." });
        }
      });
  });
}
