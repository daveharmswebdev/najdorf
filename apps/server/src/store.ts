// Where games are kept (#24, slice 4; IR-7): one SQLite file, through Node's built-in node:sqlite.
// A game is a row in `games` plus its moves in order (UCI, enough to replay it exactly with
// chess.js) and the messages said about it (the tutor's and the player's chat). Every write that
// changes more than one row runs in one transaction, so a crash leaves either all of it or none.
//
// The calls are synchronous (DatabaseSync): when one returns, the change is committed to the file.
// games.ts calls them before it answers a request, so nothing is acknowledged before it is saved.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type StoredStatus = "playing" | "checkmate" | "stalemate" | "draw" | "abandoned";
export type EndedReason = Exclude<StoredStatus, "playing">;
export type MessageKind = "tutor" | "chat";

export interface Message {
  /** How many moves had been played when it was said. */
  ply: number;
  kind: MessageKind;
  text: string;
}

/** What changes about a game when it moves on: its status, result and, once over, its PGN. */
export interface GameUpdate {
  status: StoredStatus;
  /** "1-0", "0-1", "1/2-1/2", "*" for an abandoned game, null while in play. */
  result: string | null;
  endedReason: EndedReason | null;
  pgn: string | null;
}

export interface GameRecord extends GameUpdate {
  id: string;
  color: "white" | "black";
  strength: number;
  startFen: string;
  /** Milliseconds since the epoch. */
  createdAt: number;
  updatedAt: number;
}

export interface StoredGame extends GameRecord {
  /** Every move, in order, as UCI ("e2e4", "e7e8q"). */
  moves: string[];
  messages: Message[];
}

export interface Store {
  /** A new game with the moves already played (the bot's first move, as Black). */
  insertGame(game: Omit<GameRecord, "createdAt" | "updatedAt"> & { createdAt?: number }, moves: string[]): void;
  /** Replace the moves from `fromPly` on with `moves` and apply the update, in one transaction. */
  saveMoves(id: string, fromPly: number, moves: string[], update: GameUpdate): void;
  /** Change the status alone (an abandoned game). */
  updateGame(id: string, update: GameUpdate): void;
  appendMessage(id: string, message: Message): void;
  load(id: string): StoredGame | null;
  /** The ids of games still in play. */
  playing(): string[];
  /**
   * The ids of games in play whose next move is the bot's, worked out from the start position's
   * side to move and the number of moves, without reading their moves.
   */
  waitingForBot(): string[];
  /** Finished and abandoned games, newest first. */
  saved(): GameRecord[];
  close(): void;
  isOpen(): boolean;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  color TEXT NOT NULL CHECK (color IN ('white', 'black')),
  strength INTEGER NOT NULL,
  start_fen TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('playing', 'checkmate', 'stalemate', 'draw', 'abandoned')),
  result TEXT,
  ended_reason TEXT CHECK (ended_reason IS NULL OR ended_reason IN ('checkmate', 'stalemate', 'draw', 'abandoned')),
  pgn TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS games_status ON games (status, updated_at);
CREATE TABLE IF NOT EXISTS moves (
  game_id TEXT NOT NULL REFERENCES games (id),
  ply INTEGER NOT NULL,
  uci TEXT NOT NULL,
  PRIMARY KEY (game_id, ply)
);
CREATE TABLE IF NOT EXISTS messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL REFERENCES games (id),
  ply INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('tutor', 'chat')),
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_game ON messages (game_id, seq);
`;

export const DB_FILE = "najdorf.sqlite";

/** The store in `<dataDir>/najdorf.sqlite`, creating the directory if it is missing. */
export function openDataStore(dataDir: string): Store {
  mkdirSync(dataDir, { recursive: true });
  return openStore(join(dataDir, DB_FILE));
}

interface GameRow {
  id: string;
  color: "white" | "black";
  strength: number;
  start_fen: string;
  status: StoredStatus;
  result: string | null;
  ended_reason: EndedReason | null;
  pgn: string | null;
  created_at: number;
  updated_at: number;
}

const record = (r: GameRow): GameRecord => ({
  id: r.id,
  color: r.color,
  strength: Number(r.strength),
  startFen: r.start_fen,
  status: r.status,
  result: r.result,
  endedReason: r.ended_reason,
  pgn: r.pgn,
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
});

/** A store on a file path, or ":memory:" (the default when games run without a data directory). */
export function openStore(path: string, options: { now?: () => number } = {}): Store {
  const now = options.now ?? Date.now;
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);

  const insertGame = db.prepare(
    `INSERT INTO games (id, color, strength, start_fen, status, result, ended_reason, pgn, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertMove = db.prepare("INSERT INTO moves (game_id, ply, uci) VALUES (?, ?, ?)");
  const deleteMoves = db.prepare("DELETE FROM moves WHERE game_id = ? AND ply >= ?");
  const update = db.prepare("UPDATE games SET status = ?, result = ?, ended_reason = ?, pgn = ?, updated_at = ? WHERE id = ?");
  const insertMessage = db.prepare("INSERT INTO messages (game_id, ply, kind, text, created_at) VALUES (?, ?, ?, ?, ?)");
  const selectGame = db.prepare("SELECT * FROM games WHERE id = ?");
  const selectMoves = db.prepare("SELECT uci FROM moves WHERE game_id = ? ORDER BY ply");
  const selectMessages = db.prepare("SELECT ply, kind, text FROM messages WHERE game_id = ? ORDER BY seq");
  const selectPlaying = db.prepare("SELECT id FROM games WHERE status = 'playing' ORDER BY updated_at");
  const selectWaiting = db.prepare(
    `SELECT g.id, g.color, g.start_fen, (SELECT COUNT(*) FROM moves m WHERE m.game_id = g.id) AS plies
     FROM games g WHERE g.status = 'playing' ORDER BY g.updated_at`,
  );
  const selectSaved = db.prepare("SELECT * FROM games WHERE status <> 'playing' ORDER BY updated_at DESC, rowid DESC");

  function transaction(work: () => void): void {
    db.exec("BEGIN IMMEDIATE");
    try {
      work();
      db.exec("COMMIT");
    } catch (err) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw err;
    }
  }

  function apply(id: string, u: GameUpdate): void {
    const changed = update.run(u.status, u.result, u.endedReason, u.pgn, now(), id);
    if (Number(changed.changes) !== 1) throw new Error(`no stored game ${id}`);
  }

  return {
    insertGame(game, moves) {
      const at = game.createdAt ?? now();
      transaction(() => {
        insertGame.run(game.id, game.color, game.strength, game.startFen, game.status, game.result, game.endedReason, game.pgn, at, at);
        moves.forEach((uci, ply) => insertMove.run(game.id, ply, uci));
      });
    },

    saveMoves(id, fromPly, moves, u) {
      transaction(() => {
        deleteMoves.run(id, fromPly);
        moves.forEach((uci, i) => insertMove.run(id, fromPly + i, uci));
        apply(id, u);
      });
    },

    updateGame(id, u) {
      apply(id, u);
    },

    appendMessage(id, message) {
      insertMessage.run(id, message.ply, message.kind, message.text, now());
    },

    load(id) {
      const row = selectGame.get(id) as GameRow | undefined;
      if (!row) return null;
      return {
        ...record(row),
        moves: (selectMoves.all(id) as { uci: string }[]).map((m) => m.uci),
        messages: (selectMessages.all(id) as { ply: number; kind: MessageKind; text: string }[]).map((m) => ({
          ply: Number(m.ply),
          kind: m.kind,
          text: m.text,
        })),
      };
    },

    playing() {
      return (selectPlaying.all() as { id: string }[]).map((r) => r.id);
    },

    waitingForBot() {
      return (selectWaiting.all() as { id: string; color: string; start_fen: string; plies: number }[])
        .filter((r) => {
          const startsWhite = r.start_fen.split(" ")[1] !== "b";
          const whiteToMove = Number(r.plies) % 2 === 0 ? startsWhite : !startsWhite;
          return (whiteToMove ? "white" : "black") !== r.color;
        })
        .map((r) => r.id);
    },

    saved() {
      return (selectSaved.all() as unknown as GameRow[]).map(record);
    },

    close() {
      if (db.isOpen) db.close();
    },

    isOpen() {
      return db.isOpen;
    },
  };
}
