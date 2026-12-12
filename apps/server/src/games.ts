// Games against the sparring bot (#6, slice 1). chess.js decides legality and game state; the bot's
// moves come from the Engine.
//
// Storage (#24, slice 4; NFR-14, FR-5): every game is kept in the Store (one SQLite file). Each
// create, move (the player's and the bot's reply, in one transaction), takeback, abandonment and
// message is written there before the call returns, so nothing is acknowledged unsaved; a write that
// fails leaves the game as it was. Memory holds the games in use: one that is not there (after a
// restart, or dropped by maxGames) is read back from the store by replaying its moves. On startup
// resume() makes the bot's move in any game left waiting for it.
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
import { buildPgn, commentsOf, replay } from "./pgn.ts";
import { type EndedReason, type GameRecord, type GameUpdate, type Message, type MessageKind, openStore, type Store } from "./store.ts";

export type { Message, MessageKind } from "./store.ts";

export type Color = "white" | "black";
export type Status = "playing" | "checkmate" | "stalemate" | "draw" | "abandoned";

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
  /** The tutor's messages and the player's chat, in the order they were said (NFR-14.a). */
  messages: Message[];
  /** The comments in the saved PGN, each after the ply it follows (FR-5.c). Empty while in play. */
  comments: { ply: number; text: string }[];
}

/** A finished or abandoned game, as the saved-games list shows it (FR-5.c). */
export interface SavedGame {
  id: string;
  color: Color;
  strength: number;
  status: Exclude<Status, "playing">;
  /** "1-0", "0-1", "1/2-1/2", or "*" for an abandoned game. */
  result: string;
  createdAt: number;
  /** When it ended (or was abandoned), in milliseconds since the epoch. */
  endedAt: number;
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
  /** Games held in memory at most; the others stay in the store. */
  maxGames?: number;
  /** Where games are saved. Defaults to an in-memory database: games then last as long as the process. */
  store?: Store;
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
  /** The player left a game in progress to start another: it is saved as abandoned (FR-5.a). */
  abandon(id: string): Promise<GameState>;
  /** Save a tutor message or a chat line to the game (the tutor writes through this, slice 6). */
  addMessage(id: string, input: { kind: unknown; text: unknown }): Promise<Message>;
  /** The saved PGN of a finished or abandoned game. */
  pgn(id: string): Promise<string>;
  /** Finished and abandoned games, newest first. */
  saved(): SavedGame[];
  /** Make the bot's move in every stored game in progress that waits for it; resolves to how many it made. */
  resume(): Promise<number>;
  /** Games in memory, and live engines (slots in use). */
  stats(): { games: number; engines: number };
  closeAll(): Promise<void>;
}

interface Game {
  id: string;
  color: Color;
  strength: number;
  startFen: string;
  createdAt: number;
  chess: Chess;
  abandoned: boolean;
  /** The saved PGN once the game is over, else null. */
  pgn: string | null;
  comments: { ply: number; text: string }[];
  messages: Message[];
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
const KINDS: readonly string[] = ["tutor", "chat"] satisfies MessageKind[];
/** A message longer than this is refused. */
export const MAX_MESSAGE_LENGTH = 4000;

const unsaved = (err: unknown): GameError =>
  new GameError(500, "The game could not be saved, so that was not done; please try again.", { cause: err });

export function createGames(options: GamesOptions): Games {
  const maxEngines = options.maxEngines ?? DEFAULT_MAX_ENGINES;
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  const maxGames = options.maxGames ?? DEFAULT_MAX_GAMES;
  const store = options.store ?? openStore(":memory:");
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
    let game = games.get(id);
    if (game) {
      games.delete(id);
    } else {
      game = load(id);
      makeRoom(); // memory only: if every game in memory is busy, hold one more for now
    }
    games.set(id, game);
    return game;
  }

  /** A game read back from the store, its moves replayed from the start position. */
  function load(id: string): Game {
    let stored;
    try {
      stored = store.load(id);
    } catch (err) {
      throw new GameError(500, "The game could not be read just now; please try again.", { cause: err });
    }
    if (!stored) throw new GameError(404, "There is no game with that id.");
    let chess: Chess;
    try {
      chess = replay(stored.startFen, stored.moves);
    } catch (err) {
      throw new GameError(500, "That game's saved moves could not be replayed.", { cause: err });
    }
    let comments: Game["comments"] = [];
    if (stored.pgn) {
      try {
        comments = commentsOf(stored.pgn);
      } catch {
        // a PGN chess.js can't read: the moves are still shown
      }
    }
    return {
      ...fresh(stored.id, stored.color, stored.strength, stored.startFen, chess, stored.createdAt),
      abandoned: stored.status === "abandoned",
      pgn: stored.pgn,
      comments,
      messages: stored.messages,
    };
  }

  function fresh(id: string, color: Color, strength: number, startFen: string, chess: Chess, createdAt: number): Game {
    return {
      id,
      color,
      strength,
      startFen,
      createdAt,
      chess,
      abandoned: false,
      pgn: null,
      comments: [],
      messages: [],
      engine: null,
      holdsSlot: false,
      timer: null,
      generation: 0,
      pending: 0,
      queue: Promise.resolve(),
    };
  }

  const uciMoves = (game: Game): string[] => game.chess.history({ verbose: true }).map((m) => m.lan);

  /** Where the game stands, for the store: its status, result and, once over, its PGN. */
  function update(game: Game): GameUpdate {
    const s = status(game);
    if (s.status === "playing") return { status: "playing", result: null, endedReason: null, pgn: null };
    const result = s.result ?? "*";
    const pgn = buildPgn({
      startFen: game.startFen,
      moves: uciMoves(game),
      color: game.color,
      strength: game.strength,
      createdAt: game.createdAt,
      result,
      // Standard PGN Termination values: "normal" for a game decided by the rules.
      termination: s.status === "abandoned" ? "abandoned" : "normal",
    });
    return { status: s.status, result, endedReason: s.status as EndedReason, pgn };
  }

  /** Save the moves from ply `from` on, and where the game stands; throws a GameError if it can't. */
  function save(game: Game, from: number): void {
    const u = update(game);
    try {
      store.saveMoves(game.id, from, uciMoves(game).slice(from), u);
    } catch (err) {
      throw unsaved(err);
    }
    game.pgn = u.pgn;
    game.comments = [];
  }

  /** Undo moves until the game has `plies` moves again. */
  function rewind(game: Game, plies: number): void {
    while (game.chess.history().length > plies) game.chess.undo();
  }

  /** The bot's move in a game waiting for it, saved; on any failure the game is as it was. */
  async function botMoveSaved(game: Game): Promise<void> {
    const plies = game.chess.history().length;
    await botMove(game);
    try {
      save(game, plies);
    } catch (err) {
      rewind(game, plies);
      throw err;
    }
    if (game.chess.isGameOver()) await release(game);
  }

  const waitsForBot = (game: Game): boolean =>
    !game.abandoned && !game.chess.isGameOver() && sideOf(game.chess.turn()) !== game.color;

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

  function status(game: Game): { status: Status; result: GameState["result"] } {
    const { chess } = game;
    let status: Status = "playing";
    let result: GameState["result"] = null;
    if (game.abandoned) {
      status = "abandoned";
    } else if (chess.isCheckmate()) {
      status = "checkmate";
      result = chess.turn() === "w" ? "0-1" : "1-0";
    } else if (chess.isStalemate()) {
      status = "stalemate";
      result = "1/2-1/2";
    } else if (chess.isDraw()) {
      status = "draw";
      result = "1/2-1/2";
    }
    return { status, result };
  }

  function state(game: Game): GameState {
    const { chess } = game;
    const { status: s, result } = status(game);
    const history = chess.history({ verbose: true });
    const last = history.at(-1);
    return {
      id: game.id,
      color: game.color,
      strength: game.strength,
      fen: chess.fen(),
      moves: history.map((m) => m.san),
      turn: sideOf(chess.turn()),
      status: s,
      result,
      lastMove: last ? { from: last.from, to: last.to } : null,
      material: materialOf(chess),
      messages: game.messages.map((m) => ({ ...m })),
      comments: game.comments.map((c) => ({ ...c })),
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
      const chess = new Chess(fen);
      const game = fresh(randomBytes(9).toString("base64url"), color, strength, chess.fen(), chess, Date.now());
      // Not stored until the bot's first move (as Black) has succeeded: a refusal leaves nothing behind.
      if (waitsForBot(game)) await botMove(game);
      if (!makeRoom()) {
        await release(game);
        throw new GameError(503, "The server is holding too many games in play; please try again later.");
      }
      const u = update(game);
      try {
        store.insertGame({ id: game.id, color, strength, startFen: game.startFen, createdAt: game.createdAt, ...u }, uciMoves(game));
      } catch (err) {
        await release(game);
        throw unsaved(err);
      }
      game.pgn = u.pgn;
      if (game.chess.isGameOver()) await release(game);
      games.set(game.id, game);
      return state(game);
    },

    async get(id) {
      const game = find(id);
      return serial(game, async () => {
        // Left waiting for the bot (a resume that could not get an engine): try again now.
        if (waitsForBot(game)) await botMoveSaved(game).catch(() => undefined);
        return state(game);
      });
    },

    async move(id, input) {
      const game = find(id);
      return serial(game, async () => {
        const { chess } = game;
        if (chess.isGameOver() || game.abandoned) throw new GameError(409, "The game is over.");
        if (sideOf(chess.turn()) !== game.color) throw new GameError(409, "It is not your turn.");
        const move = parseMove(input);
        const plies = chess.history().length;
        try {
          chess.move(move);
        } catch {
          throw new GameError(400, `Illegal move: ${move.from}${move.to}${move.promotion ?? ""}.`);
        }
        try {
          if (!chess.isGameOver()) await botMove(game);
          // The player's move and the bot's reply are saved together, before the answer goes out.
          save(game, plies);
        } catch (err) {
          rewind(game, plies); // the game is as it was before the request
          throw err;
        }
        if (chess.isGameOver()) await release(game);
        return state(game);
      });
    },

    async takeback(id) {
      const game = find(id);
      return serial(game, async () => {
        const { chess } = game;
        if (game.abandoned) throw new GameError(409, "The game is over.");
        const mine = game.color === "white" ? "w" : "b";
        const history = chess.history({ verbose: true });
        const last = history.at(-1);
        const before = history.at(-2);
        let undo: number;
        if (last?.color === mine) undo = 1;
        else if (last && before?.color === mine) undo = 2;
        else throw new GameError(409, "There is nothing to take back.");
        const undone = history.slice(-undo);
        rewind(game, history.length - undo);
        try {
          save(game, history.length - undo);
        } catch (err) {
          for (const m of undone) chess.move(m.promotion ? { from: m.from, to: m.to, promotion: m.promotion } : { from: m.from, to: m.to });
          throw err;
        }
        return state(game);
      });
    },

    async abandon(id) {
      const game = find(id);
      return serial(game, async () => {
        if (game.abandoned || game.chess.isGameOver()) throw new GameError(409, "The game is over.");
        game.abandoned = true;
        const u = update(game);
        try {
          store.updateGame(game.id, u);
        } catch (err) {
          game.abandoned = false;
          throw unsaved(err);
        }
        game.pgn = u.pgn;
        await release(game);
        return state(game);
      });
    },

    async addMessage(id, { kind, text }) {
      if (typeof kind !== "string" || !KINDS.includes(kind)) throw new GameError(400, 'A message\'s kind is "tutor" or "chat".');
      if (typeof text !== "string" || text.trim() === "" || text.length > MAX_MESSAGE_LENGTH) {
        throw new GameError(400, `A message is text of 1 to ${MAX_MESSAGE_LENGTH} characters.`);
      }
      const game = find(id);
      return serial(game, async () => {
        const message: Message = { ply: game.chess.history().length, kind: kind as MessageKind, text };
        try {
          store.appendMessage(game.id, message);
        } catch (err) {
          throw unsaved(err);
        }
        game.messages.push(message);
        return { ...message };
      });
    },

    async pgn(id) {
      const game = find(id);
      return serial(game, async () => {
        if (game.pgn === null) throw new GameError(409, "The game is still in progress: it has no PGN yet.");
        return game.pgn;
      });
    },

    saved() {
      return store.saved().map((r: GameRecord) => ({
        id: r.id,
        color: r.color,
        strength: r.strength,
        status: r.status as SavedGame["status"],
        result: r.result ?? "*",
        createdAt: r.createdAt,
        endedAt: r.updatedAt,
      }));
    },

    async resume() {
      let moved = 0;
      // Only the games the bot owes a move are read; the others load on their first request.
      for (const id of store.waitingForBot()) {
        try {
          const inMemory = games.has(id);
          const game = find(id);
          const made = await serial(game, async () => {
            if (!waitsForBot(game)) return false;
            await botMoveSaved(game);
            await release(game); // nobody may be there to answer: free the engine at once
            return true;
          });
          if (made) moved++;
          // Only read to check: leave it in the store until someone opens it.
          if (!inMemory && game.pending === 0 && !game.holdsSlot) games.delete(id);
        } catch {
          // left as it is: the bot moves when the player next opens the game
        }
      }
      return moved;
    },

    stats() {
      return { games: games.size, engines: slots };
    },

    async closeAll() {
      await Promise.all([...games.values()].map((game) => release(game)));
    },
  };
}
