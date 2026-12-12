// Capacity of the game store (review of round 1): engine slots, stored games, idle release.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGames, DEFAULT_IDLE_MS, DEFAULT_MAX_ENGINES, type Games } from "../src/games.ts";
import { FakeEngines } from "./fake-engine.ts";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
let store: Games | undefined;

function setup(options: { maxEngines?: number; idleMs?: number; maxGames?: number } = {}): { games: Games; engines: FakeEngines } {
  const engines = new FakeEngines();
  store = createGames({ createEngine: engines.factory, ...options });
  return { games: store, engines };
}

afterEach(async () => {
  vi.useRealTimers();
  await store?.closeAll();
  store = undefined;
});

describe("engine slots", () => {
  it("defaults fit a 512 MB instance: 3 engines, released after 2 minutes without a bot move", () => {
    expect(DEFAULT_MAX_ENGINES).toBe(3);
    expect(DEFAULT_IDLE_MS).toBe(120_000);
  });

  it("a game takes a slot only when the bot must move: 20 White games with no bot move hold none", async () => {
    const { games, engines } = setup({ maxEngines: 3 });
    const created = [];
    for (let i = 0; i < 20; i++) created.push(await games.create({ color: "white", strength: 1400 }));
    expect(engines.created).toBe(0);
    expect(games.stats()).toEqual({ games: 20, engines: 0 });
    for (const g of created.slice(0, 3)) await games.move(g.id, { uci: "e2e4" });
    expect(games.stats().engines).toBe(3);
    expect(engines.live).toBe(3);
  });

  it("with no slot free at a bot move, refuses with 503 and leaves the game exactly as it was", async () => {
    const { games, engines } = setup({ maxEngines: 1 });
    const a = await games.create({ color: "white", strength: 1400 });
    const b = await games.create({ color: "white", strength: 1400 });
    await games.move(a.id, { uci: "e2e4" });
    const before = await games.get(b.id);
    const refused = games.move(b.id, { uci: "d2d4" });
    await expect(refused).rejects.toMatchObject({ status: 503 });
    await expect(refused).rejects.toThrow(/^[^\n]*busy[^\n]*$/i);
    expect(await games.get(b.id)).toEqual(before);
    expect(engines.created).toBe(1);
  });

  it("with no slot free, a new Black game is refused and not stored", async () => {
    const { games } = setup({ maxEngines: 1 });
    await games.create({ color: "black", strength: 1400 });
    await expect(games.create({ color: "black", strength: 1400 })).rejects.toMatchObject({ status: 503 });
    expect(games.stats()).toEqual({ games: 1, engines: 1 });
  });

  it("a slot is freed when the game ends, and when the engine has been idle", async () => {
    vi.useFakeTimers();
    const { games, engines } = setup({ maxEngines: 1, idleMs: 1000 });
    const a = await games.create({ color: "white", strength: 1400 });
    const b = await games.create({ color: "white", strength: 1400 });
    await games.move(a.id, { uci: "e2e4" });
    await expect(games.move(b.id, { uci: "e2e4" })).rejects.toMatchObject({ status: 503 });
    await vi.advanceTimersByTimeAsync(1001);
    expect(engines.live).toBe(0);
    expect((await games.move(b.id, { uci: "e2e4" })).moves).toHaveLength(2);
  });
});

describe("idle release", () => {
  it("a release queued behind an in-flight bot move does nothing once that move has run", async () => {
    vi.useFakeTimers();
    const { games, engines } = setup({ idleMs: 1000 });
    const g = await games.create({ color: "white", strength: 1400 });
    await games.move(g.id, { uci: "e2e4" }); // engine live, idle clock started
    let answer!: () => void;
    engines.gate = new Promise<void>((resolve) => (answer = resolve));
    const slow = games.move(g.id, { uci: "d2d4" });
    await vi.advanceTimersByTimeAsync(1500); // the idle timer fires while the bot is thinking
    answer();
    engines.gate = null;
    expect((await slow).moves).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(0);
    expect(engines.live).toBe(1); // the queued release saw the fresh bot move and skipped
    expect(engines.closed).toBe(0);
    await vi.advanceTimersByTimeAsync(1001);
    expect(engines.live).toBe(0); // a full idle window after the last bot move, it is released
  });
});

describe("stored games", () => {
  it("are capped in memory, dropping the least recently used game without an engine, which is then read back from the store", async () => {
    const { games } = setup({ maxGames: 3 });
    const a = await games.create({ color: "white", strength: 1400 });
    const b = await games.create({ color: "white", strength: 1400 });
    const c = await games.create({ color: "white", strength: 1400 });
    await games.get(a.id); // a is now more recent than b
    const d = await games.create({ color: "white", strength: 1400 });
    expect(games.stats().games).toBe(3);
    for (const g of [a, c, d]) expect((await games.get(g.id)).fen).toBe(START_FEN);
    expect(games.stats().games).toBe(3); // b was the one dropped from memory
    expect((await games.get(b.id)).fen).toBe(START_FEN);
    expect(games.stats().games).toBe(3);
  });

  it("never drop a game that holds an engine; when every stored game does, a new game is refused", async () => {
    const { games } = setup({ maxGames: 2, maxEngines: 5 });
    const a = await games.create({ color: "black", strength: 1400 });
    const b = await games.create({ color: "black", strength: 1400 });
    await expect(games.create({ color: "white", strength: 1400 })).rejects.toMatchObject({ status: 503 });
    expect((await games.get(a.id)).moves).toHaveLength(1);
    expect((await games.get(b.id)).moves).toHaveLength(1);
  });
});
