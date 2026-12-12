import { Chess } from "chess.js";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createEngine, type Engine } from "../src/index.ts";
import { createEngineOnTransport, resolveEngineCommand } from "../src/engine.ts";
import { spawnTransport, type Transport } from "../src/transport.ts";
import { POSITIONS } from "./positions.ts";

// These tests run the real npm WASM Stockfish (no native binary is installed here or in CI).
const env = { ...process.env, STOCKFISH_PATH: "" };

const open: Engine[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((e) => e.close()));
});
afterAll(async () => {
  await Promise.all(open.splice(0).map((e) => e.close()));
});

type Tapped = Transport & { received: string[]; sent: string[] };

/** Wraps a transport and keeps every line the engine printed, so a test can read the engine's own output. */
function tap(inner: Transport): Tapped {
  const received: string[] = [];
  const sent: string[] = [];
  inner.onLine((line) => received.push(line));
  return {
    received,
    sent,
    send: (line) => {
      sent.push(line);
      inner.send(line);
    },
    onLine: (l) => inner.onLine(l),
    onExit: (l) => inner.onExit(l),
    kill: () => inner.kill(),
  };
}

async function tappedEngine(seed: number): Promise<{ engine: Engine; t: Tapped }> {
  const { command, args } = resolveEngineCommand({}, env);
  const t = tap(spawnTransport(command, args));
  const engine = await createEngineOnTransport(t, { seed });
  open.push(engine);
  return { engine, t };
}

/** The first move of the last pv the engine printed for each multipv rank: its candidate list for that search. */
function candidatesFrom(lines: string[]): Set<string> {
  const byRank = new Map<number, string>();
  for (const line of lines) {
    const m = /^info .*?\bmultipv (\d+)\b.*?\bpv (\S+)/.exec(line);
    if (m) byRank.set(Number(m[1]), m[2]!);
  }
  return new Set(byRank.values());
}

function isLegal(fen: string, uci: string): boolean {
  return new Chess(fen).moves({ verbose: true }).some((m) => m.lan === uci);
}

describe("real WASM Stockfish", () => {
  it("[FR-3.b] at 1800 the real engine is sent UCI_LimitStrength true and UCI_Elo 1800 before go, within its UCI_Elo range, and returns a legal move", async () => {
    const { engine, t } = await tappedEngine(1);
    // The engine's own `uci` output declares UCI_Elo; 1320..2500 must be inside its range.
    const option = t.received.find((l) => /^option name UCI_Elo type spin /.test(l));
    expect(option, "engine offers UCI_Elo").toBeDefined();
    const min = Number(/\bmin (-?\d+)/.exec(option!)?.[1]);
    const max = Number(/\bmax (-?\d+)/.exec(option!)?.[1]);
    expect(min).toBeLessThanOrEqual(1320);
    expect(max).toBeGreaterThanOrEqual(2500);

    for (const fen of Object.values(POSITIONS)) {
      const sentBefore = t.sent.length;
      const move = await engine.bestMove(fen, 1800);
      const sent = t.sent.slice(sentBefore);
      const go = sent.findIndex((l) => l.startsWith("go "));
      expect(go).toBeGreaterThan(0);
      const limit = sent.lastIndexOf("setoption name UCI_LimitStrength value true");
      const elo = sent.lastIndexOf("setoption name UCI_Elo value 1800");
      expect(limit).toBeGreaterThanOrEqual(0);
      expect(limit).toBeLessThan(go);
      expect(elo).toBeGreaterThanOrEqual(0);
      expect(elo).toBeLessThan(go);
      expect(sent.slice(0, go)).not.toContain("setoption name UCI_LimitStrength value false");
      expect(isLegal(fen, move.uci)).toBe(true);
    }
  }, 30_000);

  it("[FR-3.c] below 1320, every move is legal per chess.js and one of the engine's own candidates for that search", async () => {
    const { engine, t } = await tappedEngine(2024);
    for (let strength = 500; strength <= 1300; strength += 100) {
      for (const [name, fen] of Object.entries(POSITIONS)) {
        const before = t.received.length;
        const move = await engine.bestMove(fen, strength);
        const searchOutput = t.received.slice(before);
        const candidates = candidatesFrom(searchOutput);
        expect(candidates.size, `${name} at ${strength}: engine printed candidates`).toBeGreaterThan(0);
        expect(isLegal(fen, move.uci), `${name} at ${strength}: ${move.uci} legal`).toBe(true);
        expect(candidates.has(move.uci), `${name} at ${strength}: ${move.uci} in ${[...candidates].join(",")}`).toBe(true);
      }
    }
  }, 120_000);

  it("one seed gives the same moves on two runs against the real engine", async () => {
    const run = async () => {
      const { engine } = await tappedEngine(99);
      const out: string[] = [];
      for (const strength of [500, 700, 900, 1100, 1300]) {
        for (const fen of Object.values(POSITIONS)) out.push((await engine.bestMove(fen, strength)).uci);
      }
      await engine.close();
      return out;
    };
    const a = await run();
    const b = await run();
    expect(a).toEqual(b);
  }, 120_000);

  it("[NFR-3.a] at 500, 1320 and 2500, bestMove resolves in under 2000 ms from three fixed positions", async () => {
    const engine = await createEngine({ seed: 5 });
    open.push(engine);
    for (const strength of [500, 1320, 2500]) {
      for (const fen of [POSITIONS.opening, POSITIONS.middlegame, POSITIONS.promotion]) {
        const started = performance.now();
        const move = await engine.bestMove(fen, strength);
        const elapsed = performance.now() - started;
        expect(isLegal(fen, move.uci)).toBe(true);
        expect(elapsed, `${strength} ${fen}: ${elapsed.toFixed(0)} ms`).toBeLessThan(2000);
      }
    }
  }, 60_000);
});
