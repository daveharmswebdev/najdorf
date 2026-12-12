// Games against the sparring bot (#6, slice 1). chess.js decides legality and game state; the bot's
// moves come from the Engine. Games live in memory until storage arrives (slice 4).
//
// Engines (IR-3): one per active game. A game takes one of maxEngines slots only when the bot must
// move and the game has no engine; the engine is closed, and the slot freed, when the game ends or
// after idleMs without a bot move. bestMove takes a FEN, so a dropped engine is simply re-created at
// the next bot move. Each Stockfish process is about 130 MB, hence a small cap on a 512 MB instance.
// Stored games are capped too (maxGames), dropping the least recently used game without an engine.
import { randomBytes } from "node:crypto";
import { Chess } from "chess.js";
import { MAX_STRENGTH, MIN_STRENGTH, STRENGTH_STEP, UCI_ELO_FLOOR, type Engine } from "@najdorf/engine";
import { materialOf, type Material } from "./material.ts";

export type Color = "white" | "black";
export type Status = "playing" | "checkmate" | "stalemate" | "draw";

export interface GameState {
  id: string;
  color: Color;
  strength: number;
  fen: string;
  /** Every move played, in order, as SAN. */
  moves: string[];
  turn: Color;
  status: Status;
  result: "1-0" | "0-1" | "1/2-1/2" | null;
  lastMove: { from: string; to: string } | null;
  /** Captured pieces and the balance in pawns, counted from the pieces alone (FR-20). */
  material: Material;
}

export type MoveInput = { from?: unknown; to?: unknown; promotion?: unknown; uci?: unknown };

/** A refusal the API passes on: an HTTP status and a one-line message for the player. */
export class GameError extends Error {
  readonly status: number;
  constructor(status: number, message: string, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
}

/** The strengths the player can choose (FR-1.b), and the one selected at first. */
export const STRENGTHS: readonly number[] = Array.from(
  { length: (MAX_STRENGTH - MIN_STRENGTH) / STRENGTH_STEP + 1 },
  (_, i) => MIN_STRENGTH + i * STRENGTH_STEP,
);
export const DEFAULT_STRENGTH = 1400;
/** Below Stockfish's own UCI_Elo floor the engine's moves are weakened in code: shown as approximate (FR-3.d). */
export const isApproximate = (strength: number): boolean => strength < UCI_ELO_FLOOR;

/** About 130 MB of RSS per WASM Stockfish: 3 fit beside the server on a 512 MB Render Starter. */
export const DEFAULT_MAX_ENGINES = 3;
/** An engine is released after this long without a bot move. */
export const DEFAULT_IDLE_MS = 2 * 60 * 1000;
/** Games kept in memory at most. */
export const DEFAULT_MAX_GAMES = 1000;

export interface GamesOptions {
  createEngine: () => Promise<Engine>;
  /** Live engines at most. */
  maxEngines?: number;
  /** A game's engine is closed after this long without a bot move. */
  idleMs?: number;
  /** Stored games at most. */
  maxGames?: number;
}

export interface CreateInput {
  color: unknown;
  strength: unknown;
  /** Start from this position instead of the initial one. Not exposed by the API; for tests. */
  fen?: string;
}

export interface Games {
  create(input: CreateInput): Promise<GameState>;
  get(id: string): Promise<GameState>;
  move(id: string, input: MoveInput): Promise<GameState>;
  takeback(id: string): Promise<GameState>;
  /** Stored games, and live engines (slots in use). */
  stats(): { games: number; engines: number };
  closeAll(): Promise<void>;
}

interface Game {
  id: string;
  color: Color;
  strength: number;
  chess: Chess;
  engine: Promise<Engine> | null;
  holdsSlot: boolean;
  timer: NodeJS.Timeout | null;
  /** Bumped at every bot move: an idle release queued earlier sees the change and does nothing. */
  generation: number;
  /** Operations queued or running on this game. */
  pending: number;
  queue: Promise<unknown>;
}

const SQUARE = /^[a-h][1-8]$/;
const PROMOTION = /^[qrbn]$/;
const UCI = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

export function createGames(options: GamesOptions): Games {
  const maxEngines = options.maxEngines ?? DEFAULT_MAX_ENGINES;
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  const maxGames = options.maxGames ?? DEFAULT_MAX_GAMES;
  /** In least-recently-used order: every access moves a game to the end. */
  const games = new Map<string, Game>();
  let slots = 0;

  async function release(game: Game): Promise<void> {
    if (game.timer) clearTimeout(game.timer);
    game.timer = null;
    if (game.holdsSlot) slots--;
    game.holdsSlot = false;
    const engine = game.engine;
    game.engine = null;
    if (engine) await engine.then((e) => e.close()).catch(() => undefined);
  }

  /** A bot move just happened: restart the idle clock of the game's engine. */
  function touch(game: Game): void {
    game.generation++;
    if (game.timer) clearTimeout(game.timer);
    game.timer = null;
    if (!game.holdsSlot) return;
    const generation = game.generation;
    game.timer = setTimeout(() => {
      void serial(game, async () => {
        // Queued behind a move that has since used the engine: not idle any more.
        if (game.generation === generation) await release(game);
      });
    }, idleMs);
    game.timer.unref();
  }

  /** One operation at a time per game, so a move and a takeback never interleave. */
  function serial<T>(game: Game, op: () => Promise<T>): Promise<T> {
    game.pending++;
    const run = game.queue.then(op).finally(() => game.pending--);
    game.queue = run.catch(() => undefined);
    return run;
  }

  function find(id: string): Game {
    const game = games.get(id);
    if (!game) throw new GameError(404, "There is no game with that id.");
    games.delete(id);
    games.set(id, game);
    return game;
  }

  const sideOf = (c: "w" | "b"): Color => (c === "w" ? "white" : "black");

  /**
   * The bot's reply in the current position. Takes an engine slot only if the game has no engine.
   * On any failure the position is unchanged; a failed engine is dropped.
   */
  async function botMove(game: Game): Promise<void> {
    if (!game.engine) {
      if (slots >= maxEngines) {
        throw new GameError(503, "All the bots are busy right now; please try again in a minute.");
      }
      slots++;
      game.holdsSlot = true;
      game.engine = options.createEngine();
    }
    try {
      const engine = await game.engine;
      const { uci } = await engine.bestMove(game.chess.fen(), game.strength);
      const m = UCI.exec(uci);
      if (!m) throw new Error(`engine move ${uci} is not UCI`);
      game.chess.move(m[3] ? { from: m[1]!, to: m[2]!, promotion: m[3] } : { from: m[1]!, to: m[2]! });
    } catch (err) {
      await release(game);
      throw new GameError(503, "The bot could not answer just now; please try again.", { cause: err });
    }
    touch(game);
  }

  /** Make room for one more game: drop the least recently used game that holds no engine and is idle. */
  function makeRoom(): boolean {
    if (games.size < maxGames) return true;
    for (const [id, game] of games) {
      if (!game.holdsSlot && game.pending === 0) {
        games.delete(id);
        return true;
      }
    }
    return false;
  }

  function state(game: Game): GameState {
    const { chess } = game;
    let status: Status = "playing";
    let result: GameState["result"] = null;
    if (chess.isCheckmate()) {
      status = "checkmate";
      result = chess.turn() === "w" ? "0-1" : "1-0";
    } else if (chess.isStalemate()) {
      status = "stalemate";
      result = "1/2-1/2";
    } else if (chess.isDraw()) {
      status = "draw";
      result = "1/2-1/2";
    }
    const history = chess.history({ verbose: true });
    const last = history.at(-1);
    return {
      id: game.id,
      color: game.color,
      strength: game.strength,
      fen: chess.fen(),
      moves: history.map((m) => m.san),
      turn: sideOf(chess.turn()),
      status,
      result,
      lastMove: last ? { from: last.from, to: last.to } : null,
      material: materialOf(chess),
    };
  }

  function parseMove(input: MoveInput): { from: string; to: string; promotion?: string } {
    if (input.uci !== undefined) {
      const m = typeof input.uci === "string" ? UCI.exec(input.uci) : null;
      if (!m) throw new GameError(400, 'A move is {"uci": "e2e4"} or {"from": "e2", "to": "e4"}.');
      return m[3] ? { from: m[1]!, to: m[2]!, promotion: m[3] } : { from: m[1]!, to: m[2]! };
    }
    const { from, to, promotion } = input;
    if (typeof from !== "string" || typeof to !== "string" || !SQUARE.test(from) || !SQUARE.test(to)) {
      throw new GameError(400, 'A move is {"uci": "e2e4"} or {"from": "e2", "to": "e4"}.');
    }
    if (promotion === undefined) return { from, to };
    if (typeof promotion !== "string" || !PROMOTION.test(promotion)) {
      throw new GameError(400, "A promotion is one of q, r, b or n.");
    }
    return { from, to, promotion };
  }

  return {
    async create({ color, strength, fen }) {
      if (color !== "white" && color !== "black") throw new GameError(400, 'The colour must be "white" or "black".');
      if (typeof strength !== "number" || !STRENGTHS.includes(strength)) {
        throw new GameError(400, `The strength must be ${MIN_STRENGTH} to ${MAX_STRENGTH} in steps of ${STRENGTH_STEP}.`);
      }
      const game: Game = {
        id: randomBytes(9).toString("base64url"),
        color,
        strength,
        chess: new Chess(fen),
        engine: null,
        holdsSlot: false,
        timer: null,
        generation: 0,
        pending: 0,
        queue: Promise.resolve(),
      };
      // Not stored until the bot's first move (as Black) has succeeded: a refusal leaves nothing behind.
      if (sideOf(game.chess.turn()) !== color && !game.chess.isGameOver()) await botMove(game);
      if (!makeRoom()) {
        await release(game);
        throw new GameError(503, "The server is holding too many games in play; please try again later.");
      }
      games.set(game.id, game);
      return state(game);
    },

    async get(id) {
      const game = find(id);
      return serial(game, async () => state(game));
    },

    async move(id, input) {
      const game = find(id);
      return serial(game, async () => {
        const { chess } = game;
        if (chess.isGameOver()) throw new GameError(409, "The game is over.");
        if (sideOf(chess.turn()) !== game.color) throw new GameError(409, "It is not your turn.");
        const move = parseMove(input);
        try {
          chess.move(move);
        } catch {
          throw new GameError(400, `Illegal move: ${move.from}${move.to}${move.promotion ?? ""}.`);
        }
        if (!chess.isGameOver()) {
          try {
            await botMove(game);
          } catch (err) {
            chess.undo(); // the player's move: the game is as it was before the request
            throw err;
          }
        }
        if (chess.isGameOver()) await release(game);
        return state(game);
      });
    },

    async takeback(id) {
      const game = find(id);
      return serial(game, async () => {
        const { chess } = game;
        const mine = game.color === "white" ? "w" : "b";
        const history = chess.history({ verbose: true });
        const last = history.at(-1);
        const before = history.at(-2);
        if (last?.color === mine) {
          chess.undo();
        } else if (last && before?.color === mine) {
          chess.undo();
          chess.undo();
        } else {
          throw new GameError(409, "There is nothing to take back.");
        }
        return state(game);
      });
    },

    stats() {
      return { games: games.size, engines: slots };
    },

    async closeAll() {
      await Promise.all([...games.values()].map((game) => release(game)));
    },
  };
}
