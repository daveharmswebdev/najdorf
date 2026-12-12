// Games against the sparring bot (#6, slice 1). chess.js decides legality and game state; the bot's
// moves come from the Engine. Games live in memory until storage arrives (slice 4).
//
// Engines (IR-3): one per active game, created when the bot first needs to move, closed when the
// game ends or has been idle for idleMs. An active game holds one of maxEngines slots from the
// moment it starts; a new game beyond the limit is refused.
import { randomBytes } from "node:crypto";
import { Chess } from "chess.js";
import { MAX_STRENGTH, MIN_STRENGTH, STRENGTH_STEP, UCI_ELO_FLOOR, type Engine } from "@najdorf/engine";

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

export const DEFAULT_MAX_ENGINES = 20;
export const DEFAULT_IDLE_MS = 30 * 60 * 1000;

export interface GamesOptions {
  createEngine: () => Promise<Engine>;
  /** Live engines (active games) at most. */
  maxEngines?: number;
  /** An active game untouched this long has its engine closed. */
  idleMs?: number;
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
  queue: Promise<unknown>;
}

const SQUARE = /^[a-h][1-8]$/;
const PROMOTION = /^[qrbn]$/;
const UCI = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

export function createGames(options: GamesOptions): Games {
  const maxEngines = options.maxEngines ?? DEFAULT_MAX_ENGINES;
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  const games = new Map<string, Game>();
  let slots = 0;

  const full = (): GameError =>
    new GameError(503, `The server is at its limit of ${maxEngines} games in play; please try again in a few minutes.`);

  function acquire(game: Game): void {
    if (game.holdsSlot) return;
    if (slots >= maxEngines) throw full();
    slots++;
    game.holdsSlot = true;
  }

  async function release(game: Game): Promise<void> {
    if (game.timer) clearTimeout(game.timer);
    game.timer = null;
    if (game.holdsSlot) slots--;
    game.holdsSlot = false;
    const engine = game.engine;
    game.engine = null;
    if (engine) await engine.then((e) => e.close()).catch(() => undefined);
  }

  /** Restart the idle clock of a game that holds an engine slot. */
  function touch(game: Game): void {
    if (game.timer) clearTimeout(game.timer);
    game.timer = null;
    if (!game.holdsSlot) return;
    game.timer = setTimeout(() => void serial(game, () => release(game)), idleMs);
    game.timer.unref();
  }

  /** One operation at a time per game, so a move and a takeback never interleave. */
  function serial<T>(game: Game, op: () => Promise<T>): Promise<T> {
    const run = game.queue.then(op);
    game.queue = run.catch(() => undefined);
    return run;
  }

  function find(id: string): Game {
    const game = games.get(id);
    if (!game) throw new GameError(404, "There is no game with that id.");
    return game;
  }

  const sideOf = (c: "w" | "b"): Color => (c === "w" ? "white" : "black");

  /** The bot's reply in the current position. On failure the position is unchanged and the engine dropped. */
  async function botMove(game: Game): Promise<void> {
    acquire(game);
    try {
      game.engine ??= options.createEngine();
      const engine = await game.engine;
      const { uci } = await engine.bestMove(game.chess.fen(), game.strength);
      const m = UCI.exec(uci);
      if (!m) throw new Error(`engine move ${uci} is not UCI`);
      game.chess.move(m[3] ? { from: m[1]!, to: m[2]!, promotion: m[3] } : { from: m[1]!, to: m[2]! });
    } catch (err) {
      await release(game);
      throw new GameError(503, "The bot could not answer just now; please try again.", { cause: err });
    }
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
        queue: Promise.resolve(),
      };
      acquire(game);
      if (sideOf(game.chess.turn()) !== color && !game.chess.isGameOver()) await botMove(game);
      games.set(game.id, game);
      touch(game);
      return state(game);
    },

    async get(id) {
      const game = find(id);
      return serial(game, async () => {
        touch(game);
        return state(game);
      });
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
        touch(game);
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
        touch(game);
        return state(game);
      });
    },

    async closeAll() {
      await Promise.all([...games.values()].map((game) => release(game)));
    },
  };
}
