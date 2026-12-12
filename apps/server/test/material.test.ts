// Material count (#20, FR-20): captured pieces and the balance in pawns, from the pieces alone.
// The pure function is driven with hand-built positions; the game API is driven over HTTP with the
// fake engine, so the bot's replies are scripted.
import type { AddressInfo } from "node:net";
import { Chess } from "chess.js";
import { afterEach, describe, expect, it } from "vitest";
import { materialOf, type Material } from "../src/material.ts";
import { createGames, type Games } from "../src/games.ts";
import { createServer } from "../src/server.ts";
import { FakeEngines } from "./fake-engine.ts";

/** A chess.js game from a FEN, with these moves (SAN or {from,to,promotion}) played. */
function game(fen: string | undefined, ...moves: (string | { from: string; to: string; promotion?: string })[]): Chess {
  const chess = new Chess(fen);
  for (const m of moves) chess.move(m);
  return chess;
}

const EVEN: Material = { captured: { white: [], black: [] }, balance: { leader: null, pawns: 0 } };

describe("the material function", () => {
  it("[FR-20.b] equal material has no leader and a balance of 0 (never shown as +0)", () => {
    expect(materialOf(game(undefined))).toEqual(EVEN);
    // Pawn for pawn: both sides have captured, still even.
    expect(materialOf(game(undefined, "e4", "d5", "exd5", "Qxd5"))).toEqual({
      captured: { white: ["p"], black: ["p"] },
      balance: { leader: null, pawns: 0 },
    });
  });

  it("[FR-20.b] a knight up is +3 for that side only", () => {
    // Black's b8 knight is missing.
    expect(materialOf(game("r1bqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1")).balance).toEqual({ leader: "white", pawns: 3 });
    // White's g1 knight is missing.
    expect(materialOf(game("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKB1R w KQkq - 0 1")).balance).toEqual({ leader: "black", pawns: 3 });
  });

  it("[FR-20.b] a queen for a rook is +4, counted pawn 1, knight 3, bishop 3, rook 5, queen 9", () => {
    // White has lost the a1 rook, Black the queen.
    expect(materialOf(game("rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/1NBQKBNR w Kkq - 0 1")).balance).toEqual({ leader: "white", pawns: 4 });
    // Each value on its own: Black's lone extra piece against a bare White king and pawn-less board.
    const lone = (piece: string) => materialOf(game(`k7/${piece}7/8/8/8/8/8/K7 w - - 0 1`)).balance;
    expect(lone("p")).toEqual({ leader: "black", pawns: 1 });
    expect(lone("n")).toEqual({ leader: "black", pawns: 3 });
    expect(lone("b")).toEqual({ leader: "black", pawns: 3 });
    expect(lone("r")).toEqual({ leader: "black", pawns: 5 });
    expect(lone("q")).toEqual({ leader: "black", pawns: 9 });
  });

  it("[FR-20.b] a promotion counts as the new piece, and a captured promoted piece as that piece", () => {
    const start = "7k/P7/8/8/8/8/8/K7 w - - 0 1";
    expect(materialOf(game(start)).balance).toEqual({ leader: "white", pawns: 1 });
    expect(materialOf(game(start, { from: "a7", to: "a8", promotion: "q" })).balance).toEqual({ leader: "white", pawns: 9 });
    expect(materialOf(game(start, { from: "a7", to: "a8", promotion: "n" })).balance).toEqual({ leader: "white", pawns: 3 });
    // Black's rook takes the new queen: Black captured a queen, and the board is rook against nothing.
    const recaptured = materialOf(game("1r5k/P7/8/8/8/8/8/7K w - - 0 1", { from: "a7", to: "a8", promotion: "q" }, "Rxa8"));
    expect(recaptured).toEqual({ captured: { white: [], black: ["q"] }, balance: { leader: "black", pawns: 5 } });
  });

  it("[FR-20.b] an en passant capture counts a pawn for the capturer", () => {
    const m = materialOf(game("4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1", "d5", "exd6"));
    expect(m).toEqual({ captured: { white: ["p"], black: [] }, balance: { leader: "white", pawns: 1 } });
  });

  it("[FR-20.a] each side's captured list holds the pieces it took, by value and then in the order taken", () => {
    // White takes a bishop, then a knight, then a pawn; Black takes nothing.
    const chess = game("4k3/8/3p4/8/b2n4/8/8/3QK3 w - - 0 1", "Qxa4+", "Kf7", "Qxd4", "Kg6", "Qxd6+");
    expect(materialOf(chess)).toEqual({ captured: { white: ["p", "b", "n"], black: [] }, balance: { leader: "white", pawns: 9 } });
  });

  it("[FR-20.d] needs nothing but the game: a lost-on-the-board position still counts the pieces", () => {
    // White has a queen for a rook but is mated: an evaluation would say Black has won; the count says White +4.
    const mated = game("6k1/5ppp/8/8/7Q/8/5PPP/r5K1 w - - 0 1");
    expect(mated.isCheckmate()).toBe(true);
    expect(materialOf(mated).balance).toEqual({ leader: "white", pawns: 4 });
  });
});

// --- Through the game API, over HTTP, with a scripted fake engine ---

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function start(): Promise<{ base: string; engines: FakeEngines; games: Games }> {
  const engines = new FakeEngines();
  const games = createGames({ createEngine: engines.factory });
  const server = createServer({ version: "abc1234", games });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup = async () => {
    await games.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, engines, games };
}

async function call(base: string, method: string, path: string, body?: unknown): Promise<any> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${base}${path}`, init);
  const json = await res.json();
  expect(res.status, JSON.stringify(json)).toBeLessThan(300);
  return json;
}

const play = (base: string, id: string, uci: string) => call(base, "POST", `/api/games/${id}/moves`, { uci });
const takeback = (base: string, id: string) => call(base, "POST", `/api/games/${id}/takeback`);
const get = (base: string, id: string) => call(base, "GET", `/api/games/${id}`);

describe("material in the game API", () => {
  it("[FR-20.a] after a capture, the capturer's captured list holds the taken piece, for the player and for the bot", async () => {
    const { base, engines } = await start();
    engines.script = ["d7d5", "d8d5"];
    const g = await call(base, "POST", "/api/games", { color: "white", strength: 1400 });
    expect(g.material).toEqual(EVEN);
    const after = await play(base, g.id, "e2e4");
    expect(after.material).toEqual(EVEN);
    const traded = await play(base, g.id, "e4d5"); // exd5, and the bot's Qxd5
    expect(traded.moves).toEqual(["e4", "d5", "exd5", "Qxd5"]);
    expect(traded.material).toEqual({ captured: { white: ["p"], black: ["p"] }, balance: { leader: null, pawns: 0 } });
    // As Black: the bot (White) takes first, then the player takes back.
    engines.script = ["e2e4", "e4d5", "b1c3"];
    const b = await call(base, "POST", "/api/games", { color: "black", strength: 1400 });
    const down = await play(base, b.id, "d7d5");
    expect(down.material).toEqual({ captured: { white: ["p"], black: [] }, balance: { leader: "white", pawns: 1 } });
    const back = await play(base, b.id, "d8d5");
    expect(back.material).toEqual({ captured: { white: ["p"], black: ["p"] }, balance: { leader: null, pawns: 0 } });
    expect((await get(base, b.id)).material).toEqual(back.material);
  });

  it("[FR-20.c] material follows the position after the player's move, after the bot's reply, and after each takeback, which restores it exactly", async () => {
    const { base, engines } = await start();
    engines.script = ["e7e5", "b8c6", "d7d6", "c6e5", "d6e5", "e8d8"];
    const g = await call(base, "POST", "/api/games", { color: "white", strength: 1400 });
    const s1 = await play(base, g.id, "e2e4");
    const s2 = await play(base, g.id, "g1f3");
    // The player's capture (Nxe5), the bot's quiet reply (d6).
    const s3 = await play(base, g.id, "f3e5");
    expect(s3.moves.slice(-2)).toEqual(["Nxe5", "d6"]);
    expect(s3.material).toEqual({ captured: { white: ["p"], black: [] }, balance: { leader: "white", pawns: 1 } });
    // The player's quiet move (d4), the bot's capture (Nxe5).
    const s4 = await play(base, g.id, "d2d4");
    expect(s4.moves.slice(-2)).toEqual(["d4", "Nxe5"]);
    expect(s4.material).toEqual({ captured: { white: ["p"], black: ["n"] }, balance: { leader: "black", pawns: 2 } });
    // Both capture: dxe5 dxe5.
    const s5 = await play(base, g.id, "d4e5");
    expect(s5.material).toEqual({ captured: { white: ["p", "n"], black: ["p", "n"] }, balance: { leader: null, pawns: 0 } });
    // Queens off: Qxd8+ Kxd8.
    const s6 = await play(base, g.id, "d1d8");
    expect(s6.moves.slice(-2)).toEqual(["Qxd8+", "Kxd8"]);
    expect(s6.material).toEqual({ captured: { white: ["p", "n", "q"], black: ["p", "n", "q"] }, balance: { leader: null, pawns: 0 } });
    // Each takeback gives back exactly the earlier state, material included.
    for (const earlier of [s5, s4, s3, s2, s1]) {
      const now = await takeback(base, g.id);
      expect(now.material).toEqual(earlier.material);
      expect(now).toEqual(earlier);
      expect((await get(base, g.id)).material).toEqual(earlier.material);
    }
  });

  it("[FR-20.c] a capture that ends the game (no bot reply) shows at once, and its takeback removes it", async () => {
    const { base, engines } = await start();
    engines.script = ["e7e5", "b8c6", "g8f6"];
    const g = await call(base, "POST", "/api/games", { color: "white", strength: 1400 });
    await play(base, g.id, "e2e4");
    await play(base, g.id, "f1c4");
    const before = await play(base, g.id, "d1h5");
    expect(before.material).toEqual(EVEN);
    const mate = await play(base, g.id, "h5f7");
    expect(mate).toMatchObject({ status: "checkmate", moves: [...before.moves, "Qxf7#"] });
    expect(mate.material).toEqual({ captured: { white: ["p"], black: [] }, balance: { leader: "white", pawns: 1 } });
    expect(await takeback(base, g.id)).toEqual(before);
  });

  it("[FR-20.d] the engine is asked only for the bot's moves, never for the material", async () => {
    const { base, engines } = await start();
    engines.script = ["d7d5", "d8d5"];
    const g = await call(base, "POST", "/api/games", { color: "white", strength: 1400 });
    await play(base, g.id, "e2e4");
    await play(base, g.id, "e4d5");
    expect(engines.calls).toHaveLength(2); // one bestMove per bot reply
    const before = engines.calls.length;
    const reopened = await get(base, g.id);
    const undone = await takeback(base, g.id);
    expect(reopened.material.captured.white).toEqual(["p"]);
    expect(undone.material).toEqual(EVEN);
    expect(engines.calls).toHaveLength(before);
  });
});

describe("material in the game store", () => {
  it("[FR-20.d] material is in every state even when no engine can be made", async () => {
    let asked = 0;
    const games = createGames({
      createEngine: async () => {
        asked++;
        throw new Error("no engine in this test");
      },
    });
    // White is a queen up, to move: no bot move is needed, so no engine is ever asked for.
    const g = await games.create({ color: "white", strength: 1400, fen: "4k3/8/8/8/8/8/8/3QK3 w - - 0 1" });
    expect(g.material).toEqual({ captured: { white: [], black: [] }, balance: { leader: "white", pawns: 9 } });
    expect((await games.get(g.id)).material).toEqual(g.material);
    expect(asked).toBe(0);
    await games.closeAll();
  });
});
