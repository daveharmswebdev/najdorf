import { randomInt } from "node:crypto";
import { createRequire } from "node:module";
import { Chess, type Move } from "chess.js";
import { assertStrength, UCI_ELO_FLOOR } from "./strength.ts";
import { spawnTransport, type Transport } from "./transport.ts";
import { parseBestMove, parseCandidate } from "./uci.ts";
import { CANDIDATES, pickIndex, pickProbabilities, seededRandom } from "./weakening.ts";

export interface EngineOptions {
  /** A native Stockfish binary. Defaults to STOCKFISH_PATH, else the npm WASM build. */
  path?: string;
  /** Seed for the below-1320 candidate pick. Same seed, same picks. Random when omitted. */
  seed?: number;
  /** Time limit per search. Defaults to DEFAULT_MOVETIME_MS. */
  movetimeMs?: number;
}

export interface Engine {
  /**
   * The bot's move for `fen` at `strength` (500..2500, step 100). Throws a RangeError for any
   * other strength. Rejects if the position has no legal moves, or if the engine's move is not
   * legal per chess.js or (below 1320) not among the candidates the engine returned.
   */
  bestMove(fen: string, strength: number): Promise<{ uci: string; san: string }>;
  /** Send quit, kill the process if it has not exited within 1 s, and resolve. */
  close(): Promise<void>;
}

/** Search time per move: leaves clear headroom under the 2 s reply budget (NFR-3.a) on slow CI. */
export const DEFAULT_MOVETIME_MS = 500;
/**
 * Below 1320 the search is depth-limited so that, with the hash cleared by `ucinewgame`, the
 * single-threaded engine prints the same candidates every time: one seed then gives the same
 * moves. The movetime still caps it.
 */
export const WEAK_SEARCH_DEPTH = 8;
const HANDSHAKE_TIMEOUT_MS = 15_000;
/** A search that has not answered by movetime + SEARCH_GRACE_MS is sent `stop`… */
const SEARCH_GRACE_MS = 1_300;
/** …and rejects if no bestmove follows within STOP_GRACE_MS: movetime + 1.8 s in all, under movetime + 2 s. */
const STOP_GRACE_MS = 500;
const QUIT_GRACE_MS = 1_000;

/** Which process to run: a native binary when a path is given or STOCKFISH_PATH is set, else node + the WASM build. */
export function resolveEngineCommand(
  options: { path?: string },
  env: Record<string, string | undefined> = process.env,
): { command: string; args: string[] } {
  const native = options.path || env.STOCKFISH_PATH;
  if (native) return { command: native, args: [] };
  const stockfish = createRequire(import.meta.url)("stockfish") as { findEngine(kind: string): string };
  return { command: process.execPath, args: [stockfish.findEngine("lite-single")] };
}

/** Start one Stockfish process (IR-3: one per active game) and wait until it is ready. */
export async function createEngine(options: EngineOptions = {}): Promise<Engine> {
  const { command, args } = resolveEngineCommand(options);
  return createEngineOnTransport(spawnTransport(command, args), options);
}

/** As createEngine, over a given transport. Exported for tests. */
export async function createEngineOnTransport(transport: Transport, options: EngineOptions = {}): Promise<Engine> {
  const uci = new UciSession(transport);
  try {
    await uci.request("uci", (l) => l === "uciok", HANDSHAKE_TIMEOUT_MS);
    await uci.request("isready", (l) => l === "readyok", HANDSHAKE_TIMEOUT_MS);
  } catch (err) {
    await uci.close();
    throw err;
  }
  return new StockfishEngine(uci, options);
}

/** One outstanding request at a time over a transport; rejects it if the process exits. */
class UciSession {
  exited = false;
  private readonly transport: Transport;
  private onLine: ((line: string) => void) | null = null;
  private onExit: ((err: Error) => void) | null = null;
  private readonly exitWaiters: (() => void)[] = [];

  constructor(transport: Transport) {
    this.transport = transport;
    transport.onLine((line) => this.onLine?.(line));
    transport.onExit((code) => {
      this.exited = true;
      this.onExit?.(new Error(`Stockfish exited (code ${code})`));
      for (const w of this.exitWaiters.splice(0)) w();
    });
  }

  send(line: string): void {
    this.transport.send(line);
  }

  /**
   * Send `command`, pass every line to `each`, resolve when `done` matches a line. After
   * `timeoutMs`, reject; or, when `stopGraceMs` is given, first send `stop` and wait that long
   * for `done` before rejecting.
   */
  request(
    command: string,
    done: (line: string) => boolean,
    timeoutMs: number,
    each?: (line: string) => void,
    stopGraceMs?: number,
  ): Promise<void> {
    if (this.exited) return Promise.reject(new Error("Stockfish is not running"));
    return new Promise<void>((resolve, reject) => {
      const finish = (err?: Error): void => {
        clearTimeout(timer);
        this.onLine = null;
        this.onExit = null;
        if (err) reject(err);
        else resolve();
      };
      const fail = (): void => finish(new Error(`Stockfish did not answer "${command}" in time`));
      let timer = setTimeout(() => {
        if (stopGraceMs === undefined) return fail();
        this.transport.send("stop");
        timer = setTimeout(fail, stopGraceMs);
      }, timeoutMs);
      this.onLine = (line) => {
        each?.(line);
        if (done(line)) finish();
      };
      this.onExit = finish;
      this.transport.send(command);
    });
  }

  /** quit, then kill after QUIT_GRACE_MS if the process is still running. */
  async close(): Promise<void> {
    if (this.exited) return;
    const exited = new Promise<void>((resolve) => this.exitWaiters.push(resolve));
    this.transport.send("quit");
    let timer: NodeJS.Timeout | undefined;
    const grace = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), QUIT_GRACE_MS);
    });
    const outcome = await Promise.race([exited, grace]);
    clearTimeout(timer);
    if (outcome === "timeout" && !this.exited) {
      this.transport.kill();
      // Wait briefly for the exit event so no process outlives close().
      await Promise.race([exited, new Promise((r) => setTimeout(r, QUIT_GRACE_MS))]);
    }
  }
}

class StockfishEngine implements Engine {
  private readonly uci: UciSession;
  private readonly movetimeMs: number;
  private readonly random: () => number;
  private queue: Promise<unknown> = Promise.resolve();
  private closing: Promise<void> | null = null;

  constructor(uci: UciSession, options: EngineOptions) {
    this.uci = uci;
    this.movetimeMs = options.movetimeMs ?? DEFAULT_MOVETIME_MS;
    this.random = seededRandom(options.seed ?? randomInt(2 ** 32));
  }

  bestMove(fen: string, strength: number): Promise<{ uci: string; san: string }> {
    assertStrength(strength);
    if (this.closing) return Promise.reject(new Error("Engine is closed"));
    const run = this.queue.then(() => this.search(fen, strength));
    this.queue = run.catch(() => undefined);
    return run;
  }

  close(): Promise<void> {
    this.closing ??= this.queue.then(() => this.uci.close());
    return this.closing;
  }

  private async search(fen: string, strength: number): Promise<{ uci: string; san: string }> {
    if (this.uci.exited) throw new Error("Stockfish is not running");
    const legal = new Chess(fen).moves({ verbose: true });
    if (legal.length === 0) throw new Error(`no legal moves in ${fen}`);

    const weakened = strength < UCI_ELO_FLOOR;
    const multipv = weakened ? Math.min(CANDIDATES, legal.length) : 1;
    if (weakened) {
      this.uci.send("setoption name UCI_LimitStrength value false");
    } else {
      this.uci.send("setoption name UCI_LimitStrength value true");
      this.uci.send(`setoption name UCI_Elo value ${strength}`);
    }
    this.uci.send(`setoption name MultiPV value ${multipv}`);
    this.uci.send("ucinewgame");
    await this.uci.request("isready", (l) => l === "readyok", HANDSHAKE_TIMEOUT_MS);

    const byRank = new Map<number, string>();
    let best: string | null = null;
    this.uci.send(`position fen ${fen}`);
    const go = weakened ? `go depth ${WEAK_SEARCH_DEPTH} movetime ${this.movetimeMs}` : `go movetime ${this.movetimeMs}`;
    await this.uci.request(
      go,
      (l) => (best = parseBestMove(l)) !== null,
      this.movetimeMs + SEARCH_GRACE_MS,
      (l) => {
        const c = parseCandidate(l);
        if (c) byRank.set(c.rank, c.move);
      },
      STOP_GRACE_MS,
    );
    const bestmove = best as string | null;
    if (bestmove === null || bestmove === "(none)") throw new Error(`Stockfish returned no move for ${fen}`);

    if (!weakened) return toMove(legal, bestmove, fen);

    // Below the floor: the move must come from the engine's own candidate list for this search.
    const candidates = [...byRank.entries()].sort((a, b) => a[0] - b[0]).map(([, m]) => m);
    const checked = candidates.map((m) => toMove(legal, m, fen));
    if (!candidates.includes(bestmove)) {
      throw new Error(`Stockfish's bestmove ${bestmove} is not among its candidates ${candidates.join(",")}`);
    }
    const chosen = checked[pickIndex(pickProbabilities(strength, checked.length), this.random)];
    if (!chosen) throw new Error(`Stockfish returned no candidates for ${fen}`);
    return chosen;
  }
}

/** The move as chess.js sees it, or throw if it is not legal in the position. */
function toMove(legal: readonly Move[], uci: string, fen: string): { uci: string; san: string } {
  const move = legal.find((m) => m.lan === uci.toLowerCase());
  if (!move) throw new Error(`engine move ${uci} is not legal in ${fen}`);
  return { uci: move.lan, san: move.san };
}
