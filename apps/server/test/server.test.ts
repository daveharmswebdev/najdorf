// The server: Render's health check, the page, and the game API, driven over HTTP with a fake Engine.
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "../src/server.ts";
import { createGames, type Games } from "../src/games.ts";
import { FakeEngines } from "./fake-engine.ts";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

let cleanup: (() => Promise<void>) | undefined;

async function start(
  version = "abc1234",
  options: { maxEngines?: number; idleMs?: number } = {},
): Promise<{ base: string; engines: FakeEngines; games: Games }> {
  const engines = new FakeEngines();
  const games = createGames({ createEngine: engines.factory, ...options });
  const server = createServer({ version, games });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup = async () => {
    await games.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, engines, games };
}

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

interface State {
  id: string;
  color: "white" | "black";
  strength: number;
  fen: string;
  moves: string[];
  turn: "white" | "black";
  status: string;
  result: string | null;
}

async function call(base: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  const res = await fetch(`${base}${path}`, init);
  return { status: res.status, json: await res.json() };
}

async function newGame(base: string, color: string, strength: number): Promise<State> {
  const { status, json } = await call(base, "POST", "/api/games", { color, strength });
  expect(status).toBe(201);
  return json as State;
}

async function play(base: string, id: string, move: object): Promise<State> {
  const { status, json } = await call(base, "POST", `/api/games/${id}/moves`, move);
  expect(status, JSON.stringify(json)).toBe(200);
  return json as State;
}

const getGame = async (base: string, id: string): Promise<State> => (await call(base, "GET", `/api/games/${id}`)).json;

/** The options of the strength picker in the served page: value, label, selected. */
function strengthOptions(html: string): { value: number; label: string; selected: boolean }[] {
  const select = /<select[^>]*name="strength"[^>]*>([\s\S]*?)<\/select>/.exec(html);
  expect(select, "the page has a strength picker").not.toBeNull();
  return [...select![1]!.matchAll(/<option([^>]*)>([^<]*)<\/option>/g)].map((m) => ({
    value: Number(/value="([^"]*)"/.exec(m[1]!)?.[1]),
    label: m[2]!.trim(),
    selected: /\bselected\b/.test(m[1]!),
  }));
}

describe("health check and page", () => {
  it("answers the health check with ok and the running version", async () => {
    const { base } = await start("abc1234");
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(await res.json()).toEqual({ ok: true, version: "abc1234" });
  });

  it("serves the game page with its script, styles and the running version in the footer", async () => {
    const { base } = await start("abc1234");
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);
    const html = await res.text();
    expect(html).toContain("Najdorf");
    expect(html).toMatch(/<footer[^>]*>[\s\S]*abc1234[\s\S]*<\/footer>/);
    expect(html).toContain('<script type="module" src="/app.js"></script>');
    expect(html).toMatch(/name="color"[^>]*value="white"/);
    expect(html).toMatch(/name="color"[^>]*value="black"/);
    const js = await fetch(`${base}/app.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toMatch(/^text\/javascript/);
    expect(await js.text()).toContain('from "/board.js"');
    const board = await fetch(`${base}/board.js`);
    expect(board.status).toBe(200);
    expect(board.headers.get("content-type")).toMatch(/^text\/javascript/);
    expect(await board.text()).toContain("export async function submit");
  });

  it("app.js drives the page through board.js's controller: openGame on load and startNewGame on the start form", async () => {
    const { base } = await start();
    const js = await (await fetch(`${base}/app.js`)).text();
    expect(js).toMatch(/import \{[^}]*\bopenGame\b[^}]*\bstartNewGame\b[^}]*\} from "\/board\.js"/);
    expect(js).toMatch(/openGame\(\{/);
    expect(js).toMatch(/startNewGame\(\{/);
    const css = await fetch(`${base}/app.css`);
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toMatch(/^text\/css/);
  });

  it("[FR-20.a] the page has a material strip on each side of the board, one above it and one below it, drawn by app.js", async () => {
    const { base } = await start();
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toMatch(/id="material-top"[\s\S]*id="board"[\s\S]*id="material-bottom"/);
    const js = await (await fetch(`${base}/app.js`)).text();
    expect(js).toContain("materialView");
    expect(js).toMatch(/material-top[\s\S]*material-bottom/);
  });

  it("escapes the version in the page", async () => {
    const { base } = await start("<script>x</script>");
    const html = await (await fetch(`${base}/`)).text();
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("answers 404 for anything else, and 405 for a wrong method", async () => {
    const { base } = await start();
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    expect((await fetch(`${base}/api/games/nope`)).status).toBe(404);
    expect((await fetch(`${base}/api/health`, { method: "POST" })).status).toBe(405);
    expect((await fetch(`${base}/api/games`, { method: "GET" })).status).toBe(405);
  });

  it("[FR-1.b] the served strength picker offers exactly 500 to 2500 in steps of 100, with 1400 selected", async () => {
    const { base } = await start();
    const options = strengthOptions(await (await fetch(`${base}/`)).text());
    const expected = Array.from({ length: 21 }, (_, i) => 500 + 100 * i);
    expect(options.map((o) => o.value)).toEqual(expected);
    expect(options.filter((o) => o.selected).map((o) => o.value)).toEqual([1400]);
    for (const o of options) expect(o.label).toContain(String(o.value));
  });

  it("[FR-3.d] the served strength picker marks every rating below 1320, and none at or above it, as approximate", async () => {
    const { base } = await start();
    const options = strengthOptions(await (await fetch(`${base}/`)).text());
    const below = options.filter((o) => o.value < 1320);
    const above = options.filter((o) => o.value >= 1320);
    expect(below.map((o) => o.value)).toEqual([500, 600, 700, 800, 900, 1000, 1100, 1200, 1300]);
    for (const o of below) expect(o.label, `${o.value}`).toMatch(/approximate/i);
    for (const o of above) expect(o.label, `${o.value}`).not.toMatch(/approximate/i);
  });
});

describe("starting and reopening a game", () => {
  it("[FR-1.a] starts a game as White: the start position, the player to move, and the player's move is accepted", async () => {
    const { base, engines } = await start();
    const game = await newGame(base, "white", 1400);
    expect(game).toMatchObject({ color: "white", strength: 1400, fen: START_FEN, moves: [], turn: "white", status: "playing", result: null });
    expect(engines.calls).toHaveLength(0);
    const after = await play(base, game.id, { from: "e2", to: "e4" });
    expect(after.moves[0]).toBe("e4");
    expect(after.moves).toHaveLength(2);
    expect(after.turn).toBe("white");
  });

  it("[FR-1.a] starts a game as Black: the bot has already made White's first move and Black is to move", async () => {
    const { base, engines } = await start();
    engines.script = ["d2d4"];
    const game = await newGame(base, "black", 1400);
    expect(game).toMatchObject({ color: "black", strength: 1400, moves: ["d4"], turn: "black", status: "playing" });
    expect(game.fen).toBe("rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1");
    expect(engines.calls).toEqual([{ fen: START_FEN, strength: 1400 }]);
  });

  it("refuses a bad colour or strength with a 400 and a one-line message", async () => {
    const { base } = await start();
    for (const body of [
      { color: "red", strength: 1400 },
      { color: "white", strength: 1450 },
      { color: "white", strength: 400 },
      { color: "white", strength: 2600 },
      { color: "white", strength: "1400" },
      { color: "white" },
    ]) {
      const { status, json } = await call(base, "POST", "/api/games", body);
      expect(status, JSON.stringify(body)).toBe(400);
      expect(json.error).toMatch(/^[^\n]+$/);
    }
    expect((await call(base, "POST", "/api/games", "{not json")).status).toBe(400);
  });

  it("[FR-1.c] the chosen strength is saved with the game and unchanged when it is reopened, before and after moves", async () => {
    const { base, engines } = await start();
    const low = await newGame(base, "white", 800);
    const high = await newGame(base, "black", 2300);
    expect((await getGame(base, low.id)).strength).toBe(800);
    expect((await getGame(base, high.id)).strength).toBe(2300);
    await play(base, low.id, { uci: "e2e4" });
    await play(base, low.id, { uci: "g1f3" });
    await play(base, high.id, { uci: "e7e5" });
    const reopened = await getGame(base, low.id);
    expect(reopened.strength).toBe(800);
    expect(reopened.moves).toHaveLength(4);
    expect((await getGame(base, high.id)).strength).toBe(2300);
    // The bot played each game at that game's strength.
    expect(engines.calls.map((c) => c.strength)).toEqual([2300, 800, 800, 2300]);
  });

  it("limits a request body by bytes, not characters", async () => {
    const { base } = await start();
    const body = JSON.stringify({ color: "white", strength: 1400, pad: "é".repeat(3000) }); // ~6 KB, 3 K characters
    const res = await fetch(`${base}/api/games`, { method: "POST", headers: { "content-type": "application/json" }, body });
    expect(res.status).toBe(413);
  });

  it("answers 404 for a game that does not exist", async () => {
    const { base } = await start();
    const { status, json } = await call(base, "GET", "/api/games/abcdefabcdefabcd");
    expect(status).toBe(404);
    expect(json.error).toMatch(/no game/i);
  });
});

describe("playing", () => {
  it("[FR-4.a] an illegal move is refused with a 4xx and the position and move list stay as they were", async () => {
    const { base, engines } = await start();
    const game = await newGame(base, "white", 1400);
    const before = await play(base, game.id, { uci: "e2e4" });
    const callsBefore = engines.calls.length;
    for (const bad of [
      { from: "e4", to: "e6" }, // a pawn cannot move two from e4
      { from: "e7", to: "e5" }, // the bot's piece
      { uci: "d1h5h" }, // malformed
      { uci: "a1a1" },
      { from: "z9", to: "e4" },
      {},
    ]) {
      const { status, json } = await call(base, "POST", `/api/games/${game.id}/moves`, bad);
      expect(status, JSON.stringify(bad)).toBeGreaterThanOrEqual(400);
      expect(status, JSON.stringify(bad)).toBeLessThan(500);
      expect(json.error).toMatch(/^[^\n]+$/);
      const now = await getGame(base, game.id);
      expect(now.fen).toBe(before.fen);
      expect(now.moves).toEqual(before.moves);
    }
    expect(engines.calls.length).toBe(callsBefore);
  });

  it("[FR-4.b] the move list has every move, the player's and the bot's, in order as SAN", async () => {
    const { base, engines } = await start();
    engines.script = ["e7e5", "b8c6", "a7a6", "g8f6"];
    const game = await newGame(base, "white", 1400);
    await play(base, game.id, { uci: "e2e4" });
    await play(base, game.id, { from: "g1", to: "f3" });
    await play(base, game.id, { uci: "f1b5" });
    const after = await play(base, game.id, { from: "b5", to: "a4" });
    expect(after.moves).toEqual(["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6"]);
    expect((await getGame(base, game.id)).moves).toEqual(after.moves);

    engines.script = ["e2e4", "g1f3", "d2d4"];
    const black = await newGame(base, "black", 1400);
    await play(base, black.id, { uci: "c7c5" });
    const b = await play(base, black.id, { uci: "d7d6" });
    expect(b.moves).toEqual(["e4", "c5", "Nf3", "d6", "d4"]);
  });

  it("[FR-4.c] a takeback undoes the player's move and the bot's reply, restoring the exact earlier position and move list", async () => {
    const { base, engines } = await start();
    engines.script = ["e7e5", "b8c6"];
    const game = await newGame(base, "white", 1400);
    const earlier = await play(base, game.id, { uci: "e2e4" });
    const later = await play(base, game.id, { uci: "g1f3" });
    expect(later.moves).toEqual(["e4", "e5", "Nf3", "Nc6"]);
    const { status, json } = await call(base, "POST", `/api/games/${game.id}/takeback`);
    expect(status).toBe(200);
    expect(json.fen).toBe(earlier.fen);
    expect(json.moves).toEqual(["e4", "e5"]);
    expect(json.turn).toBe("white");
    const reopened = await getGame(base, game.id);
    expect(reopened.fen).toBe(earlier.fen);
    expect(reopened.moves).toEqual(earlier.moves);
    // Taking back again returns to the start; then there is nothing left to take back.
    const first = await call(base, "POST", `/api/games/${game.id}/takeback`);
    expect(first.json).toMatchObject({ fen: START_FEN, moves: [] });
    const none = await call(base, "POST", `/api/games/${game.id}/takeback`);
    expect(none.status).toBe(409);
    expect((await getGame(base, game.id)).fen).toBe(START_FEN);
  });

  it("[FR-4.c] a takeback of a mating move (no bot reply) undoes only that move, and the game is back in play", async () => {
    const { base, engines } = await start();
    engines.script = ["f2f3", "g2g4"];
    const game = await newGame(base, "black", 1400);
    const earlier = await play(base, game.id, { uci: "e7e5" });
    const mated = await play(base, game.id, { uci: "d8h4" });
    expect(mated).toMatchObject({ status: "checkmate", result: "0-1", moves: ["f3", "e5", "g4", "Qh4#"] });
    const { json } = await call(base, "POST", `/api/games/${game.id}/takeback`);
    expect(json).toMatchObject({ fen: earlier.fen, moves: earlier.moves, status: "playing", result: null });
  });

  it("[FR-4.c] a takeback in a Black game undoes the player's move and the bot's reply, restoring the exact earlier position and move list", async () => {
    const { base, engines } = await start();
    engines.script = ["e2e4", "g1f3", "d2d4"];
    const game = await newGame(base, "black", 1400);
    const earlier = await play(base, game.id, { uci: "c7c5" });
    expect(earlier.moves).toEqual(["e4", "c5", "Nf3"]);
    const later = await play(base, game.id, { uci: "d7d6" });
    expect(later.moves).toEqual(["e4", "c5", "Nf3", "d6", "d4"]);
    const { status, json } = await call(base, "POST", `/api/games/${game.id}/takeback`);
    expect(status).toBe(200);
    expect(json).toMatchObject({ fen: earlier.fen, moves: earlier.moves, turn: "black", status: "playing" });
    expect(await getGame(base, game.id)).toMatchObject({ fen: earlier.fen, moves: earlier.moves });
  });

  it("a takeback as Black cannot undo the bot's first move", async () => {
    const { base } = await start();
    const game = await newGame(base, "black", 1400);
    const { status, json } = await call(base, "POST", `/api/games/${game.id}/takeback`);
    expect(status).toBe(409);
    expect(json.error).toMatch(/nothing to take back/i);
    expect((await getGame(base, game.id)).moves).toEqual(game.moves);
  });

  it("a promotion is played with the chosen piece, in either move form", async () => {
    const engines = new FakeEngines();
    const games = createGames({ createEngine: engines.factory });
    const fen = "8/P6k/8/8/8/8/8/K7 w - - 0 1";
    const a = await games.create({ color: "white", strength: 1400, fen });
    expect((await games.move(a.id, { from: "a7", to: "a8", promotion: "n" })).moves[0]).toBe("a8=N");
    const b = await games.create({ color: "white", strength: 1400, fen });
    expect((await games.move(b.id, { uci: "a7a8r" })).moves[0]).toBe("a8=R");
    const c = await games.create({ color: "white", strength: 1400, fen });
    await expect(games.move(c.id, { from: "a7", to: "a8" })).rejects.toMatchObject({ status: 400 });
    await games.closeAll();
  });

  it("refuses moves once the game is over", async () => {
    const { base, engines } = await start();
    engines.script = ["f2f3", "g2g4"];
    const game = await newGame(base, "black", 1400);
    await play(base, game.id, { uci: "e7e5" });
    await play(base, game.id, { uci: "d8h4" });
    const { status, json } = await call(base, "POST", `/api/games/${game.id}/moves`, { uci: "a7a6" });
    expect(status).toBe(409);
    expect(json.error).toMatch(/over/i);
  });

  it("when the bot fails, the player's move is taken back and the game is unchanged", async () => {
    const { base, engines } = await start();
    const game = await newGame(base, "white", 1400);
    engines.fail = true;
    const { status, json } = await call(base, "POST", `/api/games/${game.id}/moves`, { uci: "e2e4" });
    expect(status).toBe(503);
    expect(json.error).toMatch(/^[^\n]+$/);
    expect(await getGame(base, game.id)).toMatchObject({ fen: START_FEN, moves: [] });
    engines.fail = false;
    expect((await play(base, game.id, { uci: "e2e4" })).moves).toHaveLength(2);
  });
});

describe("engines (IR-3: one per active game)", () => {
  it("creates an engine only when the bot first moves, and closes it when the game ends", async () => {
    const { base, engines } = await start();
    const white = await newGame(base, "white", 1400);
    expect(engines.created).toBe(0);
    await play(base, white.id, { uci: "e2e4" });
    await play(base, white.id, { uci: "d2d4" });
    expect(engines.created).toBe(1);
    engines.script = ["f2f3", "g2g4"];
    const black = await newGame(base, "black", 1400);
    expect(engines.created).toBe(2);
    await play(base, black.id, { uci: "e7e5" });
    await play(base, black.id, { uci: "d8h4" });
    expect(engines.live).toBe(1);
    expect(engines.closed).toBe(1);
  });

  it("when every engine is busy, a new Black game is refused with a plain message and not stored, until a game ends", async () => {
    const { base, engines, games } = await start("dev", { maxEngines: 1 });
    engines.script = ["f2f3", "g2g4"];
    const game = await newGame(base, "black", 1400);
    const refused = await call(base, "POST", "/api/games", { color: "black", strength: 1400 });
    expect(refused.status).toBe(503);
    expect(refused.json.error).toMatch(/^[^\n]*busy[^\n]*$/i);
    expect(games.stats().games).toBe(1);
    await newGame(base, "white", 1400); // a White game needs no engine until its first move
    await play(base, game.id, { uci: "e7e5" });
    await play(base, game.id, { uci: "d8h4" });
    await newGame(base, "black", 1400);
  });

  it("closes an idle game's engine, and the game carries on with a new one", async () => {
    const { base, engines } = await start("dev", { idleMs: 30 });
    const game = await newGame(base, "white", 1400);
    await play(base, game.id, { uci: "e2e4" });
    expect(engines.live).toBe(1);
    await new Promise((r) => setTimeout(r, 120));
    expect(engines.live).toBe(0);
    const after = await play(base, game.id, { uci: "d2d4" });
    expect(after.moves).toHaveLength(4);
    expect(engines.created).toBe(2);
  });

  it("closeAll closes every live engine", async () => {
    const engines = new FakeEngines();
    const games = createGames({ createEngine: engines.factory });
    await games.create({ color: "black", strength: 1400 });
    await games.create({ color: "black", strength: 900 });
    expect(engines.live).toBe(2);
    await games.closeAll();
    expect(engines.live).toBe(0);
  });
});
