// The game page's layout, carried over from the old chess tutor (#31): equal squares, the move
// number printed once, board coordinates oriented to the player, the headline and top bar written by
// code from the game state, and the shared page shell on every page. The look itself (NFR-19.f) is
// Dave's hand check; these pin the parts code can decide.
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { headline, moveTable, previewState, view, type GameView } from "../public/board.js";
import { createGames } from "../src/games.ts";
import { createServer } from "../src/server.ts";
import { FakeEngines } from "./fake-engine.ts";
import { cssRules, splitStylesheet } from "./look.ts";

const CSS = readFileSync(new URL("../public/app.css", import.meta.url), "utf8");
const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** The declarations of the first rule with exactly this selector (outside any media query's override). */
function decls(selector: string): Record<string, string> {
  const rule = cssRules(splitStylesheet(CSS).rest).find((r) => r.selector === selector);
  expect(rule, selector).toBeDefined();
  return Object.fromEntries(rule!.decls);
}

const state = (over: Partial<GameView> = {}): GameView => ({
  id: "g1",
  color: "white",
  strength: 1400,
  fen: START_FEN,
  moves: [],
  turn: "white",
  status: "playing",
  result: null,
  lastMove: null,
  material: { captured: { white: [], black: [] }, balance: { leader: null, pawns: 0 } },
  ...over,
});

describe("the board", () => {
  it("the board's grid has eight equal rows as well as eight equal columns, so an empty rank is as tall as a full one", () => {
    const board = decls("#board");
    expect(board["grid-template-columns"]).toBe("repeat(8, 1fr)");
    expect(board["grid-template-rows"]).toBe("repeat(8, 1fr)");
    expect(board["aspect-ratio"]).toMatch(/^1(?:\s*\/\s*1)?$/);
  });

  it("ranks are labelled down the left file and files along the bottom rank, flipped when playing Black", () => {
    const labels = (color: "white" | "black") =>
      view(state({ color })).squares.flatMap((s, i) => [
        ...(s.rankLabel ? [`${i}:${s.rankLabel}`] : []),
        ...(s.fileLabel ? [`${i}:${s.fileLabel}`] : []),
      ]);
    expect(labels("white")).toEqual(["0:8", "8:7", "16:6", "24:5", "32:4", "40:3", "48:2", "56:1", "56:a", "57:b", "58:c", "59:d", "60:e", "61:f", "62:g", "63:h"]);
    expect(labels("black")).toEqual(["0:1", "8:2", "16:3", "24:4", "32:5", "40:6", "48:7", "56:8", "56:h", "57:g", "58:f", "59:e", "60:d", "61:c", "62:b", "63:a"]);
  });

  it("before a game starts the board shows the starting position from the chosen side, and nothing on it can be played", () => {
    const white = previewState("white");
    expect(white).toMatchObject({ fen: START_FEN, color: "white", moves: [], lastMove: null });
    expect(view(previewState("black")).squares[0]).toMatchObject({ square: "h1", piece: "R" });
  });
});

describe("the move list", () => {
  it("prints each move number once: the list draws no marker of its own and each row holds its number once", () => {
    expect(decls("#moves")["list-style"]).toBe("none");
    const rows = moveTable(["d4", "Nc6", "c4"]);
    expect(rows).toEqual([
      { number: "1.", white: "d4", black: "Nc6" },
      { number: "2.", white: "c4", black: null },
    ]);
    // What a row reads as, number once.
    expect(rows.map((r) => [r.number, r.white, r.black].filter(Boolean).join(" "))).toEqual(["1. d4 Nc6", "2. c4"]);
  });
});

describe("the headline and the top bar, written by code from the game", () => {
  it("say a new game is waiting, then the move number and side to play, then the result", () => {
    expect(headline(null, "")).toEqual({ label: "New game", title: "Pick a side and start a game.", summary: "No game in progress" });
    const after = state({ fen: "r1bqkbnr/pppppppp/2n5/8/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 1 2", moves: ["d4", "Nc6"] });
    expect(headline(after, "1400")).toEqual({ label: "Move 2 · White to play", title: "Your move. The bot played 1…Nc6.", summary: "You have White · Bot 1400" });
    expect(headline(state(), "1400").title).toBe("Your move.");
    expect(headline(state({ turn: "black" }), "1400").title).toBe("The bot is thinking…");
    const over = headline(state({ status: "checkmate", result: "0-1" }), "800 (approximate)");
    expect(over).toEqual({ label: "Game over · 0-1", title: "Checkmate. Black wins (0-1).", summary: "You had White · Bot 800 (approximate)" });
    expect(headline(state({ status: "abandoned" }), "1400").label).toBe("Game abandoned");
  });
});

describe("the page shell", () => {
  let base = "";
  let close: () => Promise<void> = async () => {};
  beforeAll(async () => {
    const games = createGames({ createEngine: new FakeEngines().factory });
    const server = createServer({ version: "abc1234", games });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = async () => {
      await games.closeAll();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };
  });
  afterAll(() => close());
  const html = async (path: string): Promise<string> => (await fetch(`${base}${path}`)).text();

  it("every page opens with the same top bar (the name, a summary, New game) and an eyebrow over a serif heading", async () => {
    for (const path of ["/", "/games", "/promises"]) {
      const page = await html(path);
      expect(page, path).toMatch(/<header class="top-bar">[\s\S]*class="app-name"[^>]*>Najdorf<[\s\S]*class="top-bar-summary"[\s\S]*New game[\s\S]*<\/header>/);
      expect(page, path).toMatch(/<main class="page">\s*<section class="headline"[\s\S]*class="headline-label"[\s\S]*<h1 class="headline-title"/);
    }
  });

  it("the game page has the Bot row above the board and the You row below it, and the side cards: new game, status, moves", async () => {
    const page = await html("/");
    expect(page).toMatch(/class="board-side top"[\s\S]*Bot[\s\S]*id="material-top"[\s\S]*id="board"[\s\S]*class="board-side bottom"[\s\S]*You[\s\S]*id="material-bottom"/);
    expect(page).toMatch(/<aside class="side">[\s\S]*id="start"[\s\S]*Play as[\s\S]*class="switch"[\s\S]*name="strength"[\s\S]*Start game[\s\S]*class="panel status"[\s\S]*id="message"[\s\S]*>Moves<[\s\S]*id="moves"[\s\S]*id="takeback"[^>]*>Take back</);
    // The top bar's New game moves focus to the new-game card; it never starts a game itself.
    expect(page).toMatch(/<button type="button" id="top-new-game"/);
    expect(page).not.toMatch(/Resign|Tutor/);
  });

  it("Start game hands the page's start state to startNewGame, so a game abandoned for a new one that fails to start is not left playable", () => {
    const js = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
    expect(js).toMatch(/const effects = \{[^}]*showStart: \(\) => showStart\(\)/);
    expect(js).toMatch(/startNewGame\(\{\s*\.\.\.effects,/);
  });
});
