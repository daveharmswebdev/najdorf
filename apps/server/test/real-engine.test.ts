// The one end-to-end test with the real Stockfish engine behind the API (npm WASM build).
import type { AddressInfo } from "node:net";
import { Chess } from "chess.js";
import { createEngine, type Engine } from "@najdorf/engine";
import { afterAll, expect, it } from "vitest";
import { createGames } from "../src/games.ts";
import { createServer } from "../src/server.ts";

const started: Engine[] = [];
const games = createGames({
  createEngine: async () => {
    const engine = await createEngine({ path: "" });
    started.push(engine);
    return engine;
  },
});
const server = createServer({ version: "test", games });

afterAll(async () => {
  await games.closeAll();
  // Belt and braces: every engine this test started is closed (close() kills it if quit is ignored).
  await Promise.all(started.map((e) => e.close()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

it("plays a game as Black against the real engine: it opens, and answers the player's move legally", async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const created = await fetch(`${base}/api/games`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ color: "black", strength: 1500 }),
  });
  expect(created.status).toBe(201);
  const game = (await created.json()) as { id: string; fen: string; moves: string[] };
  expect(game.moves).toHaveLength(1);
  const res = await fetch(`${base}/api/games/${game.id}/moves`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ uci: new Chess(game.fen).moves({ verbose: true })[0]!.lan }),
  });
  expect(res.status).toBe(200);
  const after = (await res.json()) as { fen: string; moves: string[] };
  expect(after.moves).toHaveLength(3);
  // The move list replays legally to the reported position.
  const replay = new Chess();
  for (const san of after.moves) replay.move(san);
  expect(replay.fen()).toBe(after.fen);
  expect(started).toHaveLength(1);
}, 30_000);
