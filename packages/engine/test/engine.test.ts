import { createRequire } from "node:module";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_STRENGTH, MIN_STRENGTH, STRENGTH_STEP, UCI_ELO_FLOOR, type Engine } from "../src/index.ts";
import { createEngineOnTransport, resolveEngineCommand } from "../src/engine.ts";
import { pickProbabilities } from "../src/weakening.ts";
import { parseCandidate } from "../src/uci.ts";
import { FakeTransport, type FakeSearch } from "./fake-transport.ts";
import { CHECKMATE, START } from "./positions.ts";

const open: Engine[] = [];
async function fakeEngine(searches: FakeSearch[], seed = 7): Promise<{ engine: Engine; fake: FakeTransport }> {
  const fake = new FakeTransport(searches);
  const engine = await createEngineOnTransport(fake, { seed, movetimeMs: 300 });
  open.push(engine);
  return { engine, fake };
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((e) => e.close()));
});

/** Five legal first moves from the start position, as a MultiPV search would report them. */
const START_CANDIDATES: FakeSearch = {
  info: [
    "info depth 8 multipv 1 score cp 30 nodes 100 pv e2e4 e7e5",
    "info depth 8 multipv 2 score cp 25 nodes 100 pv d2d4 d7d5",
    "info depth 8 multipv 3 score cp 20 nodes 100 pv g1f3 g8f6",
    "info depth 8 multipv 4 score cp 15 nodes 100 pv c2c4 e7e5",
    "info depth 8 multipv 5 score cp 5 nodes 100 pv b1c3 d7d5",
  ],
  bestmove: "e2e4",
};

describe("constants", () => {
  it("exposes the strength range", () => {
    expect([MIN_STRENGTH, MAX_STRENGTH, STRENGTH_STEP, UCI_ELO_FLOOR]).toEqual([500, 2500, 100, 1320]);
  });
});

describe("strength settings sent to the engine", () => {
  it("[FR-3.b] at 1320, 1400, 1800 and 2500 the engine is told UCI_LimitStrength true and UCI_Elo equal to the strength before go", async () => {
    const strengths = [1320, 1400, 1800, 2500];
    const { engine, fake } = await fakeEngine([{ bestmove: "e2e4" }]);
    for (const [n, strength] of strengths.entries()) {
      await engine.bestMove(START, strength);
      const lines = fake.linesForSearch(n);
      const go = lines.length - 1;
      expect(lines[go]).toMatch(/^go /);
      const limit = lines.lastIndexOf("setoption name UCI_LimitStrength value true");
      const elo = lines.lastIndexOf(`setoption name UCI_Elo value ${strength}`);
      expect(limit, `${strength}: LimitStrength true`).toBeGreaterThanOrEqual(0);
      expect(elo, `${strength}: UCI_Elo ${strength}`).toBeGreaterThanOrEqual(0);
      expect(limit).toBeLessThan(go);
      expect(elo).toBeLessThan(go);
      expect(lines).not.toContain("setoption name UCI_LimitStrength value false");
      expect(lines.filter((l) => l.startsWith("setoption name UCI_Elo "))).toEqual([`setoption name UCI_Elo value ${strength}`]);
    }
  });

  it("at 1300 and below no UCI_Elo is set and UCI_LimitStrength is false", async () => {
    const { engine, fake } = await fakeEngine([START_CANDIDATES]);
    for (let strength = 500, n = 0; strength <= 1300; strength += 100, n++) {
      await engine.bestMove(START, strength);
      const lines = fake.linesForSearch(n);
      expect(lines.some((l) => l.startsWith("setoption name UCI_Elo ")), `${strength}: no UCI_Elo`).toBe(false);
      expect(lines).not.toContain("setoption name UCI_LimitStrength value true");
      expect(lines).toContain("setoption name UCI_LimitStrength value false");
    }
  });

  it("switching from a limited strength to below 1320 turns UCI_LimitStrength off again", async () => {
    const { engine, fake } = await fakeEngine([START_CANDIDATES]);
    await engine.bestMove(START, 1800);
    await engine.bestMove(START, 900);
    const second = fake.linesForSearch(1);
    expect(second).toContain("setoption name UCI_LimitStrength value false");
    expect(second.some((l) => l.startsWith("setoption name UCI_Elo "))).toBe(false);
  });

  it("rejects strengths outside 500..2500 or off the 100 step (other than the 1320 floor) with a RangeError", async () => {
    const { engine, fake } = await fakeEngine([{ bestmove: "e2e4" }]);
    for (const bad of [400, 2600, 1350, 1310, 1320.5, 499, Number.NaN]) {
      expect(() => engine.bestMove(START, bad)).toThrow(RangeError);
    }
    expect(fake.sent.some((l) => l.startsWith("go"))).toBe(false);
  });
});

describe("move checking", () => {
  it("rejects an illegal bestmove from the engine at a UCI_Elo strength", async () => {
    const { engine } = await fakeEngine([{ bestmove: "e2e5" }]);
    await expect(engine.bestMove(START, 1800)).rejects.toThrow(/not legal/);
  });

  it("[FR-3.c] below 1320, rejects when a candidate the engine returned is illegal", async () => {
    const { engine } = await fakeEngine([
      {
        info: ["info depth 5 multipv 1 score cp 10 pv e2e4", "info depth 5 multipv 2 score cp 0 pv e2e5"],
        bestmove: "e2e4",
      },
    ]);
    await expect(engine.bestMove(START, 800)).rejects.toThrow(/not legal/);
  });

  it("[FR-3.c] below 1320, rejects when the engine's bestmove is not among its candidates", async () => {
    const { engine } = await fakeEngine([
      {
        info: ["info depth 5 multipv 1 score cp 10 pv e2e4", "info depth 5 multipv 2 score cp 0 pv d2d4"],
        bestmove: "g1f3",
      },
    ]);
    await expect(engine.bestMove(START, 800)).rejects.toThrow(/not among/);
  });

  it("[FR-3.c] below 1320, every returned move is one of the engine's candidates", async () => {
    const { engine } = await fakeEngine([START_CANDIDATES]);
    const allowed = new Set(["e2e4", "d2d4", "g1f3", "c2c4", "b1c3"]);
    for (let i = 0; i < 40; i++) {
      const move = await engine.bestMove(START, 500 + (i % 9) * 100);
      expect(allowed.has(move.uci)).toBe(true);
    }
  });

  it("one seed gives the same moves on two runs (fake engine)", async () => {
    const run = async () => {
      const { engine } = await fakeEngine([START_CANDIDATES], 1234);
      const out: string[] = [];
      for (let i = 0; i < 30; i++) out.push((await engine.bestMove(START, 500)).uci);
      return out;
    };
    const a = await run();
    const b = await run();
    expect(a).toEqual(b);
    // At 500 the pick is spread out, so the sequence is not just the best move every time.
    expect(new Set(a).size).toBeGreaterThan(1);
  });

  it("returns SAN from chess.js alongside the UCI move", async () => {
    const { engine } = await fakeEngine([{ bestmove: "g1f3" }]);
    expect(await engine.bestMove(START, 2000)).toEqual({ uci: "g1f3", san: "Nf3" });
  });

  it("rejects a position with no legal moves without searching", async () => {
    const { engine, fake } = await fakeEngine([{ bestmove: "(none)" }]);
    await expect(engine.bestMove(CHECKMATE, 1500)).rejects.toThrow(/no legal moves/);
    expect(fake.sent.some((l) => l.startsWith("go"))).toBe(false);
  });

  it("rejects an invalid FEN", async () => {
    const { engine } = await fakeEngine([{ bestmove: "e2e4" }]);
    await expect(engine.bestMove("not a fen", 1500)).rejects.toThrow();
  });

  it("rejects bestmove (none)", async () => {
    const { engine } = await fakeEngine([{ bestmove: "(none)" }]);
    await expect(engine.bestMove(START, 1500)).rejects.toThrow();
  });
});

describe("bound info lines", () => {
  it("[FR-3.c] a lowerbound or upperbound info line never becomes a candidate", async () => {
    expect(parseCandidate("info depth 8 seldepth 9 multipv 2 score cp 20 lowerbound nodes 900 pv a2a3 e7e5")).toBeNull();
    expect(parseCandidate("info depth 8 multipv 3 score cp -40 upperbound nodes 900 pv h2h4")).toBeNull();
    expect(parseCandidate("info depth 8 multipv 2 score cp 20 nodes 900 pv d2d4 d7d5")).toEqual({ rank: 2, move: "d2d4" });

    // Through the Engine: the bound lines come last for ranks 1 and 2, so if they were taken as
    // candidates they would replace e2e4 and d2d4. a2a3 and h2h4 are legal, so only the bound
    // rule keeps them out.
    const { engine } = await fakeEngine([
      {
        info: [
          "info depth 8 multipv 1 score cp 30 nodes 100 pv e2e4 e7e5",
          "info depth 8 multipv 2 score cp 25 nodes 100 pv d2d4 d7d5",
          "info depth 9 multipv 2 score cp 10 upperbound nodes 200 pv a2a3",
          "info depth 9 multipv 1 score cp 40 lowerbound nodes 200 pv h2h4",
        ],
        bestmove: "e2e4",
      },
    ]);
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) seen.add((await engine.bestMove(START, 500)).uci);
    expect([...seen].sort()).toEqual(["d2d4", "e2e4"]);
  });
});

describe("search deadline", () => {
  it("sends stop when a search overruns and rejects within movetime + 2 s if no bestmove comes", async () => {
    const fake = new FakeTransport([{ bestmove: "e2e4" }]);
    fake.stallSearch = true;
    const engine = await createEngineOnTransport(fake, { seed: 1, movetimeMs: 100 });
    open.push(engine);
    const started = performance.now();
    await expect(engine.bestMove(START, 1800)).rejects.toThrow(/in time/);
    const elapsed = performance.now() - started;
    expect(fake.sent).toContain("stop");
    expect(elapsed).toBeLessThan(100 + 2000);
  });

  it("uses the bestmove the engine gives in answer to stop", async () => {
    const fake = new FakeTransport([{ bestmove: "g1f3" }]);
    fake.stallSearch = true;
    fake.answerStop = true;
    const engine = await createEngineOnTransport(fake, { seed: 1, movetimeMs: 100 });
    open.push(engine);
    await expect(engine.bestMove(START, 1800)).resolves.toEqual({ uci: "g1f3", san: "Nf3" });
    expect(fake.sent).toContain("stop");
  });
});

describe("one search at a time", () => {
  it("queues concurrent bestMove calls on one Engine", async () => {
    const { engine, fake } = await fakeEngine([START_CANDIDATES]);
    const results = await Promise.all([
      engine.bestMove(START, 1500),
      engine.bestMove(START, 700),
      engine.bestMove(START, 2500),
      engine.bestMove(START, 1000),
    ]);
    expect(results).toHaveLength(4);
    expect(fake.sent.filter((l) => l.startsWith("go"))).toHaveLength(4);
    expect(fake.overlapped).toBe(false);
  });

  it("a rejected search does not block the next one", async () => {
    const { engine } = await fakeEngine([{ bestmove: "e2e5" }, { bestmove: "e2e4" }]);
    const first = engine.bestMove(START, 1500);
    const second = engine.bestMove(START, 1500);
    await expect(first).rejects.toThrow();
    await expect(second).resolves.toEqual({ uci: "e2e4", san: "e4" });
  });
});

describe("close", () => {
  it("sends quit and resolves when the process exits", async () => {
    const { engine, fake } = await fakeEngine([{ bestmove: "e2e4" }]);
    await engine.close();
    expect(fake.sent.at(-1)).toBe("quit");
    expect(fake.killed).toBe(false);
  });

  it("kills the process if it has not exited within 1 s of quit", async () => {
    const { engine, fake } = await fakeEngine([{ bestmove: "e2e4" }]);
    fake.ignoreQuit = true;
    const started = performance.now();
    await engine.close();
    const elapsed = performance.now() - started;
    expect(fake.killed).toBe(true);
    expect(elapsed).toBeGreaterThanOrEqual(950);
    expect(elapsed).toBeLessThan(3000);
  });

  it("rejects bestMove after close", async () => {
    const { engine } = await fakeEngine([{ bestmove: "e2e4" }]);
    await engine.close();
    await expect(engine.bestMove(START, 1500)).rejects.toThrow(/closed/);
  });
});

describe("which Stockfish runs", () => {
  const wasm = createRequire(import.meta.url)("stockfish").findEngine("lite-single") as string;

  it("uses options.path as a native binary when given", () => {
    expect(resolveEngineCommand({ path: "/opt/sf/stockfish" }, { STOCKFISH_PATH: "/env/sf" })).toEqual({
      command: "/opt/sf/stockfish",
      args: [],
    });
  });

  it("uses STOCKFISH_PATH as a native binary when set and no path is given", () => {
    expect(resolveEngineCommand({}, { STOCKFISH_PATH: "/env/sf" })).toEqual({ command: "/env/sf", args: [] });
  });

  it("falls back to node running the npm WASM lite single-threaded build", () => {
    expect(resolveEngineCommand({}, {})).toEqual({ command: process.execPath, args: [wasm] });
    expect(resolveEngineCommand({}, { STOCKFISH_PATH: "" })).toEqual({ command: process.execPath, args: [wasm] });
    expect(wasm).toMatch(/stockfish-.*lite-single\.js$/);
  });
});

describe("weakening curve", () => {
  it("is a probability distribution that favours the best candidate more as strength rises", () => {
    let prevBest = 0;
    let prevTail = Number.POSITIVE_INFINITY;
    for (let s = MIN_STRENGTH; s < UCI_ELO_FLOOR; s += STRENGTH_STEP) {
      const p = pickProbabilities(s, 5);
      expect(p).toHaveLength(5);
      expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
      // Within one strength, a worse candidate is never more likely than a better one.
      for (let i = 1; i < p.length; i++) expect(p[i]!).toBeLessThanOrEqual(p[i - 1]!);
      const tail = 1 - p[0]!;
      expect(p[0]!).toBeGreaterThan(prevBest);
      expect(tail).toBeLessThan(prevTail);
      prevBest = p[0]!;
      prevTail = tail;
    }
  });

  it("handles fewer candidates than requested", () => {
    expect(pickProbabilities(500, 1)).toEqual([1]);
  });
});
